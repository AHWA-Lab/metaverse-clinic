#!/bin/sh
# 맥 미니 서버판: 같은 주소로 들어온 사람끼리 한 공간에서 만나요.
# PORT=8080 MAX_PLAYERS=60 sh tools/serve.sh
cd "$(dirname "$0")/.." && exec node server/server.mjs
