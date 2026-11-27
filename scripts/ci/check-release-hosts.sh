#!/usr/bin/env bash
# Fails unless BOTH download hosts serve the release manifest (#154).
#
#   scripts/ci/check-release-hosts.sh
#
# - The primary host (RELEASE_HOST) is where this release's manifest and
#   installers are about to be published. If its custom domain is not set up on
#   the R2 bucket, a release would write URLs nobody can open: refuse early.
# - The legacy host (LEGACY_RELEASE_HOST) is the updater endpoint baked into
#   every app up to 0.2.11. If it stops answering, those apps never see an
#   update: refuse too, so the fallback is proven on every release.
#
# Reads the currently published astral-releases/latest.json from each host,
# which exists from the first release on. Read-only.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=release-host.sh
source "${here}/release-host.sh"

fail=0
check() {
  local label="$1" host="$2" body version
  if ! body="$(curl -fsS --max-time 20 --retry 2 "${host}/astral-releases/latest.json")"; then
    echo "::error::${label} host ${host} does not serve /astral-releases/latest.json. See RELEASE.md, 'Download hosts'." >&2
    fail=1
    return
  fi
  if ! version="$(printf '%s' "$body" | jq -er '.version')"; then
    echo "::error::${label} host ${host} answered, but the body is not a release manifest (no version)." >&2
    fail=1
    return
  fi
  echo "${label} host ${host}: latest.json v${version#v}"
}

check primary "$RELEASE_HOST"
check legacy "$LEGACY_RELEASE_HOST"
exit "$fail"
