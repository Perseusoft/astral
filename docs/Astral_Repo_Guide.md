# Astral Repo Guide


Astral


Agentic Browser


Repository Setup, Architecture & Development Guide  —  v0.1


Tauri 2  ·  Rust  ·  Solid.js  ·  TypeScript  ·  Windows · macOS · Linux · Android · iOS


## 1.  Stack Decision — Why Not a Chromium Fork


The first question when building a browser: do we fork Chromium, like Brave, Arc, or Opera did? For Astral, the answer is no — and the reason is architectural, not a limitation.


| Option | What it means | Why it doesn't fit Astral |
| --- | --- | --- |
| Fork Chromium | Clone Google's 35M-line C++ codebase and modify it | Requires 50+ engineers to maintain upstream merges. Build times of 6-8 hours. Months before first working prototype. Astral is not a browser — it is a window. |
| Electron | Node.js + bundled Chromium instance | Ships a full copy of Chromium per install (~150MB). High RAM. Great ecosystem but wrong size for Astral's model. |
| Tauri 2  ✓ | Rust backend + system native webview + any JS frontend | Ships at ~5-10MB. Uses the OS webview (WebKit on Apple, WebView2 on Windows, WebKitGTK on Linux). Supports all 5 targets from one codebase. Rust is ideal for passkey/crypto layer. |
| Flutter | Dart + own rendering engine | Great for mobile-first. But Astral's UI is web-component-heavy and the team writes web-stack TypeScript (Solid.js). Dart adds language overhead. |


Astral is not a browser. It is an AI agent with a rendering window. The webview renders UADP-generated UI components, not arbitrary web pages. This distinction changes everything about the architecture — we do not need Chromium's full engine, we need a fast, secure shell.


## 2.  Technology Stack


Status as of v0.2.x, checked against the tree. Rows marked "plan" are not implemented yet.


| Layer | Technology | Language | Why / state |
| --- | --- | --- | --- |
| Shell / OS bridge | Tauri 2.x | Rust | Window, OS APIs, file system, IPC. Compiles native on all targets. |
| Secret storage | `crates/identity-broker` `SecretStore` over the `keyring` crate (OS keychain) | Rust | Real. Holds BYOK keys and test credentials. They are write-only from TypeScript. |
| Passkey / WebAuthn signing | `crates/identity-broker` `IdentityBroker` | Rust | **Stub.** `sign_uadp_token` returns a placeholder signature and `register_complete` does not verify attestation. No `webauthn-rs` or `passkey-rs` dependency yet (plan). |
| UADP Client | `crates/uadp-client` | Rust | HTTP client for UADP endpoints, manifest handling, scraping module (`scraping.rs`). |
| AI Agent Runtime | `packages/astral-gateway` (Vercel AI SDK, provider chain Groq, Cerebras, Gemini, Ollama) | TypeScript | The desktop proxies LLM calls through the gateway, signed as an Astral install (see «Acceso del escritorio al gateway»). With BYOK it calls the chosen provider directly via `crates/llm-client` (`byok_llm_complete`). `crates/agent-runtime` is a stub for future mobile routing. |
| Render Engine | Solid.js + Vite 6 (`packages/uadp-renderer`) | TypeScript | Renders UADP+JSON as ComponentConfig into UI components. No third-party HTML. |
| App shell | Solid.js (`apps/desktop/src`) | TypeScript | Chat, panels, DevTools, Tests. There is no React in the desktop app. |
| State Management | Solid signals and stores, one module per concern in `apps/desktop/src/store/` | TypeScript | Rust owns state; stores mirror it from Tauri events. There is no Zustand. |
| Styling | Tailwind CSS 4 | CSS | Utility-first, dark mode. |
| Database (local) | SQLite via sqlx | Rust | Bookmarks and local state. Local only by default. |
| Testing | `cargo test`, Vitest (two configs), `bun test`, `astral-test`, desktop e2e examples | Rust + TS | See section 12. |
| Audio Layer | Tauri audio plugin | Rust + TypeScript | Plan: wake word detection is not built. |


## 3.  Platform Support Matrix


| Platform | Webview engine | Passkey backend | Tauri target | App store |
| --- | --- | --- | --- | --- |
| Windows 10/11 | WebView2 (Chromium-based, pre-installed Win11) | Windows Hello (TPM 2.0) | x86_64-pc-windows-msvc | Microsoft Store / direct .msi |
| macOS 12+ | WKWebView (WebKit, system) | Secure Enclave (Touch/Face ID) | x86_64 + aarch64-apple-darwin | Mac App Store / .dmg |
| Linux (Ubuntu, Fedora, Arch) | WebKitGTK (WebKit-based, not Blink) | libfido2 / YubiKey / TPM | x86_64-unknown-linux-gnu | Flatpak + AppImage + .deb/.rpm |
| Android 9+ | System WebView (Chromium-based) | BiometricPrompt (StrongBox) | aarch64-linux-android | Google Play / APK sideload |
| iOS 16+ | WKWebView (WebKit) | Secure Enclave (Face/Touch ID) | aarch64-apple-ios | App Store |


