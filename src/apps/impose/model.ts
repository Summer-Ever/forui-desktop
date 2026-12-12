/**
 * 源文档模型：把用户拖进来的文件解析成"页数 + 每页可视尺寸"，
 * 供引擎计算拼版；解析结果里的 bytes 留给导出与缩略图复用，避免重复读盘。
 */
import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import type { PageBox } from "./engine/types";

export type SourceKind = "pdf" | "epub" | "image";

export interface QueueFile {
  id: string;
  name: string;
  kind: SourceKind;
  sizeBytes: number;
  pageCount: number;
  /** 索引 = 源页序号（0 起）；长度可能短于 pageCount（未知尺寸）。 */
  pageBoxes: PageBox[];
  /**
   * 索引 = 源页序号，PDF 的 /Rotate 角度（0/90/180/270）。
   * pdf-lib 的 embedPdf 不带 /Rotate，导出时要自己补这个旋转。
   */
  pageRotations: number[];
  bytes: Uint8Array;
  status: "ready" | "error";
  error?: string;
  note?: string;
}

export interface FlatPage {
  file: QueueFile;
  /** 0-based 文件内页序号。 */
  index: number;
  /** 可视尺寸；未知时宽高为 0。 */
  box: PageBox;
}

export function isPdfName(name: string): boolean {
  return /\.pdf$/i.test(name);
}

export function kindOf(name: string): SourceKind | null {
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.epub$/i.test(name)) return "epub";
  if (/\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(name)) return "image";
  return null;
}

const KNOWN_BOX_UNAVAILABLE: PageBox = { widthPt: 0, heightPt: 0 };

/**
 * PDF：用 pdf-lib 读页面尺寸。注意 getSize() 返回的是未应用 /Rotate 的
 * MediaBox 尺寸，横置页需要自己换成"视觉宽高"。
 */
export async function parsePdf(bytes: Uint8Array, name: string): Promise<QueueFile> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const pages = doc.getPages();
    const pageRotations = pages.map((page) => ((page.getRotation().angle % 360) + 360) % 360);
    const pageBoxes = pages.map((page, index) => {
      const size = page.getSize();
      const angle = pageRotations[index];
      return angle === 90 || angle === 270
        ? { widthPt: size.height, heightPt: size.width }
        : { widthPt: size.width, heightPt: size.height };
    });
    return {
      id: makeId(),
      name,
      kind: "pdf",
      sizeBytes: bytes.byteLength,
      pageCount: pageBoxes.length,
      pageBoxes,
      pageRotations,
      bytes,
      status: "ready",
    };
  } catch (error) {
    return {
      id: makeId(),
      name,
      kind: "pdf",
      sizeBytes: bytes.byteLength,
      pageCount: 0,
      pageBoxes: [],
      pageRotations: [],
      bytes,
      status: "error",
      error: `无法解析 PDF：${messageOf(error)}（加密文件请先解除保护）`,
    };
  }
}

/**
 * EPUB：只做"能数出页数"的降级解析。
 * 文字流 EPUB 的阅读页高取决于字号与屏宽，必须重排分页才能拼版，
 * 因此这里按 spine 每一项记一页、尺寸留空（引擎会按整格占位并提示）。
 * 图片型/固定版式 EPUB（每份 XHTML 只有一张图）能直接沿用这个页数。
 */
