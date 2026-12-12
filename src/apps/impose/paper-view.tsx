/**
 * 应用内的"纸面 / 跨页"领域渲染（不是 UI kit 组件）：
 * 只把 engine 算出的 pt 坐标换算成百分比，用 CSS 摆放缩略图与标记。
 */
import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { ImposedPlan, LaidSide, PlacedPage } from "./engine/types";
import type { BookModel, BookSpread } from "./engine/imposition";
import type { FlatPage, QueueFile } from "./model";
import { isRenderable, renderThumbnail } from "./thumbnails";
import type { Thumbnail } from "./thumbnails";

export function useThumbnail(file: QueueFile | null, index: number, width = 300): Thumbnail | null {
  const [thumb, setThumb] = useState<Thumbnail | null>(null);
  const key = file ? `${file.id}:${index}` : "";

  useEffect(() => {
    if (!file || !isRenderable(file)) {
      setThumb(null);
      return;
    }
    let cancelled = false;
    setThumb(null);
    renderThumbnail(file, index, width)
      .then((value) => {
        if (!cancelled) setThumb(value);
      })
      .catch(() => {
        if (!cancelled) setThumb(null);
      });
    return () => {
      cancelled = true;
    };
  }, [key, width]); // eslint-disable-line react-hooks/exhaustive-deps

  return thumb;
}

function percent(value: number, total: number): string {
  return `${(value / (total || 1)) * 100}%`;
}

function boxStyle(placed: PlacedPage, plan: ImposedPlan): CSSProperties {
  return {
    left: percent(placed.x, plan.paperWidthPt),
    top: percent(placed.y, plan.paperHeightPt),
    width: percent(placed.width, plan.paperWidthPt),
    height: percent(placed.height, plan.paperHeightPt),
  };
}

interface CellProps {
  placed: PlacedPage;
  plan: ImposedPlan;
  flat: readonly FlatPage[];
}

function CellImage({ placed, plan, flat }: CellProps) {
  const flatPage = placed.sourcePage === null ? null : (flat[placed.sourcePage - 1] ?? null);
  const thumb = useThumbnail(flatPage?.file ?? null, flatPage?.index ?? 0, 300);
  const quarter = placed.rotation === 90 || placed.rotation === 270;

  return (
    <div className="absolute overflow-hidden border border-border/70 bg-card" style={boxStyle(placed, plan)}>
      {thumb ? (
        <img
          src={thumb.url}
          alt={placed.sourcePage ? `第 ${placed.sourcePage} 页` : "空白页"}
          draggable={false}
          className="pointer-events-none select-none"
          style={{
            position: "absolute",
            left: "50%",
            top: "50%",
            width: quarter ? percent(placed.height, placed.width) : "100%",
            height: quarter ? percent(placed.width, placed.height) : "100%",
            transform: `translate(-50%, -50%) rotate(${placed.rotation}deg)`,
            objectFit: "contain",
          }}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-muted/40 text-muted-foreground">
          <span className="text-xs leading-none">{flatPage ? "载入中" : "空白"}</span>
        </div>
      )}
      {placed.sourcePage ? (
        <span className="absolute bottom-0.5 left-1 rounded-sm bg-background/80 px-1 text-xs leading-tight text-muted-foreground">
          {placed.sourcePage}
        </span>
      ) : null}
      {placed.clipped ? (
        <span className="absolute right-0.5 top-0.5 rounded-sm bg-destructive/10 px-1 text-xs leading-tight text-destructive">
          裁切
        </span>
      ) : null}
    </div>
  );
}

function CropMarks({ plan }: { plan: ImposedPlan }) {
  if (plan.cropMarks.length === 0) return null;
  return (
    <>
      {plan.cropMarks.map((mark, index) => {
        const horizontal = Math.abs(mark.y1 - mark.y2) < 0.01;
        const style: CSSProperties = horizontal
          ? {
              left: percent(Math.min(mark.x1, mark.x2), plan.paperWidthPt),
              top: percent(mark.y1, plan.paperHeightPt),
              width: percent(Math.abs(mark.x2 - mark.x1), plan.paperWidthPt),
              height: "1px",
            }
          : {
              left: percent(mark.x1, plan.paperWidthPt),
              top: percent(Math.min(mark.y1, mark.y2), plan.paperHeightPt),
              width: "1px",
              height: percent(Math.abs(mark.y2 - mark.y1), plan.paperHeightPt),
            };
        return <div key={index} className="absolute bg-foreground/25" style={style} />;
      })}
    </>
  );
}

