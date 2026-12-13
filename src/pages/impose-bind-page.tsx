/**
 * 拼版 · 装订预览：3D 书本视角，翻页检查装订顺序；右开本时书脊与翻页方向镜像。
 *
 * 两种装订口径（与打印预览页统一，见 BookModel.kind）：
 * - booklet（骑马钉）：leaf = 逻辑页，跨页才是阅读单位；封面/封底单独成页。
 * - stack（单页 / 2-up / 4-up）：leaf = 一个物理面（纸张的一面），
 *   2-up 时一面已经排了 2 个源页，所以翻页按"张"走：正面 → 背面 → 下一张。
 */
import { useEffect, useMemo, useState } from "react";
import { BookOpen, ChevronLeft, ChevronRight, Layers, RotateCcw } from "lucide-react";

import { SectionHeader } from "@/components/section-header";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import type { PageMeta } from "@/lib/page-meta";

import { buildBook } from "@/apps/impose/engine/imposition";
import type { BookFace, BookPage, BookSpread } from "@/apps/impose/engine/imposition";
import { BookLeaf, PaperSurface, spreadOrder } from "@/apps/impose/paper-view";
import { buildPlan, useImposeState } from "@/apps/impose/store";

type PageLike = BookPage | null;

interface ViewItem {
  kind: "cover" | "spread" | "back" | "face";
  spread: BookSpread | null;
  single: PageLike;
  face: BookFace | null;
  label: string;
}

interface FlipState {
  front: PageLike;
  back: PageLike;
  pivot: "left" | "right";
  sign: 1 | -1;
  /** 翻页过程中垫在纸片下面的两半页：被掀起的一侧已是新页，另一侧还是旧页。 */
  under: { left: PageLike; right: PageLike };
}

const FLIP_MS = 460;
const TURN_MS = 260;

