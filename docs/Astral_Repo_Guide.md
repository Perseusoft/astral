# Astral Repo Guide


Astral


Agentic Browser


Repository Setup, Architecture & Development Guide  —  v0.1


Tauri 2  ·  Rust  ·  React  ·  TypeScript  ·  Windows · macOS · Linux · Android · iOS


## 1.  Stack Decision — Why Not a Chromium Fork


The first question when building a browser: do we fork Chromium, like Brave, Arc, or Opera did? For Astral, the answer is no — and the reason is architectural, not a limitation.


| Option | What it means | Why it doesn't fit Astral |
| --- | --- | --- |
| Fork Chromium | Clone Google's 35M-line C++ codebase and modify it | Requires 50+ engineers to maintain upstream merges. Build times of 6-8 hours. Months before first working prototype. Astral is not a browser — it is a window. |
| Electron | Node.js + bundled Chromium instance | Ships a full copy of Chromium per install (~150MB). High RAM. Great ecosystem but wrong size for Astral's model. |
| Tauri 2  ✓ | Rust backend + system native webview + any JS frontend | Ships at ~5-10MB. Uses OS webview (WebKit on Apple, WebView2 on Windows, Blink on Linux). Supports all 5 targets from one codebase. Rust is ideal for passkey/crypto layer. |
| Flutter | Dart + own rendering engine | Great for mobile-first. But Astral's UI is web-component-heavy and the team will write React. Dart adds language overhead. |


Astral is not a browser. It is an AI agent with a rendering window. The webview renders UADP-generated UI components, not arbitrary web pages. This distinction changes everything about the architecture — we do not need Chromium's full engine, we need a fast, secure shell.


## 2.  Technology Stack


| Layer | Technology | Language | Why |
| --- | --- | --- | --- |
| Shell / OS bridge | Tauri 2.x | Rust | Handles window, OS APIs, passkey/WebAuthn, file system, IPC. Memory-safe. Compiles native on all targets. |
| Identity Broker | Tauri + passkey-rs | Rust | WebAuthn assertions, key storage, UADP token signing. The private key never leaves this layer. |
| UADP Client | Custom Rust crate | Rust | HTTP client for UADP endpoints. Token injection. Response normalization. Scraping adapter. |
| AI Agent Runtime | Anthropic API / local | Rust + TypeScript | Calls LLM APIs. Manages context. Interprets user intent. Calls UADP actions. |
| Render Engine | React 19 + Vite | TypeScript | Renders UADP+JSON into UI components. User-configurable layouts. No third-party HTML. |
| Audio Layer | Tauri audio plugin | Rust + TypeScript | Text-to-speech output. Speech-to-text input. Wake word detection. |
| State Management | Zustand | TypeScript | Lightweight. Works perfectly with Tauri's event IPC model. |
| Styling | Tailwind CSS 4 | CSS | Utility-first. Dark mode native. Consistent across platforms. |
| Database (local) | SQLite via sqlx | Rust | Stores user preferences, cached manifests, session history. Local only by default. |
| Testing | Vitest + Playwright + cargo test | TS + Rust | Unit, integration, and E2E across all platforms. |


## 3.  Platform Support Matrix


| Platform | Webview engine | Passkey backend | Tauri target | App store |
| --- | --- | --- | --- | --- |
| Windows 10/11 | WebView2 (Chromium-based, pre-installed Win11) | Windows Hello (TPM 2.0) | x86_64-pc-windows-msvc | Microsoft Store / direct .msi |
| macOS 12+ | WKWebView (WebKit, system) | Secure Enclave (Touch/Face ID) | x86_64 + aarch64-apple-darwin | Mac App Store / .dmg |
| Linux (Ubuntu, Fedora, Arch) | WebKitGTK (Blink-based) | libfido2 / YubiKey / TPM | x86_64-unknown-linux-gnu | Flatpak + AppImage + .deb/.rpm |
| Android 9+ | System WebView (Chromium-based) | BiometricPrompt (StrongBox) | aarch64-linux-android | Google Play / APK sideload |
| iOS 16+ | WKWebView (WebKit) | Secure Enclave (Face/Touch ID) | aarch64-apple-ios | App Store |


