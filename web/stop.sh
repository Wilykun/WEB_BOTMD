#!/usr/bin/env bash
# Stop web panel Bot MD saja (port 3003) — tidak menyentuh readsw/sessionbot.
set -uo pipefail
PORT="${PORT:-3003}"
PIDS="$(ss -ltnp 2>/dev/null | grep "127.0.0.1:${PORT} " | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u)"
if [[ -z "$PIDS" ]]; then echo "Web Bot MD tidak jalan di port ${PORT}"; exit 0; fi
for pid in $PIDS; do kill "$pid" && echo "Stop pid $pid"; done