export function ImposeBindPage() {
  const state = useImposeState();
  const derived = useMemo(() => buildPlan(state), [state]);
  const plan = derived.plan;
  const book = useMemo(() => buildBook(plan), [plan]);
  const [index, setIndex] = useState(0);
  const [flip, setFlip] = useState<FlipState | null>(null);
  const [angle, setAngle] = useState(0);
  const [turn, setTurn] = useState<{ dir: 1 | -1 } | null>(null);
  const [turnAngle, setTurnAngle] = useState(0);
  /** 正在播放的翻页：from = 当前底色页，to = 动画结束才提交的目标页。 */
  const [pending, setPending] = useState<{ from: number; to: number } | null>(null);

  const stack = book.kind === "stack";
  const multiSection = !stack && plan.sections.length > 1;

  const sectionRanges = useMemo(() => {
    let logical = 1;
    return plan.sections.map((section) => {
      const slots = Math.ceil(section.pageCount / 4) * 4;
      const range = { index: section.index, start: logical, end: logical + slots - 1 };
      logical += slots;
      return range;
    });
  }, [plan.sections]);

  const sectionTag = (section: number | undefined) =>
    plan.sections.length > 1 ? `第 ${(section ?? 0) + 1} 册 · ` : "";

  const pageLabel = (page: PageLike) =>
    page ? `${sectionTag(page.section)}第 ${page.logical} 页` : "空白页";

  const views = useMemo<ViewItem[]>(() => {
    if (stack) {
      return book.faces.map((face) => ({
        kind: "face" as const,
        spread: null,
        single: null,
        face,
        label: face.label,
      }));
    }
    if (multiSection) {
      // 每册是独立小册子：各自有封面、内部跨页与封底，册与册之间不共用跨页。
      const list: ViewItem[] = [];
      for (const range of sectionRanges) {
        const tag = `第 ${range.index + 1} 册 · `;
        list.push({
          kind: "cover",
          spread: null,
          single: book.pages[range.start - 1] ?? null,
          face: null,
          label: `${tag}封面`,
        });
        for (let start = range.start + 1; start + 1 <= range.end - 1; start += 2) {
          list.push({
            kind: "spread",
            spread: {
              left: book.pages[start - 1] ?? null,
              right: book.pages[start] ?? null,
              section: range.index,
            },
            single: null,
            face: null,
            label: `${tag}第 ${start}–${start + 1} 页`,
          });
        }
        list.push({
          kind: "back",
          spread: null,
          single: book.pages[range.end - 1] ?? null,
          face: null,
          label: `${tag}封底`,
        });
      }
      return list;
    }
    const list: ViewItem[] = [];
    const cover = book.pages[0] ?? null;
    list.push({ kind: "cover", spread: null, single: cover, face: null, label: "封面" });
    book.spreads.forEach((spread, offset) => {
      list.push({
        kind: "spread",
        spread,
        single: null,
        face: null,
        label: `第 ${offset * 2 + 2}–${offset * 2 + 3} 页`,
      });
    });
    if (book.logicalPages > 0 && book.logicalPages % 2 === 0) {
      list.push({
        kind: "back",
        spread: null,
        single: book.pages[book.logicalPages - 1] ?? null,
        face: null,
        label: "封底",
      });
    }
    return list;
  }, [book, stack, multiSection, sectionRanges]);

  const rtl = plan.direction === "rtl";
  const safeIndex = Math.min(index, Math.max(0, views.length - 1));
  const current = views[pending ? pending.from : safeIndex];
  const currentSide = stack && current?.face ? plan.pages[current.face.sideIndex] : null;

  const thicknessMm = useMemo(() => {
    const paper = 0.1;
    return plan.sheets * paper + (plan.sheets > 0 ? 0.4 : 0);
  }, [plan.sheets]);
  const spineWidth = Math.min(26, Math.max(4, plan.sheets * 0.7));

  useEffect(() => {
    if (!flip || !pending) return;
    setAngle(0);
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setAngle(flip.sign * 180));
    });
    // 纸片转到 180° 与底层新页严丝合缝后，同一帧提交页码并卸载纸片。
    const timer = setTimeout(() => {
      setIndex(pending.to);
      setPending(null);
      setFlip(null);
      setAngle(0);
    }, FLIP_MS);
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      clearTimeout(timer);
    };
  }, [flip, pending]);

  // stack 模式：整面翻入的轻动画（不旋转到可见的背面，避免与"翻张"语义混淆）。
  useEffect(() => {
    if (!turn || !pending) return;
    setTurnAngle(turn.dir > 0 ? -12 : 12);
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setTurnAngle(0));
    });
    const timer = setTimeout(() => {
      setIndex(pending.to);
      setPending(null);
      setTurn(null);
      setTurnAngle(0);
    }, TURN_MS);
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      clearTimeout(timer);
    };
  }, [turn, pending]);

  function pagesOf(view: ViewItem): { left: PageLike; right: PageLike } {
    if (!view.spread) return { left: null, right: null };
    return spreadOrder(view.spread, plan.direction);
  }

  function go(delta: 1 | -1) {
    if (flip || turn) return;
    const target = safeIndex + delta;
    if (target < 0 || target >= views.length) return;
    const from = views[safeIndex];
    const to = views[target];
    if (stack) {
      setPending({ from: safeIndex, to: target });
      setTurn({ dir: delta });
      return;
    }
    if (from.kind !== "spread" || to.kind !== "spread") {
      setIndex(target);
      return;
    }

    const before = pagesOf(from);
    const after = pagesOf(to);
    const forward = delta > 0;
    setPending({ from: safeIndex, to: target });
    const next: Omit<FlipState, "under"> = forward
      ? rtl
        ? { front: before.left, back: after.right, pivot: "right", sign: 1 }
        : { front: before.right, back: after.left, pivot: "left", sign: -1 }
      : rtl
        ? { front: before.right, back: after.left, pivot: "left", sign: -1 }
        : { front: before.left, back: after.right, pivot: "right", sign: 1 };
    // pivot=left 的纸片压在右半，翻起后右半露出新页；pivot=right 反之。
    const sheetOnRight = next.pivot === "left";
    setFlip({
      ...next,
      under: sheetOnRight
        ? { left: before.left, right: after.right }
        : { left: after.left, right: before.right },
    });
  }

  const spread = current?.spread ?? null;
  const faces = current ? pagesOf(current) : { left: null, right: null };
  const baseFaces = flip ? flip.under : faces;

  const pageCountLabel = stack
    ? `${safeIndex + 1} / ${views.length} 面 · ${plan.sheets} 张纸 · ${plan.pageCount} 页 · 每面 ${plan.cols}×${plan.rows} 格`
    : multiSection
      ? `${safeIndex + 1} / ${views.length} · 共 ${plan.sections.length} 册 · ${book.logicalPages} 个逻辑页`
      : `${safeIndex + 1} / ${views.length} · 共 ${book.logicalPages} 个逻辑页`;

  return (
    <div className="page-pad h-full overflow-y-auto">
      <SectionHeader
        title="拼版 · 装订预览"
        subtitle={
          stack
            ? "按纸张顺序翻：正面、背面、下一张。每面就是装订后的一个 leaf，右开本时整本书镜面翻转。"
            : "按装订后的顺序翻页：确认封面、跨页与封底的位置，右开本时整个书本会镜像。"
        }
        trailing={
          <>
            <Badge variant="outline">{rtl ? "右开本 · 从右往左" : "左开本 · 从左往右"}</Badge>
            <Badge variant="secondary">
              {stack ? `${plan.sheets} 张纸 / ${plan.sides} 面` : `${book.logicalPages} 逻辑页`}
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setIndex(0);
                setFlip(null);
                setTurn(null);
                setPending(null);
              }}
            >
              <RotateCcw /> 回到开头
            </Button>
          </>
        }
      />

      {views.length === 0 ? (
        <div className="mt-6">
          <Empty
            icon={<BookOpen />}
            title="还没有装订内容"
            description="导入文件并选好拼版参数后，这里会按装订顺序重建小册子。"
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
        <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <div className="min-w-0">
                  <CardTitle className="text-sm">
                    {current?.label}
                    {current?.kind === "spread" ? " · 跨页" : ""}
                  </CardTitle>
                  {plan.mode === "booklet" ? (
                    <CardDescription className="flex flex-wrap items-center gap-1.5 text-xs">
                      {pageCountLabel}
                      <Badge variant="secondary" className="whitespace-nowrap text-[10px] font-normal">
                        骑马钉 · 对折{multiSection ? ` · 共 ${plan.sections.length} 册` : ""}
                      </Badge>
                    </CardDescription>
                  ) : (
                    <CardDescription className="text-xs">{pageCountLabel}</CardDescription>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={rtl ? "后一页（向右翻）" : "前一页（向左翻）"}
                    disabled={safeIndex === 0}
                    onClick={() => go(-1)}
                  >
                    <ChevronLeft />
                    上一页
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={rtl ? "前一页（向左翻）" : "后一页（向右翻）"}
                    disabled={safeIndex >= views.length - 1}
                    onClick={() => go(1)}
                  >
                    下一页
                    <ChevronRight />
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {/* 3D 舞台：perspective + rotateY/rotateX，不使用 scale */}
                <div
                  className="relative mx-auto w-full max-w-[860px] select-none"
                  style={{ perspective: "1800px", perspectiveOrigin: "50% 40%" }}
                >
                  <div
                    className="relative mx-auto"
                    data-view-debug={JSON.stringify({
                      index: safeIndex,
                      views: views.length,
                      flip: flip ? flip.pivot : null,
                      pending: pending ? `${pending.from}>${pending.to}` : null,
                      turn: turn ? turn.dir : null,
                    })}
                    style={{
                      aspectRatio: "1.414 / 1",
                      transformStyle: "preserve-3d",
                      transform: `rotateX(7deg) rotateY(${rtl ? 9 : -9}deg)`,
                      transition: "transform 320ms ease",
                    }}
                  >
                    {/* 书脊：厚度随张数变化，RTL 时位置不变但翻页方向镜像 */}
                    <div
                      aria-hidden
                      className="absolute inset-y-0 left-1/2 -translate-x-1/2 rounded-sm border border-border bg-border"
                      style={{ width: `${spineWidth}px`, transform: "translateZ(-1px)" }}
                    />

                    {/* 骑马钉的识别特征就在中缝：整叠纸对折，再在两颗钉处分订。
                        普通装订（胶装/线圈）没有折痕和钉脚，所以这里只给 booklet 画。 */}
                    {plan.mode === "booklet" ? (
                      <>
                        <span
                          aria-hidden
                          className="pointer-events-none absolute inset-y-0 left-0 w-1/2"
                          style={{
                            transform: "translateZ(1px)",
                            background:
                              "linear-gradient(90deg, transparent 55%, color-mix(in oklab, var(--foreground) 10%, transparent) 88%, color-mix(in oklab, var(--foreground) 20%, transparent))",
                          }}
                        />
                        <span
                          aria-hidden
                          className="pointer-events-none absolute inset-y-0 right-0 w-1/2"
                          style={{
                            transform: "translateZ(1px)",
                            background:
                              "linear-gradient(270deg, transparent 55%, color-mix(in oklab, var(--foreground) 10%, transparent) 88%, color-mix(in oklab, var(--foreground) 20%, transparent))",
                          }}
                        />
                        <span
                          aria-hidden
                          data-booklet-crease
                          className="pointer-events-none absolute inset-y-0 left-1/2 w-8 -translate-x-1/2"
                          style={{
                            transform: "translateZ(2px)",
                            background:
                              "linear-gradient(90deg, transparent, color-mix(in oklab, var(--foreground) 14%, transparent) 46%, color-mix(in oklab, var(--foreground) 22%, transparent) 50%, color-mix(in oklab, var(--foreground) 14%, transparent) 54%, transparent)",
                          }}
                        />
                        {[24, 72].map((top) => (
                          <span
                            key={top}
                            aria-hidden
                            data-booklet-staple
                            className="pointer-events-none absolute left-1/2 -translate-x-1/2 rounded-[2px] bg-foreground/50 shadow-[0_0_0_1.5px_var(--card)]"
                            style={{ top: `${top}%`, width: "22px", height: "3px", transform: "translateZ(3px)" }}
                          />
                        ))}
                      </>
                    ) : null}

                    {stack ? (
                      <div
                        className="absolute inset-0 overflow-hidden rounded-sm border border-border bg-card"
                        style={{
                          transformOrigin: rtl ? "right center" : "left center",
                          transform: `rotateY(${turnAngle}deg)`,
                          transition: turn ? `transform ${TURN_MS}ms ease` : "none",
                          backfaceVisibility: "hidden",
                        }}
                      >
                        {currentSide ? (
                          <PaperSurface plan={plan} side={currentSide} flat={derived.flat} />
                        ) : null}
                      </div>
                    ) : current?.kind === "spread" && spread ? (
                      <>
                        <div
                          className="absolute inset-y-0 w-1/2 overflow-hidden rounded-l-sm border border-border bg-card"
                          style={{
                            left: 0,
                            transformOrigin: "right center",
                            transform: "rotateY(6deg)",
                            backfaceVisibility: "hidden",
                          }}
                        >
                          <BookLeaf
                            page={baseFaces.left}
                            flat={derived.flat}
                            direction={plan.direction}
                            label={pageLabel(baseFaces.left)}
                          />
                        </div>
                        <div
                          className="absolute inset-y-0 w-1/2 overflow-hidden rounded-r-sm border border-border bg-card"
                          style={{
                            left: "50%",
                            transformOrigin: "left center",
                            transform: "rotateY(-6deg)",
                            backfaceVisibility: "hidden",
                          }}
                        >
                          <BookLeaf
                            page={baseFaces.right}
                            flat={derived.flat}
                            direction={plan.direction}
                            label={pageLabel(baseFaces.right)}
                          />
                        </div>
                      </>
                    ) : (
                      <div
                        className="absolute inset-y-0 left-1/2 w-1/2 overflow-hidden rounded-r-sm border border-border bg-card"
                        style={{ transformStyle: "preserve-3d" }}
                      >
                        <BookLeaf
                          page={current?.single ?? null}
                          flat={derived.flat}
                          direction={plan.direction}
                          label={current?.label ?? "封面"}
                        />
                      </div>
                    )}

                    {/* 骑马钉翻页：一张纸绕书脊旋转，正反两面分别是旧页与新页 */}
                    {!stack && flip ? (
                      <div
                        className="absolute inset-y-0 w-1/2"
                        style={{
                          left: flip.pivot === "left" ? "50%" : 0,
                          transformOrigin: flip.pivot === "left" ? "left center" : "right center",
                          transformStyle: "preserve-3d",
                          transform: `rotateY(${angle}deg)`,
                          transition: `transform ${FLIP_MS}ms cubic-bezier(0.22, 0.61, 0.36, 1)`,
                        }}
                      >
                        <div
                          className="absolute inset-0 overflow-hidden border border-border bg-card"
                          style={{ backfaceVisibility: "hidden" }}
                        >
                          <BookLeaf
                            page={flip.front}
                            flat={derived.flat}
                            direction={plan.direction}
                            label={pageLabel(flip.front)}
                          />
                        </div>
                        <div
                          className="absolute inset-0 overflow-hidden border border-border bg-card"
                          style={{
                            backfaceVisibility: "hidden",
                            transform: "rotateY(180deg)",
                          }}
                        >
                          <BookLeaf
                            page={flip.back}
                            flat={derived.flat}
                            direction={plan.direction}
                            label={pageLabel(flip.back)}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    书脊厚度约 {thicknessMm.toFixed(1)} mm（{plan.sheets} 张纸 × 0.1 mm + 封面）
                  </span>
                  <span>
                    {stack
                      ? rtl
                        ? "右开：书脊在右手侧，按张从右往左翻"
                        : "左开：书脊在左手侧，按张从左往右翻"
                      : rtl
                        ? "右开：书脊在右手的翻页侧，从右往左翻"
                        : "左开：书脊在左手侧，从左往右翻"}
                  </span>
                </div>
              </CardContent>
            </Card>

            {stack && current?.face ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {current.face.cells.map((page) => (
                  <Card key={`${page.logical}-${page.sheet}-${page.side}`}>
                    <CardHeader className="py-2">
                      <CardTitle className="text-xs">
                        第 {page.logical} 个逻辑页 · 第 {page.sheet + 1} 张{" "}
                        {page.side === "front" ? "正面" : "背面"}
                      </CardTitle>
                      <CardDescription className="text-xs">
                        源第 {page.sourcePage ?? "—"} 页 · 格子 行 {page.row + 1} / 列 {page.col + 1}
                      </CardDescription>
                    </CardHeader>
                  </Card>
                ))}
              </div>
            ) : current?.kind === "spread" && spread ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {[spread.left, spread.right].map((page, offset) => (
                  <Card key={offset}>
                    <CardHeader className="py-2">
                      <CardTitle className="text-xs">
                        {offset === 0 ? "前半页" : "后半页"} · 逻辑第 {page?.logical ?? "—"} 页
                      </CardTitle>
                      <CardDescription className="text-xs">
                        源第 {page?.sourcePage ?? "—"} 页 · 第 {page ? page.sheet + 1 : "—"} 张纸 ·{" "}
                        {page ? (page.side === "front" ? "正面" : "背面") : "—"}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="pt-0 text-xs text-muted-foreground">
                      {page ? (
                        <span>
                          格子 行 {page.row + 1} / 列 {page.col + 1}
                        </span>
                      ) : (
                        <span>空白位</span>
                      )}
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">翻页方向</CardTitle>
                <CardDescription>改方向会立刻重排页序与书脊朝向。</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                <Button variant={rtl ? "outline" : "default"} size="sm" disabled>
                  当前：{rtl ? "右开本" : "左开本"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    window.location.hash = "#/impose-layout";
                  }}
                >
                  去排版页切换
                </Button>
                <Separator />
                <p className="text-xs text-muted-foreground">
                  {stack
                    ? "右开本：书脊在右侧，翻页方向与左开本相反；本页按「张」翻，正/背即同一张纸的两面。"
                    : "右开本时，封面在右侧、翻页向左；同一跨页里偶数页在左、奇数页在右。"}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Layers className="size-4" /> {stack ? "纸面顺序" : "装订顺序"}
                </CardTitle>
                <CardDescription>
                  {stack
                    ? "面序 → 张/正背 → 源页，核对每张纸的两面是否连续。"
                    : "逻辑页 → 实际纸面位置，核对页码是否跳号。"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ScrollArea maxHeight={360}>
                  {stack ? (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-muted-foreground">
                          <th className="py-1 text-left font-medium">面</th>
                          <th className="py-1 text-left font-medium">张/面</th>
                          <th className="py-1 text-left font-medium">源页</th>
                        </tr>
                      </thead>
                      <tbody>
                        {book.faces.map((face) => (
                          <tr key={`${face.sheet}-${face.side}`} className="border-t border-border/60">
                            <td className="py-1 tabular-nums text-foreground">{face.sideIndex + 1}</td>
                            <td className="py-1 text-muted-foreground">
                              {face.sheet + 1} 张 · {face.side === "front" ? "正" : "背"}
                            </td>
                            <td className="py-1 tabular-nums text-muted-foreground">
                              {face.cells.map((cell) => (cell.sourcePage ? `p.${cell.sourcePage}` : "空白")).join(" / ")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-muted-foreground">
                          <th className="py-1 text-left font-medium">逻辑页</th>
                          <th className="py-1 text-left font-medium">源页</th>
                          <th className="py-1 text-left font-medium">张/面</th>
                          <th className="py-1 text-left font-medium">位置</th>
                        </tr>
                      </thead>
                      <tbody>
                        {book.pages.map((page, offset) =>
                          page ? (
                            <tr key={offset} className="border-t border-border/60">
                              <td className="py-1 tabular-nums text-foreground">{page.logical}</td>
                              <td className="py-1 tabular-nums text-muted-foreground">
                                {page.sourcePage ?? "空白"}
                              </td>
                              <td className="py-1 text-muted-foreground">
                                {multiSection ? `第 ${page.section + 1} 册 · ` : ""}
                                {page.sheet + 1} 张 · {page.side === "front" ? "正" : "背"}
                              </td>
                              <td className="py-1 text-muted-foreground">
                                {page.row + 1}行{page.col + 1}列
                              </td>
                            </tr>
                          ) : (
                            <tr key={offset} className="border-t border-border/60 text-muted-foreground">
                              <td className="py-1 tabular-nums">{offset + 1}</td>
                              <td className="py-1">空白</td>
                              <td className="py-1">—</td>
                              <td className="py-1">—</td>
                            </tr>
                          ),
                        )}
                      </tbody>
                    </table>
                  )}
                </ScrollArea>
              </CardContent>
            </Card>

            {plan.mode === "booklet" ? (
              <Alert
                variant="info"
                title="骑马钉小册子"
                description={
                  multiSection
                    ? `共 ${plan.sections.length} 册（每册 ≤ ${plan.sectionSheets * 4} 页），合计 ${plan.sheets} 张纸；每册独立对折装订，打印时选"双面 · 短边翻"。`
                    : `共 ${plan.logicalPages} 个逻辑页，需 ${plan.sheets} 张纸对折成 ${plan.sheets * 4} 页小册子；打印时选"双面 · 短边翻"。`
                }
              />
            ) : (
              <Alert
                variant="info"
                title={`${plan.mode === "twoUp" ? "2-up" : plan.mode === "fourUp" ? "4-up" : "单页"} 装订口径`}
                description={`本页把「一张纸的一面」当作一个 leaf（当前 ${plan.sheets} 张 / ${plan.sides} 面），与打印预览一一对应；${
                  plan.mode === "twoUp"
                    ? "每面 2 个源页，沿中缝对折或裁开后按张装订。"
                    : plan.mode === "fourUp"
                      ? "每面 4 个源页，裁开后叠成小册子。"
                      : "每面 1 个源页。"
                }`}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export const route: PageMeta = {
  path: "/impose-bind",
  title: "拼版 · 装订预览",
  icon: "ScrollText",
  group: "主导航",
  order: 43,
  desc: "3D 书本翻页，校验装订顺序与左/右开本朝向",
  status: "core",
  edition: "impose",
};

export default function ImposeBindRoute() {
  return <ImposeBindPage />;
}

