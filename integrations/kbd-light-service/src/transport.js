// Transport layer: talks to the local iot_driver bridge over gRPC-web (127.0.0.1:3814).
// Sends raw 64-byte HID reports to the keyboard via /driver.DriverGrpc/sendMsg.
import http from 'node:http';

const HOST = process.env.LIGHT_DRIVER || 'http://127.0.0.1:3814';
const ORIGIN = 'https://iotdriver.qmk.top';
const HOSTURL = new URL(HOST);
const HHOST = HOSTURL.hostname;
const HPORT = Number(HOSTURL.port) || 80;

const GRPC_HEADERS = {
  'Content-Type': 'application/grpc-web-text',
  'Accept': 'application/grpc-web-text',
  'X-Grpc-Web': '1',
  'X-User-Agent': 'grpc-web-javascript/0.1',
  'Origin': ORIGIN,
};

// ---- protobuf helpers ----
function varint(n) { const out = []; while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n >>>= 7; } out.push(n); return Buffer.from(out); }
function pbString(field, str) { const b = Buffer.from(str, 'utf8'); return Buffer.concat([varint((field << 3) | 2), varint(b.length), b]); }
function pbBytes(field, buf) { return Buffer.concat([varint((field << 3) | 2), varint(buf.length), buf]); }
function pbUInt(field, val) { return Buffer.concat([varint((field << 3) | 0), varint(val)]); }
function grpcFrame(pb) { const h = Buffer.alloc(5); h[0] = 0; h.writeUInt32BE(pb.length, 1); return Buffer.concat([h, pb]); }

// One fresh TCP connection per request avoids the driver's sticky "cant find path"
// state after a transient HID error.
function httpPost(grpcPath, bodyBuf, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(bodyBuf).toString('base64');
    const req = http.request({
      host: HHOST, port: HPORT, path: '/driver.DriverGrpc/' + grpcPath, method: 'POST', agent: false,
      headers: { ...GRPC_HEADERS, 'Content-Length': Buffer.byteLength(body), 'Connection': 'close' },
    }, res => {
      res.setEncoding('utf8');
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve({ status: res.statusCode, text: data }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.end(body);
  });
}

// Each gRPC-Web flush may be independently padded. Buffer.from(text, 'base64')
// by itself stops at the first '=' and loses the status trailer on this driver.
function decodeText(text) {
  const input = text.trimEnd();
  if (!input || input.length > 1_000_000) return null;
  const chunks = [];
  let start = 0;
  while (start < input.length) {
    const pad = input.indexOf('=', start);
    const end = pad < 0 ? input.length : pad + (input[pad + 1] === '=' ? 2 : 1);
    const chunk = input.slice(start, end);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(chunk) || chunk.length % 4 === 1 || (pad >= 0 && chunk.length % 4)) return null;
    const bytes = Buffer.from(chunk, 'base64');
    if (bytes.toString('base64').replace(/=+$/, '') !== chunk.replace(/=+$/, '')) return null;
    chunks.push(bytes);
    start = end;
  }
  return Buffer.concat(chunks);
}

function decodeResponse(text) {
  const reject = (err) => ({ ok: false, err });
  const bin = decodeText(text);
  if (!bin) return reject('malformed gRPC-web response');
  if (bin.length === 0) return { ok: false, err: 'empty gRPC-web response' };
  const messages = [];
  let trailer = '';
  for (let i = 0; i + 5 <= bin.length;) {
    const flag = bin[i]; const len = bin.readUInt32BE(i + 1); i += 5;
    if (flag !== 0 && flag !== 0x80) return { ok: false, err: 'unknown gRPC-web frame flag' };
    if (i + len > bin.length) return { ok: false, err: 'truncated gRPC-web frame' };
    const payload = bin.subarray(i, i + len); i += len;
    if (flag === 0x80) {
      if (messages.length !== 1 || trailer || i !== bin.length) return { ok: false, err: 'unexpected gRPC-web trailer' };
      trailer = payload.toString('utf8');
      const status = trailer.trim().split(/\r?\n/).filter(line => /^grpc-status\s*:/i.test(line));
      if (status.length !== 1) return reject('malformed gRPC status trailer');
      const code = status[0].replace(/^grpc-status\s*:\s*/i, '').trim();
      if (code !== '0') return reject(code ? `gRPC status ${code}` : 'gRPC failure');
    } else messages.push(payload);
  }
  if (!trailer) return { ok: false, err: 'gRPC-web response missing trailer' };
  const pb = messages[0];
  let j = 0, err = '';
  const rv = () => {
    if (j >= pb.length) throw new Error('truncated message');
    let r = 0, s = 0, b;
    do {
      if (j >= pb.length || s >= 35) throw new Error('invalid message field number or length');
      b = pb[j++]; r += (b & 0x7f) * 2 ** s; s += 7;
    } while (b & 0x80);
    return r;
  };
  try {
    while (j < pb.length) {
      const tag = rv(); const field = tag >> 3, wire = tag & 7;
      if (!field) throw new Error('invalid protobuf field');
      if (wire === 2) {
        const length = rv();
        if (j + length > pb.length) throw new Error('truncated string field');
        const value = pb.subarray(j, j + length); j += length;
        if (field === 1) err = value.toString('utf8');
      } else if (wire === 0) { rv(); }
      else throw new Error('unexpected protobuf wire type');
    }
  } catch (e) { return { ok: false, err: e.message }; }
  return { ok: !err, err };
}