WebView2 is pre-installed on Windows 11 and automatically installed on Windows 10 via Windows Update. On Linux, support is verified on X11; Wayland is not verified. WebKitGTK is a system dependency (apt install libwebkit2gtk-4.1-dev). On Android and iOS, the system webview is always available. No Chromium bundling needed.


## 4.  Repository Structure


Astral uses a monorepo layout. All packages live in one Git repository. Shared types and utilities are published as internal crates (Rust) and packages (TypeScript).


Repository structure (abridged; checked against the tree at v0.2.x)

```
astral/
├── apps/
│   ├── desktop/                    # Tauri app — Windows, macOS, Linux
│   │   ├── src-tauri/              # Rust: Tauri commands, OS bridge
│   │   │   ├── src/                # main.rs, lib.rs, commands/, devmcp/, agent_runtime/,
│   │   │   │                       #   bookmarks/, sentinel/, pip.rs, embed.rs ...
│   │   │   ├── examples/           # MCP end-to-end examples (*_e2e.rs) run by the desktop-e2e CI job
│   │   │   ├── tests/              # release_manifest.rs, shipped_config.rs, live_turn.rs
│   │   │   ├── capabilities/       # Tauri ACL (default.json)
│   │   │   └── tauri.conf.json
│   │   ├── src/                    # Solid.js frontend
│   │   │   ├── index.tsx, App.tsx
│   │   │   ├── components/         # agent, bookmarks, browser, canvas, chat, dev, tests, settings ...
│   │   │   ├── store/              # Solid signals/stores, one module per concern
│   │   │   ├── hooks/, lib/        # lib/ is pure logic with colocated *.test.ts
│   │   │   └── i18n/               # en.ts, es.ts
│   │   ├── vitest.solid.config.ts  # *.client-spec.tsx component tests
│   │   └── vite.config.ts
│   ├── mobile/                     # Tauri mobile (android/ios); scaffolding, not shipped
│   └── landing/                    # Astro landing page
│
├── packages/
│   ├── uadp-core/                  # UADP types, manifest, ComponentConfig (Zod schemas)
│   ├── uadp-renderer/              # Solid.js components, one per schema type, plus defaults
│   ├── astral-ui/                  # Design tokens and primitives
│   ├── astral-gateway/             # Bun: LLM chain, agent loop, routes (bun test)
│   ├── astral-sentinel/            # Bun: identity, account and sync service
│   ├── astral-admin/               # Vue + PrimeVue: panel interno (descargas, informes, instalaciones, salud)
│   ├── astral-mind/
│   └── uadp-anime-guide/
│
├── crates/                         # Rust workspace members
│   ├── uadp-client/                # UADP HTTP client, manifest, scraping module
│   ├── identity-broker/            # OS-keychain SecretStore (real); passkey signing (stub)
│   ├── llm-client/                 # OpenAI-compatible client used by BYOK
│   ├── agent-runtime/              # stub for future mobile-side routing
│   ├── astral-mcp/                 # MCP bridge binary and tool definitions
│   ├── astral-test/                # headless runner for saved tests
│   ├── astral-plugins/             # local app plugins
│   ├── prism/, prism-service/      # HTML to typed UADP objects, and the service behind the gateway
│   └── mobile-core/
│
├── tools/
│   ├── devlab/                     # plain-Node test site, no dependencies
│   └── mock-plugins/               # plugin conformance and mocks
│
├── scripts/                        # gateway contract check; ci/ holds the e2e scripts
├── xtask/                          # cargo xtask (release notes ...)
├── integrations/                   # VS Code extension, Claude Code plugin, AGENTS.md section
├── docs/
├── .github/workflows/              # ci.yml, release.yml, deploy-*.yml
├── Cargo.toml, package.json, pnpm-workspace.yaml
└── README.md
```

Plan, not in the tree: the `adapters/` directory of YAML scraping adapters (Twitter, Amazon, Allegro) and its `adapters.yml` workflow, and per-platform key stores under `crates/identity-broker/src/platforms/`.


## 5.  Prerequisites — Install These First


| All platforms (required) |
| --- |


Core tools — all platforms

```
# 1. Rust (via rustup — NEVER install Rust via homebrew or apt)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source ~/.cargo/env
rustup update stable
```
```
# 2. Node.js 20+ via nvm (recommended) or direct download
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
nvm install 20
nvm use 20
```
```
# 3. pnpm (faster than npm, required for monorepo workspaces)
npm install -g pnpm
```
```
# 4. Tauri CLI
cargo install tauri-cli --version '^2.0'
```
```
# 5. Verify everything
rustc --version          # should be 1.77+
node --version           # should be 20+
pnpm --version           # should be 9+
cargo tauri --version    # should be 2.x
```

| Windows — additional dependencies |
| --- |


Windows

