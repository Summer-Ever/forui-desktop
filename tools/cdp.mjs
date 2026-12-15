// Minimal Chrome DevTools Protocol helper for the running Tauri/WebView2 app.
// Requires the app to be started with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
//
//   node tools/cdp.mjs audit            reload the page, collect console errors, dump viewport facts + all visible text
//   node tools/cdp.mjs eval "<expr>"    evaluate an expression and print its JSON value
//   node tools/cdp.mjs shot <out.png>   Page.captureScreenshot of the webview
//   node tools/cdp.mjs console <secs>   attach and print console/log entries for N seconds (no reload)

const PORT = Number(process.env.CDP_PORT ?? 9222);

async function findTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const pages = list.filter((t) => t.type === "page");
      const page =
        pages.find((t) => (t.url ?? "").includes("localhost:1420")) ?? pages[0];
      if (page?.webSocketDebuggerUrl) return page;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`no CDP page target on port ${PORT}`);
}

async function connect(url) {
  const ws = new WebSocket(url);
  let nextId = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("ws error")));
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  await opened;
  return { send, events, close: () => ws.close() };
}

async function evaluate(send, expression) {
  const r = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (r.exceptionDetails) {
    throw new Error(
      `eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
    );
  }
  return r.result.value;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Clicks by visible text so tests never need the real mouse.
const clickByTextJs = (text, selector = "button,[role=button],a") => `
(() => {
  const needle = ${JSON.stringify(text)};
  const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})];
  const hit = nodes.find((n) => (n.textContent ?? "").replace(/\\s+/g, " ").trim().includes(needle));
  if (!hit) return { ok: false, candidates: nodes.map((n) => (n.textContent ?? "").trim()).filter(Boolean).slice(0, 40) };
  hit.click();
  return { ok: true, clicked: (hit.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 60) };
})()`;

const openSettingsJs = `
(() => {
  const icon = document.querySelector('header svg.lucide-settings');
  const btn = icon ? icon.closest('button') : [...document.querySelectorAll('header button')].pop();
  if (!btn) return { ok: false, reason: 'no settings button' };
  btn.click();
  return { ok: true };
})()`;

// Measures the settings modal in *visual* CSS pixels (zoom included).
const dialogJs = `
(() => {
  const d = document.querySelector('.dialog-settings');
  if (!d) return { open: false, viewport: { w: innerWidth, h: innerHeight } };
  const r = d.getBoundingClientRect();
  const inner = d.querySelector('.overflow-y-auto') || d.firstElementChild;
  const ir = inner.getBoundingClientRect();
  const all = [...inner.querySelectorAll('*')];
  const find = (needle) => all.filter((el) => (el.textContent ?? '').includes(needle)).pop();
  const box = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { top: Math.round(b.top), bottom: Math.round(b.bottom) };
  };
  const reset = find('恢复默认配置');
  const behavior = find('桌面行为');
  const inside = (el) => el && el.getBoundingClientRect().bottom <= ir.bottom + 1 && el.getBoundingClientRect().top >= ir.top - 1;
  return {
    open: true,
    viewport: { w: innerWidth, h: innerHeight },
    uiScaleVar: getComputedStyle(document.documentElement).getPropertyValue('--ui-scale').trim(),
    dialog: {
      zoom: getComputedStyle(d).zoom,
      display: getComputedStyle(d).display,
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      left: Math.round(r.left), right: Math.round(r.right),
      w: Math.round(r.width), h: Math.round(r.height),
    },
    fitsViewport: r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1,
    body: {
      clientH: inner.clientHeight, scrollH: inner.scrollHeight,
      scrollTop: Math.round(inner.scrollTop),
      canScroll: inner.scrollHeight > inner.clientHeight + 1,
      overflowY: getComputedStyle(inner).overflowY,
    },
    sections: {
      header: !!find('系统设置'),
      displayGroup: !!find('显示与缩放'),
      themeGroup: !!find('外观与主题'),
      behaviorGroup: !!find('桌面行为'),
      resetCard: !!find('恢复默认配置'),
    },
    bottomItemVisible: { behavior: inside(behavior), reset: inside(reset), resetBox: box(reset) },
  };
})()`;

const scrollJs = (pos) => `
(() => {
  const d = document.querySelector('.dialog-settings');
  if (!d) return { ok: false, reason: 'no dialog' };
  const inner = d.querySelector('.overflow-y-auto') || d.firstElementChild;
  inner.scrollTop = ${pos === "bottom" ? "inner.scrollHeight" : "0"};
  return { ok: true, scrollTop: Math.round(inner.scrollTop), scrollH: inner.scrollHeight, clientH: inner.clientHeight };
})()`;


const auditJs = `
(() => {
  const cs = getComputedStyle;
  const root = document.querySelector('.ui-scale-root');
  const h1 = document.querySelector('h1');
  const h2 = document.querySelector('h2');
  const title = document.querySelector('.font-display, [class*="font-display"]');
  const bodyStyle = cs(document.body);
  const pick = (el) => (el ? cs(el) : null);
  const num = (s) => (s ? Math.round(parseFloat(s) * 100) / 100 : null);
  const rm = document.documentElement;
  return {
    viewport: {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      devicePixelRatio: window.devicePixelRatio,
      screen: { w: screen.width, h: screen.height, availH: screen.availHeight },
      visualViewport: visualViewport ? { w: visualViewport.width, h: visualViewport.height, scale: visualViewport.scale } : null,
    },
    rootFontSize: { inline: rm.style.fontSize, computed: cs(rm).fontSize },
    htmlClass: rm.className,
    scaleRoot: root
      ? {
          zoom: cs(root).zoom,
          width: root.style.width,
          height: root.style.height,
          rect: (() => { const r = root.getBoundingClientRect(); return { w: num(r.width), h: num(r.height) }; })(),
        }
      : null,
    fonts: {
      body: bodyStyle.fontFamily,
      h1: pick(h1)?.fontFamily,
      h2: pick(h2)?.fontFamily,
      display: pick(title)?.fontFamily,
      h2Size: pick(h2)?.fontSize,
    },
    layout: {
      aside: (() => { const a = document.querySelector('aside'); return a ? num(a.getBoundingClientRect().width) : null; })(),
      headerH: (() => { const h = document.querySelector('header'); return h ? num(h.getBoundingClientRect().height) : null; })(),
      cards: document.querySelectorAll('[data-slot="card"]').length,
      buttons: document.querySelectorAll('button').length,
    },
    dialogs: document.querySelectorAll('[role="dialog"]').length,
    toasts: document.querySelectorAll('[data-sonner-toast]').length,
    text: document.body.innerText.replace(/\\n{3,}/g, '\\n\\n'),
  };
})()`;

function summarizeEvents(events) {
  const out = [];
  for (const e of events) {
    if (e.method === "Runtime.consoleAPICalled") {
      const { type, args } = e.params;
      if (type === "error" || type === "warning" || type === "assert") {
        out.push({
          kind: `console.${type}`,
          text: args.map((a) => a.value ?? a.description ?? a.type).join(" ").slice(0, 600),
        });
      }
    }
    if (e.method === "Runtime.exceptionThrown") {
      out.push({
        kind: "exception",
        text: (e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text).slice(0, 600),
      });
    }
    if (e.method === "Log.entryAdded") {
      const { level, text, source } = e.params.entry;
      if (level === "error") out.push({ kind: "log.error(" + source + ")", text: String(text).slice(0, 600) });
    }
  }
  return out;
}

const [, , mode = "audit", arg = ""] = process.argv;
const target = await findTarget();
const { send, events, close } = await connect(target.webSocketDebuggerUrl);

try {
  if (mode === "audit") {
    await send("Runtime.enable");
    await send("Log.enable");
    await send("Page.enable");
    await send("Page.reload", { ignoreCache: true });
    await sleep(3500);
    const facts = await evaluate(send, auditJs);
    const console_ = summarizeEvents(events);
    console.log(JSON.stringify({ target: { url: target.url, title: target.title }, facts, console: console_ }, null, 2));
  } else if (mode === "eval") {
    await send("Runtime.enable");
    console.log(JSON.stringify(await evaluate(send, arg), null, 2));
  } else if (mode === "click") {
    await send("Runtime.enable");
    console.log(JSON.stringify(await evaluate(send, clickByTextJs(arg)), null, 2));
    await sleep(600);
  } else if (mode === "shot") {
    await send("Page.enable");
    const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(arg, Buffer.from(r.data, "base64"));
    console.log(JSON.stringify({ ok: true, out: arg }));
  } else if (mode === "console") {
    await send("Runtime.enable");
    await send("Log.enable");
    await sleep(Number(arg || 3) * 1000);
    console.log(JSON.stringify(summarizeEvents(events), null, 2));
  } else {
    throw new Error("unknown mode: " + mode);
  }
} finally {
  close();
}
