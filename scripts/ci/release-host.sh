# shellcheck shell=bash
# Sourced by the release scripts: the one place the public download host lives
# on the shell side (#154). The landing keeps its own constant
# (apps/landing/src/data/downloads.ts RELEASE_HOST) and tauri.conf.json lists
# both hosts; apps/desktop/src-tauri/tests/shipped_config.rs keeps the three in
# step (it parses the two defaults below).
#
# RELEASE_HOST is the primary host: manifests and docs point at it. It is a
# custom domain of the `astral-storage` R2 bucket.
# LEGACY_RELEASE_HOST serves the same bucket at the same paths. Installed apps
# up to 0.2.11 have it baked in as their updater endpoint, so it must keep
# answering until the owner retires it.
RELEASE_HOST="${RELEASE_HOST:-https://downloads.astrallab.dev}"
LEGACY_RELEASE_HOST="${LEGACY_RELEASE_HOST:-https://downloads.perseusoft.tech}"
