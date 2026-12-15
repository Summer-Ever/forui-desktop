// 历史页切日回归检查：后端 legionHistoryDay 返回“全量事件”，切日只能在本地按所选日期筛选/统计，
// 不能拿只含当前选中日的事件当全量去重算别的日期（那会把其他日期算成 0 条或串用今天的模式）。
// 用法：node scripts/check-legion-history-day.mjs（Vite SSR 加载真实 store.ts，api 用内存桩）
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const { computeDayStats, dayKeyOf, eventsForDay } = await import("../src/apps/legion/derive.ts");

const MOCK_API = "\0legion-day-mock:api";
const MOCK_LOG = "\0legion-day-mock:log";
const MOCK_REACT = "\0legion-day-mock:react";
const isStore = (importer) => typeof importer === "string" && importer.replace(/\\/g, "/").endsWith("/src/apps/legion/store.ts");

const mock = {
  events: [],
  historyCalls: [],
  serve: "all",
  settings: { logLines: 200, pollMs: 5000 },
  status: { backend: "mock", active: true },
  rules: [],
};
globalThis.__legionDayMock = mock;

const server = await createServer({
  root: fileURLToPath(new URL("..", import.meta.url)),
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, watch: null },
  ssr: { noExternal: true },
  optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [
    {
      name: "legion-day-test-mock",
      enforce: "pre",
      resolveId(source, importer) {
        if (!isStore(importer)) return null;
        if (source === "./api") return MOCK_API;
        if (source === "@/lib/logs") return MOCK_LOG;
        if (source === "react") return MOCK_REACT;
        return null;
      },
      load(id) {
        if (id === MOCK_API) {
          return [
            "const s = globalThis.__legionDayMock;",
            "export async function legionSettings(){ return s.settings; }",
            "export async function legionStatus(){ return s.status; }",
            "export async function legionRules(){ return s.rules; }",
            "export async function legionHistoryDay(day){",
            "  s.historyCalls.push(day);",
            "  if (s.serve === 'day-only') return s.events.filter((e) => s.dayOf(e.at) === day);",
            "  return s.events;",
            "}",
            "export async function legionLogTail(){ return []; }",
            "export function legionBackendSource(){ return 'mock'; }",
          ].join("\n");
        }
        if (id === MOCK_LOG) return "export function log(){}";
        if (id === MOCK_REACT) {
          return "export function useSyncExternalStore(_s, get){ return get(); } export function useEffect(){}";
        }
        return null;
      },
    },
  ],
});

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok - ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL - ${name}`);
    console.error(error);
  }
}

try {
  const store = await server.ssrLoadModule("/src/apps/legion/store.ts");
  mock.dayOf = dayKeyOf;

  const now = new Date();
  const today = dayKeyOf(now);
  const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterday = dayKeyOf(yesterdayDate);
  const at = (d, h, m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0).toISOString();
  const event = (id, when, to, from = null) => ({
    id, at: when, kind: "switch", from, to,
    power: "AC", battery: null, fan1: null, fan2: null, thermalRaw: null, smartFanRaw: null,
    proc: "", title: "", source: "test",
  });
  const y1 = event("y1", at(yesterdayDate, 9, 0), "quiet");
  const y2 = event("y2", at(yesterdayDate, 10, 0), "balanced", "quiet");
  const y3 = event("y3", at(yesterdayDate, 10, 30), "balanced");
  const t1 = event("t1", at(now, 9, 0), "performance");
  const t2 = event("t2", at(now, 9, 30), "quiet", "performance");
  const allEvents = [t2, y2, t1, y1, y3]; // 故意乱序：后端返回全部历史，不保证顺序

  mock.events = allEvents;
  mock.serve = "all";
  await store.refreshLegion();
  const s = store.useLegion();
  check("首次刷新：全量事件入库，当天统计只算当天", () => {
    assert.equal(mock.historyCalls.length, 1);
    assert.equal(s.events.length, 5, "store 必须保留全部历史事件");
    assert.equal(s.day, today);
    assert.equal(s.stats.records, 2);
    assert.equal(s.stats.first, t1.at);
    assert.equal(s.stats.last, t2.at);
    assert.deepEqual(s.stats.modes.map((m) => m.name).sort(), ["performance", "quiet"]);
  });

  await store.setLegionDay(yesterday);
  const afterYesterday = store.useLegion();
  check("切到昨天：不重新拉取，按本地时区从全量事件重算，不串用今天的模式", () => {
    assert.equal(mock.historyCalls.length, 1, "切日复用了已加载的全量事件，未重新请求");
    assert.equal(afterYesterday.day, yesterday);
    assert.equal(afterYesterday.events.length, 5, "切日不应裁剪 store 的事件");
    assert.equal(afterYesterday.stats.day, yesterday);
    assert.equal(afterYesterday.stats.records, 3);
    assert.equal(afterYesterday.stats.first, y1.at);
    assert.equal(afterYesterday.stats.last, y3.at);
    assert.deepEqual(afterYesterday.stats.modes.map((m) => m.name).sort(), ["balanced", "quiet"]);
    assert.deepEqual(eventsForDay(afterYesterday.events, yesterday).map((e) => e.id), ["y1", "y2", "y3"]);
    assert.deepEqual(eventsForDay(afterYesterday.events, today).map((e) => e.id), ["t1", "t2"]);
  });

  await store.setLegionDay(today);
  const afterToday = store.useLegion();
  check("再切回今天：仍是今天的 2 条统计，不残留昨天", () => {
    assert.equal(mock.historyCalls.length, 1);
    assert.equal(afterToday.day, today);
    assert.equal(afterToday.stats.records, 2);
    assert.equal(afterToday.stats.first, t1.at);
    assert.equal(afterToday.stats.last, t2.at);
  });

  // 原始失败条件复现：如果后端/缓存只给了“当前选中日”的事件，切到别的日期就会拿着今天的事件重算昨天。
  mock.events = allEvents.filter((e) => dayKeyOf(e.at) === today);
  mock.serve = "day-only";
  await store.refreshLegion();
  await store.setLegionDay(yesterday);
  const bad = store.useLegion();
  check("原始失败条件：只含当前日事件的载荷切到昨天 → 昨天被算成 0 条（故 store 必须保完整历史）", () => {
    assert.equal(bad.stats.records, 0);
    assert.equal(eventsForDay(bad.events, yesterday).length, 0);
    assert.equal(computeDayStats(allEvents, yesterday).records, 3, "全量事件才能得到昨天的 3 条");
  });
} finally {
  await server.close();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
