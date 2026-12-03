#!/bin/sh
# 서버판 묶음을 올려요. 같은 스크립트로 휘미니(로컬)와 전용 서버(ssh) 둘 다 돼요.
#   sh deploy/deploy.sh                       → ~/srv/metaverse-clinic (이 맥)
#   sh deploy/deploy.sh user@host:/srv/mc     → 다른 서버 (rsync + ssh)
# 묶음: app/ · server/ · preview/kit/ · deploy/ (config.json 은 대상에 있으면 그대로 둬요)
set -e
cd "$(dirname "$0")/.."
sh tools/check.sh >/dev/null
TARGET=${1:-$HOME/srv/metaverse-clinic}
case "$TARGET" in
  *:*) HOST=${TARGET%%:*}; DIR=${TARGET#*:}; ssh "$HOST" "mkdir -p '$DIR'" ;;
  *) mkdir -p "$TARGET" ;;
esac
rsync -a --delete --exclude config.json --exclude '*.log' app server deploy "$TARGET/"
rsync -a --delete preview/kit "$TARGET/preview/"
git rev-parse --short HEAD > /tmp/mc-rev 2>/dev/null && rsync -a /tmp/mc-rev "$TARGET/REVISION" && rm -f /tmp/mc-rev
echo "OK: $TARGET 에 올림 ($(git rev-parse --short HEAD 2>/dev/null))"
echo "    다시 켜기: macOS → sh deploy/macos/service.sh restart / Linux → sudo systemctl restart metaverse-clinic"
