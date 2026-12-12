import * as React from "react";
import {
  Bell,
  Check,
  EyeOff,
  Layers,
  Monitor,
  Moon,
  Palette,
  Power,
  Proportions,
  Sun,
  Terminal,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Tile, TileGroup } from "@/components/tile";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { notify } from "@/lib/notify";
import {
  ACCENT_LABELS,
  ACCENT_OPTIONS,
  DENSITY_OPTIONS,
  FONT_HEADING_OPTIONS,
  FONT_UI_OPTIONS,
  MAX_FONT_SCALE,
  MAX_UI_SCALE,
  MIN_FONT_SCALE,
  MIN_UI_SCALE,
  THEME_MODE_LABELS,
  THEME_MODE_ORDER,
  usePreferences,
  type Accent,
  type Density,
  type FontHeading,
  type FontUi,
  type ThemeMode,
} from "@/lib/preferences";
import {
  SETTING_FOCUS_LABELS,
  SETTING_ROW_IDS,
  subscribeFocusSetting,
  type SettingsFocusKey,
} from "@/lib/ui-focus";
import { log } from "@/lib/logs";
import {
  STARTUP_STATUS_TEXT,
  useStartupSettings,
  type StartupRow,
} from "@/lib/startup-settings";
import {
  applyDarkLevel,
  DARK_LEVEL_MAX,
  DARK_LEVEL_MIN,
} from "@/lib/theme";
import { cn } from "@/lib/utils";

export interface SettingsPageProps {
  /** Deep link from the command palette: scroll to that row and flash a ring. */
  focus?: { key: SettingsFocusKey; nonce: number } | null;
}

const THEME_ICONS: Record<ThemeMode, LucideIcon> = {
  system: Monitor,
  light: Sun,
  dark: Moon,
};

