# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Astral is an AI-agent-driven browser — not a traditional web browser. It uses UADP (Universal Agentic Data Protocol) to let AI agents access user data via structured JSON instead of rendering HTML. The webview renders UADP-generated UI components, not arbitrary web pages.

**Language convention**: Documentation is in Spanish, all code and commit messages are in English.

## Working Rules (every session and every subagent)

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

## Orchestration Model

**Opus orchestrates and does small, well-understood changes itself; Sonnet builds larger changes; Haiku does cheap read-only lookups. Fable only when the owner asks.** Delegate when it pays: independent work that can run in parallel, a large change, a read that should not be anchored on yours (review), or a broad search whose file dumps you don't need. A one-line fix, a CHANGELOG line, an issue comment or polling CI is faster done directly. Each agent's `model:` frontmatter sets its tier; an `Agent` call inherits it unless it passes `model:`.

| Tier | Model | Agents | Does |
|---|---|---|---|
| Orchestrator | opus | the main session | Understands the requirement, asks the owner only decision-level questions, splits larger work into briefs, picks the tier per task, makes small changes directly, reviews results, reports. |
| Builders | sonnet | `rust-engineer`, `typescript-pro`, `qa-tester`, `performance-engineer` | Implementation, tests and docs changes (docs go to the builder of the area they describe). |
| Runners | haiku | `scout` (read-only), `runner` | Search and inventory; running a known command and summarising its output; renames and formatting across many files. Not for watching CI: on 2026-12-08 the runner gave up twice and misread superseded runs as failures; poll `gh pr checks` directly instead. |
| Reviewers / hard problems | opus | `code-reviewer`, `security-auditor`, `uadp-architect` (design), `ui-ux-designer`, `prompt-engineer` | Review, audit, protocol design, design critique. Also the escalation target. |
| Deep sweep | fable | `code-reviewer-fable`, `security-auditor-fable` | Only on the owner's explicit request. Never auto-selected. |

### Briefs

The brief is the only context a subagent gets. State the goal and why it matters, what is already known or ruled out, where to work (branch, paths), how to verify and what "done" looks like as observable output, and what is out of scope (push, tag, merge, version bumps, other branches, worktrees, `git stash`). Leave the method to the agent unless the order of steps matters. Ask for changed paths, the commit, the verify output and what was not verified.

### Rules

- **Sizing.** A Sonnet task is one coherent change that a command can verify. If the orchestrator cannot write the "Done when" check, the task is not ready to delegate: design it first (orchestrator, or `uadp-architect` for protocol).
- **Escalation.** If a builder fails the same check twice, or reports uncertainty about a design decision, re-run that task on opus: the same agent type with `model: "opus"`. No third attempt on the cheaper tier.
- **Verification.** "Done" is not evidence: the builder's report includes the verify commands' output. Review once per pull request, not per commit: before merging a PR that touches security, IPC contracts, the release pipeline or the page engines, run one opus `code-reviewer` pass over the whole diff (plus `security-auditor` when it touches security), then fix its findings. Intermediate reviews of each batch cost more than they find.
- **Token discipline.** One well-briefed agent beats several. Parallelise only independent work.
- **Skills** run in the session's model; their implementation steps are delegated per this table. A skill's "Execution model" line names its builder.
- **No untyped subagents.** Do not spawn `general-purpose` or `Explore` for work a tier agent above covers (`scout` for lookup, `runner` for commands, the builders for changes). When one is unavoidable, pass `model:` explicitly (`"haiku"` for lookup, `"sonnet"` for building); without it the agent inherits Opus.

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
| `docs/Astral_Landing_Design.md` | Landing guide: avoiding a generated look, the full-width layout system, the metadata and SEO checklist |
| `docs/Astral_Demo_Videos.md` | Production guide for the demo videos |
| `docs/SIGNING.md` | Code-signing setup: Apple Developer, SignPath, Tauri updater keys |
| `docs/TASKS.md` | Milestone task board (M1–M11), prefix tags `[RUST]` `[TS]` `[PROTO]` `[INFRA]` `[DOC]` |
| `docs/SETUP_UBUNTU.md` | Ubuntu dev environment setup |

## Tech Stack notes

The stack is in the manifests (`Cargo.toml`, `package.json` files). What they do not say:

- `crates/identity-broker`: OS-keychain secret storage (`SecretStore`, `keyring`) is **real**; WebAuthn/passkey registration and UADP token signing are a **STUB** (placeholder signature, attestation not verified, no `webauthn-rs`/`passkey-rs` yet).
- `crates/uadp-client` has a scraping module; no `adapters/` directory exists yet.
- The desktop frontend is Solid.js only (no React). Component tests (`*.client-spec.tsx`) use `apps/desktop/vitest.solid.config.ts`; the gateway uses `bun test`, not Vitest.
- The Tauri crates and the `@tauri-apps/*` npm packages must agree in major.minor, so they are upgraded together.

