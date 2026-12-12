/**
 * 预览 Lightbox（spec E：Space / 双击打开，支持 img / video / audio）。
 *
 * 桌面宿主用 `assetvault_media_data_url` 把源文件读成 data URL（不启用
 * assetProtocol）；超过 48MB 或浏览器预览时显示占位与「用系统程序打开」。
 *
 * Phase 4 增强：
 * - 上一张 / 下一张（`onPrev` / `onNext`）与 `index / total` 序号；首尾禁用。
 *   键盘 ← → / Esc / Space 统一在 `assetvault-browser-page.tsx` 处理（按当前视图
 *   的排序可见列表），本组件不再自己挂 window keydown，避免两处监听互相抵消。
 * - 图片缩放：滚轮以指针为中心（0.25x–8x）、拖拽平移（pointer events）、双击
 *   切换 1x/2x、「1:1」与「适应窗口」；百分比显示在工具栏。
 * - 信息栏：文件名 / 尺寸 / 大小 / 修改时间 / 完整路径 + 复制路径 + 资源管理器。
 *
 * Phase 5：
 * - 缩放分成 `fit` / `manual` 两种模式：resize / 侧栏开合后 fit 重算比例，
 *   manual 保持用户比例（只把平移量夹回可视范围），不再被 fit 覆盖。
 * - 大图 / 视频读取期间给骨架、深色占位与「正在读取 N MB…」进度文案。
 */

import * as React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileWarning,
  FolderOpen,
  Loader2,
  Trash2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { notify } from "@/lib/notify";

import {
  formatBytes,
  formatDateTime,
  formatDimensions,
  formatDuration,
} from "@/apps/assetvault/format";
import { mediaDataUrl } from "@/apps/assetvault/tauri-bridge";
import type { Asset } from "@/apps/assetvault/types";
import { displayName } from "@/apps/assetvault/types";

const MAX_PREVIEW_BYTES = 48 * 1024 * 1024;
/** 缩放范围（滚轮 / 按钮 / 双击都夹在这一段）。 */
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
/** 图片自然尺寸的上限兜底：异常值（0 / Infinity）不参与缩放计算。 */
const MIN_FIT_SCALE = 0.05;

interface Size {
  width: number;
  height: number;
}

/** 图片的缩放 + 平移状态；`x/y` 是相对视口中心的像素偏移。 */
interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

/**
 * 缩放模式：
 * - `fit`：跟随视口重算「适应窗口」比例（窗口 resize / 侧栏开合时重算）；
 * - `manual`：用户用 1:1 / 双击 / 滚轮指定的比例，resize 后保持，只把平移量夹回。
 */
type ZoomMode = "fit" | "manual";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * 把平移量夹住，保证图不会拖到完全看不见：放大后允许拖到边缘，
 * 比视口小的方向则锁定居中（`half` 为 0）。
 */
function clampOffset(
  next: ZoomState,
  natural: Size | null,
  viewport: Size,
): ZoomState {
  if (!natural || viewport.width <= 0 || viewport.height <= 0) return next;
  const halfX = Math.max(0, (natural.width * next.scale - viewport.width) / 2);
  const halfY = Math.max(0, (natural.height * next.scale - viewport.height) / 2);
  return {
    scale: next.scale,
    x: clamp(next.x, -halfX, halfX),
    y: clamp(next.y, -halfY, halfY),
  };
}

