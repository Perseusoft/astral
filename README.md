# Astral -- Agentic Browser

Astral is an AI-agent-driven browser that uses UADP (Universal Agentic Data Protocol) to let AI agents access user data via structured JSON instead of rendering HTML. Built with Tauri 2, Rust, and Solid.js, it runs on Windows, macOS, Linux, Android, and iOS from a single codebase.

**Rust | Tauri 2 | Solid.js | TypeScript | Tailwind CSS 4 | SQLite**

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
| [Local Plugins](docs/Astral_Plugins.md) | Local app plugins: discovery, pairing, plugin types, broker and UI |
| [Plugins SDK](docs/Astral_Plugins_SDK.md) | Plugin author guide: the `astral-plugin/1` HTTP + SSE contract, profiles, conformance suite |
| [Tasks](docs/TASKS.md) | Milestone task board (M1-M11) |
| [Ubuntu Setup](docs/SETUP_UBUNTU.md) | Ubuntu development environment setup |

## License

MIT
