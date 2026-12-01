#!/bin/sh
# 규칙 검사 → main 푸시 → 미리보기 묶음을 gh-pages 브랜치로 올려요.
# 미리보기: https://ahwa-lab.github.io/metaverse-clinic/
set -e
cd "$(dirname "$0")/.."
sh tools/check.sh
git push -q origin main
W=$(mktemp -d)
cp app/* "$W/"
cp -r preview/kit "$W/kit"
# 로빈에서는 /kit/1/ (사이트 맨 위), 미리보기에서는 레포 아래 kit/1/ 을 써요
sed -i '' 's#"/kit/1/#"kit/1/#g' "$W/index.html"
touch "$W/.nojekyll"
REV=$(git rev-parse --short HEAD)
( cd "$W" && git init -q -b gh-pages && git add -A && git commit -q -m "미리보기 $REV" && \
  git push -q -f "$(cd - >/dev/null && git remote get-url origin)" gh-pages )
rm -rf "$W"
echo "OK: 미리보기 올림 ($REV) → https://ahwa-lab.github.io/metaverse-clinic/"