// Decode MCP/device stream frames: at least one complete message must be present.
// A clean EOF on an incomplete frame or a receive timeout without a path proves nothing.
function decodeWatch(b64text) {
  const bin = decodeText(b64text);
  if (!bin) return null;
  let i = 0, messages = 0, text = '';
  while (i < bin.length) {
    if (i + 5 > bin.length) return null;
    const flag = bin[i], len = bin.readUInt32BE(i + 1); i += 5;
    if (flag > 0x80 || i + len > bin.length) return null;
    if (flag !== 0x80) { messages++; text += bin.subarray(i, i + len).toString('latin1'); }
    i += len;
  }
  return messages ? text : null;
}

function watchDevRaw(timeoutMs) {
  return new Promise((resolve, reject) => {
    const target = this;
    const body = Buffer.from(grpcFrame(Buffer.alloc(0))).toString('base64');
    let done = false, req, timer;
    const finish = (value = '') => {
      if (done) return; done = true; clearTimeout(timer);
      try { req.destroy(); } catch { }
      resolve(typeof value === 'string' ? value : '');
    };
    req = http.request({
      host: HHOST, port: HPORT, path: '/driver.DriverGrpc/watchDevList', method: 'POST', agent: false,
      headers: { ...GRPC_HEADERS, 'Content-Length': Buffer.byteLength(body), 'Connection': 'close' },
    }, res => {
      const chunks = [];
      let bytes = 0;
      res.on('data', c => {
        if (done) return;
        const chunk = Buffer.from(c, 'utf8');
        if (bytes + chunk.length > 1_000_000) { finish(); return; }
        chunks.push(chunk); bytes += chunk.length;
        const text = Buffer.concat(chunks).toString('ascii');
        // A non-ending base64 quantum is held until the next socket chunk.
        const dec = decodeWatch(text);
        if (dec === null) return; // TCP may split a Base64 quantum or a gRPC frame.
        if (/\\\\\?\\HID#[^"\\]+?\\KBD/.test(dec)) finish(text);
      });
      res.on('end', () => finish(Buffer.concat(chunks).toString('ascii')));
      res.on('error', () => finish());
    });
    req.on('error', () => finish());
    timer = setTimeout(() => finish(), timeoutMs);
    req.end(body);
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class Transport {
  constructor() {
    this.cachedPath = null;
    this.queue = Promise.resolve();
    this.post = (path, body) => httpPost(path, body);
    this.lastSendAt = 0;
    this.minGapMs = Number(process.env.LIGHT_MIN_GAP || 650);
    this.stats = { sent: 0, errors: 0, retries: 0 };
  }

  async devices() {
    const text = await watchDevRaw(2000);
    const latin = decodeWatch(text) ?? '';
    const paths = [...latin.matchAll(/\\\\\?\\HID#[^"\\]+?\\KBD/g)].map(m => m[0]);
    const ids = [...new Set([...latin.matchAll(/VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})/g)].map(m => `VID_${m[1].toUpperCase()}&PID_${m[2].toUpperCase()}`))];
    return { paths: [...new Set(paths)], ids, online: paths.length > 0 };
  }

  async resolvePath(force = false) {
    if (!force && this.cachedPath) return this.cachedPath;
    for (let i = 0; i < 2; i++) {
      try {
        const { paths } = await this.devices();
        if (paths.length) { this.cachedPath = paths[0]; return paths[0]; }
      } catch { }
      await sleep(120);
    }
    if (this.cachedPath) return this.cachedPath;
    throw new Error('未找到键盘设备, 请确认键盘已连接且 iot_driver 正在运行');
  }

  // Serialize all writes; enforce a minimum gap so the device can settle between reports.
  send(report) {
    const task = this.queue.then(() => this._sendWithRetry(report));
    this.queue = task.catch(() => { });
    return task;
  }

  async _sendWithRetry(report, retries = 4) {
    const msg = Buffer.alloc(64); Buffer.from(report).copy(msg, 0, 0, 64);
    let dp = await this.resolvePath();
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const wait = this.minGapMs - (Date.now() - this.lastSendAt);
      if (wait > 0) await sleep(wait);
      const pb = Buffer.concat([pbString(1, dp), pbBytes(2, msg), pbUInt(3, 1)]);
      try {
        const res = await this.post('sendMsg', grpcFrame(pb));
        const response = decodeResponse((res && res.text) || '');
        const status = res && res.status;
        if (status !== 200) throw new Error(`HTTP ${status}`);
        if (response.ok) { this.stats.sent++; this.lastSendAt = Date.now(); return { ok: true }; }
        const err = response.err; lastErr = err;
        this.stats.errors++;
        if (/invalid message|invalid protobuf|truncated |unknown frame|frame flag|frame size|unexpected|empty gRPC|missing trailer|malformed|bad-response/.test(err)) return { ok: false, error: err };
        if (attempt >= retries) return { ok: false, error: err };
        // device is briefly unavailable right after a write -> wait, re-enumerate, retry
        if (/cant find path|not find|cannot find/i.test(err)) { this.stats.retries++; await sleep(700); this.cachedPath = null; try { dp = await this.resolvePath(true); } catch { } continue; }
        if (/hidapi|busy|timeout|semaphore|设备没有发挥作用/i.test(err)) { this.stats.retries++; await sleep(200 * (attempt + 1)); continue; }
        return { ok: false, error: err };
      } catch (e) {
        lastErr = e.message; this.stats.errors++;
        if (attempt >= retries) return { ok: false, error: lastErr };
        this.stats.retries++;
        await sleep(200 * (attempt + 1));
      }
    }
    return { ok: false, error: lastErr };
  }
}
