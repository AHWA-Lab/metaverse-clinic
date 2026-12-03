#!/bin/sh
# macOS(휘미니) 상시 실행: launchd 사용자 에이전트. 로그인해 있으면 켜지고, 죽으면 다시 켜요.
#   sh deploy/macos/service.sh install|restart|stop|status|uninstall
# 이 파일이 있는 묶음 폴더(예: ~/srv/metaverse-clinic)에서 실행해요.
set -e
LABEL=io.ahwa.metaverse-clinic
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
NODE=$(command -v node)
LOG=$HOME/Library/Logs/metaverse-clinic.log
case "$1" in
  install)
    mkdir -p "$HOME/Library/LaunchAgents"
    cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$ROOT/server/server.mjs</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key><dict><key>PORT</key><string>${PORT:-8080}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ProcessType</key><string>Background</string>
  <key>LowPriorityIO</key><true/>
  <key>Nice</key><integer>5</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PL
    launchctl bootout gui/$(id -u)/$LABEL 2>/dev/null || true
    launchctl bootstrap gui/$(id -u) "$PLIST"
    echo "OK: 켜짐 (로그 $LOG)" ;;
  restart) launchctl kickstart -k gui/$(id -u)/$LABEL && echo "OK: 다시 켬" ;;
  stop) launchctl bootout gui/$(id -u)/$LABEL && echo "OK: 멈춤 (install 로 다시 켜요)" ;;
  status) launchctl print gui/$(id -u)/$LABEL 2>/dev/null | grep -E 'state|pid' | head -3; tail -3 "$LOG" 2>/dev/null ;;
  uninstall) launchctl bootout gui/$(id -u)/$LABEL 2>/dev/null || true; rm -f "$PLIST"; echo "OK: 지움" ;;
  *) echo "사용: $0 install|restart|stop|status|uninstall"; exit 1 ;;
esac
