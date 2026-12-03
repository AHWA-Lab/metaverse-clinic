#!/bin/sh
# 개발용으로 레포에서 바로 켜요 (파일 고치면 다시 읽어요). 상시 실행은 deploy/ 를 봐요.
cd "$(dirname "$0")/.." && MC_WATCH=1 exec node server/server.mjs
