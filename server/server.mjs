// 메타버스 한의원 서버 (Node 만, 라이브러리 없음)
//   lib/config.mjs  설정 (config.json · 환경변수)
//   lib/static.mjs  정적 파일 (미리 압축 · 해시 캐시)
//   lib/ws.mjs      웹소켓 연결
//   lib/room.mjs    함께 접속 중계
//   lib/identity.mjs 사이트 · 이름 정하기 (AJAD · 로빈 · 일반)
//   lib/events.mjs  로빈 접수 중 강의 포스터 (강의 게시판)
//   lib/slides.mjs  AJ탕전원 누리집 슬라이드 (대문 밖 전광판)
// 실행: node server/server.mjs
import http from 'node:http';
import { loadConfig } from './lib/config.mjs';
import { createStatic } from './lib/static.mjs';
import { accept } from './lib/ws.mjs';
import { createRoom } from './lib/room.mjs';
import { createIdentity } from './lib/identity.mjs';
import { createEvents } from './lib/events.mjs';
import { createSlides } from './lib/slides.mjs';

const cfg = loadConfig();
const log = (s) => console.log(new Date().toISOString() + ' ' + s);
const identity = createIdentity(cfg);
const files = createStatic(cfg, log, identity.frameAncestors());
const room = createRoom(cfg, identity);
const events = createEvents(log, files.SEC);
const slides = createSlides(log, files.SEC);

const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end(`ok ${room.size()} ${JSON.stringify(room.bySite())}\n`); return; }
  if (events.handle(req, res) || slides.handle(req, res)) return;
  if (!files.handle(req, res)) { res.writeHead(404, files.SEC); res.end(); }
});
server.on('upgrade', (req, sock) => {
  if (req.url.split('?')[0] !== '/ws') { sock.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
  if (room.full()) { sock.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
  if (!identity.originOk(req.headers.origin, req.headers.host)) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
  const conn = accept(req, sock, cfg);
  if (conn) room.add(conn, req.headers.origin);
});
server.keepAliveTimeout = 5000;
server.headersTimeout = 10000;
server.requestTimeout = 15000;
setInterval(() => room.pingAll(), cfg.pingMs).unref();
process.on('SIGHUP', () => { try { files.reload(); } catch (e) { log('다시 읽기 실패: ' + e.message); } });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { log('끄는 중'); server.close(); process.exit(0); });
server.listen(cfg.port, cfg.host, () => log(`메타버스 한의원 서버 http://${cfg.host}:${cfg.port}/ (최대 ${cfg.maxPlayers}명, 파일 ${cfg.root})`));
