/**
 * 拼版引擎的公共类型。
 *
 * 约束：本目录是**纯 TypeScript**，不 import React / pdf-lib / pdfjs / DOM，
 * 因此可以在 Node 里直接跑单测（见 `.tmp/impose-engine-test.mjs`）。
 * 几何单位统一为 PDF 用户空间 pt；只有面向用户的输入（边距/纸张）用 mm。
 */

/** 用户可见单位。换算只在展示层做，引擎内部永远是 pt。 */
export type Units = "mm" | "inch";

export type PaperKey = "A4" | "A3" | "B4" | "B5" | "Letter";

export interface PaperSize {
  key: PaperKey;
  label: string;
  /** 纵向（portrait）宽高，mm。 */
  widthMm: number;
  heightMm: number;
}

export type Orientation = "portrait" | "landscape";

/**
 * 拼版模式：
 * - single  每面 1 页（1-up，双面时一张纸 2 页）
 * - twoUp   每面 2 页（横向 A4 两格）
 * - fourUp  每面 4 页（2×2）
 * - booklet 骑马钉：每面 2 页，但页序按折页顺序（需要 4 的倍数）
 */
export type ImpositionMode = "single" | "twoUp" | "fourUp" | "booklet";

/** 装订方向：ltr = 左开本（横排书），rtl = 右开本（日漫/日轻）。 */
export type BindingDirection = "ltr" | "rtl";

/**
 * 双面翻面方式。横向纸张必须用 short（短边翻面），用 long 会让背面上下颠倒；
 * long 时背面整体旋转 180° 输出，用户按"长边翻面"打印也能对。
 */
export type DuplexFlip = "short" | "long";

/** 补白页位置：封底之前（保住封底）/ 末尾追加。 */
export type BlankPolicy = "beforeBackCover" | "append";

/** 格内对齐：居中 / 贴装订侧 / 按比例撑满（超出裁切）。 */
export type AlignMode = "center" | "inner" | "fill";

export type ScaleMode = "fit" | "fixed";

/** 源页可视尺寸（pt，已按 /Rotate 归一）。 */
export interface PageBox {
  widthPt: number;
  heightPt: number;
}

export interface LayoutParams {
  /** 纸张四边外边距，mm。 */
  marginMm: number;
  /** 格子之间的间隔（骑马钉时即中缝），mm。 */
  gutterMm: number;
  /** 出血预留：可用区四边内缩，避免裁切吃掉画面，mm。 */
  bleedMm: number;
  scaleMode: ScaleMode;
  /** scaleMode="fixed" 时生效，100 = 源页原尺寸。 */
  scalePercent: number;
  align: AlignMode;
  /** 页宽高与格子比例不符时自动旋转 90°，提高墨量利用率。 */
  autoRotate: boolean;
  /** 输出 PDF 里画裁切标记。 */
  cropMarks: boolean;
  /** 输出 PDF 里在每格角落打印源页码，方便试印核对。 */
  labels: boolean;
}

export interface ImposeInput {
  pageCount: number;
  /** 可视尺寸，索引 = 源页序号（0 起）。长度可短于 pageCount 时视为未知。 */
  pageBoxes: readonly PageBox[];
  mode: ImpositionMode;
  direction: BindingDirection;
  duplexFlip: DuplexFlip;
  blankPolicy: BlankPolicy;
  /**
   * 双面打印。true = 一张纸正反两面都用；false = 只印正面，
   * 25 页 4-up 单面即 7 张纸（与"打完手动翻面"的老打印机一致）。
   * 骑马钉必须双面，传 false 会被忽略。
   */
  duplex: boolean;
  /**
   * 骑马钉分册：每册最多几张纸（每张纸 4 页）。0 / 省略 = 不分册。
   * 只在 mode="booklet" 时生效；最后一册不足 4 页时自动补白。
   */
  sectionSheets?: number;
  /** 已按纸张方向解析后的纸宽高（pt）。 */
  paperWidthPt: number;
  paperHeightPt: number;
  layout: LayoutParams;
}

/** 一个"格子"里放什么。page 为 1-based 源页码，null = 补白。 */
export interface CellSlot {
  row: number;
  col: number;
  /** 1-based 逻辑页号（补白后的连续序号，用于书本预览）。 */
  logical: number | null;
  page: number | null;
  /** 该格内容的额外旋转（长边翻面带来 180°，自动旋转在 layout 阶段追加）。 */
  rotation: 0 | 90 | 180 | 270;
}

export interface SidePlan {
  /** 0-based 第几张纸（从外到内）。 */
  sheet: number;
  /** 0-based 册号；不分册（或非骑马钉）= 0。 */
  section?: number;
  side: "front" | "back";
  /** 该面在输出 PDF 里的页码（1-based）。 */
  pdfPage: number;
  cells: CellSlot[];
}

/** 骑马钉的一册：源页区间 + 纸张区间（均可直接给 UI 显示）。 */
export interface PlanSection {
  /** 0-based 册号。 */
  index: number;
  /** 本册第一张源页（1-based，含）。 */
  startPage: number;
  /** 本册最后一张源页（1-based，含）。 */
  endPage: number;
  /** 本册实际源页数。 */
  pageCount: number;
  /** 本册补的白页数（补到 4 的倍数）。 */
  paddedPages: number;
  /** 本册纸张数（每张 4 页）。 */
  sheets: number;
  /** 全局起始张号（0-based，含）。 */
  fromSheet: number;
  /** 全局结束张号（0-based，含）。 */
  toSheet: number;
}

export interface CellRect {
  row: number;
  col: number;
  /** 左下角 x（pt）。 */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 一页在纸上的落位。x/y 是左下角（PDF 坐标系，y 向上）。 */
export interface PlacedPage {
  row: number;
  col: number;
  logical: number | null;
  sourcePage: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  /** 相对源页可视尺寸的缩放倍数。 */
  scale: number;
  blank: boolean;
  /** 内容超出格子，需要裁切才能打印正确。 */
  clipped: boolean;
}

export interface LaidSide extends SidePlan {
  pages: PlacedPage[];
  cellRects: CellRect[];
}

export interface CropMarkSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface ImposedPlan {
  paperWidthPt: number;
  paperHeightPt: number;
  cols: number;
  rows: number;
  perSheet: number;
  /** 源页数。 */
  pageCount: number;
  /** 补白后的逻辑页数。 */
  logicalPages: number;
  /** 补了多少白页。 */
  paddedBy: number;
  sheets: number;
  sides: number;
  /** 骑马钉分册；非骑马钉或不分册时为单册（pageCount>0）。 */
  sections: PlanSection[];
  /** 分册设置：0 = 不分册，>0 = 每册最多几张纸。 */
  sectionSheets: number;
  mode: ImpositionMode;
  direction: BindingDirection;
  duplexFlip: DuplexFlip;
  blankPolicy: BlankPolicy;
  duplex: boolean;
  /** 典型缩放（取所有非空白页的中位数近似，UI 用它显示"约 71%"）。 */
  scale: number;
  /** 实际最小/最大缩放。 */
  minScale: number;
  maxScale: number;
  pages: LaidSide[];
  cropMarks: CropMarkSegment[];
  warnings: string[];
}
