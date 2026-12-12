import * as React from "react";
import { collectDiagnostics, copyDiagnostics, type DiagnosticsSnapshot } from "@/lib/diagnostics";
import {
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardCopy,
  Keyboard,
  PackageOpen,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { log } from "@/lib/logs";
import type { PageMeta } from "@/lib/page-meta";
import { APP_TITLE, APP_VERSION } from "@/lib/navigation";
import { notify } from "@/lib/notify";
import { usePreferences } from "@/lib/preferences";

export const route: PageMeta = {
  path: "/help",
  title: "帮助",
  icon: "CircleHelp",
  group: "工具",
  order: 25,
  desc: "快捷键、常见问题、诊断信息与版本许可",
  status: "keep",
  edition: "suite",
};

interface ShortcutRow {
  keys: string[];
  action: string;
  where: string;
}

/** Only bindings that really exist in this repo are listed here. */
const SHORTCUTS: ShortcutRow[] = [
  { keys: ["Ctrl", "K"], action: "打开 / 关闭命令面板", where: "全局（macOS 为 ⌘K）" },
  { keys: ["↑", "↓"], action: "在命令面板结果中上下选择", where: "命令面板" },
  { keys: ["Enter"], action: "执行选中的命令", where: "命令面板" },
  { keys: ["Esc"], action: "关闭命令面板 / 清空本页搜索", where: "命令面板、组件清单、搜索" },
  { keys: ["←", "→"], action: "侧栏宽度微调 8px（聚焦分隔条时）", where: "侧栏分隔条" },
  { keys: ["Shift", "←/→"], action: "侧栏宽度大步调整 24px", where: "侧栏分隔条" },
  { keys: ["Home", "End"], action: "侧栏最窄 / 最宽", where: "侧栏分隔条" },
  { keys: ["/"], action: "聚焦组件清单的搜索框", where: "组件清单页" },
];

interface FaqRow {
  question: string;
  answer: React.ReactNode;
}

const FAQ: FaqRow[] = [
  {
    question: "数据存在哪里？",
    answer: (
      <>
        全部在本机：偏好设置写入 <Code>localStorage</Code> 的{" "}
        <Code>forui.*</Code> 键（字体缩放、界面缩放、主题、强调色、密度等），侧栏宽度存在{" "}
        <Code>forui:sidebarWidth</Code>。运行日志只保留在内存里（上限 500
        条，重载即清空），不上传、不发网络请求、没有数据库。
      </>
    ),
  },
  {
    question: "怎么改主题和外观？",
    answer: (
      <>
        侧栏底部的圆形按钮在「跟随系统 → 浅色 → 深色」之间循环；更细的外观项在{" "}
        <Code>#/settings</Code>：主题模式、强调色（7 种）、界面与标题字体、布局密度（紧凑 /
        桌面 / 宽松）、字体缩放与界面缩放。所有改动立即生效并自动保存。
      </>
    ),
  },
  {
    question: "怎么打包成安装包？",
    answer: (
      <>
        先 <Code>npm run build</Code>（tsc 类型检查 + vite 构建），再{" "}
        <Code>npm run tauri build</Code>。Windows 产物在{" "}
        <Code>src-tauri/target/release/bundle</Code>（msi / nsis）。开发期用{" "}
        <Code>npm run tauri dev</Code>，纯前端预览用 <Code>npm run dev</Code>。
      </>
    ),
  },
  {
    question: "新增一个页面要改哪里？",
    answer: (
      <>
        只放文件：写 <Code>src/pages/xxx-page.tsx</Code>，导出{" "}
        <Code>export const route = {"{ path, title, icon, group, order, desc, status }"}</Code>{" "}
        和默认导出的组件。路由、侧栏和命令面板由{" "}
        <Code>src/lib/page-meta.ts</Code> 的 glob 自动收录，不用动 <Code>App.tsx</Code>
        。把 <Code>status: "demo"</Code> 写在示例页上，下一个 AI 就知道它可以删。
      </>
    ),
  },
  {
    question: "界面在高 DPI / 大字号下偏大或模糊怎么办？",
    answer: (
      <>
        WebView2 会把 Windows 的「文本大小」乘进 <Code>devicePixelRatio</Code>
        ，骨架已经用 Tauri 的原生缩放把它拆回来，并通过 CSS <Code>zoom</Code>（不是{" "}
        <Code>transform</Code>）重新栅格化，所以任意缩放下文字和 1px 边线都是清晰的。若仍觉得大，调设置页的「界面缩放」或关闭「跟随系统字体大小」。
      </>
    ),
  },
  {
    question: "日志、通知和诊断是什么关系？",
    answer: (
      <>
        <Code>src/lib/logs.ts</Code> 是唯一的运行时日志源（内存环形缓冲，供诊断页和通知中心订阅）；通知中心只是它的只读视图，「已读」和「清空」只影响本页显示，不会删除诊断页里的日志。
      </>
    ),
  },
];

export function HelpPage() {
  const { prefs } = usePreferences();
  const [copied, setCopied] = React.useState(false);
  const [snapshot, setSnapshot] = React.useState<DiagnosticsSnapshot | null>(null);
  const timer = React.useRef<number | null>(null);

  React.useEffect(() => {
    let alive = true;
    void collectDiagnostics(prefs).then((value) => {
      if (alive) setSnapshot(value);
    });
    return () => {
      alive = false;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
    // Snapshot intentionally captured once; the copy button re-collects.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const copy = async () => {
    const ok = await copyDiagnostics(prefs);
    if (!ok) {
      notify({
        icon: <CircleHelp className="size-4" />,
        title: "复制失败",
        description: "剪贴板不可用，请到诊断页手动选中文本。",
      });
      return;
    }
    setCopied(true);
    log("info", "帮助", "复制诊断信息");
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="page-pad flex h-full flex-col overflow-hidden">
      <div className="mx-auto flex min-h-0 w-full max-w-[1000px] flex-1 flex-col gap-4 overflow-y-auto pb-2">
        <SectionHeader
          title="帮助"
          subtitle="快捷键、常见问题与版本信息。问题不是写在弹窗里，而是写在这张表上。"
          trailing={
            <Button size="sm" className="gap-1.5" onClick={() => void copy()} data-help-copy>
              {copied ? <Check className="size-3.5" /> : <ClipboardCopy className="size-3.5" />}
              {copied ? "已复制" : "复制诊断信息"}
            </Button>
          }
        />

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl bg-card shadow-sm" aria-labelledby="help-shortcuts">
            <header className="flex items-center justify-between gap-2 border-b border-border/60 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Keyboard className="size-3.5 text-muted-foreground" />
                <h3 id="help-shortcuts" className="text-sm font-semibold text-foreground">
                  快捷键
                </h3>
              </div>
              <Badge variant="outline" className="border-0 bg-muted text-muted-foreground">
                {SHORTCUTS.length} 组
              </Badge>
            </header>
            <ul className="divide-y divide-border/60">
              {SHORTCUTS.map((row) => (
                <li
                  key={row.action}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5"
                >
                  <span className="flex shrink-0 flex-wrap items-center gap-1">
                    {row.keys.map((key, index) => (
                      <React.Fragment key={`${row.action}-${key}-${index}`}>
                        {index > 0 ? (
                          <span className="text-[length:var(--fs-2xs)] text-muted-foreground">
                            +
                          </span>
                        ) : null}
                        <kbd className="num inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 text-[length:var(--fs-2xs)] font-medium text-foreground">
                          {key}
                        </kbd>
                      </React.Fragment>
                    ))}
                  </span>
                  <span className="min-w-0 flex-1 basis-40 text-xs text-foreground">
                    {row.action}
                  </span>
                  <span className="shrink-0 text-[length:var(--fs-2xs)] text-muted-foreground">
                    {row.where}
                  </span>
                </li>
              ))}
            </ul>
            <p className="border-t border-border/60 px-3.5 py-2.5 text-[length:var(--fs-2xs)] leading-relaxed text-muted-foreground">
              侧栏折叠与主题切换目前只有鼠标入口，没有绑定全局快捷键；新增全局快捷键请改{" "}
              <Code>src/components/app-shell.tsx</Code> 的 keydown 监听（本页表里只有实际存在的绑定）。
            </p>
          </section>

          <section className="rounded-xl bg-card shadow-sm" aria-labelledby="help-version">
            <header className="flex items-center gap-2 border-b border-border/60 px-3.5 py-2.5">
              <PackageOpen className="size-3.5 text-muted-foreground" />
              <h3 id="help-version" className="text-sm font-semibold text-foreground">
                版本与许可
              </h3>
            </header>
            <dl className="divide-y divide-border/60 text-xs">
              <VersionRow label="应用" value={snapshot?.product ?? APP_TITLE} />
              <VersionRow label="版本" value={snapshot?.version ?? APP_VERSION} />
              <VersionRow label="Tauri" value={snapshot?.tauriVersion ?? "—"} />
              <VersionRow label="运行环境" value={snapshot?.runtime ?? "浏览器预览 / 检测中"} />
              <VersionRow label="WebView2" value={snapshot?.webview ?? "—"} />
              <VersionRow label="构建时间" value={snapshot?.builtAt ?? "—"} />
              <VersionRow
                label="界面缩放"
                value={`${Math.round(prefs.uiScale * 100)}% · 字体 ${Math.round(prefs.fontScale * 100)}%`}
              />
              <VersionRow label="许可" value="应用骨架自用；依赖均为 MIT / Apache-2.0（明细见关于页）" />
            </dl>
            <p className="border-t border-border/60 px-3.5 py-2.5 text-[length:var(--fs-2xs)] leading-relaxed text-muted-foreground">
              应用名与版本经 <Code>@tauri-apps/api/app</Code> 的{" "}
              <Code>getName/getVersion</Code> 读取；纯浏览器预览下 Tauri 相关字段显示为 —，装进 Tauri
              后才是真实值。
            </p>
          </section>
        </div>

        <section className="rounded-xl bg-card shadow-sm" aria-labelledby="help-faq">
          <header className="flex items-center gap-2 border-b border-border/60 px-3.5 py-2.5">
            <CircleHelp className="size-3.5 text-muted-foreground" />
            <h3 id="help-faq" className="text-sm font-semibold text-foreground">
              常见问题
            </h3>
            <span className="text-[length:var(--fs-2xs)] text-muted-foreground">
              点标题展开，不用弹窗
            </span>
          </header>
          <div className="divide-y divide-border/60">
            {FAQ.map((row) => (
              <details key={row.question} className="group px-3.5 py-2.5" data-help-faq>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
                  {row.question}
                  <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {row.answer}
                </div>
              </details>
            ))}
          </div>
        </section>

        <p className="pb-1 text-[length:var(--fs-2xs)] leading-relaxed text-muted-foreground">
          本页只读：<Code>src/lib/logs.ts</Code> 提供运行日志，
          <Code>src/lib/diagnostics.ts</Code> 负责收集诊断信息；页面文件是{" "}
          <Code>src/pages/help-page.tsx</Code>。
        </p>
      </div>
    </div>
  );
}

function VersionRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3.5 py-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="num min-w-0 break-all text-right text-foreground">{value}</dd>
    </div>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="num rounded bg-muted px-1 py-0.5 text-[length:var(--fs-2xs)] text-foreground">
      {children}
    </code>
  );
}

export default HelpPage;
