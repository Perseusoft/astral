---
id: m1-02
milestone: M1
area: INFRA
status: pending
agent: rust-engineer
skill: tauri-command
---

# Configure apps/desktop with Tauri 2 + Solid.js + Vite

- `apps/desktop/src-tauri/Cargo.toml` — Tauri app crate depending on workspace crates
- `apps/desktop/src-tauri/tauri.conf.json` — App config (Astral, window 1200x800, dark theme)
- `apps/desktop/src-tauri/src/main.rs` — Tauri entry point with invoke_handler
- `apps/desktop/src-tauri/src/lib.rs` — shared setup function
- `apps/desktop/src-tauri/capabilities/default.json` — Tauri v2 capabilities
- `apps/desktop/package.json` — Vite + Solid.js + Tailwind deps
- `apps/desktop/vite.config.ts` — Vite config with Solid plugin
- `apps/desktop/tsconfig.json`
- `apps/desktop/index.html` — entry HTML for Vite
