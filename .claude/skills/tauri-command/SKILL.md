---
name: tauri-command
description: Scaffolds a new Tauri IPC command with Rust handler and TypeScript typed wrapper. Use when user says "create a tauri command", "add IPC command", "new command for", "expose to frontend", or needs to add a new Rust-to-TS bridge function.
---

# Tauri Command Scaffolder

> **Execution model (from CLAUDE.md)**: Opus orchestrates, Sonnet builds. If the current session is Opus, do NOT Write/Edit the Rust handler or TS wrapper yourself — delegate Rust work to the `rust-engineer` subagent and TS work to the `typescript-pro` subagent via the `Agent` tool with `model: "sonnet"`. If the current session is already Sonnet, proceed directly.

Creates a complete Tauri IPC command: Rust `#[tauri::command]` handler + TypeScript typed `invoke()` wrapper + hook.

## Instructions

### Step 1: Gather Requirements

Ask for:
- **Command name** (snake_case for Rust, camelCase for TS)
- **Parameters** and their types
- **Return type**
- **Which crate** provides the logic (identity-broker, uadp-client, agent-runtime)
- **Error cases**

### Step 2: Create Rust Command

File: `apps/desktop/src-tauri/src/commands/{domain}.rs`

```rust
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Serialize, Deserialize)]
pub struct CommandResponse {
    // fields matching what TS expects
}

#[tauri::command]
pub async fn command_name(
    param: ParamType,
    state: State<'_, AppState>,
) -> Result<CommandResponse, String> {
    // Call into shared crate
    state.inner().crate_instance
        .method(param)
        .await
        .map_err(|e| e.to_string())
}
```

Rules:
- Return `Result<T, String>` — Tauri serializes errors as strings
- Use `State<'_, AppState>` to access shared crate instances
- Serde types use `#[serde(rename_all = "camelCase")]` for TS compatibility
- Never expose private keys or raw crypto material in the response

### Step 3: Register Command

Add to `apps/desktop/src-tauri/src/main.rs`:

```rust
.invoke_handler(tauri::generate_handler![
    commands::domain::command_name,  // add here
])
```

### Step 4: Create TypeScript Wrapper

File: `apps/desktop/src/lib/commands/{domain}.ts`

```typescript
import { invoke } from '@tauri-apps/api/core';

export interface CommandResponse {
  // mirror Rust struct with camelCase
}

export async function commandName(param: ParamType): Promise<CommandResponse> {
  return invoke<CommandResponse>('command_name', { param });
}
```

### Step 5: Create Hook (if needed)

File: `apps/desktop/src/hooks/use{Domain}.ts`

```typescript
import { commandName } from '../lib/commands/{domain}';

export function useDomain() {
  // wrap in React Query or Zustand as appropriate
}
```

### Step 6: Verify

- `cargo check` — Rust compiles
- TypeScript types match Rust serde output exactly
- Error cases handled on both sides

## Examples

### Example: Add `uadp_fetch` command

User says: "Create a command to fetch UADP data from a service"

1. Rust: `commands/uadp.rs` with `uadp_fetch(service, action, params)`
2. Returns `UadpResponse` with `items: Vec<UadpObject>`
3. TS: `lib/commands/uadp.ts` with `uadpFetch()`
4. Hook: `useUADPFetch` wrapping with React Query

### Example: Add `passkey_register` command

User says: "Add passkey registration command"

1. Rust: `commands/identity.rs` with `passkey_register(service_domain)`
2. Returns `CreationChallengeResponse` (from webauthn-rs)
3. TS: `lib/commands/identity.ts` with `passkeyRegister()`
4. Hook: `usePasskey` with register/authenticate methods
