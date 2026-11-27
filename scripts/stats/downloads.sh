#!/usr/bin/env bash
# Print the download and update counters (#124) as tables.
#
#   ASTRAL_STATS_TOKEN=<token> scripts/stats/downloads.sh [--from YYYY-MM-DD] [--to YYYY-MM-DD]
#
# The token is the Worker's STATS_TOKEN secret. It is read from the
# environment only and never printed. ASTRAL_STATS_URL overrides the endpoint.
set -euo pipefail

# Either download host reaches the same Worker; the primary one is the default (#154).
URL="${ASTRAL_STATS_URL:-https://downloads.astrallab.dev/astral-releases/_stats}"
case "$URL" in
  https://*|http://127.0.0.1|http://127.0.0.1:*|http://127.0.0.1/*) ;;
  *) echo "ASTRAL_STATS_URL must start with https:// (or http://127.0.0.1)" >&2; exit 2 ;;
esac
: "${ASTRAL_STATS_TOKEN:?set ASTRAL_STATS_TOKEN (the STATS_TOKEN Worker secret)}"

query=()
while [ $# -gt 0 ]; do
  case "$1" in
    --from) query+=("from=${2:?--from needs a date}"); shift 2 ;;
    --to)   query+=("to=${2:?--to needs a date}"); shift 2 ;;
    *) echo "usage: downloads.sh [--from YYYY-MM-DD] [--to YYYY-MM-DD]" >&2; exit 2 ;;
  esac
done
if [ ${#query[@]} -gt 0 ]; then
  qs=$(IFS='&'; echo "${query[*]}")
  URL="${URL}?${qs}"
fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT

# The header goes through a config on stdin so the token never shows in `ps`.
status=$(printf 'header = "Authorization: Bearer %s"\n' "$ASTRAL_STATS_TOKEN" \
  | curl -sS -K - -o "$body" -w '%{http_code}' "$URL")
if [ "$status" != "200" ]; then
  echo "stats request failed: HTTP $status" >&2
  exit 1
fi

table() { # title, then jq filter producing TSV rows
  echo
  echo "== $1 =="
  jq -r "$2" "$body" | column -t -s $'\t'
}

jq -r '"range: \(.from // "start") .. \(.to // "today")"' "$body"
table "by platform and kind" '(["PLATFORM","KIND","HITS"] | @tsv), (.by_platform[] | [.platform,.kind,.hits] | @tsv)'
table "by version and kind"  '(["VERSION","KIND","HITS"] | @tsv), (.by_version[] | [.version,.kind,.hits] | @tsv)'
table "by day and kind"      '(["DAY","KIND","HITS"] | @tsv), (.by_day[] | [.day,.kind,.hits] | @tsv)'
