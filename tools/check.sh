#!/bin/sh
# 로빈 앱스토어 규칙 검사: app/ 의 세 파일만 봐요. 문제가 있으면 줄을 보여 주고 1로 끝나요.
cd "$(dirname "$0")/../app" || exit 1
fail=0
hit() { echo "NG: $1"; fail=1; }

[ -f index.html ] && [ -f app.js ] && [ -f app.css ] || hit "index.html · app.js · app.css 세 파일이 있어야 해요"

# 금지 함수 · 낱말
for w in 'eval(' 'new Function' 'document.write' 'innerHTML' 'alert(' 'confirm(' 'prompt(' 'localStorage' 'window.open' \
         'fetch(' 'XMLHttpRequest' 'WebSocket' '<form' 'type="password"' '로그인' '비밀번호' '보안코드' '인증번호' 'OTP'; do
  if grep -n -F -- "$w" index.html app.js app.css >/dev/null 2>&1; then
    hit "금지 표현 '$w'"; grep -n -F -- "$w" index.html app.js app.css
  fi
done

# 인라인 스크립트 · 인라인 이벤트
grep -n -E '<script>|<script [^>]*>[^<]+</script>' index.html && hit "index.html 안에 스크립트 코드가 있어요"
grep -n -E ' on[a-z]+="' index.html && hit "인라인 이벤트(onclick 등)가 있어요"

# 바깥 주소
grep -n -E 'https?://' index.html app.js app.css && hit "바깥 주소가 있어요"

# 로빈 꾸밈 파일 순서
grep -q '<link rel="stylesheet" href="/kit/1/robin-sandbox.css">' index.html || hit "robin-sandbox.css 를 불러야 해요"
k=$(grep -n 'src="/kit/1/robin-sandbox.js"' index.html | cut -d: -f1)
a=$(grep -n 'src="app.js"' index.html | cut -d: -f1)
[ -n "$k" ] && [ -n "$a" ] && [ "$k" -lt "$a" ] || hit "robin-sandbox.js 를 app.js 보다 먼저 불러야 해요"

# 단추 type
grep -n '<button' index.html | grep -v 'type="button"' && hit "button 에 type=\"button\" 이 없어요"

# CSS 에 색을 직접 적지 않기
grep -n -E '#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(' app.css && hit "app.css 에 색을 직접 적었어요"

# 화면 글: 느낌표 · 줄표
grep -n -E '—' index.html app.js app.css && hit "줄표(—)가 있어요"
grep -n -E "(textContent|'|\")[^'\"]*[가-힣][^'\"]*!" index.html app.js | grep -v '!==' | grep -v '!=' && hit "화면 글에 느낌표가 있어요"

[ $fail -eq 0 ] && echo "OK: 로빈 규칙 검사 통과"
exit $fail
