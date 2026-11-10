# Astral Tests

Run [Astral](https://github.com/Perseusoft/astral)'s saved browser tests
(`.astral/tests/*.astral.js`) from the editor's Test Explorer, headless,
with the same rules and evidence as the Astral app and CI.

Works in VS Code and in editors that install from
[Open VSX](https://open-vsx.org) (Cursor, Windsurf, Antigravity, VSCodium…).

## Requirements

- **`astral-test`** (the headless runner, `crates/astral-test`):
  `cargo install --path crates/astral-test` from the Astral repo, or set
  `astral.testBinary`. It needs a browser engine already installed: Google
  Chrome / Chromium / Edge (`cdp`) or Lightpanda (`lite`). Run
  **Astral: Run Doctor** to check.
- For ▶ Open in Astral and the MCP server: the **Astral app** running with
  Settings → Developer → MCP on, and `astral-mcp` (shipped with the app, or
  `astral.mcpBinary`).

## Features

- **Test Explorer**: every folder with `.astral/config.json` is a project;
  under it its collections (in run order) and the tests in no collection
  under *Ungrouped*. Edits to the config or to a test refresh the tree.
- **Run** uses `astral.engine` (`auto` = Lightpanda if installed, else
  Chrome). **Run with screenshots** always uses `--engine cdp`.
- **Failures where they happened**: the message sits on the failing
  `astral.expect…` (or the action on the failing target) inside the failing
  `astral.step`; expected/actual open as a diff; the details carry the URL,
  the accessibility-tree excerpt around the target, failing requests, console
  errors and the screenshot / DOM snapshot paths.
- **Env picker** (status bar): the project's envs from `.astral/config.json`;
  protected ones show a lock icon. On a protected env only `readOnly` tests that are approved in their header run (the extension uses `astral-test`, which trusts the header): the
  others are never sent and show up as skipped with the reason, and running
  `readOnly` tests there asks for confirmation first.
- **CodeLens** on saved tests: ▶ Run · ▶ Open in Astral (Astral shows the test
  in its Tests panel, paused, for you to press Play).
- **Astral: Open Report** shows the run's `report.html` in a locked-down
  webview (only files from that run's folder; no network); **Open Report in
  Browser** hands it to the default browser.
- **MCP**: on VS Code 1.101+ the Astral MCP server appears in *MCP: List
  Servers* with nothing to configure. Elsewhere, **Astral: Set Up MCP for This
  Workspace** runs `astral-mcp setup --client <editor> --project <folder>`.

## Settings

| Setting | Default | |
|---|---|---|
| `astral.testBinary` | *(PATH)* | Path to `astral-test` |
| `astral.mcpBinary` | *(PATH, then the app's copy)* | Path to `astral-mcp` |

Both binary paths have `machine` scope: they are read from your user settings
only, so a workspace (`.vscode/settings.json`) cannot choose which program the
extension runs.
| `astral.engine` | `auto` | `auto` \| `lite` \| `cdp` for Run |
| `astral.defaultEnv` | *(empty)* | Env used when none is picked in the status bar |

## Credentials

The extension never passes credentials on the command line and never logs
the environment. `astral-test` resolves them exactly as in a terminal:
`{"env": "ASTRAL_TEST_…"}` from the editor's environment, `{"local": "…"}`
from `.astral/secrets.local.json` (keep it in `.gitignore`). Keychain
credentials belong to the Astral app and are not available headless; the
runner says which variable to set instead.

## Where results go

Each project's artifacts (`report.html`, `report.json`, screenshots, DOM
snapshots) are written under the extension's workspace storage, one folder per
test, replaced by the next run of that test. The run's command line is logged
in the *Astral* output channel.

## Development

```bash
pnpm install --filter ./integrations/vscode
cd integrations/vscode
pnpm build          # dist/extension.js (esbuild)
pnpm test           # vitest
pnpm type-check
pnpm package        # astral-tests.vsix (vsce, no publishing)
```

Publishing (maintainers only, with the `perseusoft` publisher's tokens):
`pnpm publish:vsce` (Visual Studio Marketplace) and `pnpm publish:ovsx`
(Open VSX, `OVSX_PAT`).

More: `docs/Astral_Integrations.md` and `docs/Astral_Test_Runner.md` in the
Astral repo (Spanish).
