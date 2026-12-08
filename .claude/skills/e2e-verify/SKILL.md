---
name: e2e-verify
description: Runs Astral's end-to-end checks safely on the current OS - the astral-test headless runner against DevLab, and the desktop examples (collections_e2e, saved_tests_e2e, engine_e2e, devmcp_e2e, test_runs_e2e, devtools_feed_e2e, linux_panels_probe) that drive a real Tauri app over MCP. Use when the user says "run the e2e", "verify end to end", "run engine_e2e", "run the collections e2e", "check it on Linux", or after a change to crates/astral-mcp, crates/astral-test or apps/desktop/src-tauri/src/devmcp. Not for unit tests (cargo test, pnpm test), and not for verifying a web UI change through the running app's MCP tools (the qa-tester agent).
---

# Astral End-to-End Verification

> **Execution model**: follow `CLAUDE.md` → "Orchestration Model"; here the orchestrator picks what to run, and `runner` runs it (`rust-engineer` if a failure needs a fix).

Sources: `RELEASE.md` → "Lo que CI comprueba en cada PR", `docs/Astral_Tests.md` → "Plataformas" and "Verificación en Linux", `docs/Astral_Test_Runner.md`, and the header comment of each example.

## Safety rules

1. **Temporary `HOME`, always.** The desktop examples write `devmcp-settings.json`, `projects.json`, the audit log and test runs to `dirs::data_dir()/astral`. Run bare, that is the owner's real `~/Library/Application Support/astral` (or `~/.local/share/astral`), and the run overwrites their Developer-mode settings.
2. **Short `ASTRAL_DEV_DIR`.** The bridge talks to the app over `<dir>/mcp.sock`, and a Unix socket path is capped near 104 bytes. Use `/tmp`, not `$TMPDIR` (already about 50 bytes deep on macOS).
3. **Build with your normal `HOME`, run under the temporary one.** A toolchain manager's `cargo` shim (rustup, mise) does not find its configuration under a scratch `HOME`. So: `cargo build` first, then run the binary from `target/debug/examples/`.
4. **Run in the main checkout, on the work branch** (never a worktree; CLAUDE.md → Working Rules). The build shares `target/` with the owner's `cargo tauri dev`: tell the owner before a long build, and do not run it while they are recompiling.
5. **`HOME` does not isolate the OS keychain, so the examples never touch it.** Every example calls `keep_examples_offline()`, which switches identity-broker's `SecretStore` to process memory (#114, debug builds only). `ASTRAL_E2E_MEMORY_SECRETS=0` opts back in to the real keychain for the Linux CI leg of `engine_e2e`; it WILL prompt on macOS, so never set it there.
6. **Do not run `scripts/ci/desktop-e2e.sh` on a Windows machine whose Astral data matters**: there the scratch folder is a junction to the real `%APPDATA%` (see the script's header). Windows is CI-only (#34).
7. The examples open a real window. On macOS it appears on the owner's screen; say so before starting a long run.

`Demo1234!` below is DevLab's seeded demo password (`tools/devlab/server.mjs`), a public fixture value, not a secret.

## 1. Headless runner (any OS with Chrome, Chromium or Edge)

What CI's `e2e-runner` job runs:

```bash
cargo build --release -p astral-test
ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!' scripts/ci/astral-test-e2e.sh target/release/astral-test
```

It starts DevLab on `:4555` if nothing answers there, runs `astral-test doctor --engine cdp --probe`, then the `smoke` collection of `crates/astral-test/fixtures/devlab-ci` (4 tests, all expected to pass). Output goes to `./astral-test-results` (`junit.xml`, `doctor.json`, one folder per test). Exit codes: 0 passed, 1 a test failed, 2 configuration, 3 engine.

The fixture has six tests; `checkout-no-errors` and `wrong-greeting` fail on purpose and are not in `smoke`. A run of all six that shows 4 passed and 2 failed is the expected result, not a regression.

The engine's ignored live tests:

```bash
cargo test -p astral-test --test live -- --ignored
```

Lightpanda (`--engine lite`) is only used if the user installed it; never download it. Its comparison script is `crates/astral-test/scripts/lightpanda-spike.sh`.

## 2. Desktop examples through the script (`collections_e2e`, `saved_tests_e2e`)

What CI's `desktop-e2e` job runs. The script builds the bridge and the example, starts DevLab, and sets the temporary `HOME` and `ASTRAL_DEV_DIR`:

```bash
scripts/ci/desktop-e2e.sh collections_e2e          # macOS
scripts/ci/desktop-e2e.sh saved_tests_e2e
xvfb-run -a -s "-screen 0 1440x900x24" scripts/ci/desktop-e2e.sh collections_e2e   # Linux
```

The log and the copied reports land in `./desktop-e2e`. The script passes `SAVED_TESTS_E2E_URL` and `SAVED_TESTS_E2E_BRIDGE` only, so it fits exactly these two examples.

## 3. The other desktop examples (run by hand)

Each reads its own variables. The table is from the examples' sources; the header comment of each file has the original command.

| Example | Needs | Variables |
|---|---|---|
| `engine_e2e` | DevLab on 4555, the bridge, a keychain | `ENGINE_E2E_URL`, `ENGINE_E2E_BRIDGE`, optional `ENGINE_E2E_OUT` |
| `test_runs_e2e` | DevLab on **4557** (it resets DevLab's state), the bridge | `TEST_RUNS_E2E_URL`, `TEST_RUNS_E2E_BRIDGE` |
| `devmcp_e2e` | the fixture server on 18765, the bridge | `DEVMCP_E2E_PORT`, `DEVMCP_E2E_BRIDGE` |
| `devtools_feed_e2e` | any local page; DevLab on 4555 | `FEED_E2E_URL` |
| `linux_panels_probe` | Linux only, a display | optional `PANELS_PROBE_SHOTS` |

Pattern, shown for `engine_e2e`:

```bash
node tools/devlab/server.mjs --port 4555 &
cargo build -p astral-mcp
cargo build -p astral-desktop --example engine_e2e
HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
  ENGINE_E2E_URL=http://127.0.0.1:4555 ENGINE_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
  target/debug/examples/engine_e2e
```

For the others, change the example name and the variables:

```bash
# test_runs_e2e: its own DevLab, because it calls /__devlab/reset
node tools/devlab/server.mjs --port 4557 &
#   TEST_RUNS_E2E_URL=http://127.0.0.1:4557 TEST_RUNS_E2E_BRIDGE=$PWD/target/debug/astral-mcp

# devmcp_e2e: the fixture pages, on 18765 and (cross-origin) 18766
python3 crates/astral-mcp/tests/fixtures/server.py 18765 &
#   DEVMCP_E2E_PORT=18765 DEVMCP_E2E_BRIDGE=$PWD/target/debug/astral-mcp

# devtools_feed_e2e
#   FEED_E2E_URL=http://127.0.0.1:4555/
```

Each example prints one line per check and exits 1 on the first failure. Stop the servers you started when you are done.

## 4. Linux

The WebKitGTK engine (`devmcp/engine/gtk.rs`) and `linux_panels.rs` only run on Linux. What a run needs, beyond the build dependencies:

- a display: wrap the command in `xvfb-run -a -s "-screen 0 1440x900x24"`;
- a D-Bus session and an unlocked Secret Service (`gnome-keyring`) for anything that uses the keychain. `scripts/ci/desktop-e2e.sh` starts both; for a by-hand example, start them the way that script does (read its Linux block) before the run;
- software rendering: the script exports `WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 NO_AT_BRIDGE=1`.

Packages, as CI's `desktop-e2e` job installs them on Ubuntu:

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libfido2-dev libudev-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev libxdo-dev libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev \
  xvfb xauth dbus dbus-x11 gnome-keyring libsecret-tools
```

The panel probe:

```bash
cargo build -p astral-desktop --example linux_panels_probe
HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
  xvfb-run -a -s "-screen 0 1440x900x24" target/debug/examples/linux_panels_probe
```

**Container.** `docs/Astral_Tests.md` records the Linux verification in a `rust:1-trixie` container (WebKitGTK 2.54, Chromium 156) with the packages above. The repo has **no Dockerfile or script** for that container: the Dockerfiles that exist (`apps/landing`, `crates/prism-service`, `packages/astral-gateway`, `packages/astral-sentinel`) are service images, not test environments. Do not present a container command as the project's procedure. If a Linux run is needed from macOS, ask the owner how they start that container, or rely on the `desktop-e2e (ubuntu-latest)` and `e2e-runner (ubuntu-latest)` CI jobs.

## 5. Which OS proves what

| | Runs here | Otherwise |
|---|---|---|
| macOS (`engine/mac.rs`, WKWebView) | on a Mac | CI `desktop-e2e (macos-latest)` |
| Linux (`engine/gtk.rs`, `linux_panels.rs`) | on Linux or in the container | CI `desktop-e2e (ubuntu-latest)` |
| Windows (`engine/cdp.rs`, named pipe) | never: no Windows environment | CI only, `continue-on-error` (#34) |

A run on one OS says nothing about the others. For a change under `devmcp/engine/`, name the backends that were exercised and the ones that were only compiled.

## 6. Report

For each thing run: the exact command, the OS, the pass count from the output (for example "collections_e2e 19/19"), and where the artifacts are. Then the list of what was not run and why. Results are in English. If the work has an issue, add the same text to it with `gh issue comment <n> -R Perseusoft/astral --body-file <file>`.

## Command reference (moved from CLAUDE.md)

```bash
# DevLab: the local app under test (plain Node, no dependencies)
node tools/devlab/server.mjs              # http://127.0.0.1:4555

# astral-test: headless runner for .astral/tests (docs/Astral_Test_Runner.md)
cargo build --release -p astral-test
ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!' scripts/ci/astral-test-e2e.sh target/release/astral-test

# Desktop e2e examples (apps/desktop/src-tauri/examples/*_e2e.rs): a real Tauri
# app driven over MCP through the astral-mcp bridge. Each needs a temporary HOME
# and a short ASTRAL_DEV_DIR: run bare, it writes into the real
# ~/Library/Application Support/astral. The script sets both for
# collections_e2e and saved_tests_e2e (the examples that read SAVED_TESTS_E2E_*)
# plus engine_e2e (ENGINE_E2E_*). Every example calls keep_examples_offline(),
# which switches identity-broker's SecretStore to process memory and never
# touches the OS keychain (#114). That exists only in debug builds
# (cfg(debug_assertions); release.yml greps the built app for it) and only
# examples turn it on: a shell export cannot enable it for `cargo tauri dev`.
# ASTRAL_E2E_MEMORY_SECRETS=0 opts back in to the real keychain (the Linux CI
# leg of engine_e2e); that WILL prompt on macOS, do not use it there. Credentials
# a test needs are seeded by the example (engine_e2e) or secrets.local.json.
scripts/ci/desktop-e2e.sh collections_e2e                 # macOS
xvfb-run -a scripts/ci/desktop-e2e.sh collections_e2e     # Linux

# localsvc_e2e (#172): needs DevLab on 4561 and 4562 (LOCALSVC_E2E_PORTS=4561,4562 LOCALSVC_E2E_BRIDGE=$PWD/target/debug/astral-mcp); header has the command
# The other examples (engine_e2e, devmcp_e2e, test_runs_e2e, devtools_feed_e2e, requests_e2e)
# read their own variables; the exact command is in each file's header. Build
# first, then run the binary under the temporary HOME:
node tools/devlab/server.mjs --port 4555 &
cargo build -p astral-mcp && cargo build -p astral-desktop --example engine_e2e
HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
  ENGINE_E2E_URL=http://127.0.0.1:4555 ENGINE_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
  target/debug/examples/engine_e2e
# requests_e2e (saved API requests, #173; DevLab on 4565, ports 4566 and 4567 stay unused; MCP bridge as above)
HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev REQUESTS_E2E_URL=http://127.0.0.1:4565 REQUESTS_E2E_BRIDGE=$PWD/target/debug/astral-mcp target/debug/examples/requests_e2e
```

`Demo1234!` is DevLab's seeded demo password (`tools/devlab/server.mjs`), a public fixture value, not a secret.
