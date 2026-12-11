// 로빈(kmca.io) 접수 중인 강의 포스터: 30분마다 강의 목록과 포스터를 받아 메모리에 두고
//   /events.json         [{ slug, title, img, url }]
//   /evposter/<slug>.<확장자>  포스터 그림
// 으로 내줘요. 브라우저는 우리 서버에서만 받으니 바깥 주소 · CORS 걱정이 없어요.
const BASE = 'https://kmca.io';
const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX = 6, EVERY = 30 * 60 * 1000, MAX_BYTES = 6 * 1024 * 1024;

export function createEvents(log = console.log, SEC = {}) {
  let list = [], posters = new Map(), json = Buffer.from('{"items":[]}');
  async function refresh() {
    try {
      const r = await fetch(BASE + '/api/v1/events', { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = ((await r.json()) || {}).data || [];
      const open = data.filter((e) => e && e.status === 'open' && !e.is_full && /^[a-z0-9-]+$/i.test(e.slug || '') && /^\/uploads\/[\w./-]+$/.test(e.poster_url || '')).slice(0, MAX);
      const nextPosters = new Map(), items = [];
      for (const e of open) {
        const ext = (e.poster_url.match(/\.[a-z]+$/i) || [''])[0].toLowerCase();
        if (!TYPES[ext]) continue;
        const name = e.slug + ext;
        let body = posters.get(name) && posters.get(name).src === e.poster_url ? posters.get(name) : null;
        if (!body) {
          const pr = await fetch(BASE + e.poster_url, { signal: AbortSignal.timeout(20000) });
          if (!pr.ok) { log('포스터 못 받음: ' + e.slug); continue; }
          const buf = Buffer.from(await pr.arrayBuffer());
          if (buf.length > MAX_BYTES) { log('포스터가 너무 커요: ' + e.slug); continue; }
          body = { buf, type: TYPES[ext], src: e.poster_url };
        }
        nextPosters.set(name, body);
        items.push({ slug: e.slug, title: String(e.title || '').slice(0, 120), img: 'evposter/' + name, url: BASE + '/events/' + e.slug });
      }
      posters = nextPosters; list = items;
      json = Buffer.from(JSON.stringify({ items }));
      log('로빈 강의 포스터: ' + (items.map((i) => i.slug).join(' ') || '없음'));
    } catch (err) { log('로빈 강의 목록 실패: ' + err.message); }
  }
  refresh();
  setInterval(refresh, EVERY).unref();
  // 처리했으면 true
  function handle(req, res) {
    const u = req.url.split('?')[0];
    if (u === '/events.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ...SEC });
      res.end(req.method === 'HEAD' ? undefined : json); return true;
    }
    const m = u.match(/^\/evposter\/([a-z0-9-]+\.[a-z]+)$/i);
    if (m && posters.has(m[1])) {
      const p = posters.get(m[1]);
      res.writeHead(200, { 'Content-Type': p.type, 'Cache-Control': 'public, max-age=600', ...SEC });
      res.end(req.method === 'HEAD' ? undefined : p.buf); return true;
    }
    return false;
  }
  return { handle, size: () => list.length };
}
