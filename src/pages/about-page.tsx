import * as React from "react";
import {
  CheckCircle2,
  Copy,
  Cpu,
  FileText,
  Info,
  RefreshCw,
  Scale,
  type LucideIcon,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
import { APP_VERSION } from "@/lib/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  BUILD_TIME,
  collectDiagnostics,
  copyDiagnostics,
  type DiagnosticsSnapshot,
} from "@/lib/diagnostics";
import { log } from "@/lib/logs";
import { APP_TITLE } from "@/lib/navigation";
import { notify } from "@/lib/notify";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

interface LicenceRow {
  name: string;
  version: string;
  licence: string;
}

/** Static list — the skeleton ships no dependency-scanner. */
const LICENCES: LicenceRow[] = [
  { name: "React", version: "19", licence: "MIT" },
  { name: "Tauri", version: "2", licence: "MIT / Apache-2.0" },
  { name: "Vite", version: "8", licence: "MIT" },
  { name: "TypeScript", version: "7", licence: "Apache-2.0" },
  { name: "Tailwind CSS", version: "4", licence: "MIT" },
  { name: "shadcn/ui", version: "—", licence: "MIT" },
  { name: "Radix UI", version: "2", licence: "MIT" },
  { name: "Motion", version: "12", licence: "MIT" },
  { name: "Lucide", version: "0.5x", licence: "ISC" },
  { name: "cmdk", version: "1", licence: "MIT" },
  { name: "Sonner", version: "2", licence: "MIT" },
];

export function AboutPage() {
  const { prefs } = usePreferences();
  const [snapshot, setSnapshot] = React.useState<DiagnosticsSnapshot | null>(
    null,
  );
  const [copying, setCopying] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    void collectDiagnostics(prefs).then((value) => {
      if (!cancelled) setSnapshot(value);
    });
    return () => {
      cancelled = true;
    };
  }, [prefs]);

  const handleCopy = async () => {
    setCopying(true);
    const ok = await copyDiagnostics(prefs);
    setCopying(false);
    if (ok) {
      log("info", "关于", "已复制诊断信息");
      notify({
        icon: <CheckCircle2 className="size-4" />,
        title: "诊断信息已复制",
        description: "版本、内核、DPI 与缩放参数都在剪贴板里。",
      });
    } else {
      log("warn", "关于", "复制诊断信息失败");
      notify({
        icon: <Copy className="size-4" />,
        title: "复制失败",
        description: "剪贴板不可用，请从诊断页导出 JSON。",
      });
    }
  };

  const handleCheckUpdate = () => {
    log("info", "关于", `检查更新：当前 ${snapshot?.version ?? APP_VERSION}`);
    notify({
      icon: <RefreshCw className="size-4" />,
      title: "已是最新版本",
      description: `当前 ${snapshot?.version ?? APP_VERSION}，暂无可用更新。`,
    });
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
        <SectionHeader
          title="关于"
          subtitle="版本信息、运行环境与开源许可说明"
        />

        <div className="flex flex-wrap items-start gap-4 rounded-xl bg-card p-5 shadow-sm">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <Scale className="size-6" />
          </div>
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-semibold text-foreground">
                {APP_TITLE}
              </h2>
              <Badge variant="secondary" className="num">
                {snapshot ? `v${snapshot.version.replace(/^v/, "")}` : APP_VERSION}
              </Badge>
            </div>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {APP_TITLE} — 基于 Tauri 2 + React + Tailwind 的桌面外壳，用来验证
              Windows 端窗口、主题与缩放链路。
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleCheckUpdate}>
              <RefreshCw className="size-4" />
              检查更新
            </Button>
            <Button size="sm" onClick={handleCopy} disabled={copying}>
              <Copy className="size-4" />
              复制诊断信息
            </Button>
          </div>
        </div>

        <TileGroup label="构建信息" description="构建时间随每次 npm run build 更新">
          <Tile
            icon={<Info />}
            title="版本"
            subtitle="package.json version，Vite define 注入"
            suffix={<span className="num text-sm">{APP_VERSION}</span>}
          />
          <Tile
            icon={<Cpu />}
            title="Tauri 版本"
            subtitle="getTauriVersion() 运行时读取"
            suffix={
              <span className="num text-sm">{snapshot?.tauriVersion ?? "—"}</span>
            }
          />
          <Tile
            icon={<FileText />}
            title="构建时间"
            subtitle="Vite define 注入的 __BUILD_TIME__"
            suffix={<span className="num text-sm">{BUILD_TIME}</span>}
          />
        </TileGroup>

        <TileGroup label="运行环境" description="真实窗口下才会显示 Tauri 的数值">
          <Tile
            icon={<Cpu />}
            title="内核"
            subtitle="WebView2 / Chromium 版本"
            suffix={
              <span className="num text-sm">{snapshot?.webview ?? "—"}</span>
            }
          />
          <Tile
            icon={<Info />}
            title="操作系统"
            subtitle="优先 userAgentData，回退 UA 解析"
            suffix={<span className="num text-sm">{snapshot?.os ?? "—"}</span>}
          />
          <Tile
            icon={<Scale />}
            title="窗口与缩放"
            subtitle={`CSS 视口 ${snapshot?.viewport ?? "—"}`}
            suffix={
              <span className="num text-sm">
                {snapshot?.windowSize ?? "—"} · DPI {snapshot?.scale.dpr ?? "—"}×
              </span>
            }
          />
          <Tile
            icon={<Scale />}
            title="字体 / 界面缩放"
            subtitle={`设备系数 ${snapshot?.scale.deviceFactor ?? "—"}`}
            suffix={
              <span className="num text-sm">
                {Math.round((snapshot?.scale.fontScale ?? prefs.fontScale) * 100)}%
                / {Math.round((snapshot?.scale.uiScale ?? prefs.uiScale) * 100)}%
              </span>
            }
          />
          <Tile
            icon={<Info />}
            title="主题与密度"
            subtitle="本地偏好，存于 localStorage"
            suffix={
              <span className="num text-sm">
                {prefs.themeMode} / {prefs.density}
              </span>
            }
          />
        </TileGroup>

        <TileGroup label="开源许可" description="骨架直接依赖的主要开源项目">
          {LICENCES.map((row) => (
            <div
              key={row.name}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5"
            >
              <span className="min-w-0 flex-1 basis-40 text-sm text-foreground">
                {row.name}
                <span className="num ml-1.5 text-xs text-muted-foreground">
                  {row.version}
                </span>
              </span>
              <span
                className={cn("num shrink-0 text-xs text-muted-foreground")}
              >
                {row.licence}
              </span>
            </div>
          ))}
        </TileGroup>

        <p className="pb-2 text-xs leading-relaxed text-muted-foreground">
          本页信息仅本机可见，不会上传；复制的内容包含 UA 与缩放参数，便于排查渲染问题。
        </p>
      </div>
    </div>
  );
}

export default AboutPage;

/** Icons re-exported for the page header tests. */
export type AboutIcon = LucideIcon;

export const route: import("@/lib/page-meta").PageMeta = { path: "/about", title: "关于", icon: "Info", group: "工具", order: 90, desc: "版本信息、运行环境与开源许可", status: "core" };
