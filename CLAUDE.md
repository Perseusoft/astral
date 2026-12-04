# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Astral is an AI-agent-driven browser — not a traditional web browser. It uses UADP (Universal Agentic Data Protocol) to let AI agents access user data via structured JSON instead of rendering HTML. The webview renders UADP-generated UI components, not arbitrary web pages.

**Language convention**: Documentation is in Spanish, all code and commit messages are in English.

## Working Rules (MANDATORY, every session and every subagent)

- **Work in this checkout, on a branch. Never create git worktrees** (no `git worktree add`, no `isolation: "worktree"` for agents). The owner decided this on 26 Nov 2026: each worktree carried its own 15–50 GB build cache and kept filling the disk. How to work here:
  - One branch per batch, from `origin/main` (`git switch -c batch/... origin/main`). Commit there; never commit work on `main`.
  - Before switching branches, run `git status`. If the owner has uncommitted changes, ask before switching; never `git stash` them.
  - The owner's dev app (`cargo tauri dev`, port 1420) runs from this checkout. A branch switch makes it recompile, so tell the owner before switching.
  - Only one branch is checked out at a time, so builders run one after another, not in parallel on different branches.
- **Never push, tag, merge or publish without the owner's explicit approval** in the current conversation. Commit locally and report the branch head.
- **Language**: docs in Spanish. Code, commits, test names, test steps, reports, results and MCP output in English.
- **Track work in GitHub Issues** on `Perseusoft/astral` (no Jira/Asana). State labels: `estado: propuesto` → `estado: en rama` → `estado: hecho`. Area labels: `area: developer`, `area: release`, `area: seguridad`, `area: streaming`, `area: plugins`.
- **The repository is private.** Do not write "open source", "MIT" or similar claims in public copy (landing, README, store listings, release notes).
- **Report unverified platforms honestly.** There is no Windows runtime environment: Windows code is compiled and unit-tested in CI only (#34), and its CI jobs are `continue-on-error`. Say "not verified on Windows" instead of implying it works.
- **Never write a secret** into code, tests, configs, logs, issues or messages. Never bypass gitleaks (`.gitleaks.toml`, `.gitleaksignore`), `--no-verify`, or any hook or CI gate.
- **Desktop e2e examples need a temporary `HOME`** (and a short `ASTRAL_DEV_DIR`). Without it they write into the real `~/Library/Application Support/astral`; a debug example now refuses to start when its data directory is not under a temp dir. Examples use an in-memory secret store, never the real keychain (a temporary `HOME` does not isolate the macOS keychain). `scripts/ci/desktop-e2e.sh` sets both for `collections_e2e` and `saved_tests_e2e`; for `engine_e2e` and the others see "Saved tests and end-to-end" below.

## Orchestration Model (MANDATORY)

**Opus analyses and orchestrates. Sonnet builds. Haiku runs the mechanical work. Fable only when the owner asks.** Each agent's `model:` frontmatter sets its tier; an `Agent` call inherits it unless it passes `model:`.

| Tier | Model | Agents | Does |
|---|---|---|---|
| Orchestrator | opus | the main session | Understands the requirement, asks the owner only decision-level questions, splits the work into briefs, picks the tier per task, reviews results, reports. Never writes production code. |
| Builders | sonnet | `rust-engineer`, `typescript-pro`, `qa-tester`, `performance-engineer` | Implementation, tests and docs changes (docs go to the builder of the area they describe). |
| Runners | haiku | `scout` (read-only), `runner` | Search and inventory; running a known command and summarising its output; renames, formatting; changelog and issue bookkeeping; watching a CI run. |
| Reviewers / hard problems | opus | `code-reviewer`, `security-auditor`, `uadp-architect` (design), `ui-ux-designer`, `prompt-engineer` | Review, audit, protocol design, design critique. Also the escalation target. |
| Deep sweep | fable | `code-reviewer-fable`, `security-auditor-fable` | Only on the owner's explicit request. Never auto-selected. |

### Brief template

A cheaper model succeeds only with a precise brief. Every delegation states:

1. **Goal**: one sentence, the outcome, not the steps.
2. **Where**: the branch and the files or paths involved.
3. **Known / ruled out**: what is already established, so it is not rediscovered.
4. **Verify with**: the exact commands, copied from this file or the skill.
5. **Done when**: the acceptance check, as observable output.
6. **Do not touch**: files, branches and actions out of scope (push, tag, version bumps, switching branches, creating worktrees).
7. **Report**: what to return: changed paths, the branch head, the verify commands with their output, what was not verified.

### Rules

- **Sizing.** A Sonnet task is one coherent change that a command can verify. If the orchestrator cannot write the "Done when" check, the task is not ready to delegate: design it first (orchestrator, or `uadp-architect` for protocol).
- **Escalation.** If a builder fails the same check twice, or reports uncertainty about a design decision, re-run that task on opus: the same agent type with `model: "opus"`. No third attempt on the cheaper tier.
- **Verification gate.** "Done" is not evidence: the builder's report must include the verify commands' output. Changes to security, IPC contracts, the release pipeline or the page engines get an opus `code-reviewer` pass (and `security-auditor` for security) before the owner is told the work is finished.
- **Token discipline.** One well-briefed agent beats several. Parallelise only independent work. Lookup and bookkeeping go to `scout` or `runner`. The orchestrator does not read whole files when `scout` can return the answer.
- **Skills** run in the session's model; their implementation steps are delegated per this table. A skill's "Execution model" line names its builder.

### Fable (owner-requested only)

Fable is expensive. Use the `*-fable` agents only when the owner asks in this conversation: "Fable sweep", "limpieza con Fable", "revisión con Fable", "Fable-level analysis", or the `fable-sweep` skill (`.claude/skills/fable-sweep/SKILL.md`). Never pick them to "be thorough". They are read-only: they report, never edit, commit or push.

## Documentation

All project specs live in `docs/`. The release procedure is `RELEASE.md` at the repo root.

| File | Contents |
|------|----------|
| `docs/Astral_Repo_Guide.md` | Stack decisions, repo structure, build commands, dependency versions, CI/CD |
| `docs/UADP_Architecture.md` | Protocol design, authentication model, autodiscovery (`/.well-known/uadp.json`), data format, pagination |
| `docs/UADP_Schema_Registry.md` | 10 service categories, 52 canonical schema types (`uadp:post`, `uadp:transaction`, etc.), common actions per service |
| `docs/UADP_Flexibility.md` | Extension namespace (`ext.*`), `ai_hints` for agents, graceful degradation |
| `docs/Astral_RenderLayer.md` | ComponentConfig as serializable JSON, Solid.js engine, UserProfile sync |
| `docs/Astral_Bookmarks.md` | Local-first bookmarks: SQLite store, sync-ready model, browser/HTML import, HTML export, UI |
| `docs/Astral_Passwords.md` | Local password manager: keychain secrets, SQLite metadata, eligible tabs, capture on submit and explicit fill (macOS), future E2E sync |
| `docs/Astral_Developer.md` | Developer mode entry point: connect an MCP agent, tool groups, DevTools drawer, test runs, saved tests, performance, chat Browse mode, plugins |
| `docs/Astral_Dev_Explorer_Roadmap.md` | Developer explorer roadmap: proposals DX-01..DX-12, deliveries A-D, what already exists |
| `docs/Astral_Tests.md` | Saved tests, `.astral/config.json` and keychain credentials, page performance |
| `docs/Astral_Test_Runner.md` | `astral-test`: headless runner for saved tests in CI and locally (no bundled browser), NDJSON/JUnit output, engines, GitHub Actions |
| `docs/Astral_Integrations.md` | Editor and agent integrations: `astral-mcp setup` per client, AGENTS.md section, Claude Code plugin, VS Code / Open VSX extension |
| `docs/Astral_Plugins.md` | Local app plugins: discovery, pairing, security, plugin types, UI and agent integration |
| `docs/Astral_Plugins_SDK.md` | Plugin author guide: the `astral-plugin/1` HTTP + SSE contract, manifest, pairing, conformance |
| `docs/Astral_Agentic_Models.md` | LLM models, system prompts and the tool-calling flow in the gateway and Tauri |
| `docs/Astral_Default_Browser.md` | Astral as the OS default browser: per-OS registration, receiving links (single instance, queue), validation, settings row |
| `docs/Astral_Dual_Mode.md` | UADP mode vs Web mode (DuckDuckGo) search: architecture, toggle, desktop and gateway flows |
| `docs/Astral_MiniTV.md` | Mini TV floating player, picture-in-picture window, playback arbiter, loopback embed origin |
| `docs/Astral_Streaming_DRM.md` | Why DRM streaming services (Widevine) cannot play inside Astral |
| `docs/UADP_Channel.md` | `uadp:channel`, `playback` and `uadp:schedule_entry` (UADP_Flexibility §25) |
| `docs/astral-sentinel.md` | `astral-sentinel`: identity, account and sync service, data schema, UADP API |
| `docs/Astral_Demo_Videos.md` | Production guide for the demo videos |
| `docs/SIGNING.md` | Code-signing setup: Apple Developer, SignPath, Tauri updater keys |
| `docs/TASKS.md` | Milestone task board (M1–M11), prefix tags `[RUST]` `[TS]` `[PROTO]` `[INFRA]` `[DOC]` |
| `docs/SETUP_UBUNTU.md` | Ubuntu dev environment setup |

## Tech Stack

| Layer | Technology | Language |
|-------|-----------|----------|
| Shell / OS bridge | Tauri 2.x | Rust |
| Identity Broker | `crates/identity-broker`: OS-keychain secret storage via `keyring` (**real**, `SecretStore`); WebAuthn/passkey registration and UADP token signing (**STUB**: placeholder signature, attestation not verified, no `webauthn-rs`/`passkey-rs` dependency yet) | Rust |
| UADP Client | Custom crate (HTTP, manifests, a scraping module; no `adapters/` directory exists yet) | Rust |
| Agent Runtime | `packages/astral-gateway` (TS) — Vercel AI SDK (@ai-sdk/*), provider chain: Groq → Cerebras → Gemini → Ollama | TypeScript |
| Auth Service | `packages/astral-sentinel` — JWT issuer (HS256, 32+ char shared secret) | TypeScript |
| Render Engine | Solid.js + ComponentConfig | TypeScript |
| App Shell | Solid.js (the desktop frontend has no React) | TypeScript |
| State | Solid signals and stores (`apps/desktop/src/store/`) | TypeScript |
| Styling | Tailwind CSS 4 | CSS |
| Bundler | Vite 6 | — |
| Database | SQLite via sqlx (local only) | Rust |
| Testing | cargo test, Vitest (root config, plus `apps/desktop/vitest.solid.config.ts` for `*.client-spec.tsx` component tests), `bun test` (gateway), `astral-test` and the desktop e2e examples | Rust + TS |
| Package manager | pnpm (TS), Cargo workspaces (Rust) | — |

> **Note on architecture drift**: the original spec placed the agent runtime
> in `crates/agent-runtime` (Rust, Anthropic API). In reality the agentic
> loop and tool-calling live in `packages/astral-gateway` (TypeScript) and
> use the provider chain Groq → Cerebras → Gemini → Ollama (the table above).
> The Rust crate is a stub for future mobile-side routing. By default the
> desktop client (`apps/desktop/src-tauri`) sends LLM calls through the gateway
> and holds no gateway provider keys. With BYOK the user's own provider key is
> stored in the OS keychain and sent only to the provider the user chose, never
> to the gateway.

## Build & Run Commands

```bash
# Install JS/TS dependencies (monorepo-wide)
pnpm install

# Build all Rust crates (first build ~5 min, subsequent ~30s)
cargo build

# Run desktop app in dev mode (hot reload: Vite HMR for TS, auto-recompile for Rust ~15s)
cd apps/desktop && cargo tauri dev

# Production build (outputs .msi/.dmg/.AppImage/.deb)
cd apps/desktop && cargo tauri build

# Mobile
cd apps/mobile && cargo tauri android dev
cd apps/mobile && cargo tauri ios dev    # macOS only
```

## Testing

```bash
# Rust
cargo test --all                          # all crates
cargo test -p identity-broker             # single crate
cargo test -p uadp-client -- test_name    # single test

# Lint, exactly as CI runs it (.github/workflows/ci.yml)
cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names

# TypeScript
pnpm test:all                             # one command for the whole suite (being added; see package.json once merged)
pnpm test                                 # vitest run (excludes gateway/sentinel)
pnpm vitest run path/to/file              # single file
pnpm type-check                           # tsc --noEmit for every TS project
cd packages/astral-gateway && bun test    # gateway tests use Bun, not Vitest
node --test tools/mock-plugins/test/*.test.mjs   # plugin mock conformance
```

### Local pre-push hook

`pnpm install` sets `core.hooksPath` to `.githooks` (shared config: every worktree of the clone), whose pre-push hook runs `scripts/prepush.sh`: gitleaks on the pushed commits plus only the checks the push needs (clippy and `cargo test -p <changed crates>`, `pnpm type-check` and `vitest related`, gateway `bun test`, landing build). It never runs the desktop e2e. Skip it only with `git push --no-verify`. CI picks its jobs with the same classifier (`scripts/ci/plan.sh`); see `docs/Astral_Repo_Guide.md` section 12.

### Saved tests and end-to-end

```bash
# DevLab: the local app under test (plain Node, no dependencies)
node tools/devlab/server.mjs              # http://127.0.0.1:4555

# astral-test: headless runner for .astral/tests (docs/Astral_Test_Runner.md)
cargo build --release -p astral-test
ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!' scripts/ci/astral-test-e2e.sh target/release/astral-test

# Desktop e2e examples (apps/desktop/src-tauri/examples/*_e2e.rs): a real Tauri
# app driven over MCP through the astral-mcp bridge. Each needs a temporary HOME
# and a short ASTRAL_DEV_DIR: run bare, it writes into the real
# ~/Library/Application Support/astral. The script sets both for
# collections_e2e and saved_tests_e2e (the examples that read SAVED_TESTS_E2E_*)
# plus engine_e2e (ENGINE_E2E_*). Every example calls keep_examples_offline(),
# which switches identity-broker's SecretStore to process memory and never
# touches the OS keychain (#114). That exists only in debug builds
# (cfg(debug_assertions); release.yml greps the built app for it) and only
# examples turn it on: a shell export cannot enable it for `cargo tauri dev`.
# ASTRAL_E2E_MEMORY_SECRETS=0 opts back in to the real keychain (the Linux CI
# leg of engine_e2e); that WILL prompt on macOS, do not use it there. Credentials
# a test needs are seeded by the example (engine_e2e) or secrets.local.json.
scripts/ci/desktop-e2e.sh collections_e2e                 # macOS
xvfb-run -a scripts/ci/desktop-e2e.sh collections_e2e     # Linux

# localsvc_e2e (#172): needs DevLab on 4561 and 4562 (LOCALSVC_E2E_PORTS=4561,4562 LOCALSVC_E2E_BRIDGE=$PWD/target/debug/astral-mcp); header has the command
# The other examples (engine_e2e, devmcp_e2e, test_runs_e2e, devtools_feed_e2e, requests_e2e)
# read their own variables; the exact command is in each file's header. Build
# first, then run the binary under the temporary HOME:
node tools/devlab/server.mjs --port 4555 &
cargo build -p astral-mcp && cargo build -p astral-desktop --example engine_e2e
HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
  ENGINE_E2E_URL=http://127.0.0.1:4555 ENGINE_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
  target/debug/examples/engine_e2e
# requests_e2e (saved API requests, #173; DevLab on 4565, ports 4566 and 4567 stay unused; MCP bridge as above)
HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev REQUESTS_E2E_URL=http://127.0.0.1:4565 REQUESTS_E2E_BRIDGE=$PWD/target/debug/astral-mcp target/debug/examples/requests_e2e
```

`Demo1234!` is DevLab's seeded demo password (`tools/devlab/server.mjs`), a public fixture value, not a secret.

### Release tooling

```bash
cargo xtask preflight            # version sources agree + gitleaks
cargo xtask bump X.Y.Z --check   # dry run of the version bump
cargo xtask release-notes X.Y.Z  # that version's CHANGELOG section
```

Full procedure in `RELEASE.md`. `Cargo.lock` is committed and release builds use `--locked`. The Tauri crates and the `@tauri-apps/*` npm packages must agree in major.minor, so they are upgraded together.

## Architecture

**Monorepo** with Cargo workspaces (Rust) + pnpm workspaces (TS):

```
apps/
  desktop/          Tauri desktop app (Win/Mac/Linux)
    src-tauri/      Rust backend: commands/, agent_runtime/, bookmarks/, sentinel/,
                    devmcp/ (Developer mode: MCP host, engine/{mac,cdp,gtk,stub}.rs),
                    linux_panels.rs, examples/*_e2e.rs, tests/shipped_config.rs
    src/            Frontend: Solid.js shell (components/, store/, lib/) + UADP renderer
  mobile/           Tauri mobile (Android/iOS), shares ~90% frontend with desktop
  android/, ios/    Native apps on top of crates/mobile-core
  landing/          Public site and download page (src/data/downloads.ts)

crates/             Shared Rust crates
  identity-broker   Passkeys, OS keychain storage (SecretStore), UADP token signing
  uadp-client       HTTP client for UADP endpoints, manifests, scraping
  agent-runtime     Stub (see the architecture-drift note above)
  llm-client        OpenAI-compatible HTTP client used by BYOK
  prism             Derives typed, marked UADP objects from pages without UADP
  prism-service     Prism as a service (fetch once, cache through Valkey)
  mobile-core       Shared core for the native iOS and Android apps
  astral-mcp        Developer mode engine: MCP server (rmcp), the stdio bridge
                    binary, saved tests in a QuickJS sandbox, reports
  astral-test       Headless runner for saved tests (CI and local)
  astral-plugins    Local app plugins: discovery, pairing, loopback client

xtask/              Release tooling: cargo xtask preflight | bump | release-notes

packages/           Shared TypeScript packages
  uadp-core         UADP types, schema registry, manifest parser, ComponentConfig schema
  uadp-renderer     Solid.js component library (one per UADP schema type)
  astral-ui         Design system tokens and primitives
  astral-gateway    Agent runtime and LLM proxy (Bun)
  astral-sentinel   Identity, account and sync service (JWT issuer)
  astral-mind       Agent types and the Tauri IPC bridge used by the frontends
  uadp-anime-guide  A UADP channel for anime (catalog and schedule)

integrations/       vscode/ (extension), claude-code/ (plugin), agents-md/ (AGENTS.md section)
tools/              devlab/ (local app under test), mock-plugins/ (plugin conformance)
scripts/            gateway-contract checks; ci/ (the e2e jobs as local scripts)
```

**Data flow**: User types → desktop agent runtime (`apps/desktop/src-tauri/src/agent_runtime`, via Tauri IPC) → LLM (gateway free tier, or the user's own provider with BYOK) and UADP Client (`crates/uadp-client`, discovery through `/.well-known/uadp.json`) → UADP+JSON → Render Engine (ComponentConfig) → UI. Not wired: signing each request with a passkey token (the Identity Broker signing is a stub).

**Key design decisions**:
- Private keys never leave the device. Today this holds for BYOK keys and test credentials (OS keychain). Hardware-backed passkeys (Secure Enclave / TPM / StrongBox / libfido2) are the design target, not implemented
- ComponentConfig is serializable JSON — user-customizable via voice, syncs across devices
- Non-UADP services: `crates/prism` derives typed UADP objects from ordinary pages; YAML scraping adapters (`adapters/`) are planned and do not exist in the tree
- UADP autodiscovery via `/.well-known/uadp.json` manifests
- Every UADP object has guaranteed base fields (`uadp_type`, `id`, `ts`, `label`, `ext`) plus service extensions in `ext.*`

## Tauri IPC Pattern

All Rust↔Frontend communication goes through typed Tauri commands:

```rust
// Rust side: #[tauri::command] in src-tauri/src/commands/
#[tauri::command]
async fn uadp_fetch(service: String, action: String, params: Value) -> Result<UadpResponse, String> { ... }
```

```typescript
// TS side: invoke() with typed wrapper
const response = await invoke<UadpResponse>('uadp_fetch', { service, action, params });
```

Frontend never accesses private keys or crypto directly — all security-sensitive ops stay in Rust.

## BYOK (Bring Your Own Key)

Users can supply their own LLM provider keys, which are stored in the OS keychain via `identity-broker::SecretStore` (scope `"byok"`). The desktop calls providers directly through the `byok_llm_complete` Tauri command using the `crates/llm-client` OpenAI-compat HTTP client. Keys are write-only from the TS layer — they are never returned to TypeScript and the gateway never sees them. Supported providers: Groq, Cerebras, Mistral, DeepSeek, xAI, OpenRouter, Gemini, Anthropic (via OpenRouter), OpenAI.

## Current State

Released: v0.2.1, with installers for macOS (arm64, x86_64), Windows and Linux published by `.github/workflows/release.yml`, an in-app updater, and the developer tools (`astral-mcp` inside each installer, `astral-test` as its own download). Windows builds are compiled and unit-tested in CI but not verified on a real machine (#34). Work is tracked in GitHub Issues; `docs/TASKS.md` is the original milestone board and `CHANGELOG.md` is what shipped.

## Agent Design Principles

Following Anthropic's building effective agents guidance:
- **Start simple**: single LLM call with good prompting before adding multi-step workflows
- **Routing pattern**: classify intent → route to specialized handler (fetch_data vs config_change vs chat)
- **Orchestrator-workers**: agent decides which UADP actions to call based on manifest + user intent
- **Transparency**: always show the agent's planning steps to the user
- **Tool documentation (ACI)**: clear descriptions, unambiguous parameter names, examples of correct usage

## Gateway Deployment — Environment Variables

The `packages/astral-gateway` server reads these env vars at boot. Set them on the
production host (systemd unit / container env / hosting panel), never commit them.

### Required

> **NVIDIA NIM free tier is NOT permitted in production defaults** — it forbids serving real end-users. Add manually only if you have an NVIDIA AI Enterprise license.

| Variable | Notes |
|----------|-------|
| `JWT_SECRET` | Min 32 chars. Must match `astral-sentinel`. Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Rotate = log out all clients. |
| `LLM_PROVIDER_CHAIN` | Ordered, comma-separated. Default when unset: `groq,cerebras,gemini,ollama`. |
| `LLM_GEMINI_API_KEY` | Google AI Studio key (when `gemini` in chain). Free tier available. |
| `LLM_GROQ_API_KEY` | Groq key (when `groq` in chain). Free tier available at console.groq.com. |
| `LLM_CEREBRAS_API_KEY` | Cerebras key (when `cerebras` in chain). Free tier available at cloud.cerebras.ai. |
| `LLM_MISTRAL_API_KEY` | Mistral AI key (when `mistral` in chain). Paid key required. |
| `LLM_DEEPSEEK_API_KEY` | DeepSeek direct API key (when `deepseek-direct` in chain). Paid key required. |
| `LLM_XAI_API_KEY` | xAI Grok key (when `xai` in chain). Paid key required. |
| `LLM_OPENROUTER_API_KEY` | OpenRouter key (when `openrouter` in chain, grants access to 200+ models). Paid key required. |
| `LLM_NVIDIA_API_KEY` | NVIDIA NIM key. Enterprise license required for production use. |
| `NODE_ENV` | Set to `production` — unlocks fail-closed paths (refuses `dev-token` fallback). |

### Recommended

| Variable | Default | Notes |
|----------|---------|-------|
| `GATEWAY_PORT` | `4030` | |
| `GATEWAY_ALLOWED_ORIGINS` | `http://localhost:1420` | Comma-separated. Add your deployed Tauri origin. Browsers cannot hold the app key, so there is no web origin to allow. |
| `UADP_BASE_URL` | `https://uadp.perseusoft.tech` | |
| `UADP_DEV_TOKEN` | — | Bearer sent to UADP services. In `production` it MUST be set or the gateway refuses to hit UADP. No more silent `dev-token`. |
| `GATEWAY_LLM_RATE_LIMIT` | `20` | `/v1/llm` per-IP requests per minute. |
| `GATEWAY_MAX_BODY_BYTES` | `6291456` | Server-wide request body cap (6 MiB, answered 413 before any hook runs). The largest legitimate body is `POST /v1/agent/readability` with client-fetched `html` (schema cap 1,000,000 characters; JSON spends at most 6 bytes per character, so the worst case is about 6.01 MB and the default covers it, see `packages/astral-gateway/src/limits.ts`). |
| `GATEWAY_MAX_UADP_BYTES` | `10485760` | 10 MB cap on UADP response bodies (DoS protection). |
| `GATEWAY_MAX_HISTORY` | `20` | Sliding window of user/assistant turns kept per agent call. |
| `GATEWAY_LLM_MAX_TOKENS` | `2000` | |
| `GATEWAY_API_KEYS` | unset | App keys for the `astral-gw/2` request signature, `kid:secret[,kid:secret…]`, each secret at least 32 chars. More than one kid = rotation overlap. Unset = the signature check is off. See "App signature and install proof" below. |
| `GATEWAY_SIG_MODE` | `required` when a `GATEWAY_API_KEYS` key is set | `required` refuses an unsigned request; `optional` lets an absent `X-Gateway-Sig` pass (a present one must verify). |
| `GATEWAY_INSTALL_MODE` | `optional` | `off`, `optional` or `required`. `required` demands the install credential on paid paths; see the posture below. |
| `GATEWAY_INSTALL_POP` | `optional` | `required`: enrolment needs a `public_key` and every paid call needs a valid `X-Astral-Install-Sig`. In `optional`, an install that enrolled a key must still prove it; installs enrolled without one pass. `GATEWAY_INSTALL_MODE=off` with `GATEWAY_INSTALL_POP=required` is refused at boot (no call could ever present a credential). Without `GATEWAY_SIG_MODE=required` it only proves a key, not an Astral build, and the gateway warns. |
| `GATEWAY_BROWSER_FALLBACK` | `true` | `false` disables the headless-browser fallback that renders caller-named pages inside the container. |
| `GATEWAY_LLM_TEMPERATURE` | `0.3` | |
| `GATEWAY_TRUSTED_USER_IDS` | empty | Comma-separated Sentinel user ids treated as paid/trusted. A valid Sentinel JWT alone does not lift the free-tier limits (registration is free); only listed ids do. |
| `GATEWAY_BROWSER_FALLBACK` | `true` | `false` switches off the headless-Chromium fallback that renders caller-named pages inside the gateway container. |
| `GATEWAY_LLM_ALLOWED_MODELS` | empty | `provider:model,provider:model`. A caller-supplied model is honoured only if it is the provider's configured model or listed here; otherwise the configured model is used. |
| `JWT_ISSUER` | `astral-sentinel` | Expected `iss`. Must match `astral-sentinel`. |
| `JWT_AUDIENCE` | `astral` | Expected `aud`. Must match `astral-sentinel`. |
| `JWT_REQUIRE_ISS_AUD` | `false` | `true` rejects tokens without `iss`/`aud`. Off by default so tokens issued before the claims existed (1 h TTL) stay valid; set it once they have expired. Claims that are present are always checked. |

### Sentinel (`packages/astral-sentinel`)

| Variable | Default | Notes |
|----------|---------|-------|
| `JWT_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_REQUIRE_ISS_AUD` | see above | Same values as the gateway. |
| `SENTINEL_ALLOWED_ORIGINS` | `http://localhost:1420` | CORS allowlist, comma-separated. `tauri://localhost` and `http(s)://tauri.localhost` are always allowed. |
| `SENTINEL_MAX_BODY_BYTES` | `1048576` | Server-wide request body cap (1 MB). |
| `SENTINEL_MAX_HISTORY_ROWS` | `5000` | Per-user cap on stored history rows; the oldest are pruned past it. |
| `SENTINEL_APP_KEYS` | unset | App keys for the same signature with the service label `astral-sentinel/2` (`kid:secret[,kid:secret…]`), checked with an empty install id on every state-changing route except the account-token routes listed in `OPEN_ROUTES` (profile, connectors, config, agents, shortcuts, history, logout). The gated routes are therefore, in practice, `POST /v1/auth/register`, `/challenge` and `/verify`, and those are the only ones the desktop signs. Unset = off. |
| `SENTINEL_SIG_MODE` | `required` when a key is set | Same semantics as `GATEWAY_SIG_MODE`. |
| `SENTINEL_STRICT_REGISTRATION` | `false` | `true` requires full WebAuthn attestation verification on `/auth/register`. |
| `SENTINEL_MAX_CHALLENGES_PER_CLIENT` | `5` | Pending login challenges per client; at the cap a client replaces its own oldest one, never another client's. |

### App signature and install proof

What the gate is, and what it is not: a key compiled into a desktop binary can be extracted by someone who tries hard enough, so it is a gate and not secrecy. What it gives is that a bare gateway URL is useless, every install is metered, and the keys rotate per release. An operator can revoke an install, and a revoked install cannot re-enrol with the same key; a reinstall that generates a new key is a new install, bounded only by the enrolment caps (`GATEWAY_ENROLL_PER_IP_DAY`, `GATEWAY_ENROLL_GLOBAL_DAY`). The web playgrounds were removed because a browser can never hold such a key.

Every cost- or fetch-bearing route (`POST /v1/llm`, `/v1/chat`, `/v1/chat/simple`, `/v1/chat/stream`, `/v1/agent/*`, `/v1/uadp/translate`, `/v1/tts`, `/v1/prism/*`, `/v1/mark/resolve`, `/v1/web/search`, `GET /v1/llm/providers` and `/models`, and `POST /v1/install/enroll` and `/refresh`) needs `X-Gateway-Sig: v2.<kid>.<unix_ms>.<hex HMAC-SHA256>` over the canonical string `astral-gw/2 \n METHOD \n path+query \n unix_ms \n sha256(raw body) \n install id`. The first line of the canonical string is the service label: `astral-gw/2` for the gateway and `astral-sentinel/2` for Sentinel, so a signature made for one does not verify at the other. A new `POST` route is gated by default; only the operator-token routes (`/v1/install/revoke`, `/restore`) are exempt. `HEAD` is gated like `GET`. Under `GATEWAY_SIG_MODE=required` an unsigned request is refused without its body being read. Every gated `POST` except `/v1/install/enroll`, `/refresh` and the operator routes also needs the install credential and proof; `/v1/agent/readability`, `/v1/mark/resolve`, `/v1/web/search` and `/v1/prism/refract` spend no paid request but are rate-bounded per install. The open GETs (`/health`, `/v1/chat/providers`, `/v1/tts/voices`, `GET /v1/mark/<key>`, `/v1/quota`) need nothing. Clock tolerance is 120 s either way, and a refusal for it carries `server_time` so the client can retry once on a corrected clock.

`X-Astral-Install-Sig` (Ed25519 over the same canonical string with the install id) proves the caller holds the private key whose public half the install enrolled; see `GATEWAY_INSTALL_POP`.

Rollout order, short version (the reasons and the check before each step are in `RELEASE.md`, "Puesta en marcha del gate"): (1) deploy the new gateway and Sentinel with no new variables; (2) set the GitHub secret `ASTRAL_GATEWAY_APP_KEY` and variable `ASTRAL_GATEWAY_APP_KID` and release 0.2.2; (3) set `GATEWAY_API_KEYS` (with that kid) together with `GATEWAY_SIG_MODE=optional`, never the keys alone, which mean `required` at once; (4) once the updater has moved users, `GATEWAY_SIG_MODE=required` (0.2.1 loses the free tier; BYOK keeps working); (5) `GATEWAY_INSTALL_MODE=required`; (6) `GATEWAY_INSTALL_POP=required`. A leftover legacy `GATEWAY_API_KEY` without an explicit `GATEWAY_SIG_MODE` makes the gateway refuse to boot. Known limitation: under `GATEWAY_SIG_MODE=required` with `GATEWAY_INSTALL_MODE=optional`, a 0.2.2 install that cannot enrol (5 enrolments per address per day behind a shared NAT, or an offline start) keeps chat but its panel features (reader, translate, speech, chart edit) are refused until it enrols; BYOK is unaffected.

Target production posture: `GATEWAY_API_KEYS` set, `GATEWAY_SIG_MODE=required`, `GATEWAY_INSTALL_MODE=required`, `GATEWAY_INSTALL_POP=required`, `NODE_ENV=production`, and `SENTINEL_APP_KEYS` set. With none of the new variables set, behaviour is unchanged; in production the gateway and Sentinel print a boot warning for each weaker setting.

### Rotation procedure (`GATEWAY_API_KEYS`, `SENTINEL_APP_KEYS`)

Keys rotate per release: a build carries one kid, the server accepts several at once.

```bash
# 1. Generate the new secret (never commit it)
NEW=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")

# 2. Add it as a second kid on the server, keeping the old one, and restart:
#    GATEWAY_API_KEYS=k1:<old>,k2:$NEW        (same for SENTINEL_APP_KEYS)
# 3. Build the next release with the new kid and secret
#    (ASTRAL_GATEWAY_APP_KID=k2, ASTRAL_GATEWAY_APP_KEY=$NEW, CI secrets).
# 4. When the releases that carry k1 are no longer in use, drop k1 from the
#    variable and restart. Those builds then get 401 bad_signature "unknown_kid".
```

### First-time deployment checklist

1. Provision `JWT_SECRET` on the gateway AND `astral-sentinel` — same value.
2. Provision LLM provider keys.
3. Set `NODE_ENV=production` and `UADP_DEV_TOKEN=<real-uadp-bearer>` — production code refuses the `dev-token` fallback.
4. Recommended production posture: `GATEWAY_API_KEYS`, `GATEWAY_SIG_MODE=required`, `GATEWAY_INSTALL_MODE=required` and `GATEWAY_INSTALL_POP=required` (each new variable only after the desktop build that signs has shipped and is in use), and `JWT_REQUIRE_ISS_AUD=true` once both services set `JWT_ISSUER` and `JWT_AUDIENCE`. These are recommendations: the defaults stay permissive so installed desktops keep working, and in production the gateway only prints a boot warning for each open one (also `GATEWAY_BROWSER_FALLBACK` on); it does not refuse to boot. Sentinel warns the same way for `SENTINEL_APP_KEYS` unset, `SENTINEL_SIG_MODE` not `required`, `JWT_REQUIRE_ISS_AUD` and `SENTINEL_STRICT_REGISTRATION`. The gateway ships before the desktop (`RELEASE.md`): an old desktop does not sign, so turning on `required` before the new build is in circulation locks it out.
5. Add the client origins (the desktop Tauri origin) to `GATEWAY_ALLOWED_ORIGINS`.
6. The metering volume `astral-gateway-metering` must be writable by uid 10001. `deploy.sh` and `deploy-gateway.yml` set that before they replace the container; if a manual `docker run` leaves it unwritable, run `docker run --rm -v astral-gateway-metering:/v alpine chown -R 10001:10001 /v` as a fallback.
7. Confirm `/health` returns 200 and `/v1/chat/providers` lists the configured providers.
8. `cargo build --release` works without extra feature flags — `identity-broker` now uses the `keyring` crate (v3) for real OS keychain storage and no longer requires `--features identity-broker/stub`.
