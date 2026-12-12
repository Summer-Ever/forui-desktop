/**
 * 导出：把引擎算出的"每面每格放什么、放哪"落实成真正的 PDF。
 *
 * 坐标系说明（pdf-lib 的 drawPage 是 translate → rotate → scale → Do）：
 * 传入的 width/height 是"旋转前"的尺寸，旋转 90°/270° 后视觉宽高会互换，
 * 因此下面按总旋转角度分别给出锚点，保证落位矩形与引擎的 x/y/width/height 一致。
 */
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";
import type { PDFEmbeddedPage } from "pdf-lib";
import type { FlatPage } from "./model";
import type { ImposedPlan, PlacedPage } from "./engine/types";

export interface ExportOptions {
  /** 在每格左下角打源页码，试印时方便核对页序。 */
  labels?: boolean;
}

export interface ExportResult {
  bytes: Uint8Array;
  warnings: string[];
  blankSlots: number;
  drawnPages: number;
}

interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 总旋转角（度，PDF 逆时针为正）→ drawPage 需要的锚点与被旋转前尺寸。 */
function anchorFor(total: number, placed: PlacedPage): Anchor {
  const vw = placed.width;
  const vh = placed.height;
  switch (((total % 360) + 360) % 360) {
    case 90:
      return { x: placed.x + vw, y: placed.y, width: vh, height: vw };
    case 180:
      return { x: placed.x + vw, y: placed.y + vh, width: vw, height: vh };
    case 270:
      return { x: placed.x, y: placed.y + vh, width: vh, height: vw };
    default:
      return { x: placed.x, y: placed.y, width: vw, height: vh };
  }
}

export async function buildImposedPdf(
  plan: ImposedPlan,
  flat: readonly FlatPage[],
  options: ExportOptions = {},
): Promise<ExportResult> {
  const warnings: string[] = [];
  const out = await PDFDocument.create();
  out.setProducer("Impose · 本地拼版");
  out.setCreator("Impose");

  let font: Awaited<ReturnType<typeof out.embedFont>> | null = null;
  if (options.labels) {
    font = await out.embedFont(StandardFonts.Helvetica);
  }

  /** fileId → { byIndex } 已嵌入的页面，避免同一文件重复嵌入。 */
  const embeddedByFile = new Map<string, Map<number, PDFEmbeddedPage>>();

  // 先按文件聚合需要哪些源页，一次性 embed，减少重复解析。
  const needed = new Map<string, { file: FlatPage["file"]; indices: Set<number> }>();
  for (const side of plan.pages) {
    for (const placed of side.pages) {
      if (placed.blank || placed.sourcePage === null) continue;
      const flatPage = flat[placed.sourcePage - 1];
      if (!flatPage) continue;
      const slot = needed.get(flatPage.file.id) ?? { file: flatPage.file, indices: new Set<number>() };
      slot.indices.add(flatPage.index);
      needed.set(flatPage.file.id, slot);
    }
  }

  for (const [fileId, slot] of needed) {
    try {
      const source = await PDFDocument.load(slot.file.bytes, { ignoreEncryption: true, updateMetadata: false });
      const indices = [...slot.indices].sort((a, b) => a - b);
      const pages = await out.embedPdf(source, indices);
      const byIndex = new Map<number, PDFEmbeddedPage>();
      indices.forEach((index, position) => {
        const embedded = pages[position];
        if (embedded) byIndex.set(index, embedded);
      });
      embeddedByFile.set(fileId, byIndex);
    } catch (error) {
      warnings.push(
        `「${slot.file.name}」的部分页面无法嵌入输出 PDF：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  let blankSlots = 0;
  let drawnPages = 0;

  for (const side of plan.pages) {
    const page = out.addPage([plan.paperWidthPt, plan.paperHeightPt]);
    for (const placed of side.pages) {
      if (placed.blank || placed.sourcePage === null) {
        blankSlots += 1;
        continue;
      }
      const flatPage = flat[placed.sourcePage - 1];
      const embedded = flatPage ? embeddedByFile.get(flatPage.file.id)?.get(flatPage.index) : undefined;
      if (!flatPage || !embedded) {
        blankSlots += 1;
        continue;
      }

      // pdf-lib 的 embedPdf 不处理源页 /Rotate，这里把视觉朝向补回去：
      // /Rotate 90 是"顺时针显示"，在 PDF 坐标系里等价于逆时针 270°。
      const sourceRotate = ((flatPage.file.pageRotations[flatPage.index] ?? 0) % 360 + 360) % 360;
      const total = (placed.rotation + (360 - sourceRotate)) % 360;
      const anchor = anchorFor(total, placed);

      page.drawPage(embedded, {
        x: anchor.x,
        y: anchor.y,
        width: anchor.width,
        height: anchor.height,
        rotate: degrees(total),
      });
      drawnPages += 1;
    }

    // 裁切标记：引擎已算好每格四角的线段，这里只负责画。
    for (const mark of plan.cropMarks) {
      page.drawLine({
        start: { x: mark.x1, y: mark.y1 },
        end: { x: mark.x2, y: mark.y2 },
        thickness: 0.25,
        color: rgb(0, 0, 0),
      });
    }

    if (options.labels && font) {
      for (const placed of side.pages) {
        if (placed.blank || placed.sourcePage === null) continue;
        page.drawText(String(placed.sourcePage), {
          x: placed.x + 4,
          y: placed.y + 3,
          size: 7,
          font,
          color: rgb(0, 0, 0),
        });
      }
    }
  }

  const bytes = await out.save();
  if (drawnPages === 0) warnings.push("输出里没有实际页面：队列为空或全部页面尺寸未知。");
  return { bytes, warnings, blankSlots, drawnPages };
}

/** 浏览器/WebView 里触发保存（Tauri 侧建议后续换成 Rust 写文件命令）。 */
export function downloadBytes(bytes: Uint8Array, filename: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function suggestedFileName(mode: string, sides: number): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[:T]/g, "-")
    .slice(0, 16);
  return `impose-${mode}-${sides}面-${stamp}.pdf`;
}
