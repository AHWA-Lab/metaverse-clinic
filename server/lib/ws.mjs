// 웹소켓: 이 앱에 필요한 만큼만 (글자 메시지 · ping/pong · 닫기). 라이브러리 없이.
// 다른 구현(uWebSockets 등)으로 바꿀 때는 이 파일만 같은 모양(accept → conn{send, close, on…})으로 바꾸면 돼요.
import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function textFrame(str) {
  const p = Buffer.from(str), n = p.length;
  if (n < 126) return Buffer.concat([Buffer.from([0x81, n]), p]);
  if (n < 65536) return Buffer.concat([Buffer.from([0x81, 126, n >> 8, n & 255]), p]);
  const h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([h, p]);
}
const ctrl = (op, payload = Buffer.alloc(0)) => Buffer.concat([Buffer.from([0x80 | op, payload.length]), payload]);

// 핸드셰이크를 마치고 연결 객체를 돌려줘요. 못 받으면 null.
// 받아도 되는 곳인지(Origin 등)는 부르는 쪽에서 먼저 봐요.
export function accept(req, sock, { maxMsg, maxRate }) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return null; }
  const acc = crypto.createHash('sha1').update(key + GUID).digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  sock.setNoDelay(true);

  const conn = { alive: true, closed: false, onText: null, onClose: null };
  let buf = Buffer.alloc(0), count = 0, winAt = Date.now();
  conn.send = (frame) => {
    // 느린 접속자는 쌓인 게 많으면 이번 것을 건너뛰어요 (서버 메모리 보호)
    if (!conn.closed && sock.writableLength < 64 * 1024) sock.write(frame);
  };
  conn.ping = () => { if (!conn.alive) return conn.close(); conn.alive = false; try { sock.write(ctrl(9)); } catch (e) { conn.close(); } };
  conn.close = () => {
    if (conn.closed) return;
    conn.closed = true;
    try { sock.destroy(); } catch (e) { /* 무시 */ }
    if (conn.onClose) conn.onClose();
  };
  sock.on('data', (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    if (buf.length > 4 * maxMsg) return conn.close();
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1], op = b0 & 15;
      let len = b1 & 127, off = 2;
      if (!(b1 & 128)) return conn.close();           // 브라우저는 늘 가려서 보내요
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; } else if (len === 127) return conn.close();
      if (len > maxMsg) return conn.close();
      if (buf.length < off + 4 + len) return;
      const mask = buf.subarray(off, off + 4);
      const data = Buffer.from(buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(off + 4 + len);
      if (!(b0 & 128)) return conn.close();           // 조각 메시지는 안 써요
      conn.alive = true;
      const now = Date.now();
      if (now - winAt > 1000) { winAt = now; count = 0; }
      if (++count > maxRate) return conn.close();
      if (op === 1) { if (conn.onText) conn.onText(data.toString('utf8')); }
      else if (op === 8) { try { sock.write(ctrl(8)); } catch (e) { /* 무시 */ } return conn.close(); }
      else if (op === 9) sock.write(ctrl(10, data.subarray(0, 125)));
    }
  });
  sock.on('close', () => conn.close());
  sock.on('error', () => conn.close());
  return conn;
}
