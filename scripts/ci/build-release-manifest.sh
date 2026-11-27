#!/usr/bin/env bash
# Build latest.json, the release manifest.
#
#   RELEASE_NOTES_RAW=<commit message> \
#   build-release-manifest.sh <version> <notes.md> <platforms.json> <out latest.json>
#
# Shared by release.yml (job `upload`) and the `release-dry-run` job in ci.yml.
# Judged afterwards by scripts/ci/validate-release-manifest.py.
#
# Built with jq, not with a heredoc. A heredoc concatenates strings into
# something that only looks like JSON: the v0.1.3 manifest was written that way
# and a multi-line commit message made the published file unparseable for every
# client. Every value goes in through --arg/--rawfile, so jq is the one deciding
# how it is escaped.
#
# ONE manifest, TWO consumers. The download page reads `version`, `date`,
# `notes`, `base_url` and `assets`; the Tauri updater reads `version`,
# `pub_date`, `notes` and `platforms`. Neither parser is strict about the
# other's keys (`tauri-plugin-updater`'s `InnerRemoteRelease` is not
# `deny_unknown_fields`, and `release-manifest.ts` copies only the fields it
# names), so one document serves both and cannot describe two different
# releases. `.github/release-manifest.example.json` is the shape this produces,
# and it is parsed by both readers in CI tests.
#
# `pub_date` duplicates `date` because the two readers disagree about the key
# name and only one of them is ours to change. The updater rejects the whole
# document if `pub_date` is not RFC 3339, which is why it is `date -u` output.
#
# `notes` is this version's CHANGELOG.md section (extracted and validated by
# `cargo xtask release-notes` in the preflight job): Markdown, several lines,
# written for users. Only when the CHANGELOG has no section for this version
# does it fall back to the subject line of the release commit. jq slices by
# codepoint, so a long subject cannot be cut through a multi-byte character.
#
# -a keeps the output pure ASCII: the em dashes and emoji this project writes
# in prose become \uXXXX escapes. Same string once parsed, and it survives any
# hop that is unsure about the encoding.
#
# Every `platforms.*.url` carries `?src=update`. The Tauri updater verifies the
# signature over the downloaded bytes, so a query string is safe, and the
# downloads Worker (infra/downloads-counter, #124) uses it to tell an in-app
# update from a download on the website (`?src=web`). Same file, same object.
# The `assets` file names stay bare: the download page appends its own `?src=web`.
#
# RELEASE_NOTES_RAW is read from the environment, never interpolated into a
# `run:` body: a commit message placed there would be shell source.
set -euo pipefail

VERSION="${1:?usage: build-release-manifest.sh <version> <notes.md> <platforms.json> <out>}"
NOTES="${2:?notes file}"
PLATFORMS="${3:?platforms file}"
OUT="${4:?output file}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=release-host.sh
source "${here}/release-host.sh"
RELEASE_NOTES_RAW="${RELEASE_NOTES_RAW:-$VERSION}"

jq -n -a \
  --arg version "$VERSION" \
  --arg release_host "$RELEASE_HOST" \
  --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg notes_raw "$RELEASE_NOTES_RAW" \
  --rawfile changelog_notes "$NOTES" \
  --slurpfile platforms "$PLATFORMS" \
  '(($notes_raw | split("\n") | (.[0] // "") | sub("\r$"; "")
                | .[0:160] | sub("^\\s+"; "") | sub("\\s+$"; ""))) as $subject
   | ($changelog_notes | gsub("\r"; "") | sub("^\\s+"; "") | sub("\\s+$"; "")) as $section
   | {
       version: $version,
       date: $date,
       pub_date: $date,
       notes: (if $section != "" then $section
               elif $subject == "" then $version
               else $subject end),
       base_url: "\($release_host)/astral-releases/\($version)",
       assets: {
         macos_arm: "Astral_\($version)_aarch64.dmg",
         macos_intel: "Astral_\($version)_x86_64.dmg",
         windows: "Astral_\($version)_windows.msi",
         linux_appimage: "Astral_\($version)_linux.AppImage",
         linux_deb: "Astral_\($version)_linux.deb"
       },
       platforms: ($platforms[0]
                   | map_values(.url |= (if contains("?") then . else . + "?src=update" end)))
     }' > "$OUT"

echo "=== latest.json as written ==="
cat "$OUT"