```
# Install Visual Studio Build Tools 2022 (NOT full Visual Studio)
# Download: https://visualstudio.microsoft.com/visual-cpp-build-tools/
# Select: 'Desktop development with C++' workload
```
```
# WebView2 is pre-installed on Windows 11.
# On Windows 10: download from https://developer.microsoft.com/en-us/microsoft-edge/webview2/
```
```
# Add Rust targets for Windows
rustup target add x86_64-pc-windows-msvc
```

| macOS — additional dependencies |
| --- |


macOS

```
# Xcode Command Line Tools (required for linking)
xcode-select --install
```
```
# For Apple Silicon + Intel support (universal binary)
rustup target add aarch64-apple-darwin
rustup target add x86_64-apple-darwin
```
```
# For iOS builds
rustup target add aarch64-apple-ios
rustup target add aarch64-apple-ios-sim
```

| Linux (Ubuntu / Debian) — additional dependencies |
| --- |


Linux (Ubuntu/Debian)

```
sudo apt update && sudo apt install -y \
  libwebkit2gtk-4.1-dev \      # WebView (REQUIRED)
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libfido2-dev \              # WebAuthn / FIDO2 passkeys on Linux
  libudev-dev                  # USB security key support
```

| Android — additional dependencies |
| --- |


Android

```
# Install Android Studio: https://developer.android.com/studio
# In Android Studio: SDK Manager → install:
#   - Android SDK Platform 33+
#   - Android SDK Build-Tools
#   - NDK (Side by side) 25+
```
```
# Set environment variables (add to ~/.zshrc or ~/.bashrc)
export ANDROID_HOME=$HOME/Library/Android/sdk   # macOS
# export ANDROID_HOME=$HOME/Android/Sdk         # Linux
export NDK_HOME=$ANDROID_HOME/ndk/25.x.x        # use your NDK version
```
```
# Add Rust targets for Android
rustup target add aarch64-linux-android
rustup target add armv7-linux-androideabi
rustup target add i686-linux-android
rustup target add x86_64-linux-android
```
```
# Install Android toolchain via cargo
cargo install cargo-ndk
```

## 6.  Bootstrapping the Repository


First run

```
# Clone
git clone https://github.com/your-org/astral.git
cd astral
```
```
# Install all JS/TS dependencies (monorepo — installs everything)
pnpm install
```
```
# Build all Rust crates (first build is slow — ~5 min, subsequent builds ~30s)
cargo build
```
```
# Run the desktop app in development mode
cd apps/desktop
cargo tauri dev
```
```
# The app opens. Hot reload is active:
#   - TypeScript/Solid changes: instant (Vite HMR)
#   - Rust changes: automatic recompile (~15s)
```

Production build

```
# Build production installer for current platform
cd apps/desktop
cargo tauri build
```
```
# Output locations:
#   Windows:  src-tauri/target/release/bundle/msi/Astral_x.x.x_x64.msi
#   macOS:    src-tauri/target/release/bundle/dmg/Astral_x.x.x_x64.dmg
#   Linux:    src-tauri/target/release/bundle/appimage/Astral_x.x.x_amd64.AppImage
#             src-tauri/target/release/bundle/deb/Astral_x.x.x_amd64.deb
```

Mobile builds

```
# Build for Android (from project root)
cd apps/mobile
cargo tauri android dev          # run on connected Android device / emulator
cargo tauri android build        # build release APK
```
```
# Build for iOS (macOS only)
cargo tauri ios dev              # run in iOS Simulator
cargo tauri ios build            # build for device (requires Apple Developer account)
```

## 7.  Key Rust Crates — What We Use and Why


| Crate | Version | Purpose |
| --- | --- | --- |
| tauri | 2.x | Main framework — window, OS APIs, IPC, mobile |
| tauri-plugin-http | 2.x | Secure HTTP client for UADP requests (replaces reqwest in Tauri context) |
| tauri-plugin-biometric | 2.x | Biometric auth (Face ID, fingerprint, Windows Hello) on all platforms |
| tauri-plugin-sql | 2.x | SQLite via sqlx — local user data, manifest cache |
| tauri-plugin-store | 2.x | Key-value store — user preferences, settings |
| webauthn-rs | 0.5.x | Plan, not a dependency yet: WebAuthn registration and assertion |
| passkey-rs | 0.2.x | Plan, not a dependency yet: higher-level passkey abstraction |
| reqwest | 0.12.x | HTTP client for LLM API calls (Anthropic) |
| serde + serde_json | 1.x | JSON serialization for UADP responses |
| sqlx | 0.8.x | Async SQLite — type-safe queries, migrations |
| tokio | 1.x | Async runtime — all UADP requests are async |
| scraper | 0.20.x | HTML parsing for scraping adapter |
| keyring | 3.x | OS keychain access: used today by `identity-broker` `SecretStore` (feature `real-keystore`, on by default) |
| ring | 0.17.x | Cryptography — token signing, HMAC |


## 8.  Key TypeScript Packages