WebView2 is pre-installed on Windows 11 and automatically installed on Windows 10 via Windows Update. On Linux, WebKitGTK is a system dependency (apt install libwebkit2gtk-4.1-dev). On Android and iOS, the system webview is always available. No Chromium bundling needed.


## 4.  Repository Structure


Astral uses a monorepo layout. All packages live in one Git repository. Shared types and utilities are published as internal crates (Rust) and packages (TypeScript).


Full repository structure

```
astral/
├── apps/
│   ├── desktop/                    # Tauri app — Windows, macOS, Linux
│   │   ├── src-tauri/              # Rust: Tauri commands, OS bridge, build config
│   │   │   ├── src/
│   │   │   │   ├── main.rs         # Tauri entry point
│   │   │   │   ├── commands/       # IPC commands exposed to frontend
│   │   │   │   ├── identity/       # Identity Broker (passkeys, token signing)
│   │   │   │   ├── uadp/           # UADP client (fetch, scraping adapter)
│   │   │   │   ├── agent/          # AI agent runtime (LLM calls, intent)
│   │   │   │   └── db/             # SQLite via sqlx (local state)
│   │   │   ├── tauri.conf.json     # App config, permissions, window settings
│   │   │   └── Cargo.toml
│   │   ├── src/                    # React frontend (desktop)
│   │   │   ├── main.tsx            # React entry
│   │   │   ├── App.tsx             # Root component, router
│   │   │   ├── components/         # Shared UI components
│   │   │   │   ├── chat/           # Agent chat interface
│   │   │   │   ├── renderer/       # UADP component renderer
│   │   │   │   ├── audio/          # Voice input/output controls
│   │   │   │   └── layout/         # User-configurable layout engine
│   │   │   ├── hooks/              # React hooks (useAgent, useUADP, usePasskey)
│   │   │   ├── store/              # Zustand state slices
│   │   │   └── lib/                # Tauri IPC wrappers, typed invoke()
│   │   ├── package.json
│   │   └── vite.config.ts
│   │
│   └── mobile/                     # Tauri mobile app — Android + iOS
│       ├── src-tauri/              # Rust: mobile-specific Tauri config
│       │   ├── gen/android/        # Android project (auto-generated by Tauri)
│       │   ├── gen/apple/          # Xcode project (auto-generated by Tauri)
│       │   └── src/
│       │       ├── lib.rs          # Mobile entry point
│       │       └── mobile.rs       # Mobile-specific OS APIs
│       └── src/                    # React frontend (mobile — shared 90% with desktop)
│           ├── main.tsx
│           └── components/
│               └── mobile/         # Mobile-specific layout overrides
│
├── packages/
│   ├── uadp-core/                  # Shared TypeScript: UADP types, schema registry
│   │   ├── src/
│   │   │   ├── types.ts            # All UADP schema types (uadp:post, uadp:transaction...)
│   │   │   ├── manifest.ts         # Autodiscovery manifest parser + validator
│   │   │   ├── ai-hints.ts         # AI hints parser and version checker
│   │   │   └── actions.ts          # Action definitions and scope validator
│   │   └── package.json
│   │
│   ├── uadp-renderer/              # React component library for UADP types
│   │   ├── src/
│   │   │   ├── components/         # One component per schema type
│   │   │   │   ├── Post.tsx        # Renders uadp:post
│   │   │   │   ├── Transaction.tsx # Renders uadp:transaction
│   │   │   │   ├── Product.tsx     # Renders uadp:product
│   │   │   │   ├── Article.tsx     # Renders uadp:article
│   │   │   │   └── Unknown.tsx     # Fallback: renders label + raw ext
│   │   │   └── index.ts            # Auto-dispatches type → component
│   │   └── package.json
│   │
│   └── astral-ui/                  # Design system: tokens, primitives
│       ├── src/
│       │   ├── tokens.ts           # Colors, spacing, typography
│       │   └── primitives/         # Button, Input, Card, etc.
│       └── package.json
│
├── crates/                         # Rust shared crates
│   ├── uadp-client/                # Core UADP HTTP client (shared desktop+mobile)
│   ├── prism/                      # HTML → typed, marked UADP objects (JSON-LD / OpenGraph / structure), rayon-parallel
│   ├── prism-service/              # prism as a service: fetch (shared SSRF guard) + derive + Valkey shared cache, behind gateway /v1/prism/refract
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── client.rs           # HTTP client, token injection
│   │   │   ├── manifest.rs         # Manifest fetch + parse
│   │   │   ├── token.rs            # UADP token builder
│   │   │   └── scraping.rs         # Scraping adapter (pre-adoption fallback)
│   │   └── Cargo.toml
│   │
│   ├── identity-broker/            # WebAuthn / passkey implementation
│   │   ├── src/
│   │   │   ├── lib.rs
│   │   │   ├── webauthn.rs         # WebAuthn registration + assertion
│   │   │   ├── keystore.rs         # Per-platform key storage
│   │   │   ├── token.rs            # UADP token signing
│   │   │   └── platforms/
│   │   │       ├── macos.rs        # Secure Enclave via Security.framework
│   │   │       ├── windows.rs      # Windows Hello via WinRT
│   │   │       ├── linux.rs        # libfido2 / TPM2 via tpm2-tss
│   │   │       ├── android.rs      # BiometricPrompt via JNI
│   │   │       └── ios.rs          # LAContext / Secure Enclave
│   │   └── Cargo.toml
│   │
│   └── agent-runtime/              # AI agent core logic
│       ├── src/
│       │   ├── lib.rs
│       │   ├── intent.rs           # Intent detection from user message
│       │   ├── planner.rs          # Decides which UADP actions to call
│       │   ├── llm.rs              # LLM API client (Anthropic + local models)
│       │   └── context.rs          # Context window management
│       └── Cargo.toml
│
├── adapters/                       # Scraping adapters per service
│   ├── twitter.yaml                # Extraction rules for Twitter/X
│   ├── amazon.yaml                 # Extraction rules for Amazon
│   ├── allegro.yaml                # Extraction rules for Allegro
│   └── README.md                   # How to write a new adapter
│
├── docs/
│   ├── UADP_Architecture_v0.1.docx
│   ├── UADP_Schema_Registry_v0.1.docx
│   ├── UADP_Flexibility_v0.1.docx
│   └── Astral_Repo_Guide_v0.1.docx  ← this document
│
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                  # Build + test on all platforms
│   │   ├── release.yml             # Build installers for all targets
│   │   └── adapters.yml            # Validate adapter YAML files
│   └── CODEOWNERS
│
├── Cargo.toml                      # Workspace root (all Rust crates)
├── package.json                    # Workspace root (all TS packages, pnpm)
├── pnpm-workspace.yaml
└── README.md
```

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
#   - React changes: instant (Vite HMR)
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
| webauthn-rs | 0.5.x | WebAuthn library — passkey registration and assertion |
| passkey-rs | 0.2.x | Higher-level passkey abstraction over webauthn-rs |
| reqwest | 0.12.x | HTTP client for LLM API calls (Anthropic) |
| serde + serde_json | 1.x | JSON serialization for UADP responses |
| sqlx | 0.8.x | Async SQLite — type-safe queries, migrations |
| tokio | 1.x | Async runtime — all UADP requests are async |
| scraper | 0.20.x | HTML parsing for scraping adapter |
| keyring | 3.x | OS keychain access — fallback key storage |
| ring | 0.17.x | Cryptography — token signing, HMAC |


