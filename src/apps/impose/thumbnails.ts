/**
 * PDF 页面缩略图渲染（pdfjs-dist）。
 *
 * 只负责"源页 → 一张位图 URL"，纸张/书本的摆放全部由 views 层用 CSS 决定，
 * 这样预览与最终打印共用同一套落位坐标。
 */
import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";
import type { QueueFile } from "./model";

GlobalWorkerOptions.workerSrc = workerUrl;

export interface Thumbnail {
  url: string;
  width: number;
  height: number;
}

const MAX_CACHED = 28;
const cache = new Map<string, Thumbnail>();
const pending = new Map<string, Promise<Thumbnail>>();
const recency: string[] = [];
const docs = new Map<string, { task: PDFDocumentLoadingTask; promise: Promise<PDFDocumentProxy> }>();

function touch(key: string): void {
  const at = recency.indexOf(key);
  if (at >= 0) recency.splice(at, 1);
  recency.push(key);
}

function evict(): void {
  while (recency.length > MAX_CACHED) {
    const oldest = recency.shift();
    if (!oldest) break;
    const hit = cache.get(oldest);
    if (hit) URL.revokeObjectURL(hit.url);
    cache.delete(oldest);
  }
}

function loadDocument(file: QueueFile): Promise<PDFDocumentProxy> {
  const cached = docs.get(file.id);
  if (cached) return cached.promise;
  // pdf.js 会 transfer 掉传入的 buffer，必须给副本，否则原始文件字节会被清空。
  const task = getDocument({ data: file.bytes.slice(), verbosity: 0 });
  const entry = { task, promise: task.promise };
  docs.set(file.id, entry);
  return entry.promise;
}

export function isRenderable(file: QueueFile): boolean {
  return file.kind === "pdf" && file.bytes.byteLength > 0;
}

/**
 * 渲染源文件第 index 页（0 起）的缩略图。
 * @param targetWidth 目标像素宽（会再乘 devicePixelRatio，上限 2）
 */
export async function renderThumbnail(file: QueueFile, index: number, targetWidth = 320): Promise<Thumbnail> {
  const key = `${file.id}:${index}:${targetWidth}`;
  const hit = cache.get(key);
  if (hit) {
    touch(key);
    return hit;
  }
  const running = pending.get(key);
  if (running) return running;

  const task = (async (): Promise<Thumbnail> => {
    if (!isRenderable(file)) throw new Error("该文件暂不支持预览");
    const doc = await loadDocument(file);
    const page = await doc.getPage(index + 1);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(2, Math.max(1, Math.round(globalThis.devicePixelRatio || 1)));
    const scale = Math.max(0.05, (targetWidth * dpr) / base.width);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法创建 canvas");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" }).promise;
    page.cleanup();

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((value) => resolve(value), "image/jpeg", 0.82);
    });
    if (!blob) throw new Error("缩略图编码失败");
    const url = URL.createObjectURL(blob);
    const thumb: Thumbnail = { url, width: viewport.width, height: viewport.height };
    cache.set(key, thumb);
    touch(key);
    evict();
    return thumb;
  })();

  pending.set(key, task);
  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}

/** 释放某个文件相关的缓存（从队列删除文件时调用）。 */
export function releaseFileThumbnails(fileId: string): void {
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${fileId}:`)) {
      const hit = cache.get(key);
      if (hit) URL.revokeObjectURL(hit.url);
      cache.delete(key);
      const at = recency.indexOf(key);
      if (at >= 0) recency.splice(at, 1);
    }
  }
  const entry = docs.get(fileId);
  docs.delete(fileId);
  if (entry) void entry.task.destroy().catch(() => undefined);
}

export function releaseAllThumbnails(): void {
  for (const thumb of cache.values()) URL.revokeObjectURL(thumb.url);
  cache.clear();
  recency.length = 0;
}