| Package | Version | Purpose |
| --- | --- | --- |
| solid-js | 1.9.x | UI framework (desktop frontend and renderer) |
| vite / vite-plugin-solid | 6.x / 2.x | Dev server + bundler |
| @tauri-apps/api | 2.x | TypeScript bindings for Tauri commands (must agree in major.minor with the Tauri crates) |
| @tauri-apps/plugin-http | 2.x | HTTP plugin TS bindings |
| tailwindcss | 4.x | Utility CSS — consistent design across platforms |
| zod | | Runtime schema validation in `packages/uadp-core` |
| date-fns | 4.x | Date formatting (respects locale from ai_hints) |
| fuse.js | 7.x | Client-side fuzzy search for local data |
| vitest | 2.x | Unit tests (root config, pure logic) and Solid component tests (`apps/desktop/vitest.solid.config.ts`) |


## 9.  Identity Broker — Passkey Implementation (plan)


**Status.** Only secret storage is real today: `SecretStore` uses the OS keychain through the `keyring` crate. The passkey flow below is the design and is a stub in code: `sign_uadp_token` returns a placeholder signature and `register_complete` does not verify attestation (see `crates/identity-broker/src/lib.rs`). The snippet is illustrative, not the current implementation.


The Identity Broker is the most security-critical component. It lives entirely in Rust and is never exposed to the JavaScript layer directly. The frontend calls it via typed Tauri commands (IPC). The private key never crosses the IPC boundary.


Identity Broker — simplified WebAuthn flow

```
// crates/identity-broker/src/webauthn.rs
```
```
use webauthn_rs::prelude::*;
```
```
pub struct IdentityBroker {
    webauthn: Webauthn,
    keystore: KeyStore,
}
```
```
impl IdentityBroker {
```
```
    // Step 1: Register a new passkey for a service
    pub async fn register_begin(&self, service_domain: &str)
        -> Result<CreationChallengeResponse, Error> {
        let (ccr, reg_state) = self.webauthn
            .start_passkey_registration(Uuid::new_v4(), service_domain, service_domain, None)?;
        self.keystore.save_reg_state(service_domain, reg_state).await?;
        Ok(ccr)  // sent to service's /uadp/v1/auth/register
    }
```
```
    // Step 2: Complete registration (after OS biometric prompt)
    pub async fn register_complete(&self, service_domain: &str,
        reg_response: RegisterPublicKeyCredential) -> Result<Passkey, Error> {
        let state = self.keystore.load_reg_state(service_domain).await?;
        let passkey = self.webauthn.finish_passkey_registration(&reg_response, &state)?;
        self.keystore.save_passkey(service_domain, &passkey).await?;
        Ok(passkey)
    }
```
```
    // Step 3: Sign a UADP token (called before every data request)
    pub async fn sign_uadp_token(&self, service_domain: &str,
        scopes: Vec<String>, challenge: Vec<u8>) -> Result<UadpToken, Error> {
        let passkeys = self.keystore.load_passkeys(service_domain).await?;
        let (rcr, auth_state) = self.webauthn
            .start_passkey_authentication(&passkeys)?;
        // OS biometric prompt happens HERE — blocks until user confirms
        // The private key signs inside the Secure Enclave / TPM
        // We receive an assertion — never the private key itself
        let auth_result = self.webauthn
            .finish_passkey_authentication(&authenticate_response, &auth_state)?;
        Ok(UadpToken {
            service: service_domain.to_string(),
            scopes,
            signature: auth_result.counter().to_string(),
            issued_at: now_unix(),
            expires_at: now_unix() + 900, // 15 min for banking, 1hr default
        })
    }
}
```

## 10.  UADP Client — Fetch Flow (design sketch)


Simplified. The scraping branch is a design target: there is no `adapters/` directory in the repo yet.


UADP Client — fetch flow (simplified)

```
// crates/uadp-client/src/client.rs
```
```
pub struct UadpClient {
    http: reqwest::Client,
    manifest_cache: ManifestCache,
    identity: Arc<IdentityBroker>,
}
```
```
impl UadpClient {
```
```
    // Main entry: agent calls this with an action + params
    pub async fn execute(&self, service: &str, action: &str,
        params: Value) -> Result<UadpResponse, Error> {
```
```
        // 1. Load manifest (from cache or fetch /.well-known/uadp.json)
        let manifest = self.manifest_cache.get_or_fetch(service).await?;
```
```
        // 2. Check if this is a native UADP service or scraping fallback
        if manifest.is_native_uadp() {
            self.fetch_native(service, action, params, &manifest).await
        } else {
            self.fetch_scraping(service, action, params).await
        }
    }
```
```
    async fn fetch_native(&self, service: &str, action: &str,
        params: Value, manifest: &Manifest) -> Result<UadpResponse, Error> {
```
```
        // Get required scopes for this action
        let scopes = manifest.scopes_for_action(action)?;
```
```
        // Request challenge from service
        let challenge = self.http
            .get(manifest.challenge_endpoint())
            .send().await?.json::<Challenge>().await?;
```
```
        // Sign UADP token (triggers biometric if elevated scope)
        let token = self.identity
            .sign_uadp_token(service, scopes, challenge.bytes).await?;
```
```
        // Call the UADP endpoint with signed token
        let endpoint = manifest.endpoint_for_action(action)?;
        let response = self.http
            .post(endpoint)
            .header("Authorization", format!("UADP {}", token.serialize()))
            .json(&params)
            .send().await?
            .json::<UadpResponse>().await?;
```
```
        Ok(response)
    }
```
```
    async fn fetch_scraping(&self, service: &str, action: &str,
        params: Value) -> Result<UadpResponse, Error> {
        // Load adapter YAML rules for this service
        // Navigate headless webview to the right URL
        // Extract structured data matching UADP schema types
        // Return as if it were a native UADP response
        todo!("Scraping adapter — Phase 1 demo")
    }
}
```