export function SettingsPage({ focus = null }: SettingsPageProps) {
  const {
    prefs,
    dark,
    setThemeMode,
    setDensity,
    setFollowSystemFontSize,
    setFontScale,
    setUiScale,
    setNotificationsEnabled,
    setHardwareAcceleration,
    setAccent,
    setFontUi,
    setFontHeading,
    setDarkLevel,
    reset,
  } = usePreferences();

  // Startup switches live in Rust (`settings_*`), not in localStorage. Until
  // those commands exist the rows degrade to an inline hint instead of
  // breaking the page — see `useStartupSettings`.
  const {
    settings: startup,
    status: startupStatus,
    hint: startupHint,
    pending: startupPending,
    toggle: toggleStartup,
  } = useStartupSettings();

  const startupBusy = startupStatus === "loading";
  const startupUsable = startupStatus !== "unavailable" && !startupBusy;
  const startupDetailsFor = (row: StartupRow) => {
    if (startupHint?.row === row) {
      return (
        <span className="text-xs text-destructive" role="status">
          {startupHint.text}
        </span>
      );
    }
    if (startupPending === row) {
      return <span className="text-xs text-muted-foreground">保存中…</span>;
    }
    if (startupStatus === "ready") return null;
    return (
      <span className="text-xs text-muted-foreground">
        {STARTUP_STATUS_TEXT[startupStatus]}
      </span>
    );
  };

  const [resetArmed, setResetArmed] = React.useState(false);
  const resetTimer = React.useRef<number | null>(null);
  const [highlight, setHighlight] = React.useState<SettingsFocusKey | null>(
    null,
  );

  // Palette deep link: scroll the row into view, ring it for two seconds, and
  // record why the user landed here. The shell hands the target down as a prop,
  // while pages reached through the registry can also hear it on the
  // `focusSetting` bus — both funnel into one idempotent apply step.
  const lastApply = React.useRef<{ key: SettingsFocusKey; at: number } | null>(
    null,
  );

  const applyFocus = React.useCallback((key: SettingsFocusKey) => {
    const now = Date.now();
    if (
      lastApply.current !== null &&
      lastApply.current.key === key &&
      now - lastApply.current.at < 400
    ) {
      return;
    }
    lastApply.current = { key, at: now };
    setHighlight(key);
    const node = document.getElementById(SETTING_ROW_IDS[key]);
    node?.scrollIntoView({ block: "center", behavior: "smooth" });
    log("info", "命令面板", `跳转到设置：${SETTING_FOCUS_LABELS[key]}`);
    window.setTimeout(() => setHighlight(null), 2000);
  }, []);

  React.useEffect(() => {
    if (focus) applyFocus(focus.key);
  }, [focus, applyFocus]);

  React.useEffect(() => subscribeFocusSetting(applyFocus), [applyFocus]);

  const ringFor = (key: SettingsFocusKey) =>
    highlight === key ? "ring-2 ring-inset ring-ring/60" : undefined;

  React.useEffect(
    () => () => {
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    },
    [],
  );

  const requestReset = () => {
    if (!resetArmed) {
      setResetArmed(true);
      resetTimer.current = window.setTimeout(() => {
        resetTimer.current = null;
        setResetArmed(false);
      }, 3000);
      return;
    }
    if (resetTimer.current !== null) {
      window.clearTimeout(resetTimer.current);
      resetTimer.current = null;
    }
    setResetArmed(false);
    reset();
    notify({
      icon: <Check className="size-4" />,
      title: "已恢复默认设置",
      description: "主题、通知、缩放与布局密度均已还原为初始值。",
    });
  };

  return (
    <div className="page-pad h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
        <SectionHeader
          title="系统设置"
          subtitle="管理桌面端外观主题、交互密度与本地偏好配置"
        />

        {/* 显示与缩放 */}
        <TileGroup
          label="显示与缩放"
          description="默认不跟随系统字体大小，可手动调节或开启跟随"
        >
          <Tile
            id={SETTING_ROW_IDS.followSystemFontSize}
            className={ringFor("followSystemFontSize")}
            icon={<Monitor />}
            title="跟随系统字体大小"
            subtitle="开启后在系统字体缩放基础上叠加下方「字体大小」"
            suffix={
              <Switch
                checked={prefs.followSystemFontSize}
                onCheckedChange={setFollowSystemFontSize}
                aria-label="跟随系统字体大小"
              />
            }
            onPress={() =>
              setFollowSystemFontSize(!prefs.followSystemFontSize)
            }
          />
          <ScaleSliderTile
            id={SETTING_ROW_IDS.fontSize}
            className={ringFor("fontSize")}
            icon={Type}
            title="字体大小"
            subtitle="仅缩放文字，不改变控件与间距"
            value={prefs.fontScale}
            min={MIN_FONT_SCALE}
            max={MAX_FONT_SCALE}
            onCommit={setFontScale}
          />
          <ScaleSliderTile
            id={SETTING_ROW_IDS.uiScale}
            className={ringFor("uiScale")}
            icon={Proportions}
            title="界面缩放"
            subtitle="整体放大或缩小界面（含间距与控件）"
            value={prefs.uiScale}
            min={MIN_UI_SCALE}
            max={MAX_UI_SCALE}
            onCommit={setUiScale}
          />
        </TileGroup>

        {/* 字体 */}
        <TileGroup
          label="字体"
          description="只使用本机已安装的字族，不下载任何 webfont"
        >
          <Tile
            id={SETTING_ROW_IDS.fontUi}
            className={ringFor("fontUi")}
            icon={<Type />}
            title="界面字体"
            subtitle="正文、控件与数字的字体"
            suffix={
              <OptionSegmented<FontUi>
                label="界面字体"
                value={prefs.fontUi}
                options={FONT_UI_OPTIONS}
                onChange={setFontUi}
              />
            }
          />
          <Tile
            id={SETTING_ROW_IDS.fontHeading}
            className={ringFor("fontHeading")}
            icon={<Palette />}
            title="标题字体"
            subtitle="页标题、卡片标题与侧栏品牌"
            suffix={
              <OptionSegmented<FontHeading>
                label="标题字体"
                value={prefs.fontHeading}
                options={FONT_HEADING_OPTIONS}
                onChange={setFontHeading}
              />
            }
          />
        </TileGroup>

        {/* 外观与主题 */}
        <TileGroup
          label="外观与主题"
          description="基于 Forui Neutral Desktop 主题系统"
        >
          <Tile
            id={SETTING_ROW_IDS.themeMode}
            className={ringFor("themeMode")}
            icon={React.createElement(THEME_ICONS[prefs.themeMode])}
            title="主题模式"
            subtitle="跟随系统或手动固定明暗外观"
            suffix={
              <div
                role="group"
                aria-label="主题模式"
                className="flex items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5"
              >
                {THEME_MODE_ORDER.map((mode) => {
                  const Icon = THEME_ICONS[mode];
                  const active = prefs.themeMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setThemeMode(mode)}
                      className={cn(
                        "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                        active
                          ? "bg-background font-medium text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Icon className="size-3.5" />
                      {THEME_MODE_LABELS[mode]}
                    </button>
                  );
                })}
              </div>
            }
          />
          <DarkLevelTile
            value={prefs.darkLevel}
            accent={prefs.accent}
            enabled={dark}
            onLive={setDarkLevel}
          />
          <Tile
            id={SETTING_ROW_IDS.accent}
            className={ringFor("accent")}
            icon={<Palette />}
            title="强调色"
            subtitle="主按钮、焦点环与选中态跟随该色；危险操作仍为红色"
            details={
              <span className="text-xs text-muted-foreground">
                {ACCENT_LABELS[prefs.accent]}
              </span>
            }
            suffix={
              <div
                role="radiogroup"
                aria-label="强调色"
                className="flex items-center gap-1"
                data-accent-swatches
              >
                {ACCENT_OPTIONS.map((option) => {
                  const active = prefs.accent === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={`强调色：${option.label}`}
                      title={option.label}
                      onClick={() => setAccent(option.value as Accent)}
                      className={cn(
                        "flex size-11 items-center justify-center rounded-full transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                        active &&
                          "ring-2 ring-ring ring-offset-2 ring-offset-card",
                      )}
                    >
                      <span
                        aria-hidden
                        className="size-5 rounded-full border border-black/10 dark:border-white/20"
                        style={{ backgroundColor: option.swatch }}
                      />
                    </button>
                  );
                })}
              </div>
            }
          />
          <Tile
            id={SETTING_ROW_IDS.density}
            className={ringFor("density")}
            icon={<Layers />}
            title="界面布局密度"
            subtitle="针对 Windows 键鼠操作优化的桌面间距"
            suffix={
              <div className="w-[180px] max-w-full">
                <Select
                  value={prefs.density}
                  onValueChange={(value) => setDensity(value as Density)}
                >
                  <SelectTrigger className="h-8 w-full text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DENSITY_OPTIONS.map((option) => (
                      <SelectItem
                        key={option.value}
                        value={option.value}
                        className="text-sm"
                      >
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            }
          />
        </TileGroup>

        {/* 桌面行为 */}
        <TileGroup label="桌面行为">
          <Tile
            icon={<Bell />}
            title="桌面通知提示"
            subtitle="在操作完成时显示 FToast 浮层反馈"
            suffix={
              <Switch
                checked={prefs.notificationsEnabled}
                onCheckedChange={setNotificationsEnabled}
                aria-label="桌面通知提示"
              />
            }
            onPress={() => setNotificationsEnabled(!prefs.notificationsEnabled)}
          />
          <Tile
            icon={<Terminal />}
            title="硬件加速渲染"
            subtitle="启用 Windows 桌面端 GPU 合成优化"
            suffix={
              <Switch
                checked={prefs.hardwareAcceleration}
                onCheckedChange={setHardwareAcceleration}
                aria-label="硬件加速渲染"
              />
            }
            onPress={() => setHardwareAcceleration(!prefs.hardwareAcceleration)}
          />
        </TileGroup>

        {/* 启动 */}
        <TileGroup
          label="启动"
          description="登录 Windows 后的启动方式，由桌面端原生能力控制"
        >
          <Tile
            id={SETTING_ROW_IDS.autostart}
            dataSettingRow="autostart"
            className={ringFor("autostart")}
            icon={<Power />}
            title="开机自启"
            subtitle="登录 Windows 后自动启动 Forui Desktop"
            details={startupDetailsFor("autostart")}
            suffix={
              <Switch
                checked={startup.autostart}
                disabled={!startupUsable || startupPending !== null}
                onCheckedChange={(next) => toggleStartup("autostart", next)}
                aria-label="开机自启"
              />
            }
            onPress={() => toggleStartup("autostart", !startup.autostart)}
          />
          <Tile
            id={SETTING_ROW_IDS.silentStart}
            dataSettingRow="silent-start"
            className={ringFor("silentStart")}
            icon={<EyeOff />}
            title="静默启动到托盘"
            subtitle="启动时不显示主窗口，直接驻留系统托盘"
            details={startupDetailsFor("silentStart")}
            suffix={
              <Switch
                checked={startup.silentStart}
                disabled={!startupUsable || startupPending !== null}
                onCheckedChange={(next) => toggleStartup("silentStart", next)}
                aria-label="静默启动到托盘"
              />
            }
            onPress={() => toggleStartup("silentStart", !startup.silentStart)}
          />
        </TileGroup>

        <div className="h-px w-full bg-border" />

        {/* 恢复默认配置 — two-step, no modal */}
        <div className="flex flex-wrap items-center gap-4 rounded-xl bg-card p-5">
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">
              恢复默认配置
            </span>
            <span className="text-sm leading-relaxed text-muted-foreground">
              将主题、通知、缩放与布局密度重置为初始骨架默认值。
            </span>
          </div>
          <Button
            variant={resetArmed ? "destructive" : "outline"}
            className="h-9 shrink-0 gap-1.5 px-3 text-sm"
            onClick={requestReset}
            aria-live="polite"
          >
            <Trash2 className="size-4" />
            {resetArmed ? "确认重置？（3 秒）" : "重置设置"}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface DarkLevelTileProps {
  value: number;
  accent: Accent;
  /** The ramp only exists in dark mode; in light the slider is inert. */
  enabled: boolean;
  onLive: (value: number) => void;
}

/**
 * 「暗色亮度」 — one slider that regenerates the whole dark palette.
 *
 * Dragging paints immediately through `applyDarkLevel` (a direct style write,
 * no React commit) and only settles into the preference store on release, so a
 * drag never re-renders the tree and never writes localStorage per pixel.
 */
function DarkLevelTile({
  value,
  accent,
  enabled,
  onLive,
}: DarkLevelTileProps) {
  const [draft, setDraft] = React.useState(value);

  React.useEffect(() => setDraft(value), [value]);

  return (
    <Tile
      icon={<Moon />}
      title="暗色亮度"
      subtitle={enabled ? "0 最暗 · 100 最浅，拖动即时生效" : "仅暗色主题生效"}
      suffix={
        <div
          className="flex w-[260px] max-w-full items-center gap-3"
          data-dark-level-row
          data-dark-level-enabled={enabled ? "true" : "false"}
        >
          <Slider
            min={DARK_LEVEL_MIN}
            max={DARK_LEVEL_MAX}
            step={1}
            value={[draft]}
            disabled={!enabled}
            aria-disabled={!enabled}
            aria-label="暗色亮度"
            onValueChange={([next]) => {
              setDraft(next);
              if (enabled) applyDarkLevel(next, accent);
            }}
            onValueCommit={([next]) => {
              if (enabled) onLive(next);
            }}
            className={cn("flex-1", !enabled && "opacity-50")}
          />
          <span className="num w-10 shrink-0 text-right text-sm text-muted-foreground">
            {draft}%
          </span>
        </div>
      }
    />
  );
}


interface OptionSegmentedProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Three-up segmented control, same visual language as the theme switcher. */
function OptionSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: OptionSegmentedProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex items-center gap-0.5 rounded-lg border border-border bg-muted/50 p-0.5"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            data-font-option={option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              active
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface ScaleSliderTileProps {
  id?: string;
  className?: string;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}

/**
 * Slider + percentage tile.
 *
 * Dragging only updates local `draft` state; the preference is committed once
 * on `onValueCommit` (pointer release). Writing global preferences on every
 * pointer move rebuilds the whole desktop tree per frame and stalls Windows
 * rendering — the exact bug the Flutter build fixed.
 */
function ScaleSliderTile({
  id,
  className,
  icon: Icon,
  title,
  subtitle,
  value,
  min,
  max,
  onCommit,
}: ScaleSliderTileProps) {
  const [draft, setDraft] = React.useState(value);

  React.useEffect(() => {
    setDraft(value);
  }, [value]);

  const normalized = (draft - min) / (max - min);

  return (
    <Tile
      id={id}
      className={className}
      icon={<Icon />}
      title={title}
      subtitle={subtitle}
      suffix={
        <div className="flex w-[260px] max-w-full items-center gap-3">
          <Slider
            className="min-w-[100px] flex-1"
            min={0}
            max={1}
            step={0.01}
            value={[normalized]}
            aria-label={title}
            onValueChange={(next) =>
              setDraft(min + (next[0] ?? 0) * (max - min))
            }
            onValueCommit={(next) => onCommit(min + (next[0] ?? 0) * (max - min))}
          />
          <span className="num w-[52px] shrink-0 text-right text-xs text-muted-foreground">
            {`${Math.round(draft * 100)}%`}
          </span>
        </div>
      }
    />
  );
}

export const route: import("@/lib/page-meta").PageMeta = { path: "/settings", title: "设置", icon: "Settings2", group: "工具", order: 20, desc: "外观主题、交互密度与本地偏好配置", status: "core" };

/** Registry adapter: forwards shell props so palette deep links keep working. */
export default function SettingsRoute(
  props: React.ComponentProps<typeof SettingsPage>,
) {
  return <SettingsPage {...props} />;
}
