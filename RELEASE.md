# Astral — Release Guide

## How to cut a release

1. Bump the version in two files (keep them in sync):
   - `apps/desktop/src-tauri/tauri.conf.json` → `"version"` field
   - `apps/desktop/src-tauri/Cargo.toml` → `version` (or the workspace root `Cargo.toml` if version is set there)
2. Commit the bump: `git commit -am "chore: bump version to v0.2.0"`
3. Tag and push: `git tag v0.2.0 && git push --tags`

The CI workflow (`.github/workflows/release.yml`) detects any `v*` tag, builds `.dmg` / `.msi` / `.AppImage` / `.deb` across macOS (arm64 + x86_64), Ubuntu 22.04, and Windows, uploads them to Cloudflare R2, and publishes a GitHub Release. The workflow can also be triggered manually via `workflow_dispatch` for testing.

Pre-release versions (tags containing a hyphen, e.g. `v0.2.0-beta.1`) are automatically marked as pre-release on GitHub.

## Unsigned builds — user bypass instructions

Builds are currently unsigned. Users need a one-time bypass:

**macOS** — Gatekeeper blocks the first open:
1. Right-click `Astral.dmg` in Finder, choose **Open**.
2. Click **Open** in the warning dialog.
3. The app is now trusted and opens normally from then on.

**Windows** — SmartScreen shows "Windows protected your PC":
1. Click **More info**.
2. Click **Run anyway**.

**Linux** — No prompt. Mark the AppImage executable first: `chmod +x Astral_*.AppImage`.

## Future signing

### Apple Developer certificate (macOS notarization)

Once an Apple Developer account ($99/year) is available, generate a Developer ID Application certificate, export it as a `.p12`, and store it in GitHub Secrets (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`). Fill in `signingIdentity` and `providerShortName` in the `bundle.macOS` section of `tauri.conf.json`. The Tauri action picks them up automatically. See https://tauri.app/distribute/sign/macos/ for the full procedure.

### SignPath.io Foundation (Windows code signing)

SignPath.io offers free code signing for open-source projects through their Foundation program (https://signpath.io/code-signing-for-open-source/). After approval, configure the GitHub Actions integration and set `certificateThumbprint` in `bundle.windows` of `tauri.conf.json`. This removes the SmartScreen warning for end-users.

## Auto-update (updater plugin)

The updater plugin is configured to check `https://astral-releases.perseusoft.tech/latest.json`. It is not yet active because signed updates require a keypair.

To enable signed auto-updates:
1. Run `cargo tauri signer generate` and note the public key printed to stdout.
2. Replace `TODO_GENERATE_WITH_tauri_signer_generate` in `tauri.conf.json` → `plugins.updater.pubkey` with that public key.
3. Store the private key in a GitHub Secret named `TAURI_PRIVATE_KEY` and add `TAURI_KEY_PASSWORD` if you set a passphrase.
4. Pass both secrets to the `tauri-apps/tauri-action` step in the workflow via its `env` block.
