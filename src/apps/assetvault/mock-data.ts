/**
 * 确定性 mock 库：项目树 + 资产 + 缩略图元数据。
 *
 * 源应用的数据来自 SQLite（`lib/core/database`）。在浏览器/未接 Rust 之前，
 * 这里用固定种子生成一份同形状的库，保证：刷新不跳变、每次构建内容一致、
 * 覆盖全部筛选分支（多类型、多角色、多标签、丢失文件、回收站、未归类）。
 *
 * 接 Rust 后本文件只保留为「演示库」开关，真实数据由 `tauri-bridge.ts` 提供。
 */

import {
  assetTypeOf,
  type Asset,
  type AssetRole,
  type AssetType,
  type LibrarySettings,
  type Project,
  type ThumbnailRef,
} from "./types";

/* ------------------------------------------------------------------ */
/* 随机数：固定种子的线性同余（与基座 data-table-page 的做法一致）      */
/* ------------------------------------------------------------------ */

function createRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.floor(random() * items.length) % items.length];
}

/* ------------------------------------------------------------------ */
/* 项目树定义                                                          */
/* ------------------------------------------------------------------ */

interface ProjectSeed {
  id: string;
  name: string;
  description: string;
  folderPath: string | null;
  favorite?: boolean;
  pinned?: boolean;
  children?: ProjectSeed[];
}

const PROJECT_SEEDS: ProjectSeed[] = [
  {
    id: "prj-brand",
    name: "品牌焕新 2026",
    description: "主标识、辅助图形与视觉规范的整套更新。",
    folderPath: "D:\\Assets\\BrandRefresh",
    favorite: true,
    pinned: true,
    children: [
      {
        id: "prj-brand-guide",
        name: "视觉规范",
        description: "色彩、字体、栅格与图标规范。",
        folderPath: "D:\\Assets\\BrandRefresh\\Guideline",
      },
      {
        id: "prj-brand-key",
        name: "主视觉",
        description: "主 KV 与延展画面。",
        folderPath: "D:\\Assets\\BrandRefresh\\KeyVisual",
      },
      {
        id: "prj-brand-motion",
        name: "动效标识",
        description: "标识演绎与转场动效。",
        folderPath: null,
      },
    ],
  },
  {
    id: "prj-autumn",
    name: "秋季新品短片",
    description: "30 秒主片与 15 秒竖版切条。",
    folderPath: "D:\\Assets\\AutumnFilm",
    pinned: true,
    children: [
      {
        id: "prj-autumn-board",
        name: "分镜脚本",
        description: "分镜表、台词与拍摄清单。",
        folderPath: "D:\\Assets\\AutumnFilm\\Board",
      },
      {
        id: "prj-autumn-deliver",
        name: "成片输出",
        description: "平台投放用的各版本成片。",
        folderPath: "D:\\Assets\\AutumnFilm\\Delivery",
        favorite: true,
      },
    ],
  },
  {
    id: "prj-website",
    name: "官网改版",
    description: "信息架构、交互稿与上线素材。",
    folderPath: "D:\\Assets\\Website",
    children: [
      {
        id: "prj-website-wire",
        name: "交互稿",
        description: "桌面与移动端线框。",
        folderPath: "D:\\Assets\\Website\\Wireframe",
      },
      {
        id: "prj-website-copy",
        name: "文案",
        description: "中英文案与 SEO 描述。",
        folderPath: null,
      },
    ],
  },
  {
    id: "prj-podcast",
    name: "播客《深夜电台》",
    description: "第 2 季共 12 期的录音与封面。",
    folderPath: "D:\\Assets\\Podcast",
    favorite: true,
  },
  {
    id: "prj-archive",
    name: "客户提案存档",
    description: "结项提案与报价单，只读留档。",
    folderPath: null,
  },
];

/* ------------------------------------------------------------------ */
/* 资产名称池                                                          */
/* ------------------------------------------------------------------ */

