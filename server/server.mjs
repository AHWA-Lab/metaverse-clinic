// 메타버스 한의원 맥 미니 서버 (라이브러리 없이 Node 만으로)
//  - 정적 파일: 시작할 때 한 번 읽고 gzip · brotli 로 미리 눌러 메모리에 둬요. 요청마다 디스크 · 압축 일을 안 해요.
//  - 파일 이름 뒤에 ?v=내용해시 를 붙여서 브라우저가 1년 동안 다시 받지 않게 해요(index.html 만 매번 확인, 304).
//  - 함께 접속: /ws 웹소켓. 받은 상태를 모아 두었다가 1초에 10번, 바뀐 것만 한 덩어리로 모두에게 보내요.
//    메시지를 사람마다 따로 만들지 않고 한 번 만든 프레임을 그대로 돌려써요. 아무도 없으면 타이머도 멈춰요.
// 실행: node server/server.mjs   (PORT=8080 HOST=0.0.0.0 MAX_PLAYERS=60)
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_PLAYERS = +process.env.MAX_PLAYERS || 60;
const TICK_MS = 100;
const MAX_MSG = 512;        // 한 메시지 최대 바이트
const MAX_RATE = 20;        // 1초에 받을 최대 메시지 수 (넘으면 끊어요)

/* ---------------- 정적 파일 ---------------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };
const FILES = new Map();
const hash = (b) => crypto.createHash('sha1').update(b).digest('hex').slice(0, 10);

function pack(urlPath, body, type, immutable) {
  const etag = '"' + hash(body) + '"';
  FILES.set(urlPath, {
    type, etag, immutable,
    raw: body,
    gz: zlib.gzipSync(body, { level: 9 }),
    br: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }),
  });
  return etag.slice(1, -1);
}
function load() {
  FILES.clear();
  const read = (p) => fs.readFileSync(path.join(ROOT, p));
  const v = {};
  for (const [u, p] of [['/app.js', 'app/app.js'], ['/app.css', 'app/app.css'], ['/net.js', 'server/net.js'],
    ['/kit/1/robin-sandbox.css', 'preview/kit/1/robin-sandbox.css'], ['/kit/1/robin-sandbox.js', 'preview/kit/1/robin-sandbox.js']]) {
    v[u] = pack(u, read(p), TYPES[path.extname(p)], true);
  }
  for (const extra of ['icon.png', 'robin-app.json']) {
    try { pack('/' + extra, read('app/' + extra), TYPES[path.extname(extra)], false); } catch (e) { /* 없으면 건너뛰어요 */ }
  }
  // index.html: 파일마다 ?v=해시 를 붙이고, app.js 바로 뒤에 net.js 를 붙여요 (로빈판 원본은 그대로)
  let html = read('app/index.html').toString('utf8');
  html = html.replace(/(src|href)="(\/kit\/1\/[^"]+|app\.js|app\.css)"/g, (m, a, f) => {
    const key = f.startsWith('/') ? f : '/' + f;
    return v[key] ? `${a}="${f}?v=${v[key]}"` : m;
  });
  html = html.replace(/(<script [^>]*src="app\.js[^"]*"[^>]*><\/script>)/, `$1\n  <script src="net.js?v=${v['/net.js']}" defer></script>`);
  pack('/', Buffer.from(html), TYPES['.html'], false);
  FILES.set('/index.html', FILES.get('/'));
  console.log('파일 읽음:', [...FILES.keys()].join(' '));
}
load();
// 파일을 고치면 서버를 다시 켜지 않아도 새로 읽어요 (1초 묶어서 한 번)
let reloadT = 0;
for (const d of ['app', 'server']) {
  try { fs.watch(path.join(ROOT, d), () => { clearTimeout(reloadT); reloadT = setTimeout(() => { try { load(); } catch (e) { console.error(e.message); } }, 1000); }); } catch (e) { /* watch 안 되면 그냥 둬요 */ }
}

const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'",
};
function serve(req, res) {
  const u = req.url.split('?')[0];
  if (u === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`ok ${clients.size}\n`); return; }
  const f = FILES.get(u);
  if (!f || (req.method !== 'GET' && req.method !== 'HEAD')) { res.writeHead(404, SEC); res.end(); return; }
  const h = Object.assign({
    'Content-Type': f.type, ETag: f.etag, Vary: 'Accept-Encoding',
    'Cache-Control': f.immutable && req.url.includes('?v=') ? 'public, max-age=31536000, immutable' : 'no-cache',
  }, SEC);
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); res.end(); return; }
  const ae = req.headers['accept-encoding'] || '';
  let body = f.raw;
  if (/\bbr\b/.test(ae)) { body = f.br; h['Content-Encoding'] = 'br'; } else if (/\bgzip\b/.test(ae)) { body = f.gz; h['Content-Encoding'] = 'gzip'; }
  h['Content-Length'] = body.length;
  res.writeHead(200, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}

/* ---------------- 웹소켓 (필요한 만큼만 직접 구현) ---------------- */
const clients = new Map();   // id -> client
let nextId = 1;
const dirty = new Map();     // id -> 상태 배열 (이번 틱에 바뀐 것만)
const joins = [], leaves = [];
let ticker = null;

function frame(str) {
  const p = Buffer.from(str);
  const n = p.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : null;
  if (head) return Buffer.concat([head, p]);
  const h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([h, p]);
}
const CTRL = (op, payload = Buffer.alloc(0)) => Buffer.concat([Buffer.from([0x80 | op, payload.length]), payload]);

