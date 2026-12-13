#!/usr/bin/env node
/**
 * session-gc — 离线清理会话日志里的废弃子智能体。
 *
 * 背景：DSH 的「子智能体」面板由会话日志中的 `subagent/catalog` 事件投影而来，
 * 没有删除 API；只删子会话存储只会让那一行变成 unavailable。本工具在 DSH 未运行时
 * 重写会话日志，移除指定 childId 的 catalog 事件，并把子会话目录/缓存移入备份。
 *
 * 只动 `subagent/catalog` 事件，其它事件一行不删。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const KEEP_ALWAYS = [
  "f07f6180-1ed0-482c-b18e-25a8c766f1b2", // round12-ui
  "9bec4979-e11b-4cf3-8e89-c4dbe26a1964", // brand-design
  "436d4fa8-66d4-4887-903f-758a5ff47bb1", // skeleton-docs
];
const HOME = os.homedir();
const DSH = path.join(HOME, ".dsh");
const SESSIONS = path.join(DSH, "sessions");
const PROJ = path.join(DSH, "storages", "session_projcache", "sessions");

function parseArgs(argv) {
  const opts = { dryRun: !argv.includes("--yes"), keepStorage: argv.includes("--keep-storage"), keep: [...KEEP_ALWAYS], purge: [], backupDir: null, log: null, fakeRunning: argv.includes("--fake-running"), forceOffline: argv.includes("--force-offline") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--purge") opts.purge.push(...String(next() || "").split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--from-archive") opts.archive = next();
    else if (a === "--keep") opts.keep.push(...String(next() || "").split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--backup-dir") opts.backupDir = next();
    else if (a === "--session") opts.session = next();
    else if (a === "--help" || a === "-h") opts.help = true;
  }
  return opts;
}

function usage() {
  return `session-gc — 清理会话日志中的废弃 subagent 事件

用法：
  node tools/session-gc.mjs --from-archive <supervisor-archive-*.json> [--session <id|path>] [--dry-run|--yes]
  node tools/session-gc.mjs --purge <id,id,...> [--yes]

默认 dry-run；--yes 才真正改写日志并移动子会话存储。
必须先退出 DSH（检测到 DeepSeek Harness.exe 在运行会拒绝 --yes）。
备份默认写到 %USERPROFILE%\\.dsh\\backups\\session-gc-<时间戳>。
`;
}

function isDshRunning() {
  try {
    const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq DeepSeek Harness.exe", "/NH"], { encoding: "utf8" });
    return /DeepSeek Harness\.exe/i.test(out);
  } catch { return false; }
}

function decodeFrames(buf) {
  const positions = [];
  let i = buf.indexOf(MAGIC);
  while (i !== -1) { positions.push(i); i = buf.indexOf(MAGIC, i + 4); }
  const parts = [];
  let bad = 0;
  for (const pos of positions) {
    try { const chunk = zlib.zstdDecompressSync(buf.subarray(pos)); if (chunk.length) parts.push(chunk); }
    catch { bad++; }
  }
  return { text: Buffer.concat(parts).toString("utf8"), frames: positions.length, bad };
}

function encodeFrames(lines) {
  return Buffer.concat(lines.map((line) => zlib.zstdCompressSync(Buffer.from(`${line}\n`, "utf8"))));
}

function resolveLog(opts) {
  if (opts.session && existsSync(opts.session)) return path.resolve(opts.session);
  const wsDirs = readdirSync(SESSIONS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(SESSIONS, d.name));
  if (opts.session) {
    const hit = wsDirs.map((w) => path.join(w, String(opts.session))).find((p) => existsSync(p));
    if (!hit) throw Error(`找不到会话目录：${opts.session}`);
    const f = path.join(hit, "session.v4.jsonl.zstd");
    if (!existsSync(f)) throw Error(`会话目录里没有 session.v4.jsonl.zstd：${hit}`);
    return f;
  }
  const logs = wsDirs.map((w) => path.join(w, "session.v4.jsonl.zstd")).filter(existsSync);
  if (logs.length !== 1) throw Error(`默认会话不唯一（${logs.length} 个），请用 --session 指定 sessionId 或日志路径`);
  return logs[0];
}

function findSessionDir(id) {
  for (const name of readdirSync(SESSIONS, { withFileTypes: true })) {
    if (!name.isDirectory()) continue;
    const p = path.join(SESSIONS, name.name, id);
    if (existsSync(p)) return p;
  }
  return null;
}

function loadPurgeIds(opts) {
  const ids = new Set(opts.purge);
  if (opts.archive) {
    const j = JSON.parse(readFileSync(path.resolve(opts.archive), "utf8"));
    for (const row of j.sessions || []) if (row?.id) ids.add(String(row.id));
  }
  for (const k of opts.keep) ids.delete(k);
  return [...ids];
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(usage()); return; }
  const logPath = resolveLog(opts);
  const purgeIds = loadPurgeIds(opts);
  if (!purgeIds.length) throw Error("没有可清理的 id：用 --purge 或 --from-archive 指定");

  const raw = readFileSync(logPath);
  const { text, frames, bad } = decodeFrames(raw);
  const lines = text.split("\n").filter((l) => l.trim());
  const purgeSet = new Set(purgeIds);
  const kept = [];
  const removed = [];
  let catalogTotal = 0;
  for (const line of lines) {
    let event = null;
    try { event = JSON.parse(line); } catch { kept.push(line); continue; }
    if (event?.type === "subagent/catalog") {
      catalogTotal++;
      const id = String(event?.data?.childId || "");
      if (purgeSet.has(id)) { removed.push({ id, name: event?.data?.name ?? null, seq: event.seq }); continue; }
    }
    kept.push(line);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupDir = opts.backupDir ? path.resolve(opts.backupDir) : path.join(DSH, "backups", `session-gc-${stamp}`);
  const result = {
    dry_run: opts.dryRun,
    log: logPath,
    frames, bad_frames: bad, events_in: lines.length, events_out: kept.length,
    catalog_in: catalogTotal, catalog_removed: removed.length,
    purge_ids: purgeIds.length, keep: opts.keep,
    backup_dir: opts.dryRun ? null : backupDir,
    dirs_moved: [], projcache_moved: [], missing: [],
  };

  if (opts.dryRun) { console.log(JSON.stringify(result, null, 2)); return; }
  if (!opts.forceOffline && (opts.fakeRunning || isDshRunning())) throw Error("检测到 DSH 正在运行：请先完全退出 DeepSeek Harness 再执行 --yes");

  mkdirSync(backupDir, { recursive: true });
  copyFileSync(logPath, path.join(backupDir, path.basename(logPath) + ".bak"));
  const tmp = `${logPath}.gc-${process.pid}.tmp`;
  writeFileSync(tmp, encodeFrames(kept));
  renameSync(tmp, logPath);

  if (opts.keepStorage) { result.storage_skipped = true; writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify({ created_at: new Date().toISOString(), log: logPath, removed }, null, 2)); console.log(JSON.stringify(result, null, 2)); return; }

  for (const { id } of removed) {
    const dir = findSessionDir(id);
    if (dir) {
      const target = path.join(backupDir, "sessions", path.basename(path.dirname(dir)));
      mkdirSync(target, { recursive: true });
      renameSync(dir, path.join(target, id));
      result.dirs_moved.push(id);
    } else result.missing.push(id);
    const proj = path.join(PROJ, `${id}.json`);
    if (existsSync(proj)) {
      const ptarget = path.join(backupDir, "projcache");
      mkdirSync(ptarget, { recursive: true });
      renameSync(proj, path.join(ptarget, `${id}.json`));
      result.projcache_moved.push(id);
    }
  }

  writeFileSync(path.join(backupDir, "manifest.json"), JSON.stringify({ created_at: new Date().toISOString(), log: logPath, removed }, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

try { main(); } catch (error) { console.error(`session-gc: ${error?.message || error}`); process.exit(2); }


