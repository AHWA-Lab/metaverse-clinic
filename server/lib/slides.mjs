// 전광판 슬라이드: AJ탕전원 일반한약 누리집 첫 화면의 main_Popup2 슬라이드 그림을 하루에 한 번(서버를 켤 때 + 24시간마다) 받아 메모리에 두고
//   /slides.json            { items: [{ title, img, url }] }
//   /slide/<번호>.<확장자>   그림
// 으로 내줘요. 슬라이드를 바꾸면 서버판 전광판도 저절로 바뀌어요.
const PAGE = 'https://www.ajherb.co.kr/shop/main';
const ORIGIN = 'https://www.ajherb.co.kr';
const TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const MAX = 12, EVERY = 24 * 60 * 60 * 1000, MAX_BYTES = 6 * 1024 * 1024;
const unesc = (t) => String(t || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

export function parseSlides(html) {
  const i = html.indexOf('class="main_Popup2"');
  if (i < 0) return [];
  const end = html.indexOf('main_Popup2_pagination', i);
  const block = html.slice(i, end > 0 ? end : i + 40000);
  const out = [];
  // 슬라이드 하나: <a href=… class="swiper-slide"> 또는 <div class="swiper-slide"> 안의 main_Popup2_img
  for (const part of block.split(/(?=<(?:a|div)\b[^>]*class="swiper-slide")/)) {
    const img = part.match(/<img\b[^>]*class="main_Popup2_img"[^>]*>/);
    if (!img) continue;
    const src = (img[0].match(/\bsrc="([^"]+)"/) || [])[1];
    const alt = (img[0].match(/\balt="([^"]*)"/) || [])[1];
    const href = (part.match(/^<a\b[^>]*\bhref="([^"]*)"/) || [])[1];
    if (!src) continue;
    const url = unesc(href);
    out.push({ src: new URL(unesc(src), ORIGIN).href, title: unesc(alt) || '슬라이드', url: /^https:\/\//.test(url) ? url : '' });
  }
  return out.slice(0, MAX);
}

export function createSlides(log = console.log, SEC = {}) {
  let imgs = new Map(), json = Buffer.from('{"items":[]}');
  async function refresh() {
    try {
      const r = await fetch(PAGE, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'Mozilla/5.0 (metaverse-clinic slides)' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = parseSlides(await r.text());
      const next = new Map(), items = [];
      for (let k = 0; k < list.length; k++) {
        const it = list[k];
        if (!it.src.startsWith(ORIGIN + '/')) continue;
        let got = [...imgs.values()].find((v) => v.src === it.src);
        if (!got) {
          const ir = await fetch(it.src, { signal: AbortSignal.timeout(20000) });
          const type = String(ir.headers.get('content-type') || '').split(';')[0].trim();
          if (!ir.ok || !TYPES[type]) { log('슬라이드 그림 못 받음: ' + it.title); continue; }
          const buf = Buffer.from(await ir.arrayBuffer());
          if (buf.length > MAX_BYTES) continue;
          got = { buf, type, src: it.src };
        }
        const name = k + TYPES[got.type];
        next.set(name, got);
        items.push({ title: it.title.slice(0, 80), img: 'slide/' + name, url: it.url });
      }
      imgs = next;
      json = Buffer.from(JSON.stringify({ items }));
      log('전광판 슬라이드: ' + (items.map((i) => i.title).join(' · ') || '없음'));
    } catch (err) { log('전광판 슬라이드 실패: ' + err.message); }
  }
  refresh();
  setInterval(refresh, EVERY).unref();
  function handle(req, res) {
    const u = req.url.split('?')[0];
    if (u === '/slides.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ...SEC });
      res.end(req.method === 'HEAD' ? undefined : json); return true;
    }
    const m = u.match(/^\/slide\/(\d+\.[a-z]+)$/);
    if (m && imgs.has(m[1])) {
      const p = imgs.get(m[1]);
      res.writeHead(200, { 'Content-Type': p.type, 'Cache-Control': 'public, max-age=600', ...SEC });
      res.end(req.method === 'HEAD' ? undefined : p.buf); return true;
    }
    return false;
  }
  return { handle };
}