function send(c, buf) {
  // 느린 접속자는 쌓인 게 많으면 이번 것을 건너뛰어요 (서버 메모리 보호)
  if (c.sock.writableLength > 64 * 1024) return;
  c.sock.write(buf);
}
function broadcast(buf) { for (const c of clients.values()) if (c.ready) send(c, buf); }

function tick() {
  if (!clients.size) { clearInterval(ticker); ticker = null; return; }
  if (!dirty.size && !joins.length && !leaves.length) return;
  const msg = {};
  if (joins.length) msg.j = joins.splice(0);
  if (leaves.length) msg.l = leaves.splice(0);
  if (dirty.size) { msg.t = []; for (const [id, s] of dirty) msg.t.push([id].concat(s)); dirty.clear(); }
  broadcast(frame(JSON.stringify(msg)));
}

const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24) || '접속자';
function okState(s) {
  if (!Array.isArray(s) || s.length !== 10) return false;
  for (let i = 0; i < 10; i++) if (typeof s[i] !== 'number' || !Number.isFinite(s[i]) || Math.abs(s[i]) > 1000) return false;
  return true;
}

function onMessage(c, text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { return; }
  if (!d || typeof d !== 'object') return;
  if (Array.isArray(d.h) && !c.ready) {
    c.ready = true;
    c.name = cleanName(d.h[0]);
    c.back = d.h[1] === 'AJ' ? 'AJ' : 'KMCA';
    // 새 사람에게: 내 번호 + 지금 있는 사람 전부
    const others = [...clients.values()].filter((o) => o.ready && o !== c);
    const hello = { y: c.id, j: others.map((o) => [o.id, o.name, o.back]), t: others.filter((o) => o.state).map((o) => [o.id].concat(o.state)) };
    send(c, frame(JSON.stringify(hello)));
    joins.push([c.id, c.name, c.back]);
    return;
  }
  if (d.s && c.ready && okState(d.s)) { c.state = d.s; dirty.set(c.id, d.s); }
}

function drop(c) {
  if (!clients.has(c.id)) return;
  clients.delete(c.id);
  dirty.delete(c.id);
  if (c.ready) leaves.push(c.id);
  try { c.sock.destroy(); } catch (e) { /* 무시 */ }
}

function upgrade(req, sock) {
  const key = req.headers['sec-websocket-key'];
  if (req.url.split('?')[0] !== '/ws' || !key || clients.size >= MAX_PLAYERS) {
    sock.end('HTTP/1.1 ' + (clients.size >= MAX_PLAYERS ? '503 Service Unavailable' : '400 Bad Request') + '\r\n\r\n');
    return;
  }
  const origin = req.headers.origin;
  let sameOrigin = !origin;
  try { sameOrigin = sameOrigin || new URL(origin).host === req.headers.host; } catch (e) { sameOrigin = false; }
  if (!sameOrigin && !process.env.ALLOW_ANY_ORIGIN) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  sock.setNoDelay(true);
  const c = { id: nextId++, sock, ready: false, state: null, name: '', back: 'KMCA', buf: Buffer.alloc(0), alive: true, count: 0, winAt: Date.now() };
  clients.set(c.id, c);
  if (!ticker) ticker = setInterval(tick, TICK_MS);

  sock.on('data', (chunk) => {
    c.buf = c.buf.length ? Buffer.concat([c.buf, chunk]) : chunk;
    if (c.buf.length > 4 * MAX_MSG) return drop(c);
    while (c.buf.length >= 2) {
      const b0 = c.buf[0], b1 = c.buf[1], op = b0 & 15, masked = b1 & 128;
      let len = b1 & 127, off = 2;
      if (!masked) return drop(c);           // 브라우저는 늘 가려서 보내요
      if (len === 126) { if (c.buf.length < 4) return; len = c.buf.readUInt16BE(2); off = 4; } else if (len === 127) return drop(c);
      if (len > MAX_MSG) return drop(c);
      if (c.buf.length < off + 4 + len) return;
      const mask = c.buf.subarray(off, off + 4);
      const data = Buffer.from(c.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      c.buf = c.buf.subarray(off + 4 + len);
      if (!(b0 & 128)) return drop(c);       // 조각난 메시지는 안 받아요(쓸 일 없음)
      c.alive = true;
      const now = Date.now();
      if (now - c.winAt > 1000) { c.winAt = now; c.count = 0; }
      if (++c.count > MAX_RATE) return drop(c);
      if (op === 1) onMessage(c, data.toString('utf8'));
      else if (op === 8) { try { sock.write(CTRL(8)); } catch (e) { /* 무시 */ } return drop(c); }
      else if (op === 9) sock.write(CTRL(10, data.subarray(0, 125)));
    }
  });
  sock.on('close', () => drop(c));
  sock.on('error', () => drop(c));
}

// 30초마다 살아 있는지 봐요 (대답 없으면 끊어요)
setInterval(() => {
  for (const c of clients.values()) {
    if (!c.alive) { drop(c); continue; }
    c.alive = false;
    try { c.sock.write(CTRL(9)); } catch (e) { drop(c); }
  }
}, 30000).unref();

const server = http.createServer(serve);
server.on('upgrade', upgrade);
server.keepAliveTimeout = 5000;
server.headersTimeout = 10000;
server.requestTimeout = 15000;
server.listen(PORT, HOST, () => console.log(`메타버스 한의원 서버: http://${HOST}:${PORT}/  (최대 ${MAX_PLAYERS}명)`));
