/**
 * 拼版 · 排版：模式、纸张、边距与细调；右侧实时给出张数、面数与第一张纸的落位。
 */
import { useMemo } from "react";
import {
  BookMarked,
  Columns2,
  Grid2x2,
  LayoutTemplate,
  Printer,
  RotateCcw,
  Square,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import type { PageMeta } from "@/lib/page-meta";

import type { AlignMode, BlankPolicy, DuplexFlip, ImpositionMode, Orientation, PaperKey, ScaleMode } from "@/apps/impose/engine/types";
import { PAPER_SIZES } from "@/apps/impose/engine/layout";
import { PRESETS, findPreset } from "@/apps/impose/engine/presets";
import { PaperSurface } from "@/apps/impose/paper-view";
import {
  applyPreset,
  buildPlan,
  resetAll,
  setLayout,
  setLayoutValue,
  setParams,
  setSectionSheets,
  setSettings,
  useImposeState,
} from "@/apps/impose/store";

const MODE_OPTIONS: { value: ImpositionMode; label: string; hint: string }[] = [
  { value: "single", label: "单页", hint: "一页一张纸，仅做边距与出血" },
  { value: "twoUp", label: "2-up", hint: "横版 A4 左右各一页，最常用的漫画拼版" },
  { value: "fourUp", label: "4-up", hint: "横版 A4 四格，小说/轻小说省纸" },
  { value: "booklet", label: "骑马钉", hint: "对折成小册子，页序自动重排" },
];

const ALIGN_OPTIONS: { value: AlignMode; label: string }[] = [
  { value: "center", label: "居中" },
  { value: "inner", label: "贴装订边" },
  { value: "fill", label: "撑满裁切" },
];

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-medium text-foreground">{label}</span>
        {hint ? <span className="text-xs tabular-nums text-muted-foreground">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function NumberField({
  value,
  suffix,
  min = 0,
  max = 60,
  step = 0.5,
  onChange,
}: {
  value: number;
  suffix: string;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="relative">
      <Input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, next)));
        }}
        className="h-8 pr-9 text-sm tabular-nums"
      />
      <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-muted-foreground">
        {suffix}
      </span>
    </div>
  );
}