export function PreviewLightbox({
  asset,
  index,
  total,
  onClose,
  onOpenExternal,
  onReveal,
  onTrash,
  onPrev,
  onNext,
}: {
  asset: Asset | null;
  /** 当前资产在「当前视图可见列表」里的下标（0 起）；-1 表示不在列表里。 */
  index: number;
  /** 当前视图可见资产总数。 */
  total: number;
  onClose: () => void;
  onOpenExternal: (asset: Asset) => void;
  onReveal: (asset: Asset) => void;
  /** 移到回收站（不弹确认，与列表 Delete 行为一致）。 */
  onTrash: (asset: Asset) => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  const [src, setSrc] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [tooLarge, setTooLarge] = React.useState(false);
  const [natural, setNatural] = React.useState<Size | null>(null);
  const [viewport, setViewport] = React.useState<Size>({
    width: 0,
    height: 0,
  });
  const [zoom, setZoom] = React.useState<ZoomState>({ scale: 1, x: 0, y: 0 });
  const [zoomMode, setZoomMode] = React.useState<ZoomMode>("fit");
  const [fitScale, setFitScale] = React.useState(1);
  const [dragging, setDragging] = React.useState(false);

  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef<DragState | null>(null);

  const isImage = asset?.type === "image";
  const canPrev = index > 0;
  const canNext = index >= 0 && index < total - 1;
  const percent = Math.round(zoom.scale * 100);

  React.useEffect(() => {
    if (!asset) {
      setSrc(null);
      setTooLarge(false);
      return;
    }
    const playable =
      asset.type === "image" ||
      asset.type === "video" ||
      asset.type === "audio";
    // 不可内嵌预览的类型 / 超大文件不进 base64 通道：40MB 的 exe 读成 53MB
    // data URL 既有明显等待，也毫无意义，直接给占位 + 系统程序打开。
    if (!playable || asset.size > MAX_PREVIEW_BYTES) {
      setSrc(null);
      setTooLarge(asset.size > MAX_PREVIEW_BYTES);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setSrc(null);
    setTooLarge(false);
    setLoading(true);
    void mediaDataUrl(asset.path, MAX_PREVIEW_BYTES)
      .catch(() => null)
      .then((data) => {
        if (cancelled) return;
        setSrc(data);
        setTooLarge(!data && asset.size > MAX_PREVIEW_BYTES);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [asset]);

  // 换图（含上一张/下一张）时把缩放与平移复位，并回到「适应窗口」模式。
  React.useEffect(() => {
    setZoom({ scale: 1, x: 0, y: 0 });
    setZoomMode("fit");
    setNatural(null);
    dragRef.current = null;
    setDragging(false);
  }, [asset?.id]);

  // 视口尺寸（窗口缩放 / 检查器开合都会改变可用空间）。
  React.useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const update = () => {
      setViewport({ width: element.clientWidth, height: element.clientHeight });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [asset?.id, src]);

  // 自然尺寸 + 视口 → 「适应窗口」比例；首次解码完成即进入适应窗口。
  // fit 模式：窗口 resize / 侧栏开合后重算比例（百分比随视口变化，预期行为）；
  // manual 模式：保留用户指定的比例，只把平移偏移夹回新的可视范围。
  React.useEffect(() => {
    if (!natural || viewport.width <= 0 || viewport.height <= 0) return;
    const fit = Math.min(
      viewport.width / natural.width,
      viewport.height / natural.height,
    );
    const next = Math.max(MIN_FIT_SCALE, Math.min(1, fit));
    setFitScale(next);
    if (zoomMode === "fit") {
      setZoom({ scale: next, x: 0, y: 0 });
    } else {
      setZoom((previous) => clampOffset(previous, natural, viewport));
    }
  }, [natural, viewport.width, viewport.height, zoomMode]);

  // 滚轮缩放：React 的合成 wheel 在根节点上是 passive 的，这里挂原生监听以便
  // preventDefault（否则滚轮会连带滚动背后的页面）。
  React.useEffect(() => {
    const element = viewportRef.current;
    if (!element || !isImage || !src) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      // 滚轮即用户手动比例：resize 后不再跟着视口重算。
      setZoomMode("manual");
      const rect = element.getBoundingClientRect();
      // 指针相对视口中心的位置；缩放时这个点保持不动。
      const qx = event.clientX - (rect.left + rect.width / 2);
      const qy = event.clientY - (rect.top + rect.height / 2);
      const factor = Math.exp(-event.deltaY * 0.0015);
      setZoom((previous) => {
        const scale = clamp(previous.scale * factor, MIN_ZOOM, MAX_ZOOM);
        if (scale === previous.scale) return previous;
        const ratio = scale / previous.scale;
        return clampOffset(
          {
            scale,
            x: qx - ratio * (qx - previous.x),
            y: qy - ratio * (qy - previous.y),
          },
          natural,
          viewport,
        );
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [isImage, src, natural, viewport]);

  function zoomTo(scale: number, mode: ZoomMode) {
    setZoomMode(mode);
    setZoom(
      clampOffset(
        { scale: clamp(scale, MIN_ZOOM, MAX_ZOOM), x: 0, y: 0 },
        natural,
        viewport,
      ),
    );
  }

  function handleDoubleClick() {
    if (!isImage || !src) return;
    zoomTo(zoom.scale > 1.5 ? 1 : 2, "manual");
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!isImage || !src || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: zoom.x,
      originY: zoom.y,
    };
    setDragging(true);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    setZoom((previous) =>
      clampOffset(
        { scale: previous.scale, x: drag.originX + dx, y: drag.originY + dy },
        natural,
        viewport,
      ),
    );
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  }

  async function copyPath() {
    if (!asset) return;
    try {
      await navigator.clipboard.writeText(asset.path);
      notify({ title: "已复制路径", description: asset.path });
    } catch {
      notify({
        destructive: true,
        title: "复制失败",
        description: "剪贴板不可用，请手动选择下方路径文本。",
      });
    }
  }

  if (!asset) return null;

  const kind = asset.type;
  const canPlay = kind === "image" || kind === "video" || kind === "audio";
  const dimensions = formatDimensions(asset.width, asset.height) ?? "未知";
  const duration = kind === "video" ? formatDuration(asset.durationMs) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`预览 ${displayName(asset)}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex items-center gap-3 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 flex-col">
          <p className="truncate text-sm font-medium">{displayName(asset)}</p>
          <p className="num truncate text-2xs text-muted-foreground">
            <span data-testid="av4-lightbox-index">
              {index >= 0 ? `${index + 1} / ${total}` : `— / ${total}`}
            </span>
            <span className="mx-1.5">·</span>
            {formatBytes(asset.size)}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {isImage && src ? (
            <div className="flex items-center gap-1 rounded-md border border-border bg-background/60 p-0.5">
              <Button
                variant="ghost"
                size="sm"
                aria-label="1:1 实际大小"
                className="num h-6 px-1.5 text-2xs"
                onClick={() => zoomTo(1, "manual")}
              >
                1:1
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label="适应窗口"
                className="h-6 px-1.5 text-2xs"
                onClick={() => zoomTo(fitScale, "fit")}
              >
                适应窗口
              </Button>
              <span
                className="num w-11 text-center text-2xs tabular-nums text-muted-foreground"
                data-testid="av4-zoom-percent"
                data-zoom={percent}
                data-mode={zoomMode}
                title="滚轮以指针为中心缩放，双击切换 1x / 2x"
              >
                {percent}%
              </span>
            </div>
          ) : null}
          <Button
            variant="outline"
            className="h-7 gap-1.5 px-2 text-xs"
            onClick={() => onOpenExternal(asset)}
          >
            <ExternalLink className="size-3.5" />
            用系统程序打开
          </Button>
          <Button
            variant="outline"
            className="h-7 gap-1.5 px-2 text-xs text-destructive hover:text-destructive"
            aria-label="移到回收站"
            onClick={() => onTrash(asset)}
          >
            <Trash2 className="size-3.5" />
            移到回收站
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="关闭预览"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4">
        <div
          ref={viewportRef}
          className={cn(
            "relative flex h-full w-full items-center justify-center overflow-hidden rounded-lg",
            isImage && src
              ? dragging
                ? "cursor-grabbing"
                : "cursor-grab"
              : undefined,
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          onDoubleClick={handleDoubleClick}
        >
          {loading ? (
            kind === "video" ? (
              // 视频读取期间给深色占位，别让灯箱空白。
              <div
                data-testid="av5-video-loading"
                className="flex aspect-video w-full max-w-2xl flex-col items-center justify-center gap-2 rounded-lg bg-black/85 text-xs text-white/70 shadow-lg"
              >
                <Loader2 className="size-5 animate-spin" />
                <span className="num">正在读取 {formatBytes(asset.size)}…</span>
              </div>
            ) : (
              <div
                data-testid="av5-loading"
                data-bytes={asset.size}
                className="flex w-full max-w-md flex-col items-center gap-3"
              >
                <Skeleton className="h-44 w-full rounded-xl" />
                <p className="num text-sm text-muted-foreground">
                  正在读取 {formatBytes(asset.size)}…
                </p>
              </div>
            )
          ) : src && kind === "image" ? (
            <img
              src={src}
              alt={displayName(asset)}
              draggable={false}
              onLoad={(event) =>
                setNatural({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              style={
                natural
                  ? {
                      width: natural.width,
                      height: natural.height,
                      transform: `translate(-50%, -50%) translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`,
                      transformOrigin: "center",
                    }
                  : undefined
              }
              className={cn(
                "select-none rounded-lg object-contain shadow-lg",
                natural
                  ? "absolute top-1/2 left-1/2 max-w-none"
                  : "max-h-full max-w-full",
              )}
            />
          ) : src && kind === "video" ? (
            // data URL 已在内存里，先拿元数据即可画封面 / 时长，不必等整段解码。
            <video
              src={src}
              controls
              autoPlay
              preload="metadata"
              className="max-h-full max-w-full rounded-lg shadow-lg"
            />
          ) : src && kind === "audio" ? (
            <div className="flex w-full max-w-md flex-col gap-3 rounded-xl border border-border bg-card/60 p-6">
              <p className="truncate text-sm font-medium">
                {displayName(asset)}
              </p>
              <audio src={src} controls autoPlay className="w-full" />
            </div>
          ) : (
            <div
              data-testid="av5-placeholder"
              data-large={tooLarge ? "1" : "0"}
              className="flex max-w-md flex-col items-center gap-3 rounded-xl border border-dashed border-border p-8 text-center"
            >
              <FileWarning className="size-8 text-muted-foreground" />
              <p className="text-sm font-medium">
                {canPlay
                  ? tooLarge
                    ? "文件超过 48MB，未内嵌预览"
                    : "浏览器预览环境无法读取本地文件"
                  : "该类型不支持内嵌预览"}
              </p>
              <p className="num text-xs text-muted-foreground">
                文件大小 {formatBytes(asset.size)}
                {tooLarge ? " · 超过 48MB 内嵌预览上限" : ""}
              </p>
              <p className="text-xs text-muted-foreground">{asset.path}</p>
              <Button
                variant="outline"
                className={cn("h-8 gap-1.5 px-2.5 text-xs")}
                onClick={() => onOpenExternal(asset)}
              >
                <ExternalLink className="size-3.5" />
                用系统程序打开
              </Button>
            </div>
          )}
        </div>

        <Button
          variant="outline"
          size="icon"
          aria-label="上一张"
          disabled={!canPrev}
          onClick={onPrev}
          className="absolute top-1/2 left-2 z-10 size-9 -translate-y-1/2 rounded-full bg-background/80 shadow"
        >
          <ChevronLeft className="size-5" />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="下一张"
          disabled={!canNext}
          onClick={onNext}
          className="absolute top-1/2 right-2 z-10 size-9 -translate-y-1/2 rounded-full bg-background/80 shadow"
        >
          <ChevronRight className="size-5" />
        </Button>
      </div>

      {/* 信息栏：文件名 / 尺寸 / 大小 / 修改时间 / 完整路径 + 复制 + 资源管理器 */}
      <div className="border-t border-border px-4 py-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
          <span className="truncate text-xs font-medium text-foreground">
            {displayName(asset)}
          </span>
          <span className="num" data-testid="av4-info-dimensions">
            尺寸 {dimensions}
          </span>
          {isImage && src && zoomMode === "manual" ? (
            <span
              className="num text-foreground"
              data-testid="av5-zoom-percent"
              data-zoom={percent}
            >
              缩放 {percent}%
            </span>
          ) : null}
          <span className="num">大小 {formatBytes(asset.size)}</span>
          <span className="num">修改 {formatDateTime(asset.modifiedAt)}</span>
          {duration ? <span className="num">时长 {duration}</span> : null}
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label="复制路径"
              className="h-6 gap-1 px-1.5 text-2xs"
              onClick={() => void copyPath()}
            >
              <Copy className="size-3" />
              复制路径
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label="在资源管理器中显示"
              className="h-6 gap-1 px-1.5 text-2xs"
              onClick={() => onReveal(asset)}
            >
              <FolderOpen className="size-3" />
              在资源管理器中显示
            </Button>
          </div>
        </div>
        <div className="mt-1 flex items-center gap-2">
          <p
            className="num min-w-0 flex-1 truncate text-2xs text-muted-foreground"
            data-testid="av4-info-path"
            title={asset.path}
          >
            {asset.path}
          </p>
          <p className="shrink-0 text-2xs text-muted-foreground">
            ← → 切换 · Space / Esc 关闭
            {isImage ? " · 滚轮缩放 · 双击 1x / 2x · 拖拽平移" : ""}
          </p>
        </div>
      </div>
    </div>
  );
}
