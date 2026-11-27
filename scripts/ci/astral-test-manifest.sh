#!/usr/bin/env bash
# Build and check what the release publishes for astral-test, from the
# archives package-astral-test.sh made. No network, no credentials: the
# release workflow runs this, then uploads the directory it fills.
#
# Usage:
#   scripts/ci/astral-test-manifest.sh <version vX.Y.Z> <dist dir> <publish dir>
#
# <dist dir> holds the archives and their .sha256 files (any depth). macOS
# (arm64, x64) and Linux x64 are required. Windows x64 is optional until
# Windows is verified (#34): when its archive is absent, `windows_x64` is left
# out of the manifest and a warning is printed; when present it is checked
# like the others.
# <publish dir> is filled with exactly what goes to R2:
#
#   <version>/astral-test-<version>-<triple>.{tar.gz,zip}   immutable
#   <version>/SHA256SUMS
#   <version>/latest.json                                   this release's manifest
#   latest/astral-test-<triple>.{tar.gz,zip}                stable names, same bytes
#   latest/SHA256SUMS                                       for the stable names
#   latest.json                                             the manifest readers poll
#
# Manifest format (schema 1; documented in RELEASE.md, "astral-test en R2"):
#
#   {
#     "schema": 1,
#     "name": "astral-test",
#     "version": "v0.2.0",
#     "date": "2026-11-09T12:00:00Z",
#     "base_url": "https://downloads.astrallab.dev/astral-test/v0.2.0",
#     "latest_url": "https://downloads.astrallab.dev/astral-test/latest",
#     "checksums": "SHA256SUMS",
#     "assets": {
#       "macos_arm":   { "target": "aarch64-apple-darwin",     "file": "astral-test-v0.2.0-aarch64-apple-darwin.tar.gz",
#                        "latest": "astral-test-aarch64-apple-darwin.tar.gz", "sha256": "<hex>", "size": 1234 },
#       "macos_intel": { "target": "x86_64-apple-darwin", … },
#       "linux_x64":   { "target": "x86_64-unknown-linux-gnu", … },
#       "windows_x64": { "target": "x86_64-pc-windows-msvc", "file": "….zip", … }   (optional)
#     }
#   }
#
# A download URL is `${base_url}/${assets[k].file}` (this version, forever) or
# `${latest_url}/${assets[k].latest}` (whatever is newest). `file` and
# `latest` are bare filenames.
set -euo pipefail

