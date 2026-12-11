// 정적 파일: 켤 때 한 번 읽어 gzip · brotli 로 미리 눌러 메모리에 둬요.
// 주소에 ?v=내용해시 를 붙여 브라우저가 1년간 다시 받지 않게 하고, index.html 만 매번 확인(304)해요.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json' };
const SEC = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'",
};
// [주소, root 기준 파일, 오래 캐시?]
const LIST = [
  ['/app.js', 'app/app.js', true], ['/app.css', 'app/app.css', true], ['/net.js', 'server/net.js', true],
  ['/kit/1/robin-sandbox.css', 'preview/kit/1/robin-sandbox.css', true], ['/kit/1/robin-sandbox.js', 'preview/kit/1/robin-sandbox.js', true],
  ['/icon.png', 'app/icon.png', false, true], ['/robin-app.json', 'app/robin-app.json', false, true],
];
const hash = (b) => crypto.createHash('sha1').update(b).digest('hex').slice(0, 10);

function pack(body, type, immutable) {
  // 그림은 이미 눌려 있어 다시 누르지 않아요 (켜는 시간이 길어지지 않게)
  if (/^image\//.test(type)) return { type, immutable, etag: '"' + hash(body) + '"', raw: body, gz: null, br: null };
  return {
    type, immutable, etag: '"' + hash(body) + '"', raw: body,
    gz: zlib.gzipSync(body, { level: 9 }),
    br: zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }),
  };
}

export function createStatic(cfg, log = console.log, frameAncestors = "'self'") {
  let files = new Map();
  // 등록된 사이트만 이 페이지를 iframe 으로 넣을 수 있어요
  const SECH = { ...SEC, 'Content-Security-Policy': SEC['Content-Security-Policy'] + '; frame-ancestors ' + frameAncestors };
  function load() {
    const next = new Map(), v = {};
    const read = (p) => fs.readFileSync(path.join(cfg.root, p));
    for (const [u, p, imm, optional] of LIST) {
      let body;
      try { body = read(p); } catch (e) { if (optional) continue; throw e; }
      const f = pack(body, TYPES[path.extname(p)], imm);
      next.set(u, f); v[u] = f.etag.slice(1, -1);
    }
    // 홍보 배너(server/promo/promo.json 과 그 그림). 없으면 건너뛰어요
    try {
      const pj = read('server/promo/promo.json');
      const list = JSON.parse(pj.toString('utf8')).items || [];
      next.set('/promo.json', pack(pj, TYPES['.json'], false));
      for (const it of list) {
        const name = path.basename(String(it.img || ''));
        if (!name || !TYPES[path.extname(name).toLowerCase()]) continue;
        try { next.set('/promo/' + name, pack(read('server/promo/' + name), TYPES[path.extname(name).toLowerCase()], false)); } catch (e) { log('홍보 그림 없음: ' + name); }
      }
    } catch (e) { if (e.code !== 'ENOENT') log('promo.json 읽기 실패: ' + e.message); }
    // index.html: 해시를 붙이고 app.js 뒤에 net.js 를 끼워요 (로빈판 원본은 그대로)
    let html = read('app/index.html').toString('utf8');
    html = html.replace(/(src|href)="(\/kit\/1\/[^"]+|app\.js|app\.css)"/g, (m, a, f) => {
      const key = f.startsWith('/') ? f : '/' + f;
      return v[key] ? `${a}="${f}?v=${v[key]}"` : m;
    });
    html = html.replace(/(<script [^>]*src="app\.js[^"]*"[^>]*><\/script>)/, `$1\n  <script src="net.js?v=${v['/net.js']}" defer></script>`);
    const idx = pack(Buffer.from(html), TYPES['.html'], false);
    next.set('/', idx); next.set('/index.html', idx);
    files = next; // 다 읽은 뒤 한 번에 바꿔요 (읽다 실패하면 예전 것 유지)
    log('파일 읽음: ' + [...files.keys()].join(' '));
  }
  load();
  if (cfg.watch) {
    let t = 0;
    for (const d of ['app', 'server']) {
      try { fs.watch(path.join(cfg.root, d), () => { clearTimeout(t); t = setTimeout(() => { try { load(); } catch (e) { log('다시 읽기 실패: ' + e.message); } }, 1000); }); } catch (e) { /* 무시 */ }
    }
  }
  // 처리했으면 true
  function handle(req, res) {
    const u = req.url.split('?')[0];
    const f = files.get(u);
    if (!f) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, SECH); res.end(); return true; }
    const h = { 'Content-Type': f.type, ETag: f.etag, Vary: 'Accept-Encoding',
      'Cache-Control': f.immutable && req.url.includes('?v=') ? 'public, max-age=31536000, immutable' : 'no-cache', ...SECH };
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); res.end(); return true; }
    const ae = req.headers['accept-encoding'] || '';
    let body = f.raw;
    if (!f.br) { /* 그림: 그대로 */ } else if (/\bbr\b/.test(ae)) { body = f.br; h['Content-Encoding'] = 'br'; } else if (/\bgzip\b/.test(ae)) { body = f.gz; h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = body.length;
    res.writeHead(200, h);
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }
  return { handle, reload: load, SEC };
}
