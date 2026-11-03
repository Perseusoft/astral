# Changelog

All notable changes to Astral are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Developer mode: connect an AI coding agent to Astral over MCP, choose exactly which panels it may see, and watch what it does in an activity feed.
- One-click setup for popular MCP clients, with the connect command shown in a readable, copyable form.
- Agent tools are faster and cheaper to run: compact page snapshots, stable element references, and actions that wait for the page to settle.
- On macOS, clicks and keystrokes from an agent reach a page as real input.
- Separate browser profiles per project, so sign-ins and cookies stay apart.
- Clear a site's data or hard-reload a panel from its menu.
- A resources view showing memory and CPU per tab and per process.
- A "What's new" summary after Astral updates itself, which can be turned off in Settings.
- When an update is available, Settings shows its full release notes, grouped by section.
- Error Inbox in Developer mode: each browser panel shows a badge with its new errors, and opens a list of console errors, failed and slow API calls, and network failures, grouped by repeat and linked to the click that caused them.
- Error Inbox entries on localhost point to your original source code through source maps, and "Copy for AI" or "Ask AI" hands an error to a model with cookies and authorization headers removed.
- Connected AI coding agents can read the Error Inbox through the MCP `errors` and `error_detail` tools and get live updates as new errors arrive.
- The slow API threshold for the Error Inbox can be set in Settings > Developer.
- DevLab, a fake web app for trying out the developer tools: run `node tools/devlab/server.mjs`.
- Code mode for AI agents: with the new "Scripts" permission on (off by default), an agent can run a short JavaScript program inside Astral's sandbox that clicks, reads and filters across several tools and returns only the result, using a fraction of the tokens. Every step is still checked against your Developer settings and recorded in the audit log.
- An optional compact tool list for code mode, which shows agents only the script tool and a few essentials so their context stays small.
- Agents can filter network requests by status, duration, URL and method, and network and console listings are now one compact line per entry, using far fewer tokens; full headers and timing are available on request.

### Fixed

- Deleting a project profile now empties its cookie jar too.
- Error Inbox response previews no longer hide error codes such as `"code": "payment_gateway_error"`; only credentials (passwords, tokens, API keys, session ids, OAuth codes in URLs and similar) are redacted, and well-known API key formats are caught wherever they appear.

## [0.1.10] - 2026-10-21

### Added

- Streaming services get their own section in the Workspace sidebar, and each one shows what it is playing.

### Fixed

- A panel's menus open over its web page instead of hiding underneath it.
- A web page lands exactly on its panel after the panel appears or moves.

## [0.1.9] - 2026-10-20

### Added

- Links ask where to open instead of leaving for the system browser.
- Crunchyroll, Netflix and other streaming services open inside Astral, as a panel or as their own window.
- The top bar and the keyboard media keys know what a service is playing, and its video fits in a popover.
- Mini TV: a small window where a video keeps playing while you use the rest of Astral, with only one video playing at a time.
- One Connectors menu for every way Astral connects.
- Channels and playback in UADP, starting with an anime guide.

### Fixed

- Sign-in popups stay open long enough to finish signing you in.
- YouTube videos play again.

## [0.1.8] - 2026-10-09

### Added

- In web mode the search runs for free and the answer comes from the model you picked, with your own key.
- Pages are read once and shared: the second person to open the same link gets it almost instantly.
- Arrange the canvas in halves, thirds or quadrants, by menu or by dragging a panel to an edge.
- Drag selected text into the chat as context for your next question.

### Fixed

- The model you picked is remembered correctly after a restart.

## [0.1.7] - 2026-10-08

### Fixed

- In-app updates work on every platform: both Macs, Windows (MSI and setup.exe) and Linux (AppImage and .deb).

## [0.1.6] - 2026-10-07

### Added

- In-app updates: Astral checks for a newer version, tells you in Settings and installs it when you ask. Every update is signature-checked.
- Astral can read pages that do not speak UADP and turn them into structured content, clearly marked as derived.

### Fixed

- Two services answering one question appear side by side instead of on top of each other.
- A translated answer no longer leaves some paragraphs in the original language.
- The model you pick is the model that answers, and the status line says so when it cannot be.
- Native controls on Windows are drawn in dark mode.

## [0.1.5] - 2026-10-03

### Fixed

- Installed builds can reach your services again.
- Answers no longer land in a panel you had already closed.
- Demo mode only routes to the services it shows.

## [0.1.4] - 2026-10-03

### Added

- Web search in web mode.

### Fixed

- A lookup that fails is reported as a failure instead of being answered as small talk.
- The release manifest is always valid, so update checks can read it.

## [0.1.3] - 2026-10-02

### Fixed

- A brief outage of the services no longer turns Astral into a plain chatbot: it retries, remembers your services across restarts and tells you when they cannot be reached.

## [0.1.2] - 2026-10-02

### Added

- Services can bring their own look, logo and menu, shown inside a panel that is clearly theirs.
- Content is requested in your language, and machine-translated text is labelled, with the original one press away.
- Tooltips across the app.
- The first run shows astral.perseusoft.tech rendered through UADP.

### Fixed

- A service can no longer redirect a request, and your credentials, to another host.
- Fonts and logos no longer reach a publisher directly from your machine.
- The light theme has readable contrast.

## [0.1.1] - 2026-06-27

### Added

- Bring your own key for Anthropic and NVIDIA, with OpenRouter as the default provider.

### Changed

- Provider keys are stored more securely.

## [0.1.0-alpha.1] - 2026-05-09

### Added

- First public preview of Astral.

[Unreleased]: https://github.com/Perseusoft/astral/compare/v0.1.10...HEAD
[0.1.10]: https://github.com/Perseusoft/astral/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/Perseusoft/astral/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/Perseusoft/astral/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/Perseusoft/astral/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/Perseusoft/astral/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/Perseusoft/astral/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/Perseusoft/astral/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/Perseusoft/astral/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/Perseusoft/astral/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/Perseusoft/astral/compare/v0.1.0-alpha.1...v0.1.1
[0.1.0-alpha.1]: https://github.com/Perseusoft/astral/releases/tag/v0.1.0-alpha.1
