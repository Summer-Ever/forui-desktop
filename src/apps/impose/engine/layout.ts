/**
 * 排版几何：纸张 → 网格 → 每个格子里的页面落位（缩放 / 对齐 / 出血）/ 裁切标记。
 *
 * 坐标系与 PDF 一致：原点在纸的左下角，y 向上。所有长度单位 pt。
 */

import type {
  AlignMode,
  CellRect,
  CropMarkSegment,
  LayoutParams,
  LaidSide,
  Orientation,
  PageBox,
  PaperKey,
  PaperSize,
  PlacedPage,
  SidePlan,
} from "./types";

const MM_PER_INCH = 25.4;
const PT_PER_INCH = 72;

/** 1mm = 72/25.4 pt ≈ 2.8346pt。 */
export const PT_PER_MM = PT_PER_INCH / MM_PER_INCH;

export function mmToPt(mm: number): number {
  return mm * PT_PER_MM;
}

export function ptToMm(pt: number): number {
  return pt / PT_PER_MM;
}

/** JIS B4/B5 + ISO A4/A3 + US Letter，均为纵向尺寸（mm）。 */
export const PAPER_SIZES: Record<PaperKey, PaperSize> = {
  A4: { key: "A4", label: "A4 210×297", widthMm: 210, heightMm: 297 },
  A3: { key: "A3", label: "A3 297×420", widthMm: 297, heightMm: 420 },
  B4: { key: "B4", label: "B4 257×364", widthMm: 257, heightMm: 364 },
  B5: { key: "B5", label: "B5 182×257", widthMm: 182, heightMm: 257 },
  Letter: { key: "Letter", label: "Letter 8.5×11", widthMm: 215.9, heightMm: 279.4 },
};

/** 按方向解析纸张尺寸。 */
export function resolvePaper(
  key: PaperKey,
  orientation: Orientation,
): { widthPt: number; heightPt: number; widthMm: number; heightMm: number } {
  const paper = PAPER_SIZES[key];
  const shortSide = Math.min(paper.widthMm, paper.heightMm);
  const longSide = Math.max(paper.widthMm, paper.heightMm);
  const widthMm = orientation === "portrait" ? shortSide : longSide;
  const heightMm = orientation === "portrait" ? longSide : shortSide;
  return {
    widthMm,
    heightMm,
    widthPt: mmToPt(widthMm),
    heightPt: mmToPt(heightMm),
  };
}

export interface GridGeometry {
  margin: number;
  gutter: number;
  cellW: number;
  cellH: number;
  rects: CellRect[];
  warnings: string[];
}

/**
 * 把纸张扣掉外边距，切成 cols×rows 个格子。
 * 行序按阅读顺序：row 0 在最上面，PDF y 从下往上算。
 */
export function computeGrid(
  paperWidthPt: number,
  paperHeightPt: number,
  cols: number,
  rows: number,
  layout: LayoutParams,
): GridGeometry {
  const warnings: string[] = [];
  const margin = mmToPt(Math.max(0, layout.marginMm));
  const gutter = mmToPt(Math.max(0, layout.gutterMm));
  const availW = paperWidthPt - margin * 2;
  const availH = paperHeightPt - margin * 2;
  const cellW = (availW - gutter * (cols - 1)) / cols;
  const cellH = (availH - gutter * (rows - 1)) / rows;

  if (cellW <= 1 || cellH <= 1) {
    warnings.push("边距/间隔过大，格子已无可用面积，请调小边距或间隔。");
  }

  const rects: CellRect[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      rects.push({
        row,
        col,
        x: margin + col * (cellW + gutter),
        y: margin + (rows - 1 - row) * (cellH + gutter),
        width: Math.max(0, cellW),
        height: Math.max(0, cellH),
      });
    }
  }

  return { margin, gutter, cellW: Math.max(0, cellW), cellH: Math.max(0, cellH), rects, warnings };
}

/** 可视尺寸按 90/270 交换。 */
export function orientedBox(box: PageBox, rotation: 0 | 90 | 180 | 270): PageBox {
  return rotation === 90 || rotation === 270
    ? { widthPt: box.heightPt, heightPt: box.widthPt }
    : { widthPt: box.widthPt, heightPt: box.heightPt };
}

const EPS = 0.01;

function fitScale(
  usableW: number,
  usableH: number,
  box: PageBox,
  rotation: 0 | 90 | 180 | 270,
): number {
  const oriented = orientedBox(box, rotation);
  if (oriented.widthPt <= 0 || oriented.heightPt <= 0) return 0;
  return Math.min(usableW / oriented.widthPt, usableH / oriented.heightPt);
}

function coverScale(
  usableW: number,
  usableH: number,
  box: PageBox,
  rotation: 0 | 90 | 180 | 270,
): number {
  const oriented = orientedBox(box, rotation);
  if (oriented.widthPt <= 0 || oriented.heightPt <= 0) return 0;
  return Math.max(usableW / oriented.widthPt, usableH / oriented.heightPt);
}

export interface PlaceResult {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  scale: number;
  clipped: boolean;
}

/**
 * 把一个源页放进格子：
 * 1) 需要时自动转 90°（取缩放更大的那个朝向）；
 * 2) 按 scaleMode / align 求缩放；
 * 3) 按 align 求水平位置（inner 贴装订侧，随 RTL 镜像）。
 */