if [[ $# -ne 3 ]]; then
  echo "usage: $0 <version> <dist dir> <publish dir>" >&2
  exit 2
fi
VERSION="$1"
DIST="$2"
PUB="$3"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=release-host.sh
source "${here}/release-host.sh"
HOST="$RELEASE_HOST"

if [[ ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
  echo "::error::'${VERSION}' is not a release version (vMAJOR.MINOR.PATCH[-pre])." >&2
  exit 2
fi

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}
size_of() { wc -c <"$1" | tr -d ' '; }

rm -rf "$PUB"
mkdir -p "$PUB/$VERSION" "$PUB/latest"
: >"$PUB/$VERSION/SHA256SUMS"
: >"$PUB/latest/SHA256SUMS"
echo '{}' >"$PUB/assets.json"

# key  target  archive extension  required|optional
while read -r key triple ext need; do
  file="astral-test-${VERSION}-${triple}.${ext}"
  latest="astral-test-${triple}.${ext}"
  src="$(find "$DIST" -type f -name "$file" | head -1)"
  if [[ -z "$src" ]]; then
    if [[ "$need" == optional ]]; then
      echo "::warning::$file is missing from $DIST: publishing without $key (the build-astral-test leg for $triple failed or was skipped)."
      continue
    fi
    echo "::error::$file is missing from $DIST: the build-astral-test leg for $triple did not produce it." >&2
    exit 1
  fi
  sum_file="$(find "$DIST" -type f -name "$file.sha256" | head -1)"
  sum="$(sha256_of "$src")"
  if [[ -z "$sum_file" ]]; then
    echo "::error::$file.sha256 is missing from $DIST." >&2
    exit 1
  fi
  # The checksum the build leg computed must match the bytes that arrived
  # here: upload-artifact/download-artifact are a hop, and so is this job.
  claimed="$(cut -d' ' -f1 <"$sum_file" | tr -d '\r')"
  if [[ "$claimed" != "$sum" ]]; then
    echo "::error::$file: sha256 $sum here, $claimed on the build runner." >&2
    exit 1
  fi
  cp "$src" "$PUB/$VERSION/$file"
  cp "$src" "$PUB/latest/$latest"
  printf '%s  %s\n' "$sum" "$file" >>"$PUB/$VERSION/SHA256SUMS"
  printf '%s  %s\n' "$sum" "$latest" >>"$PUB/latest/SHA256SUMS"
  jq --arg k "$key" --arg target "$triple" --arg file "$file" --arg latest "$latest" \
     --arg sha "$sum" --argjson size "$(size_of "$src")" \
     '.[$k] = { target: $target, file: $file, latest: $latest, sha256: $sha, size: $size }' \
     "$PUB/assets.json" >"$PUB/assets.next.json"
  mv "$PUB/assets.next.json" "$PUB/assets.json"
done <<'EOF'
macos_arm aarch64-apple-darwin tar.gz required
macos_intel x86_64-apple-darwin tar.gz required
linux_x64 x86_64-unknown-linux-gnu tar.gz required
windows_x64 x86_64-pc-windows-msvc zip optional
EOF

jq -n -a \
  --arg version "$VERSION" \
  --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --arg host "$HOST" \
  --slurpfile assets "$PUB/assets.json" \
  '{
     schema: 1,
     name: "astral-test",
     version: $version,
     date: $date,
     base_url: "\($host)/astral-test/\($version)",
     latest_url: "\($host)/astral-test/latest",
     checksums: "SHA256SUMS",
     assets: $assets[0]
   }' >"$PUB/latest.json"
rm -f "$PUB/assets.json"
cp "$PUB/latest.json" "$PUB/$VERSION/latest.json"

# The judge is not the writer (same rule as the desktop manifest): python
# reads the file jq wrote and re-checks it against the files beside it.
python3 -I - "$PUB" <<'PY'
import hashlib, json, os, sys

pub = sys.argv[1]
doc = json.load(open(os.path.join(pub, "latest.json"), encoding="utf-8"))
problems = []
version = doc.get("version", "")
if doc.get("schema") != 1:
    problems.append(f"schema is {doc.get('schema')!r}, expected 1")
if doc.get("name") != "astral-test":
    problems.append(f"name is {doc.get('name')!r}")
for key in ("base_url", "latest_url"):
    if not str(doc.get(key, "")).startswith("https://"):
        problems.append(f"{key} is not an https URL: {doc.get(key)!r}")
if not str(doc.get("base_url", "")).endswith("/astral-test/" + version):
    problems.append("base_url does not end in /astral-test/<version>")
REQUIRED = {
    "macos_arm": "aarch64-apple-darwin",
    "macos_intel": "x86_64-apple-darwin",
    "linux_x64": "x86_64-unknown-linux-gnu",
}
OPTIONAL = {"windows_x64": "x86_64-pc-windows-msvc"}
ALL = {**REQUIRED, **OPTIONAL}
assets = doc.get("assets") or {}
if not set(REQUIRED) <= set(assets) or not set(assets) <= set(ALL):
    problems.append(f"assets are {sorted(assets)}: required {sorted(REQUIRED)}, optional {sorted(OPTIONAL)}")
sums = {}
for line in open(os.path.join(pub, version, "SHA256SUMS"), encoding="utf-8"):
    h, name = line.rstrip("\n").split("  ", 1)
    sums[name] = h
for key, target in ALL.items():
    if key not in assets:
        continue
    a = assets[key]
    if a.get("target") != target:
        problems.append(f"{key}: target {a.get('target')!r}, expected {target}")
    for field in ("file", "latest"):
        v = a.get(field)
        if not isinstance(v, str) or not v or "/" in v:
            problems.append(f"{key}: {field} is not a bare filename: {v!r}")
    f = a.get("file") or ""
    path = os.path.join(pub, version, f)
    if not os.path.isfile(path):
        problems.append(f"{key}: {f} is not in {version}/")
        continue
    digest = hashlib.sha256(open(path, "rb").read()).hexdigest()
    if digest != a.get("sha256") or sums.get(f) != digest:
        problems.append(f"{key}: sha256 of {f} does not match the manifest and SHA256SUMS")
    if os.path.getsize(path) != a.get("size"):
        problems.append(f"{key}: size of {f} does not match the manifest")
    latest_path = os.path.join(pub, "latest", a.get("latest") or "")
    if not os.path.isfile(latest_path) or hashlib.sha256(open(latest_path, "rb").read()).hexdigest() != digest:
        problems.append(f"{key}: latest/{a.get('latest')} is not the same bytes as {f}")
if problems:
    for p in problems:
        print(f"::error::astral-test manifest: {p}")
    sys.exit(1)
print("astral-test manifest OK:")
print(json.dumps(doc, indent=2))
PY

echo "=== publish tree ==="
find "$PUB" -type f | sort
