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
allowance.

**Neither string carries `upgrade-insecure-requests` any more.** It upgrades
loopback too, which is fatal to the one `http://` origin the production app now
depends on — see "The local embed origin" below. It also contradicted this
policy's own `connect-src http://ipc.localhost`, which it would have upgraded out
of existence on Windows. It defended nothing: every other source in both strings
is `'self'`, `https:` or an explicit https origin.
`tests/shipped_config.rs` asserts it stays out.

## Production directives

| Directive | Value | Who needs it |
| --- | --- | --- |
| `default-src` | `'self'` | Everything not named below is refused. |
| `connect-src` | `'self'` | The bundled app's own assets. |
| | `ipc:` | **Tauri's own IPC, on macOS, Linux and iOS.** Every `invoke()` and every `listen()` is a `fetch` to `ipc://localhost/<command>`. Without it the webview refuses `ipc://localhost/plugin%3Aevent%7Clisten`, no event listener ever registers, and the app receives nothing Rust emits. See "The IPC origins" below — this is not optional and Tauri does not add it for us. |
| | `http://ipc.localhost` | The same thing on **Windows and Android**, which use `http://ipc.localhost/<command>` instead. One config builds all our bundles, so both entries ship or one platform is broken. |
| | `https://*.perseusoft.tech` | The gateway (`/v1/chat`, `/v1/llm`, `/v1/agent/*`, `/v1/tts`, `/v1/uadp/translate`), the sentinel, and the UADP services under `UADP_BASE_URL`. |
| | `https://astrallab.dev`, `https://downloads.astrallab.dev` | The first-run page, and the release manifest (`astral-releases/latest.json`) the update check reads (#154). |
| | `https://openrouter.ai` | `OpenRouterModelPicker.tsx` fetches the public model catalogue. No key, no auth header. **Scheduled to move behind the gateway** — delete this entry when it does. |
| `style-src` | `'self' 'unsafe-inline'` | Solid's inline `style={{…}}` props. Removing this means moving every inline style to a class. |
| `script-src` | `'self'` | Nothing else. In dev `'self'` already *is* `http://localhost:1420`, so the old extra localhost entry bought nothing there and was live in production. |
| `img-src` | `'self' data: blob: https:` | Remote thumbnails, avatars and favicons come from arbitrary hosts by nature, so this one is deliberately broad. See "Known gaps". |
| `font-src` | `'self' data:` | Bundled fonts only. No remote font CDN — that was removed on purpose; a font request is a beacon. |
| `frame-src` | one loopback origin and three hosts, below | See the next section. |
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

## `frame-src` — the sources, and why it is not wider

Every `<iframe>` in the app, as of this writing:

| Where | Host | Status |
| --- | --- | --- |
| `FloatingPanel.tsx:1867` | `http://127.0.0.1:*` | Live — video panels, on Tauri. The page that frames YouTube; see below. |
| `FloatingPanel.tsx:1814` | `https://www.youtube-nocookie.com` | Live — video panels, in a browser (web mode) only. |
| `FloatingPanel.tsx:3480` | `https://w.soundcloud.com` | Live — audio playback. |
| `FloatingPanel.tsx:4026` | `https://www.openstreetmap.org` | Live — route maps, URL built dynamically on the same line. |
| `FloatingPanel.tsx:1305` | arbitrary — `src={props.url}` | **Dead.** See below. |

### The local embed origin — the one `http://` source, and why a video needs it

YouTube refuses to play an embed that arrives with no `Referer` header. Its own
name for the refusal is `PLAYABILITY_ERROR_CODE_EMBEDDER_IDENTITY_MISSING_REFERRER`;
the player draws it as **"Video player configuration error — Error 153"**. Only
the *presence* of the header is checked: measured against the live endpoint, any
non-empty value is accepted — `https://…`, `http://127.0.0.1:50192/`,
`tauri://localhost`, even `garbage-not-a-url` — and the `origin=` query parameter
is no substitute.

On macOS, iOS and Linux the app's document is `tauri://localhost`
(`tauri::protocol::origin()`; Windows and Android get `http://tauri.localhost`).
WebKit generates no `Referer` from a document whose URL is not in the HTTP
family: `SecurityPolicy::generateReferrerHeader` returns an empty string at
`if (!referrer.protocolIsInHTTPFamily())` *before* it reads the referrer policy,
and `shouldHideReferrer` independently returns true for `!referrerIsWebURL`.
Measured in a production build: a `tauri://localhost` document sent no `Referer`
under `strict-origin-when-cross-origin`, `no-referrer-when-downgrade`, `origin`
*or* `unsafe-url`. **No `referrerpolicy` attribute can fix this** — a previous
attempt that set one, and documented itself as the fix, changed nothing.

So the player is not framed from here. `src-tauri/src/embed.rs` binds
`127.0.0.1` on an ephemeral port and serves exactly one document — a page whose
only content is the YouTube iframe — and the panel frames *that*. YouTube then
sees `Referer: http://127.0.0.1:<port>/` and plays. The port is minted at
runtime, which is why this source carries `:*` and not a number.

Three consequences worth knowing before touching this:

- **`upgrade-insecure-requests` must stay out of both strings.** With it, WebKit
  rewrites `http://127.0.0.1:<port>` to `https://`; the listener speaks plain
  HTTP, so the frame loads nothing at all. This was measured, not inferred — a
  TLS ClientHello arrived at the listener and no HTTP request ever did.
- **Removing `http://127.0.0.1:*` puts error 153 back**, on macOS and Linux
  only. A Windows developer would not see it, and neither would `tauri dev`:
  under Vite the document is `http://localhost:1420`, which has a referer to
  send.
- **The listener is not a general-purpose server.** It answers only
  `GET /embed/youtube/<token>/<videoId>` — a token minted per run, an id of
  exactly eleven `[A-Za-z0-9_-]` characters, and a `Host` header matching the
  loopback authority it bound. Everything else is a 404.

`https://www.youtube-nocookie.com` stays in `frame-src` because web mode — the
same frontend served from an https origin — has a referer of its own and frames
YouTube directly.

### SoundCloud and OpenStreetMap are not affected by any of this

Worth stating, because the obvious guess is that they would be. Both widget
endpoints were fetched with and without a `Referer`: byte-identical responses.
Neither gates on the header, and the API calls their widget JS then makes are
same-origin from the widget's own https document, so the app's scheme never
enters into it. They need no wrapper.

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
3. Play a video panel, play an audio panel, open a panel with a route map. If
   the video shows "Video player configuration error — Error 153", the embed
   origin is not reachable: check `frame-src` for `http://127.0.0.1:*`, check
   that neither string carries `upgrade-insecure-requests`, and look for
   `video embed origin listening` in `astral.log`.
4. Settings → the OpenRouter model picker should populate.
5. Ask the agent for something that routes to a service. A panel must appear on
   the canvas. If the chat answers and the canvas stays empty, the IPC is being
   refused — look for `Refused to connect to ipc://localhost/...` in the console.
6. Repeat against a **production** build. `devCsp` hides production CSP
   mistakes completely, and in `tauri dev` no policy is enforced at all: the
   frontend is served by Vite, not by Tauri's asset protocol, so neither string
   reaches the webview. Every verification that has ever missed a CSP bug in this
   project missed it here.
