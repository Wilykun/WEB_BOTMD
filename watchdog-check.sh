#!/usr/bin/env bash
# Cek + perbaiki web jadibot sekali jalan (dipakai cron watchdog 1 menit).
# Output: SEHAT / DIRESTART: <bagian> / MASIH-MATI: <bagian>
set -uo pipefail
export HOME="${HOME:-/home/hatch}"
BASE="$HOME/workspace/web-jadibot"
export PATH="$HOME/workspace/tools/node20/bin:$HOME/.local/bin:$PATH"

panel_ok() { curl -fsS -m 5 "http://127.0.0.1:3003/api/health" >/dev/null 2>&1; }
tunnel_ok() {
  local ca=() st rt
  [[ -f /run/hatch/egress-tls/ca-bundle.pem ]] && ca=(--ca-cert /run/hatch/egress-tls/ca-bundle.pem)
  st=$("$HOME/.local/bin/opentunnel" "${ca[@]}" status 2>/dev/null)
  rt=$("$HOME/.local/bin/opentunnel" "${ca[@]}" route list 2>/dev/null)
  [[ "$st" == *"connected"* && "$rt" == botmd.* ]]
}
loop_ok() { pgrep -f "watchdog-loop.sh" >/dev/null 2>&1; }

# Sinkron note dengan durasi web (realtime) + kuras antrean EXPIRED:
# hook 5 detik hanya mencatat kejadian expired ke antrean, cron ini yang
# mengeluarkannya sebagai baris "EXPIRED: <username>" untuk dilaporkan.
"$HOME/workspace/tools/node20/bin/node" "$BASE/sync-note.mjs" --drain-expired 2>/dev/null || true

actions=()
if ! loop_ok; then
  setsid nohup bash "$BASE/watchdog-loop.sh" >>"$BASE/watchdog.log" 2>&1 < /dev/null &
  actions+=("watchdog-1s")
fi
if ! panel_ok; then
  bash "$BASE/web/start.sh" >>"$BASE/watchdog.log" 2>&1 || true
  actions+=("panel")
fi
if ! tunnel_ok; then
  bash "$BASE/opentunnel/start-opentunnel.sh" >>"$BASE/watchdog.log" 2>&1 || true
  actions+=("tunnel")
fi

if [[ ${#actions[@]} -eq 0 ]]; then
  echo "SEHAT"
  exit 0
fi

for _ in $(seq 1 25); do
  panel_ok && tunnel_ok && break
  sleep 1
done

joined=$(IFS=,; echo "${actions[*]}")
if panel_ok && tunnel_ok; then
  echo "DIRESTART: $joined"
else
  echo "MASIH-MATI: $joined"
fi