const IMAGE_NAMES = [
  "主视图", "延展画面-横版", "延展画面-竖版", "色彩练习", "图标母版",
  "场景渲染-晨", "场景渲染-夜", "包装平铺", "细节特写", "氛围图",
] as const;

const VIDEO_NAMES = [
  "主片-30s", "竖版切条-15s", "花絮剪辑", "字幕版成片", "无字版成片",
  "转场测试", "分镜预演", "调色对比",
] as const;

const AUDIO_NAMES = [
  "旁白-国语", "旁白-粤语", "背景乐-剪辑版", "环境声素材", "音效包",
] as const;

const DOC_NAMES = [
  "创意简报", "分镜表", "拍摄清单", "报价单", "会议纪要",
  "拍摄日程", "字体授权说明", "SEO 关键词表", "发布检查清单",
] as const;

const OTHER_NAMES = ["工程备份", "素材包", "字体包", "预设文件"] as const;

const IMAGE_EXTS = ["png", "jpg", "webp", "psd", "svg"] as const;
const VIDEO_EXTS = ["mp4", "mov", "mkv"] as const;
const AUDIO_EXTS = ["wav", "mp3", "flac"] as const;
const DOC_EXTS = ["pdf", "docx", "xlsx", "md", "pptx"] as const;
const OTHER_EXTS = ["zip", "7z", "ttf", "cube"] as const;

const TAG_POOL = [
  "已定稿", "待评审", "客户反馈", "需补拍", "可复用", "版权确认",
  "高分辨率", "压缩版", "参考", "废弃",
] as const;

const NOTE_POOL = [
  "第二轮评审后定稿，别再改动。",
  "客户口头确认，等书面回复。",
  "原文件在移动硬盘，需重新挂载。",
  "投放平台要求竖版，注意安全区。",
  "导出参数见工程内的 README。",
  "",
] as const;

const ROLES: readonly AssetRole[] = [
  "material",
  "output",
  "reference",
  "uncategorized",
];

const DAY = 24 * 60 * 60 * 1000;

/** 生成时的「现在」，固定下来保证每次渲染的日期一致。 */
const SEED_NOW = Date.UTC(2026, 11, 12, 9, 30, 0);

function flattenProjects(
  seeds: readonly ProjectSeed[],
  parentId: string | null,
  depth: number,
  out: Project[],
  random: () => number,
): void {
  seeds.forEach((seed, index) => {
    const createdAt = SEED_NOW - (160 - depth * 10 - index * 3) * DAY;
    out.push({
      id: seed.id,
      parentId,
      name: seed.name,
      description: seed.description,
      coverAssetId: null,
      folderPath: seed.folderPath,
      isFavorite: Boolean(seed.favorite),
      isPinned: Boolean(seed.pinned),
      isDeleted: false,
      deletedAt: null,
      sortOrder: index,
      createdAt,
      updatedAt: createdAt + Math.round(random() * 30 * DAY),
    });
    if (seed.children?.length) {
      flattenProjects(seed.children, seed.id, depth + 1, out, random);
    }
  });
}

