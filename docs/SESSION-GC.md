# 会话清理（session-gc）

## 为什么需要它

DSH 的「子智能体」面板由会话日志里的 `subagent/catalog` 事件投影而来，DSH 没有删除子会话的 API：

- `supervisor_archive` 只是把 id 写进 `workspace.json` 的 `archivedSessionIds`，**只影响侧栏会话列表**，面板行数不变。
- 直接删 `~/.dsh/sessions/<workspace>/<childId>` 和 `storages/session_projcache/sessions/<childId>.json`，面板那一行会变成 `unavailable`，**不会消失**（实测）。
- 要让行真正消失，只能离线重写会话日志，删掉对应 `subagent/catalog` 事件。

## 用法

**必须先完全退出 DeepSeek Harness**（脚本会用 `tasklist` 检测，运行中拒绝 `--yes`）。

```powershell
cd E:\WORK\forui_tauri

# 1) 预演：列出会删哪些行、保留哪些
npm run session:gc -- --from-archive "C:\Users\32166\.dsh\backups\supervisor-archive-<时间>.json"

# 2) 真删（自动备份到 %USERPROFILE%\.dsh\backups\session-gc-<时间戳>\）
npm run session:gc -- --from-archive "C:\Users\32166\.dsh\backups\supervisor-archive-<时间>.json" --yes

# 也可以按 id 指定
npm run session:gc -- --purge <childId1>,<childId2> --yes
```

参数：

| 参数 | 说明 |
|---|---|
| `--session <id\|路径>` | 不传时在唯一 workspace 里自动找会话日志 |
| `--from-archive <json>` | 用 `supervisor_archive` 的备份文件作为清理名单 |
| `--purge a,b` | 直接给 childId |
| `--keep a,b` | 额外保留（默认硬编码保留本轮 3 个运行中的子会话） |
| `--dry-run` / `--yes` | 默认 dry-run |
| `--keep-storage` | 只改日志，不移动子会话目录（测试用） |
| `--force-offline` | 跳过进程检测（仅副本测试） |

## 做了什么

1. 解码全部 zstd 帧（日志是多帧拼接，Node 的 `zstdDecompressSync` 只解第一帧，脚本按 magic `28 B5 2F FD` 逐帧解）。
2. 删除 `type === "subagent/catalog"` 且 `childId` 命中名单的事件，**其它事件一行不动**。
3. 备份原日志 → 逐行重新压缩成帧 → 原子替换。
4. 把命中的子会话目录与 projcache 文件移入备份目录，写 `manifest.json`。

## 已验证（2026-12-13）

在真实日志副本上：`events 12515 → 12488`、`subagent/catalog 30 → 3`（只剩 round12-ui / brand-design / skeleton-docs），输出 12488 帧全部可解、JSON 合法。真实日志未改动。

## 恢复

备份目录里有原日志 `.bak`、`sessions/`、`projcache/`、`manifest.json`；退出 DSH 后把文件移回原位即可。
