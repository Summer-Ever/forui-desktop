import * as React from "react";
import { Command } from "cmdk";
import { motion } from "motion/react";
import {
  ArrowRight,
  Check,
  Copy,
  Eraser,
  Moon,
  PanelLeft,
  Rows3,
  Search,
  Sparkles,
  Sun,
  Type,
  type LucideIcon,
} from "lucide-react";

import type { AppRoute } from "@/lib/navigation";
import { ACCENT_OPTIONS, type Accent } from "@/lib/preferences";
import type { SettingsFocusKey } from "@/lib/ui-focus";
import { cn } from "@/lib/utils";

export type { SettingsFocusKey };

/** Minimal page description the shell hands over (keeps this file free of the
 *  page registry, which would otherwise import every page back into the
 *  palette and create a module cycle). */
export interface PalettePage {
  path: string;
  title: string;
  desc: string;
  icon: LucideIcon;
}

export interface CommandPaletteProps {
  pages: PalettePage[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (route: AppRoute) => void;
  onFocusSetting: (key: SettingsFocusKey) => void;
  onToggleTheme: () => void;
  onToggleSidebar: () => void;
  onCopyDiagnostics: () => void;
  onClearLogs: () => void;
  /** Current state, used to label toggles honestly. */
  themeLabel: string;
  sidebarLabel: string;
  onSetAccent: (accent: Accent) => void;
  accent: Accent;
}

const GROUP_CLASS =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[length:var(--fs-2xs)] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-muted-foreground";

const ITEM_CLASS =
  "flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground outline-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground data-[selected=true]:[&_svg]:text-foreground";

interface PaletteItemProps {
  icon: LucideIcon;
  label: string;
  hint?: string;
  keywords?: string;
  onSelect: () => void;
}

function PaletteItem({
  icon: Icon,
  label,
  hint,
  keywords,
  onSelect,
}: PaletteItemProps) {
  return (
    <Command.Item
      value={`${label} ${keywords ?? ""}`}
      onSelect={onSelect}
      className={ITEM_CLASS}
    >
      <Icon />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint ? (
        <span className="shrink-0 text-[length:var(--fs-2xs)] text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </Command.Item>
  );
}

/**
 * Ctrl/Cmd + K palette.
 *
 * It never opens on its own: the only entry points are the global shortcut, the
 * sidebar search button, and the empty-state hint on the overview page. The
 * overlay uses a flat `bg-foreground/25` scrim — no blur, no backdrop-filter —
 * because a blurred layer forces Chromium to resample the whole window and the
 * text behind it goes soft.
 */
export function CommandPalette({
  pages,
  open,
  onOpenChange,
  onNavigate,
  onFocusSetting,
  onToggleTheme,
  onToggleSidebar,
  onCopyDiagnostics,
  onClearLogs,
  themeLabel,
  sidebarLabel,
  onSetAccent,
  accent,
}: CommandPaletteProps) {
  const [query, setQuery] = React.useState("");

  // A fresh palette every time it opens, like a real command bar.
  React.useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const run = (action: () => void) => {
    onOpenChange(false);
    // Let the dialog unmount before the action navigates / toggles, so focus
    // returns to the page instead of the disappearing input.
    window.setTimeout(action, 0);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-foreground/25 px-4 pt-[12vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onOpenChange(false);
      }}
      data-command-palette
    >
      <motion.div
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        className="w-full max-w-[560px] overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-2xl"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onOpenChange(false);
          }
        }}
      >
        <Command
          label="命令面板"
          loop
          className="flex max-h-[min(60vh,440px)] flex-col"
        >
          <div className="flex items-center gap-2 px-3.5 py-3">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="搜索页面、设置项或动作…"
              className="h-6 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              aria-label="命令面板输入"
            />
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-[length:var(--fs-2xs)] text-muted-foreground">
              Esc
            </span>
          </div>

          <div className="h-px w-full bg-border/60" />

          <Command.List className="min-h-0 flex-1 overflow-y-auto p-1.5">
            <Command.Empty className="px-3 py-8 text-center text-sm text-muted-foreground">
              无匹配结果
            </Command.Empty>

            {/* 页面 group is generated from the same registry that feeds the
                sidebar, so a new page file shows up here without edits. */}
            <Command.Group heading="页面" className={GROUP_CLASS}>
              {pages.map((page) => (
                <PaletteItem
                  key={page.path}
                  icon={page.icon}
                  label={page.title}
                  hint="页面"
                  keywords={`${page.path} ${page.desc}`}
                  onSelect={() => run(() => onNavigate(page.path))}
                />
              ))}
            </Command.Group>

            <Command.Group heading="设置直达" className={GROUP_CLASS}>
              <PaletteItem
                icon={Type}
                label="字体大小"
                hint="设置"
                keywords="font scale 文字"
                onSelect={() => run(() => onFocusSetting("fontSize"))}
              />
              <PaletteItem
                icon={Search}
                label="界面缩放"
                hint="设置"
                keywords="ui scale zoom 缩放"
                onSelect={() => run(() => onFocusSetting("uiScale"))}
              />
              <PaletteItem
                icon={Rows3}
                label="布局密度"
                hint="设置"
                keywords="density 紧凑 宽松"
                onSelect={() => run(() => onFocusSetting("density"))}
              />
              <PaletteItem
                icon={Type}
                label="跟随系统字体"
                hint="设置"
                keywords="follow system font 字体"
                onSelect={() => run(() => onFocusSetting("followSystemFontSize"))}
              />
              <PaletteItem
                icon={Sparkles}
                label="主题模式"
                hint="设置"
                keywords="theme 深色 浅色 系统"
                onSelect={() => run(() => onFocusSetting("themeMode"))}
              />
            </Command.Group>

            <Command.Group heading="强调色" className={GROUP_CLASS}>
              {ACCENT_OPTIONS.map((option) => (
                <Command.Item
                  key={option.value}
                  value={`强调色：${option.label} accent ${option.value}`}
                  onSelect={() => run(() => onSetAccent(option.value))}
                  className={ITEM_CLASS}
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <span
                      aria-hidden
                      className="size-3 rounded-full border border-black/10 dark:border-white/20"
                      style={{ backgroundColor: option.swatch }}
                    />
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    强调色：{option.label}
                  </span>
                  {accent === option.value ? (
                    <span className="shrink-0 text-[length:var(--fs-2xs)] text-muted-foreground">
                      当前
                    </span>
                  ) : null}
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group heading="动作" className={GROUP_CLASS}>
              <PaletteItem
                icon={themeLabel === "深色" ? Moon : Sun}
                label={`切换主题（当前 ${themeLabel}）`}
                hint="动作"
                keywords="theme dark light 明暗 深色 浅色"
                onSelect={() => run(onToggleTheme)}
              />
              <PaletteItem
                icon={PanelLeft}
                label={`${sidebarLabel}侧边栏`}
                hint="动作"
                keywords="sidebar collapse 折叠 展开"
                onSelect={() => run(onToggleSidebar)}
              />
              <PaletteItem
                icon={Copy}
                label="复制诊断信息"
                hint="动作"
                keywords="copy diagnostics 版本 环境"
                onSelect={() => run(onCopyDiagnostics)}
              />
              <PaletteItem
                icon={Eraser}
                label="清空日志"
                hint="动作"
                keywords="clear logs 诊断"
                onSelect={() => run(onClearLogs)}
              />
            </Command.Group>
          </Command.List>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 px-3.5 py-2 text-[length:var(--fs-2xs)] text-muted-foreground">
            <span className="flex items-center gap-1">
              <Check className="size-3" />↑↓ 选择
            </span>
            <span className="flex items-center gap-1">
              <ArrowRight className="size-3" />Enter 执行
            </span>
            <span className="ml-auto">Ctrl / ⌘ + K 打开</span>
          </div>
        </Command>
      </motion.div>
    </div>
  );
}

/** Sidebar affordance that looks like a search field but only opens the palette. */
export function CommandTrigger({
  onOpen,
  className,
}: {
  onOpen: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="打开命令面板"
      data-command-trigger
      className={cn(
        "flex w-full items-center gap-2 rounded-lg bg-background/70 px-2.5 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 dark:bg-white/[0.06]",
        className,
      )}
    >
      <Search className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">搜索…</span>
      <kbd className="num shrink-0 rounded bg-muted px-1 text-[length:var(--fs-2xs)] text-muted-foreground">
        Ctrl K
      </kbd>
    </button>
  );
}