## 8.  Key TypeScript / React Packages


| Package | Version | Purpose |
| --- | --- | --- |
| react | 19.x | UI framework |
| vite | 6.x | Dev server + bundler (replaces webpack, much faster) |
| @tauri-apps/api | 2.x | TypeScript bindings for all Tauri Rust commands |
| @tauri-apps/plugin-http | 2.x | HTTP plugin TS bindings |
| zustand | 5.x | State management — simple, no boilerplate |
| tailwindcss | 4.x | Utility CSS — consistent design across platforms |
| @tanstack/react-query | 5.x | Data fetching, caching, background refresh for UADP data |
| react-router-dom | 7.x | Navigation between service views |
| zod | 3.x | Runtime schema validation for UADP responses |
| date-fns | 4.x | Date formatting (respects locale from ai_hints) |
| fuse.js | 7.x | Client-side fuzzy search for local data |
| @radix-ui/react-* | 2.x | Headless accessible UI primitives |
| vitest | 2.x | Unit testing — fast, Vite-native |
| @playwright/test | 1.4x | E2E testing across all desktop platforms |


## 9.  Identity Broker — Passkey Implementation


The Identity Broker is the most security-critical component. It lives entirely in Rust and is never exposed to the JavaScript/React layer directly. The frontend calls it via typed Tauri commands (IPC). The private key never crosses the IPC boundary.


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

