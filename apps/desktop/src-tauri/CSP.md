# The Content Security Policy — what each entry is for

`app.security.csp` and `app.security.devCsp` in `tauri.conf.json` are
allowlists, and an allowlist with no record of *why* each entry is on it decays
in one of two ways: someone widens it to unbreak a feature without noticing what
else they let in, or someone narrows it and breaks a feature nobody knew was
using it.

This file is that record. When you add an embed, an API call or a font, add the
directive **and** the line here naming the consumer.

`devCsp` replaces `csp` entirely under `tauri dev`. Everything `localhost` lives
there and only there — a development convenience must not be a production
allowance. It also omits `upgrade-insecure-requests`, which would otherwise
rewrite the `http://localhost` origins it exists to permit.

## Production directives

| Directive | Value | Who needs it |
| --- | --- | --- |
| `default-src` | `'self'` | Everything not named below is refused. |
| `connect-src` | `'self'` | The bundled app's own assets. |
| | `ipc:` | **Tauri's own IPC, on macOS, Linux and iOS.** Every `invoke()` and every `listen()` is a `fetch` to `ipc://localhost/<command>`. Without it the webview refuses `ipc://localhost/plugin%3Aevent%7Clisten`, no event listener ever registers, and the app receives nothing Rust emits. See "The IPC origins" below — this is not optional and Tauri does not add it for us. |
| | `http://ipc.localhost` | The same thing on **Windows and Android**, which use `http://ipc.localhost/<command>` instead. One config builds all our bundles, so both entries ship or one platform is broken. |
| | `https://*.perseusoft.tech` | The gateway (`/v1/chat`, `/v1/llm`, `/v1/agent/*`, `/v1/tts`, `/v1/uadp/translate`), the sentinel, and the UADP services under `UADP_BASE_URL`. |
| | `https://openrouter.ai` | `OpenRouterModelPicker.tsx` fetches the public model catalogue. No key, no auth header. **Scheduled to move behind the gateway** — delete this entry when it does. |
| `style-src` | `'self' 'unsafe-inline'` | Solid's inline `style={{…}}` props. Removing this means moving every inline style to a class. |
| `script-src` | `'self'` | Nothing else. In dev `'self'` already *is* `http://localhost:1420`, so the old extra localhost entry bought nothing there and was live in production. |
| `img-src` | `'self' data: blob: https:` | Remote thumbnails, avatars and favicons come from arbitrary hosts by nature, so this one is deliberately broad. See "Known gaps". |
| `font-src` | `'self' data:` | Bundled fonts only. No remote font CDN — that was removed on purpose; a font request is a beacon. |
| `frame-src` | three hosts, below | See the next section. |
| `frame-ancestors` | `'none'` | Nothing may frame Astral. |
| `object-src` | `'none'` | No plugins. |
| `base-uri` | `'self'` | An injected `<base>` cannot re-point relative URLs. |
| `form-action` | `'self'` | An injected form cannot POST off-origin. |

## The IPC origins — the entry that was missing, and what decides it

v0.1.4 shipped with no `ipc:` source in the production `connect-src`. The
consequence was not a broken feature but a broken *app*, in a way that looked
like a working one: `plugin:event|listen` is itself an IPC call, so it was
refused, so no `listen()` in the frontend ever subscribed. Rust kept emitting
`agent:action_result` to nobody. Panels were never created — the chat still
answered, because the reply is composed in Rust from the same items — so the
visible symptom was an empty canvas beside a confident paragraph about data the
user could not see.

`devCsp` hid it completely: under `tauri dev` the frontend is served by Vite from
`http://localhost:1420` and Tauri does not inject a policy header at all, so
neither string is enforced.

**The scheme is platform-dependent, and we ship every platform.** Tauri builds
the URL in the init script it injects into the webview — `tauri-2.x/scripts/core.js`,
`convertFileSrc`:

```js
return osName === 'windows' || osName === 'android'
  ? `${protocolScheme}://${protocol}.localhost/${path}`
  : `${protocol}://localhost/${path}`
```

So macOS, Linux and iOS request `ipc://localhost/<command>`, and Windows and
Android request `http://ipc.localhost/<command>` (`protocolScheme` is `http`
unless `useHttpsScheme` is set; `tauri-utils`' `WindowConfig::default` has
`use_https_scheme: false`, and we do not set it). The pair `ipc:
http://ipc.localhost` is also what `tauri-utils`' own `HeaderConfig`
documentation shows in a configured policy.

**Tauri does not add these for you.** `tauri::manager::set_csp` rewrites only
`script-src` and `style-src`, to insert the script nonce and asset hashes; a
configured `connect-src` is forwarded exactly as written. A policy that does not
name the IPC origins refuses the IPC.

`apps/desktop/src-tauri/tests/shipped_config.rs` now asserts both sources in both
strings, and that `devCsp` is a superset of `csp` for `connect-src`.

## `frame-src` — the three hosts, and why it is not wider

Every `<iframe>` in the app, as of this writing:

| Where | Host | Status |
| --- | --- | --- |
| `FloatingPanel.tsx:1674` | `https://www.youtube-nocookie.com` | Live — video panels. |
| `FloatingPanel.tsx:3262` | `https://w.soundcloud.com` | Live — audio playback. |
| `FloatingPanel.tsx:3814` | `https://www.openstreetmap.org` | Live — route maps, URL built dynamically at :3810. |
| `FloatingPanel.tsx:1305` | arbitrary — `src={props.url}` | **Dead.** See below. |

### The browser panel does not use an iframe

This is the part that is easy to get wrong, and getting it wrong in either
direction is expensive — so it is written down.

**Cmd+T (`App.tsx:137`) and the address bar (`Topbar.tsx:650`) are not
affected by `frame-src`.** Both call `dataStore.spawnBrowserPanel`
(`store/data.ts:606`), which creates a panel with `kind: 'browser'`. That
renders `components/browser/BrowserPanelBody.tsx`, which contains no iframe at
all: it draws a transparent placeholder `div` and asks Rust to overlay a
**native OS webview** at that div's screen-space bounds, through
`browser_tab_open` / `browser_tab_set_bounds` / `browser_tab_navigate`
(`src-tauri/src/commands/browser.rs`). A native webview is a sibling of the main
webview, not content inside it, so no CSP of ours applies to it.

That is why `frame-src` can stay locked while the browser panel keeps working:
being a browser genuinely needs arbitrary origins, and it already gets them
through the right mechanism.

### The dead iframe, and why it must not be revived

`kind: 'webview'` renders `WebviewBody` (`FloatingPanel.tsx:1225`), whose
iframe takes an arbitrary `src`. It is produced by exactly one function,
`spawnWebviewPanel` (`store/data.ts:576`), and **that function has no
callers** — only its definition and its re-export. Its own comment says
`DEPRECATED: webview panels via iframe — use browser_open_tab instead`, and the
migration it describes has already happened.

Two consequences:

1. Adding a call to `spawnWebviewPanel` will produce a blank panel, because
   `frame-src` no longer permits an arbitrary origin. That is intended. Use
   `spawnBrowserPanel`.
2. `spawnWebviewPanel` and `WebviewBody` should be deleted. While they exist
   they are one call site away from reintroducing both an arbitrary-origin
   iframe and the Google favicon beacon at `FloatingPanel.tsx:1237,1252` —
   which is inside `WebviewBody` and therefore currently dead. Deleting them is
   a frontend change and is not made here.

### Adding an embed

Add the specific host — scheme and host, no wildcard, no bare `https:`. The
reason for the precision is the article reading path: the HTML sanitiser at
`FloatingPanel.tsx:5843` is a regex blocklist, and a regex blocklist over HTML
can be written past. `frame-src` is the backstop that makes getting past it
worth nothing, and it only works while the list is specific.

## Known gaps — do not read this CSP as closing them

- **The article-HTML sanitiser is still a regex blocklist.** `frame-src` means
  an injected `<iframe>` cannot *load* anything off-list, but the sanitiser has
  not become sound and should not be trusted as if it had.
- **`img-src https:` is a beacon channel.** Any host named in an `<img>` learns
  the user is viewing the page. This is live today:
  `packages/uadp-renderer/src/components/WebResult.tsx:18` falls back to
  `https://www.google.com/s2/favicons?domain=…`, and the gateway itself hands
  the client Google favicon URLs (`agent/readability.ts:140`,
  `agent/web-executor.ts:92`). So every domain the user views is reported to
  Google. CSP is the wrong layer to fix it — images legitimately come from
  everywhere — and the fix is to stop constructing those URLs.
- **Persisted panels from older builds.** `restorePanels` (`store/data.ts:635`)
  restores whatever `kind` a saved workspace holds. A workspace saved by a build
  where `spawnWebviewPanel` was still wired will restore a `kind: 'webview'`
  panel and show an empty frame. It has an "open in browser" button; deleting
  the dead component should also migrate or drop those panels.

## Checking a change by hand

`cargo test` cannot tell you whether a page *loads* — the policy is enforced by
the webview at runtime. It can tell you whether the strings say what Tauri
requires, and `tests/shipped_config.rs` does: the IPC origins in both policies,
and `devCsp` a superset of `csp`. Run `cargo test -p astral-desktop --test
shipped_config` after any edit. That covers the one class of mistake nothing else
sees; everything below still has to be done by hand.

After touching either string:

1. `cargo tauri dev`, open the webview console, watch for `Refused to …`.
2. Cmd+T, and type a URL into the address bar. Both should load pages.
3. Play a video panel, play an audio panel, open a panel with a route map.
4. Settings → the OpenRouter model picker should populate.
5. Ask the agent for something that routes to a service. A panel must appear on
   the canvas. If the chat answers and the canvas stays empty, the IPC is being
   refused — look for `Refused to connect to ipc://localhost/...` in the console.
6. Repeat against a **production** build. `devCsp` hides production CSP
   mistakes completely, and in `tauri dev` no policy is enforced at all: the
   frontend is served by Vite, not by Tauri's asset protocol, so neither string
   reaches the webview. Every verification that has ever missed a CSP bug in this
   project missed it here.
