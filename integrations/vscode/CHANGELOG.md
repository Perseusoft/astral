# Changelog

## 0.1.0 (unreleased)

First version (Perseusoft/astral#38, P2).

- Test Explorer for Astral saved tests: projects with `.astral/config.json`,
  their collections and the tests in none ("Ungrouped"), from
  `astral-test list --json`, refreshed when the config or a test changes.
- Run profiles: **Run** (the `astral.engine` setting) and **Run with
  screenshots** (`--engine cdp`), driven by `astral-test run --reporter json`.
  Steps stream into the test output; failures show expected/actual as a diff
  at the failing expectation in the `.astral.js` file, with the URL, the DOM
  excerpt, failing requests, console errors and the evidence files.
- Env picker in the status bar; protected envs carry a lock. Tests that are
  not `readOnly` are never sent to a protected env (reported skipped with the
  CLI's refusal), and `readOnly` ones ask first.
- CodeLens on saved tests: ▶ Run and ▶ Open in Astral (through the running
  app's `test_open_in_astral` MCP tool).
- Astral: Open Report (webview with a strict CSP, limited to the run folder)
  and Open Report in Browser.
- The Astral MCP server for the editor's agent: registered through the MCP
  server definition provider API on VS Code 1.101+, or written with
  `astral-mcp setup` (Astral: Set Up MCP) elsewhere.
- English and Spanish UI.