## 11.  Agent Runtime — TypeScript Side (design sketch)


The snippet below is a React-style sketch from the first design and does not exist in the tree. The real desktop agent flow is `apps/desktop/src/hooks/useAgent.ts` with the Solid stores in `apps/desktop/src/store/` (`chat.ts`, `agent-status.ts`), and the LLM loop is in `packages/astral-gateway` (see `docs/Astral_Agentic_Models.md`).


Agent hook — TypeScript IPC layer

```
// (historical sketch; not the current useAgent.ts)
```
```
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../store';
```
```
export function useAgent() {
  const { addMessage, activeServices, userPreferences } = useStore();
```
```
  async function send(userMessage: string) {
    addMessage({ role: 'user', content: userMessage });
```
```
    // Send to Rust agent runtime via Tauri IPC
    const response = await invoke<AgentResponse>('agent_process', {
      message: userMessage,
      context: {
        activeServices,           // which services user is connected to
        userPreferences,          // their layout, language, audio prefs
        conversationHistory,      // last N messages for context
      }
    });
```
```
    // Response can be:
    //   { type: 'text', content: string }            — agent reply
    //   { type: 'uadp_data', items: UadpObject[] }   — data to render
    //   { type: 'action_request', action, params }   — needs confirmation
    //   { type: 'audio', text: string }              — read this aloud
```
```
    addMessage({ role: 'assistant', content: response });
  }
```
```
  return { send };
}
```

## Acceso del escritorio al gateway

El gateway no atiende a quien solo conozca su URL: cada ruta que cuesta dinero o
hace de proxy exige que la petición venga de una instalación de Astral. El
contrato de red (`astral-gw/2`) lo comparten el gateway, Sentinel y el escritorio:

- **Cadena canónica**: seis campos separados por LF: la etiqueta del servicio
  (`astral-gw/2` para el gateway, `astral-sentinel/2` para Sentinel: la misma clave
  de app firma a ambos y la etiqueta impide que una firma de uno valga en el otro),
  método en mayúsculas, ruta y query tal como se envían, `unix_ms`, SHA-256 hex del
  cuerpo y el id de instalación (vacío al inscribirse y con Sentinel).
- **`X-Gateway-Sig`**: `v2.<kid>.<unix_ms>.<hex HMAC-SHA256(clave de app, canónica)>`.
  Prueba que el cliente es una compilación de Astral.
- **`X-Astral-Install-Sig`**: `v1.<unix_ms>.<base64url Ed25519(canónica)>`. Prueba
  que el cliente tiene la clave privada de esa instalación.
- **`X-Astral-Install`**: el token que emite el gateway al inscribir la instalación.
- Frescura de 120 s: fuera de ella el gateway responde `bad_signature` /
  `clock_skew` con su hora y el cliente reintenta una vez con ese desfase. El
  desfase se acepta solo hasta ±24 h; más allá se ignora y se registra un aviso.

En el escritorio (`apps/desktop/src-tauri/src/gateway_auth/`):

| Pieza | Qué hace |
|---|---|
| `appkey.rs` + `build.rs` | La clave de app sale de `ASTRAL_GATEWAY_APP_KEY` / `_KID` en tiempo de compilación, enmascarada en `OUT_DIR`. Sin las variables, la compilación funciona y no se envía `X-Gateway-Sig`. En builds de depuración se aceptan los mismos nombres del entorno. `ASTRAL_GATEWAY_REQUIRE_KEY=1` convierte la ausencia en error (lo fija el release). |
| `sign.rs` | Cadena canónica y las dos firmas. Reproducen `src/gateway_auth/vectors.json` byte a byte. |
| `mod.rs` | La clave Ed25519 por instalación (llavero, ámbito `session`, `install_key`, junto a `install_id`, `install_token`, `install_renew_after`), la inscripción en la primera llamada (un solo vuelo), el refresco al pasar `renew_after`, el reintento único ante `install_invalid`/`install_required` con `retry:"enrol"`, el alto ante `retry:"never"` y la memoria en proceso si el llavero no responde. |
| `commands/gateway.rs` | Tres comandos IPC solo para la ventana principal: `gateway_auth_headers`, `gateway_auth_invalidate`, `gateway_auth_clock`. Devuelven cabeceras y estado, nunca la clave de app ni la privada. `gateway_sign` ya no existe. `gateway_auth_clock` no recibe ninguna hora: Rust lee la del gateway (cabecera `Date` de `GET /health`), como mucho una vez cada 30 s, para que una página no pueda fechar firmas en el futuro. `gateway_auth_headers` devuelve error, y ninguna cabecera, si la instalación no tiene credencial (nunca una firma de app sin instalación), y rechaza `/v1/install/` y `/v1/auth/`. Un `"never"` pedido desde el webview solo vale en memoria hasta el siguiente arranque. |

