# Astral plugin for Claude Code

A Claude Code plugin with:

- the skill `astral-testing` (`/astral:astral-testing`): when to use Astral,
  the Developer settings each tool needs, how to write, save and run
  reproducible browser tests over Astral's MCP server, how to read their
  reports and evidence, page performance checks, and the credential rules
  (never ask for or print secrets);
- the subagent `astral-tester` (`agents/astral-tester.md`): Claude delegates
  browser verification to it (check a change, reproduce a bug as a saved
  test, run tests or collections and explain failures, compare page
  performance). It loads the skill, inherits every tool including the
  `mcp__astral__*` ones, and returns pass or fail, the report path, the failed
  steps and the evidence.

## Install

The repository root holds the marketplace (`.claude-plugin/marketplace.json`):

```
/plugin install astral --marketplace Perseusoft/astral
```

or, in two steps, `/plugin marketplace add Perseusoft/astral` and
`/plugin install astral@astral`. From a local clone:
`/plugin marketplace add ./` at the repo root, or try it for one session with
`claude --plugin-dir ./integrations/claude-code`.

The plugin does not register the MCP server itself (the binary's path differs
per machine). Do that once with:

```
astral-mcp setup --client claude-code --project .     # this repo (.mcp.json)
astral-mcp setup --client claude-code                 # prints the user-scope command
```

Use either this plugin or `astral-mcp setup --client claude-code --skills`, not
both: each installs its own copy of the skill and the subagent.

See `docs/Astral_Integrations.md` for every supported client.
