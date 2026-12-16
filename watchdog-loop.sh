#!/usr/bin/env bash
# Watchdog realtime 1 detik web jadibot (perintah Wily 16 Des 2026).
# Cek panel + proses tunnel tiap 1 detik; yang mati langsung dinyalakan.
# Cooldown restart mencegah spam saat proses sedang start.
set -uo pipefail
export HOME="${HOME:-/home/hatch}"
BASE="$HOME/workspace/web-jadibot"
export PATH="$HOME/workspace/tools/node20/bin:$HOME/.local/bin:$PATH"
LOG="$BASE/watchdog.log"
exec 9>/tmp/web-jadibot-watchdog.lock
flock -n 9 || exit 0
last_panel=0
last_tunnel=0

log() { echo "[$(date '+%F %T %Z')] [watchdog-1s] $*" >> "$LOG"; }
log "watchdog 1 detik mulai (pid $$)"

while true; do
  now=$(date +%s)
  if ! curl -fsS -m 2 "http://127.0.0.1:3003/api/health" >/dev/null 2>&1; then
    if (( now - last_panel >= 10 )); then
      last_panel=$now
      log "panel mati, menjalankan ulang"
      bash "$BASE/web/start.sh" >> "$LOG" 2>&1 || true
    fi
  fi
  if ! pgrep -f "opentunnel --profile" >/dev/null 2>&1; then
    if (( now - last_tunnel >= 15 )); then
      last_tunnel=$now
      log "tunnel mati, menjalankan ulang"
      bash "$BASE/opentunnel/start-opentunnel.sh" >> "$LOG" 2>&1 || true
    fi
  fi
  sleep 1
done
