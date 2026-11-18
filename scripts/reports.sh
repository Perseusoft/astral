#!/usr/bin/env bash
# Read error reports (#94) from the gateway's operator endpoint.
#
#   scripts/reports.sh list [--since YYYY-MM-DD] [--kind KIND] [--limit N]
#   scripts/reports.sh show <id>
#
# Environment:
#   GATEWAY_REPORTS_ADMIN_TOKEN  the operator token (required; never printed)
#   GATEWAY_URL                  default https://astral-gateway.perseusoft.tech
set -euo pipefail

: "${GATEWAY_REPORTS_ADMIN_TOKEN:?set GATEWAY_REPORTS_ADMIN_TOKEN in the environment}"
base="${GATEWAY_URL:-https://astral-gateway.perseusoft.tech}"

# The bearer token only ever travels over https; plain http is allowed solely
# for a gateway on this machine.
proto=(--proto '=https' --tlsv1.2)
case "$base" in
  https://*) ;;
  http://localhost|http://localhost:*|http://localhost/*|http://127.0.0.1|http://127.0.0.1:*|http://127.0.0.1/*)
    proto=() ;;
  *) echo "refusing GATEWAY_URL=$base: use https (http only for localhost or 127.0.0.1)" >&2; exit 2 ;;
esac

fetch() {
  # The header goes through a here-doc config on stdin, so the token never
  # appears in the process list or in this script's output.
  curl -fsS "${proto[@]}" -K - "$1" <<CFG
header = "Authorization: Bearer ${GATEWAY_REPORTS_ADMIN_TOKEN}"
CFG
}

pretty() { if command -v jq >/dev/null 2>&1; then jq .; else cat; fi; }

cmd="${1:-}"
[ $# -gt 0 ] && shift
case "$cmd" in
  list)
    q=""
    while [ $# -gt 0 ]; do
      case "$1" in
        --since) q="${q}&since=$2"; shift 2 ;;
        --kind)  q="${q}&kind=$2";  shift 2 ;;
        --limit) q="${q}&limit=$2"; shift 2 ;;
        *) echo "unknown option: $1" >&2; exit 2 ;;
      esac
    done
    fetch "${base}/v1/reports?${q#&}" | pretty ;;
  show)
    [ $# -eq 1 ] || { echo "usage: reports.sh show <id>" >&2; exit 2; }
    [[ "$1" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] \
      || { echo "id must be a UUID" >&2; exit 2; }
    fetch "${base}/v1/reports/$1" | pretty ;;
  *)
    echo "usage: reports.sh list [--since D] [--kind K] [--limit N] | show <id>" >&2
    exit 2 ;;
esac
