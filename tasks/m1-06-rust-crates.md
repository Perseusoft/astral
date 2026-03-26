---
id: m1-06
milestone: M1
area: INFRA
status: pending
agent: rust-engineer
skill: monorepo-setup
---

# Configure shared Rust crates

## crates/uadp-client
- `Cargo.toml` — deps: serde, reqwest, scraper, tokio
- `src/lib.rs` — module declarations (client, manifest, token, scraping)
- `src/client.rs` — UadpClient struct stub
- `src/manifest.rs` — Manifest struct + fetch stub
- `src/scraping.rs` — scraping adapter stub

## crates/identity-broker
- `Cargo.toml` — deps: serde, webauthn-rs, passkey-rs, sqlx, ring, keyring
- `src/lib.rs` — module declarations (webauthn, keystore, token)
- `src/webauthn.rs` — IdentityBroker struct stub
- `src/keystore.rs` — KeyStore trait stub
- `src/token.rs` — UadpToken struct

## crates/agent-runtime
- `Cargo.toml` — deps: serde, reqwest, tokio
- `src/lib.rs` — module declarations (intent, planner, llm, context)
- `src/intent.rs` — Intent enum (FetchData, ConfigChange, Chat)
- `src/llm.rs` — LlmClient struct stub
- `src/planner.rs` — Planner struct stub
- `src/context.rs` — ConversationContext struct
