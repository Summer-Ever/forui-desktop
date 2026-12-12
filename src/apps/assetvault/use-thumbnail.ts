/**
 * 缩略图 data URL 缓存（spec：卡片与检查器都用 `<img>` 显示真实缩略图）。
 *
 * 桌面宿主：`assetvault_thumb_data_url` 把 `<root>/thumbs/...` 读成 base64；
 * 浏览器预览没有文件系统，直接返回 null，页面回落类型图标。
 */

import * as React from "react";

import { bridgeAvailable, thumbDataUrl } from "./tauri-bridge";
import type { Asset } from "./types";

const cache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

/** 库根 + 相对路径 → 绝对路径（Windows 反斜杠；根已带分隔符时不重复拼）。 */
export function joinRootPath(root: string, relative: string): string {
  const base = root.replace(/[\\/]+$/, "");
  const rel = relative.replace(/^[\\/]+/, "");
  return `${base}\\${rel}`;
}

function absoluteThumbPath(asset: Asset, root: string): string | null {
  if (!asset.thumbPath) return null;
  if (/^[a-zA-Z]:[\\/]/.test(asset.thumbPath)) return asset.thumbPath;
  if (!root.trim()) return null;
  return joinRootPath(root, asset.thumbPath);
}

function loadThumbnail(path: string, key: string): Promise<string | null> {
  const existing = inflight.get(key);
  if (existing) return existing;
  const task = thumbDataUrl(path)
    .catch(() => null)
    .then((data) => {
      cache.set(key, data);
      inflight.delete(key);
      return data;
    });
  inflight.set(key, task);
  return task;
}

/** 单资产缩略图；null = 没有缩略图（回落图标）或宿主不可用。 */
export function useAssetThumbnail(asset: Asset, root: string): string | null {
  const path = absoluteThumbPath(asset, root);
  const key = path ? `${path}` : null;

  const [src, setSrc] = React.useState<string | null>(() =>
    key ? (cache.get(key) ?? null) : null,
  );

  React.useEffect(() => {
    if (!key) {
      setSrc(null);
      return;
    }
    const cached = cache.get(key);
    if (cached !== undefined) {
      setSrc(cached);
      return;
    }
    if (!bridgeAvailable()) return;
    let cancelled = false;
    void loadThumbnail(path as string, key).then((data) => {
      if (!cancelled) setSrc(data);
    });
    return () => {
      cancelled = true;
    };
  }, [key, path]);

  return src;
}

/** 导入/删除后让缓存失效（缩略图重新生成或文件被移动）。 */
export function invalidateThumbnail(assetId: string): void {
  for (const key of cache.keys()) {
    if (key.includes(assetId)) cache.delete(key);
  }
}

/**
 * 清空整张缓存（Phase 3：全库缩略图重建后，旧的 null / 旧图必须重读）。
 * 已挂载的 `<img>` 会在下次渲染时按新的 thumbPath 重新取。
 */
export function clearThumbnailCache(): void {
  cache.clear();
  inflight.clear();
}
