/**
 * 拼版核心：先用"页序函数"决定每张纸每一面放哪些源页，再交给 layout 求几何。
 *
 * 关键公式（见 `.tmp/impose-research.md` 的推导与交叉验证）：
 *   N' = 补白后的总页数（骑马钉为 4 的倍数），i = 第 i 张纸（0 起，从外到内）。
 *   左开本（LTR） 正面：左 = N' - 2i，右 = 1 + 2i
 *                 背面：左 = 2 + 2i，右 = N' - 1 - 2i
 *   右开本（RTL） = 把每面的左右位置整体对调（不是镜像文字/图像）：
 *                 正面：左 = 1 + 2i，右 = N' - 2i
 *                 背面：左 = N' - 1 - 2i，右 = 2 + 2i
 *   不变量：任一面上两个页码之和恒为 N' + 1。
 *   长边翻面（duplexFlip = "long"）：背面整体旋转 180°，
 *   即格 (r, c) 取原 (R-1-r, C-1-c) 的内容，且该页额外旋转 180°。
 */

import {
  computeGrid,
  cropMarksFor,
  layoutSide,
  mmToPt,
} from "./layout";
import type {
  BlankPolicy,
  BindingDirection,
  CellSlot,
  DuplexFlip,
  ImposeInput,
  ImposedPlan,
  ImpositionMode,
  LaidSide,
  PlanSection,
  SidePlan,
} from "./types";

/** 每种模式的网格。骑马钉固定 2-up（一张横纸折成 4 页）。 */
export function gridForMode(mode: ImpositionMode): { cols: number; rows: number } {
  switch (mode) {
    case "single":
      return { cols: 1, rows: 1 };
    case "twoUp":
      return { cols: 2, rows: 1 };
    case "fourUp":
      return { cols: 2, rows: 2 };
    case "booklet":
      return { cols: 2, rows: 1 };
  }
}

/** 每面能放的页数。 */
export function perSheetFor(mode: ImpositionMode): number {
  const grid = gridForMode(mode);
  return grid.cols * grid.rows;
}

function rotateBy(rotation: 0 | 90 | 180 | 270, delta: 90 | 180): 0 | 90 | 180 | 270 {
  return ((rotation + delta) % 360) as 0 | 90 | 180 | 270;
}

/**
 * 逻辑页 → 源页的映射（补白 = null）。
 *
 * - append：白页补在最后（封底会变成白页）。
 * - beforeBackCover：白页插在最后一页之前，保住"最后一页 = 封底"。
 *   6 页补到 8 页 → [1,2,3,4,5,null,null,6]。
 */
export function buildSequence(
  pageCount: number,
  logicalPages: number,
  policy: BlankPolicy,
): (number | null)[] {
  const total = Math.max(0, logicalPages);
  const blanks = Math.max(0, total - pageCount);
  if (pageCount <= 0) return Array.from({ length: total }, () => null);
  if (blanks === 0) return Array.from({ length: total }, (_, index) => index + 1);

  const blanksArray = Array.from({ length: blanks }, () => null as number | null);
  if (policy === "beforeBackCover" && pageCount >= 2) {
    const head = Array.from({ length: pageCount - 1 }, (_, index) => index + 1);
    return [...head, ...blanksArray, pageCount];
  }
  const body = Array.from({ length: pageCount }, (_, index) => index + 1);
  return [...body, ...blanksArray];
}

/** 骑马钉某一面（正面/背面）的逻辑页号，按"左、右"顺序。 */
export function saddleFace(
  sheet: number,
  side: "front" | "back",
  logicalPages: number,
): [number, number] {
  if (side === "front") return [logicalPages - 2 * sheet, 1 + 2 * sheet];
  return [2 + 2 * sheet, logicalPages - 1 - 2 * sheet];
}

/** 普通 N-up 某一面（正面/背面）的逻辑页号，按阅读顺序。 */
function linearFace(
  sheet: number,
  side: "front" | "back",
  per: number,
  sidesPerSheet: number,
): number[] {
  const base = sheet * per * sidesPerSheet + (side === "front" ? 0 : per);
  return Array.from({ length: per }, (_, index) => base + index + 1);
}