interface PaperSurfaceProps {
  plan: ImposedPlan;
  side: LaidSide;
  flat: readonly FlatPage[];
  /** 纸张在页面上的最大宽度，交给父容器控制。 */
  className?: string;
}

/** 一张纸（正面或背面），纸张视角：左上角为纸面坐标原点。 */
export function PaperSurface({ plan, side, flat, className }: PaperSurfaceProps) {
  return (
    <div
      className={`relative w-full overflow-hidden border border-border bg-card shadow-sm ${className ?? ""}`}
      style={{ aspectRatio: `${plan.paperWidthPt} / ${plan.paperHeightPt}` }}
    >
      {side.pages.map((placed, index) => (
        <CellImage key={index} placed={placed} plan={plan} flat={flat} />
      ))}
      <CropMarks plan={plan} />
      <span className="absolute right-1 top-0.5 text-xs leading-tight text-muted-foreground">
        第 {side.sheet + 1} 张 · {side.side === "front" ? "正面" : "背面"}
      </span>
    </div>
  );
}

/** 装订预览用：把跨页里的两页按阅读方向摆到左右两侧。 */
export function spreadOrder(spread: BookSpread, direction: ImposedPlan["direction"]): { left: BookPageLike | null; right: BookPageLike | null } {
  return direction === "rtl"
    ? { left: spread.right, right: spread.left }
    : { left: spread.left, right: spread.right };
}

type BookPageLike = BookSpread["left"];

/** 单页渲染（封面 / 封底 / 跨页的一半），带页码标签。 */
export function BookLeaf({
  page,
  flat,
  direction,
  label,
}: {
  page: BookPageLike;
  flat: readonly FlatPage[];
  direction: ImposedPlan["direction"];
  label: string;
}) {
  const flatPage = page && page.sourcePage ? (flat[page.sourcePage - 1] ?? null) : null;
  const thumb = useThumbnail(flatPage?.file ?? null, flatPage?.index ?? 0, 360);
  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden border border-border bg-card">
      <div className="absolute inset-0 bg-card">
        {thumb ? (
          <img src={thumb.url} alt={label} className="h-full w-full object-contain" draggable={false} />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <span className="text-xs">{page ? "载入中" : "空白页"}</span>
          </div>
        )}
      </div>
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-background/85 px-2 py-1 text-xs leading-tight text-muted-foreground">
        <span>{label}</span>
        <span>{page?.sourcePage ? `源 p.${page.sourcePage}` : "—"}</span>
      </div>
      <span className="absolute left-1 top-1 rounded-sm bg-background/85 px-1 text-xs leading-tight text-muted-foreground">
        {direction === "rtl" ? "右开·从右翻" : "左开·从左翻"}
      </span>
    </div>
  );
}

/** 书本内页序号 → 跨页（0 = 封面）。 */
export function spreadsFor(book: BookModel): { index: number; spread: BookSpread | null }[] {
  const items: { index: number; spread: BookSpread | null }[] = [{ index: 0, spread: null }];
  book.spreads.forEach((spread, offset) => items.push({ index: offset + 1, spread }));
  return items;
}

/** 把跨页两页用等宽双栏摆开（装订预览的 3D 层直接复用它）。 */
export function SpreadFaces({
  spread,
  direction,
  flat,
}: {
  spread: BookSpread;
  direction: ImposedPlan["direction"];
  flat: readonly FlatPage[];
}) {
  const { left, right } = spreadOrder(spread, direction);
  const pages = useMemo(() => [left, right] as const, [left, right]);
  return (
    <>
      {pages.map((page, index) => (
        <div key={index} className="absolute inset-y-0 w-1/2" style={index === 0 ? { left: 0 } : { left: "50%" }} data-side={index === 0 ? "left" : "right"}>
          <BookLeaf page={page} flat={flat} direction={direction} label={page?.logical ? `第 ${page.logical} 页` : "空白页"} />
        </div>
      ))}
    </>
  );
}
