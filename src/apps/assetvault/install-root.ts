/**
 * 新素材库默认根：跟随安装目录所在盘。
 *
 * 历史版本把库根写死成 `D:\AssetVault\Library`，即使用户把应用装到 E: 也一样。
 * Rust 侧新增 `install_location` 命令返回安装目录（`std::env::current_exe()` 的父
 * 目录），这里据此算出 `<安装盘>:\AssetVault\Library`。**只在“完全新建库”时使用**：
 * 已存库里的 root 字段永远优先，老用户的 D: 库不会因为默认值换盘而搬走。
 *
 * 本文件是纯函数层（无 import，Node 可直接加载断言）：真正取宿主路径的代码在
 * `tauri-bridge.ts` 的 `installLocation()` / `defaultLibraryRoot()`，库状态机在
 * `library-store.ts` 的 `hydrateFromHost()` 里用这些函数做决定。
 */

/** 旧版本写死的默认库根；用来识别“用户从未自定义过库根”。 */
export const LEGACY_DEFAULT_LIBRARY_ROOT = "D:\\AssetVault\\Library";

/** Rust 命令名（`src-tauri/src/install_location.rs`）。 */
export const INSTALL_LOCATION_COMMAND = "install_location";

/** `install_location` 的返回结构（Rust 侧 serde 输出 camelCase）。 */
export interface HostInstallLocation {
  exe: string;
  installDir: string;
  defaultLibraryRoot: string;
}

/**
 * `<盘符>:\AssetVault\Library`。
 *
 * 传的是安装目录（不是 exe 路径）。没有盘符（UNC / 相对路径）时退化为
 * `<安装目录>\AssetVault\Library`，保证路径始终可定位、可写。
 */
export function defaultLibraryRootFromInstallDir(installDir: string): string {
  const trimmed = installDir.trim().replace(/[\\/]+$/, "");
  const drive = /^([A-Za-z]):/.exec(trimmed);
  if (drive) return `${drive[1].toUpperCase()}:\\AssetVault\\Library`;
  return `${trimmed}\\AssetVault\\Library`;
}

export interface LibraryRootDecision {
  /** 已存库文件里的 root；新建库时为 null（哨兵空值不要传 ""）。 */
  storedRoot: string | null;
  /** `install_location` 给的默认根；宿主不可用时为 null。 */
  installDefaultRoot: string | null;
  /** 旧默认根（D:）上是否已经有库文件，即老用户的数据。 */
  legacyRootExists: boolean;
}

/**
 * 决定宿主模式下的库根：
 * 1. 用户显式选过（≠ 旧默认值）→ 原样保留；
 * 2. 存的是旧默认值且 D: 上确有库 → 继续用 D:（老用户数据不搬家）；
 * 3. 否则新建库 → 安装盘默认根。
 */
export function resolveHostLibraryRoot(input: LibraryRootDecision): string {
  const stored = input.storedRoot && input.storedRoot.trim() ? input.storedRoot.trim() : null;
  if (stored && stored !== LEGACY_DEFAULT_LIBRARY_ROOT) return stored;
  if (stored && input.legacyRootExists) return stored;
  return input.installDefaultRoot ?? stored ?? LEGACY_DEFAULT_LIBRARY_ROOT;
}