interface AssetSpec {
  originalName: string;
  type: AssetType;
  size: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

function buildSpec(
  random: () => number,
  type: AssetType,
  label: string,
  index: number,
): AssetSpec {
  switch (type) {
    case "image": {
      const ext = pick(random, IMAGE_EXTS);
      const width = 1 + Math.floor(random() * 3) * 800 + 1200;
      const height = Math.round(width * (random() > 0.5 ? 0.5625 : 0.75));
      return {
        originalName: `${label}-${String(index).padStart(2, "0")}.${ext}`,
        type,
        size: Math.round((1.2 + random() * 38) * 1024 * 1024),
        width,
        height,
        durationMs: null,
      };
    }
    case "video": {
      const ext = pick(random, VIDEO_EXTS);
      return {
        originalName: `${label}-${String(index).padStart(2, "0")}.${ext}`,
        type,
        size: Math.round((42 + random() * 900) * 1024 * 1024),
        width: 1920,
        height: random() > 0.5 ? 1080 : 1080,
        durationMs: Math.round((8 + random() * 170) * 1000),
      };
    }
    case "audio": {
      const ext = pick(random, AUDIO_EXTS);
      return {
        originalName: `${label}-${String(index).padStart(2, "0")}.${ext}`,
        type,
        size: Math.round((4 + random() * 60) * 1024 * 1024),
        width: null,
        height: null,
        durationMs: Math.round((45 + random() * 620) * 1000),
      };
    }
    case "document": {
      const ext = pick(random, DOC_EXTS);
      return {
        originalName: `${label}.${ext}`,
        type,
        size: Math.round((40 + random() * 5200) * 1024),
        width: null,
        height: null,
        durationMs: null,
      };
    }
    default: {
      const ext = pick(random, OTHER_EXTS);
      return {
        originalName: `${label}.${ext}`,
        type,
        size: Math.round((2 + random() * 180) * 1024 * 1024),
        width: null,
        height: null,
        durationMs: null,
      };
    }
  }
}

const POOL_BY_TYPE: Record<AssetType, readonly string[]> = {
  image: IMAGE_NAMES,
  video: VIDEO_NAMES,
  audio: AUDIO_NAMES,
  document: DOC_NAMES,
  other: OTHER_NAMES,
};

/** 每个项目生成的资产数量，覆盖网格整屏与分页。 */
const ASSETS_PER_PROJECT = 12;

export interface MockLibrary {
  projects: Project[];
  assets: Asset[];
  thumbnails: Record<string, ThumbnailRef>;
  settings: LibrarySettings;
}

export function createMockLibrary(): MockLibrary {
  const random = createRandom(20261212);
  const projects: Project[] = [];
  flattenProjects(PROJECT_SEEDS, null, 0, projects, random);

  const assets: Asset[] = [];
  const thumbnails: Record<string, ThumbnailRef> = {};
  let sequence = 0;

  const rootFolder = (projectId: string): string => {
    let cursor = projects.find((project) => project.id === projectId);
    while (cursor?.parentId) {
      const parent: Project | undefined = projects.find(
        (candidate) => candidate.id === cursor?.parentId,
      );
      if (!parent) break;
      cursor = parent;
    }
    return cursor?.folderPath ?? "D:\\Assets";
  };

  for (const project of projects) {
    for (let index = 0; index < ASSETS_PER_PROJECT; index += 1) {
      const type: AssetType = (
        ["image", "image", "video", "audio", "document", "other"] as const
      )[index % 6];
      const label = pick(random, POOL_BY_TYPE[type]);
      const spec = buildSpec(random, type, label, index + 1);
      const addedAt = SEED_NOW - Math.round(random() * 118 * DAY) - index * 3 * 3600_000;
      const modifiedAt = addedAt - Math.round(random() * 20 * DAY);
      const id = `ast-${(sequence += 1).toString().padStart(4, "0")}`;
      const role = ROLES[Math.floor(random() * ROLES.length)];
      const tagCount = Math.floor(random() * 3);
      const tags: string[] = [];
      for (let tagIndex = 0; tagIndex < tagCount; tagIndex += 1) {
        const tag = pick(random, TAG_POOL);
        if (!tags.includes(tag)) tags.push(tag);
      }
      const note = pick(random, NOTE_POOL);
      const hasAlias = random() > 0.66;

      assets.push({
        id,
        projectId: project.id,
        path: `${rootFolder(project.id)}\\${project.name}\\${spec.originalName}`,
        originalName: spec.originalName,
        alias: hasAlias
          ? `${project.name}·${spec.originalName.replace(/\.[^.]+$/, "")}`
          : null,
        note: note.length > 0 ? note : null,
        tags,
        type: spec.type,
        role,
        size: spec.size,
        modifiedAt,
        addedAt,
        width: spec.width,
        height: spec.height,
        durationMs: spec.durationMs,
        thumbPath: spec.type === "other" ? null : `thumbs/${id}.webp`,
        isMissing: false,
        isDeleted: false,
        deletedAt: null,
      });

      if (spec.type !== "other") {
        thumbnails[id] = {
          assetId: id,
          path: `thumbs/${id}.webp`,
          width: Math.min(512, spec.width ?? 320),
          height: Math.min(512, spec.height ?? 180),
          generatedAt: addedAt + 2000,
        };
      }
    }
  }

  /* 未归类资产：模拟「拖进来自动登记但还没归项目」。 */
  for (let index = 0; index < 16; index += 1) {
    const type: AssetType = index % 4 === 0 ? "image" : index % 4 === 1 ? "video" : index % 4 === 2 ? "document" : "audio";
    const label = pick(random, POOL_BY_TYPE[type]);
    const spec = buildSpec(random, type, label, index + 1);
    const id = `ast-u${index.toString().padStart(3, "0")}`;
    const addedAt = SEED_NOW - Math.round(random() * 26 * DAY);
    assets.push({
      id,
      projectId: null,
      path: `D:\\Downloads\\${spec.originalName}`,
      originalName: spec.originalName,
      alias: null,
      note: index % 3 === 0 ? "先放这儿，等确定归属再归档。" : null,
      tags: index % 4 === 0 ? ["待归类"] : [],
      type: spec.type,
      role: "uncategorized",
      size: spec.size,
      modifiedAt: addedAt - Math.round(random() * 2 * DAY),
      addedAt,
      width: spec.width,
      height: spec.height,
      durationMs: spec.durationMs,
      thumbPath: spec.type === "other" ? null : `thumbs/${id}.webp`,
      isMissing: false,
      isDeleted: false,
      deletedAt: null,
    });
    if (spec.type !== "other") {
      thumbnails[id] = {
        assetId: id,
        path: `thumbs/${id}.webp`,
        width: Math.min(512, spec.width ?? 320),
        height: Math.min(512, spec.height ?? 180),
        generatedAt: addedAt + 2000,
      };
    }
  }

  /* 「丢失」资产：磁盘上已不存在，源应用会把卡片标灰并提示。 */
  const missingIds = [assets[3]?.id, assets[27]?.id, assets[61]?.id].filter(
    (id): id is string => Boolean(id),
  );
  for (const id of missingIds) {
    const asset = assets.find((candidate) => candidate.id === id);
    if (asset) {
      asset.isMissing = true;
      asset.thumbPath = null;
      delete thumbnails[id];
    }
  }

  /* 回收站：与源应用一致，源文件不动，只软删元数据。 */
  for (const id of [assets[11]?.id, assets[19]?.id, assets[48]?.id]) {
    const asset = id ? assets.find((candidate) => candidate.id === id) : undefined;
    if (asset) {
      asset.isDeleted = true;
      asset.deletedAt = SEED_NOW - Math.round(random() * 5 * DAY);
    }
  }

  /* 项目封面：给需要展示封面的项目挑一张图。 */
  for (const project of projects) {
    const cover = assets.find(
      (asset) => asset.projectId === project.id && asset.type === "image" && !asset.isMissing,
    );
    if (cover) project.coverAssetId = cover.id;
  }

  const settings: LibrarySettings = {
    root: "D:\\AssetVault\\Library",
    ignoreRules: [".git", "node_modules", "*.tmp", "*.bak", "Thumbs.db"],
    thumbnailSize: 512,
    watchFolders: true,
    importMode: "reference",
    lastView: null,
    trashOptions: null,
  };

  return { projects, assets, thumbnails, settings };
}

/** 演示库的默认资产类型分布，供「库设置」页展示索引概览。 */
export function typeSummary(assets: readonly Asset[]): Record<AssetType, number> {
  const summary: Record<AssetType, number> = {
    video: 0,
    image: 0,
    audio: 0,
    document: 0,
    other: 0,
  };
  for (const asset of assets) {
    const type = asset.type ?? assetTypeOf(asset.path);
    summary[type] += 1;
  }
  return summary;
}
