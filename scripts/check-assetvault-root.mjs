// 素材库默认根回归检查：新库默认根必须跟随安装盘，老库/用户自定义根必须保持不变。
// 用法：node scripts/check-assetvault-root.mjs（Node 22.6+ 直接跑 .ts，纯函数层无 import）
import assert from "node:assert/strict";

const { defaultLibraryRootFromInstallDir, resolveHostLibraryRoot, LEGACY_DEFAULT_LIBRARY_ROOT } =
  await import("../src/apps/assetvault/install-root.ts");

const checks = [];
function check(name, fn) {
  fn();
  checks.push(name);
}

check("安装盘是 E: → E:\\AssetVault\\Library", () =>
  assert.equal(
    defaultLibraryRootFromInstallDir("E:\\WORK\\forui_tauri\\src-tauri\\target\\release"),
    "E:\\AssetVault\\Library",
  ),
);

check("安装盘是 C: → C:\\AssetVault\\Library", () =>
  assert.equal(
    defaultLibraryRootFromInstallDir("C:\\Program Files\\Forui"),
    "C:\\AssetVault\\Library",
  ),
);

check("小写盘符统一大写 + 末尾分隔符清理", () =>
  assert.equal(
    defaultLibraryRootFromInstallDir("d:\\Tools\\forui\\"),
    "D:\\AssetVault\\Library",
  ),
);

check("UNC 路径没有盘符 → 安装目录下的 AssetVault\\Library", () =>
  assert.equal(
    defaultLibraryRootFromInstallDir("\\\\nas\\share\\forui"),
    "\\\\nas\\share\\forui\\AssetVault\\Library",
  ),
);

check("用户显式选过库根 → 原样保留", () =>
  assert.equal(
    resolveHostLibraryRoot({
      storedRoot: "F:\\MyAssets",
      installDefaultRoot: "E:\\AssetVault\\Library",
      legacyRootExists: false,
    }),
    "F:\\MyAssets",
  ),
);

check("老用户库在 D: → 不搬家", () =>
  assert.equal(
    resolveHostLibraryRoot({
      storedRoot: LEGACY_DEFAULT_LIBRARY_ROOT,
      installDefaultRoot: "E:\\AssetVault\\Library",
      legacyRootExists: true,
    }),
    LEGACY_DEFAULT_LIBRARY_ROOT,
  ),
);

check("全新库（无已存根） → 安装盘默认根", () =>
  assert.equal(
    resolveHostLibraryRoot({
      storedRoot: null,
      installDefaultRoot: "E:\\AssetVault\\Library",
      legacyRootExists: false,
    }),
    "E:\\AssetVault\\Library",
  ),
);

check("宿主命令不可用 → 回退旧默认根", () =>
  assert.equal(
    resolveHostLibraryRoot({
      storedRoot: null,
      installDefaultRoot: null,
      legacyRootExists: false,
    }),
    LEGACY_DEFAULT_LIBRARY_ROOT,
  ),
);

for (const name of checks) console.log(`PASS ${name}`);
console.log(`\n${checks.length} checks passed`);
