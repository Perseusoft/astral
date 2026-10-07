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

## In-app updates

Astral checks for updates by itself and installs them. The user sees a dot on
the settings button and a **Version** card at the top of Settings → General
that always says which build is running and whether a newer one exists.

### How the pieces fit

```
tauri.conf.json  plugins.updater.endpoints  ──►  https://downloads.perseusoft.tech/astral-releases/latest.json
                 plugins.updater.pubkey          (the one manifest, shared with the download page)
                        │                                   │
                        │                        platforms["darwin-aarch64"].url ──► Astral_vX.Y.Z_aarch64.app.tar.gz
                        └──── verifies ──────────────────────┘ .signature
```

| Piece | Where |
|---|---|
| Plugin registration | `apps/desktop/src-tauri/src/main.rs` — `tauri_plugin_updater::Builder` |
| Check / install commands | `apps/desktop/src-tauri/src/commands/update.rs` |
| UI state | `apps/desktop/src/store/updates.ts` |
| UI | `apps/desktop/src/components/settings/UpdateRow.tsx` |
| Manifest built | `.github/workflows/release.yml` → *Build the release manifest* |
| Manifest shape | `.github/release-manifest.example.json` (parsed by tests on both sides) |

### One manifest, two consumers

`latest.json` answers two questions from one document:

- the **download page** (`apps/landing/src/components/Download.tsx`, and
  `packages/uadp-renderer/src/lib/release-manifest.ts` for in-app download
  rows) reads `version`, `date`, `notes`, `base_url`, `assets`;
- the **updater** reads `version`, `pub_date`, `notes`, `platforms`.

Neither parser minds the other's keys. A second file for the updater was
rejected: two documents describing one release can disagree about it silently,
and the failure mode of that disagreement is an update offer pointing at an
artifact that was never uploaded. Three things keep the single file honest:

1. `the_updater_reads_the_same_manifest_the_download_page_does`
   (`apps/desktop/src-tauri/tests/shipped_config.rs`) fails if the endpoint is
   ever repointed away from the URL the download page reads — so the two-file
   world cannot be entered one file at a time.
2. The *Verify the release manifest parses* CI step fails the release if
   `platforms` is missing, incomplete, unsigned, or pointing outside the
   release folder — and still fails it for everything `assets` could get wrong.
3. `apps/desktop/src-tauri/tests/release_manifest.rs` parses the example
   manifest through `tauri_plugin_updater::RemoteRelease` — the plugin's own
   type — and `release-manifest.test.ts` parses the same file through the
   download page's parser.

### Which platforms can update in place

| Target key | Artifact | Notes |
|---|---|---|
| `darwin-aarch64`, `darwin-x86_64` | `Astral_vX.Y.Z_<arch>.app.tar.gz` | Bundle replaced in place, app restarts itself |
| `windows-x86_64`, `windows-x86_64-msi` | `Astral_vX.Y.Z_windows.msi.zip` | `msiexec /passive`, relaunches |
| `windows-x86_64-nsis` | `Astral_vX.Y.Z_windows-setup.nsis.zip` | Published when the Windows build produces one |
| `linux-x86_64-appimage` | `Astral_vX.Y.Z_linux.AppImage.tar.gz` | |
| **`.deb` installs** | *(none, deliberately)* | Astral says "updated by whatever installed it" |

There is **no bare `linux-x86_64` key**. A `.deb` install resolves
`linux-x86_64-deb`, misses, and falls back to the bare key; if that key named
the AppImage, the updater would download ~100 MB and then fail writing to a
root-owned `/usr/bin`. Its absence turns that into an immediate, honest "not
supported here". The CI validator rejects a manifest that adds it.

### macOS: notarization and the in-app update

The macOS bundle is **not notarized** and is ad-hoc signed
(`bundle.macOS.signingIdentity: "-"` — see `src-tauri/SIGNING.md`). Two
consequences, and they point in opposite directions:

- **The in-app update is not blocked by it.** Gatekeeper's notarization check
  runs on files carrying `com.apple.quarantine`, which a *browser* sets on a
  download. The updater fetches the tarball with its own HTTP client and
  replaces the bundle with `std::fs::rename`
  (`tauri-plugin-updater/src/updater.rs`, macOS `install_inner`) — no
  quarantine attribute, no assessment, no prompt. So an update installs cleanly
  on a Mac where the original `.dmg` needed a right-click → Open.
