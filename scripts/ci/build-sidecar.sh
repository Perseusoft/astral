#!/usr/bin/env bash
# Build the astral-mcp sidecar and stage it where the Tauri bundler looks.
#
#   RUST_TARGET=<triple or empty> build-sidecar.sh
#
# Shared by release.yml (job `build`) and the `release-dry-run` job in ci.yml.
#
# Developer mode's stdio bridge (crates/astral-mcp) ships inside the installers
# as a Tauri `externalBin`, so `devmcp_status.bridgePath` and the one-click
# client setup can point MCP clients at an absolute path that exists:
# Astral.app/Contents/MacOS/astral-mcp, beside astral.exe, /usr/bin/astral-mcp in
# the .deb.
#
# The bundler looks for `binaries/astral-mcp-<target triple>[.exe]` and strips
# the triple when it copies it in. Built for exactly the triple the app is built
# for: the host's when the leg passes no --target.
#
# `externalBin` lives in tauri.sidecar.conf.json and is merged with `--config`
# at bundle time ONLY: in tauri.conf.json it would make every `cargo build` /
# `cargo test` of the desktop crate fail until this file existed (tauri-build
# checks it), and `cargo tauri dev` gets the bridge from `beforeDevCommand`.
#
# `--locked`: the bridge that ships is the one Cargo.lock describes.
set -euo pipefail

TRIPLE="${RUST_TARGET:-$(rustc -vV | sed -n 's/^host: //p')}"
cargo build --release --locked -p astral-mcp --target "$TRIPLE"
EXT=""
case "$TRIPLE" in *windows*) EXT=".exe" ;; esac
mkdir -p apps/desktop/src-tauri/binaries
cp "target/${TRIPLE}/release/astral-mcp${EXT}" "apps/desktop/src-tauri/binaries/astral-mcp-${TRIPLE}${EXT}"
ls -la apps/desktop/src-tauri/binaries
