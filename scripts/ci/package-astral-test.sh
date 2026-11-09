#!/usr/bin/env bash
# Package a release build of astral-test for one target, as the release
# workflow publishes it (see RELEASE.md, "astral-test en R2").
#
# Usage:
#   scripts/ci/package-astral-test.sh <version vX.Y.Z> <rust target triple> <out dir>
#
# Reads target/<triple>/release/astral-test[.exe] and writes to <out dir>:
#   astral-test-<version>-<triple>.tar.gz   (macOS, Linux)
#   astral-test-<version>-<triple>.zip      (Windows)
#   <archive>.sha256                        "<hex>  <archive>", sha256sum format
#
# The binary sits at the root of the archive, so a CI job can do
#   curl -sSfL <url> | tar xz && ./astral-test --version
set -euo pipefail

if [[ $# -ne 3 ]]; then
  echo "usage: $0 <version> <target triple> <out dir>" >&2
  exit 2
fi
VERSION="$1"
TRIPLE="$2"
OUT="$3"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

if [[ ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]]; then
  echo "::error::'${VERSION}' is not a release version (vMAJOR.MINOR.PATCH[-pre])." >&2
  exit 2
fi

EXE=""
case "$TRIPLE" in *windows*) EXE=".exe" ;; esac
BIN="$ROOT/target/$TRIPLE/release/astral-test$EXE"
if [[ ! -f "$BIN" ]]; then
  echo "::error::$BIN does not exist; build it with: cargo build --release -p astral-test --target $TRIPLE" >&2
  exit 1
fi

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp "$BIN" "$STAGE/astral-test$EXE"
chmod 0755 "$STAGE/astral-test$EXE"

NAME="astral-test-${VERSION}-${TRIPLE}"
if [[ -n "$EXE" ]]; then
  ARCHIVE="$NAME.zip"
  rm -f "$OUT/$ARCHIVE"
  if command -v 7z >/dev/null 2>&1; then
    (cd "$STAGE" && 7z a -tzip -bd "$OUT/$ARCHIVE" "astral-test$EXE" >/dev/null)
  else
    (cd "$STAGE" && zip -q "$OUT/$ARCHIVE" "astral-test$EXE")
  fi
else
  ARCHIVE="$NAME.tar.gz"
  (cd "$STAGE" && tar -czf "$OUT/$ARCHIVE" "astral-test")
fi

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$OUT" && sha256sum "$ARCHIVE" >"$ARCHIVE.sha256")
else
  (cd "$OUT" && shasum -a 256 "$ARCHIVE" >"$ARCHIVE.sha256")
fi
# sha256sum on Windows (Git Bash) may write "*name" for binary mode; normalise
# to the two-space text form every reader accepts.
sed -i.bak 's/ \*/  /' "$OUT/$ARCHIVE.sha256" && rm -f "$OUT/$ARCHIVE.sha256.bak"

echo "packaged: $OUT/$ARCHIVE"
cat "$OUT/$ARCHIVE.sha256"