- **Which is also the trap.** Users who cannot get *past* Gatekeeper on the
  first download never reach the updater at all. Notarization is still the
  thing that matters most for macOS adoption; the updater does not substitute
  for it.
- A third, smaller one: replacing the bundle changes its ad-hoc code signature,
  and macOS binds keychain ACLs to the signature. Expect BYOK keys to re-prompt
  after an in-app update until a real Developer ID is in use.

### `requireSignedVersion` is off, and why

The plugin can refuse an update whose signature was not made for the version
the manifest announces — the only defence against a tampered manifest pairing a
new version number with an older, genuinely signed artifact. It reads that
version from the signature's trusted comment, and the Tauri CLI we build with
(2.10.1) writes only `timestamp:<unix>\tfile:<name>`
(`tauri-cli/src/helpers/updater_signature.rs`). Turning the flag on today makes
**every** update fail with `MissingSignedVersion`.

Check whether a newer CLI records it, against any release artifact:

```bash
base64 -d < Astral_vX.Y.Z_aarch64.app.tar.gz.sig | sed -n 3p
# trusted comment: timestamp:1791403830	file:Astral.app.tar.gz
#                                                              ^ no `version:` yet
```

When that line gains a `version:` field, add `"requireSignedVersion": true` to
`plugins.updater` and re-sign every release users can still update from.

### The signing key

`TAURI_SIGNING_PRIVATE_KEY` is the highest-stakes secret in this project.
The matching public key is compiled into every binary already in users' hands,
and the signature is the only thing between a user and arbitrary code running
as them. It is strictly more dangerous than the gateway secret or the R2
credentials.

- It lives in GitHub Secrets and nowhere else. Never in the repo, never in a
  `run:` body, never in a log.
- `the_release_workflow_never_echoes_the_signing_key`
  (`tests/shipped_config.rs`) fails if its name appears anywhere in
  `release.yml` but an `env:` binding.
- `the_updater_public_key_is_a_minisign_public_key` fails if what is committed
  as `pubkey` is a *secret* key.
- Rotating it strands every installed copy: they verify against the old public
  key and will refuse anything signed with the new one. A rotation means a new
  `pubkey` in `tauri.conf.json`, a new release built with it, and every user
  re-downloading by hand. Treat it as unrotatable in practice and protect it
  accordingly.

A key/pubkey mismatch does not fail the build — the CLI only warns:

```
Warn The updater secret key from `TAURI_SIGNING_PRIVATE_KEY` does not match the
     public key from `plugins > updater > pubkey`.
```

**Read the release log for that line.** If it is there, the release is
unusable as an update and the only symptom on a user's machine is a failed
verification after a full download.

### Verifying a release end to end

Only two releases can prove an updater, because an updater can only be proven
by updating. Say `v0.1.6` then `v0.1.7`:

1. **Before tagging**, confirm `latest.json` is live and well-formed:
   `curl -s https://downloads.perseusoft.tech/astral-releases/latest.json | jq 'keys, (.platforms | keys)'`
   — expect `assets` *and* `platforms`, the latter with five or six targets.
2. Tag `v0.1.6`. In the **build** matrix logs, check *List produced bundles*:
   the "Updater artifacts and signatures" section must be non-empty on all four
   legs, and *Finished N updater signature(s)* must appear with no key-mismatch
   warning.
3. In the **upload** job, *Upload updater artifacts to R2* must list five
   uploads, and *Verify the release manifest parses* must print the manifest
   with a populated `platforms`.
4. Install `v0.1.6` on each platform from the download page. Open Settings →
   General: it must say "You are running Astral 0.1.6. This is the latest
   version."
5. Tag `v0.1.7` (any trivial change; bump `tauri.conf.json` *and* the workspace
   `Cargo.toml`).
6. With `v0.1.6` still running, reopen Settings → General. Within a minute of
   pressing **Check for updates** it must say "Astral 0.1.7 is available."
   The dot appears on the settings button after the automatic check, 8 s after
   launch.
7. Press **Update now**. Watch the progress line, then the restart. Reopen
   Settings: "You are running Astral 0.1.7."
8. On a `.deb` install, step 6 must instead read "This copy of Astral is
   updated by whatever installed it" — not an error.

If step 6 says nothing is available, read `~/.local/share/astral/astral.log`
(`~/Library/Application Support/astral/astral.log` on macOS) — the check logs
its outcome and the reason, which is the difference between "no newer version"
and "the endpoint could not be parsed".
