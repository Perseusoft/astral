---
name: monorepo-setup
description: Extends the Astral monorepo with a new Rust crate or TypeScript package and wires it into the workspace, CI and release tooling. Use when user says "add new crate", "add new package", "set up workspace", "new workspace member", or needs to change the Cargo or pnpm workspace configuration. Not for initializing the repo (it exists and ships), and not for adding code inside an existing crate or package.
---

# Astral Monorepo Setup

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit/Bash scaffolding yourself — delegate each implementation step to a Sonnet-backed subagent (`rust-engineer`, `typescript-pro`, `uadp-architect`) via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

The monorepo is a Cargo workspace (root `Cargo.toml`) plus a pnpm workspace (`pnpm-workspace.yaml`: `apps/*`, `packages/*`, `integrations/vscode`). The current layout is in `CLAUDE.md` → "Architecture"; `docs/Astral_Repo_Guide.md` is the original plan and differs from the tree in places.

## Adding a Rust crate

1. Create `crates/{name}/Cargo.toml`, inheriting the workspace metadata so `cargo xtask bump` versions it with everything else:

   ```toml
   [package]
   name = "{name}"
   version.workspace = true
   edition.workspace = true
   license.workspace = true
   authors.workspace = true
   homepage.workspace = true
   repository.workspace = true
   description = "One line: what this crate is for"

   [dependencies]
   serde.workspace = true
   serde_json.workspace = true
   tokio.workspace = true
   thiserror.workspace = true
   ```

   Never write a literal `version = "…"`: the release tooling sets the version in `[workspace.package]` only.
2. Create `crates/{name}/src/lib.rs`.
3. Add `"crates/{name}"` to `[workspace] members` in the root `Cargo.toml`.
4. Depend on it where needed: `{name} = { path = "../../crates/{name}" }`.
5. Use the shared versions in `[workspace.dependencies]` (`serde`, `serde_json`, `tokio`, `thiserror`, `reqwest`, `sqlx`) instead of pinning your own.
6. Run `cargo build`, then **commit `Cargo.lock`**. It is tracked, and release builds use `--locked`.

## Adding a TypeScript package

1. Create `packages/{name}/package.json` (follow `packages/astral-ui/package.json`):

   ```json
   {
     "name": "@astral/{name}",
     "version": "0.1.0",
     "type": "module",
     "exports": { ".": "./src/index.ts" },
     "files": ["src"]
   }
   ```

2. Create `packages/{name}/src/index.ts` and a `tsconfig.json` like a sibling package's.
3. pnpm picks it up from `packages/*`. Consumers add `"@astral/{name}": "workspace:*"`.
4. Add `tsc --noEmit -p packages/{name}` to the `type-check` script in the root `package.json`. That script lists every project by hand; a package left out is never type-checked in CI.
5. Tests: `*.test.ts` files are collected by the root Vitest config (`pnpm test`). A package that uses Bun's test runner must be excluded in `vitest.config.ts` and given its own CI job, as `packages/astral-gateway` is.
6. Run `pnpm install` and **commit `pnpm-lock.yaml`**.

## Things that are easy to miss

- **Tauri versions move together.** The Tauri crates and the `@tauri-apps/*` npm packages must agree in major.minor or `tauri build` refuses to bundle. Upgrade both sides in one change, with both lockfiles.
- **Install scripts are opt-in.** `pnpm-workspace.yaml` → `allowBuilds` lists which dependencies may run build scripts. A new dependency that needs one must be added there deliberately.
- **A new binary that ships to users** (like `astral-mcp` or `astral-test`) also needs the release workflow (`.github/workflows/release.yml`) and `RELEASE.md` updated; that is a release change and needs the owner's approval.
- **CI on three OSes.** `check-rust` compiles the whole workspace on Windows and macOS with `cargo check --workspace --all-targets`. Gate platform-specific code and its tests with `cfg`.

## Verify

```bash
cargo build
cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names
cargo test --all
pnpm install
pnpm type-check
pnpm test
cargo xtask preflight        # the version sources still agree
```

## Reference

- `CLAUDE.md`: architecture tree, build and test commands
- `RELEASE.md`: how versions are bumped and what the release builds
- `docs/SETUP_UBUNTU.md`: Linux dev environment prerequisites
