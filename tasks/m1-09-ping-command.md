---
id: m1-09
milestone: M1
area: RUST
status: pending
agent: rust-engineer
skill: tauri-command
---

# Basic Tauri ping command that responds from Rust

- `apps/desktop/src-tauri/src/commands/mod.rs` — module declarations
- `apps/desktop/src-tauri/src/commands/ping.rs` — `#[tauri::command] fn ping() -> String` returns "pong"
- Register in main.rs invoke_handler
- Verify IPC works from frontend: `invoke('ping')` returns "pong"
