#!/usr/bin/env bash
# Cargo runner for macOS (see .cargo/config.toml): signs the desktop app's debug
# binary with a stable identity before running it, so the macOS keychain keeps the
# "Always Allow" given to it across rebuilds. An unsigned (ad hoc) build gets a new
# signature every time, and the keychain asks again on every launch.
#
# The identity comes from ASTRAL_DEV_SIGNING_IDENTITY (a name or a SHA-1 fingerprint),
# else the first "Apple Development" identity in the keychain. Without one, the binary
# runs as it is. Only the app binary (`astral-desktop`) is signed: tests, examples,
# astral-mcp, astrald and xtask run untouched.
#
# ASTRAL_RUN_SIGNED_ONLY=1 signs and exits without running (used to check the signing).
#
# The identifier is the installed app's (tech.perseusoft.astral). The keychain tells
# the two builds apart by their designated requirement (the certificate), not by the
# identifier, so the dev build and the release build keep separate approvals.
set -euo pipefail

binary="$1"
shift

if [[ "$(uname)" == "Darwin" && "$(basename "$binary")" == "astral-desktop" ]]; then
  identity="${ASTRAL_DEV_SIGNING_IDENTITY:-}"
  if [[ -z "$identity" ]]; then
    # By fingerprint: names with accents do not always survive the lookup.
    identity="$(security find-identity -v -p codesigning 2>/dev/null \
      | awk '/"Apple Development: / { print $2; exit }')"
  fi
  if [[ -n "$identity" ]]; then
    if ! codesign --force --sign "$identity" --identifier tech.perseusoft.astral \
      "$binary" 2>/dev/null; then
      echo "run-signed: could not sign with \"$identity\"; running unsigned" >&2
    fi
  fi
fi

if [[ "${ASTRAL_RUN_SIGNED_ONLY:-}" == "1" ]]; then
  exit 0
fi

exec "$binary" "$@"
