# Astral plugin for Claude Code

A Claude Code plugin with one skill, `astral-testing` (`/astral:astral-testing`):
when to use Astral, how to write, save and run reproducible browser tests over
Astral's MCP server, how to read their reports and evidence, and the credential
rules (never ask for or print secrets).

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

See `docs/Astral_Integrations.md` for every supported client.