export function ImposeLayoutPage() {
  const state = useImposeState();
  const preset = findPreset(state.presetId);
  const derived = useMemo(() => buildPlan(state), [state]);
  const plan = derived.plan;
  const firstSide = plan.pages[0] ?? null;
  const layout = state.layout;
  const sectionCapacity =
    state.sectionSheets > 0
      ? state.sectionSheets * 4
      : Math.max(0, ...plan.sections.map((section) => section.pageCount));
  const sectionSummary =
    plan.sections.length > 0
      ? `共 ${plan.sections.length} 册 · 每册 ≤ ${sectionCapacity} 页`
      : "暂无页面";

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="拼版 · 排版"
        subtitle="先选场景预设，再微调边距与缩放；右侧的数字会跟着变，改完再去预览。"
        trailing={
          <>
            <Badge variant="outline">
              {plan.sheets} 张纸 · {plan.sides} 面
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                resetAll();
              }}
            >
              <RotateCcw /> 恢复默认
            </Button>
          </>
        }
      />

      <div className="mt-5 flex flex-wrap items-start gap-2">
        {PRESETS.map((item) => {
          const active = item.id === state.presetId;
          return (
            <Button
              key={item.id}
              variant={active ? "default" : "outline"}
              size="sm"
              title={item.summary}
              onClick={() => applyPreset(item.id)}
            >
              {item.name}
            </Button>
          );
        })}
        {preset ? <p className="pt-1.5 text-xs text-muted-foreground">{preset.summary}</p> : null}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <LayoutTemplate className="size-4" /> 版式
              </CardTitle>
              <CardDescription>每张纸上放几页，决定了后面所有页序规则。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {MODE_OPTIONS.map((option) => {
                  const active = layout && state.mode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setParams({ mode: option.value })}
                      className={`flex flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors ${
                        active ? "border-primary bg-accent/70" : "border-border bg-background hover:bg-accent/40"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 text-sm font-medium">
                        {option.value === "single" ? <Square className="size-3.5" /> : null}
                        {option.value === "twoUp" ? <Columns2 className="size-3.5" /> : null}
                        {option.value === "fourUp" ? <Grid2x2 className="size-3.5" /> : null}
                        {option.value === "booklet" ? <BookMarked className="size-3.5" /> : null}
                        {option.label}
                      </span>
                      <span className="text-xs text-muted-foreground">{option.hint}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Row label="纸张">
                  <Select value={state.paper} onValueChange={(value) => setParams({ paper: value as PaperKey })}>
                    <SelectTrigger className="h-8 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PAPER_SIZES) as PaperKey[]).map((key) => (
                        <SelectItem key={key} value={key}>
                          {PAPER_SIZES[key].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Row>
                <Row label="方向" hint={plan.paperWidthPt > plan.paperHeightPt ? "横向（推荐）" : "纵向"}>
                  <SegmentedControl
                    label="纸张方向"
                    size="sm"
                    value={state.orientation}
                    onValueChange={(value) => setParams({ orientation: value as Orientation })}
                    options={[
                      { value: "landscape", label: "横向" },
                      { value: "portrait", label: "纵向" },
                    ]}
                  />
                </Row>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <Row label="翻页方向">
                  <SegmentedControl
                    label="翻页方向"
                    size="sm"
                    value={state.direction}
                    onValueChange={(value) => setParams({ direction: value })}
                    options={[
                      { value: "ltr", label: "左开本" },
                      { value: "rtl", label: "右开本（日漫）" },
                    ]}
                  />
                </Row>
                <Row label="双面">
                  <div className="flex items-center gap-2">
                    <Switch checked={state.duplex} onCheckedChange={(checked) => setParams({ duplex: checked })} />
                    <span className="text-xs text-muted-foreground">
                      {state.mode === "booklet" ? "骑马钉固定双面" : state.duplex ? "正反面各一版" : "只排正面"}
                    </span>
                  </div>
                </Row>
              </div>

              {state.mode === "booklet" ? (
                <Row label="分册" hint={state.sectionSheets > 0 ? `每册最多 ${state.sectionSheets} 张纸` : "整本一册"}>
                  <SegmentedControl
                    label="分册张数"
                    size="sm"
                    value={String(state.sectionSheets)}
                    onValueChange={(value) => setSectionSheets(Number(value))}
                    options={[
                      { value: "0", label: "不分册" },
                      { value: "3", label: "3 张/册" },
                      { value: "4", label: "4 张/册" },
                      { value: "6", label: "6 张/册" },
                    ]}
                  />
                  <p className="text-xs text-muted-foreground" data-section-summary>
                    {sectionSummary}
                  </p>
                </Row>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <Row label="翻面方式" hint="短边翻是默认；长边翻 = 像书一样翻">
                  <SegmentedControl
                    label="翻面方式"
                    size="sm"
                    disabled={!state.duplex && state.mode !== "booklet"}
                    value={state.duplexFlip}
                    onValueChange={(value) => setParams({ duplexFlip: value as DuplexFlip })}
                    options={[
                      { value: "short", label: "短边翻（默认）" },
                      { value: "long", label: "长边翻" },
                    ]}
                  />
                </Row>
                <Row label="补白位置">
                  <Select
                    value={state.blankPolicy}
                    onValueChange={(value) => setParams({ blankPolicy: value as BlankPolicy })}
                  >
                    <SelectTrigger className="h-8 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="beforeBackCover">插在封底之前</SelectItem>
                      <SelectItem value="append">补在末尾</SelectItem>
                    </SelectContent>
                  </Select>
                </Row>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Printer className="size-4" /> 细调
              </CardTitle>
              <CardDescription>边距按纸张外沿算，装订边是两页之间的中缝。</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <Row label="外边距">
                <NumberField
                  value={layout.marginMm}
                  suffix="mm"
                  max={40}
                  onChange={(value) => setLayoutValue("marginMm", value)}
                />
              </Row>
              <Row label="中缝间隔">
                <NumberField
                  value={layout.gutterMm}
                  suffix="mm"
                  max={30}
                  onChange={(value) => setLayoutValue("gutterMm", value)}
                />
              </Row>
              <Row label="出血预留">
                <NumberField
                  value={layout.bleedMm}
                  suffix="mm"
                  max={10}
                  onChange={(value) => setLayoutValue("bleedMm", value)}
                />
              </Row>
              <Row label="缩放方式">
                <SegmentedControl
                  label="缩放方式"
                  size="sm"
                  value={layout.scaleMode}
                  onValueChange={(value) => setLayout({ scaleMode: value as ScaleMode })}
                  options={[
                    { value: "fit", label: "自适应" },
                    { value: "fixed", label: "固定比例" },
                  ]}
                />
              </Row>
              <Row label="固定缩放" hint={`${layout.scalePercent}%`}>
                <Slider
                  value={[layout.scalePercent]}
                  min={40}
                  max={100}
                  step={1}
                  disabled={layout.scaleMode !== "fixed"}
                  onValueChange={([value]) => setLayoutValue("scalePercent", value ?? 100)}
                />
              </Row>
              <Row label="对齐">
                <Select value={layout.align} onValueChange={(value) => setLayout({ align: value as AlignMode })}>
                  <SelectTrigger className="h-8 text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALIGN_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Row>
              <Row label="自动旋转" hint="横页自动转 90°">
                <div className="flex h-8 items-center">
                  <Switch checked={layout.autoRotate} onCheckedChange={(checked) => setLayout({ autoRotate: checked })} />
                </div>
              </Row>
              <Row label="裁切标记">
                <div className="flex h-8 items-center">
                  <Switch checked={layout.cropMarks} onCheckedChange={(checked) => setLayout({ cropMarks: checked })} />
                </div>
              </Row>
              <Row label="试印页码">
                <div className="flex h-8 items-center">
                  <Switch checked={layout.labels} onCheckedChange={(checked) => setLayout({ labels: checked })} />
                </div>
              </Row>
            </CardContent>
          </Card>

          {plan.warnings.length > 0 ? (
            <Alert
              variant="warning"
              title="排版提示"
              description={plan.warnings.slice(0, 4).join("\n")}
            />
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">实时预估</CardTitle>
              <CardDescription>改参数即时重算，不需要生成文件。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <dl className="grid grid-cols-2 gap-y-2 text-xs">
                <dt className="text-muted-foreground">源页数</dt>
                <dd className="text-right tabular-nums">{plan.pageCount} 页</dd>
                <dt className="text-muted-foreground">打印纸</dt>
                <dd className="text-right tabular-nums">{plan.sheets} 张</dd>
                <dt className="text-muted-foreground">输出面数</dt>
                <dd className="text-right tabular-nums">{plan.sides} 面</dd>
                <dt className="text-muted-foreground">每张页数</dt>
                <dd className="text-right tabular-nums">{plan.perSheet} 页</dd>
                <dt className="text-muted-foreground">补白</dt>
                <dd className="text-right tabular-nums">{plan.paddedBy} 页</dd>
                <dt className="text-muted-foreground">缩放</dt>
                <dd className="text-right tabular-nums">{(plan.scale * 100).toFixed(0)}%</dd>
              </dl>
              <Separator />
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">纸面占用</span>
                <Badge variant="secondary">
                  {plan.paperWidthPt > 0 ? `${plan.cols} 列 × ${plan.rows} 行` : "—"}
                </Badge>
              </div>
              <Button
                onClick={() => {
                  window.location.hash = "#/impose-preview";
                }}
              >
                看打印预览
              </Button>
              <Button
                variant="outline"
                disabled={plan.sheets === 0}
                onClick={() => {
                  window.location.hash = "#/impose-bind";
                }}
              >
                看装订预览
              </Button>
            </CardContent>
          </Card>

          {firstSide ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">第一张纸</CardTitle>
                <CardDescription>
                  {firstSide.sheet + 1} 号纸 · {firstSide.side === "front" ? "正面" : "背面"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <PaperSurface plan={plan} side={firstSide} flat={derived.flat} />
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">设置</CardTitle>
              <CardDescription>显示单位与整机打印边距。</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <Row label="单位">
                <SegmentedControl
                  label="单位"
                  size="sm"
                  value={state.settings.units}
                  onValueChange={(value) => setSettings({ units: value })}
                  options={[
                    { value: "mm", label: "毫米" },
                    { value: "inch", label: "英寸" },
                  ]}
                />
              </Row>
              <Row label="整机打印边距" hint="打印机物理留白">
                <NumberField
                  value={state.settings.printMarginMm}
                  suffix="mm"
                  max={20}
                  onChange={(value) => setSettings({ printMarginMm: value })}
                />
              </Row>
              <p className="text-xs text-muted-foreground">
                预设会覆盖这些参数；改过参数后仍可点预设回到标准值。
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export const route: PageMeta = {
  path: "/impose-layout",
  title: "拼版 · 排版",
  icon: "Layers",
  group: "主导航",
  order: 41,
  desc: "选择 2-up / 4-up / 骑马钉，调边距、缩放与裁切标记",
  status: "core",
  edition: "impose",
};

export default function ImposeLayoutRoute() {
  return <ImposeLayoutPage />;
}