> **Note on architecture drift**: the original spec placed the agent runtime
> in `crates/agent-runtime` (Rust, Anthropic API). In reality the agentic
> loop and tool-calling live in `packages/astral-gateway` (TypeScript) and
> use the provider chain Groq → Cerebras → Gemini → Ollama.
> The Rust crate is a stub for future mobile-side routing. By default the
> desktop client (`apps/desktop/src-tauri`) sends LLM calls through the gateway
> and holds no gateway provider keys. With BYOK the user's own provider key is
> stored in the OS keychain and sent only to the provider the user chose, never
> to the gateway.

## Testing

```bash
# Lint, exactly as CI runs it (.github/workflows/ci.yml)
cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names

pnpm test:all                             # the whole TS suite (pnpm test + component tests)
pnpm type-check                           # tsc --noEmit for every TS project
cd packages/astral-gateway && bun test    # gateway tests use Bun, not Vitest
node --test tools/mock-plugins/test/*.test.mjs   # plugin mock conformance
```

### Local pre-push hook

`pnpm install` sets `core.hooksPath` to `.githooks` (shared config: every worktree of the clone), whose pre-push hook runs `scripts/prepush.sh`: gitleaks on the pushed commits plus only the checks the push needs (clippy and `cargo test -p <changed crates>`, `pnpm type-check` and `vitest related`, gateway `bun test`, landing build). It never runs the desktop e2e. Skip it only with `git push --no-verify`. CI picks its jobs with the same classifier (`scripts/ci/plan.sh`); see `docs/Astral_Repo_Guide.md` section 12.

### Saved tests and end-to-end

Use the `e2e-verify` skill: it has the DevLab, `astral-test` and desktop e2e commands. The safety rule (temporary `HOME`, short `ASTRAL_DEV_DIR`, in-memory secret store) is in Working Rules above.

### Release tooling

Use the `release` skill and `RELEASE.md`. `Cargo.lock` is committed and release builds use `--locked`.

## Architecture

**Data flow**: User types → desktop agent runtime (`apps/desktop/src-tauri/src/agent_runtime`, via Tauri IPC) → LLM (gateway free tier, or the user's own provider with BYOK) and UADP Client (`crates/uadp-client`, discovery through `/.well-known/uadp.json`) → UADP+JSON → Render Engine (ComponentConfig) → UI. Not wired: signing each request with a passkey token (the Identity Broker signing is a stub).

**Key design decisions**:
- Private keys never leave the device. Today this holds for BYOK keys and test credentials (OS keychain). Hardware-backed passkeys (Secure Enclave / TPM / StrongBox / libfido2) are the design target, not implemented
- ComponentConfig is serializable JSON — user-customizable via voice, syncs across devices
- Non-UADP services: `crates/prism` derives typed UADP objects from ordinary pages; YAML scraping adapters (`adapters/`) are planned and do not exist in the tree
- UADP autodiscovery via `/.well-known/uadp.json` manifests
- Every UADP object has guaranteed base fields (`uadp_type`, `id`, `ts`, `label`, `ext`) plus service extensions in `ext.*`

## BYOK (Bring Your Own Key)

Users can supply their own LLM provider keys, which are stored in the OS keychain via `identity-broker::SecretStore` (scope `"byok"`). The desktop calls providers directly through the `byok_llm_complete` Tauri command using the `crates/llm-client` OpenAI-compat HTTP client. Keys are write-only from the TS layer — they are never returned to TypeScript and the gateway never sees them. Supported providers: Groq, Cerebras, Mistral, DeepSeek, xAI, OpenRouter, Gemini, Anthropic (via OpenRouter), OpenAI.

Frontend never accesses private keys or crypto directly: all security-sensitive ops stay in Rust, behind typed Tauri commands.

## Current State

Released versions and installers: see `CHANGELOG.md` and `.github/workflows/release.yml` (installers for macOS arm64/x86_64, Windows and Linux, an in-app updater, `astral-mcp` inside each installer, `astral-test` as its own download). Windows builds are compiled and unit-tested in CI but not verified on a real machine (#34). Work is tracked in GitHub Issues; `docs/TASKS.md` is the original milestone board.

## Gateway and Sentinel deployment

Use the `gateway-deploy` skill for the environment variables, the app-signature rollout order, key rotation and the first-time checklist. Always, even without the skill:

- Never commit or log a value of `JWT_SECRET`, `LLM_*_API_KEY`, `GATEWAY_API_KEYS`, `SENTINEL_APP_KEYS` or `UADP_DEV_TOKEN`; they are set on the host only.
- **NVIDIA NIM free tier is NOT permitted in production defaults**: it forbids serving real end-users.
- Never set `GATEWAY_API_KEYS` alone: keys without `GATEWAY_SIG_MODE=optional` mean `required` at once and lock out desktops that do not sign yet. Follow the rollout order in the skill.