Todas las llamadas de Rust al gateway (`agent_runtime/mind.rs`: `/v1/llm`,
`/v1/chat`, `/v1/web/search`, `/v1/mark/resolve`) y las tres de Sentinel
(`/auth/challenge`, `/auth/verify`, `/auth/register`, solo prueba de app) pasan
por ese único firmante. El webview pide las cabeceras de cada petición con
`gateway_auth_headers(method, path, body)`; la ruta debe empezar por `/v1/`.

`secret_set` y `secret_delete` rechazan las entradas del firmante en el llavero
(`install_key`, `install_id`, `install_token`, `install_renew_after`), igual que
`__index`: una página no puede plantar ni borrar la clave de la instalación.

La clave de app y su rotación: `RELEASE.md`, «La clave de app del gateway».

## 12.  CI/CD and tests


Workflows live in `.github/workflows/`: `ci.yml` (pull request, push to `main`, weekly Windows run, manual dispatch; en PR, macOS y Windows solo con etiqueta), `release.yml` (on a `v*` tag), and `deploy-*.yml`.


`ci.yml` jobs (cada uno solo cuando lo piden las rutas cambiadas, ver más abajo): `changes`, `gitleaks`, `test-rust` (clippy and `cargo test --all`), `check-rust-platforms` (`cargo check` and clippy on Windows and macOS, solo bajo petición en PR, `cargo test -p astral-mcp -p astral-test` and `-p astral-desktop`), `test-ts` (`pnpm type-check`, `pnpm test`, mock-plugin conformance), `test-gateway` (`bun test`), `build-landing`, plus the `astral-test` saved-test run against DevLab and the desktop e2e job.


### CI: qué corre y cuándo

