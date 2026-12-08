#!/bin/sh
# 로빈 앱스토어에 올릴 묶음을 dist-robin/ 과 metaclinic.zip 으로 만들어요.
# - 로빈 꾸밈 파일 주소: /kit/1/ → /uapps/kit/1/
# - 로빈 검사 규칙(W_HANUISA)에 따라 로빈판에서만 「한의사」 → 「면허 인증 회원」 (미리보기 · 서버판은 그대로)
set -e
cd "$(dirname "$0")/.."
sh tools/check.sh
B=dist-robin
rm -rf "$B" metaclinic.zip
mkdir "$B"
cp app/index.html app/app.js app/app.css app/icon.png robin/robin-app.json robin/LICENSES.md "$B/"
sed -i '' 's#"/kit/1/#"/uapps/kit/1/#g' "$B/index.html"
sed -i '' 's/한의사/면허 인증 회원/g' "$B/app.js" "$B/index.html"
python3 - "$B/app.js" robin/replace.tsv <<'PY'
import sys
js, tsv = sys.argv[1], sys.argv[2]
s = open(js, encoding='utf-8').read()
for line in open(tsv, encoding='utf-8'):
    line = line.rstrip('\n')
    if not line or line.startswith('#'):
        continue
    a, b = line.split('\t')
    if a not in s:
        sys.exit('robin/replace.tsv: 못 찾음 ' + a)
    s = s.replace(a, b)
open(js, 'w', encoding='utf-8').write(s)
PY
( cd "$B" && zip -q -r ../metaclinic.zip . )
echo "OK: $B/ · metaclinic.zip ($(wc -c < metaclinic.zip | tr -d ' ') 바이트)"
