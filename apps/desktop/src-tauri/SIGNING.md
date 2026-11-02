# macOS code signing and notarization

`bundle.macOS.signingIdentity` in `tauri.conf.json` is `"-"`. That is **ad-hoc**
signing: a signature with no identity behind it. It is a placeholder so local
builds run, not a decision about what ships. `tauri.conf.json` is plain JSON and
has nowhere to write that down, so the build script says it instead —
`warn_if_macos_release_is_ad_hoc_signed` in `build.rs` prints a warning on every
macOS release build until `APPLE_SIGNING_IDENTITY` is set.

Obtaining the certificate needs an Apple Developer account (99 USD/year). Until
someone has one, everything below is the checklist, not a to-do that code can
complete.

## Why this matters more here than in most apps

Astral keeps the user's LLM provider keys in the OS keychain
(`identity-broker::SecretStore`, scope `byok`). macOS binds keychain item ACLs
to the **code signature** of the application that created them. With an ad-hoc
signature there is no stable identity to bind to:

- Every rebuild looks like a different application to the OS, so the user is
  prompted for keychain access again, and again. What they learn is to click
  **Always Allow** — which is precisely the protection the keychain was giving
  them. The prompt is the control; training the user through it removes it.
- An ad-hoc-signed bundle can be modified on disk without detection. A modified
  Astral reads the keychain *as* Astral, and the user's key is available to
  whatever was put inside it.
- Gatekeeper quarantines the download, so users are told to run
  `sudo xattr -cr /Applications/Astral.app` — training them, again, to disarm
  the OS for us.

This is why the audit called signing the foundation: the narrowed IPC surface
and the tightened CSP both assume the binary on disk is the one we built.

## What has to be set

Nothing in the repository changes. All of it is environment, supplied by
whoever runs the release build.

| Variable | Value |
| --- | --- |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: <Team Name> (<TEAMID>)` — exactly as `security find-identity -v -p codesigning` prints it. Overrides `signingIdentity` in the config. |
| `APPLE_CERTIFICATE` | Base64 of the `.p12` export. CI only; on a developer machine the certificate lives in the login keychain instead. |
| `APPLE_CERTIFICATE_PASSWORD` | Password for that `.p12`. CI only. |
| `APPLE_ID` | The Apple ID used for notarization. |
| `APPLE_PASSWORD` | An **app-specific** password for that Apple ID, not the account password. |
| `APPLE_TEAM_ID` | The 10-character team id. |

With `APPLE_ID` / `APPLE_PASSWORD` / `APPLE_TEAM_ID` present, `tauri build`
submits the bundle for notarization and staples the ticket. Without them it
signs but does not notarize, and Gatekeeper still refuses the download on
another machine.

## Steps

1. Enrol in the Apple Developer Program.
2. In the developer portal, create a **Developer ID Application** certificate
   (not "Mac App Distribution" — that one is for the Mac App Store, which we do
   not target).
3. Download it and open it so it lands in the login keychain. Confirm with
   `security find-identity -v -p codesigning`.
4. Create an app-specific password at <https://appleid.apple.com> → Sign-In and
   Security → App-Specific Passwords.
5. Export the six variables above and run `cargo tauri build`. The build-script
   warning should be gone.
6. Verify the result on a machine that never built it:
   ```bash
   codesign -dv --verbose=4 /Applications/Astral.app   # Authority: Developer ID Application: …
   spctl -a -vvv -t install   /Applications/Astral.app  # accepted, source=Notarized Developer ID
   xcrun stapler validate     /Applications/Astral.app
   ```
   `spctl` reporting anything other than `Notarized Developer ID` means the
   build is not ready to distribute.

## When the identity changes

Keychain ACLs are bound to the old signature. Moving to a real Developer ID for
the first time, or rotating to a different team, will make macOS re-prompt for
access to existing items once. That is expected and it is the last time it
should happen — say so in the release notes rather than letting users read it as
a fault.

## Entitlements

`entitlements.plist` currently requests only `com.apple.security.device.audio-input`
(voice input). It deliberately does **not** request `keychain-access-groups`:
without it, items are scoped to this application alone, which is what we want.
Add a group only if a second signed binary of ours ever has to read the same
items — and note that doing so widens who can.

## The `astral-mcp` sidecar

Since Developer mode ships its MCP bridge inside the bundle
(`Astral.app/Contents/MacOS/astral-mcp`, a Tauri `externalBin` merged from
`tauri.sidecar.conf.json` by the release workflow only), the `.app` holds two
Mach-O executables. The bundler signs every `externalBin` with the same
identity before it signs the bundle — ad-hoc today, a Developer ID with the
hardened runtime once `APPLE_SIGNING_IDENTITY` is set — and notarization
rejects a bundle with any unsigned or non-hardened executable inside, so the
sidecar is not optional for notarization either.

The release workflow checks it on both macOS legs right after the build
(`codesign --verify --strict` on the sidecar, `--deep --strict` on the app).
The bridge needs no entitlements: it reads a token file and connects to a Unix
socket in the user's data directory. MCP clients launch it by absolute path,
so users who have run the one-click setup keep a working config across updates
as long as Astral stays at the same location.