GitHub Actions factura el repo privado con multiplicadores (Linux x1, Windows x2, macOS x10), así que `ci.yml` no ejecuta toda la matriz en cada evento. En un PR solo corre Linux: las comprobaciones de macOS las hace el hook pre-push en el Mac de quien empuja, y macOS y Windows entran en CI únicamente si el PR lleva la etiqueta `ci: macos` o `ci: windows` (#95). Un job inicial, `changes`, clasifica las rutas modificadas con `scripts/ci/plan.sh` (git puro, sin acciones de terceros) y cada job se salta con un `if` a nivel de job. No hay `paths:` a nivel de workflow en `ci.yml`: un job saltado figura como «skipped», que cuenta como correcto si algún día se exige como check obligatorio.

Grupos de rutas:

| Grupo | Rutas | Activa |
| --- | --- | --- |
| `rust` | `crates/**`, `apps/*/src-tauri/**`, `Cargo.*`, `xtask/**`, `rust-toolchain*`, `integrations/agents-md/**` (lo embebe y prueba astral-mcp), `tools/devlab/**`, `tools/mock-plugins/**`, `.github/release-manifest.example.json` | `test-rust` (Linux), `check-rust` (macOS, con la etiqueta `ci: macos`) |
| `ts` | `apps/desktop/src/**`, `packages/**` salvo gateway y sentinel, `integrations/**`, `scripts/**/*.mjs`, configuración TS de la raíz (vitest raíz los recoge) | `test-ts` |
| `gateway` | `packages/astral-gateway/**`, `packages/astral-sentinel/**`, `packages/uadp-core/**` (el gateway depende de él) | `test-gateway`, y el paso de interop de `test-rust` |
| `landing` | `apps/landing/**`, `packages/astral-ui/**` | `build-landing` (y `test-ts`, por el type-check) |
| `e2e` | `crates/astral-mcp/**`, `crates/astral-test/**`, `crates/identity-broker/**`, `apps/desktop/src-tauri/src/**`, `capabilities/**`, `examples/**`, `tools/devlab/**`, `scripts/ci/**` | `e2e-runner` y `desktop-e2e` (Linux; macOS con la etiqueta `ci: macos`) |

Un cambio en `.github/workflows/**`, `Cargo.lock`, `scripts/ci/plan.sh` o `scripts/prepush.sh` activa todos los grupos. Windows no tiene grupo de rutas: solo entra con la etiqueta `ci: windows`, el lunes programado o un dispatch con `windows: true`. Solo `docs/**` y los `*.md` de la raíz cuentan como documentación: un `.md` bajo `crates/`, `apps/`, `integrations/`, `packages/`, `tools/` o `scripts/` nunca es «solo docs». Un cambio solo de documentación, o de archivos fuera de todo grupo, ejecuta únicamente `gitleaks`.

El job agregado `ci-ok` (`if: always()`, depende de todos los demás) falla si algún job falló o se canceló (también si falla `changes`) y pasa si solo hubo jobs saltados. Es el check que habría que exigir si algún día se activa la protección de rama; hoy `main` no tiene ninguna.

| Evento | Linux | macOS | Windows |
| --- | --- | --- | --- |
| Pull request (`opened`, `synchronize`, `reopened`) | `gitleaks` y los jobs que pidan las rutas | solo con la etiqueta `ci: macos` | solo con la etiqueta `ci: windows` |
| PR, al añadir `ci: macos` o `ci: windows` (`labeled`) | el plan completo, como un push: `gitleaks` y los jobs de las rutas | con `ci: macos` | con `ci: windows` |
| PR, al añadir cualquier otra etiqueta | nada (su `ci-ok` se llama `ci-ok (label event)`) | no | no |
| Push a `main` | `gitleaks` y los jobs que pidan las rutas del rango `before..after` | nunca | nunca |
| Programado (lunes 04:17 UTC) | no | no | los tramos de Windows |
| `workflow_dispatch` | todo | todo | con `windows: true` |
| Hook pre-push local | clippy, `cargo test`, TS, gateway, landing; e2e si hay pantalla | todo lo anterior más el `cargo check` del tramo de macOS y los e2e | no |

#### Pedir macOS o Windows en un PR

Los nombres exactos son `ci: macos` y `ci: windows` (con espacio tras los dos puntos; CI las compara sin distinguir mayúsculas). Añadir la etiqueta al PR lanza el plan completo sobre el último commit, como un push, con esa plataforma incluida (Linux se repite); con la etiqueta puesta, cada push posterior también la ejecuta. Por línea de comandos: `gh pr edit <n> --add-label "ci: macos"`. `windows-bundle-check.yml` (MSI y NSIS) también corre en un PR solo con `ci: windows`. Una etiqueta de CI comparte el grupo de concurrencia del PR: un push posterior la cancela, y ella cancela el run anterior del mismo commit. Una etiqueta cualquiera (`bug`) va en su propio grupo, no cancela nada y su check no oculta el `ci-ok` real; en `windows-bundle-check.yml` ocurre igual.

Riesgo: si se empuja con `git push --no-verify`, o desde una máquina que no es un Mac (Linux: el hook solo ejecuta los e2e con `DISPLAY` o `xvfb-run`), macOS queda sin probar hasta que alguien ponga la etiqueta `ci: macos` o llegue la release (`release.yml` compila macOS). Lo mismo para Windows, que además sigue sin verificarse en una máquina real (#34). Ante un cambio de código específico de macOS (`cfg(target_os = "macos")`, `devmcp/engine/mac.rs`) o de Windows (`cfg(windows)`, CDP, WebView2, `tauri.conf.json`) conviene poner la etiqueta correspondiente: ya no se deduce de las rutas.

Los tramos de Windows siguen siendo informativos (`continue-on-error`, #34). La comprobación de instaladores de Windows (MSI y NSIS en `windows-latest`) es otro workflow, `windows-bundle-check.yml`, que en un PR solo corre con la etiqueta `ci: windows`; `release-dry-run.yml` no construye Windows. Ejecutar los tramos de Windows de `ci.yml` a mano:

```bash
gh workflow run ci.yml -f windows=true
```

`release-dry-run.yml` corre solo en PR que tocan archivos de release (manifiestos y `**/package.json` de los paquetes que dependen de `@tauri-apps/*`, `Cargo.lock`, `tauri*.conf.json`, `xtask/**`, `CHANGELOG.md`, `release*.yml` y los scripts que comparte con `release.yml`) y a demanda; ya no corre en cada push a `main`. Los `deploy-*.yml` usan un grupo de concurrencia por workflow con `cancel-in-progress: false`: un despliegue por SSH nunca se cancela a medias, los siguientes esperan en cola. En `ci.yml` solo se cancelan las ejecuciones de PR superadas: el resto de eventos usa el id de ejecución como grupo, así que las de `main` nunca se cancelan y cada rango se escanea con gitleaks.

La caché de Rust (`Swatinem/rust-cache`) solo se guarda desde `main` en los jobs Linux y Windows: cada PR guardaría su propia copia, ilegible para otras ramas, y desalojaría la de `main` del límite de 10 GB. macOS no corre en `main`, así que sigue guardando desde los PR que lo piden.

#### Hook pre-push local

`scripts/prepush.sh` ejecuta solo las comprobaciones de lo que cambia el push (contra el upstream, o contra `origin/main` si no hay), en paralelo y cortando al primer fallo; al final imprime el tiempo total. Usa el mismo clasificador que CI (`scripts/ci/plan.sh`):

- siempre: `gitleaks` sobre los commits del push (avisa si no está instalado);
- Rust: el clippy exacto de CI, `cargo check --workspace --all-targets` (el primer paso del tramo de macOS) y `cargo test -p <crates modificados>` (CI ejecuta `--all`; `Cargo.lock` o `Cargo.toml` raíz también lo hacen aquí). En macOS añade `astral-mcp`, `astral-test` y `astral-desktop` a los tests, como el tramo de macOS de CI. No ejecuta `cargo fmt`: CI no lo comprueba;
- e2e (si cambia el grupo `e2e`): `astral-test` contra DevLab (`scripts/ci/astral-test-e2e.sh`, necesita Chrome; sin él se avisa y se salta ese tramo) y `collections_e2e` (`scripts/ci/desktop-e2e.sh`), los mismos pasos que `e2e-runner` y `desktop-e2e`. Se lanzan cuando termina bien el job de Rust: comparten `target/` y cargo los serializaría por su cerrojo de todos modos, y un e2e sobre código que no pasa clippy o los tests es tiempo perdido. Usan un `HOME` temporal y un `ASTRAL_DEV_DIR` corto (nunca escriben en el `~/Library/Application Support/astral` real) y un DevLab en un puerto libre, no en el 4555, para no tocar un DevLab que ya esté corriendo. En Linux solo corren con `DISPLAY` o `xvfb-run`; si no, avisa y los salta. No verificado en Linux ni en Windows;
- TypeScript: `pnpm type-check` y `vitest related` (config raíz y config Solid), o la suite completa si cambia `package.json`, el lockfile o `vitest.config.ts`;
- gateway: `bun test` en `packages/astral-gateway`;
- landing: `pnpm --filter @astral/landing build`.

Nunca lee secretos (`Demo1234!`, la contraseña pública de DevLab, se pasa como en CI). Tiempos medidos en un Mac: ~1 min si solo cambia Rust sin e2e (caché caliente); con los e2e, unos 6 min (349 s) en frío y 157 s solo el e2e con la caché caliente (compilación de `astral-test` en release incluida; en la última medición, 90 s). Los e2e abren una ventana real de Tauri. Si el e2e falla, sus informes quedan en `target/prepush-e2e/<fecha>/` (`target/` está en `.gitignore`) y se imprime la ruta. Cada job corre en su propio grupo de procesos, que se mata entero al fallar o con Ctrl-C. Una sola vía para saltarlo: `git push --no-verify`.

Se instala solo con `pnpm install`: el script `prepare` ejecuta `git config core.hooksPath .githooks`, y `.githooks/pre-push` (versionado) llama al script. Sin dependencias ni binarios aparte; la lógica vive en el script. Ojo: `core.hooksPath` queda en la configuración compartida del clon, así que afecta a todos sus worktrees; un checkout de un commit anterior a este cambio simplemente no tiene hook. Para probarlo sin empujar: `scripts/prepush.sh` (rango upstream..HEAD) o `scripts/prepush.sh --base <sha> --head <sha>`.

Tests by layer:


| What | Command |
| --- | --- |
| Rust | `cargo test --all` |
| TypeScript pure logic | `pnpm test` (Vitest, root config: no Solid plugin, so no component mounting) |
| Solid components (`*.client-spec.tsx`) | `npx vitest run --config apps/desktop/vitest.solid.config.ts` (not run by CI) |
| Gateway and sentinel | `cd packages/astral-gateway && bun test` |
| Saved tests, headless | `astral-test` (`docs/Astral_Test_Runner.md`; CI script `scripts/ci/astral-test-e2e.sh`) |
| Desktop MCP end-to-end | examples in `apps/desktop/src-tauri/examples/`, run by `scripts/ci/desktop-e2e.sh` |
| DevLab | `node --test tools/devlab/test/*.test.mjs` |


Releases: see `RELEASE.md`. Installers are built for macOS, Linux and Windows and uploaded to Cloudflare R2. Windows has no runtime environment for verification (#34).


## 13.  Phase 1 — Demo Milestones (historical plan)


This is the original plan. Current status is in `docs/TASKS.md` and `CHANGELOG.md`. M4 and M7 (scraping adapters) are not built.


The goal of Phase 1 is a working demo: one user, two services (Twitter + one bank), scraping layer, passkey auth, agent interface with text and audio.


| Milestone | What to build | Est. effort |
| --- | --- | --- |
| M1 — Shell | Tauri app opens. Solid UI renders. Tauri IPC works. Basic chat window visible. | 1 week |
| M2 — Identity | Passkey registration and sign-in working on macOS + Windows. UADP token generated and logged. | 1-2 weeks |
| M3 — Manifest | App fetches /.well-known/uadp.json (mock server). Parses ai_hints. Logs capabilities. | 3 days |
| M4 — Scraping | Twitter scraping adapter: user says 'show my feed', adapter returns uadp:post list. | 1-2 weeks |
| M5 — Render | uadp:post renders in UI. uadp:transaction renders in UI. Unknown types show label fallback. | 1 week |
| M6 — Agent | User types 'what's in my feed', agent calls action, renders result, speaks it aloud. | 1-2 weeks |
| M7 — Bank adapter | One bank scraping adapter: balance + recent transactions shown via agent. | 1-2 weeks |
| M8 — Demo video | Record 3-minute demo. Clean UI. Two services. Voice in, voice out. Passkey login. | 3 days |


— End of Astral Repository Guide (revised for v0.2.x) —
