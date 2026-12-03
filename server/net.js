// 함께 접속 (맥 미니 서버판에서만 붙어요. 로빈판 세 파일에는 없어요)
// 서버 부하를 줄이려고: 바뀐 것만, 1초에 최대 8번, 숫자는 소수 둘째 자리까지만 보내요.
(function () {
  'use strict';
  const SEND_MS = 125;          // 보내는 간격
  const IDLE_MS = 5000;         // 가만히 있어도 이만큼마다 한 번은 보내요(살아 있다는 표시)
  let mc = null, ws = null, me = null, lastSent = '', lastAt = 0, retry = 1000, timer = 0;

  function url() {
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  }
  function connect() {
    try { ws = new WebSocket(url()); } catch (e) { return later(); }
    ws.onopen = function () {
      retry = 1000;
      const m = mc.me();
      ws.send(JSON.stringify({ h: [m.name, m.back] }));
      lastSent = '';
    };
    ws.onmessage = function (ev) {
      let d;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d.y !== undefined) me = d.y;
      if (d.j) d.j.forEach(function (a) { if (a[0] !== me) mc.add(a[0], a[1], a[2]); });
      if (d.l) d.l.forEach(function (id) { mc.remove(id); });
      if (d.t) d.t.forEach(function (a) { if (a[0] !== me) mc.set(a[0], a.slice(1)); });
    };
    ws.onclose = function () {
      ws = null; me = null;
      // 끊기면 다른 접속자를 지우고 조금씩 늦춰 가며 다시 붙어요
      if (window.__mcIds) window.__mcIds.forEach(function (id) { mc.remove(id); });
      later();
    };
    ws.onerror = function () { try { ws.close(); } catch (e) { /* 무시 */ } };
  }
  function later() {
    clearTimeout(timer);
    timer = setTimeout(connect, retry);
    retry = Math.min(30000, retry * 2);
  }
  function tick() {
    if (!ws || ws.readyState !== 1 || document.hidden) return;
    const s = JSON.stringify(mc.state()), now = Date.now();
    if (s === lastSent && now - lastAt < IDLE_MS) return;
    lastSent = s; lastAt = now;
    ws.send('{"s":' + s + '}');
  }
  function start() {
    mc = window.MetaClinic;
    if (!mc) return setTimeout(start, 200);
    // 끊길 때 지울 수 있게 넣은 id 를 기억해요
    const ids = window.__mcIds = new Set();
    const add = mc.add, remove = mc.remove;
    mc = Object.assign({}, mc, {
      add: function (id, n, b) { ids.add(id); add(id, n, b); },
      remove: function (id) { ids.delete(id); remove(id); },
    });
    connect();
    setInterval(tick, SEND_MS);
  }
  start();
})();
