#!/usr/bin/env bash
# Start web panel Bot MD di 127.0.0.1:3003 (proses latar, log web/server.log).
# Kalau data/store.json belum ada, set BOTMD_ADMIN_PASSWORD dulu di
# environment saat start pertama — password hanya disimpan sebagai hash.
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-3003}"
if curl -fsS -m 3 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
  echo "Web Bot MD sudah jalan di 127.0.0.1:${PORT}"
  exit 0
fi
cd "$DIR"
PORT="$PORT" HOST=127.0.0.1 setsid nohup node server.js >> "$DIR/server.log" 2>&1 < /dev/null &
echo "Web Bot MD start (pid $!) di 127.0.0.1:${PORT}, log: $DIR/server.log"
for _ in $(seq 1 20); do
  curl -fsS -m 2 "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1 && { echo "Sehat: /api/health OK"; exit 0; }
  sleep 0.5
done
echo "PERINGATAN: belum merespons, cek $DIR/server.log" >&2
exit 1
