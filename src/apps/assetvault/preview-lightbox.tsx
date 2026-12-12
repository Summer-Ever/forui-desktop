/**
 * 预览 Lightbox（spec E：Space / 双击打开，支持 img / video / audio）。
 *
 * 桌面宿主用 `assetvault_media_data_url` 把源文件读成 data URL（不启用
 * assetProtocol）；超过 48MB 或浏览器预览时显示占位与「用系统程序打开」。
 */

import * as React from "react";
import { ExternalLink, FileWarning, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { formatBytes } from "@/apps/assetvault/format";
import { mediaDataUrl } from "@/apps/assetvault/tauri-bridge";
import type { Asset } from "@/apps/assetvault/types";
import { displayName } from "@/apps/assetvault/types";

const MAX_PREVIEW_BYTES = 48 * 1024 * 1024;

export function PreviewLightbox({
  asset,
  onClose,
  onOpenExternal,
}: {
  asset: Asset | null;
  onClose: () => void;
  onOpenExternal: (asset: Asset) => void;
}) {
  const [src, setSrc] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [tooLarge, setTooLarge] = React.useState(false);

  React.useEffect(() => {
    if (!asset) {
      setSrc(null);
      setTooLarge(false);
      return;
    }
    let cancelled = false;
    setSrc(null);
    setTooLarge(false);
    setLoading(true);
    void mediaDataUrl(asset.path, MAX_PREVIEW_BYTES)
      .catch(() => null)
      .then((data) => {
        if (cancelled) return;
        setSrc(data);
        setTooLarge(!data && asset.size > MAX_PREVIEW_BYTES);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [asset]);

  React.useEffect(() => {
    if (!asset) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [asset, onClose]);

  if (!asset) return null;

  const kind = asset.type;
  const canPlay = kind === "image" || kind === "video" || kind === "audio";

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`预览 ${displayName(asset)}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex items-center gap-3 border-b border-border px-4 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{displayName(asset)}</p>
          <p className="num truncate text-2xs text-muted-foreground">
            {asset.path} · {formatBytes(asset.size)}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="outline"
            className="h-7 gap-1.5 px-2 text-xs"
            onClick={() => onOpenExternal(asset)}
          >
            <ExternalLink className="size-3.5" />
            用系统程序打开
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label="关闭预览"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        {loading ? (
          <p className="text-sm text-muted-foreground">正在读取文件…</p>
        ) : src && kind === "image" ? (
          <img
            src={src}
            alt={displayName(asset)}
            className="max-h-full max-w-full rounded-lg object-contain shadow-lg"
          />
        ) : src && kind === "video" ? (
          <video
            src={src}
            controls
            autoPlay
            className="max-h-full max-w-full rounded-lg shadow-lg"
          />
        ) : src && kind === "audio" ? (
          <div className="flex w-full max-w-md flex-col gap-3 rounded-xl border border-border bg-card/60 p-6">
            <p className="truncate text-sm font-medium">{displayName(asset)}</p>
            <audio src={src} controls autoPlay className="w-full" />
          </div>
        ) : (
          <div className="flex max-w-md flex-col items-center gap-3 rounded-xl border border-dashed border-border p-8 text-center">
            <FileWarning className="size-8 text-muted-foreground" />
            <p className="text-sm font-medium">
              {canPlay
                ? tooLarge
                  ? "文件超过 48MB，未内嵌预览"
                  : "浏览器预览环境无法读取本地文件"
                : "该类型不支持内嵌预览"}
            </p>
            <p className="text-xs text-muted-foreground">
              {asset.path}
            </p>
            <Button
              variant="outline"
              className={cn("h-8 gap-1.5 px-2.5 text-xs")}
              onClick={() => onOpenExternal(asset)}
            >
              <ExternalLink className="size-3.5" />
              用系统程序打开
            </Button>
          </div>
        )}
      </div>

      <p className="pb-3 text-center text-2xs text-muted-foreground">
        Space / Esc 关闭
      </p>
    </div>
  );
}
