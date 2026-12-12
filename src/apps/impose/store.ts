/**
 * 应用级状态：一个模块单例 + useSyncExternalStore。
 * 四个页面（导入/拼版/预览/装订）共享同一份队列与参数，切换页面不丢状态。
 */
import { useSyncExternalStore } from "react";
import { flattenPages, totalBytes, totalPageCount, parseFile } from "./model";
import type { FlatPage, QueueFile } from "./model";
import { resolvePaper } from "./engine/layout";
import { impose } from "./engine/imposition";
import {
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  PRESETS,
  findPreset,
  layoutForPreset,
  round,
  type PresetSettings,
} from "./engine/presets";
import type {
  BindingDirection,
  BlankPolicy,
  DuplexFlip,
  ImposedPlan,
  ImpositionMode,
  LayoutParams,
  Orientation,
  PaperKey,
} from "./engine/types";

export interface ImposeState {
  files: QueueFile[];
  presetId: string;
  mode: ImpositionMode;
  direction: BindingDirection;
  duplexFlip: DuplexFlip;
  blankPolicy: BlankPolicy;
  duplex: boolean;
  /** 骑马钉分册：每册最多几张纸（每张 4 页），0 = 不分册。 */
  sectionSheets: number;
  paper: PaperKey;
  orientation: Orientation;
  layout: LayoutParams;
  settings: PresetSettings;
  /** 正在解析的文件名（导入页显示进度）。 */
  parsing: string[];
  /** 最近一次操作反馈。 */
  message: string | null;
}

function initialState(): ImposeState {
  const preset = PRESETS[0];
  return {
    files: [],
    presetId: preset.id,
    mode: preset.mode,
    direction: preset.direction,
    duplexFlip: preset.duplexFlip,
    blankPolicy: preset.blankPolicy,
    duplex: preset.duplex,
    sectionSheets: 0,
    paper: preset.paper,
    orientation: preset.orientation,
    layout: layoutForPreset(preset, DEFAULT_SETTINGS),
    settings: DEFAULT_SETTINGS,
    parsing: [],
    message: null,
  };
}

let state: ImposeState = initialState();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getImposeState(): ImposeState {
  return state;
}

export function setImposeState(patch: Partial<ImposeState> | ((current: ImposeState) => Partial<ImposeState>)): void {
  const next = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...next };
  emit();
}

export function useImposeState(): ImposeState {
  return useSyncExternalStore(subscribe, getImposeState, getImposeState);
}

/* ---------------------------------------------------------------- */
/* 派生数据                                                          */
/* ---------------------------------------------------------------- */

export interface DerivedPlan {
  plan: ImposedPlan;
  flat: FlatPage[];
  paper: { widthPt: number; heightPt: number; widthMm: number; heightMm: number };
  pageCount: number;
  fileCount: number;
  bytes: number;
}

/** 纯函数：任何页面都能拿到同一份拼版结果。 */
export function buildPlan(current: ImposeState): DerivedPlan {
  const flat = flattenPages(current.files);
  const paper = resolvePaper(current.paper, current.orientation);
  const plan = impose({
    pageCount: flat.length,
    pageBoxes: flat.map((page) => page.box),
    mode: current.mode,
    direction: current.direction,
    duplexFlip: current.duplexFlip,
    blankPolicy: current.blankPolicy,
    duplex: current.duplex,
    sectionSheets: current.sectionSheets,
    paperWidthPt: paper.widthPt,
    paperHeightPt: paper.heightPt,
    layout: current.layout,
  });
  return {
    plan,
    flat,
    paper,
    pageCount: flat.length,
    fileCount: current.files.length,
    bytes: totalBytes(current.files),
  };
}

/* ---------------------------------------------------------------- */
/* 动作                                                              */
/* ---------------------------------------------------------------- */

