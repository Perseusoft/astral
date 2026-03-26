---
id: m1-01
milestone: M1
area: INFRA
status: pending
agent: rust-engineer
skill: monorepo-setup
---

# Initialize monorepo with pnpm workspaces + Cargo workspace

Create root workspace files:
- `Cargo.toml` — workspace root with members: apps/desktop/src-tauri, crates/identity-broker, crates/uadp-client, crates/agent-runtime
- `package.json` — workspace root with scripts (dev, build, test, type-check)
- `pnpm-workspace.yaml` — packages: apps/*, packages/*
- `.gitignore` — Rust (target/), Node (node_modules/), Tauri, IDE files

Shared workspace dependencies in Cargo.toml:
- serde 1 + serde_json 1, tokio 1, thiserror 2, tauri 2
