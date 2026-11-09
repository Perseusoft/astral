# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Astral is an AI-agent-driven browser — not a traditional web browser. It uses UADP (Universal Agentic Data Protocol) to let AI agents access user data via structured JSON instead of rendering HTML. The webview renders UADP-generated UI components, not arbitrary web pages.

**Language convention**: Documentation is in Spanish, all code and commit messages are in English.

## Orchestration Model (MANDATORY)

This project uses a two-tier model split. **Opus orchestrates and builds via subagents; Fable designs protocol/architecture.**

### Opus (orchestrator only)

- Routes user intent, breaks work into tasks, spawns and coordinates subagents.
- Reserved for **complex analysis**: cross-cutting architecture trade-offs, multi-system security reasoning, ambiguous requirement disambiguation, protocol design decisions.
- **Never** writes, edits, or scaffolds production code directly. Never runs long build/test loops itself. Never does rote implementation.

### Subagents (workers — all building)

- Performs **every** implementation task: Rust code, TypeScript code, tests, schemas, adapters, components, commands, migrations, config, docs changes, refactors, bug fixes.
- Runs build/lint/test commands and iterates on failures.
- All project `.claude/agents/*.md` declare `model: opus` in their frontmatter, except `uadp-architect`, which declares `model: fable` (architecture/protocol design only).
- A subagent spawned via the `Agent` tool inherits the model from the agent's own frontmatter unless explicitly overridden. Use `model: "sonnet"` only for wide, mechanical sweeps where cost dominates and reasoning depth does not.

### Skills

Skills run in whatever model the user session is in, but their **implementation steps must be delegated** to a subagent (`rust-engineer`, `typescript-pro`, `uadp-architect`, `code-reviewer`, etc.). A skill invoked inside an Opus session should produce a plan + delegation, not a direct Write/Edit blast from Opus.

### Rule of thumb

If the action is "think, decide, delegate" → Opus is allowed. If the action is "touch files, run commands, ship code" → a subagent does it, never the orchestrating session directly.

## Documentation

All project specs live in `docs/`:

