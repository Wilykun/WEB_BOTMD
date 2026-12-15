#!/usr/bin/env bash
# start-opentunnel.sh — rute OpenTunnel `botmd` -> 127.0.0.1:3003.
#
# Tunnel yang sama dipakai readsw/sessionbot (identitas di
# ~/.local/share/opentunnel + config ~/.config/opentunnel/default.toml).
# Script ini HANYA memastikan rute botmd ada; tidak me-restart tunnel
# bersama dan tidak menyentuh rute lain. Tanpa domain — URL publiknya
# https://botmd.<tunnel-id>.opentunnel.xyz (tersimpan di opentunnel-url.txt).
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
LOG="$DIR/opentunnel.log"
URL_FILE="$DIR/opentunnel-url.txt"
ROUTE_NAME="botmd"
TARGET="127.0.0.1:3003"

log() { echo "[$(date '+%F %T %Z')] $*" | tee -a "$LOG"; }

OT=""
for c in "$HOME/.local/bin/opentunnel" /usr/local/bin/opentunnel "$(command -v opentunnel 2>/dev/null || true)"; do
  [[ -n "$c" && -x "$c" ]] && { OT="$c"; break; }
done
[[ -z "$OT" ]] && { log "GAGAL: CLI opentunnel tidak ditemukan."; exit 1; }

CA_ARGS=()
CA_CERT="${SSL_CERT_FILE:-/run/hatch/egress-tls/ca-bundle.pem}"
[[ -f "$CA_CERT" ]] && CA_ARGS=(--ca-cert "$CA_CERT")

if ! "$OT" "${CA_ARGS[@]}" status 2>/dev/null | grep -q "connected"; then
  log "OpenTunnel belum connected, menjalankan opentunnel up..."
  "$OT" "${CA_ARGS[@]}" up >>"$LOG" 2>&1 || { log "GAGAL: opentunnel up."; exit 1; }
fi

if "$OT" "${CA_ARGS[@]}" route list 2>/dev/null | grep -q "^${ROUTE_NAME}\."; then
  log "Rute ${ROUTE_NAME} sudah ada."
else
  log "Menambah rute ${ROUTE_NAME} -> ${TARGET}..."
  "$OT" "${CA_ARGS[@]}" route add --name "$ROUTE_NAME" "$TARGET" >>"$LOG" 2>&1 \
    || { log "GAGAL: route add botmd."; exit 1; }
fi

TUNNEL_HOST="$("$OT" "${CA_ARGS[@]}" status 2>/dev/null | grep -m1 'Hostname:' | awk '{print $2}')"
if [[ -n "$TUNNEL_HOST" ]]; then
  URL="https://${ROUTE_NAME}.${TUNNEL_HOST}"
  echo "$URL" > "$URL_FILE"
  log "URL publik Bot MD: $URL"
else
  log "PERINGATAN: hostname tunnel tidak terbaca."
  exit 1
fi
