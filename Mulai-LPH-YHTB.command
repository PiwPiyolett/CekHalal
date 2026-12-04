#!/bin/zsh
# Klik dua kali untuk menjalankan LPH YHTB di Mac ini.
cd "$(dirname "$0")/app" || exit 1
[[ -d node_modules ]] || npm install
[[ -f .env ]] || { cp .env.example .env; echo "Berkas app/.env dibuat. Isi DASHSCOPE_API_KEY (atau pengaturan Ollama), lalu jalankan lagi."; }
( sleep 2; open "http://127.0.0.1:${PORT:-3000}" ) &
npm start