export function applyPreset(id: string): void {
  const preset = findPreset(id);
  if (!preset) return;
  setImposeState((current) => ({
    presetId: preset.id,
    mode: preset.mode,
    direction: preset.direction,
    duplexFlip: preset.duplexFlip,
    blankPolicy: preset.blankPolicy,
    duplex: preset.duplex,
    sectionSheets: 0,
    paper: preset.paper,
    orientation: preset.orientation,
    layout: layoutForPreset(preset, current.settings),
    message: `已应用预设「${preset.name}」`,
  }));
}

export function setParams(patch: Partial<ImposeState>): void {
  setImposeState(patch);
}

/** 骑马钉分册张数（0 = 不分册）；非骑马钉时值保留，但不参与计算。 */
export function setSectionSheets(value: number): void {
  setImposeState({ sectionSheets: Math.max(0, Math.floor(value)) });
}

export function setLayout(patch: Partial<LayoutParams>): void {
  setImposeState((current) => ({ layout: { ...current.layout, ...patch } }));
}

export function setLayoutValue(key: keyof LayoutParams, value: number): void {
  setImposeState((current) => ({
    layout: { ...current.layout, [key]: round(value) } as LayoutParams,
  }));
}

export function setSettings(patch: Partial<PresetSettings>): void {
  setImposeState((current) => ({ settings: { ...current.settings, ...patch } }));
}

export function setMessage(message: string | null): void {
  setImposeState({ message });
}

export async function addFiles(entries: readonly { name: string; bytes: Uint8Array }[]): Promise<void> {
  const accepted = entries.filter((entry) => entry.bytes.byteLength > 0);
  if (accepted.length === 0) return;

  setImposeState((current) => ({
    parsing: [...current.parsing, ...accepted.map((entry) => entry.name)],
    message: `正在解析 ${accepted.length} 个文件…`,
  }));

  const added: QueueFile[] = [];
  for (const entry of accepted) {
    const parsed = await parseFile(entry.name, entry.bytes);
    added.push(parsed);
    setImposeState((current) => {
      const duplicate = current.files.some(
        (file) => file.name === parsed.name && file.sizeBytes === parsed.sizeBytes,
      );
      const files = duplicate
        ? current.files
        : [...current.files, parsed];
      return {
        files,
        parsing: current.parsing.filter((name) => name !== entry.name),
        message: duplicate
          ? `「${parsed.name}」已在队列里，已跳过。`
          : null,
      };
    });
  }

  const failed = added.filter((file) => file.status === "error");
  setImposeState((current) => ({
    message:
      failed.length > 0
        ? failed.map((file) => `${file.name}：${file.error ?? "解析失败"}`).join("；")
        : `已加入 ${added.length} 个文件，共 ${totalPageCount(current.files)} 页。`,
    parsing: [],
  }));
}

export function removeFile(id: string): void {
  setImposeState((current) => {
    const files = current.files.filter((file) => file.id !== id);
    return {
      files,
      message: files.length === 0 ? "队列已清空。" : null,
    };
  });
}

export function moveFile(id: string, delta: -1 | 1): void {
  setImposeState((current) => {
    const index = current.files.findIndex((file) => file.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= current.files.length) return {};
    const files = [...current.files];
    const [moved] = files.splice(index, 1);
    files.splice(target, 0, moved);
    return { files };
  });
}

export function reorderFiles(from: number, to: number): void {
  setImposeState((current) => {
    if (from === to || from < 0 || to < 0 || from >= current.files.length || to >= current.files.length) return {};
    const files = [...current.files];
    const [moved] = files.splice(from, 1);
    files.splice(to, 0, moved);
    return { files };
  });
}

export function clearFiles(): void {
  setImposeState({ files: [], message: "队列已清空。" });
}

export function resetAll(): void {
  state = initialState();
  emit();
}

/** 供 UI 显示的"当前文件"摘要。 */
export function fileSummary(files: readonly QueueFile[]): string {
  const pages = totalPageCount(files);
  return `${files.length} 个文件 · ${pages} 页`;
}

export { DEFAULT_LAYOUT };
