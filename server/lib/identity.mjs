// 누가 어느 사이트에서 왔는지 정해요. 사이트는 클라이언트 말을 믿지 않고 서버가 정해요.
//  1) 서명 토큰이 있으면 그 사이트 · 이름 · 신분 (사이트 서버가 비밀키로 서명)
//  2) 없으면 접속한 페이지 주소(Origin)로 사이트를 정하고, 그 사이트가 secret 이 없을 때만 보낸 이름을 믿어요
//  3) 나머지는 일반 손님 (등 글씨 없음, 이름 '손님 N')
// 토큰: base64url(JSON{s:사이트id, n:이름, r:'doctor'|'student', exp:유닉스초}) + '.' + base64url(HMAC-SHA256(secret, 앞부분))
import crypto from 'node:crypto';

const ROLE = { doctor: '한의사', student: '한의대생' };
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const clean = (v, n = 20) => String(v || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, n);

export function signToken(secret, data) {
  const body = b64u(JSON.stringify(data));
  return body + '.' + b64u(crypto.createHmac('sha256', secret).update(body).digest());
}

export function createIdentity(cfg) {
  const sites = cfg.sites || [];
  const byOrigin = new Map();
  for (const s of sites) for (const o of s.origins || []) byOrigin.set(o.replace(/\/$/, ''), s);

  function verify(token) {
    if (typeof token !== 'string' || token.length > 600 || !token.includes('.')) return null;
    const [body, sig] = token.split('.');
    let data;
    try { data = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { return null; }
    const site = sites.find((s) => s.id === data.s);
    if (!site || !site.secret) return null;
    const want = b64u(crypto.createHmac('sha256', site.secret).update(body).digest());
    if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
    if (data.exp && Date.now() / 1000 > data.exp) return null;
    return { site, name: clean(data.n), role: ROLE[data.r] || '' };
  }
  const label = (role, name) => (role ? role + ' ' : '') + (name || '사용자');

  return {
    // 웹소켓을 받아도 되는 페이지 주소인가 (없음 · 서버 자신 · 등록된 사이트)
    originOk(origin, host) {
      if (!origin) return true;
      try { if (new URL(origin).host === host) return true; } catch (e) { return false; }
      return byOrigin.has(origin) || !!cfg.allowAnyOrigin;
    },
    frameAncestors: () => ["'self'"].concat([...byOrigin.keys()]).join(' '),
    // hello 를 받고 보이는 이름 · 등 글씨를 정해요
    resolve(origin, hello, id) {
      const t = verify(hello[2]);
      if (t) return { site: t.site.id, name: label(t.role, t.name), back: t.site.back || '' };
      const site = origin && byOrigin.get(origin);
      if (site && !site.secret) {
        const raw = clean(hello[0], 24);
        return { site: site.id, name: raw || label('', ''), back: site.back || '' };
      }
      return { site: 'public', name: (cfg.guestName || '손님') + ' ' + id, back: '' };
    },
  };
}
