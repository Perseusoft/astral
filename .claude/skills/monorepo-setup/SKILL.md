---
name: monorepo-setup
description: Initializes or extends the Astral monorepo structure. Use when user says "initialize monorepo", "set up workspace", "add new crate", "add new package", "create M1 shell", "bootstrap project", or needs to configure Cargo workspace, pnpm workspace, or Tauri app scaffolding.
---

# Astral Monorepo Setup

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit/Bash scaffolding yourself — delegate each implementation step to a Sonnet-backed subagent (`rust-engineer`, `typescript-pro`, `uadp-architect`) via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Initializes and manages the monorepo structure: Cargo workspace (Rust) + pnpm workspace (TypeScript) + Tauri 2 apps.

## Instructions

### Full Monorepo Init (M1)

Reference `docs/Astral_Repo_Guide.md` section 4 and `docs/TASKS.md` M1 for the complete structure.

#### Step 1: Root Workspace Files

**Cargo.toml** (workspace root):
```toml
[workspace]
resolver = "2"
members = [
    "apps/desktop/src-tauri",
    "crates/identity-broker",
    "crates/uadp-client",
    "crates/agent-runtime",
]

[workspace.dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tokio = { version = "1", features = ["full"] }
thiserror = "2"
```

**package.json** (workspace root):
```json
{
  "private": true,
  "scripts": {
    "dev": "cd apps/desktop && cargo tauri dev",
    "build": "cd apps/desktop && cargo tauri build",
    "test": "vitest",
    "type-check": "tsc --noEmit"
  }
}
```

**pnpm-workspace.yaml**:
```yaml
packages:
  - 'apps/*'
  - 'packages/*'
```

#### Step 2: Shared Rust Crates

For each crate in `crates/`:

```toml
# crates/{name}/Cargo.toml
[package]
name = "{name}"
version = "0.1.0"
edition = "2021"

[dependencies]
serde.workspace = true
serde_json.workspace = true
tokio.workspace = true
thiserror.workspace = true
```

Create `crates/{name}/src/lib.rs` with module declarations.

#### Step 3: Tauri Desktop App

```bash
cd apps/desktop
cargo tauri init
```

Configure `src-tauri/tauri.conf.json` with app name, window settings, and permissions.

Add dependencies on workspace crates:
```toml
# apps/desktop/src-tauri/Cargo.toml
[dependencies]
identity-broker = { path = "../../crates/identity-broker" }
uadp-client = { path = "../../crates/uadp-client" }
agent-runtime = { path = "../../crates/agent-runtime" }
```

#### Step 4: Shared TypeScript Packages

For each package in `packages/`:

```json
{
  "name": "@astral/{package-name}",
  "version": "0.1.0",
  "type": "module",
  "main": "src/index.ts",
  "types": "src/index.ts"
}
```

#### Step 5: Verify

```bash
cargo build            # all Rust crates compile
pnpm install           # all TS packages resolve
cd apps/desktop && cargo tauri dev   # app window opens
```

### Adding a New Crate

1. Create `crates/{name}/Cargo.toml` and `src/lib.rs`
2. Add to `[workspace.members]` in root `Cargo.toml`
3. Add as dependency where needed

### Adding a New TS Package

1. Create `packages/{name}/package.json` and `src/index.ts`
2. pnpm workspace resolves it automatically
3. Reference via `@astral/{name}` in consumers

## Reference

- `docs/Astral_Repo_Guide.md` — full repo structure, all dependencies with versions
- `docs/TASKS.md` — M1 tasks for shell setup
- `docs/SETUP_UBUNTU.md` — Linux dev environment prerequisites
