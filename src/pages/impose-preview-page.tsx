/**
 * 拼版 · 打印预览：纸张视角逐张校验，最后一键导出可打印 PDF。
 */
import { useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  Loader2,
  Printer,
} from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import { SegmentedControl } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { notify } from "@/lib/notify";
import type { PageMeta } from "@/lib/page-meta";

import { buildImposedPdf, downloadBytes, suggestedFileName } from "@/apps/impose/export-pdf";
import { PaperSurface } from "@/apps/impose/paper-view";
import { buildPlan, useImposeState } from "@/apps/impose/store";

export function ImposePreviewPage() {
  const state = useImposeState();
  const derived = useMemo(() => buildPlan(state), [state]);
  const plan = derived.plan;
  const [sheetIndex, setSheetIndex] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [viewMode, setViewMode] = useState<"single" | "all">("single");
  const [exporting, setExporting] = useState(false);

  const pagesBySheet = useMemo(() => {
    const map = new Map<number, typeof plan.pages>();
    for (const side of plan.pages) {
      const list = map.get(side.sheet) ?? [];
      list.push(side);
      map.set(side.sheet, list);
    }
    return map;
  }, [plan.pages]);

  const sectionOfSheet = useMemo(() => {
    const map = new Map<number, number>();
    for (const side of plan.pages) {
      if (!map.has(side.sheet)) map.set(side.sheet, side.section ?? 0);
    }
    return map;
  }, [plan.pages]);

  const multiSection = plan.sections.length > 1;
  const sectionCapacity =
    plan.sectionSheets > 0
      ? plan.sectionSheets * 4
      : Math.max(0, ...plan.sections.map((section) => section.pageCount));

  const currentSheet = Math.min(sheetIndex, Math.max(0, plan.sheets - 1));
  // plan.pages 的 sheet 是 0-based（第 0 张纸），旧代码按 1-based 取，
  // 会跳过第一张、把第二张当成"第 1 张"显示 —— 8 页 2-up 时看到 p.5/p.6。
  const currentSides = pagesBySheet.get(currentSheet) ?? [];
  const allSides = viewMode === "all" ? plan.pages.slice(0, 24) : currentSides;
  const truncated = viewMode === "all" && plan.pages.length > 24;

  async function handleExport() {
    if (plan.sides === 0) return;
    setExporting(true);
    try {
      const result = await buildImposedPdf(plan, derived.flat, { labels: state.layout.labels });
      const name = suggestedFileName(state.mode, plan.sides);
      downloadBytes(result.bytes, name);
      notify({
        title: "已生成打印文件",
        description:
          `${name} · ${plan.sides} 面 / ${result.drawnPages} 页` +
          (result.blankSlots > 0 ? ` · ${result.blankSlots} 个空白位` : "") +
          (result.warnings.length > 0 ? ` · ${result.warnings.length} 条警告` : ""),
        destructive: result.drawnPages === 0,
      });
    } catch (error) {
      notify({
        title: "导出失败",
        description: error instanceof Error ? error.message : String(error),
        destructive: true,
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="拼版 · 打印预览"
        subtitle="纸张视角：每张纸的正面和背面都在这里，编号与源页一一对应。导出前建议先试印一张。"
        trailing={
          <>
            <Badge variant="outline">
              {plan.sheets} 张 / {plan.sides} 面
            </Badge>
            {multiSection ? (
              <Badge variant="secondary">
                共 {plan.sections.length} 册 · 每册 ≤ {sectionCapacity} 页
              </Badge>
            ) : null}
            <Button size="sm" disabled={plan.sides === 0 || exporting} onClick={() => void handleExport()}>
              {exporting ? <Loader2 className="animate-spin" /> : <Download />}
              {exporting ? "生成中…" : "导出 PDF"}
            </Button>
          </>
        }
      />

      {plan.sides === 0 ? (
        <div className="mt-6">
          <Empty
            icon={<FileDown />}
            title="还没有可打印的页面"
            description="先到导入页添加文件，再在排版页选好拼版方式。"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  window.location.hash = "#/impose-import";
                }}
              >
                去导入
              </Button>
            }
          />
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              label="预览范围"
              size="sm"
              value={viewMode}
              onValueChange={(value) => setViewMode(value)}
              options={[
                { value: "single", label: "单张细看" },
                { value: "all", label: "连续对照" },
              ]}
            />

            {viewMode === "single" ? (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="上一张纸"
                  disabled={currentSheet === 0}
                  onClick={() => setSheetIndex(Math.max(0, currentSheet - 1))}
                >
                  <ChevronLeft />
                </Button>
                <Select
                  value={String(currentSheet + 1)}
                  onValueChange={(value) => setSheetIndex(Number(value) - 1)}
                >
                  <SelectTrigger className="h-8 w-[150px] text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: plan.sheets }, (_, index) => (
                      <SelectItem key={index} value={String(index + 1)}>
                        第 {multiSection ? `${(sectionOfSheet.get(index) ?? 0) + 1} 册 · ` : ""}
                        第 {index + 1} 张 / {plan.sheets}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="下一张纸"
                  disabled={currentSheet >= plan.sheets - 1}
                  onClick={() => setSheetIndex(Math.min(plan.sheets - 1, currentSheet + 1))}
                >
                  <ChevronRight />
                </Button>
              </div>
            ) : (
              <Badge variant="secondary">最多显示前 24 面</Badge>
            )}

            <div className="flex min-w-[180px] items-center gap-2">
              <span className="text-xs text-muted-foreground">缩放</span>
              <Slider
                className="w-32"
                value={[zoom]}
                min={40}
                max={100}
                step={5}
                onValueChange={([value]) => setZoom(value ?? 100)}
              />
              <span className="text-xs tabular-nums text-muted-foreground">{zoom}%</span>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  window.location.hash = "#/impose-layout";
                }}
              >
                回到排版
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  window.location.hash = "#/impose-bind";
                }}
              >
                <Printer /> 看装订
              </Button>
            </div>
          </div>

          {plan.warnings.length > 0 ? (
            <Alert variant="warning" title="生成前请确认" description={plan.warnings.slice(0, 3).join("\n")} />
          ) : null}

          {multiSection ? (
            <div className="flex flex-wrap items-center gap-2">
              {plan.sections.map((section) => (
                <Badge key={section.index} variant="outline" className="font-normal">
                  第 {section.index + 1} 册 · p.{section.startPage}–{section.endPage} · {section.sheets} 张
                </Badge>
              ))}
            </div>
          ) : null}

          <div
            className="grid gap-4"
            style={{
              width: `${zoom}%`,
              gridTemplateColumns: allSides.length > 1 ? "repeat(auto-fit, minmax(240px, 1fr))" : "minmax(0, 1fr)",
            }}
          >
            {allSides.map((side) => (
              <Card key={`${side.sheet}-${side.side}`} className="overflow-hidden">
                <CardHeader className="flex flex-row items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <CardTitle className="text-xs">
                      {multiSection ? `第 ${(side.section ?? 0) + 1} 册 · ` : ""}
                      第 {side.sheet + 1} 张 · {side.side === "front" ? "正面" : "背面"}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {side.pages
                        .filter((page) => page.sourcePage !== null)
                        .map((page) => `p.${page.sourcePage}`)
                        .join(" / ") || "整面空白"}
                    </CardDescription>
                  </div>
                  <Badge variant={side.side === "front" ? "secondary" : "outline"} className="shrink-0">
                    {side.side === "front" ? "A 面" : "B 面"}
                  </Badge>
                </CardHeader>
                <CardContent className="pt-0">
                  <PaperSurface plan={plan} side={side} flat={derived.flat} />
                </CardContent>
              </Card>
            ))}
          </div>

          {truncated ? (
            <p className="text-xs text-muted-foreground">
              共 {plan.sides} 面，这里只渲染了前 24 面；用"单张细看"逐张翻到底更省内存。
            </p>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">
                <Download className="size-4" /> 导出
              </CardTitle>
              <CardDescription>
                输出 {plan.sides} 面的 PDF，纸张 {Math.round((plan.paperWidthPt / 72) * 25.4)}×
                {Math.round((plan.paperHeightPt / 72) * 25.4)} mm；在打印对话框里选"实际大小 / 100%"，不要选适应页面。
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-2">
              <Button disabled={exporting} onClick={() => void handleExport()}>
                {exporting ? <Loader2 className="animate-spin" /> : <Download />}
                导出可打印 PDF
              </Button>
              <span className="text-xs text-muted-foreground">
                试印页码：{state.layout.labels ? "已开启" : "关闭"}；裁切标记：
                {state.layout.cropMarks ? "已开启" : "关闭"}
              </span>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export const route: PageMeta = {
  path: "/impose-preview",
  title: "拼版 · 打印预览",
  icon: "Table2",
  group: "主导航",
  order: 42,
  desc: "纸张视角逐张校验正反面与源页对应关系",
  status: "core",
  edition: "impose",
};

export default function ImposePreviewRoute() {
  return <ImposePreviewPage />;
}