interface SideSlotSpec {
  logical: number;
  page: number | null;
}

/**
 * 生成所有面。position 的确定分三步：
 * 1. 阅读顺序 → (row, col)（行优先，row 0 在最上）；
 * 2. RTL：列序镜像（第一页落到最右格）；
 * 3. 背面 + 长边翻面：位置整体旋转 180°（行列都反），内容再加 180°。
 */
export function buildSides(input: {
  pageCount: number;
  mode: ImpositionMode;
  direction: BindingDirection;
  duplexFlip: DuplexFlip;
  blankPolicy: BlankPolicy;
  duplex: boolean;
  /** 骑马钉分册：每册最多几张纸（每张 4 页），0 = 不分册。 */
  sectionSheets?: number;
}): {
  sides: SidePlan[];
  logicalPages: number;
  sheets: number;
  paddedBy: number;
  sequence: (number | null)[];
  sections: PlanSection[];
  sectionSheets: number;
} {
  const { cols, rows } = gridForMode(input.mode);
  const per = cols * rows;
  // 骑马钉靠折页，必须双面；其他模式允许单面（老打印机 / 手送纸）。
  const sidesPerSheet = input.mode === "booklet" || input.duplex ? 2 : 1;
  const sheetCells = per * sidesPerSheet;
  const sectionSheets =
    input.mode === "booklet" ? Math.max(0, Math.floor(input.sectionSheets ?? 0)) : 0;

  let sheets = 0;
  let logicalPages = 0;
  let paddedBy = 0;
  let sequence: (number | null)[] = [];
  const sections: PlanSection[] = [];
  // 全局张号 → 册号 / 册内逻辑页容量 / 册内逻辑页起点（0-based）。
  const sectionOfSheet: number[] = [];
  const sectionSlots: number[] = [];
  const sectionOffsets: number[] = [];

  if (input.pageCount <= 0) {
    // 空队列：没有面，也没有册。
  } else if (sectionSheets > 0) {
    // 分册骑马钉：每册最多 sectionSheets 张纸（4×N 页），最后一册补到 4 的倍数。
    // 每册独立套用 saddleFace，因此最后一册 4 页时按 N'=4 排，而不是按整册上限 16 排。
    const perSectionPages = sectionSheets * 4;
    const count = Math.max(1, Math.ceil(input.pageCount / perSectionPages));
    let nextSheet = 0;
    let nextLogical = 0;
    for (let section = 0; section < count; section += 1) {
      const startPage = section * perSectionPages + 1;
      const endPage = Math.min(input.pageCount, startPage + perSectionPages - 1);
      const pageCount = endPage - startPage + 1;
      const slots = Math.ceil(pageCount / 4) * 4;
      const local = buildSequence(pageCount, slots, input.blankPolicy).map((page) =>
        page === null ? null : page + startPage - 1,
      );
      sequence.push(...local);
      const sectionSheetCount = slots / 4;
      sections.push({
        index: section,
        startPage,
        endPage,
        pageCount,
        paddedPages: slots - pageCount,
        sheets: sectionSheetCount,
        fromSheet: nextSheet,
        toSheet: nextSheet + sectionSheetCount - 1,
      });
      sectionSlots.push(slots);
      sectionOffsets.push(nextLogical);
      for (let index = 0; index < sectionSheetCount; index += 1) {
        sectionOfSheet.push(section);
      }
      nextSheet += sectionSheetCount;
      nextLogical += slots;
    }
    sheets = nextSheet;
    logicalPages = nextLogical;
    paddedBy = Math.max(0, logicalPages - input.pageCount);
  } else {
    sheets = Math.ceil(input.pageCount / sheetCells);
    logicalPages = sheets * sheetCells;
    sequence = buildSequence(input.pageCount, logicalPages, input.blankPolicy);
    paddedBy = Math.max(0, logicalPages - input.pageCount);
    sections.push({
      index: 0,
      startPage: 1,
      endPage: input.pageCount,
      pageCount: input.pageCount,
      paddedPages: paddedBy,
      sheets,
      fromSheet: 0,
      toSheet: Math.max(0, sheets - 1),
    });
    sectionSlots.push(logicalPages);
    sectionOffsets.push(0);
    sectionOfSheet.push(...Array.from({ length: sheets }, () => 0));
  }

  const toSpec = (logical: number): SideSlotSpec => {
    const page = sequence[logical - 1] ?? null;
    return { logical, page };
  };

  const sideNames = sidesPerSheet === 2 ? (["front", "back"] as const) : (["front"] as const);

  const sides: SidePlan[] = [];
  for (let sheet = 0; sheet < sheets; sheet += 1) {
    const section = sectionOfSheet[sheet] ?? 0;
    const fromSheet = sections[section]?.fromSheet ?? 0;
    const localSheet = sheet - fromSheet;
    for (const sideName of sideNames) {
      const localLogicals =
        input.mode === "booklet"
          ? (saddleFace(localSheet, sideName, sectionSlots[section] ?? logicalPages) as number[])
          : linearFace(sheet, sideName, per, sidesPerSheet);
      const offset = sectionOffsets[section] ?? 0;
      const logicals =
        input.mode === "booklet" ? localLogicals.map((logical) => logical + offset) : localLogicals;
      const specs = logicals.map(toSpec);

      const cells: CellSlot[] = specs.map((spec, index) => {
        let row = Math.floor(index / cols);
        let col = index % cols;
        if (input.direction === "rtl") col = cols - 1 - col;
        let rotation: 0 | 90 | 180 | 270 = 0;
        if (sideName === "back" && input.duplexFlip === "long") {
          row = rows - 1 - row;
          col = cols - 1 - col;
          rotation = rotateBy(rotation, 180);
        }
        return { row, col, logical: spec.logical, page: spec.page, rotation };
      });

      sides.push({
        sheet,
        section,
        side: sideName,
        pdfPage: sides.length + 1,
        cells,
      });
    }
  }

  return { sides, logicalPages, sheets, paddedBy, sequence, sections, sectionSheets };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** 一步到位：页序 + 几何，返回可直接渲染/写 PDF 的计划。 */
export function impose(input: ImposeInput): ImposedPlan {
  const { cols, rows } = gridForMode(input.mode);
  const per = cols * rows;
  const { sides, logicalPages, sheets, paddedBy, sections, sectionSheets } = buildSides(input);
  const warnings: string[] = [];

  if (input.pageCount <= 0) warnings.push("队列里还没有页面。");
  if (paddedBy > 0) {
    const last = sections[sections.length - 1];
    if (sectionSheets > 0 && last) {
      warnings.push(
        `最后一册（第 ${last.index + 1} 册，${last.pageCount} 页）已补 ${last.paddedPages} 张白页` +
          (input.blankPolicy === "beforeBackCover" ? "（插在封底之前）。" : "（补在末尾）。"),
      );
    } else {
      warnings.push(
        input.blankPolicy === "beforeBackCover"
          ? `已补 ${paddedBy} 张白页（插在封底之前）。`
          : `已补 ${paddedBy} 张白页（补在末尾）。`,
      );
    }
  }
  if (input.mode === "booklet" && !input.duplex) {
    warnings.push("骑马钉必须双面打印，已按双面计算。");
  }
  if (input.mode === "booklet") {
    for (const section of sections) {
      if (section.pageCount > 60) {
        warnings.push(
          `第 ${section.index + 1} 册 ${section.pageCount} 页，超过家用订书机 40–60 页的舒适上限，建议减小每册张数。`,
        );
      }
    }
    if (sectionSheets > 0 && sections.length > 1) {
      warnings.push(
        `已按每册 ${sectionSheets} 张纸分 ${sections.length} 册，每册独立对折装订（共 ${sheets} 张纸）。`,
      );
    }
  }

  const grid = computeGrid(input.paperWidthPt, input.paperHeightPt, cols, rows, input.layout);
  warnings.push(...grid.warnings);

  const laid: LaidSide[] = sides.map((side) =>
    layoutSide(side, grid, {
      direction: input.direction,
      layout: input.layout,
      pageBoxes: input.pageBoxes,
    }),
  );

  const scales = laid
    .flatMap((side) => side.pages)
    .filter((page) => !page.blank && page.scale > 0)
    .map((page) => page.scale);
  const clipped = laid
    .flatMap((side) => side.pages)
    .filter((page) => page.clipped).length;
  if (clipped > 0) {
    warnings.push(`${clipped} 个位置超出格子，输出 PDF 时会按格子裁切。`);
  }

  const unknown = laid
    .flatMap((side) => side.pages)
    .filter((page) => !page.blank && page.scale === 0).length;
  if (unknown > 0) {
    warnings.push(`${unknown} 页尺寸未知，已按整格占位（文字流 EPUB 需先重排分页）。`);
  }

  return {
    paperWidthPt: input.paperWidthPt,
    paperHeightPt: input.paperHeightPt,
    cols,
    rows,
    perSheet: per,
    pageCount: input.pageCount,
    logicalPages,
    paddedBy,
    sheets,
    sides: laid.length,
    sections,
    sectionSheets,
    mode: input.mode,
    direction: input.direction,
    duplexFlip: input.duplexFlip,
    blankPolicy: input.blankPolicy,
    duplex: input.mode === "booklet" ? true : input.duplex,
    scale: median(scales),
    minScale: scales.length > 0 ? Math.min(...scales) : 0,
    maxScale: scales.length > 0 ? Math.max(...scales) : 0,
    pages: laid,
    cropMarks: input.layout.cropMarks
      ? cropMarksFor(grid, input.paperWidthPt, input.paperHeightPt)
      : [],
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* 书本模型（3D 装订预览用）：逻辑页在物理纸张上的位置 + 阅读跨页       */
/* ------------------------------------------------------------------ */

export interface BookPage {
  /** 1-based 逻辑页号。 */
  logical: number;
  /** 1-based 源页号，补白为 null。 */
  sourcePage: number | null;
  /** 0-based 册号；不分册 = 0。 */
  section: number;
  /** 0-based 第几张纸。 */
  sheet: number;
  side: "front" | "back";
  row: number;
  col: number;
}

export interface BookSpread {
  /** 展开后的左右两页，1-based 逻辑页；超出范围为 null。 */
  left: BookPage | null;
  right: BookPage | null;
  /** 0-based 册号（取左页，左页为空时取右页）。 */
  section: number;
}

/** 一个物理印刷面（一张纸的一面）。2-up 双面时它承载 2 个源页。 */
export interface BookFace {
  /** 0-based 第几张纸。 */
  sheet: number;
  /** 0-based 册号；不分册 = 0。 */
  section: number;
  side: "front" | "back";
  /** 0-based 面序号（= 打印顺序）。 */
  sideIndex: number;
  /** 这一面上的所有页面，按阅读顺序；补白位 sourcePage 为 null。 */
  cells: BookPage[];
  /** "第 1 张 · 正面" 这类显示名。 */
  label: string;
}

export interface BookModel {
  /**
   * 装订模型的单位：
   * - booklet：leaf = 逻辑页（对折后的一页），spreads 才是阅读跨页；
   * - stack（单页 / 2-up / 4-up）：leaf = 一个物理面（纸张的一面），
   *   因为 2-up 时一个面已经排了 2 个源页，不能再拆成源页当 leaf，
   *   否则书本页数（8）与打印面数（4）口径不一致。
   */
  kind: "booklet" | "stack";
  /** index = logical - 1 */
  pages: (BookPage | null)[];
  /** 封面单独一页，随后是 (2,3)(4,5)… 最后是封底（booklet 用）。 */
  spreads: BookSpread[];
  /** 一张"叶子"的正反面 = (2k-1, 2k)（booklet 用）。 */
  leaves: { front: BookPage | null; back: BookPage | null }[];
  /** 物理面列表，顺序 = 实际翻页顺序；stack 模式直接按它渲染。 */
  faces: BookFace[];
  sheetCount: number;
  logicalPages: number;
}

/**
 * 把拼版计划反查成"书本结构"：
 * 骑马钉时 1/2/3… 的阅读顺序与纸张正反面不是一一对应，
 * 这个函数给出"某一逻辑页印在第几张纸的哪一面哪一格"，3D 预览据此翻页。
 */
export function buildBook(plan: ImposedPlan): BookModel {
  const pages: (BookPage | null)[] = Array.from({ length: plan.logicalPages }, () => null);

  for (const side of plan.pages) {
    for (const cell of side.cells) {
      if (cell.logical === null) continue;
      pages[cell.logical - 1] = {
        logical: cell.logical,
        sourcePage: cell.page,
        section: side.section ?? 0,
        sheet: side.sheet,
        side: side.side,
        row: cell.row,
        col: cell.col,
      };
    }
  }

  const logicalPages = plan.logicalPages;
  const spreads: BookSpread[] = [];
  // 封面（1）单独一页；随后每两页一个跨页；封底单独收尾。
  for (let start = 2; start + 1 <= logicalPages; start += 2) {
    const left = pages[start - 1] ?? null;
    const right = pages[start] ?? null;
    spreads.push({
      left,
      right,
      section: (left ?? right)?.section ?? 0,
    });
  }

  const leaves: { front: BookPage | null; back: BookPage | null }[] = [];
  for (let index = 0; index < logicalPages; index += 2) {
    leaves.push({
      front: pages[index] ?? null,
      back: pages[index + 1] ?? null,
    });
  }

  const faces: BookFace[] = plan.pages.map((side, sideIndex) => ({
    sheet: side.sheet,
    section: side.section ?? 0,
    side: side.side,
    sideIndex,
    cells: side.cells
      .filter((cell) => cell.logical !== null)
      .map((cell) => ({
        logical: cell.logical as number,
        sourcePage: cell.page,
        section: side.section ?? 0,
        sheet: side.sheet,
        side: side.side,
        row: cell.row,
        col: cell.col,
      }))
      .sort((a, b) => a.row - b.row || a.col - b.col),
    label:
      (plan.sections.length > 1 ? `第 ${(side.section ?? 0) + 1} 册 · ` : "") +
      `第 ${side.sheet + 1} 张 · ${side.side === "front" ? "正面" : "背面"}`,
  }));

  return {
    kind: plan.mode === "booklet" ? "booklet" : "stack",
    pages,
    spreads,
    leaves,
    faces,
    sheetCount: plan.sheets,
    logicalPages,
  };
}

/** 预估用（UI 在参数变化时实时显示，不需要跑几何）。 */
export function estimateSheetCount(
  pageCount: number,
  mode: ImpositionMode,
  duplex = true,
): { sheets: number; sides: number; perSheet: number; logicalPages: number } {
  const per = perSheetFor(mode);
  const sidesPerSheet = mode === "booklet" || duplex ? 2 : 1;
  const sheets = pageCount > 0 ? Math.ceil(pageCount / (per * sidesPerSheet)) : 0;
  return {
    sheets,
    sides: sheets * sidesPerSheet,
    perSheet: per,
    logicalPages: sheets * per * sidesPerSheet,
  };
}

/** 与"一页一张"相比省下的纸张比例，0–1。 */
export function paperSaving(pageCount: number, mode: ImpositionMode, duplex = true): number {
  if (pageCount <= 0) return 0;
  const sheets = estimateSheetCount(pageCount, mode, duplex).sheets;
  const naive = Math.ceil(pageCount / 2);
  if (naive <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - sheets / naive));
}

/** 供 UI 显示：mm 输入 → pt，避免每个页面各写一遍。 */
export const mm = mmToPt;
