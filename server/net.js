// 함께 접속 (맥 미니 서버판에서만 붙어요. 로빈판 세 파일에는 없어요)
// 서버 부하를 줄이려고: 바뀐 것만, 1초에 최대 10번, 숫자는 소수 둘째 자리까지만 보내요.
(function () {
  'use strict';
  const SEND_MS = 100;          // 보내는 간격 (서버가 모아 보내는 간격 100ms 와 맞춰요)
  const IDLE_MS = 5000;         // 가만히 있어도 이만큼마다 한 번은 보내요(살아 있다는 표시)
  let mc = null, ws = null, me = null, lastSent = '', lastAt = 0, retry = 1000, timer = 0;
  // 서버 주소: <script src="net.js" data-server="wss://서버/ws"> 또는 window.MC_SERVER, 없으면 이 페이지의 서버
  // 서명 토큰: 주소의 ?t= 또는 window.MC_TOKEN (사이트 서버가 만들어 줘요)
  const tag = document.currentScript;
  const SERVER = (tag && tag.dataset.server) || window.MC_SERVER || ((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  let TOKEN = window.MC_TOKEN || '';
  try { TOKEN = TOKEN || new URLSearchParams(location.search).get('t') || ''; } catch (e) { /* 무시 */ }

  function url() { return SERVER; }
  function connect() {
    try { ws = new WebSocket(url()); } catch (e) { return later(); }
    ws.onopen = function () {
      retry = 1000;
      const m = mc.me();
      ws.send(JSON.stringify({ h: [m.name, m.back, TOKEN] }));
      lastSent = '';
    };
    ws.onmessage = function (ev) {
      let d;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (d.y !== undefined) me = d.y;
      if (d.me && mc.setMe) mc.setMe(d.me[0], d.me[1]); // 서버가 정한 내 이름 · 등 글씨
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
  // 홍보 배너: 서버의 promo.json 을 읽어 그림을 걸고, 단추를 누르면 새 탭으로 링크를 열어요
  // 홍보 배너: 서버의 promo.json 을 읽어 그림을 걸어요. url 이 있으면 단추로 새 탭을 열어요.
  // 그림은 다 받은 뒤 적힌 순서대로 걸어요(게시판 돌려 보기 순서가 흔들리지 않게)
  function loadPromos(api) {
    if (!api.addPromo || typeof fetch !== 'function') return;
    fetch('promo.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      const list = ((d && d.items) || []).filter(function (it) { return it && it.img && (!it.url || /^https:\/\//.test(String(it.url))); });
      return Promise.all(list.map(function (it) {
        return new Promise(function (res) {
          const img = new Image();
          img.onload = function () { res({ it, img }); };
          img.onerror = function () { res(null); };
          img.src = 'promo/' + encodeURIComponent(it.img);
        });
      }));
    }).then(function (got) {
      (got || []).forEach(function (g) {
        if (!g) return;
        const it = g.it;
        api.addPromo({ image: g.img, spot: it.spot, x: it.x, z: it.z, face: it.face, w: it.w, title: it.title, button: it.button,
          open: it.url ? function () { window.open(it.url, '_blank', 'noopener'); } : undefined });
      });
    }).catch(function () { /* 홍보 없음 */ });
  }
  // 로빈 접수 중 강의 포스터: 강의동 입구 맞은편 강의 게시판에 걸고, 누르면 신청 화면을 열어요
  function loadEvents(api) {
    if (!api.addPromo || typeof fetch !== 'function') return;
    fetch('events.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      ((d && d.items) || []).forEach(function (it) {
        if (!it || !it.img || !/^https:\/\/kmca\.io\/events\//.test(String(it.url || ''))) return;
        const img = new Image();
        img.onload = function () {
          api.addPromo({ image: img, spot: 'hall', w: 1.7, title: it.title, button: '신청하기',
            open: function () { window.open(it.url, '_blank', 'noopener'); } });
        };
        img.src = it.img;
      });
    }).catch(function () { /* 강의 없음 */ });
  }
  // 전광판: 서버가 받아 둔 누리집 슬라이드를 순서대로 걸어 돌려 보여요. url 이 있으면 단추로 열어요
  function loadSlides(api) {
    if (!api.addPromo || typeof fetch !== 'function') return;
    fetch('slides.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      const list = ((d && d.items) || []).filter(function (it) { return it && /^slide\/\d+\.[a-z]+$/.test(String(it.img || '')); });
      return Promise.all(list.map(function (it) {
        return new Promise(function (res) {
          const img = new Image();
          img.onload = function () { res({ it, img }); };
          img.onerror = function () { res(null); };
          img.src = it.img;
        });
      }));
    }).then(function (got) {
      (got || []).forEach(function (g) {
        if (!g) return;
        const url = /^https:\/\//.test(String(g.it.url || '')) ? g.it.url : '';
        api.addPromo({ image: g.img, spot: 'billboard', title: g.it.title, button: '자세히 보기',
          open: url ? function () { window.open(url, '_blank', 'noopener'); } : undefined });
      });
    }).catch(function () { /* 슬라이드 없음 */ });
  }
  function start() {
    mc = window.MetaClinic;
    if (!mc) return setTimeout(start, 200);
    loadPromos(mc);
    loadEvents(mc);
    loadSlides(mc);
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
