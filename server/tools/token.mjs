// 서명 토큰 만들기 (사이트 관리자 시험용 · 규격 예시)
//   node server/tools/token.mjs secret            → 새 비밀키 하나
//   node server/tools/token.mjs <사이트id> <비밀키> <이름> <doctor|student> [유효초=600]
import crypto from 'node:crypto';
import { signToken } from '../lib/identity.mjs';
const [a, secret, name, role, ttl] = process.argv.slice(2);
if (a === 'secret') console.log(crypto.randomBytes(32).toString('hex'));
else if (a && secret && name) console.log(signToken(secret, { s: a, n: name, r: role || 'doctor', exp: Math.floor(Date.now() / 1000) + (+ttl || 600) }));
else console.log('사용: node server/tools/token.mjs secret | <사이트id> <비밀키> <이름> <doctor|student> [유효초]');
