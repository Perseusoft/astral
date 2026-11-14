# Astral -- the agentic browser for the agentic era

Astral is a browser built for AI agents as much as for people. Agents read and act on structured data through UADP (Universal Agentic Data Protocol) instead of scraping HTML, and they can drive real browser tabs alongside you -- with your permission, and with every step visible. Built with Tauri 2, Rust, and Solid.js, it runs on Windows, macOS, Linux, Android, and iOS from a single codebase.

**Rust | Tauri 2 | Solid.js | TypeScript | Tailwind CSS 4 | SQLite**

## Features

- **UADP data, not HTML** -- services expose structured JSON that agents query directly; Astral renders it as native UI components.
- **Chat that browses (preview)** -- turn on Browse mode and the chat drives a browser tab on your device, step by step, with a Stop button. Uses your own OpenRouter key.
- **Your keys stay yours** -- bring your own LLM keys; they live in the OS keychain and never reach the frontend or the gateway.

### For developers: test your pages with agents

- **MCP server** -- connect Claude Code or any MCP client with one command; the agent drives the real tabs you share with it. You choose which tool groups it may use, and every action shows up in an activity feed and audit log.
- **Test runs with evidence** -- agents run step-by-step test flows and leave a readable report with a screenshot per step, network and console errors, and page performance (plus a video on macOS).
- **Saved, reproducible tests** -- a tested flow is saved in your repo (`.astral/tests`) linked to its ticket; open it in Astral and watch it replay with ▶ Play.
- **Credentials in the OS keychain** -- tests refer to credentials by name; Astral types the secret itself, the agent never sees it, and reports mask it.
- **DevTools shared with agents** -- Problems, Network, Console and Performance in a drawer under each tab, readable by agents through the same MCP tools.
- **Plugins (preview)** -- pair local apps with Astral and use them from inside the browser; an SDK and conformance suite are included for plugin authors.

Developer mode has an engine on macOS, Linux and Windows. It is verified on macOS and Linux and implemented but not yet verified on Windows; the video recording is macOS-only. The editor extension and the Claude Code plugin are not published yet. What is implemented, verified and distributed on each system is in the [platform matrix](docs/Astral_Developer.md#9-matriz-de-plataformas-y-capacidades) (in Spanish).

## Quick Start

### Prerequisites

- [Rust](https://rustup.rs/) (stable)
- [Node.js](https://nodejs.org/) 20+
- [pnpm](https://pnpm.io/) 9+
- [Tauri CLI](https://tauri.app/) (`cargo install tauri-cli --version '^2.0'`)
- Linux only: `sudo apt install -y libwebkit2gtk-4.1-dev libfido2-dev libudev-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev`

### Run

```bash
pnpm install
cd apps/desktop && cargo tauri dev
```

## Architecture

Monorepo with Cargo workspaces (Rust) and pnpm workspaces (TypeScript). The Rust backend handles identity, UADP data fetching, and the AI agent runtime. The frontend renders UADP-generated UI components -- not arbitrary web pages. Private keys never leave the device.

See `docs/` for full documentation.

## Documentation

| Document | Description |
|----------|-------------|
| [Repo Guide](docs/Astral_Repo_Guide.md) | Stack decisions, repo structure, build commands, CI/CD |
| [UADP Architecture](docs/UADP_Architecture.md) | Protocol design, authentication, autodiscovery, data format |
| [UADP Schema Registry](docs/UADP_Schema_Registry.md) | 52 canonical schema types, service categories, common actions |
| [UADP Flexibility](docs/UADP_Flexibility.md) | Extension namespace, AI hints, graceful degradation |
| [Render Layer](docs/Astral_RenderLayer.md) | ComponentConfig, Solid.js engine, UserProfile sync |
| [Developer Mode & Testing](docs/Astral_Developer.md) | Connect an agent over MCP, DevTools, test runs, saved tests, performance, chat Browse mode |
| [Developer Explorer Roadmap](docs/Astral_Dev_Explorer_Roadmap.md) | Proposed next steps for developer mode (DX-01 to DX-12) |
| [Saved Tests](docs/Astral_Tests.md) | Reproducible tests, `.astral/config.json`, credentials, page performance |
| [Test Runner](docs/Astral_Test_Runner.md) | `astral-test`: run saved tests headless in CI or locally, no bundled browser |
| [Integrations](docs/Astral_Integrations.md) | `astral-mcp setup` for each MCP client, AGENTS.md section, Claude Code plugin, VS Code extension |
| [Local Plugins](docs/Astral_Plugins.md) | Local app plugins: discovery, pairing, plugin types, broker and UI |
| [Plugins SDK](docs/Astral_Plugins_SDK.md) | Plugin author guide: the `astral-plugin/1` HTTP + SSE contract, profiles, conformance suite |
| [Tasks](docs/TASKS.md) | Milestone task board (M1-M11) |
| [Ubuntu Setup](docs/SETUP_UBUNTU.md) | Ubuntu development environment setup |

## License

Proprietary. Copyright © PerseuSoft. All rights reserved. The repository is private;
the UADP protocol specification is published separately at
[github.com/joseespana/uadp-protocol](https://github.com/joseespana/uadp-protocol).
