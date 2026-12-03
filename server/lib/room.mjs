// 한 공간(방): 접속자 상태를 모아 두었다가 tickMs 마다 바뀐 것만 한 덩어리로 모두에게 보내요.
// 메시지는 한 번만 만들어 모두에게 그대로 보내고, 아무도 없으면 타이머도 멈춰요.
// 방을 여러 개(층 · 채널)로 늘릴 때는 createRoom 을 여러 번 부르면 돼요.
import { textFrame } from './ws.mjs';

function okState(s) {
  if (!Array.isArray(s) || s.length !== 10) return false;
  for (let i = 0; i < 10; i++) if (typeof s[i] !== 'number' || !Number.isFinite(s[i]) || Math.abs(s[i]) > 1000) return false;
  return true;
}

// identity: lib/identity.mjs (hello 로 이름 · 등 글씨를 정해요)
export function createRoom({ tickMs = 100, maxPlayers = 60 } = {}, identity) {
  const members = new Map(); // id -> { id, conn, ready, name, back, state }
  const dirty = new Map(), joins = [], leaves = [];
  let nextId = 1, timer = null;

  function broadcast(frame) { for (const m of members.values()) if (m.ready) m.conn.send(frame); }
  function tick() {
    if (!members.size) { clearInterval(timer); timer = null; return; }
    if (!dirty.size && !joins.length && !leaves.length) return;
    const msg = {};
    if (joins.length) msg.j = joins.splice(0);
    if (leaves.length) msg.l = leaves.splice(0);
    if (dirty.size) { msg.t = []; for (const [id, s] of dirty) msg.t.push([id].concat(s)); dirty.clear(); }
    broadcast(textFrame(JSON.stringify(msg)));
  }
  function onText(m, text) {
    let d;
    try { d = JSON.parse(text); } catch (e) { return; }
    if (!d || typeof d !== 'object') return;
    if (Array.isArray(d.h) && !m.ready) {
      m.ready = true;
      const who = identity.resolve(m.origin, d.h, m.id);
      m.name = who.name; m.back = who.back; m.site = who.site;
      const others = [...members.values()].filter((o) => o.ready && o !== m);
      m.conn.send(textFrame(JSON.stringify({ y: m.id, me: [m.name, m.back], j: others.map((o) => [o.id, o.name, o.back]), t: others.filter((o) => o.state).map((o) => [o.id].concat(o.state)) })));
      joins.push([m.id, m.name, m.back]);
      return;
    }
    if (d.s && m.ready && okState(d.s)) { m.state = d.s; dirty.set(m.id, d.s); }
  }
  return {
    full: () => members.size >= maxPlayers,
    size: () => members.size,
    // 사이트별 접속자 수 (healthz 용)
    bySite() { const c = {}; for (const m of members.values()) if (m.ready) c[m.site] = (c[m.site] || 0) + 1; return c; },
    add(conn, origin) {
      const m = { id: nextId++, conn, origin: origin || '', ready: false, name: '', back: '', site: '', state: null };
      members.set(m.id, m);
      conn.onText = (t) => onText(m, t);
      conn.onClose = () => {
        if (!members.delete(m.id)) return;
        dirty.delete(m.id);
        if (m.ready) leaves.push(m.id);
      };
      if (!timer) timer = setInterval(tick, tickMs);
      return m.id;
    },
    pingAll() { for (const m of members.values()) m.conn.ping(); },
  };
}
