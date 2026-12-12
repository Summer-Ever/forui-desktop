import type {
  BindingDirection,
  BlankPolicy,
  DuplexFlip,
  ImpositionMode,
  LayoutParams,
  Orientation,
  PaperKey,
} from "./types";

/** 默认排版参数：偏保守，保证不裁到内容。 */
export const DEFAULT_LAYOUT: LayoutParams = {
  marginMm: 5,
  gutterMm: 3,
  bleedMm: 0,
  scaleMode: "fit",
  scalePercent: 100,
  align: "center",
  autoRotate: false,
  cropMarks: false,
  labels: false,
};

export const DEFAULT_SETTINGS: PresetSettings = {
  units: "mm",
  printMarginMm: 0,
};

export interface PresetSettings {
  units: "mm" | "inch";
  /** 打印机不可打印边，预留后会被计入纸张边距。 */
  printMarginMm: number;
}

export interface PresetSpec {
  id: string;
  name: string;
  /** 一句话说明适用场景，显示在预设卡片上。 */
  summary: string;
  mode: ImpositionMode;
  direction: BindingDirection;
  duplexFlip: DuplexFlip;
  blankPolicy: BlankPolicy;
  duplex: boolean;
  paper: PaperKey;
  orientation: Orientation;
  layout: LayoutParams;
}

/**
 * 常见场景预设。数值来自实际印刷习惯：
 * - 日漫/日轻单行本 105×148 或 128×182，2-up 到 A4 横向后单页约 142×190mm，接近原大；
 * - 美漫 168×258 左右，2-up 横向后单页约 142×210mm；
 * - 小说 4-up 每格约 98×138mm，字小但省纸，适合自用台灯下读；
 * - 骑马钉 A4 横向对折成 A5，是最常见的手工小册子尺寸。
 */
export const PRESETS: readonly PresetSpec[] = [
  {
    id: "manga-2up-rtl",
    name: "日漫 2 页 · 右开本",
    summary: "A4 横向并排两页，装订在右侧、从右往左翻。右边是第 1 页。",
    mode: "twoUp",
    direction: "rtl",
    duplexFlip: "short",
    blankPolicy: "append",
    duplex: true,
    paper: "A4",
    orientation: "landscape",
    layout: {
      ...DEFAULT_LAYOUT,
      marginMm: 5,
      gutterMm: 2,
      align: "center",
      autoRotate: false,
    },
  },
  {
    id: "comic-2up",
    name: "美漫 2 页 · 左开本",
    summary: "A4 横向并排两页，装订在左侧、从左往右翻。",
    mode: "twoUp",
    direction: "ltr",
    duplexFlip: "short",
    blankPolicy: "append",
    duplex: true,
    paper: "A4",
    orientation: "landscape",
    layout: {
      ...DEFAULT_LAYOUT,
      marginMm: 5,
      gutterMm: 4,
      align: "center",
      autoRotate: false,
    },
  },
  {
    id: "novel-4up",
    name: "小说 4 页 · 省纸",
    summary: "A4 横向 2×2 四格，一页纸四页正文。可开自动转向排满格子。",
    mode: "fourUp",
    direction: "ltr",
    duplexFlip: "short",
    blankPolicy: "append",
    duplex: true,
    paper: "A4",
    orientation: "landscape",
    layout: {
      ...DEFAULT_LAYOUT,
      marginMm: 6,
      gutterMm: 3,
      align: "center",
      autoRotate: true,
    },
  },
  {
    id: "booklet-a4",
    name: "骑马钉小册子",
    summary: "A4 横向对折成 A5，订书钉在中缝。自动补白页到 4 的倍数。",
    mode: "booklet",
    direction: "ltr",
    duplexFlip: "short",
    blankPolicy: "beforeBackCover",
    duplex: true,
    paper: "A4",
    orientation: "landscape",
    layout: {
      ...DEFAULT_LAYOUT,
      marginMm: 4,
      gutterMm: 0,
      align: "center",
      autoRotate: false,
    },
  },
  {
    id: "booklet-a4-rtl",
    name: "骑马钉 · 右开本",
    summary: "同骑马钉，但书脊在右侧、从右往左翻，适合日文原版小册子。",
    mode: "booklet",
    direction: "rtl",
    duplexFlip: "short",
    blankPolicy: "beforeBackCover",
    duplex: true,
    paper: "A4",
    orientation: "landscape",
    layout: {
      ...DEFAULT_LAYOUT,
      marginMm: 4,
      gutterMm: 0,
      align: "center",
      autoRotate: false,
    },
  },
  {
    id: "single-a4",
    name: "单页放大",
    summary: "一页一张，按比例放大到 A4。适合本来就是一页一图的老资源。",
    mode: "single",
    direction: "ltr",
    duplexFlip: "short",
    blankPolicy: "append",
    duplex: true,
    paper: "A4",
    orientation: "portrait",
    layout: {
      ...DEFAULT_LAYOUT,
      marginMm: 8,
      gutterMm: 0,
      align: "center",
      autoRotate: true,
    },
  },
];

export function findPreset(id: string): PresetSpec | undefined {
  return PRESETS.find((preset) => preset.id === id);
}

/** 预设 + 用户当前设置（打印机不可打印边）→ 直接可用的排版参数。 */
export function layoutForPreset(preset: PresetSpec, settings: PresetSettings): LayoutParams {
  const printMargin = settings.printMarginMm > 0 ? settings.printMarginMm : 0;
  return {
    ...preset.layout,
    marginMm: round(preset.layout.marginMm + printMargin),
  };
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}
