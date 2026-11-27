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
# shellcheck source-path=SCRIPTDIR
source "${here}/release-host.sh"

# Redirects are followed (the owner may later turn the legacy host into a 302
# to the primary one), but only to https and at most three times. The
# protocol restriction is overridable only so the local test servers (plain
# http) can exercise the redirect path; the default is never weaker.
proto_redir="${CHECK_RELEASE_HOSTS_PROTO_REDIR:-=https}"

fail=0
versions=()
check() {
  local label="$1" host="$2" url final body version tmp
  url="${host}/astral-releases/latest.json"
  tmp="$(mktemp)"
  if ! final="$(curl -fsSL --proto-redir "$proto_redir" --max-redirs 3 --max-time 20 --retry 2 \
      -o "$tmp" -w '%{url_effective}' "$url")"; then
    rm -f "$tmp"
    echo "::error::${label} host ${host} does not serve /astral-releases/latest.json. See RELEASE.md, 'Download hosts'." >&2
    fail=1
    return
  fi
  body="$(cat "$tmp")"
  rm -f "$tmp"
  if ! version="$(printf '%s' "$body" | jq -er '.version')"; then
    echo "::error::${label} host ${host} answered, but the body is not a release manifest (no version)." >&2
    fail=1
    return
  fi
  version="${version#v}"
  if [[ "$final" != "$url" ]]; then
    echo "${label} host ${host}: latest.json v${version} (redirected to ${final})"
  else
    echo "${label} host ${host}: latest.json v${version}"
  fi
  versions+=("$version")
}

check primary "$RELEASE_HOST"
check legacy "$LEGACY_RELEASE_HOST"

# Both hosts must be the same bucket. Different versions mean the custom
# domain points at the wrong bucket, or one side serves a stale manifest.
if [[ "$fail" -eq 0 && "${versions[0]}" != "${versions[1]}" ]]; then
  echo "::error::The hosts disagree: primary ${RELEASE_HOST} reports v${versions[0]}, legacy ${LEGACY_RELEASE_HOST} reports v${versions[1]}. They must serve the same bucket; check the custom domains and any cached or stale manifest. See RELEASE.md, 'Download hosts'." >&2
  fail=1
fi
exit "$fail"
