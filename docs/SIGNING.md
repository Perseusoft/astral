# Code Signing Setup

Reference for when the project is ready to pay for code-signing certificates.

---

## Apple Developer Program (macOS)

- Cost: $99/year at https://developer.apple.com/programs
- Individual enrollment: instant with an Apple ID.
- Organization enrollment: requires a DUNS number (free, 5–7 business days via https://dnb.com).

**Generate certificates**

In Xcode → Settings → Accounts → Manage Certificates, create:
- **Developer ID Application** — signs `.app` inside `.dmg`.
- **Developer ID Installer** — signs `.dmg` / `.pkg` (optional but recommended).

**Notarization credential**

Create an app-specific password at https://appleid.apple.com → Security.

**Export and encode the cert**

```
base64 -i Certificates.p12 -o cert.b64
```

**GitHub Secrets to add**

| Secret | Value |
|--------|-------|
| `APPLE_CERTIFICATE` | base64-encoded `.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` export password |
| `APPLE_SIGNING_IDENTITY` | Full cert name, e.g. `Developer ID Application: Acme Inc (TEAMID)` |
| `APPLE_ID` | Apple ID email |
| `APPLE_PASSWORD` | App-specific password |
| `APPLE_TEAM_ID` | 10-character team ID from developer.apple.com |

**Tauri config**

Set `bundle.macOS.signingIdentity` in `apps/desktop/src-tauri/tauri.conf.json` to the cert name above, then enable notarization in `.github/workflows/release.yml`.

---

## SignPath.io Foundation (Windows, free for open-source)

- Apply at https://signpath.io/foundation
- Requires a public GitHub repository. Source-available projects are accepted.
- Approval timeline: 1–2 weeks.

**Setup after approval**

1. Install the SignPath GitHub App on this repository.
2. Note your **Project ID** and **Signing Policy ID** from the SignPath dashboard.
3. Add GitHub Secret: `SIGNPATH_API_TOKEN`.
4. Add a signing step in `.github/workflows/release.yml` after the Windows build:
   ```yaml
   - uses: signpath/github-action-submit-signing-request@v1
     with:
       api-token: ${{ secrets.SIGNPATH_API_TOKEN }}
       organization-id: <your-org-id>
       project-slug: astral
       signing-policy-slug: release-signing
       artifact-configuration-slug: msi
       github-artifact-id: <artifact-id>
       wait-for-completion: true
       output-artifact-directory: dist/
   ```

SignPath manages the EV certificate on their HSM — no cert files to handle.

---

## Tauri Updater Signing

The updater requires a separate Ed25519 keypair to sign `latest.json` — independent of OS code signing.

**Generate keypair (once, locally)**

```
cargo tauri signer generate -w ~/.tauri/astral.key
```

This writes a private key file and prints the public key to stdout.

**Tauri config**

Put the public key in `apps/desktop/src-tauri/tauri.conf.json`:

```json
{
  "plugins": {
    "updater": {
      "pubkey": "<paste public key here>"
    }
  }
}
```

**GitHub Secrets to add**

| Secret | Value |
|--------|-------|
| `TAURI_PRIVATE_KEY` | Contents of `~/.tauri/astral.key` |
| `TAURI_KEY_PASSWORD` | Key password (leave empty if none) |

`tauri-action` picks these up automatically and signs `latest.json` during the release build.
