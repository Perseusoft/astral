---
name: tauri-command
description: Adds a Tauri IPC command to the desktop app - the Rust handler, its registration in the three places the ACL needs, and the typed TypeScript wrapper. Use when user says "create a tauri command", "add IPC command", "new command for", "expose to frontend", or needs a new Rust-to-TS bridge function. Not for tools that AI agents call over MCP (use mcp-tool).
---

# Tauri Command Scaffolder

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit the Rust handler or TS wrapper yourself — delegate Rust work to the `rust-engineer` subagent and TS work to the `typescript-pro` subagent via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Creates a complete Tauri IPC command: Rust `#[tauri::command]` handler, registration, capability, and the TypeScript `invoke()` wrapper.

## Instructions

### Step 1: Gather Requirements

- **Command name** (snake_case in Rust and on the wire, camelCase for the TS function)
- **Parameters** and their types, **return type**, **error cases**
- **Which window may call it**: the main window only, or also the PiP window or a streaming page (those have their own capability files and are deliberately narrow)
- **Does it touch a secret?** Then it must not return it. Keys and credentials are write-only from TypeScript.

### Step 2: Write the Rust command

File: `apps/desktop/src-tauri/src/commands/{domain}.rs` (add `pub mod {domain};` to `commands/mod.rs` for a new file). Read a neighbouring command first and follow it; `commands/byok.rs` is a small, typical one.

```rust
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandResponse {
    // fields the frontend reads
}

#[tauri::command]
pub async fn command_name(param: String) -> Result<CommandResponse, String> {
    // validate the input first; convert errors with .map_err(|e| e.to_string())
}
```

Rules:
- Return `Result<T, String>`.
- IPC structs here mostly use `#[serde(rename_all = "camelCase")]`; UADP objects stay snake_case. Match the neighbouring types.
- Validate every argument in Rust. The webview is not trusted to send well-formed input.
- A command that only the main window may call re-checks the caller's window label (see the commands in `commands/browser_profile.rs`).
- Commands take `tauri::AppHandle` or `tauri::Window` when they need the app; there is no shared `AppState` struct.

### Step 3: Register it in all three places

A command missing from any of these is refused at run time with "Command not found":

1. `apps/desktop/src-tauri/src/main.rs`: add `commands::{domain}::command_name` to `tauri::generate_handler![...]`.
2. `apps/desktop/src-tauri/build.rs`: add `"command_name"` to the `AppManifest::commands(&[...])` allowlist.
3. `apps/desktop/src-tauri/capabilities/default.json`: add `"allow-command-name"` (kebab-case) to `permissions`.

`tests/shipped_config.rs` fails if they disagree (`the_invoke_handler_and_the_command_allowlist_agree`, `the_capability_and_the_command_allowlist_agree`).

### Step 4: TypeScript wrapper

Add the wrapper to `apps/desktop/src/lib/commands.ts`, or to the store module that owns the feature (`apps/desktop/src/store/{feature}.ts`) when the result feeds a signal or store.

```typescript
import { invoke } from '@tauri-apps/api/core';

export interface CommandResponse {
  // mirror the Rust struct, camelCase
}

export const commandName = (param: string): Promise<CommandResponse> =>
  invoke('command_name', { param });
```

The frontend is Solid.js: state lives in signals and stores under `apps/desktop/src/store/`. There is no React, React Query or Zustand.

### Step 5: Verify

```bash
cargo test -p astral-desktop          # includes tests/shipped_config.rs
cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names
pnpm type-check
```

Then check that the TypeScript interface matches the Rust serde output field by field, and that both sides handle the error cases.

## Example

"Add a command that reports whether a BYOK key is set": `byok_llm_has_key(provider: String) -> Result<bool, String>` in `commands/byok.rs`. It validates the provider string, answers a boolean, and never returns the key.
