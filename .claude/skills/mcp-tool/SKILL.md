---
name: mcp-tool
description: Adds or changes a tool in Astral's MCP server (crates/astral-mcp), end to end. Use when the user says "add an MCP tool", "new tool for agents", "expose X over MCP", "add an astral.* function", "change what tool X returns", or when a change needs a new capability from the page engine (the Host or Engine trait). Not for Tauri IPC commands the frontend calls (tauri-command), and not for writing tests that use the tools (qa-tester).
---

# Astral MCP Tool

> **Execution model**: follow `CLAUDE.md` → "Orchestration Model". The orchestrating session plans; `rust-engineer` implements. Hand the docs step to the same agent.

A tool is declared once in a catalog and that single entry feeds `tools/list`, authorization, the `astral.*` script API and its help text. The work is keeping the places below in step. Read `docs/Astral_Developer.md` §2 and the module comments at the top of `policy.rs`, `tools.rs` and `server.rs` first.

## Step 1: Decide the shape

- **Name**: snake_case. Scripts get it as `astral.<camelCase>` automatically.
- **Group** (`ToolGroup` in `crates/astral-mcp/src/policy.rs`): `Read`, `Navigate`, `Interact`, `Network`, `Console`, `Screenshot`, `Evaluate`, `Errors`, `Script`, `Tests`. The group is the user's permission switch; `evaluate`, `passwordFields` and `script` are off by default. Put a tool in the least powerful group that is honest about what it does. A new group is a product decision for the owner, not part of this skill.
- **`needs_tab`**: `true` if the call names a `tabId`. The server then scope-checks the tab, and a missing tab must stay indistinguishable from an unshared one.
- **Does the existing engine already provide it?** Most tools are an `op` in the page library (`crates/astral-mcp/js/agent.js`, isolated world) or a read of captured data (`hub.rs`). Only add to the `Host` trait if the platform view itself must do something new (Step 4).

## Step 2: Declare it

`crates/astral-mcp/src/policy.rs`, in `CATALOG`:

```rust
ToolSpec {
    name: "tool_name",
    group: ToolGroup::Read,
    needs_tab: true,
    description: "One or two sentences for the agent: what it returns and when to use it.",
    args: &[
        TAB,
        ("argName", r#"{"type":"string","description":"…"}"#, false),
    ],
},
```

- Each arg is `(name, JSON Schema as a string, required)`. `every_schema_parses_and_names_its_tab` checks them.
- Descriptions and every string the tool returns are in English.
- Only add the name to `COMPACT_TOOLS` if an agent in code mode truly needs it outside `run_script`; to `BATCH_TOOLS` (`tools.rs`) only if it reads or acts on the batch's one tab and nothing more.

## Step 3: Implement it

`crates/astral-mcp/src/tools.rs`: add the arm for `"tool_name"` in the dispatch `match`, next to a tool of the same kind, and copy its pattern:

- read arguments with `arg_str` / `arg_u64` / `arg_bool`;
- call the page with `self.page(tab, op, args, timeout)`, or read the hub after `refresh_capture(host, id).await`;
- return the matching `Out` variant. **Anything that came from a page is untrusted**: use the variants that wrap it (`untrusted.rs`), never return page text bare;
- an action that may navigate records `nav::Before` and settles with `NavWatch`, like `click` does;
- nothing in a result may contain a credential value (`redact.rs`; `nothing_in_the_catalog_reaches_secrets`).

If the page must do something new, add the `op` to `crates/astral-mcp/js/agent.js` (isolated world) or `js/capture.js` (page world, capture only) and cover it in `crates/astral-mcp/tests/js/*.test.mjs`.

## Step 4: Only if the platform must do something new

1. Add a method to `Host` in `crates/astral-mcp/src/server.rs`. Give it a default that returns an error (as `page_state` and `native_input` do) unless every host can implement it.
2. Implement it in every host:
   - the app: `impl Host for DevMcp` in `apps/desktop/src-tauri/src/devmcp/mod.rs`, which calls the engine;
   - the engine: the `Engine` trait in `devmcp/engine/mod.rs` and **all four** backends, `mac.rs` (WKWebView), `cdp.rs` (WebView2), `gtk.rs` (WebKitGTK) and `stub.rs`. Shared CDP logic belongs in `crates/astral-mcp/src/cdp.rs`, which the headless runner reuses;
   - the headless runner: `impl Host for BrowserHost` in `crates/astral-test/src/host.rs`;
   - the test fakes: `struct Fake` in `crates/astral-mcp/tests/{actions,session,feed_refresh,test_runs,saved_tests}.rs` and in `src/inprocess.rs`.
3. A backend that cannot do it returns a clear error, and the docs' platform table says so. `cdp.rs` cannot be run here: there is no Windows environment (#34). Write it, keep it compiling (`cargo check --workspace --all-targets` runs it in CI on Windows), and report it as "not verified on Windows".

## Step 5: The script API and its help

`crates/astral-mcp/src/script.rs`:

- `returns()`: add a line if what a script gets back differs from the tool's JSON.
- The overview (what `astral.help()` returns with no topic) costs an agent context on every use, so it has a length budget. `help_is_lazy_and_says_what_is_off` asserts `all.len() < 7100`. A new tool adds a line. If the test fails, shorten the tool's first sentence or fold it into a one-line family the way `SAVED_TOOLS` is; **do not raise the number** without the owner's decision.
- `api_functions` is pinned by `fns.len() == CATALOG.len() - 1 + ALIASES.len()`; it follows the catalog by itself.

## Step 6: Tests

```bash
cargo test -p astral-mcp                 # policy, script help, tools against the Fake hosts, JS transforms (needs node)
cargo test -p astral-test                # if Host changed
cargo test -p astral-desktop             # if the engine or DevMcp changed
cargo clippy --all -- -D warnings -A dead_code -A unused_imports -A clippy::enum_variant_names
```

Add at least: a case in `crates/astral-mcp/tests/actions.rs` (or the file that matches the tool's family) that calls it through the server, and one for the off-group and unshared-tab refusals if it has new authorization behaviour (`every_group_gates_its_tools_on_call` and `scope_matrix` already cover the generic paths).

Then one end-to-end run against a real webview, with the `e2e-verify` skill: extend the example that owns the area (`devmcp_e2e.rs` for page tools, `engine_e2e.rs` for engine calls, `test_runs_e2e.rs` / `saved_tests_e2e.rs` / `collections_e2e.rs` for the tests group). These need a temporary `HOME`.

## Step 7: Docs (Spanish) and integrations

- `docs/Astral_Developer.md` §2 if the group table changes; `docs/Astral_Tests.md` for a tool in the `tests`, `network` or `read` groups documented there (tool tables, and the platform table in "Plataformas" if support differs per OS).
- If agents should reach for the tool by default, the short guides that ship to users mention tools by name: `integrations/agents-md/ASTRAL.md` and `integrations/claude-code/skills/astral-testing/SKILL.md` (English).
- `CHANGELOG.md` → `## [Unreleased]` → `### Added`.

## Step 8: Report

The tool's name, group and arguments; the tests added and their results; which engines ran it end to end and on which OS; and what was not verified.
