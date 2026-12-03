# Code Signing Setup

Reference for when the project is ready to pay for code-signing certificates.

---

## Apple Developer ID y notarización (macOS)

`release.yml` firma la app de macOS y sus sidecars (`astral-mcp`, `astrald`) con el
certificado Developer ID Application y la notariza con una clave de App Store Connect
(API key, no Apple ID). Solo lo hace si el secreto `APPLE_CERTIFICATE` existe: sin él
(un fork, un ensayo, antes de añadir los secretos) la build sigue siendo ad-hoc
(`signingIdentity: "-"`) y pasa, con un `::warning::`. Si `APPLE_CERTIFICATE` existe y
falta alguno de los otros cinco, el job falla: son los seis o ninguno.

El porqué: el llavero de macOS decide a qué app dar acceso por su requisito designado, y
una firma ad-hoc cambia en cada build, así que pregunta otra vez cada vez. Con Developer
ID el requisito es estable entre versiones. Tras la primera versión firmada el usuario
aprueba el acceso al llavero una vez más y no vuelve a verlo.

**Secretos de GitHub (los añade el dueño; nunca un agente)**

| Secreto | Valor |
|---------|-------|
| `APPLE_CERTIFICATE` | `.p12` del Developer ID Application, en base64 |
| `APPLE_CERTIFICATE_PASSWORD` | contraseña con la que se exportó el `.p12` |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Jose España (6CF5F295UK)` |
| `APPLE_API_ISSUER` | Issuer ID de App Store Connect (Users and Access, Integrations) |
| `APPLE_API_KEY` | Key ID de la clave API (el `XXXXXXXXXX` de `AuthKey_XXXXXXXXXX.p8`) |
| `APPLE_API_KEY_P8` | contenido del archivo `.p8` |

**Exportar y subir**

1. En Acceso a Llaveros, exporta el certificado Developer ID Application (con su clave
   privada) como `.p12`, con una contraseña.
2. `base64 -i Certificates.p12 | gh secret set APPLE_CERTIFICATE --repo Perseusoft/astral`
3. `gh secret set APPLE_CERTIFICATE_PASSWORD --repo Perseusoft/astral` (pega el valor
   cuando lo pida) y lo mismo con `APPLE_SIGNING_IDENTITY`, `APPLE_API_ISSUER` y
   `APPLE_API_KEY`.
4. `gh secret set APPLE_API_KEY_P8 --repo Perseusoft/astral < ~/.appstoreconnect/AuthKey_XXXXXXXXXX.p8`
5. Borra el `.p12` exportado. La interfaz web de GitHub (Settings, Secrets) sirve igual.

El workflow crea un llavero temporal para el certificado, escribe el `.p8` en
`~/.appstoreconnect/` del runner con permisos 600 y borra ambos al terminar el job
(también si falla). Ningún valor se imprime.

**Hardened runtime.** Tauri lo activa con una identidad real. No hace falta ningún
entitlement más que `com.apple.security.device.audio-input`, que ya está en
`apps/desktop/src-tauri/entitlements.plist`: WKWebView no necesita `allow-jit`, el
sandbox de `run_script` es un intérprete (QuickJS) y Astral no usa el App Sandbox, así
que tampoco hace falta el entitlement de red. No verificado con una build notarizada
real.

**Verificar una app construida**

```
APP=target/aarch64-apple-darwin/release/bundle/macos/Astral.app
codesign -dv --verbose=4 "$APP" 2>&1 | grep -E "Authority|TeamIdentifier|Runtime"
codesign -dv --verbose=4 "$APP/Contents/MacOS/astral-mcp" 2>&1 | grep -E "Authority|TeamIdentifier"
codesign -dv --verbose=4 "$APP/Contents/MacOS/astrald" 2>&1 | grep -E "Authority|TeamIdentifier"
spctl -a -vvv -t exec "$APP"
xcrun stapler validate "$APP"
```

Debe salir `Authority=Developer ID Application`, `TeamIdentifier=6CF5F295UK`, `accepted`
y `The validate action worked!`. El workflow hace estas mismas comprobaciones.

**Builds de desarrollo.** `.cargo/config.toml` registra `scripts/run-signed.sh` como
runner de macOS: antes de ejecutar `astral-desktop` (`cargo run`, `cargo tauri dev`) lo
firma con la primera identidad `Apple Development:` del llavero (o la de
`ASTRAL_DEV_SIGNING_IDENTITY`, nombre o SHA-1), con el identificador
`tech.perseusoft.astral`. Así el llavero conserva el "Permitir siempre" entre
compilaciones. El identificador es el de la app instalada a propósito: el llavero
distingue las dos por el certificado, así que la build de desarrollo y la instalada
tienen aprobaciones separadas. Tests, ejemplos (siguen con secretos en memoria),
`astral-mcp`, `astrald` y `xtask` se ejecutan sin tocar. Sin identidad, el binario corre
tal cual. `ASTRAL_RUN_SIGNED_ONLY=1` firma y sale sin ejecutar, para comprobar la firma.

--------|-------|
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

## Gateway app key

No es una firma de código, pero se gestiona igual que los secretos de arriba: el
escritorio firma sus peticiones al gateway y a Sentinel con una clave de app
compilada en el binario.

| Qué | Dónde |
|---|---|
| `ASTRAL_GATEWAY_APP_KEY` | secreto del repositorio de GitHub (>= 32 caracteres) |
| `ASTRAL_GATEWAY_APP_KID` | variable del repositorio (`[A-Za-z0-9_-]{1,16}`) |
| `ASTRAL_GATEWAY_REQUIRE_KEY=1` | lo fija solo el paso `Build Tauri app` de `release.yml`: sin clave, el release falla |

El job que compila con la clave no guarda la caché de Cargo y borra
`gateway_app_key.rs` (la clave enmascarada y su máscara) del árbol de
compilación al terminar; ningún otro workflow recibe el secreto.

Rotación y detalles: `RELEASE.md`, «La clave de app del gateway». Para una
compilación local de desarrollo basta con poner las mismas variables en el
entorno (o en `apps/desktop/src-tauri/.env`, solo en builds de depuración).