| File | Contents |
|------|----------|
| `docs/Astral_Repo_Guide.md` | Stack decisions, repo structure, build commands, dependency versions, CI/CD |
| `docs/UADP_Architecture.md` | Protocol design, authentication model, autodiscovery (`/.well-known/uadp.json`), data format, pagination |
| `docs/UADP_Schema_Registry.md` | 10 service categories, 52 canonical schema types (`uadp:post`, `uadp:transaction`, etc.), common actions per service |
| `docs/UADP_Flexibility.md` | Extension namespace (`ext.*`), `ai_hints` for agents, graceful degradation |
| `docs/Astral_RenderLayer.md` | ComponentConfig as serializable JSON, Solid.js engine, UserProfile sync |
| `docs/Astral_Bookmarks.md` | Local-first bookmarks: SQLite store, sync-ready model, browser/HTML import, HTML export, UI |
| `docs/Astral_Developer.md` | Developer mode entry point: connect an MCP agent, tool groups, DevTools drawer, test runs, saved tests, performance, chat Browse mode, plugins |
| `docs/Astral_Tests.md` | Saved tests, `.astral/config.json` and keychain credentials, page performance |
| `docs/Astral_Test_Runner.md` | `astral-test`: headless runner for saved tests in CI and locally (no bundled browser), NDJSON/JUnit output, engines, GitHub Actions |
| `docs/Astral_Integrations.md` | Editor and agent integrations: `astral-mcp setup` per client, AGENTS.md section, Claude Code plugin, VS Code / Open VSX extension |
| `docs/Astral_Plugins.md` | Local app plugins: discovery, pairing, security, plugin types, UI and agent integration |
| `docs/Astral_Plugins_SDK.md` | Plugin author guide: the `astral-plugin/1` HTTP + SSE contract, manifest, pairing, conformance |
| `docs/Astral_Agentic_Models.md` | LLM models, system prompts and the tool-calling flow in the gateway and Tauri |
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
| Identity Broker | webauthn-rs + passkey-rs (**STUB** — behind `stub` feature) | Rust |
| UADP Client | Custom crate (HTTP + scraping fallback) | Rust |
| Agent Runtime | `packages/astral-gateway` (TS) — Vercel AI SDK (@ai-sdk/*), provider chain: Groq → Cerebras → Gemini → Ollama | TypeScript |
| Auth Service | `packages/astral-sentinel` — JWT issuer (HS256, 32+ char shared secret) | TypeScript |
| Render Engine | Solid.js + ComponentConfig | TypeScript |
| App Shell | React 19 (routing, chat UI) | TypeScript |
| State | Zustand 5 | TypeScript |
| Styling | Tailwind CSS 4 | CSS |
| Bundler | Vite 6 | — |
| Database | SQLite via sqlx (local only) | Rust |
| Testing | cargo test, Vitest, Playwright | Rust + TS |
| Package manager | pnpm (TS), Cargo workspaces (Rust) | — |

> **Note on architecture drift**: the original spec placed the agent runtime
> in `crates/agent-runtime` (Rust, Anthropic API). In reality the agentic
> loop and tool-calling live in `packages/astral-gateway` (TypeScript) and
> use a Gemini/NVIDIA/Ollama provider chain. The Rust crate is a stub for
> future mobile-side routing. The desktop client (`apps/desktop/src-tauri`)
> proxies all LLM calls through the gateway — no API keys on-device.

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

# TypeScript
pnpm vitest                               # all TS tests
pnpm vitest run path/to/file              # single file
```

## Architecture

**Monorepo** with Cargo workspaces (Rust) + pnpm workspaces (TS):

```
apps/
  desktop/          Tauri desktop app (Win/Mac/Linux)
    src-tauri/      Rust backend: commands/, identity/, uadp/, agent/, db/
    src/            Frontend: React shell + Solid.js renderer
  mobile/           Tauri mobile (Android/iOS), shares ~90% frontend with desktop

crates/             Shared Rust crates
  identity-broker   WebAuthn passkeys, per-platform key storage, UADP token signing
  uadp-client       HTTP client for UADP endpoints, token injection, scraping adapter
  agent-runtime     LLM client (Anthropic), intent detection, action planning

packages/           Shared TypeScript packages
  uadp-core         UADP types, schema registry, manifest parser, ComponentConfig schema
  uadp-renderer     Solid.js component library (one per UADP schema type)
  astral-ui         Design system tokens and primitives

adapters/           YAML scraping adapters per service (Twitter, Amazon, etc.)
```

**Data flow**: User speaks/types → Agent Runtime (Tauri IPC) → UADP Client → Service (signed token) → UADP+JSON → Render Engine (ComponentConfig) → UI

**Key design decisions**:
- Private keys never leave the device (Secure Enclave / TPM / StrongBox / libfido2)
- ComponentConfig is serializable JSON — user-customizable via voice, syncs across devices
- Non-UADP services accessed via scraping adapters that normalize HTML into UADP schema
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

Pre-alpha / architecture phase. Specs are complete. Development starts at M1 (basic shell). See `docs/TASKS.md` for the full milestone board.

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
| `GATEWAY_ALLOWED_ORIGINS` | `http://localhost:1420,http://localhost:4321` | Comma-separated. Add your deployed Tauri origin + playground. |
| `UADP_BASE_URL` | `https://uadp.perseusoft.tech` | |
| `UADP_DEV_TOKEN` | — | Bearer sent to UADP services. In `production` it MUST be set or the gateway refuses to hit UADP. No more silent `dev-token`. |
| `GATEWAY_LLM_RATE_LIMIT` | `20` | `/v1/llm` per-IP requests per minute. |
| `GATEWAY_MAX_UADP_BYTES` | `10485760` | 10 MB cap on UADP response bodies (DoS protection). |
| `GATEWAY_MAX_HISTORY` | `20` | Sliding window of user/assistant turns kept per agent call. |
| `GATEWAY_LLM_MAX_TOKENS` | `2000` | |
| `GATEWAY_LLM_TEMPERATURE` | `0.3` | |

### Optional / anti-bot

| Variable | Notes |
|----------|-------|
| `GATEWAY_API_KEY` | **Not real auth** — shared secret used to HMAC-sign the `X-Gateway-Sig` header. Since it ships inside the Tauri binary, treat as friction only. Min 32 chars if set. Leave empty to rely solely on rate-limit + CORS. |

### Rotation procedure (`GATEWAY_API_KEY`)

```bash
# 1. Generate a new key
NEW=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
echo "$NEW"

# 2. Set it on the gateway (example — adapt to your host)
#    systemd:    sudo systemctl edit astral-gateway   → Environment=GATEWAY_API_KEY=$NEW
#    docker:     update the env var, re-deploy the container
#    Render/Fly: set in dashboard and redeploy
# 3. Reload/restart: sudo systemctl restart astral-gateway  (or equivalent)

# 4. Mirror the value into every desktop client .env:
#    apps/desktop/src-tauri/.env
#    GATEWAY_API_KEY=<same value>
# Distribute the new binary build. Until clients update, their /v1/llm calls
# will 401 — /v1/chat (JWT-gated) keeps working.
```

### First-time deployment checklist

1. Provision `JWT_SECRET` on the gateway AND `astral-sentinel` — same value.
2. Provision LLM provider keys.
3. Set `NODE_ENV=production` and `UADP_DEV_TOKEN=<real-uadp-bearer>` — production code refuses the `dev-token` fallback.
4. Optionally set `GATEWAY_API_KEY` and mirror it into the desktop build.
5. Add the client origins (desktop Tauri, playground) to `GATEWAY_ALLOWED_ORIGINS`.
6. Confirm `/health` returns 200 and `/v1/chat/providers` lists the configured providers.
7. `cargo build --release` works without extra feature flags — `identity-broker` now uses the `keyring` crate (v3) for real OS keychain storage and no longer requires `--features identity-broker/stub`.