export function placeInCell(
  cell: CellRect,
  box: PageBox,
  preferredRotation: 0 | 90 | 180 | 270,
  layout: LayoutParams,
  direction: "ltr" | "rtl",
  autoRotate: boolean,
): PlaceResult {
  const bleed = mmToPt(Math.max(0, layout.bleedMm));
  const usableW = Math.max(1, cell.width - bleed * 2);
  const usableH = Math.max(1, cell.height - bleed * 2);

  let rotation = preferredRotation;
  if (autoRotate && box.widthPt > 0 && box.heightPt > 0) {
    const base = fitScale(usableW, usableH, box, rotation);
    const turned = fitScale(usableW, usableH, box, ((rotation + 90) % 360) as 0 | 90 | 180 | 270);
    if (turned > base * 1.001) rotation = ((rotation + 90) % 360) as 0 | 90 | 180 | 270;
  }

  const scale =
    layout.align === "fill"
      ? coverScale(usableW, usableH, box, rotation)
      : layout.scaleMode === "fixed"
        ? Math.max(0, layout.scalePercent) / 100
        : fitScale(usableW, usableH, box, rotation);

  const oriented = orientedBox(box, rotation);
  const width = oriented.widthPt * scale;
  const height = oriented.heightPt * scale;

  const align: AlignMode = layout.align;
  let x: number;
  if (align === "inner") {
    x = direction === "rtl" ? cell.x + cell.width - bleed - width : cell.x + bleed;
  } else {
    x = cell.x + (cell.width - width) / 2;
  }
  const y = cell.y + (cell.height - height) / 2;

  const clipped =
    width > cell.width + EPS * 10 || height > cell.height + EPS * 10 || scale <= 0;

  return { x, y, width, height, rotation, scale, clipped };
}

export interface LayoutSideOptions {
  direction: "ltr" | "rtl";
  layout: LayoutParams;
  pageBoxes: readonly PageBox[];
}

/** 计算一个面（纸张的一面）上所有页面的落位。 */
export function layoutSide(side: SidePlan, grid: GridGeometry, options: LayoutSideOptions): LaidSide {
  const { direction, layout, pageBoxes } = options;
  const pages: PlacedPage[] = [];

  for (const slot of side.cells) {
    const cell = grid.rects.find((rect) => rect.row === slot.row && rect.col === slot.col);
    if (!cell) continue;

    if (slot.page === null) {
      pages.push({
        row: slot.row,
        col: slot.col,
        logical: slot.logical,
        sourcePage: null,
        x: cell.x,
        y: cell.y,
        width: cell.width,
        height: cell.height,
        rotation: slot.rotation,
        scale: 0,
        blank: true,
        clipped: false,
      });
      continue;
    }

    const box = pageBoxes[slot.page - 1];
    if (!box || box.widthPt <= 0 || box.heightPt <= 0) {
      // 尺寸未知（例如文字流 EPUB 占位页）：退化成整格大小，由上层给出警告。
      pages.push({
        row: slot.row,
        col: slot.col,
        logical: slot.logical,
        sourcePage: slot.page,
        x: cell.x,
        y: cell.y,
        width: cell.width,
        height: cell.height,
        rotation: slot.rotation,
        scale: 0,
        blank: false,
        clipped: false,
      });
      continue;
    }

    const placed = placeInCell(cell, box, slot.rotation, layout, direction, layout.autoRotate);
    pages.push({
      row: slot.row,
      col: slot.col,
      logical: slot.logical,
      sourcePage: slot.page,
      x: placed.x,
      y: placed.y,
      width: placed.width,
      height: placed.height,
      rotation: placed.rotation,
      scale: placed.scale,
      blank: false,
      clipped: placed.clipped,
    });
  }

  return { ...side, pages, cellRects: grid.rects };
}

/**
 * 每个格子的四角画向外延伸的裁切标记（长 4mm，离格 1.5mm），
 * 与生产端"裁掉出血"的习惯一致；超出纸张的部分会被裁掉。
 */
export function cropMarksFor(
  grid: GridGeometry,
  paperWidthPt: number,
  paperHeightPt: number,
): CropMarkSegment[] {
  const len = mmToPt(4);
  const gap = mmToPt(1.5);
  const segments: CropMarkSegment[] = [];

  const pushClamped = (x1: number, y1: number, x2: number, y2: number) => {
    const cx1 = Math.min(Math.max(x1, 0), paperWidthPt);
    const cx2 = Math.min(Math.max(x2, 0), paperWidthPt);
    const cy1 = Math.min(Math.max(y1, 0), paperHeightPt);
    const cy2 = Math.min(Math.max(y2, 0), paperHeightPt);
    if (Math.abs(cx2 - cx1) < 0.5 && Math.abs(cy2 - cy1) < 0.5) return;
    segments.push({ x1: cx1, y1: cy1, x2: cx2, y2: cy2 });
  };

  for (const cell of grid.rects) {
    const left = cell.x;
    const right = cell.x + cell.width;
    const bottom = cell.y;
    const top = cell.y + cell.height;

    // 左下
    pushClamped(left - gap - len, bottom - gap, left - gap, bottom - gap);
    pushClamped(left - gap, bottom - gap - len, left - gap, bottom - gap);
    // 右下
    pushClamped(right + gap, bottom - gap, right + gap + len, bottom - gap);
    pushClamped(right + gap, bottom - gap - len, right + gap, bottom - gap);
    // 左上
    pushClamped(left - gap - len, top + gap, left - gap, top + gap);
    pushClamped(left - gap, top + gap, left - gap, top + gap + len);
    // 右上
    pushClamped(right + gap, top + gap, right + gap + len, top + gap);
    pushClamped(right + gap, top + gap, right + gap, top + gap + len);
  }

  return segments;
}