## 10.  UADP Client — Fetch Flow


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

## 11.  Agent Runtime — TypeScript Side


Agent hook — TypeScript IPC layer

```
// apps/desktop/src/hooks/useAgent.ts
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

## 12.  CI/CD — GitHub Actions


Every push to main triggers builds for all platforms. Releases are created automatically when a version tag is pushed.


CI workflow

```
# .github/workflows/ci.yml
```
```
name: CI
on: [push, pull_request]
```
```
jobs:
  test-rust:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - run: cargo test --all
```
```
```
  # #34: Windows y macOS solo compilaban en release.yml. Este job hace
  # `cargo check --workspace --all-targets` y clippy (mismas exclusiones que
  # en Linux) en windows-latest y macos-latest, con caché por SO. Los tests
  # siguen corriendo solo en Linux; los que necesitan socket Unix o AppKit
  # están acotados con cfg en el código.
  check-rust-platforms:
    strategy:
      matrix:
        os: [windows-latest, macos-latest]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - uses: Swatinem/rust-cache@v2
      - run: cargo check --workspace --all-targets
      - run: cargo clippy --workspace -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names
```
```
  test-ts:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - run: pnpm install && pnpm test
```
```
  build-desktop:
    strategy:
      matrix:
        os: [ubuntu-latest, windows-latest, macos-latest]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - uses: pnpm/action-setup@v4
      - run: pnpm install
      - name: Install Linux deps
        if: matrix.os == 'ubuntu-latest'
        run: sudo apt install -y libwebkit2gtk-4.1-dev libfido2-dev
      - run: cd apps/desktop && cargo tauri build
      - uses: actions/upload-artifact@v4
        with:
          name: astral-${{ matrix.os }}
          path: apps/desktop/src-tauri/target/release/bundle/
```

## 13.  Phase 1 — Demo Milestones


The goal of Phase 1 is a working demo: one user, two services (Twitter + one bank), scraping layer, passkey auth, agent interface with text and audio.


| Milestone | What to build | Est. effort |
| --- | --- | --- |
| M1 — Shell | Tauri app opens. React UI renders. Tauri IPC works. Basic chat window visible. | 1 week |
| M2 — Identity | Passkey registration and sign-in working on macOS + Windows. UADP token generated and logged. | 1-2 weeks |
| M3 — Manifest | App fetches /.well-known/uadp.json (mock server). Parses ai_hints. Logs capabilities. | 3 days |
| M4 — Scraping | Twitter scraping adapter: user says 'show my feed', adapter returns uadp:post list. | 1-2 weeks |
| M5 — Render | uadp:post renders in UI. uadp:transaction renders in UI. Unknown types show label fallback. | 1 week |
| M6 — Agent | User types 'what's in my feed', agent calls action, renders result, speaks it aloud. | 1-2 weeks |
| M7 — Bank adapter | One bank scraping adapter: balance + recent transactions shown via agent. | 1-2 weeks |
| M8 — Demo video | Record 3-minute demo. Clean UI. Two services. Voice in, voice out. Passkey login. | 3 days |


— End of Astral Repository Guide v0.1 —
