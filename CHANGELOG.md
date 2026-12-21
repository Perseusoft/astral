# Changelog

All notable changes to Astral are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.15] - 2026-12-21

### Added

- Agents can mark screenshots (#216): `annotate` on the `screenshot` tool and `astral.screenshot` draws arrows, circles, boxes, text, numbered step badges and a highlight on the page right before the picture, aimed with the same locators as actions or with coordinates. Marks use a fixed palette and are removed afterwards; password fields stay covered. Useful for guides, docs and test evidence.

### Fixed

- On macOS, the bar of agent windows and detached pages (banner, back/forward/address, "Shared with AI", find bar) is no longer partly hidden under the native title bar, and the page sits right below it (#217).

## [0.2.14] - 2026-12-17

### Added

- Local services panel (Developer mode): rows are grouped by project (Astral projects first, collapsible, remembered), single rows or whole groups can be hidden from the list without stopping anything, and a process can be stopped after a native confirmation, with "Force stop" when it survives. Actions show on hover or keyboard focus. Stopping is not available on Windows and not verified there.
- The landing site and docs are available in 12 locales (English, Spanish, Simplified Chinese, Hindi, Arabic, French, Brazilian Portuguese, Russian, Japanese, German, Polish, Italian) with typed catalogs, a language switcher, hreflang links and right-to-left layout for Arabic (#196).
- Astral continues where you left off (#209): the tabs and panels you had come back in the same order, each tab at the page it was on, with the same one in front. A new "On startup" setting in Settings → General switches to "Start fresh"; chat messages and notes still come back, and your saved workspace is kept so switching back loses nothing. A tab sitting on a sign-in return page is restored without its one-time parameters.
- Import an OpenAPI or Swagger document into Requests (#210), with Developer mode on: paste the JSON or a URL in the Paste box, preview the operations, variables and base URL, and save the ones you tick as saved requests grouped by tag. When a page is or links an API description (a spec URL, Swagger UI, Redoc, Scalar, RapiDoc), a strip above the page offers to import it; Astral only fetches it by itself from a public origin, and asks first for localhost and private networks. JSON only, up to 1 MB by URL, 5 MB pasted and 500 operations; credentials are never copied, and the import fails if the document changed since the preview.
- Scenarios, folders and collections in Requests (#212): a saved request can carry named scenarios (like the examples of a Swagger operation) whose fields replace the request's, picked when you run it and recorded in the history and the evidence; requests can be organised in folders (nested up to 3 levels) you create, rename, move with their subfolders, delete and reorder, and moved between them; and request collections run a list of requests (and scenarios) in order with live progress, an optional stop at the first failure and a cancel. In the panel, the editor has a Scenario picker (new, duplicate, rename, delete; a field you edit under a scenario becomes an override you can reset), the list is a tree of folders nested up to 3 levels (New subfolder, rename of the last segment, drag a folder onto another to move it with its subfolders, "Move folder to…", subtree request counts) you drag requests into and reorder (with a "Move to folder" menu for the keyboard; a drop that would nest too deep or put a folder inside itself is marked not allowed), and a Collections tab runs a collection with each item's status as it finishes and a summary. Importing an OpenAPI document turns every named example of a request body into a scenario. Agents get `request_run({id, scenario})`, `scenarios` in `request_save`, and the new `request_collections` and `request_collection_run` tools.
- Agents can set a project's Requests up end to end (#212): `request_openapi_import` previews an OpenAPI or Swagger document (operations, existing requests, base URL, variables, `specSha256`) and then imports it into a folder (one folder per tag under it, 3 levels at most), from a URL, pasted JSON or a file in the project; `request_folder`, `request_move` and `request_delete` organise folders and requests, `request_collection_save` and `request_collection_delete` manage collections, and `request_env` lists and edits the project's envs and variable references. None of them can run inside `run_script`. Deletes need `confirm: true` and then your approval in a native Astral dialog (a request, a folder with the number of requests going with it, or a collection): declined, closed or unanswered means nothing is deleted; a spec URL follows the rules of a request run (a first request to an unknown local port asks you); adding an env or pointing one at a new server in a project you added asks you in a native dialog; an agent can never turn off a protected env, delete one or re-point it; variables are references or non-secret values, and a secret value is refused (you enter it in the Requests panel).
- Agents can read a saved request in full and keep its scenarios (#212): `request_get` returns the whole request with every scenario, and `request_scenario` adds, updates, renames or deletes one scenario without rewriting the rest (a field set to `null` removes that override; a change made while you edited the file is refused instead of overwriting it). Deleting a scenario, and `request_save` with `replace: true` over an existing request, now ask for your approval in a native Astral dialog. Neither tool can run inside `run_script`.
- Private browsing (#213): a visible "New private window" button in the top bar and Cmd+Shift+N / Ctrl+Shift+N open a panel with nothing saved when it closes (no history, cookies, passwords or session restore). Private panels have their own violet frame, address bar and mask icon, plus a short hint on what is and is not kept. Sites opened in a private panel no longer appear in the Connectors menu. Not verified on Windows.
- Tabs in browser panels (#214): a browser panel can hold several tabs, with a tab strip (click, middle-click or × to close, drag to reorder, drag out to give a tab its own panel, "Move to new panel" and "Close other tabs" in its menu), Cmd+T (Ctrl+T on Windows and Linux) for a new tab in the focused panel, Cmd+W (Ctrl+W) to close one, which on macOS no longer closes Astral's window, and Cmd+Shift+] / [ or Ctrl+Tab to switch. Dropping a browser panel onto another asks whether to add it as a tab (joined without reloading; refused between private and normal or different project profiles) or just move it; dropping two other panels asks before merging them with AI. Hidden tabs keep their state, a private panel's new tabs are private, the workspace list names each panel after its page, and restored sessions keep each panel's tabs. Not verified on Windows.
- Real favicons for browser tabs: the tab strip, the panel header and the Workspace list show the page's own icon (falling back to the letter badge), and a tab or Workspace row tooltip shows the page title, site and short description. Astral reads the page's standard metadata (icons, description, Open Graph, theme colour) and fetches the icon itself, with no cookies and a size and redirect limit, from public addresses only (or from the page's own origin for a local page). SVG icons are not shown. Private tabs never cache icons. Private panels also keep their violet look and a mask marker in the Workspace list. Not verified on Windows, where the letter badge stays.

### Changed

- A browser panel is named after its page: the page title, or the site address without `www.` when the page has none (subdomains stay). Not verified on Windows, where the address is always shown.
- Compatibility (#212): saved requests with scenarios, or in nested folders, are not readable by Astral 0.2.13 (it rejects unknown keys). Everyone who shares the repository needs 0.2.14 or later before such requests are saved; requests without scenarios stay readable by 0.2.13.
- The agentic chat is opt-in (#209): it is off on new installs, with no sidebar or floating button, and turns on when you save a BYOK key or by hand in Settings → General. Existing users keep it. With it off, the input bar only searches and opens URLs, and turning it off also turns Browse mode off.

### Fixed

- Requests: dropping a request where it already was no longer moves it, panels shrunk to fit a smaller canvas get their size back when it grows, the panel no longer overwrites a collection changed by an agent, and a collection run cannot start twice.
- Requests set up by agents (#212), after review: replacing saved requests with an OpenAPI import, deleting an env and attaching a new secret reference to an env each ask in a native dialog (the secret one names the env, the origin it will be sent to and the variable names); a folder delete is refused if its requests changed while the dialog was open, and a missing folder gets no dialog; `baseUrl`, `env` and `$` names cannot be defined as variables (an existing config that has one keeps loading and the name is ignored with a warning); a collection's name and an env's URL are no longer in Astral's own result text; a folder rename reports what it could not update instead of failing after the move; names with no ASCII letters get a distinct request or collection id; a collection run takes its place before reading the file so an early cancel works, and its progress event carries the project.
- Local services: Force on a row that kept running after a stop shows only the force confirmation and sends SIGKILL, instead of asking to stop again and sending SIGTERM first.
- The Requests panel layout (#210): the left column no longer overflows its edge, the save actions moved to the editor header, and the recent calls and the import notice read cleanly.
- Panels no longer stick out past the window when it shrinks: free panels shrink and move back inside, a maximized panel follows the window, also for layouts restored at startup. The Requests panel adapts to its own width: the list becomes a drawer on narrow panels, Save turns into icon buttons, and Send stays visible (#212).

## [0.2.13] - 2026-12-08

### Added

- Ad and tracker blocking in browser panels on macOS (#19): EasyList and EasyPrivacy are downloaded when Astral runs (over HTTPS straight from their own addresses, refreshed when each list says it expires (between 1 and 7 days), nothing is bundled), converted to WebKit content rules and compiled once. Blocking is on by default, with a global switch and per-site exceptions kept by registrable domain that apply live (a site change reloads its tabs; a global change applies to the next page). A new tab gets the rules before its first request. Moving from an unblocked site to a blocked one blocks from the next page on, and Astral never reloads a sign-in return page (`code=`, `state=`, `token=` and similar) to apply them. `localhost`, `127.0.0.1`, `::1` and `*.local` are never blocked, and streaming services are left alone. A shield in each browser panel's toolbar shows the state for the page and switches the site on or off, and a "Content blocking" card in Settings holds the global switch and the filter lists with "Update lists now"; Linux and Windows have no blocking yet (not verified on Windows).
- The panel you are working in has an accent outline, so it is clear which one has the focus (#186). Clicking inside a browser page focuses and raises that panel, and the chat shows the outline too (the page click is detected natively on macOS only; not verified on Windows).
- Internal admin panel (Vue + PrimeVue) for downloads, error reports, installs and service health (#176). It runs only on the owner's machine (`packages/astral-admin`, a local server that needs a key generated at each launch) and is not part of the desktop app; the downloads Worker keeps only download counting.
- Gateway: operator-only admin endpoints for grouped error reports and active installs per version and OS (#176).
- Error reports from installs open GitHub issues automatically, one per fingerprint (#176).
- DevLab serves an OpenAPI spec with Swagger UI at /docs and Scalar at /scalar (#175).
- Saved API requests (#173), with Developer mode on: test an API from Astral without Postman or curl. A request is a file in `.astral/requests/` (committed with the repo) with `{{variables}}`, assertions (status, time, body text, JSON paths, headers) and timings (DNS, time to first byte, download; with repeats, min, median, p95 and max, the first run counted as cold). Run it from the new Requests panel (Cmd or Ctrl + Enter, repeat ×N, a Demo mode with large type for recordings) or from your AI agent with `request_list`, `request_run`, `request_save`, `request_history` and `request_evidence`, a "Saved API requests" switch that is on by default; `astral.request` does the same inside scripts and saved tests. Save a call from Network ("Save as request"), paste a curl command, JSON or HAR entry, or pick one of the recent calls Astral remembers for the page (localhost and your projects' environments only). Credentials are variables kept in the OS keychain, bound to the environment they belong to: they are sent but never shown to you, the agent, a log or a report. Requests go from Astral itself to localhost or to your projects' environments (no cookies, no redirects, no proxy, DNS pinned, link-local and cloud metadata addresses always refused); a write on a protected environment asks you in a native dialog every time, and so does a first request to a localhost port no project declares. "Export evidence" writes a markdown file for the ticket (request, response, timings, assertions, a replay command) into `.astral/exports/requests/`. Corporate proxies are not supported yet. Not verified on Windows.
- Local services (#172), with Developer mode on: the dev servers running on your computer (listening processes on loopback, and Docker containers that publish a port, read through Docker's socket with a single container-list request) in a panel under Tests, and to your AI agent as the `services_list` tool. Only what a developer runs is shown by default; each service can be checked with an HTTP request to its own loopback port (no redirects followed, never a database port). The tool is on by default as its own "Local services" switch in Settings → Developer and is not callable from `run_script`. Its output marks which connected agent a service belongs to only when it is certain, and a project can set another health path per port under `services` in `.astral/config.json`. Not verified on Windows.
- `astral-mcp setup --client copilot-jetbrains` registers Astral for GitHub Copilot in JetBrains IDEs (IntelliJ, DataGrip, PyCharm and others) in `~/.config/github-copilot/intellij/mcp.json` (#171), keeping the IDE's own entries, and the same client is in the one-click list in Settings → Developer. `copilot` still means VS Code and `jetbrains` still prints the AI Assistant steps. Not verified on Windows (the `%LOCALAPPDATA%` location is unconfirmed).
- The password manager offers logins saved for other sites (#170). On a `localhost`, `127.0.0.1` or `[::1]` page, the suggestion list also shows the logins saved for any other port or loopback address (for example `localhost:3000` when you open `localhost:3001`), after the ones for the exact origin and labelled with where they come from. For any other site, "Use a login from another site…" (in the key menu, and as "Other site…" in the suggestion list) opens a searchable list of every saved login; nothing from another site is ever suggested on its own, on public pages or anywhere else. Nothing is filled until you choose one login, and putting a login from a different public site into a page first asks you in a native dialog naming both sites. After filling one from another local port Astral asks whether to also save it for the page you are on and copies it, keychain to keychain, as a new login (it never overwrites one you already have there, and it is never offered for public sites). Hosts are matched by their parsed origin, so `localhost.evil.com` or `127.0.0.1.nip.io` are not loopback. The password still never reaches the interface or an agent. Filling works on macOS only (Linux has no fill today); not verified on Windows.

### Changed

- macOS builds are signed with a Developer ID and notarized (#174), and so are the bundled `astral-mcp` and `astrald`. Because the signature is now stable between versions, macOS stops asking again for keychain access on every update: you approve it once more after this update and then no more. Debug builds made from the repo are signed with a development identity for the same reason.

### Fixed

- Every button in a browser panel's toolbar (shield, bookmark star, saved passwords key, DevTools, zoom, reader, back, forward, reload) now shows its tooltip: it appears above the button, because the page's native view covers anything drawn below the bar. The find-match marks on the page edge have one too.
- Astral stops asking the UADP host to register a session when it answers 404 or 405 (the host has no auth route), instead of retrying and logging a warning every 30 seconds (#189).
- After a relaunch, a streaming panel's page no longer appears too large and offset: the window can no longer rescale it behind the panel's back (#190).
- After a relaunch, a restored browser panel's page appeared too large and offset until you moved the panel. The page is now placed inside its panel from the first frame, and a window resize no longer rescales it behind the panel's back.
- The error report preview has a Copy button and live pages no longer draw over it.
- Astral no longer crashes when it reads the address of a browser page that has none yet, for example right after an agent opens a tab (#188). The webview library is updated (wry 0.57.4) so a navigation with no address cannot panic on the page-load path either, and a fresh agent tab is still shared automatically by an origin rule.
- A browser page now disappears as soon as its panel starts to close, minimize or go to the sidebar, instead of staying on screen at its old position until the animation ends.
- On macOS, the URL suggestions and other small popovers (model picker, UADP inspector) over a browser panel cut a hole in the live page instead of pausing every browser panel with "Preview paused" (#185). Not verified on Windows or Linux, where they still pause the panels.
- macOS: a browser panel under the chat, the sidebars or a notice stays live; only the covered part is cut out instead of the whole page pausing (#185). Windows and Linux are unchanged.
- Astral no longer crashes when a tab is opened, closed or shared while an AI agent is connected over MCP (#184): the server's change notifications were started from a thread without an async runtime.
- Dragging a panel to the left or right edge of the canvas offers the half again (#183). The quarter is offered only near a real corner; before, the top and bottom 30% of each side edge counted as a corner, so a drag by the header almost always proposed a quarter. Not verified on Windows.
- macOS: a panel can be dragged over a browser panel behind it without the click going to the page behind (#182). Astral now decides which view gets a click under a mask itself, instead of relying on macOS asking the page's view. Checked with real mouse events in the end-to-end example; the original report has not been reproduced there, so it still needs confirming in the app. Windows and Linux are unchanged.
- On Windows, the line `astral-mcp setup` gives you to paste into a terminal quotes the path for cmd and PowerShell, and Windows builds ship the skill and the subagent with LF line endings, so updating the managed skills works (#34). Not verified on Windows.
- On Windows, Developer mode (MCP) does not start when Astral runs as administrator, and Settings → Developer explains why; run Astral without "Run as administrator" (#34). An elevated process cannot safely create the Developer mode folder, and a non-elevated process of the same user can no longer drive an elevated Astral. Not verified on Windows.
- Cmd+R reloads the tab and Shift+Cmd+R reloads it without the cache (#169), also while the keyboard focus is inside the page; before, Cmd+R did nothing and Shift+Cmd+R only worked with focus in Astral's own UI. They are View → Reload and Hard Reload in the macOS menu and act on the frontmost browser panel, or on the tab in a detached window; with no browser panel they do nothing and never reload Astral itself. F5, Ctrl+F5 and Ctrl+R work only while Astral's own UI has focus (Windows and Linux have no menu to hold them). Not verified on Windows.
- When a browser panel sits in front of another one, its header, address bar, borders and resize corner take your clicks and drags again (#166). In 0.2.12 they were drawn above the page behind, but every click there went to that page (it selected text instead of moving the panel), so the claim that clicks follow what is drawn did not hold in the app. Where the page behind is visible, clicks still reach it. Checked on macOS in a standalone WebKit reproduction and with unit tests; the end-to-end check with real clicks passed in some runs but is not yet reliable. Windows and Linux are unchanged (they hide a covered panel instead).

## [0.2.12] - 2026-12-02

### Changed

- Releases are served from `downloads.astrallab.dev` (#154): the download page, the docs, `latest.json` and the `astral-test` manifest point there. The old host, `downloads.perseusoft.tech`, keeps working as a second custom domain of the same bucket, because installed apps up to 0.2.11 poll it for updates. From this version on the app tries the new host first and the old one as a fallback for the update check only: installers are downloaded from the primary host, so both hosts must stay up. The release workflow now stops before building if either host does not serve `latest.json`, and the downloads counter (not deployed yet) counts both hosts. Not verified on Windows.

### Added

- Your agents can run saved tests while Astral is closed (#160). A small background service, `astrald`, takes `test_list`, `test_get`, `test_run`, `collections_list`, `collection_run`, `test_runs_list`, `test_run_get` and `test_history` when Astral is not open, runs them in a headless Chrome or Chromium already installed on your computer (Lightpanda if you set `ASTRAL_LIGHTPANDA`), and the result says `ranBy: "background service"`. Same rules as in the app: your Developer settings, protected envs and the readOnly approvals you gave in Astral, and keychain credentials read only inside the service, never shown to the agent. Reports go to the same place, so Astral lists them when you open it. Every other tool still opens Astral. The service only exists while an agent needs it: the system starts it on the first connection, it stops after 5 idle minutes (measured at about 11 MB of memory and no CPU while idle), and it starts again by itself if it crashes. After 5 crashes in 5 minutes it stops, and Settings → Developer says "Background service stopped after repeated crashes" with the last error and a Restart button. It is installed only while Developer mode and the new setting "Keep agents available in the background" (on by default) are both on, and turning either off removes it; Stop cuts it off like any agent. Checked end to end on macOS, including the system's own launcher (socket start, restart after a crash, giving up); on Linux the systemd units are tested but not run, and the Windows scheduled task is not verified on Windows.
- Your agents learn what is new in Astral by themselves (#167). When Astral starts on a new version it refreshes the Claude Code skill and subagent and the `AGENTS.md` section it installed earlier (only files carrying its marker, each backed up first, never your own files) and tells you with a notice: "Updated the Claude Code skill with what's new in 0.2.12". The new Developer setting `autoUpdateAgentFiles` is on by default; with it off, or if a write failed, you get a notice with an Update button, and the agent is told to ask you to update. The server instructions now end with a "New in <version>" list of new tools and modes, also readable as the MCP resource `astral://whats-new` and the prompt `whats-new`, so an agent without the skill learns it in its first session. Checked with unit tests under a temporary home and a scripted MCP session; not verified on Windows.
- A tab belongs to the agent that opened it (#165). Another MCP client can no longer navigate, click, type, reload, evaluate, send on its streams, bring forward or close a tab another agent opened with `open_tab`, and it cannot read it either unless you shared that tab yourself with the share toggle (then it may read it, never drive it). The refusal names the owner and tells the agent to open its own tab. Tabs you opened and shared still work for every connected agent, and you can always act from the app. Two windows of the same client, or two clients with the same name, are separate agents. Ownership lasts until the tab is closed and survives the agent's bridge reconnecting (#148); a client that restarts opens a new tab. `open_tab` now also returns the tab's `window`, and `list_tabs` says which tabs are `mine` and names the `owner` of another agent's tab (without its address or title). Checked end to end on macOS with two clients; not verified on Windows or Linux.
- The DevTools drawer can read a tab's stream connections (#161): the new `devtools_streams` command returns the tab's WebSockets, server-sent events and streamed fetches, or one stream's messages, with the same redaction as the agent's tools.
- The DevTools drawer has a "Streams" tab (#161): the tab's WebSockets, server-sent events and streamed fetches on the left, the selected one's messages on the right with direction, time, size, JSON you can expand, binary as size and hex, and an AI badge on messages an agent sent. It follows the newest message until you scroll up, can be filtered by text and direction, and refreshes every second only while it is showing. If the page was opened before Astral could watch it, the tab asks you to reload it. It is available to everyone, with Developer mode off too. Checked in component tests only; not run in the app yet, and not verified on Windows or Linux.
- Agents can watch a page's live connections (#161): WebSockets, server-sent events (`EventSource`) and fetches whose body streams (`text/event-stream`, NDJSON, or text that arrives in spread-out chunks). `streams_list` lists them, `stream_messages` reads the last 500 messages of one in both directions (text up to 64 KB, binary as its size and the first 64 bytes in hex, each with its time) with a cursor, and `stream_wait` waits for a message that matches a text, a regular expression or a JSON path. Credentials in the URL and in the messages are redacted, and message contents only show where the tab keeps bodies for agents (the Network group). Scripts and saved tests get `astral.streams.list/messages/wait` and `astral.expect.stream(...)`, which is written into the report as an assertion. The page behaves exactly as before: the wrapping keeps `instanceof`, `readyState`, handlers and `addEventListener`, and a streamed fetch is read from a copy. Only what the page opens in its main frame after Astral starts watching the tab is seen: a socket opened in a Worker or an iframe, or before that, is not (`astral-test` with Chrome also sees a Worker's sockets). Run end to end in a real WKWebView on macOS (against DevLab's new `/streams.html`) and in `astral-test` with Chrome; Linux and Windows compile but are not verified, and nothing was checked on Windows.
- `stream_send` and `astral.streams.send` (#161): an agent can send a message on a WebSocket the page opened, as if the page had, to see how a service answers a particular, malformed or out-of-order message. It is its own tool group (**Send to streams**), off by default, because with it on the agent acts on a live service with your session. Only on a tab shared with AI, only on a socket that is open and that the page opened (never a new connection; an `EventSource` or a streamed fetch is one-way), at most 1 MB, and refused on a protected env. The message is listed with `initiator: "agent"`, written in the test report and announced to the app (`devmcp:stream-send`) before it goes out. `astral-test` needs `--allow-stream-send`. The Settings switch and the notice on the panel are not in the app yet, so for now it is switched on with `groups.streamSend` in `devmcp-settings.json` in Astral's data folder. Not verified on Windows or Linux.
- Overlapping browser panels stay live (#166): a panel behind another one keeps showing the part of its page you can see and keeps running (timers, animations and network do not pause, and `document.visibilityState` stays `visible`), instead of turning into "Preview paused". The panels' pages are stacked in the same order as the canvas, and the page behind is cut out where the header of the panel in front, a menu, a popover or a dialog must show; clicks there reach that header or menu, not the page behind. An agent's screenshot of a covered panel is the whole page. macOS only for now, checked end to end; on Windows and Linux a covered panel is still paused with the placeholder as before (not verified on Windows).
- Browser panels can move into a window of their own without reloading (#165): `browser_detach` and `browser_attach` move the page's webview between Astral's window and a native window with a small bar on top (address, shared-with-AI mark, back/forward/reload, find, zoom, "Return to canvas"). Closing the window puts the panel back, and a panel that was out when Astral closed comes back in its window. In Developer mode, each MCP agent's tabs open in a window of that agent (titled "Claude Code · astral"), so several agents can test side by side; the new Developer setting `agentWindows` is on by default. `open_tab` takes `window` (`main`, `new` or a window id) and `profile: "ephemeral"` (a private cookie jar), `list_tabs` reports each tab's `window`, and `activate_tab` raises that window inside Astral without taking focus from another app. Checked end to end on macOS only; Windows is compiled but not verified, and on Linux windows for tabs are switched off. The bar's interface in the app is a placeholder for now.
- The `astral-mcp` bridge no longer fails when Astral is closed, and an agent does not need restarting when Astral does (#159). With Astral closed it still answers `initialize` and lists the tools (the last list it saw, or the built-in catalogue), so Claude Code, Codex or Cursor does not mark Astral as failed. The first tool call that needs Astral opens it for you without asking, if Developer mode was on, waits up to 30 seconds and carries on; if it cannot start you get a clear error, and it tries once a minute at most. With Developer mode off nothing is ever opened and the error says how to turn it on. Astral now keeps its connection token across restarts, so a running agent reconnects by itself; pressing Stop, or turning Developer mode off and on, still cuts every agent off and it must be restarted. Tested against a fake app on a Unix socket; the opening commands for Windows and for a real Linux install are not verified, and nothing was checked on Windows.
- `activate_tab` and `close_tab` for agents (#162). `activate_tab` brings a shared tab's panel to the front of the canvas without raising Astral's window over the app you are using. `close_tab` closes a tab the agent opened with `open_tab`; closing one you opened needs the new opt-in group **Manage tabs** (off by default, marked risky). It never closes the last tab, and refuses a tab with a half-filled form unless `force: true`.
- A shared tab is no longer paused while an agent is connected (#162): its panel is parked off-screen without hiding it, so `requestAnimationFrame`, timers and animations keep running and `document.visibilityState` reads `visible`. macOS also sets `inactiveSchedulingPolicy` to none (macOS 14 or later); it is reverted when the tab is unshared, the agent disconnects or Developer mode goes off. The tab keeps using CPU while it is out of sight. Checked on macOS only; the Windows (WebView2) code is compiled in CI but not verified, and WebKitGTK has no equivalent.
- Share tabs with AI automatically by origin (#162): rules of one exact origin (scheme, host and port) in `devmcp-autoshare.json`, off by default. Local origins are accepted as they are; a public origin needs an explicit confirmation. The rules are edited in Settings → Developer. A tab a rule shared is unshared when it navigates to an origin no rule lists; one shared by hand is not. Not verified on Windows or Linux.
- Snap layouts for panels (#164): drag a panel to the left or right edge of the canvas to take that half, to a corner to take a quarter, or to the top edge to fill the canvas, with a preview before you let go (hold Alt/Option to turn it off). Ctrl+Option+Left/Right/Up do the same from the keyboard, Ctrl+Option+U/I/J/K are the four corners and Ctrl+Option+Down puts the panel back to its old size (Ctrl+Alt on Windows and Linux). Panels snapped side by side share their edge: drag the gap between them and both resize together, without gaps or overlaps, never below a readable size; drag a panel out and it leaves the group. The layout is saved with your workspace and scales with the window. Unit and component tested; not yet checked in the running app, and not verified on Windows or Linux.
- `upload` and `astral.upload` (#151): an agent can put files into a page's `<input type=file>`, like Playwright's `setInputFiles`, and the page gets `input` and `change`. It only attaches; the agent clicks the page's own button to send. It reads only files inside the MCP client's project root (the one `.astral/` comes from) and folders you add in Settings, never a hidden file or folder (`.env`, `.git`, `.astral/`), never anything the project's `.gitignore` matches (unless you allow ignored files for a folder you added), never through a symlink that leaves those folders, only regular files, at most 25 MB a file, 50 MB and 10 files a call. Astral reads the bytes itself and the page never sees a path. It is refused on a protected env. Each upload shows a label with the file names on the tab and is recorded in test reports. It is off by default: it is its own tool group (`upload`), because with it on the agent can move files from your computer into a web page. `astral-test` needs `--allow-upload`. The DevLab app has an `/upload` page to try it. Covered by unit and integration tests with a scripted page; not yet run end to end in a real webview, and not verified on Windows or Linux.
- Locators accept a CSS selector (#144): `{css}`, alone or with `role`, `name`, `text` and `nth`, for elements without an accessible name (a `contenteditable`, a custom widget). It looks in the document, open shadow roots and same-origin iframes; a selector that cannot be parsed is a clear error.
- `type` with no `ref` or `locator` types into the element that has focus (#143), as `press_key` already did; with nothing editable focused it fails and says to pass a ref or click the field first.
- `find` says what covers an element (#145): each match has `obscuredBy` (an open popup, or null), and when nothing matches but elements sit under an `aria-hidden` or `inert` page (a date picker, a modal), `hiddenByDialog` lists them and a locator error names them and what covers them. It suggests closing the popup only when a dialog or popover is really open.
- `read_page` always returns the readable text, headings and links in `readable`, also on pages Prism typed, and when the text is empty `readable.emptyBecause` lists why (still loading, nothing rendered, custom elements that may hold a closed shadow root, iframes, text hidden by CSS) (#147).
- `network_requests` includes requests an agent makes from `evaluate`, marked `initiator: "agent"` (#149), redacted like the page's own and with bodies only where the tab keeps bodies.
- `screenshot {devtools: true}` returns what you see (#150): two images, the page (with the same masks) and your own DevTools drawer for that tab, in whatever view it is in; open it first with `devtools_show`. It needs the read, network and console groups and is refused when it cannot be guaranteed: the drawer holds history from before the tab was shared with AI, the tab's capture keeps no bodies for agents, a menu or dialog is on top, or the drawer changed while it was photographed. It cannot be combined with `fullPage`, `selector`, `clip`, `scale` or `drawer`, and it is not available in `run_script` or a test. Unit-tested only; not run in the real app yet, and not verified on Windows or Linux.
- When a tab opens a popup (a sign-in, `window.open`), the agent's next result says so, with the popup's origin (#152). A popup is not a tab and cannot be driven; the tab keeps its id through navigation and sign-in, and only its page changes.
- The `astral-mcp` bridge reconnects when its connection to Astral drops mid-session (#148). Every request the client sends meanwhile gets an error answer (also one that was in flight, one cut half-way through and one longer than 64 KB) instead of silence, and when Astral is back the bridge resumes the session and tells the client the tool list may have changed. It still ends, and the client has to restart the MCP server, when the token changed: you pressed Stop, turned Developer mode off and on, or restarted Astral. Stop now cuts the old token even if the new one cannot be written to disk. Tested against a fake app on a Unix socket; not verified on Windows.
- The address bar shows your recent and most visited pages as soon as you click it, before you type (#155).
- Find in page and zoom for browser tabs (#156): Cmd/Ctrl+F opens a find strip with the match count and a rail beside the page that marks where each match is; Cmd/Ctrl+G and Shift+Cmd/Ctrl+G move between matches, Esc closes it. Cmd/Ctrl + and − and 0 zoom through a dial on the panel. Not verified on Windows or Linux.

### Fixed

- A tool call sent right behind `initialize` could be treated as coming from an unnamed client, so the new tab of an agent was opened without its client name (and so in no agent window).

### Changed

- Demo Mode is off by default (#142). A fresh install starts with Demo Mode off, and the app and the interface now agree that a missing setting means off; turn it on from the demo switch if you want it.
- `press_key` with Backspace, or Alt/Cmd+Arrow, and no text field focused (#146) no longer takes the tab back in its history. With `input=auto` (the default) the key goes to the page only, as a synthetic event, and the result says so; with `input=native` it is refused. When focus is in a cross-origin frame or a closed shadow root, Astral cannot tell, so the native key is sent and the result says it may go back. `press_key` also reports a navigation any key started (`navigated`, `url`), not only Enter and Space; it waits 120 ms after a key to check, and a change of the URL's `#fragment` alone does not count.
- Settings, Developer marks the `upload` group as risky, like `evaluate` and `fetch`, because it moves data off your machine. It stays off by default (#151).
- Developer tools stay out of the way when Developer mode is off (#158): the Tests row and panel, Resources, the panel Dev menu and the Error Inbox only appear once you turn Developer mode on in Settings, and nothing you saved is deleted. DevTools stays available to everyone; its Tests button opens Settings to turn Developer mode on.

### Fixed

- Browser tabs an agent opens (and drill-downs placed beside their source) now open inside the canvas, not under the input bar, and a lone panel is centred (#141).
- The upload notice on the panel (#151) says a file "is attaching" instead of "attached", because it appears before the bytes are sent.

## [0.2.11] - 2026-11-26

### Added

- Visual refresh (#122). Settings is redesigned: options sit in grouped cards, text is readable in the light theme, and errors are explained in plain words with a Retry button. The Settings window now works as a dialog: Escape closes it (only the innermost dialog when one is open inside it) and its tabs can be used from the keyboard. The workspace sidebar is redesigned with Open and Library sections, a filter, Settings at the bottom and keyboard navigation; the Library sections start collapsed. In Spanish, the Developer tab is now called "Desarrollador".
- Address-bar history (#132). Typing in the "Open URL" bar or a browser panel's address bar now suggests pages you visited and your bookmarks, above the search suggestions. It is stored only on your computer, never for private tabs; press Shift+Delete (Shift+Backspace on Mac) on a suggestion to forget it, or turn it off or clear it in Settings, General, History.
- Double-clicking an empty area of the top bar maximizes or restores the window (#133). Before, only the bare bar background responded; the status text, spacers and button groups swallowed the click.
- Screenshots as evidence (#134, #136, #139). `screenshot` takes `selector` or `clip: {x, y, w, h}` for one region and `scale` from 1 to 3 for more pixels (output capped at 4096 px a side and 8 MiB; out-of-range values are refused). `mask: [selectors]` paints opaque boxes over elements before the image is taken, and password fields are always covered, in agent screenshots and test runs (best effort, not a guarantee: not iframes or canvas; a page that removes or hides the cover gets no image, and recorded frames and the layout check's picture are masked the same way). `drawer: true` draws the DevTools Network panel over the page from the same redacted capture `network_requests` returns, optionally opened on one request's Response, Preview or Timing (`requestId`, `detail`); it never shows headers. `devtools_show` takes `detail: response|preview|timing` to open that tab of a request in the user's drawer.
- Tabs (#135): a tab keeps its id while it exists (reloads, hard reloads and navigations), and a new tab never inherits the permission to share (sharing stays a user action; `list_tabs` says so when a shared tab was closed). `list_tabs({url})` finds a shared tab by origin or URL prefix and looks at shared tabs only. When a shared tab's own requests start answering 401 or 403 after earlier successes, `network_requests`, `network_stats` and `list_tabs` add a "session looks expired" hint taken from the network log the agent can already read. Verified in a real macOS webview; not verified on Windows or Linux.
- Export a test run's evidence (#137): the new `test_run_export` tool copies a run's `report.html` and screenshots (already redacted) to `<project>/.astral/exports/<run-id>/`, or to Astral's exports folder when no project is known. The agent passes only the run id, never a path: the folder is checked (no `..`, no symlink leaving the root, regular files only). Nothing is uploaded; the agent attaches the folder with its own connector. A folder chosen in Settings is not available yet. `astral-test --out` already writes the same files. Verified on macOS; not verified on Windows.
- `astral.fetch(url, init)` in `run_script` (#138): a request made from the tab's page with its own session, same origin only (a path or an absolute URL on the tab's origin; another host, scheme, port or a URL with a user name is refused before anything is sent, and the page checks the origin again when it sends). While the capture is on, it is logged in Network like any request, with bodies, and what comes back to the script is redacted the same way (text only, up to 1 MB). Redirects are not followed. It never sets `Authorization`, `Cookie`, `Proxy-*`, a header that looks like a credential or a method override, and there is no way to name a credential for a header. It counts as an action: it appears in the test report and shows a small label on the tab, and on a protected environment it sends only GET or HEAD, only from an approved `readOnly` test. It is off by default: Settings, Developer has a "Send requests" switch (the `fetch` tool group), because with it on the agent can send requests, also POST and DELETE, with your session to the site of the shared tab. Also available as the `page_fetch` tool (same group); on a protected origin the tool itself sends only GET or HEAD. A page can observe or forge its own requests, so treat what it shows as untrusted. Not verified on Windows.
- `type` and `fill` accept `fromEval` (#139): an expression evaluated in the same tab and on the same origin as the field, as it types, whose value never goes back to the agent. It is masked in tool results, reports, logs, test-run output and guide subtitles like a credential typed by name, and it needs the Evaluate tool group (off by default). A value that matches what a password field of the page holds is refused; a transformed copy is not detected, and the value is visible to the agent afterwards wherever the page shows it. Not verified on Windows.

### Changed

- Download links and the update manifest carry a source tag (`?src=web` or `?src=update`, #124) so the team can count downloads and updates per system. Only daily totals are kept: nothing about you or your device is recorded.

### Fixed

- Top bar status (#123): in a narrow window the "Astral · ready" line no longer wraps onto several lines or pushes its dot out of line. It stays on one line; when space runs short the hint ("ask me anything") goes first, then the shortcut badges on Open URL and Streaming, and the full text is still in the tooltip.

## [0.2.10] - 2026-11-24

### Added

- Web search engines (#120): Settings, General now has a search engine for the address bar: DuckDuckGo, Google, Wikipedia, Ecosia, Qwant, Bing, YouTube or MDN. Searches go to the engine's plain results page with nothing added (no partner or tracking parameters); the text is url-encoded, and Wikipedia uses the interface language. New tabs (including Cmd/Ctrl+T) open the chosen engine's home page. Optional suggestions while typing (off by default, DuckDuckGo and Wikipedia only): Astral asks the engine itself, without cookies, with a 500 ms limit, drops any answer that is not the expected shape, shows at most 6, waits a moment after you stop typing, and never asks in private tabs. Use Down and Up to move through them, Enter to search one, Escape to close. The agent's own web search in Web mode is unchanged. Not verified on Windows or Linux, nor against the live engines.
- Reader view for article pages (#119). When a page in a browser panel looks like an article, a "Reader" button appears next to the address bar; it shows the title, author, text and images in a clean view drawn by Astral, in your theme and at your Text size, and the button (or "Back to the page") returns to the page. Links in it open in the same tab. The extraction uses Mozilla's Readability (Apache-2.0) and runs in an isolated world on a copy of the page, so the page cannot tamper with it; the markup is sanitised (no scripts, event handlers, frames, forms or styles). The agent gets the same clean text: `read_page` now returns an `article` field (title, author, text up to 12,000 characters) for pages Readability judges to be articles; with a typed Prism result it is one more field on the same object. The extraction and `read_page` were run in a real macOS webview against a DevLab article page that poisons its own page world first (`cloneNode`, `JSON.stringify`, `document.title`, a fake reader global) and the result was unaffected; the Reader button and view themselves were exercised in component tests only, not in the running app. In private (ephemeral or project-profile) and agent-chat tabs the view shows no images. Third-party notice: `THIRD_PARTY_NOTICES.md`. macOS only; not verified on Windows or Linux.
- Saved logins are suggested when you click a login field (#116). On a site with saved logins, clicking (or tabbing into) the username or password field lists those logins in the panel's address bar, next to the address field, outside the page. Nothing is filled until you pick one (click, or Down then Enter), and only into the field you clicked. Escape, typing, leaving the field or navigating closes the list. The same rules as the key icon apply: exact site only, main page only (never in frames), never in agent, chat or ephemeral tabs. Fields that are hidden, nearly transparent or covered by something else get no suggestions. Showing the list does not tell the page whether you have saved logins, but moving into it (Down, or a click) takes the focus away from the page, which the page can notice. Settings, Passwords has a switch to turn suggestions off; the key icon keeps working. macOS only; not verified on Windows or Linux.
- Action cues in Developer mode (#112): when an agent clicks, types, selects or presses a key in a shared tab, you see its pointer glide to the element, a ripple on clicks and a ring on the field being typed in. On by default (`actionCues` in the Developer settings, glide time 0 to 1000 ms); the pointer never appears in screenshots or recordings, the typed text is never shown, and the headless `astral-test` runner shows nothing.

### Changed

- Protected environments (#115): a protected environment now also covers the same host on any scheme or port (`http://app.example.com`, `https://app.example.com:8443`), but not a sibling subdomain such as `staging.example.com`. Credentials still match the exact origin.
- Site data and session checks use the Public Suffix List (#118): `evil-example.co.uk` is not `example.co.uk`, `a.github.io` is not `b.github.io`, and a public suffix (`co.uk`) is never treated as a parent domain. The list is compiled in (`psl` crate, MIT or Apache-2.0; list data MPL-2.0) and refreshes with the crate. Not verified on Windows.

### Security

- Password fill-safety rules (#117), for the key icon and for picking a suggestion: a login is never filled into a form that posts to another site, into a field marked as a new password, or into a field that is no longer a password field; never when it is longer than the field's `maxlength`; never over a password already in the field or a different username already typed; never on a plain `http` page (only `localhost`, `127.0.0.1` and `::1` are allowed, for local development); and never in a frame. With several saved logins for a site Astral only lists them, and nothing is filled until you pick one. macOS only; not verified on Windows or Linux.

### Fixed

- Protected environments (#115): a saved test that is not `readOnly` is stopped when its tab moves onto a protected host during the run (its own `navigate` or `open_tab`, a redirect, or a concurrent navigation). The tab's URL is read right before each acting call (and before each step of a `batch`), a `navigate` or `open_tab` destination is checked before it loads (a bare host gets `https://`), and the tab is read again after every acting call, whether it succeeded or failed, and when the test ends; an opaque or unreadable origin fails closed. The refusal fails the test, every run of the script and the script itself with its reason, even if the script catches the error and returns normally. Not covered: requests a page makes to a protected host (`fetch`, a form POST), and a navigation that starts in the instant between the check and the action is caught afterwards, not prevented. `readOnly` tests are unaffected. Not verified on Windows.
- Protected environments (#97): a test run on a tab that is already on a protected origin is now refused unless the test is `readOnly`, even when no environment (or an unprotected one) was chosen. A collection checks this before each test, since each test starts where the previous one ended.
- Protected environments (#98): an address written with a trailing dot (`https://app.example.com./`) or an explicit default port is now recognised as the same protected origin. An IP address is still a different origin from the host name; configure the origin you actually use.
- Viewport checks on Linux (#39): `layout_check` at a viewport, and a saved test run at one, moved the tab's panel to the window's top-left corner, which could also bring a hidden tab back on screen; the panel now keeps its place. Giving the panel its own size back now waits (up to 2 s) until the page sees it, so the next call no longer measures the viewport's width. Verified in an Ubuntu 24.04 arm64 container under Xvfb; not verified on Windows.

## [0.2.9] - 2026-11-24

### Added

- Update notice (#111): when a check finds a newer version, a notice in the bottom-left corner (stacked with the error report notice) offers "Update and restart" (the same download, signature check and restart as Settings, with progress and errors shown in the notice), "What's new" (the release notes the update carries) and "Later" (hidden until the next launch or until a check finds a different version). It never installs by itself and adds no extra update checks. Not verified on Windows or Linux, nor with a real update end to end.

### Fixed

- The error report notice buttons did nothing in 0.2.8 (#110): the transparent input row sat above the notice and took every click. The notice now stacks above it, sits clear of the input bar, and moves to the bottom-left corner, away from the chat bubble. Its background is now opaque instead of letting the panel behind show through.

## [0.2.8] - 2026-11-23

### Added

- The Welcome dialog has a "Don't show this at startup" checkbox (#104). Tick it and the dialog stops opening on every launch; the Help button still opens it, and unticking brings the startup dialog back. If you hid the dialog, Astral still offers the tour once at startup when you have not seen it.
- Text size (#106): Settings, General, "Text size" sets the size of the text in service panels (extra small to extra large, with a live preview). It applies at once, without reloading, and leaves Astral's own menus and controls at their size (plugin panels and portals are not scaled); a service's declared type scale keeps its proportions on top of your size.
- Native page zoom for browser tabs (#105): the `browser_tab_set_zoom` command applies the webview's own zoom (clamped to 25%-500%), and on macOS View has Zoom In, Zoom Out and Actual Size (Cmd+=, Cmd+Plus, Cmd+-, Cmd+0) that work even while a page has keyboard focus. Not verified on Windows or Linux.
- Local password manager (#103): Astral can offer to save the login you submit in a browser tab and fill it on later visits, only when you press the key icon. Passwords are stored in your system keychain and never leave the device; they are kept apart from agent tabs, ephemeral tabs and chat tabs. macOS first: on Windows and Linux you can manage saved logins but not capture or fill yet.
- The Astral testing skill and the `astral-tester` subagent now install into Claude Code with one click from Settings, Developer, or with `astral-mcp setup --client claude-code --skills` (user or project scope): they teach the agent to test a web change, save the test and read its report. Files of your own at the same path are never overwritten, and a replaced file is backed up first. Not verified on Windows.

## [0.2.7] - 2026-11-22

### Added

- Error reports (#94): when Astral crashes, closes unexpectedly or an MCP agent repeats the same call in a loop, it can send us a report so we can fix it. Nothing is sent without your consent: Settings, General, "Error reports" offers Ask (the default), Send automatically and Never; with Ask, a notice lets you send, always send, not send, or read the exact report first. A report holds the version, the system, recent warnings and errors, and (for MCP) the tool names, outcomes and timings of the session, never page content, typed text or tool arguments. Paths, URLs, emails and keys are masked on your machine first. "Share logs…" saves a masked zip of the logs to send by hand, and "Send a report…" lets you write one yourself after reviewing it. The `astral-mcp` bridge now keeps its own small log, `astral-mcp.log`, saying why it exited. Not verified on Windows.
- Guides and videos in several languages from one saved guide-mode test (#96), replayed with no model and no tokens. The texts of each language live in `<test-id>.guide.json` next to the test (title, intro and the title of each step, keyed by the step name as written in the script). `astral-test run --lang en,pl` (and `lang` on the `test_run` and `collection_run` tools) replays the test once per language: Polish joins English and Spanish as a captioned guide language, each language's labels are a table rather than code, and the browser's language is set where the engine can (Chrome through `astral-test`; the desktop app does not apply it and says so in the report). A missing text fails before anything runs and lists every missing key; nothing falls back to English. With several languages the artifacts and the guide export go to one folder per language. With `--record video` a guide run also writes `subtitles.vtt`, `subtitles.srt` and, when `ffmpeg` is on the PATH, `guide.mp4` (soft subtitles, never burned in); without `ffmpeg` it warns and carries on. The Azure DevOps wiki export includes the video and subtitles; the Word and HTML exports only mention them. A guide video is paced for reading, without slowing the run: each action's frame is held for its subtitle's reading time (about 1.2 s plus 55 ms per character, at most 8 s; configurable with `pace` in the sidecar) and the subtitles follow the same timeline, so a 2.5 s run becomes a video you can follow. For a localized app, an optional `names` map in the sidecar translates accessible names in locators (and captions) per language, so `button "Sign in"` finds «Zaloguj» in a Polish run; names with no entry stay as written. Translated locator names are never applied on a protected environment (by name or by origin, in every trust mode): such a language run is refused with an explanation, so use stable ids there. The wiki export leaves the guide video out when a secret was typed, in a step or outside one, and the videos of a script run are assembled after the reports are written, under one shared time limit. Not verified on Windows, in the desktop app's own browser engines, or by opening the Word file in Word.

### Security

- Astral no longer writes what you typed in the chat (or the web-search query derived from it) to its log at the default level; only lengths are logged.

## [0.2.6] - 2026-11-17

### Fixed

- The first-run page now loads from Astral's new site, astrallab.dev. Until now Astral reported that it could not reach astral.perseusoft.tech and left the canvas behind the welcome dialog empty. Astral also finds its own site again if an older version saved it under the old address.

## [0.2.5] - 2026-11-16

### Added

- Task sessions (#58): five new tools in the Tests group (`task_create`, `task_list`, `task_get`, `task_update`, `task_delete`) keep a local record that ties a development task to a project, an env, acceptance criteria, saved tests and test runs. A criterion can only be marked `passed` with a run that exists and passed as evidence. Every test run of a project now records the project's git commit and whether the tree had uncommitted changes (a count, never file names), shown in the report and in the run history, so `task_get` can say for each run whether its evidence is current, from uncommitted changes, stale, unknown or deleted. Not verified on Windows.

- Import bookmarks from Opera, Opera GX and Vivaldi, alongside Chrome, Edge, Brave and Arc. Opera's Speed Dial is not imported. Not verified on Windows.

- Export a guide to an Azure DevOps Wiki: the new `guide_export` tool (Tests group) and `astral-test run --guide-export azure-devops-wiki --guide-export-dir <dir>` write guide-mode runs as the folder layout of a git-backed wiki (one page per guide, screenshots in `.attachments/`, a `.order` file), ready to commit to the `<project>.wiki` repo. Everything is checked before anything is written, existing files are never overwritten unless asked, symlinks are never followed, and steps in which something secret was typed are exported without screenshots. The `write-guide` prompt takes an `audience` (`end-user` or `internal`).

- Export a guide to Word or to a page you can paste: `guide_export` (and `astral-test run --guide-export docx|html`, with `--guide-export-title`) now also writes one `.docx` with the screenshots embedded, for a SharePoint library, OneDrive or Teams, or one self-contained `.html` page with a Copy button to paste into Microsoft Loop, Notion or Confluence. Same safeguards as the wiki export (nothing is written until everything checks out, no overwrite unless asked, no symlinks, secrets masked). Not verified in Word on Windows, in a real SharePoint library or by pasting into Loop.

- Astral can be your default browser on macOS, Windows and Linux (#83). It registers for http and https links; a link opened from another app opens in a new tab of the Astral that is already running. Settings, General has a "Default browser" row that shows whether Astral is the default and a button to make it so (macOS and Linux ask the system; Windows only opens its Default apps page, because Windows does not let an app choose for you). Astral does not register for local `.html` files, which it would refuse. Not verified on Windows or in a Linux package.

## [0.2.4] - 2026-11-12

### Added

- Guide mode: an AI agent connected to Astral can walk through any web app and write a user guide from it, in the language you ask for. Besides the usual test report, the run folder gets `guide.md` and `guide.html` with a numbered step-by-step walkthrough, a screenshot for each action, the final result and a link to the recording; the captions drawn on the page are written in that language too (English and Spanish), and passwords are never shown. If the walkthrough fails, the guide is marked so nobody publishes it by accident. The `write-guide` prompt walks any agent through it.
- The `test` option of `run_script` now accepts `record` and `guide`, as the help already said.

### Security

- During test runs, text typed into a field Astral knows is secret (a call marked `secret: true`, a field named like a password, PIN or token, or a stored credential) is no longer drawn in the on-page action caption, even when the page does not mark the field as a password, so it cannot appear in screenshots or recordings.

## [0.2.3] - 2026-11-11

### Fixed

- The action marker (box, click ripple and caption) shown during a test run now follows its element while it is displayed. When a click moved the page, for example an error message pushing a button down, the marker used to stay at the old position over the wrong element; now it moves with the element and hides if the element is removed.

### Changed

- The markdown summary of a test run can be pasted into any ticket tool as is: it no longer contains paths from your computer. It names the report, the recording and the screenshots by file name in the run folder, and lists the screenshots to attach (the failed step's first, up to 10).

## [0.2.2] - 2026-11-10

### Added

- Saved tests and collections can run at several screen sizes: `mobile`, `tablet`, `desktop` or a custom size, set per test or per collection in `.astral/config.json`. `astral-test` runs every test at each size and reports each one separately (`[mobile]` in JUnit and the terminal, `viewport` in the JSON output); Chrome emulates the size, pixel density, touch and user agent, and Astral resizes the tab and says what it could not emulate.
- A responsive layout check finds pages wider than the screen, elements on top of each other, cut-off or overflowing text, controls off the screen, tap targets that are too small and text that is too small to read, each with the element, where it is and a suggested CSS fix, plus a screenshot with every problem outlined. Use it as a test step (`astral.expect.layout()`), after every test with `layoutCheck: true`, or from an AI agent with the new `layout_check` tool.
- Saved tests that declare `readOnly` show **Approve as read-only** in the Tests panel, with **Remove approval** once approved.
- The in-app chat shows an inline prompt, with Decline focused first, before it takes a step that looks like it sends, pays, deletes or otherwise changes something (see Security for exactly which steps).

### Changed

- Astral now identifies itself to the Astral gateway and to Sentinel: each request is signed with an app key built into the release and, for the gateway, with a key that never leaves your device (kept in the OS keychain next to the install token). The gateway can then refuse anything that is not an Astral install. Nothing is shown or asked; if the gateway turns an install away, Astral says so (in chat and in panel actions such as summaries, note questions, chart edits and read-aloud; translation only reports that it failed, and the reader only logs it) and BYOK keeps working. `GATEWAY_API_KEY` in the desktop `.env` is replaced by `ASTRAL_GATEWAY_APP_KEY` and `ASTRAL_GATEWAY_APP_KID` (build time; debug builds also read them from the environment). The `gateway_sign` command is removed in favour of `gateway_auth_headers`, `gateway_auth_invalidate` and `gateway_auth_clock`, which the main window only may call. The window cannot set the signer's clock (Astral reads the gateway's own), cannot obtain a signature that is not tied to this install, and cannot write or delete the install key in the keychain; a signature made for Sentinel does not verify at the gateway, or the other way round.
- The hosted web playgrounds are gone: the landing page's `/playground` and the web build of the app at `playground.perseusoft.tech`. A browser can never hold a key, so a page that calls the gateway from a browser cannot be told apart from anyone with the URL. Astral is used from the desktop app; the landing's call to action is now **Downloads**. Operators: remove the `playground.perseusoft.tech` route from the tunnel.
- Startup is lighter: discovery and sign-in run in the background and the startup bundle is smaller, because the Tests panel, the DevTools drawer, dialogs and settings tabs load when first opened.
- Chat browser tabs are ephemeral: they use a throwaway profile and share nothing with your sign-ins.
- Sentinel limits pending login challenges per client (`SENTINEL_MAX_CHALLENGES_PER_CLIENT`, default 5): at the limit a client replaces its own oldest challenge, never another client's.
- Gateway and Sentinel hardening: per-address rate limits (IPv6 included), request body limits, a CORS allowlist, `iss` and `aud` claims on session tokens, and a non-root container image. New environment variables: gateway `GATEWAY_TRUSTED_USER_IDS`, `GATEWAY_BROWSER_FALLBACK`, `GATEWAY_LLM_ALLOWED_MODELS`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_REQUIRE_ISS_AUD`; Sentinel `SENTINEL_ALLOWED_ORIGINS`, `SENTINEL_MAX_BODY_BYTES`, `SENTINEL_MAX_HISTORY_ROWS`, `SENTINEL_STRICT_REGISTRATION`.

### Fixed

- Reader articles, the Mini TV player, browser panel navigation errors and the first-run wording were corrected, and panels that are hidden no longer keep working in the background.

### Security

- The gateway and Sentinel can now refuse every caller that is not an Astral install. Requests to the paid and fetching routes (and to enrolment, refresh and Sentinel's register, challenge and verify) carry a signature over the method, path, time and body (`astral-gw/2`) made with an app key compiled into Astral builds, and an install can enrol an Ed25519 public key and then sign each call with its private half. New variables `GATEWAY_API_KEYS`, `GATEWAY_SIG_MODE`, `GATEWAY_INSTALL_POP`, `SENTINEL_APP_KEYS` and `SENTINEL_SIG_MODE`; with none of them set, and no legacy `GATEWAY_API_KEY`, nothing changes; a leftover `GATEWAY_API_KEY` without an explicit `GATEWAY_SIG_MODE` makes the gateway refuse to boot, so it cannot lock installed clients out by surprise. A key compiled into a desktop binary can be extracted, so this is a gate and not secrecy: a bare URL becomes useless, each install is metered, and keys rotate per release (several are accepted at once). The operator can revoke an install and a revoked install cannot re-enrol with the same key, but a reinstall that generates a new key is a new install, bounded only by the enrolment caps. The old timestamp-only `X-Gateway-Sig` is no longer accepted, and `GATEWAY_API_KEY` is read as key id `0`. The gateway ships before the desktop, so the operator turns the strict modes on only once the signing desktop is in use.
- Gate hardening after an audit: a refused enrolment no longer spends the gateway-wide daily allowance (the per-address cap is checked first and handed back if the global one refuses), so one address cannot exhaust it for everyone; `/v1/agent/readability`, `/v1/mark/resolve`, `/v1/web/search` and `/v1/prism/refract` now need the install credential and proof (still not counted against the paid quota, and limited per install per minute); Sentinel gates every state-changing route by default except a short list of account-token routes, decided from the route that matched; `GATEWAY_INSTALL_MODE=off` with `GATEWAY_INSTALL_POP=required` is refused at start-up, and `GATEWAY_INSTALL_POP=required` without `GATEWAY_SIG_MODE=required` warns; an unsigned request is refused without reading its body or looking anything up, and `GATEWAY_MAX_BODY_BYTES` (default 6 MiB) caps request bodies (the reader's `html` is capped at 1,000,000 characters, which keeps its worst-case JSON body under that limit); the signed string now begins with the service (`astral-gw/2` for the gateway, `astral-sentinel/2` for Sentinel) so a signature for one does not work at the other, which needs the matching desktop build for Sentinel sign-in once `SENTINEL_APP_KEYS` is set; `HEAD` is gated like `GET`.
- **Upgrade note:** a `readOnly` test that ran on a protected environment in 0.2.1 from the app or over MCP (hand-written with `author: "human"`, or carrying `readOnlyApproved`) is now refused there until you approve it once in Astral → Tests. `astral-test` is unaffected.
- **Breaking for hand-written `readOnly` tests used from the app or over MCP:** a test marked `readOnly` runs on a protected environment only if a person approved exactly that version of it. Approve it once in the Tests panel (**Approve as read-only**) and again after each edit; until then it is refused or skipped there. The approval is a fingerprint of the test's script and header, kept in a private file in Astral's app data folder (`readonly-approvals.json`), outside the project. If the script or header changes after approval, or an agent re-saves the test, it counts as not approved. Writing `readOnlyApproved: true` or `author: "human"` into the file's header unlocks nothing in the app or over MCP. The approval dialog checks the test again after you answer and refuses if it changed meanwhile.
- The in-app chat asks before it submits a form (a click on a submit control, or Enter in a form field); before it clicks a button, link, menu item, `role=button` element or element with a click handler whose label has a word such as send, submit, pay, buy, order, checkout, delete, remove, confirm, transfer, publish, post, sign, accept or unsubscribe among its first words (English and Spanish; invisible characters and leading symbols in the label are ignored); and before it presses Enter (also Ctrl or Cmd plus Enter) in any text area or editable region, inside a form or not. It does not take the step until you allow it. A tool call with several such steps asks once per step, at most 3 times, and declining a later step does not undo the earlier ones. This covers the in-app chat only, not external MCP clients or saved tests.
- Stored provider keys are read for masking only when Developer mode's server starts or the chat agent first uses a tool, not at launch.
- `secret_set`, `secret_delete`, `byok_llm_complete` and `byok_llm_has_key` are refused from any window other than the main one.
- Deploy: `deploy.sh` and the `deploy-gateway` workflow set the owner of the `astral-gateway-metering` volume to uid 10001 before they replace the container, using the gateway image they just built (no `alpine` pull), so the manual `chown` is no longer a required step.
- In production, the gateway and Sentinel print a boot warning for each open setting: gateway `GATEWAY_INSTALL_MODE` not `required`, `GATEWAY_API_KEYS` unset, `GATEWAY_SIG_MODE` or `GATEWAY_INSTALL_POP` not `required`, `JWT_REQUIRE_ISS_AUD` off, `GATEWAY_BROWSER_FALLBACK` on; Sentinel `SENTINEL_APP_KEYS` unset, `SENTINEL_SIG_MODE` not `required`, `JWT_REQUIRE_ISS_AUD` off and `SENTINEL_STRICT_REGISTRATION` off. They only warn and still start.
- Replacing or deleting a stored API key asks in a native dialog.
- The UADP session token is sent only to Astral's own services.
- Page fetches are pinned to the addresses that were checked, which stops DNS rebinding.
- Article HTML is sanitised before it is shown.
- Stored provider keys are masked in developer-mode tool results.
- Release builds no longer read a `.env` file, and no default personal account ships in the app: each install gets its own identity.

### Known limitations

- The chat confirmation does not cover requests a page's own script makes, a `select` that submits on change, navigation to a URL that performs an action, or buttons with other labels. It is not a guarantee that the chat never changes something without asking.
- The read-only approval file lives in your data folder and any program running as your user can write it. It protects against an agent confined to the project, not against one with access to your whole home directory.
- The chat confirmation does not gate Enter in a single-line input outside a form (such as a search box), and it matches the visible label, so an unlabelled or oddly labelled control can pass.
- The headless `astral-test` still trusts a test's header (`readOnly` with `readOnlyApproved` or `author: human`), because in CI the repository is the source of truth: changes under `.astral/` need code review.
- Under `GATEWAY_SIG_MODE=required` with `GATEWAY_INSTALL_MODE=optional`, a 0.2.2 install that cannot enrol (5 enrolments per address per day behind a shared NAT, or an offline start) keeps chat but its panel features (reader, translate, speech, chart edit) are refused until it enrols; BYOK is unaffected.
- The per-install UADP identity has not yet been verified against the reference deployment.
- Not verified on Windows: there is no Windows runtime environment, so that code is compiled and unit-tested in CI only.

## [0.2.1] - 2026-11-09

0.2.0 was tagged but never published, so 0.2.1 is the first release with everything below (the same features listed under 0.2.0, plus the release build fix).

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
- DevTools drawer for browser panels, opened with the `</>` button or Option+Cmd+I: Problems, Network and Console tabs whose history survives reloads, with "Ask AI about this tab" and "Copy summary for AI".
- The Network tab shows each request's timing breakdown: queue, DNS, connection, TLS, waiting and download.
- A Performance tab shows a page's load and render timings (TTFB, FCP, LCP, INP), a load timeline, page weight by resource type and how this load compares with recent ones; metrics WebKit does not provide are marked as not supported, never shown as zero.
- Connected AI agents read the same load and render timings through the MCP `page_performance` tool.
- Test runs: an agent can run a test flow step by step over MCP and get a readable report with a screenshot per step, network and console errors and page performance; on macOS a run can also be recorded as a video.
- Test runs can be turned off, and how many reports are kept can be set, in Settings > Developer.
- Saved tests: an agent can save a flow it tested as a reproducible test linked to a ticket, in your project's `.astral/tests` folder or as a temporary test.
- A Tests panel where you watch a saved test run with ▶ Play, in slow motion, with pause, step-by-step and stop; an agent can open a test there, but only you start it.
- Test credentials are named in a project's `.astral/config.json` and kept in the OS keychain (or an environment variable): Astral types the value itself, the agent never sees it and reports mask it.
- A Projects card in Settings > Developer lists your projects, their environments and whether each credential is set, with a write-only field to store a secret in the keychain.
- DevLab gains realistic sign-in, registration and password-reset flows with a fake mailbox and switchable faults, plus an example Astral project with a saved login test.
- Plugins (preview): Settings > Plugins pairs an app running on your computer with a one-time code and keeps its token in the OS keychain; a paired music player gets its own panel and a now-playing pill in the top bar.
- A plugin author guide, a conformance suite and a mock music player plugin for building plugins.
- Browse mode in the chat (preview): turn on "Browse" in the composer and the chat drives one browser tab on your computer, with every step shown live and a Stop button. It needs your own OpenRouter key and is limited to 25 actions or 5 minutes per message.
- Test collections: group saved tests into ordered collections and run them against an environment from `.astral/config.json`, in one visible tab, with a summary report that links to each test.
- Protected environments: on an environment marked protected only tests saved as read-only may run; agents get a clear refusal, a collection skips the rest with the reason, and Astral asks before it runs anything there.
- Run history: every replay is kept in a local history on your computer, never in the repository. The Tests panel shows the latest runs per environment and can edit environments; agents read the same history with `test_history`.
- For a demo, an agent can start ▶ Play itself: the run is labelled with the agent's name, the Tests panel follows it, and you keep Pause, Step and Stop. With `devtools_show` an agent can open the DevTools drawer on the view it wants to show you.
- `astral-test`, a headless runner for saved tests in CI or on your machine: one small binary that uses a Chrome, Chromium or Edge you already have (no browser bundled), with readable, JSON (NDJSON) and JUnit output, HTML reports and stable exit codes. It is not distributed yet.
- `astral-mcp setup --client <name>` registers Astral's MCP server with Claude Code, Codex, VS Code / GitHub Copilot, Cursor, Windsurf, Antigravity or Gemini CLI. It keeps every other server in the file, backs it up first and writes no secrets; `--print` shows the configuration for JetBrains AI Assistant and other clients, and `--instructions` adds a short Astral testing section to `AGENTS.md`.
- A Claude Code plugin with an Astral testing skill, and a VS Code / Open VSX extension that shows saved tests in the Test Explorer and runs them with `astral-test`. Neither is published yet.
- Bookmarks that stay on your computer: ☆ in the address bar or ⌘D / Ctrl+D saves a page, a Bookmarks section in the Workspace sidebar has folders and search, bookmarks import from Chrome, Edge, Brave, Arc, Firefox, Safari or an HTML file, and everything exports to a standard bookmarks HTML file.
- Developer mode on Linux: agents connect over MCP and drive WebKitGTK panels with the same tools as on macOS (DevTools feed, saved tests and ▶ Play, collections, screenshots, real clicks and keystrokes, keychain credentials through the Secret Service, clearing site data, page performance). It needs WebKitGTK 2.40 or later; on an older system Astral still starts and Developer mode says what is missing. Test videos are animated PNGs on Linux and Windows; only macOS also writes an H.264 mp4.

### Changed

- The browser `</>` button now opens Astral's DevTools drawer; the system Web Inspector is still available from inside the drawer.
- The browser's Developer menu uses a gear icon so it is not confused with DevTools.
- Test names, steps, reports and everything Astral tells an agent about a test run are always in English, whatever the page's language.
- Developer mode on Windows (WebView2 driven over CDP, the MCP bridge over a named pipe) ships in 0.2.1 but has not been verified at runtime on a Windows machine yet; it compiles and its CI legs are informational until it is (#34). Report anything that does not work there.

### Fixed

- Release builds now use a committed `Cargo.lock` and Tauri npm packages aligned with the Tauri crates, so every platform build succeeds.
- Deleting a project profile now empties its cookie jar too.
- On Linux, browser panels open where the tab layout puts them, follow resizes and hide properly, instead of stacking under the main view.
- A panel's Web Inspector opens in its own window and stays open when the page reloads, moves or hides.
- Right-click no longer shows the browser's built-in menu on Astral's own interface; text fields keep copy and paste, and web pages keep their full menu.
- Error Inbox response previews no longer hide error codes such as `"code": "payment_gateway_error"`; only credentials (passwords, tokens, API keys, session ids, OAuth codes in URLs and similar) are redacted, and well-known API key formats are caught wherever they appear.

## [0.2.0] - 2026-11-09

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
- DevTools drawer for browser panels, opened with the `</>` button or Option+Cmd+I: Problems, Network and Console tabs whose history survives reloads, with "Ask AI about this tab" and "Copy summary for AI".
- The Network tab shows each request's timing breakdown: queue, DNS, connection, TLS, waiting and download.
- A Performance tab shows a page's load and render timings (TTFB, FCP, LCP, INP), a load timeline, page weight by resource type and how this load compares with recent ones; metrics WebKit does not provide are marked as not supported, never shown as zero.
- Connected AI agents read the same load and render timings through the MCP `page_performance` tool.
- Test runs: an agent can run a test flow step by step over MCP and get a readable report with a screenshot per step, network and console errors and page performance; on macOS a run can also be recorded as a video.
- Test runs can be turned off, and how many reports are kept can be set, in Settings > Developer.
- Saved tests: an agent can save a flow it tested as a reproducible test linked to a ticket, in your project's `.astral/tests` folder or as a temporary test.
- A Tests panel where you watch a saved test run with ▶ Play, in slow motion, with pause, step-by-step and stop; an agent can open a test there, but only you start it.
- Test credentials are named in a project's `.astral/config.json` and kept in the OS keychain (or an environment variable): Astral types the value itself, the agent never sees it and reports mask it.
- A Projects card in Settings > Developer lists your projects, their environments and whether each credential is set, with a write-only field to store a secret in the keychain.
- DevLab gains realistic sign-in, registration and password-reset flows with a fake mailbox and switchable faults, plus an example Astral project with a saved login test.
- Plugins (preview): Settings > Plugins pairs an app running on your computer with a one-time code and keeps its token in the OS keychain; a paired music player gets its own panel and a now-playing pill in the top bar.
- A plugin author guide, a conformance suite and a mock music player plugin for building plugins.
- Browse mode in the chat (preview): turn on "Browse" in the composer and the chat drives one browser tab on your computer, with every step shown live and a Stop button. It needs your own OpenRouter key and is limited to 25 actions or 5 minutes per message.
- Test collections: group saved tests into ordered collections and run them against an environment from `.astral/config.json`, in one visible tab, with a summary report that links to each test.
- Protected environments: on an environment marked protected only tests saved as read-only may run; agents get a clear refusal, a collection skips the rest with the reason, and Astral asks before it runs anything there.
- Run history: every replay is kept in a local history on your computer, never in the repository. The Tests panel shows the latest runs per environment and can edit environments; agents read the same history with `test_history`.
- For a demo, an agent can start ▶ Play itself: the run is labelled with the agent's name, the Tests panel follows it, and you keep Pause, Step and Stop. With `devtools_show` an agent can open the DevTools drawer on the view it wants to show you.
- `astral-test`, a headless runner for saved tests in CI or on your machine: one small binary that uses a Chrome, Chromium or Edge you already have (no browser bundled), with readable, JSON (NDJSON) and JUnit output, HTML reports and stable exit codes. It is not distributed yet.
- `astral-mcp setup --client <name>` registers Astral's MCP server with Claude Code, Codex, VS Code / GitHub Copilot, Cursor, Windsurf, Antigravity or Gemini CLI. It keeps every other server in the file, backs it up first and writes no secrets; `--print` shows the configuration for JetBrains AI Assistant and other clients, and `--instructions` adds a short Astral testing section to `AGENTS.md`.
- A Claude Code plugin with an Astral testing skill, and a VS Code / Open VSX extension that shows saved tests in the Test Explorer and runs them with `astral-test`. Neither is published yet.
- Bookmarks that stay on your computer: ☆ in the address bar or ⌘D / Ctrl+D saves a page, a Bookmarks section in the Workspace sidebar has folders and search, bookmarks import from Chrome, Edge, Brave, Arc, Firefox, Safari or an HTML file, and everything exports to a standard bookmarks HTML file.
- Developer mode on Linux: agents connect over MCP and drive WebKitGTK panels with the same tools as on macOS (DevTools feed, saved tests and ▶ Play, collections, screenshots, real clicks and keystrokes, keychain credentials through the Secret Service, clearing site data, page performance). It needs WebKitGTK 2.40 or later; on an older system Astral still starts and Developer mode says what is missing. Test videos are animated PNGs on Linux and Windows; only macOS also writes an H.264 mp4.

### Changed

- The browser `</>` button now opens Astral's DevTools drawer; the system Web Inspector is still available from inside the drawer.
- The browser's Developer menu uses a gear icon so it is not confused with DevTools.
- Test names, steps, reports and everything Astral tells an agent about a test run are always in English, whatever the page's language.
- Developer mode on Windows (WebView2 driven over CDP, the MCP bridge over a named pipe) ships in 0.2.0 but has not been verified at runtime on a Windows machine yet; it compiles and its CI legs are informational until it is (#34). Report anything that does not work there.

### Fixed

- Deleting a project profile now empties its cookie jar too.
- On Linux, browser panels open where the tab layout puts them, follow resizes and hide properly, instead of stacking under the main view.
- A panel's Web Inspector opens in its own window and stays open when the page reloads, moves or hides.
- Right-click no longer shows the browser's built-in menu on Astral's own interface; text fields keep copy and paste, and web pages keep their full menu.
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

[Unreleased]: https://github.com/Perseusoft/astral/compare/v0.2.15...HEAD
[0.2.15]: https://github.com/Perseusoft/astral/compare/v0.2.14...v0.2.15
[0.2.14]: https://github.com/Perseusoft/astral/compare/v0.2.13...v0.2.14
[0.2.13]: https://github.com/Perseusoft/astral/compare/v0.2.12...v0.2.13
[0.2.12]: https://github.com/Perseusoft/astral/compare/v0.2.11...v0.2.12
[0.2.11]: https://github.com/Perseusoft/astral/compare/v0.2.10...v0.2.11
[0.2.10]: https://github.com/Perseusoft/astral/compare/v0.2.9...v0.2.10
[0.2.9]: https://github.com/Perseusoft/astral/compare/v0.2.8...v0.2.9
[0.2.8]: https://github.com/Perseusoft/astral/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/Perseusoft/astral/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/Perseusoft/astral/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/Perseusoft/astral/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/Perseusoft/astral/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/Perseusoft/astral/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Perseusoft/astral/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Perseusoft/astral/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Perseusoft/astral/compare/v0.1.10...v0.2.0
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
