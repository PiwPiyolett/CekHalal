#!/bin/zsh
# Klik dua kali untuk mencoba LPH YHTB dengan AI SIMULASI (tanpa kunci Qwen).
# Data simulasi disimpan terpisah di app/data-simulasi, tidak mencampuri data asli.
cd "$(dirname "$0")/app" || exit 1
[[ -d node_modules ]] || npm install
PORT=4010 node test/simulasi-ai.js & SIM=$!
trap "kill $SIM 2>/dev/null" EXIT
( sleep 2; open "http://127.0.0.1:3030" ) &
DATA_DIR=data-simulasi QWEN_BASE_URL=http://127.0.0.1:4010/v1 QWEN_MODEL=simulasi PORT=3030 node server.js
