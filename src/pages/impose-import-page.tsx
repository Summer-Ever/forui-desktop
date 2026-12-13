/**
 * 拼版 · 导入：拖放队列、页数与方向。
 *
 * 所有解析都在浏览器内完成（pdf-lib 读页、JSZip 数 EPUB），不落地临时文件。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  FilePlus2,
  Loader2,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SegmentedControl } from "@/components/ui/segmented";
import { Separator } from "@/components/ui/separator";
import { notify } from "@/lib/notify";
import type { PageMeta } from "@/lib/page-meta";

import { formatBytes, kindOf, totalBytes, totalPageCount } from "@/apps/impose/model";
import type { QueueFile } from "@/apps/impose/model";
import { addFiles, clearFiles, fileSummary, moveFile, removeFile, setParams, useImposeState } from "@/apps/impose/store";
import { bridgeAvailable, mediaDataUrl } from "@/apps/assetvault/tauri-bridge";
import { useHostDrop } from "@/apps/assetvault/use-host-drop";

const ACCEPT = ".pdf,.epub,.jpg,.jpeg,.png,.webp,.gif,.avif";
const KIND_LABEL: Record<QueueFile["kind"], string> = { pdf: "PDF", epub: "EPUB", image: "图片" };

type Entry = { name: string; bytes: Uint8Array };

async function readEntries(fileList: FileList | null): Promise<Entry[]> {
  if (!fileList || fileList.length === 0) return Promise.resolve([]);
  return Promise.all(
    Array.from(fileList).map(async (file) => ({
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    })),
  );
}

/** Drop a folder and we walk it: WebView2 hands directories over as entries. */
async function readTransfer(dataTransfer: DataTransfer): Promise<Entry[]> {
  type FileEntry = {
    isFile: boolean;
    isDirectory: boolean;
    name: string;
    file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void;
    createReader?: () => {
      readEntries: (
        ok: (batch: FileEntry[]) => void,
        fail: (error: unknown) => void,
      ) => void;
    };
  };

  const readFile = (entry: FileEntry): Promise<File | null> =>
    new Promise((resolve) => {
      if (!entry.file) {
        resolve(null);
        return;
      }
      entry.file(
        (file) => resolve(file),
        () => resolve(null),
      );
    });

  const readDir = (entry: FileEntry): Promise<FileEntry[]> =>
    new Promise((resolve) => {
      const reader = entry.createReader?.();
      if (!reader) {
        resolve([]);
        return;
      }
      reader.readEntries(
        (batch) => resolve(batch),
        () => resolve([]),
      );
    });

  const walk = async (entry: FileEntry, files: File[]): Promise<void> => {
    if (entry.isFile) {
      const file = await readFile(entry);
      if (file) files.push(file);
      return;
    }
    if (entry.isDirectory) {
      for (const child of await readDir(entry)) await walk(child, files);
    }
  };

  const files: File[] = [];
  const entries = Array.from(dataTransfer.items ?? [])
    .map((item) => {
      const getter = (item as DataTransferItem & {
        webkitGetAsEntry?: () => FileEntry | null;
      }).webkitGetAsEntry;
      return getter ? getter.call(item) : null;
    })
    .filter((entry): entry is FileEntry => Boolean(entry));

  if (entries.length > 0) {
    for (const entry of entries) await walk(entry, files);
    if (files.length > 0) {
      return Promise.all(
        files.map(async (file) => ({
          name: file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
    }
  }

  return readEntries(dataTransfer.files);
}

export function ImposeImportPage() {
  const state = useImposeState();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [pageDragging, setPageDragging] = useState(false);

  // Whole-page drop target: Tauri hands file drops to the DOM now, and a drop
  // anywhere on the page should import (not just the dashed box). A depth
  // counter keeps dragenter/dragleave from flickering over child elements.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (event: DragEvent) =>
      Array.from(event.dataTransfer?.types ?? []).includes("Files");

    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setPageDragging(true);
    };
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setPageDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setPageDragging(false);
      setDragging(false);
      if (event.dataTransfer) void ingestTransfer(event.dataTransfer);
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const pages = useMemo(() => totalPageCount(state.files), [state.files]);
  const errors = state.files.filter((file) => file.status === "error");
  const notes = state.files.filter((file) => file.note);
  const bytes = totalBytes(state.files);

  // Tauri 接管系统拖放后不再向 DOM 派发 drop；用 onDragDropEvent 拿路径，
  // 再经 assetvault_media_data_url 读回字节，复用同一套导入流程。
  // 浏览器里 bridgeAvailable() 为 false，HTML5 onDrop 仍然生效。
  useHostDrop({
    onPaths: (paths) => {
      void ingestPaths(paths);
    },
    onActiveChange: setPageDragging,
  });

  async function ingestPaths(paths: readonly string[]) {
    if (!bridgeAvailable() || paths.length === 0) return;
    const entries: Entry[] = [];
    const failed: string[] = [];
    for (const path of paths) {
      try {
        const dataUrl = await mediaDataUrl(path, 48 * 1024 * 1024);
        if (!dataUrl) throw new Error("unreadable");
        const comma = dataUrl.indexOf(",");
        const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
        const binary = atob(base64);
        const buffer = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) {
          buffer[index] = binary.charCodeAt(index);
        }
        const name = path.split(/[\\/]/).pop() ?? path;
        entries.push({ name, bytes: buffer });
      } catch {
        failed.push(path);
      }
    }
    if (failed.length > 0) {
      notify({
        destructive: true,
        title: `有 ${failed.length} 个路径无法读取`,
        description: "文件夹请先解压或重试；单个文件最大 48 MB。",
      });
    }
    await ingestEntries(entries);
  }

  async function ingestEntries(entries: Entry[]) {
    if (entries.length === 0) return;
    const unsupported = entries.filter((entry) => !kindOf(entry.name));
    const usable = entries.filter((entry) => kindOf(entry.name));
    await addFiles(usable);
    if (unsupported.length > 0) {
      notify({
        title: `已跳过 ${unsupported.length} 个不支持的文件`,
        description: "目前支持 PDF、EPUB 与常见位图；文本型 EPUB 会先按占位处理。",
      });
    }
  }

  async function ingest(list: FileList | null) {
    await ingestEntries(await readEntries(list));
  }

  async function ingestTransfer(dataTransfer: DataTransfer) {
    await ingestEntries(await readTransfer(dataTransfer));
  }

  function handleDrop(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    setPageDragging(false);
    void ingestTransfer(event.dataTransfer);
  }

  function handleRemove(file: QueueFile) {
    removeFile(file.id);
    notify({ title: "已从队列移除", description: file.name });
  }

  return (
    <div
      className="page-pad relative h-full overflow-y-auto"
      onDragEnter={(event) => {
        event.preventDefault();
        setPageDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setPageDragging(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        setPageDragging(false);
      }}
      onDrop={handleDrop}
    >
      {pageDragging ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-xl bg-background/80 backdrop-blur-[2px]">
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-primary/40 bg-card px-10 py-8 text-center shadow-lg">
            <Upload className="size-8 text-primary" />
            <p className="text-base font-semibold">松开即可导入</p>
            <p className="text-xs text-muted-foreground">
              支持 PDF / EPUB / 图片，也可以整夹拖进来
            </p>
          </div>
        </div>
      ) : null}
      <SectionHeader
        title="拼版 · 导入"
        subtitle="把竖版漫画 / 小说丢进来，后面几步负责把它们排到横版 A4 上。文件只在本地解析。"
        trailing={
          <>
            <Badge variant="outline">{fileSummary(state.files)}</Badge>
            <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
              <FilePlus2 /> 添加文件
            </Button>
          </>
        }
      />

      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(event) => {
          void ingest(event.target.files);
          event.target.value = "";
        }}
      />

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <div
            role="button"
            tabIndex={0}
            aria-label="拖放或点击选择文件"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragEnter={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center transition-colors ${
              dragging ? "border-primary bg-accent/60" : "border-border bg-card hover:bg-accent/40"
            }`}
          >
            <span className="flex size-10 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
              <Upload className="size-5" />
            </span>
            <p className="text-sm font-medium text-foreground">把 PDF / EPUB / 图片拖到这里</p>
            <p className="text-xs text-muted-foreground">
              或点击选择；多个文件会按选择顺序拼成一个队列，PDF 逐页读实际尺寸。
            </p>
          </div>

          {state.parsing ? (
            <div className="flex flex-col gap-2">
              <Progress indeterminate />
              <p className="text-xs text-muted-foreground">正在读取页数与页面尺寸…</p>
            </div>
          ) : null}

          {errors.length > 0 ? (
            <Alert
              variant="destructive"
              title={`${errors.length} 个文件没能读取`}
              description={errors.map((file) => `${file.name}：${file.error ?? "未知错误"}`).join("\n")}
            />
          ) : null}

          {notes.length > 0 ? (
            <Alert
              variant="warning"
              title="EPUB 已按降级方案处理"
              description={Array.from(new Set(notes.map((file) => file.note))).join(" ")}
            />
          ) : null}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div className="min-w-0">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <BookOpen className="size-4" /> 队列
                </CardTitle>
                <CardDescription>顺序即页码顺序；长按不到，就用箭头调整。</CardDescription>
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={state.files.length === 0}
                onClick={() => {
                  clearFiles();
                  notify({ title: "队列已清空" });
                }}
              >
                <Trash2 /> 清空
              </Button>
            </CardHeader>
            <CardContent>
              {state.files.length === 0 ? (
                <Empty
                  icon={<Upload />}
                  title="队列还是空的"
                  description="先导入竖版 PDF，再决定 2-up 还是 4-up、左开还是右开。"
                  action={
                    <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()}>
                      选择文件
                    </Button>
                  }
                />
              ) : (
                <ScrollArea maxHeight={460}>
                  <ul className="flex flex-col gap-2 pr-1">
                    {state.files.map((file, index) => (
                      <li
                        key={file.id}
                        className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-background px-3 py-2"
                      >
                        <span className="w-6 shrink-0 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium" title={file.name}>
                            {file.name}
                          </p>
                          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                            <span>{KIND_LABEL[file.kind]}</span>
                            <span>·</span>
                            <span>{file.pageCount} 页</span>
                            <span>·</span>
                            <span>{formatBytes(file.sizeBytes)}</span>
                            {file.status === "error" ? (
                              <>
                                <span>·</span>
                                <span className="text-destructive">读取失败</span>
                              </>
                            ) : null}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="上移"
                            disabled={index === 0}
                            onClick={() => moveFile(file.id, -1)}
                          >
                            <ArrowUp />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="下移"
                            disabled={index === state.files.length - 1}
                            onClick={() => moveFile(file.id, 1)}
                          >
                            <ArrowDown />
                          </Button>
                          <Button variant="ghost" size="icon" aria-label="移除" onClick={() => handleRemove(file)}>
                            <Trash2 />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </ScrollArea>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">装订方向</CardTitle>
              <CardDescription>日漫 / 日轻多为右开本，从右往左翻。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <SegmentedControl
                label="翻页方向"
                size="sm"
                value={state.direction}
                onValueChange={(value) => setParams({ direction: value })}
                options={[
                  { value: "ltr", label: "左开本" },
                  { value: "rtl", label: "右开本" },
                ]}
              />
              <p className="text-xs text-muted-foreground">
                {state.direction === "rtl"
                  ? "右开：封面在右，翻页向左，偶数页在左、奇数页在右。"
                  : "左开：封面在左，翻页向右，偶数页在左、奇数页在右。"}
              </p>
              <Separator />
              <dl className="grid grid-cols-2 gap-y-2 text-xs">
                <dt className="text-muted-foreground">文件</dt>
                <dd className="text-right tabular-nums">{state.files.length} 个</dd>
                <dt className="text-muted-foreground">源页数</dt>
                <dd className="text-right tabular-nums">{pages} 页</dd>
                <dt className="text-muted-foreground">总体积</dt>
                <dd className="text-right tabular-nums">{formatBytes(bytes)}</dd>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">下一步</CardTitle>
              <CardDescription>队列有页就能排；下面的参数会带过去。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <Button
                disabled={pages === 0}
                onClick={() => {
                  window.location.hash = "#/impose-layout";
                }}
              >
                去拼版
              </Button>
              <Button
                variant="outline"
                disabled={pages === 0}
                onClick={() => {
                  window.location.hash = "#/impose-preview";
                }}
              >
                直接看打印预览
              </Button>
              {state.files.some((file) => file.kind === "epub") ? (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                  文字流 EPUB 需要先重排分页，本版按占位页处理，导出会留白。
                </p>
              ) : null}
            </CardContent>
          </Card>

          {state.message ? <p className="text-xs text-muted-foreground">{state.message}</p> : null}
          {state.parsing ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" /> 解析中…
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export const route: PageMeta = {
  path: "/impose-import",
  title: "拼版 · 导入",
  icon: "Boxes",
  group: "主导航",
  order: 40,
  desc: "导入 PDF / EPUB / 图片，检查页数与装订方向",
  status: "core",
  edition: "impose",
};

export default function ImposeImportRoute() {
  return <ImposeImportPage />;
}

