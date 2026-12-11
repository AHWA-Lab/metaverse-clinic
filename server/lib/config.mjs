// 설정: 기본값 ← config.json(있으면) ← 환경변수 순서로 덮어써요.
// 전용 서버로 옮길 때는 코드는 그대로 두고 config.json 이나 환경변수만 바꿔요.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULTS = {
  root: path.resolve(HERE, '..', '..'), // app/ · server/ · preview/kit 가 있는 폴더
  host: '0.0.0.0',
  port: 8080,
  maxPlayers: 60,
  tickMs: 100,          // 모아서 보내는 간격
  maxMsg: 512,          // 한 메시지 최대 바이트
  maxRate: 20,          // 1초에 받을 최대 메시지 수
  pingMs: 30000,        // 살아 있는지 보는 간격
  allowAnyOrigin: false,// 등록 안 된 주소의 페이지에서도 붙게 할지 (시험용)
  guestName: '손님',     // 일반 손님 이름 (번호 없이)
  // 함께 들어오는 사이트. secret 을 넣으면 그 사이트는 서명 토큰으로만 이름을 받아요(넣는 걸 권해요).
  // secret 은 레포에 두지 말고 config.json 에만 적어요.
  sites: [
    { id: 'ajad', back: 'AJ', origins: ['https://ajad.co.kr', 'https://www.ajad.co.kr'], secret: '' },
    { id: 'kmca', back: 'KMCA', origins: ['https://kmca.io', 'https://www.kmca.io'], secret: '' },
  ],
  watch: false,         // 파일 바뀌면 다시 읽기 (개발용)
};
const ENV = {
  MC_ROOT: ['root', String], HOST: ['host', String], PORT: ['port', Number], MAX_PLAYERS: ['maxPlayers', Number],
  TICK_MS: ['tickMs', Number], ALLOW_ANY_ORIGIN: ['allowAnyOrigin', (v) => v === '1' || v === 'true'],
  MC_WATCH: ['watch', (v) => v === '1' || v === 'true'],
};

export function loadConfig(env = process.env) {
  const cfg = { ...DEFAULTS };
  const file = env.MC_CONFIG || path.join(HERE, '..', 'config.json');
  try { Object.assign(cfg, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (e) { /* 없으면 기본값 */ }
  for (const [k, [name, conv]] of Object.entries(ENV)) if (env[k] !== undefined && env[k] !== '') cfg[name] = conv(env[k]);
  cfg.root = path.resolve(cfg.root);
  return cfg;
}