export async function parseEpub(bytes: Uint8Array, name: string): Promise<QueueFile> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const container = zip.file("META-INF/container.xml");
    if (!container) {
      return {
        id: makeId(),
        name,
        kind: "epub",
        sizeBytes: bytes.byteLength,
        pageCount: 1,
        pageBoxes: [],
        pageRotations: [],
        bytes,
        status: "ready",
        note: "缺少 META-INF/container.xml，按 1 页处理。",
      };
    }
    const containerXml = new DOMParser().parseFromString(await container.async("string"), "application/xml");
    const rootfile = containerXml.getElementsByTagName("rootfile")[0];
    const opfPath = rootfile?.getAttribute("full-path") ?? "";
    const opfFile = opfPath ? zip.file(opfPath) : null;
    if (!opfFile) {
      return {
        id: makeId(),
        name,
        kind: "epub",
        sizeBytes: bytes.byteLength,
        pageCount: 1,
        pageBoxes: [],
        pageRotations: [],
        bytes,
        status: "ready",
        note: "找不到 OPF 包文件，按 1 页处理。",
      };
    }
    const opf = new DOMParser().parseFromString(await opfFile.async("string"), "application/xml");
    const items = new Map<string, string>();
    for (const item of Array.from(opf.getElementsByTagName("item"))) {
      const id = item.getAttribute("id");
      const href = item.getAttribute("href");
      if (id && href) items.set(id, href);
    }
    const spine = Array.from(opf.getElementsByTagName("itemref"))
      .map((ref) => items.get(ref.getAttribute("idref") ?? ""))
      .filter((href): href is string => Boolean(href));
    const pageCount = Math.max(1, spine.length);

    // 抽样看是不是"每页一张图"的固定版式：是则页数语义可靠，否则会偏少。
    let imageOnly = 0;
    for (const href of spine.slice(0, 8)) {
      const doc = zip.file(href);
      if (!doc) continue;
      const html = await doc.async("string");
      const images = (html.match(/<img\b|<image\b/gi) ?? []).length;
      const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (images >= 1 && text.length < 40) imageOnly += 1;
    }
    const fixedLayout = imageOnly >= Math.min(3, spine.length);

    return {
      id: makeId(),
      name,
      kind: "epub",
      sizeBytes: bytes.byteLength,
      pageCount,
      pageBoxes: [],
      pageRotations: [],
      bytes,
      status: "ready",
      note: fixedLayout
        ? "按 spine 项计数（像是图片型/固定版式），页面尺寸留空待渲染时确定。"
        : "文字流 EPUB：按 spine 项粗估页数，正式拼版前需要重排分页（未实现）。",
    };
  } catch (error) {
    return {
      id: makeId(),
      name,
      kind: "epub",
      sizeBytes: bytes.byteLength,
      pageCount: 0,
      pageBoxes: [],
      pageRotations: [],
      bytes,
      status: "error",
      error: `无法解析 EPUB：${messageOf(error)}`,
    };
  }
}

/** 单张图片当成 1 页。真实像素尺寸在缩略图阶段再读，避免这里阻塞。 */
export function parseImage(bytes: Uint8Array, name: string): QueueFile {
  return {
    id: makeId(),
    name,
    kind: "image",
    sizeBytes: bytes.byteLength,
    pageCount: 1,
    pageBoxes: [KNOWN_BOX_UNAVAILABLE],
    pageRotations: [],
    bytes,
    status: "ready",
  };
}

export async function parseFile(fileName: string, bytes: Uint8Array): Promise<QueueFile> {
  const kind = kindOf(fileName);
  if (kind === "pdf") return parsePdf(bytes, fileName);
  if (kind === "epub") return parseEpub(bytes, fileName);
  if (kind === "image") return parseImage(bytes, fileName);
  return {
    id: makeId(),
    name: fileName,
    kind: "image",
    sizeBytes: bytes.byteLength,
    pageCount: 0,
    pageBoxes: [],
    pageRotations: [],
    bytes,
    status: "error",
    error: "不支持的文件类型：只接受 PDF / EPUB / 常见图片格式。",
  };
}

/** 把队列摊平成全局页序列：拼版、导出、缩略图都按这个顺序。 */
export function flattenPages(files: readonly QueueFile[]): FlatPage[] {
  const pages: FlatPage[] = [];
  for (const file of files) {
    if (file.status !== "ready") continue;
    for (let index = 0; index < file.pageCount; index += 1) {
      pages.push({
        file,
        index,
        box: file.pageBoxes[index] ?? KNOWN_BOX_UNAVAILABLE,
      });
    }
  }
  return pages;
}

export function totalPageCount(files: readonly QueueFile[]): number {
  return files.reduce((sum, file) => (file.status === "ready" ? sum + file.pageCount : sum), 0);
}

export function totalBytes(files: readonly QueueFile[]): number {
  return files.reduce((sum, file) => sum + file.sizeBytes, 0);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

let counter = 0;
function makeId(): string {
  counter += 1;
  return `f${Date.now().toString(36)}-${counter}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
