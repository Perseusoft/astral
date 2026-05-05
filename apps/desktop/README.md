# Astral MVP — Testing Locally

## Prerequisites

- Node 20+, Rust stable, pnpm
- **Linux only**: `libsecret-1-dev` package + a running GNOME Keyring or KWallet session (required by the `keyring` crate for OS keychain access)
- macOS / Windows: nothing extra

## Setup

1. Install dependencies from the repo root:
   ```bash
   pnpm install
   ```

2. Copy the gateway env file and fill in the required values:
   ```bash
   cp packages/astral-gateway/.env.example packages/astral-gateway/.env
   ```
   At minimum set `JWT_SECRET` (32+ chars) and at least one LLM key. Free options:
   - `LLM_GROQ_API_KEY` — get at [console.groq.com](https://console.groq.com)
   - `LLM_CEREBRAS_API_KEY` — get at [cloud.cerebras.ai](https://cloud.cerebras.ai)

3. Start the gateway (listens on port 4030 by default):
   ```bash
   cd packages/astral-gateway && pnpm start
   ```

4. In a separate terminal, start the desktop app:
   ```bash
   cd apps/desktop && cargo tauri dev
   ```

## BYOK (optional)

Open Settings → Bring Your Own Keys, paste a provider API key, then hit Save + Test. Keys are written directly to your OS keychain (macOS Keychain / Windows Credential Manager / Linux libsecret) via `identity-broker::SecretStore`. They are never transmitted to Astral servers and the gateway never sees them.

## Known limits for MVP

- Anthropic BYOK is only available via OpenRouter (direct Anthropic key not yet wired)
- Streaming on the BYOK path is not yet implemented
- WebAuthn passkey flow is still stubbed in some code paths
