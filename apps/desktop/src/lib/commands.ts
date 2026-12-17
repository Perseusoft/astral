import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { language } from '../store/language';
import type { TabWinSummary } from '../tabwin/types';

/**
 * Ping the Tauri backend. Returns a greeting string.
 */
export const ping = (value: string): Promise<string> =>
  invoke('ping', { value });

/**
 * Send a turn to the Rust agent.
 *
 * `language` is the code from the language setting and tells AstralMind which
 * language to write the user-visible reply in. Read here rather than at every
 * call site so no caller can forget it — the failure mode is silent (an English
 * reply read aloud by a Spanish voice), which is exactly the kind of bug that
 * survives review. Rust re-validates it and falls back to English.
 */
export const agentSendText = (
  content: string,
  mode: string = 'uadp',
  agentId: string = 'default',
  /**
   * A one-turn override of the language above, for "ask this publisher for it
   * in Spanish". Null or omitted keeps the user's setting, which is what every
   * caller but the content-language badge wants. Rust re-validates the tag and
   * falls back to English, so a bad value costs a language and not a turn.
   */
  turnLanguage?: string | null,
): Promise<void> =>
  invoke('agent_send_text', {
    content,
    mode,
    agentId,
    language: turnLanguage && turnLanguage.trim() ? turnLanguage.trim() : language(),
  });

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  requires_api_key: boolean;
  is_local: boolean;
  context_window: number;
}

export const agentGetModels = (): Promise<ModelInfo[]> =>
  invoke('agent_get_models');

/** Pass an empty string to reset to the default model (Auto). */
export const agentSetModel = (model: string, agentId: string = 'default'): Promise<void> =>
  invoke('agent_set_model', { model, agentId });

export const uadpRegisterDomain = (domain: string): Promise<void> =>
  invoke('uadp_register_domain', { domain });

/**
 * Gateway auth (astral-gw/2). Rust owns the app key and the install key; these
 * wrappers only carry the request shape and get headers back. `body` must be
 * the exact string the request will send. `path` is the path plus query,
 * starting with `/v1/`. `origin` is `new URL(url).origin` of the URL about to
 * be called: Rust answers only for the gateway it talks to itself, and rejects
 * any other origin (no headers, nothing enrolled or discarded).
 */
export const gatewayAuthHeaders = (
  method: string,
  path: string,
  body: string,
  origin: string,
): Promise<Record<string, string>> =>
  invoke<Record<string, string>>('gateway_auth_headers', { method, path, body, origin });

/** `reason` is the 401 body's `retry` value. True means a retry is worthwhile. */
export const gatewayAuthInvalidate = (reason: string): Promise<boolean> =>
  invoke<boolean>('gateway_auth_invalidate', { reason });

/**
 * Ask Rust to resync the signer's clock after a `clock_skew` refusal. Takes no
 * time: Rust reads the gateway's own clock. Rejects when it was refused (rate
 * limited, unreachable, or the clock is too far off).
 */
export const gatewayAuthClock = (): Promise<void> => invoke<void>('gateway_auth_clock');

export const uadpListServices = (): Promise<unknown[]> =>
  invoke('uadp_list_services');

export type ByokProvider =
  | 'groq'
  | 'cerebras'
  | 'gemini'
  | 'openai'
  | 'mistral'
  | 'deepseek'
  | 'xai'
  | 'openrouter'
  | 'anthropic'
  | 'nvidia';

export const byokLlmComplete = (provider: ByokProvider, body: unknown): Promise<unknown> =>
  invoke<unknown>('byok_llm_complete', { provider, body });

export const byokLlmHasKey = (provider: ByokProvider): Promise<boolean> =>
  invoke<boolean>('byok_llm_has_key', { provider });

export type SecretScope = 'byok' | 'uadp' | 'session';

export const secretSet = (scope: SecretScope, key: string, value: string): Promise<void> =>
  invoke('secret_set', { scope, key, value });

export const secretDelete = (scope: SecretScope, key: string): Promise<void> =>
  invoke('secret_delete', { scope, key });

// ── Browser commands ──────────────────────────────────────────────────────────

/**
 * Which cookie/storage jar a browser panel uses (`commands/browser_profile.rs`
 * `ProfileRequest`, tagged by `kind`). Only applies when the webview is
 * created: Rust refuses to re-open an existing tab on another profile.
 */
export type TabProfile =
  | { kind: 'default' }
  | { kind: 'ephemeral' }
  | { kind: 'project'; id: string; label?: string };

/**
 * Create (or move/show) a tab's webview. `profile` is left out of the IPC
 * arguments for the default jar, so a default tab sends exactly what it sent
 * before profiles existed.
 */
export async function browserTabOpen(args: {
  tabId: string;
  url?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  profile?: TabProfile;
}): Promise<void> {
  const { profile, ...rest } = args;
  await invoke('browser_tab_open', profile && profile.kind !== 'default' ? { ...rest, profile } : rest);
}

/** `browser_profile.rs` `BrowserProfileInfo`. `createdAt` is ms epoch. */
export interface BrowserProfileInfo {
  id: string;
  label: string;
  createdAt: number;
  uuid: string;
  inUse: boolean;
  openTabs: string[];
  sizeBytes?: number;
}

/** `browser_profile.rs` `BrowserProfileDeleted`. */
export interface BrowserProfileDeleted {
  id: string;
  removedStore: boolean;
  /** The platform kept the store while Astral runs; it is removed at the next launch. */
  removalPendingRestart: boolean;
  /** Every cookie, storage and cache entry in it was deleted now. */
  wiped: boolean;
  /**
   * Present only when the data could not be proven gone (then `wiped` is
   * false and the profile stays pending removal until the next launch). The
   * UI shows it instead of reporting a clean delete.
   */
  warning?: string;
}

/** Every project profile Astral has opened, with the tabs on it now. Main window only. */
export const browserProfilesList = (): Promise<BrowserProfileInfo[]> => invoke<BrowserProfileInfo[]>('browser_profiles_list');

/** Refused (rejects) while a tab uses the profile. */
export const browserProfileDelete = (id: string): Promise<BrowserProfileDeleted> =>
  invoke<BrowserProfileDeleted>('browser_profile_delete', { id });

/** `browser_site_data.rs` `SiteDataKind`. */
export type SiteDataKind = 'cookies' | 'localStorage' | 'sessionStorage' | 'indexedDB' | 'cache' | 'serviceWorkers' | 'all';

/** `browser_site_data.rs` `ClearSiteDataResult`. `cleared` are registrable domains. */
export interface ClearSiteDataResult {
  host: string;
  cleared: string[];
  kinds: SiteDataKind[];
  reloaded: boolean;
}

/**
 * Clear the tab's site data in its **own** data store. The unit WebKit removes
 * is the registrable domain, so `app.example.com` clears `example.com` and all
 * its subdomains (and `localhost` every port). Main window only.
 */
export const browserTabClearSiteData = (
  tabId: string,
  kinds: SiteDataKind[],
  reload: boolean,
): Promise<ClearSiteDataResult> => invoke<ClearSiteDataResult>('browser_tab_clear_site_data', { tabId, kinds, reload });

/** Reload bypassing the cache. */
export const browserTabHardReload = (tabId: string): Promise<void> => invoke('browser_tab_hard_reload', { tabId });

/** `holes`: what Astral's HTML must show through at this frame (#185); Rust applies them together with the move. */
export async function browserTabSetBounds(args: {
  tabId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  holes?: { x: number; y: number; w: number; h: number }[];
}): Promise<void> {
  await invoke('browser_tab_set_bounds', args);
}

export async function browserTabHide(tabId: string): Promise<void> {
  await invoke('browser_tab_hide', { tabId });
}

export async function browserTabsHideAll(): Promise<void> {
  await invoke('browser_tabs_hide_all');
}

export async function browserTabNavigate(tabId: string, url: string): Promise<void> {
  await invoke('browser_tab_navigate', { tabId, url });
}

/**
 * Suggestions for half-typed text from the chosen engine (#120). Rust fetches
 * them (no cookies, 500 ms), refuses a private tab and an engine without an
 * endpoint, and returns only strings from a validated answer, at most six.
 */
export async function searchSuggest(tabId: string, engine: string, lang: string, query: string): Promise<string[]> {
  return invoke<string[]>('search_suggest', { tabId, engine, lang, query });
}

/** One local history or bookmark suggestion (#132). Mirrors the Rust `history_query` answer. */
export interface HistorySuggestion {
  url: string;
  title: string;
  visitCount: number;
  lastVisitMs: number;
  source: 'history' | 'bookmark';
}

/** Local history and bookmarks matching half-typed text, best first. Never leaves the device. */
export async function historyQuery(text: string, limit?: number): Promise<HistorySuggestion[]> {
  return invoke<HistorySuggestion[]>('history_query', { text, limit });
}

/** The most visited and recent pages (frecency, each URL once). Empty when "Save history" is off. */
export async function historyRecent(limit?: number): Promise<HistorySuggestion[]> {
  return invoke<HistorySuggestion[]>('history_recent', { limit });
}

/** The user typed and submitted this address by hand (weighs more in the ranking). */
export async function historyNoteTyped(url: string): Promise<void> {
  await invoke('history_note_typed', { url });
}

export async function historyRemove(url: string): Promise<void> {
  await invoke('history_remove', { url });
}

export async function historyClear(): Promise<void> {
  await invoke('history_clear');
}

export async function historyEnabledGet(): Promise<boolean> {
  return invoke<boolean>('history_enabled_get');
}

export async function historyEnabledSet(enabled: boolean): Promise<void> {
  await invoke('history_enabled_set', { enabled });
}

export async function browserTabClose(tabId: string): Promise<void> {
  await invoke('browser_tab_close', { tabId });
}

/** Sets a tab's page zoom; resolves to the factor Rust applied (clamped to 0.25-5). */
export async function browserTabSetZoom(tabId: string, factor: number): Promise<number> {
  return invoke<number>('browser_tab_set_zoom', { tabId, factor });
}

// ── Find in page (#156) ───────────────────────────────────────────────────────
// Mirrors `src-tauri/src/commands/browser_find.rs` (camelCase). `y` is 0..1 of
// the document height.

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
}

export interface FindMatch {
  index: number;
  snippet: { before: string; match: string; after: string };
  y: number;
}

export interface FindResult {
  count: number;
  /** Index of the current match, -1 when there is none. */
  current: number;
  /** At most 500. */
  matches: FindMatch[];
  truncated: boolean;
  /** False when only the current match is shown in the page. */
  highlight: boolean;
}

export interface FindMove {
  count: number;
  current: number;
  y: number;
}

export type FindTarget = number | 'next' | 'prev';

/** Searches a tab's page. An empty query clears the highlights. */
export async function browserFind(tabId: string, query: string, options?: FindOptions): Promise<FindResult> {
  return invoke<FindResult>('browser_find', { tabId, query, options });
}

/** Moves to a match (wraps for next/prev) and returns where it landed. */
export async function browserFindGo(tabId: string, target: FindTarget): Promise<FindMove> {
  return invoke<FindMove>('browser_find_go', { tabId, target });
}

export async function browserFindClear(tabId: string): Promise<void> {
  await invoke('browser_find_clear', { tabId });
}

// ── Tab windows (#165) ────────────────────────────────────────────────────────
// Mirrors `src-tauri/src/tabwin/mod.rs`; the wire types are `src/tabwin/types.ts`.

/** Moves a canvas panel's page into a window of its own, without reloading it. */
export async function browserDetach(tabId: string): Promise<{ windowLabel: string }> {
  return invoke<{ windowLabel: string }>('browser_detach', { tabId });
}

/** Puts a detached tab back on the canvas (closes its window). */
export async function browserAttach(tabId: string): Promise<void> {
  await invoke('browser_attach', { tabId });
}

/** Every open tab window; the way to ask after a restart or a missed event. */
export async function tabwinList(): Promise<TabWinSummary[]> {
  return invoke<TabWinSummary[]>('tabwin_list');
}

export async function browserTabToggleDevtools(tabId: string): Promise<void> {
  await invoke('browser_tab_toggle_devtools', { tabId });
}

/**
 * Ask WebKit which of these domains hold website data, and which hold a cookie
 * whose *name* is known to mean "signed in".
 *
 * **Query-by-domain**: one probe per domain asked for, in the order asked. A
 * domain not in `domains` is not in the answer, which is why the caller must
 * pass the domains it is about to render and why `lib/site-sessions.ts` reads a
 * missing one as a contract break rather than as "never opened".
 *
 * Reads no cookie *value* — only names, domains and WebKit's own data-type
 * names cross the IPC boundary. `commands/web_session.rs` is the whole story.
 *
 * The raw shape is deliberately `unknown` here. This module is the thin
 * `invoke` wrapper; the parsing, the tri-state refusals and the verdict live in
 * `lib/site-sessions.ts`, which is where they can be tested without Tauri. A
 * typed return here would be a second, unchecked copy of that contract — the
 * frontend asserting a shape it never verified.
 */
export const browserSessionProbe = (domains: readonly string[]): Promise<unknown> =>
  invoke<unknown>('browser_session_probe', { domains: [...domains] });

// ── Streaming app windows ─────────────────────────────────────────────────────

/**
 * Open a streaming service as its own Astral window — no URL bar, the service
 * name in the title, native fullscreen, and the session the user already has.
 *
 * The whole contract is `commands/streaming_app.rs`'s module header, and these
 * are the parts a caller here has to get right:
 *
 *  • **The argument is `serviceId`, not `service_id`.** `#[tauri::command]`
 *    renames arguments to camelCase, and the snake_case spelling arrives as a
 *    missing-argument error *at runtime* with nothing failing at build time.
 *    That is why the id is a positional parameter of this function and the
 *    object literal is written once, here, instead of at each call site.
 *  • **`id`, never a URL.** Rust owns the table of eight, so the set of places
 *    an app window can be pointed is fixed at compile time. An unknown id is
 *    refused, by name, rather than opened.
 *  • **Idempotent.** A second call for a service whose window is already open
 *    focuses that window and builds nothing. So no caller needs to track which
 *    services are open, and `streaming_app.rs` asks that none try — Tauri's own
 *    window registry is the one copy of that fact.
 *  • **Rejects with a sentence.** The error is a `string` already written for a
 *    human — either `unknown streaming service: <id>` with the ids it does
 *    know, or what the window system refused — and is safe to show as-is.
 *  • **No events come back.** The window is a window; the user closes it, and
 *    nothing in the main window has to react.
 *
 * The ids come from `lib/streaming-services.ts`, and a Rust test
 * (`the_table_matches_the_frontends`) fails the build if the two lists drift —
 * so this takes a plain `string` rather than a union retyped here, which would
 * be a third copy of a list two sides already agree on.
 */
export const streamingAppOpen = (serviceId: string): Promise<void> =>
  invoke('streaming_app_open', { serviceId });

/**
 * Mount a streaming service **inside the main window**, as one of Astral's own
 * surfaces, and get back the tab id that drives it.
 *
 * This is the primary surface. *"casi solo que lo abrio en una nueva venta tiene
 * que abrirse como componente de astral no abrir unannueva ventana"* — the
 * contents of `streamingAppOpen` were right and the container was not, so the
 * same service now attaches as a child webview positioned over a placeholder
 * div, exactly the way `components/browser/BrowserPanelBody.tsx` positions a
 * browser panel.
 *
 * `x`, `y`, `w`, `h` are logical pixels relative to the main window's content
 * area — the same frame `browserTabOpen` takes, for the same reason: the
 * frontend owns the geometry and Rust owns the URL.
 *
 * ## The return value is the only id you may use
 *
 * It is the **tab id**, and `commands/streaming_app.rs` owns its spelling.
 * Rebuilding the string here instead of keeping what came back is the one
 * mistake on this surface with no visible failure: `browser_tab_hide`,
 * `browser_tab_set_bounds`, `browser_tab_close` and
 * `browser_tab_toggle_devtools` each `get_webview` the derived label and
 * `Ok(())` when the lookup finds nothing, so an id Rust never issued produces
 * a player painted permanently over the canvas that silently ignores every
 * command aimed at it, and not one line in any log. `store/streaming.ts` keeps
 * the returned value and is the only thing that ever supplies a tab id for a
 * mounted service.
 *
 * ## Five commands work on it, two refuse it
 *
 * Working, with no new Rust at all, because the webview's label is
 * `astral-tab-<returned id>` and that is the whole contract the per-id
 * commands derive: `browserTabSetBounds`, `browserTabHide`,
 * `browserTabsHideAll`, `browserTabClose`, `browserTabToggleDevtools`.
 *
 * Refused, by `browser::refuse_if_mounted_service`, with a sentence naming the
 * five that do work: `browserTabOpen` and `browserTabNavigate` — the two that
 * take a **URL from TypeScript**. A mounted service's URL comes from Rust's
 * table of eight and `serviceId` is the only thing this layer gets to pass,
 * which is what keeps a Safari-UA webview sitting on the user's real cookie jar
 * from being pointed anywhere a caller likes.
 *
 * ## Idempotent, and that is what makes it callable from a ResizeObserver
 *
 * A second call for an already-mounted service repositions and resizes that
 * webview, re-registers it, returns the same id, and deliberately **does not
 * re-navigate** — re-navigating would throw the user out of whatever they were
 * watching. So it is safe on every layout change, and no caller needs to track
 * which services are mounted.
 *
 * ## No event comes back
 *
 * Unlike `browserTabOpen` there is no `browser:page-loaded`: a mounted service
 * has no URL bar and no tab title, so nothing in the main window has to react.
 * Do not wait for one.
 *
 * Rejects with a human-readable sentence, safe to render as-is.
 */
export const streamingAppMount = (
  serviceId: string,
  bounds: { x: number; y: number; w: number; h: number },
): Promise<string> =>
  invoke<string>('streaming_app_mount', { serviceId, ...bounds });

/* ── What a streaming surface is playing ─────────────────────────────────────
 *
 * The whole contract is `commands/streaming_media.rs`'s module header. The
 * shapes below are its `NowPlaying`, `MediaKeyEvent`, `SourceStarted` and
 * `LocalMediaState`, camelCase on the wire.
 *
 * `streaming_media_report` is deliberately absent: it is the probe's channel
 * from inside the third-party page, and the ACL refuses it from this window.
 */

/** `streaming_media.rs` `MediaAction`. */
export type StreamingMediaAction = 'toggle' | 'play' | 'pause' | 'next' | 'prev' | 'seek' | 'seekBy';

/** `streaming:nowplaying` payload and `streaming_media_current`'s answer. */
export interface StreamingNowPlaying {
  serviceId: string;
  serviceName: string;
  /** Rust's tab id when `surface` is `mounted`; `null` for an app window. */
  tabId: string | null;
  surface: 'mounted' | 'window';
  title: string;
  artist: string;
  /** `https` only, already validated by Rust. */
  artwork: string | null;
  playing: boolean;
  muted: boolean;
  /** Seconds, `null` when unknown. */
  position: number | null;
  /** Seconds, `null` when unknown or live. */
  duration: number | null;
  live: boolean;
  hasVideo: boolean;
}

/** `media:key` payload. */
export interface MediaKeyEvent {
  action: StreamingMediaAction;
  /** Seconds, for `seek` only. */
  position: number | null;
  /**
   * `local`: Astral's own player played last and **this side must act**.
   * `streaming`: Rust already sent it to the surface; informational.
   */
  target: 'local' | 'streaming' | 'none';
  serviceId: string | null;
}

/** `media:source-started` payload: a streaming surface started playing audibly. */
export interface MediaSourceStarted {
  source: 'streaming';
  serviceId: string;
  tabId: string | null;
}

/** `media_local_state`'s `state` argument. */
export interface LocalMediaState {
  playing: boolean;
  title?: string;
  artist?: string;
  artwork?: string;
  position?: number;
  duration?: number;
  /** `false` when the in-app player has nothing loaded any more. */
  present?: boolean;
}

export const STREAMING_NOW_PLAYING_EVENT = 'streaming:nowplaying';
export const MEDIA_KEY_EVENT = 'media:key';
export const MEDIA_SOURCE_STARTED_EVENT = 'media:source-started';

/** The active streaming now-playing, or `null`. Ask at boot: an HMR reload misses earlier events. */
export const streamingMediaCurrent = (): Promise<StreamingNowPlaying | null> =>
  invoke<StreamingNowPlaying | null>('streaming_media_current');

/**
 * Drive a streaming surface. `value` is seconds: absolute for `seek`, relative
 * for `seekBy`, ignored otherwise. Rejects with a human sentence when the
 * service is not open.
 */
export const streamingMediaControl = (
  serviceId: string,
  action: StreamingMediaAction,
  value?: number,
): Promise<void> =>
  invoke('streaming_media_control', value === undefined ? { serviceId, action } : { serviceId, action, value });

/**
 * Show a **mounted** service's video at this rect (logical px in the main
 * window's content area — the frame `getBoundingClientRect` reports) and get
 * its tab id back. Calling it again while mini only moves it.
 */
export const streamingMediaMiniEnter = (
  serviceId: string,
  rect: { x: number; y: number; w: number; h: number },
): Promise<string> =>
  invoke<string>('streaming_media_mini_enter', { serviceId, ...rect });

/** Put the surface back where its panel last wanted it. A no-op when not mini. */
export const streamingMediaMiniExit = (serviceId: string): Promise<void> =>
  invoke('streaming_media_mini_exit', { serviceId });

/** Astral's own player (music panel, Mini TV) reports its state. */
export const mediaLocalState = (state: LocalMediaState): Promise<void> =>
  invoke('media_local_state', { state });

/* ── Developer mode / MCP ────────────────────────────────────────────────────
 *
 * The whole contract is `src-tauri/src/devmcp/mod.rs`'s module header, and
 * the permission matrix behind it is `crates/astral-mcp/src/policy.rs`. Every
 * shape below is a Rust struct serialised camelCase. Rust enforces what an
 * agent may do on every call; nothing here is a security boundary — this side
 * only shows the user what they allowed and what is happening.
 *
 * Every command is refused unless it comes from the main window.
 */

/** `policy.rs` `Scope`: which tabs an agent can reach at all. */
export type DevMcpScope = 'shared' | 'browser' | 'browser_and_streaming';

/** `policy.rs` `Groups`. `passwordFields` is not a tool group: it lets `type` write into password inputs. */
export interface DevMcpGroups {
  read: boolean;
  navigate: boolean;
  interact: boolean;
  network: boolean;
  console: boolean;
  screenshot: boolean;
  evaluate: boolean;
  /** `page_fetch` / `astral.fetch`: requests with the shared tab's session. Off by default. */
  fetch: boolean;
  passwordFields: boolean;
  /**
   * `upload` / `astral.upload`: the agent attaches files from the project (and the upload folders) to a page's file
   * input; Astral reads the bytes itself. Off by default. Optional because a backend from before #151 does not send
   * it; read it through `?? false`.
   */
  upload?: boolean;
  /**
   * `close_tab` on a tab the user opened (#162). A tab the agent opened itself closes without it. Off by default and
   * risky like `upload`: it ends something the user may still be using. Optional for old backends; read it through
   * `?? false`.
   */
  tabsManage?: boolean;
  /**
   * `send_stream_message` (#161): the agent sends a message on a WebSocket the page opened. Off by default, risky,
   * refused on protected environments. Optional for old backends; read it through `?? false`.
   */
  streamSend?: boolean;
  /**
   * `services_list` (#172): the agent sees the local dev services (listening processes and Docker containers). On by
   * default; optional for old backends, read it through `?? true`.
   */
  services?: boolean;
  /**
   * `request_*` and `astral.request` (#173): the agent sends the project's saved API requests (variables, assertions,
   * timings, evidence). On by default; a write on a protected environment asks the user each time. Optional for old
   * backends, read it through `?? true`.
   */
  requests?: boolean;
  /**
   * Code mode (issue #26): agents may call `run_script`, sandboxed JavaScript
   * that calls Astral's tools and returns only what the script returns. Off by
   * default. Optional only because a backend built before code mode does not
   * send it; read it through `?? false`.
   */
  script?: boolean;
  /**
   * Test runs (issue #31): `astral.test`/`astral.step`/`astral.expect` in
   * scripts and the `test_runs_list`/`test_run_get` tools. On by default but
   * only effective while `script` is on. Optional for the same reason as
   * `script`; read it through `?? true`.
   */
  tests?: boolean;
}

/** `policy.rs` `Settings`. */
export interface DevMcpSettings {
  enabled: boolean;
  scope: DevMcpScope;
  groups: DevMcpGroups;
  /**
   * Error Inbox: a request slower than this (ms) is reported as a `slow`
   * group. Rust defaults it to {@link DEFAULT_SLOW_API_MS}. Optional here
   * only because a backend built before the Error Inbox does not send it;
   * read it through `?? DEFAULT_SLOW_API_MS`.
   */
  slowApiMs?: number;
  /**
   * Code mode's compact tool list: agents only see `run_script`, `list_tabs`,
   * `open_tab`, `snapshot`, `screenshot` and `errors`; everything else is
   * reached from scripts. Only meaningful with `groups.script`. Optional for
   * the same reason as `groups.script`; read it through `?? false`.
   */
  compactTools?: boolean;
  /** Test-run folders kept (oldest deleted first). Rust default 50, range 1–1000. */
  testRunsKeep?: number;
  /** Saved-request runs kept (#173, oldest deleted first). Rust default 200, range 10–2000. Passed through untouched. */
  requestRunsKeep?: number;
  /**
   * Action cues (#112): the agent's pointer, click ripple and typing ring in
   * shared tabs. Visual only. Optional because an older settings file or
   * backend omits it; read it through {@link DEFAULT_ACTION_CUES}.
   */
  actionCues?: ActionCuesSettings;
  /**
   * Open the tabs each MCP agent opens in a window of that agent's own (#165),
   * so several agents can test in parallel. Rust defaults it to on. Optional
   * because an older settings file or backend omits it; read it through
   * {@link DEFAULT_AGENT_WINDOWS}.
   */
  agentWindows?: boolean;
  /**
   * When Astral starts on a new version, refresh the skill, subagent and
   * AGENTS.md section it installed earlier (#167). Rust defaults it to on.
   * Optional for the same reason as `agentWindows`; read it through
   * {@link DEFAULT_AUTO_UPDATE_AGENT_FILES}.
   */
  autoUpdateAgentFiles?: boolean;
  /**
   * Keep saved tests and collections available to agents while Astral is
   * closed: the background service `astrald` is installed while this and
   * `enabled` are on (#160). Rust defaults it to on; read it through
   * {@link DEFAULT_BACKGROUND_SERVICE}.
   */
  backgroundService?: boolean;
}

/** `backgroundService` when Rust did not say. */
export const DEFAULT_BACKGROUND_SERVICE = true;

/** `agentWindows` when Rust did not say. */
export const DEFAULT_AGENT_WINDOWS = true;

/** `autoUpdateAgentFiles` when Rust did not say. */
export const DEFAULT_AUTO_UPDATE_AGENT_FILES = true;

/** `devmcp/policy.rs` action cues. Rust clamps `moveMs` to 0–1000. */
export interface ActionCuesSettings {
  enabled: boolean;
  moveMs: number;
}

/** `actionCues` when Rust did not say. */
export const DEFAULT_ACTION_CUES: ActionCuesSettings = { enabled: true, moveMs: 180 };

/** `slowApiMs` when Rust did not say. */
export const DEFAULT_SLOW_API_MS = 1500;

/** `server.rs` `ClientInfo`. `connectedAt` is ms epoch. */
export interface DevMcpClient {
  sessionId: number;
  name?: string;
  version?: string;
  connectedAt: number;
}

/** `devmcp/mod.rs` `DevMcpStatus`. */
export interface DevMcpStatus {
  settings: DevMcpSettings;
  listening: boolean;
  platformSupported: boolean;
  socketPath?: string;
  auditLogPath?: string;
  bridgePath?: string;
  /** Why `bridgePath` is missing or must not be written into a client config. */
  bridgeWarning?: string;
  connectCommand: string;
  clients: DevMcpClient[];
  sharedTabs: string[];
  error?: string;
}

/** `devmcp:client` — `server.rs` `ClientEvent`. */
export interface DevMcpClientEvent {
  sessionId: number;
  state: 'connected' | 'disconnected';
  clientName?: string;
  clientVersion?: string;
  ts: number;
}

/** `devmcp:activity` — `server.rs` `Activity`. `tabId` is absent for tools that name no tab. */
export interface DevMcpActivityEvent {
  sessionId: number;
  tool: string;
  tabId?: string;
  ok: boolean;
  ts: number;
  /** Only for `tool === 'upload_files'`: what is going into the page (never a path). */
  detail?: DevMcpUploadDetail;
}

/** One file an agent uploads: its name (never a path) and size in bytes. */
export interface DevMcpUploadFile {
  name: string;
  size: number;
}

/** `{origin, files, bytes}` of an upload, in `devmcp:activity.detail` and `devmcp:upload`. */
export interface DevMcpUploadDetail {
  origin: string;
  files: DevMcpUploadFile[];
  bytes: number;
}

/** `devmcp:stream-send` (#161): an agent sent a message on a page's WebSocket. Never carries the whole payload. */
export interface DevMcpStreamSendEvent {
  sessionId: number;
  client?: string;
  tabId: string;
  origin: string;
  streamId: string;
  url: string;
  kind: 'text' | 'binary';
  size: number;
  preview?: string;
  ts: number;
}

/**
 * `devmcp:upload` — `server.rs` `UploadNotice` (camelCase). Sent before the
 * bytes go into the page, always, even with in-page cues off. No paths.
 */
export interface DevMcpUploadEvent extends DevMcpUploadDetail {
  sessionId: number;
  client?: string;
  tabId: string;
  ts: number;
}

/** `devmcp:tab-shared`. */
export interface DevMcpTabSharedEvent {
  tabId: string;
  shared: boolean;
  /** Shared by an auto-share origin rule (#162), not by the user's toggle or an agent's `open_tab`. */
  auto?: boolean;
}

/**
 * `devmcp:open-tab-request`: an agent called `open_tab`. The UI must create a
 * browser panel whose id is exactly `tabId` and mount it; Rust resolves the
 * request when that webview is created and gives up after 15 s.
 */
export interface DevMcpOpenTabRequest {
  requestId: string;
  tabId: string;
  url: string;
  /**
   * Set when Astral's own chat opened the tab (#17, id `panel-chat-…`). Such a
   * tab is NOT shared with MCP agents: only that chat's grant reaches it.
   */
  owner?: DevMcpTabOwner;
  /**
   * `open_tab {profile: "ephemeral"}` (#165): the panel opens on a private
   * cookie jar. Absent means the default store.
   */
  profile?: { kind: 'ephemeral' };
}

/** Who asked for an agent-opened tab. Only the chat names itself today. */
export interface DevMcpTabOwner {
  kind: 'chat';
  chatId: string;
}

export const DEVMCP_CLIENT_EVENT = 'devmcp:client';
export const DEVMCP_ACTIVITY_EVENT = 'devmcp:activity';
export const DEVMCP_UPLOAD_EVENT = 'devmcp:upload';
export const DEVMCP_STREAM_SEND_EVENT = 'devmcp:stream-send';
export const DEVMCP_TAB_SHARED_EVENT = 'devmcp:tab-shared';
export const DEVMCP_STATUS_EVENT = 'devmcp:status';
export const DEVMCP_OPEN_TAB_REQUEST_EVENT = 'devmcp:open-tab-request';
/** `devmcp:activate-tab` / `devmcp:close-tab` (#162): an agent's `activate_tab` / `close_tab`. Rust already checked the call. */
export const DEVMCP_ACTIVATE_TAB_EVENT = 'devmcp:activate-tab';
export const DEVMCP_CLOSE_TAB_EVENT = 'devmcp:close-tab';
export interface DevMcpTabEvent {
  tabId: string;
}

/** A DevTools drawer view, as `devtools_show` names it. */
export type DevtoolsShowView = 'issues' | 'network' | 'console' | 'performance';

/**
 * `devmcp:devtools-show`: an agent's `devtools_show`. Open (or switch, or
 * with `close` close) the tab's DevTools drawer; with `requestId` select that
 * request in Network and open its `detailTab`. Rust already checked the tab
 * is one the agent may reach.
 */
export interface DevMcpDevtoolsShowEvent {
  tabId: string;
  close: boolean;
  view?: DevtoolsShowView;
  /** The drawer's request id (`NetRequest.id`). */
  requestId?: string;
  detailTab?: 'timing' | 'response';
  ts?: number;
}

export const DEVMCP_DEVTOOLS_SHOW_EVENT = 'devmcp:devtools-show';

export const devmcpGetSettings = (): Promise<DevMcpSettings> => invoke<DevMcpSettings>('devmcp_get_settings');

/** Save and apply live (starts/stops the socket). Resolves with the new status. */
export const devmcpSetSettings = (settings: DevMcpSettings): Promise<DevMcpStatus> =>
  invoke<DevMcpStatus>('devmcp_set_settings', { settings });

/** `saved_tests.rs` `UploadFolder` (camelCase): a folder an agent's `upload` may read from, besides the project root. */
export interface UploadFolder {
  /** Canonical absolute path. */
  path: string;
  /** Also files the folder's .gitignore matches. Hidden files are never uploaded, whatever this says. */
  allowIgnored: boolean;
  addedAt: number;
  /** False when the folder was deleted or moved since it was added. */
  exists: boolean;
}

export const uploadFoldersList = (): Promise<UploadFolder[]> => invoke<UploadFolder[]>('upload_folders_list');

/** Rejects with Rust's reason (home, filesystem root, Astral's data folder, relative or missing path). Adding again updates the flag. */
export const uploadFoldersAdd = (path: string, allowIgnored = false): Promise<void> =>
  invoke('upload_folders_add', { path, allowIgnored });

export const uploadFoldersRemove = (path: string): Promise<void> => invoke('upload_folders_remove', { path });

/**
 * `autoshare.rs` `AutoShareRule` (camelCase): one exact origin (`http://localhost:8013`: scheme, host, port; no
 * wildcard, no path). A local origin (`localhost`, `127.0.0.1`, `*.localhost`) is allowed as it is; a public one needs
 * `confirmedPublic: true`, which the UI sets only after showing a warning.
 */
export interface DevMcpAutoShareRule {
  origin: string;
  confirmedPublic: boolean;
}

/** `autoshare.rs` `AutoShare` (#162): off by default; a new tab on a listed origin is shared with AI from the start. */
export interface DevMcpAutoShare {
  enabled: boolean;
  rules: DevMcpAutoShareRule[];
}

export const devmcpGetAutoShare = (): Promise<DevMcpAutoShare> => invoke<DevMcpAutoShare>('devmcp_get_auto_share');

/** Rejects with Rust's message for a rule it will not take. Resolves with what was saved (origins normalised). */
export const devmcpSetAutoShare = (autoShare: DevMcpAutoShare): Promise<DevMcpAutoShare> =>
  invoke<DevMcpAutoShare>('devmcp_set_auto_share', { autoShare });

/** Rejects for an id that is not a tab. */
export const devmcpSetTabShared = (tabId: string, shared: boolean): Promise<void> =>
  invoke('devmcp_set_tab_shared', { tabId, shared });

/** Kill every MCP session and rotate the token: a client has to reconnect from scratch. */
export const devmcpDisconnect = (): Promise<void> => invoke('devmcp_disconnect');

export const devmcpStatus = (): Promise<DevMcpStatus> => invoke<DevMcpStatus>('devmcp_status');

/** `astral_mcp::daemon::Status`: the background service `astrald` (#160). */
export interface BackgroundStatus {
  /** The OS supervisor's unit is installed. */
  installed: boolean;
  /** `idle`: stopped, starts when an agent needs it. `crashed`: see `gaveUp`. */
  state: 'off' | 'running' | 'idle' | 'crashed';
  /** Stopped after repeated crashes; waits for Restart. */
  gaveUp: boolean;
  lastError?: string;
  version?: string;
  /** The running service is not this app's version. */
  versionMismatch: boolean;
  /** Why it is not installed although it is on (development build, binary missing). */
  note?: string;
}

export const devmcpBackgroundStatus = (): Promise<BackgroundStatus> => invoke<BackgroundStatus>('devmcp_background_status');

/** Forget the crashes and install the service again (user button only). */
export const devmcpBackgroundRestart = (): Promise<BackgroundStatus> => invoke<BackgroundStatus>('devmcp_background_restart');


/* ── One-click MCP client setup (`devmcp/clients.rs`) ───────────────────── */

/** `clients.rs` skills state: the `astral-testing` skill and `astral-tester` subagent (Claude Code only). */
export type McpSkillsState = 'unsupported' | 'missing' | 'outdated' | 'installed' | 'conflict';

export type McpClientId = 'claudeCode' | 'cursor' | 'vscode' | 'windsurf' | 'devinDesktop' | 'claudeDesktop' | 'copilotJetbrains';

/** `clients.rs` `ClientTarget`. */
export interface McpClientTarget {
  id: McpClientId;
  name: string;
  /** The client looks installed on this machine. */
  detected: boolean;
  method: 'cli' | 'file';
  configPath?: string;
  cliPath?: string;
  /** An `astral` entry exists. */
  installed: boolean;
  installedCommand?: string;
  /** Installed and pointing at this Astral's bridge. */
  upToDate: boolean;
  /** `false`: `configPath` is the best-known location, not one the client documents. */
  pathDocumented: boolean;
  /** e.g. the config file is not valid JSON. */
  error?: string;
  /** The Astral skill and subagent for this client; `unsupported` for every client but Claude Code. */
  skills: McpSkillsState;
  /** The `~/.claude` directory the skill and subagent install under; never a conflicting file. */
  skillsPath?: string;
  /** Absolute paths of files that exist without Astral's marker (the user's own). May be empty. */
  skillsConflicts: string[];
}

/** `clients.rs` `ClientChange`. */
export interface McpClientChange {
  target: McpClientId;
  action: 'added' | 'updated' | 'removed' | 'unchanged' | 'absent';
  method: 'cli' | 'file';
  configPath?: string;
  backupPath?: string;
  before?: unknown;
  after?: unknown;
  cliCommand?: string[];
  note?: string;
}

export const devmcpClientTargets = (): Promise<McpClientTarget[]> => invoke<McpClientTarget[]>('devmcp_client_targets');

/** Only ever on a user click. Rejects when the bridge cannot be written into a config. */
export const devmcpClientInstall = (target: McpClientId): Promise<McpClientChange> =>
  invoke<McpClientChange>('devmcp_client_install', { target });

/** Only ever on a user click. Never overwrites a user's own file of the same name. */
export const devmcpClientInstallSkills = (target: McpClientId): Promise<McpClientChange> =>
  invoke<McpClientChange>('devmcp_client_install_skills', { target });

/** `devmcp/agent_files.rs` `Updated`: what a refresh of Astral's agent files changed. */
export interface AgentFilesUpdated {
  version: string;
  /** The Claude Code skill or subagent. */
  skills: boolean;
  /** An AGENTS.md section. */
  instructions: boolean;
  /** Files that could not be written. */
  failed: number;
}

/** `devmcp/agent_files.rs` `Status`. */
export interface AgentFilesStatus {
  autoUpdate: boolean;
  /** Astral-managed files that are not this version's text. */
  outdated: { path: string; kind: 'skills' | 'instructions' }[];
  /** The refresh this start (or this click) did; Rust hands it over once. */
  updated?: AgentFilesUpdated;
}

export const AGENT_FILES_UPDATED_EVENT = 'devmcp://agent-files-updated';

export const devmcpAgentFilesStatus = (): Promise<AgentFilesStatus> => invoke<AgentFilesStatus>('devmcp_agent_files_status');

/** Only ever on a user click (the notice's Update button). */
export const devmcpAgentFilesUpdate = (): Promise<AgentFilesStatus> => invoke<AgentFilesStatus>('devmcp_agent_files_update');

export const devmcpClientUninstall = (target: McpClientId): Promise<McpClientChange> =>
  invoke<McpClientChange>('devmcp_client_uninstall', { target });

/* ── Resources: the task manager (`commands/resources.rs`) ──────────────── */

export const RESOURCES_UPDATE_EVENT = 'resources:update';

export type ProcessKind = 'ui' | 'webcontent' | 'networking' | 'gpu' | 'other';
export type ResourceTabKind = 'main' | 'browser' | 'streaming' | 'app-window' | 'pip' | 'other';

export interface ProcessUsage {
  pid: number;
  kind: ProcessKind;
  name: string;
  footprintBytes: number;
  residentBytes: number;
  /** `null` on the first sample of a process. */
  cpuPercent: number | null;
  /** Labels of the web views using this process. */
  webviews: string[];
}

export interface TabUsage {
  label: string;
  /** The id the `browser_tab_*` commands take; `null` for windows. */
  tabId: string | null;
  kind: ResourceTabKind;
  pid: number | null;
  /** Non-empty: the numbers are the shared process's, not this tab's alone. */
  sharedWith: string[];
  footprintBytes: number | null;
  cpuPercent: number | null;
}

export interface ResourcesSnapshot {
  ts: number;
  /** Computed by Rust over the de-duplicated processes. Never sum tabs instead. */
  totals: { footprintBytes: number; cpuPercent: number | null };
  processes: ProcessUsage[];
  tabs: TabUsage[];
  platformSupported: boolean;
  notes: string[];
}

export const resourcesSnapshot = (): Promise<ResourcesSnapshot> => invoke<ResourcesSnapshot>('resources_snapshot');

/** Emits `resources:update` every `intervalMs` (Rust clamps to 1000‥60000). Replaces any earlier watch. */
export const resourcesWatch = (intervalMs: number): Promise<number> => invoke<number>('resources_watch', { intervalMs });

/** Rust cannot tell when nobody is looking any more: the UI must call this. */
export const resourcesUnwatch = (): Promise<boolean> => invoke<boolean>('resources_unwatch');

/* ── What's new: release notes after an update (`commands/whats_new.rs`) ── */

/** One `### Heading` block of a changelog entry. */
export interface ReleaseSection {
  /** `"Added" | "Changed" | "Fixed"` or anything else the changelog used. */
  title: string;
  /** One bullet each. May contain `inline code` in backticks. */
  items: string[];
}

export interface ReleaseEntry {
  version: string;
  /** `YYYY-MM-DD` as written in the changelog, or null when it had none. */
  date: string | null;
  sections: ReleaseSection[];
}

export interface WhatsNew {
  currentVersion: string;
  /** The version the user ran before this launch; null on a first install. */
  previousVersion: string | null;
  /** Newest first. */
  entries: ReleaseEntry[];
}

/** Non-null only right after an update with notes the user has not seen (≤ 5 versions). */
export const whatsNewPending = (): Promise<WhatsNew | null> => invoke<WhatsNew | null>('whats_new_pending');

/** The latest `limit` released versions, regardless of what was seen. No side effects. */
export const whatsNewList = (limit: number): Promise<WhatsNew> => invoke<WhatsNew>('whats_new_list', { limit });

/** Mark the running version's notes as seen. */
export const whatsNewDismiss = (): Promise<void> => invoke('whats_new_dismiss');

export const whatsNewGetEnabled = (): Promise<boolean> => invoke<boolean>('whats_new_get_enabled');

export const whatsNewSetEnabled = (enabled: boolean): Promise<void> => invoke('whats_new_set_enabled', { enabled });

/* ── Error reports (GitHub #94) ─────────────────────────────────────────────
 *
 * Crashes, abnormal exits and MCP trouble, sent to the gateway only with the
 * user's consent. Everything here is main-window only. Nothing returned is a
 * secret; `errorReportsView` is exactly the (redacted) JSON that would be sent.
 */

/** `ask` (default): a notice offers Send / Always send / Don't send / View. */
export type ErrorReportsConsent = 'ask' | 'auto' | 'never';

export interface PendingErrorReport {
  id: string;
  /** `crash` | `abnormal_exit` | `error` | `mcp` | `manual` */
  kind: string;
  occurredAt: string;
  summary: string;
}

export interface ErrorReportsSendOutcome {
  sent: number;
  failed: number;
  remaining: number;
  error: string | null;
}

export const errorReportsList = (): Promise<PendingErrorReport[]> => invoke<PendingErrorReport[]>('error_reports_list');

/** The exact JSON of one pending report, pretty-printed. */
export const errorReportsView = (id: string): Promise<string> => invoke<string>('error_reports_view', { id });

/**
 * Send exactly these reports (the ones the user was shown); `note` is attached to each.
 * There is no "send everything pending": a report created a moment ago was never shown.
 */
export const errorReportsSend = (ids: string[], note?: string): Promise<ErrorReportsSendOutcome> =>
  invoke<ErrorReportsSendOutcome>('error_reports_send', { ids, note: note ?? null });

/** Delete exactly these reports without sending. Resolves with how many were deleted. */
export const errorReportsDismiss = (ids: string[]): Promise<number> => invoke<number>('error_reports_dismiss', { ids });

export const errorReportsGetConsent = (): Promise<ErrorReportsConsent> => invoke<ErrorReportsConsent>('error_reports_get_consent');

export const errorReportsSetConsent = (consent: ErrorReportsConsent): Promise<void> => invoke('error_reports_set_consent', { consent });

/** Save a redacted zip of the logs where the user picks (or Downloads). Resolves with the path, or null if cancelled. */
export const errorReportsShareLogs = (toDownloads?: boolean): Promise<string | null> =>
  invoke<string | null>('error_reports_share_logs', { toDownloads: toDownloads ?? null });

export interface PreparedErrorReport {
  id: string;
  /** The exact JSON that sending it posts. */
  json: string;
}

/** "Send a report…", step one: store it with the note (required) and return its exact JSON. Nothing is sent yet. */
export const errorReportsPrepareManual = (note: string): Promise<PreparedErrorReport> =>
  invoke<PreparedErrorReport>('error_reports_prepare_manual', { note });

/* ── Error Inbox (GitHub #25) ───────────────────────────────────────────────
 *
 * Rust collects, per browser tab, console errors, uncaught exceptions,
 * unhandled rejections, failed / slow requests, network (CORS, DNS) and
 * resource failures, and groups repeats of the same error. Shapes are
 * camelCase Rust structs. Cookie / Authorization values are redacted in Rust
 * before anything reaches this side; `lib/error-inbox.ts` strips those
 * headers again before anything is copied or sent to a model.
 */

export type ErrorKind = 'console' | 'exception' | 'rejection' | 'http' | 'network' | 'slow' | 'resource';

export interface ErrorResolvedSource {
  file: string;
  line: number;
  col: number;
  /** Lines of source around `line` (source-mapped), when Rust could read them. */
  snippet?: string[];
  /** 1-based line number of `snippet[0]`; present with `snippet` (absent from older backends). */
  snippetStart?: number;
}

export interface ErrorSource {
  url: string;
  line: number;
  col: number;
  resolved?: ErrorResolvedSource;
}

export interface ServerTimingEntry {
  name: string;
  dur?: number;
  desc?: string;
}

export interface ErrorRequest {
  method: string;
  url: string;
  status?: number;
  durationMs?: number;
  requestHeaders: [string, string][];
  responseHeaders: [string, string][];
  responseBodyPreview?: string;
  serverTiming?: ServerTimingEntry[];
}

/** The user action that came right before the error, when there was one. */
export interface ErrorAction {
  kind: 'click' | 'submit' | 'key' | 'navigate';
  label: string;
  role?: string;
  ts: number;
}

/** One error and its repeats. `seq` grows every time the group changes. Times are ms epoch. */
export interface ErrorGroup {
  id: string;
  seq: number;
  kind: ErrorKind;
  message: string;
  count: number;
  firstTs: number;
  lastTs: number;
  pageUrl: string;
  source?: ErrorSource;
  stack?: string;
  request?: ErrorRequest;
  action?: ErrorAction;
}

export interface ErrorList {
  tabId: string;
  groups: ErrorGroup[];
  /** Pass back as `sinceSeq` to get only what changed after this list. */
  nextSeq: number;
}

export interface ErrorTabSummary {
  tabId: string;
  total: number;
  unseen: number;
}

export interface ErrorSummary {
  tabs: ErrorTabSummary[];
}

/** `devtools:errors` — a tab's error groups changed. */
export interface DevtoolsErrorsEvent {
  tabId: string;
  total: number;
  unseen: number;
  latest: ErrorGroup;
}

export const DEVTOOLS_ERRORS_EVENT = 'devtools:errors';

/** A tab's groups; with `sinceSeq`, only the ones that changed after it. */
export const devtoolsErrorsList = (tabId: string, sinceSeq?: number): Promise<ErrorList> =>
  invoke<ErrorList>('devtools_errors_list', sinceSeq == null ? { tabId } : { tabId, sinceSeq });

export const devtoolsErrorsClear = (tabId: string): Promise<void> => invoke('devtools_errors_clear', { tabId });

export const devtoolsErrorsSummary = (): Promise<ErrorSummary> => invoke<ErrorSummary>('devtools_errors_summary');

export const devtoolsErrorsMarkSeen = (tabId: string): Promise<void> => invoke('devtools_errors_mark_seen', { tabId });

/* ── DevTools drawer (GitHub #16) ───────────────────────────────────────────
 *
 * A browser tab's network requests, console entries and navigations, kept by
 * Rust across reloads so the drawer can show history with a separator per
 * navigation (`astral_mcp::feed`, contract in `src-tauri/src/devmcp/mod.rs`).
 * Camel-case Rust structs.
 *
 * `seq` is one counter for every tab (so still monotonic per tab, never
 * reused, not even after a clear) and is the agent's `seq`: a row the agent's
 * log also holds has the same number in `network_requests` /
 * `console_messages`. Lists return `seq > sinceSeq`, oldest first; `lastSeq`
 * is the tab's newest seq of any kind.
 *
 * Works with Developer mode off too: a watched tab then runs a local-only
 * capture no agent can read.
 *
 * Rust redacts cookie / authorization values before anything reaches this
 * side; `lib/devtools.ts` drops those headers again before a prompt is built.
 */

export type NavKind = 'load' | 'reload' | 'spa';

/** One navigation of a tab: a separator in the drawer. `ts` is ms epoch. */
export interface NavMark {
  seq: number;
  navId: number;
  url: string;
  ts: number;
  kind: NavKind;
}

export type NetKind = 'fetch' | 'xhr' | 'document' | 'script' | 'stylesheet' | 'image' | 'font' | 'other';

export interface NetTiming {
  /** Start → request sent, before DNS (stalled / queued). */
  queueMs?: number;
  dnsMs?: number;
  connectMs?: number;
  tlsMs?: number;
  ttfbMs?: number;
  downloadMs?: number;
  /**
   * The phases were withheld: a cross-origin response without
   * `Timing-Allow-Origin`. Only the request's `durationMs` is real.
   */
  restricted?: boolean;
}

/** A header as `[name, value]`: names lower-case, in order, duplicates allowed. */
export type HeaderPair = [string, string];

/**
 * One request. It is sent when it starts (`pending: true`) and again, same
 * `id`, new `seq`, when it ends: keep the newest row per `id`. Resource
 * timing arriving later re-sends the row with the same `seq` (event only).
 */
export interface NetRequest {
  seq: number;
  id: string;
  navId: number;
  method: string;
  url: string;
  status?: number;
  statusText?: string;
  kind: NetKind;
  startTs: number;
  durationMs?: number;
  sizeBytes?: number;
  pending: boolean;
  /**
   * Why the request got no response (CORS, DNS, aborted, or
   * `canceled: the page navigated away`). Absent when it did not fail.
   */
  failed?: string;
  requestHeaders: HeaderPair[];
  responseHeaders: HeaderPair[];
  requestBodyPreview?: string;
  responseBodyPreview?: string;
  serverTiming?: ServerTimingEntry[];
  timing?: NetTiming;
  /** The user action that came right before the request, when there was one. */
  action?: ErrorAction;
  /** fetch/xhr: `url:line:col` of the calling page frame; resources: the `initiatorType`. */
  initiator?: string;
  /** The Error Inbox group this request fed (for `error_detail`), when it fed one. */
  errorGroupId?: string;
}

export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

export interface ConsoleEntry {
  seq: number;
  navId: number;
  level: ConsoleLevel;
  text: string;
  ts: number;
  source?: { url: string; line: number; col: number };
  stack?: string;
  pageUrl: string;
  /** Consecutive identical messages of one drain, folded (keeps the first's seq; never re-sent). */
  count: number;
  /** The Error Inbox group this entry fed, for `error_detail`. */
  errorGroupId?: string;
}

export interface NetworkPage {
  requests: NetRequest[];
  lastSeq: number;
}

export interface ConsolePage {
  entries: ConsoleEntry[];
  lastSeq: number;
}

/** `devtools:activity` — new or updated activity on a watched tab. */
export interface DevtoolsActivityEvent {
  tabId: string;
  requests?: NetRequest[];
  entries?: ConsoleEntry[];
  navigations?: NavMark[];
  /** Performance records changed (#33): keep the newest per `id`. */
  perf?: PerfRecord[];
}

export const DEVTOOLS_ACTIVITY_EVENT = 'devtools:activity';

export type DevtoolsClearWhat = 'network' | 'console' | 'perf' | 'all';

/** Start (`on: true`) or stop streaming `devtools:activity` for a tab. */
export const devtoolsWatch = (tabId: string, on: boolean): Promise<void> => invoke('devtools_watch', { tabId, on });

function pageArgs(tabId: string, sinceSeq?: number, limit?: number): Record<string, unknown> {
  const args: Record<string, unknown> = { tabId };
  if (sinceSeq != null) args.sinceSeq = sinceSeq;
  if (limit != null) args.limit = limit;
  return args;
}

export const devtoolsNetworkList = (tabId: string, sinceSeq?: number, limit?: number): Promise<NetworkPage> =>
  invoke<NetworkPage>('devtools_network_list', pageArgs(tabId, sinceSeq, limit));

export const devtoolsConsoleList = (tabId: string, sinceSeq?: number, limit?: number): Promise<ConsolePage> =>
  invoke<ConsolePage>('devtools_console_list', pageArgs(tabId, sinceSeq, limit));

export const devtoolsNavigationsList = (tabId: string, sinceSeq?: number): Promise<NavMark[]> =>
  invoke<NavMark[]>('devtools_navigations_list', pageArgs(tabId, sinceSeq));

/** `'all'` also drops the navigation marks; `'network'` / `'console'` / `'perf'` keep them. */
export const devtoolsActivityClear = (tabId: string, what: DevtoolsClearWhat): Promise<void> =>
  invoke('devtools_activity_clear', { tabId, what });

/* ── Page performance (#33) ──────────────────────────────────────────────────
 *
 * Mirrors `astral_mcp::perf` (camelCase); the contract is in the module doc of
 * `src-tauri/src/devmcp/mod.rs` ("Page performance"). One record per
 * document, updated in place and re-sent with a new `seq`: key rows by `id`
 * (its `navId` can change once, when the navigation mark arrives late).
 * What the engine cannot measure is `'unsupported'`, what it has not seen yet
 * is `'pending'` — never 0.
 */

export type PerfRating = 'good' | 'needs-improvement' | 'poor';

/** ms; CLS is unitless. */
export interface Vital {
  status: 'measured' | 'pending' | 'unsupported';
  value?: number;
  rating?: PerfRating;
}

export interface Vitals {
  ttfb: Vital;
  fcp: Vital;
  lcp: Vital;
  cls: Vital;
  inp: Vital;
}

export type VitalKey = keyof Vitals;

export interface PerfSupport {
  navigation: boolean;
  paint: boolean;
  lcp: boolean;
  cls: boolean;
  inp: boolean;
  longTasks: boolean;
  memory: boolean;
}

/** ms. `*Ms` phases are durations; the rest are offsets from navigation start (absent until they happened). */
export interface NavTiming {
  navType: 'navigate' | 'reload' | 'back_forward' | 'prerender';
  redirectMs?: number;
  dnsMs?: number;
  /** TLS included. */
  connectMs?: number;
  tlsMs?: number;
  /** Request sent → first byte. */
  waitMs?: number;
  ttfbMs?: number;
  downloadMs?: number;
  domInteractiveMs?: number;
  domContentLoadedMs?: number;
  loadMs?: number;
  transferBytes: number;
  encodedBytes: number;
  decodedBytes: number;
  protocol?: string;
}

export interface ResourceTypeSummary {
  initiatorType: string;
  count: number;
  transferBytes: number;
  decodedBytes: number;
  /** Cross-origin without Timing-Allow-Origin: their sizes are 0. */
  restricted: number;
}

export type PerfPhase = 'loading' | 'loaded' | 'final';

export interface PerfRecord {
  /** The document; stable across updates. */
  id: string;
  seq: number;
  navId: number;
  url: string;
  /** Epoch ms the navigation started (= its NavMark's `ts`). */
  ts: number;
  updatedTs: number;
  /** `final`: the page was hidden or left. */
  phase: PerfPhase;
  support: PerfSupport;
  navigation?: NavTiming;
  /** First paint (WebKit: never). */
  fpMs?: number;
  vitals: Vitals;
  /** `"img https://…/hero.png"`, `"h1"`. */
  lcpElement?: string;
  /** INP's sample size. */
  interactions: number;
  longTasks?: { count: number; totalMs: number; maxMs: number; blockingMs: number };
  /** Sub-resources, not the document. `byType` is heaviest first. */
  resources: { count: number; transferBytes: number; decodedBytes: number; restricted: number; byType: ResourceTypeSummary[] };
  memory?: { usedBytes: number; totalBytes: number; limitBytes: number };
}

/** One load of a page, for comparing loads. */
export interface PerfSample {
  tabId: string;
  navId: number;
  seq: number;
  url: string;
  ts: number;
  phase: PerfPhase;
  navType?: string;
  vitals: Vitals;
  domContentLoadedMs?: number;
  loadMs?: number;
  /** Document + sub-resources. */
  transferBytes: number;
  resourceCount: number;
}

export interface PerfPage {
  records: PerfRecord[];
  lastSeq: number;
}

/** A tab's performance records, oldest first; `seq > sinceSeq` when given. */
export const devtoolsPerfList = (tabId: string, sinceSeq?: number): Promise<PerfPage> =>
  invoke<PerfPage>('devtools_perf_list', pageArgs(tabId, sinceSeq));

/** One stream connection of a page (#161), as `streams_list` shapes it. URLs and close reasons are redacted. */
export interface StreamInfo {
  id: string;
  kind: 'websocket' | 'eventsource' | 'fetch';
  url: string;
  state: 'connecting' | 'open' | 'reconnecting' | 'closed';
  openedAt?: number;
  closedAt?: number;
  lastTs?: number;
  protocol?: string;
  method?: string;
  status?: number;
  contentType?: string;
  closeCode?: number;
  closeReason?: string;
  error?: boolean;
  reconnects?: number;
  messages: number;
  sent: number;
  received: number;
  bytes: number;
  buffered: number;
  dropped: number;
  /** The cursor to pass as `since` for only newer messages. */
  next: number;
  canSend: boolean;
}

/** One message of a stream, as `stream_messages` shapes it (`data` is redacted and capped). */
export interface StreamMessage {
  stream: string;
  /** Per-stream sequence number: the cursor. */
  n: number;
  ts: number;
  dir: 'in' | 'out' | 'meta';
  type: 'text' | 'binary' | 'chunk' | 'event' | 'open' | 'close' | 'error';
  size: number;
  /** Only for `dir: 'out'`: `agent` when an MCP agent sent it with `stream_send`. */
  initiator?: 'page' | 'agent';
  event?: string;
  id?: string;
  code?: number;
  reason?: string;
  reconnecting?: boolean;
  truncated?: boolean;
  data?: string;
  hex?: string;
  note?: string;
}

export interface StreamMessagesPage {
  messages: StreamMessage[];
  nextSince: number;
  more: boolean;
}

/** A tab's stream connections (main window only; the person's view, no agent policy). */
export function devtoolsStreams(tabId: string): Promise<{ streams: StreamInfo[] }>;
/** One stream's messages after `since` (oldest first, at most `limit`, default 100, max 500). */
export function devtoolsStreams(tabId: string, streamId: string, since?: number, limit?: number): Promise<StreamMessagesPage>;
export function devtoolsStreams(tabId: string, streamId?: string, since?: number, limit?: number): Promise<unknown> {
  return invoke('devtools_streams', streamId == null ? { tabId } : { tabId, streamId, since, limit });
}

/** The last loads of the page `url` is on (origin + path, any tab, this session), newest first. `limit` ≤ 20. */
export const devtoolsPerfHistory = (url: string, limit?: number): Promise<PerfSample[]> =>
  invoke<PerfSample[]>('devtools_perf_history', limit == null ? { url } : { url, limit });

/* ── Local app plugins (issue #30) ───────────────────────────────────────────
 *
 * The contract is the module doc of `src-tauri/src/commands/plugins.rs`
 * (`docs/Astral_Plugins.md` §10.5): every command `Result<T, String>`, every
 * struct serde camelCase. Rust owns the plugin's token (keychain,
 * `SecretStore("plugin", id)`); **no command returns it and nothing here could
 * send it** — the frontend names a plugin by id.
 *
 * Every value that came from the plugin process (`name`, `state`, the result of
 * `plugin_action`) is untrusted text: it is drawn as text nodes, never as HTML.
 * Every `thumbnail_url` in a state, queue or action result is already a
 * `data:image/…` URL or `null` (Rust fetched and inlined the covers).
 *
 * `normalizeSummary` (`lib/plugin-types.ts`) reads what arrives into these
 * shapes and fills a field an older build may lack, so the UI never guesses.
 */

/** `plugin.type`. Anything else this build does not know is treated as `generic`. */
export type PluginTypeId = 'music' | 'video' | 'tasks' | 'notes' | 'messaging' | 'generic';

/** `PluginBroker` status (§5.4), lowercase on the wire. */
export type PluginStatus = 'absent' | 'discovered' | 'pairing' | 'connected' | 'unauthorized' | 'unreachable';

export type PluginGapKind =
  | 'missing_required'
  | 'missing_optional'
  | 'missing_required_verb'
  | 'missing_optional_verb'
  | 'action_without_endpoint'
  | 'no_stream'
  | 'missing_state_event'
  | 'unknown_type'
  | 'category_mismatch';

/** A conformance gap: what the plugin lacks against its type's profile. */
export interface PluginGap {
  kind: PluginGapKind | string;
  /** The action, verb or event concerned; absent for whole-plugin gaps (`no_stream`). */
  action?: string | null;
  /** It downgrades the plugin to `generic`. */
  required: boolean;
  /** English, for the developer view. */
  message: string | null;
}

/** One callable action and its route (`PluginSummary.endpoints`). Deprecated endpoints are not listed. */
export interface PluginEndpoint {
  /** What `plugin_action` takes. */
  action: string;
  path: string;
  method: 'GET' | 'POST';
  /** The endpoint's declared scope. */
  scope: string | null;
  /** Every scope Astral requires for it (the profile's + the endpoint's). */
  scopes: string[];
  /** All of `scopes` are held: the control can be pressed. */
  granted: boolean;
  /** A persistent write: the UI confirms before it runs. */
  confirm: boolean;
  description: string | null;
  /** As declared, e.g. `{ format: 'pdf|html', pages: 'number?' }`. */
  bodyParams: Record<string, unknown> | null;
}

/** `plugins_list()` row. */
export interface PluginSummary {
  id: string;
  name: string;
  /** Effective type: declared, or `generic` after a downgrade. Read through `pluginTypeOf`. */
  type: string;
  /** `plugin.type` verbatim. */
  declaredType: string;
  version: string | null;
  status: PluginStatus;
  /** A token is stored (valid or not). */
  paired: boolean;
  /** Held by Astral (granted ∩ approved); empty until paired. */
  scopes: string[];
  /** What the pairing dialog offers… */
  offeredScopes: string[];
  /** …and ticks. */
  defaultScopes: string[];
  /** Callable action names. */
  actions: string[];
  /** The same actions, detailed. */
  endpoints: PluginEndpoint[];
  gaps: PluginGap[];
  /** ms epoch, `null` when never paired. */
  pairedAt: number | null;
  /** A verified executable is known: "Open <app>" can be offered. */
  canLaunch: boolean;
  /** Stored options, e.g. `{ pauseAstralVideo: false }`; the frontend does the pausing. */
  options: Record<string, unknown>;
  /** `ai_hints.rendering.accent`, `#rrggbb`. */
  accent: string | null;
  /** Why it cannot be used now, or "shown as a generic plugin". */
  message: string | null;
}

/** `plugin_pair_begin` answer. */
export interface PluginPairingStarted {
  pairingId: string;
  /** Seconds. */
  expiresIn: number;
}

/** `plugin_audit` line, newest first. Never arguments nor content (§4.2). */
export interface PluginAuditLine {
  /** ms epoch. */
  ts: number;
  /** The plugin id. */
  plugin?: string;
  /** `plugin:<id>:<action>`. */
  tool: string;
  /** `chat` | `mcp:<client>` | `ui`. */
  via: string;
  ok: boolean;
  error?: string | null;
}

/** `plugin:presence`. */
export interface PluginPresenceEvent {
  pluginId: string;
  type: string;
  status: PluginStatus;
}

/** `plugin:state` — the type's canonical state object, or `null` when there is none. */
export interface PluginStateEvent {
  pluginId: string;
  type: string;
  state: unknown | null;
}

/** `plugin:queue` — the plugin's SSE `queue` event (SDK C6). */
export interface PluginQueueEvent {
  pluginId: string;
  type: string;
  queue: { items: unknown[]; cursor: string | null; total?: number };
}

export const PLUGIN_PRESENCE_EVENT = 'plugin:presence';
export const PLUGIN_STATE_EVENT = 'plugin:state';
/** Only used to know the queue changed; the list is re-read with `queue.list`. */
export const PLUGIN_QUEUE_EVENT = 'plugin:queue';

/**
 * Where plugin commands go. Tauri's `invoke` normally; the in-memory fixture
 * backend (`lib/plugin-fixtures.ts`) in a dev build started with
 * `VITE_ASTRAL_PLUGIN_FIXTURES=1`, and in tests.
 */
export interface PluginBackend {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** Fixture backends push `plugin:*` events here instead of through Tauri. */
  listen?(handler: (event: string, payload: unknown) => void): () => void;
}

const tauriPluginBackend: PluginBackend = {
  invoke: <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args),
};

let pluginBackend: PluginBackend = tauriPluginBackend;

/** Swap the plugin backend. `null` restores Tauri. */
export function setPluginBackend(next: PluginBackend | null): void {
  pluginBackend = next ?? tauriPluginBackend;
}

export function currentPluginBackend(): PluginBackend {
  return pluginBackend;
}

export const pluginsList = (): Promise<PluginSummary[]> => pluginBackend.invoke<PluginSummary[]>('plugins_list');

/**
 * Ask the plugin to show a pairing code. `scopes` are the ones the user ticked
 * (Rust defaults to `defaultScopes`); they go on the `POST /pair` this
 * triggers (SDK §5.1), so the plugin's own dialog can name them.
 */
export const pluginPairBegin = (pluginId: string, scopes: string[]): Promise<PluginPairingStarted> =>
  pluginBackend.invoke<PluginPairingStarted>('plugin_pair_begin', { pluginId, scopes });

export const pluginPairComplete = (
  pluginId: string,
  pairingId: string,
  code: string,
  scopes: string[],
): Promise<PluginSummary> =>
  pluginBackend.invoke<PluginSummary>('plugin_pair_complete', { pluginId, pairingId, code, scopes });

/** Forget the token (keychain + best-effort `DELETE /pair`). */
export const pluginRevoke = (pluginId: string): Promise<void> => pluginBackend.invoke('plugin_revoke', { pluginId });

/** The last canonical state received. Never blocks on the plugin. */
export const pluginState = (pluginId: string): Promise<unknown | null> =>
  pluginBackend.invoke<unknown | null>('plugin_state', { pluginId });

/**
 * Run a callable action (`playback.control`, `queue.list`, …), or an endpoint
 * path naming exactly one action. Audited as `via: 'ui'`. Returns a
 * UadpResponse or the action's object.
 */
export const pluginAction = (pluginId: string, action: string, params: Record<string, unknown> = {}): Promise<unknown> =>
  pluginBackend.invoke<unknown>('plugin_action', { pluginId, action, params });

/** Open the plugin's app (only one Astral has paired with). */
export const pluginLaunch = (pluginId: string): Promise<void> => pluginBackend.invoke('plugin_launch', { pluginId });

/** Newest first; `limit` 1..500. */
export const pluginAudit = (pluginId: string, limit = 50): Promise<PluginAuditLine[]> =>
  pluginBackend.invoke<PluginAuditLine[]>('plugin_audit', { pluginId, limit });

/** Per-plugin option, e.g. `pauseAstralVideo`. */
export const pluginSetOption = (pluginId: string, key: string, value: unknown): Promise<void> =>
  pluginBackend.invoke('plugin_set_option', { pluginId, key, value });

// ── Test runs (`devmcp/mod.rs`, issue #31) ──────────────────────────────────

/** `testrun.rs` `Status`. */
export type TestRunStatus = 'running' | 'passed' | 'failed';

/** `testrun.rs` `Summary`. */
export interface TestRunTotals {
  steps: number;
  passed: number;
  failed: number;
  assertions: number;
  assertionsFailed: number;
  screenshots: number;
}

/** `testrun.rs` `RunBrief`: one run under `<data_dir>/astral/test-runs/<id>/`. */
export interface TestRunBrief {
  id: string;
  name: string;
  status: TestRunStatus;
  /** Epoch ms. */
  startedAt: number;
  durationMs: number;
  totals: TestRunTotals;
  /** Markdown, ready to paste into an issue comment. */
  summary: string;
  error?: string;
  dir: string;
  reportHtml: string;
  reportJson: string;
}

/** The recorded test runs, newest first. Main window only. */
export const devtoolsTestRunsList = (limit?: number): Promise<TestRunBrief[]> =>
  invoke<TestRunBrief[]>('devtools_test_runs_list', limit == null ? {} : { limit });

/** Open a run's report.html in the system browser, or (`reveal`) show its folder. */
export const devtoolsTestRunOpen = (id: string, reveal = false): Promise<void> =>
  invoke('devtools_test_run_open', { id, reveal });

// ── Saved tests and project config (issue #32) ──────────────────────────────
//
// Mirrors the contract documented at the top of
// `apps/desktop/src-tauri/src/devmcp/saved_tests.rs`.

/**
 * How much evidence a run keeps. `off` = report only; `steps` = a screenshot
 * per step; `actions` = one per action; `video` = an mp4 of the tab.
 */
export type TestRecordMode = 'off' | 'steps' | 'actions' | 'video';

/** Final state of a saved-test run (`tests:finished`, `SavedTest.lastRun`). */
export type SavedTestRunStatus = 'passed' | 'failed' | 'running' | 'stopped';

export interface SavedTestLastRun {
  /** The run folder id (not a replay id). `tests_open_report` accepts either. */
  runId: string;
  status: SavedTestRunStatus;
  /** Epoch ms (an ISO string is tolerated, see `lib/saved-tests.ts` `toMs`). */
  at: number | string;
  durationMs: number;
}

/** A test under `.astral/tests/<slug>.astral.js` or a temporary one under `<data_dir>`. */
export interface SavedTest {
  id: string;
  /** Same as `id`. */
  slug: string;
  name: string;
  /** `owner/repo#n`, a GitHub issue URL, or `#n`. */
  ticket?: string;
  projectRoot?: string;
  temporary: boolean;
  /** Epoch ms (or ISO) after which a temporary test is deleted. */
  expiresAt?: number | string;
  /** The env this test runs against by default. */
  env?: string;
  /** Default record mode. */
  record: TestRecordMode;
  /** Credential names the script uses (`devlab.demo`). Never values. */
  credentials: string[];
  author: 'agent' | 'human';
  /**
   * May run on a protected env (#36): the test only reads. On a protected env
   * Rust refuses every other test (`tests_run`) and collections skip them.
   */
  readOnly: boolean;
  /** The script's own header claims `readOnly` (a claim, not a permission). */
  readOnlyDeclared: boolean;
  /** The user approved that claim in a native dialog; only then does `readOnly` hold. */
  readOnlyApproved: boolean;
  /** Hash of the script as Rust read it; sent back as `seenHash` when approving. */
  contentHash: string;
  /** Epoch ms (or ISO). */
  createdAt: number | string;
  updatedAt?: number | string;
  /** The script file. */
  path?: string;
  lastRun?: SavedTestLastRun;
}

export interface SavedTestDetail {
  test: SavedTest;
  source: string;
  /** Best-effort step names parsed from the script. */
  steps: string[];
  runs: TestRunBrief[];
}

export interface TestsRunArgs {
  id: string;
  env?: string;
  record?: TestRecordMode;
  /** Rust's default is 600. */
  slowMoMs?: number;
  stepMode?: boolean;
  projectRoot?: string;
  /** Drive this tab instead of opening one at the env's base URL. */
  tabId?: string;
}

export interface TestsRunStarted {
  /** The replay id (events and controls use it). */
  runId: string;
  /** The browser tab (panel id) the run drives. */
  tabId: string;
}

export type TestStepStatus = 'running' | 'passed' | 'failed' | 'paused';

/**
 * `tests:progress`. Also emitted for an agent's `test_run`.
 *
 * `stepIndex` is 1-based (the report's step index); `0` means "before the
 * first step" (the run started, or an action outside any step). A `paused`
 * event carries the step it holds in: from `tests_pause`, the current step
 * (it holds before that step's next action); in step mode, the step about to
 * start (with its name).
 */
export interface TestsProgressEvent {
  runId: string;
  testId: string;
  stepIndex: number;
  stepName: string;
  status: TestStepStatus;
  action?: { kind: string; label: string; ok?: boolean };
  error?: string;
  /** The run folder id, once the report exists. */
  reportId?: string;
  ts?: number;
}

/** `tests:finished`. */
export interface TestsFinishedEvent {
  runId: string;
  testId: string;
  status: Exclude<SavedTestRunStatus, 'running'>;
  /** Path of report.html; `''` when the run never wrote a report. */
  reportHtml: string;
  /** Markdown, ready to paste into an issue comment. */
  summary: string;
  /** The recording (mp4, or an animated PNG) when the run recorded video. */
  video?: string;
  error?: string;
  /** The run folder id. */
  reportId?: string;
  ts?: number;
}

/**
 * `tests:open` (an agent's `test_open_in_astral`): show the test loaded.
 * Without `play` it never runs it. With `play` (the agent's `play: true`,
 * allowed by the Tests group for a test saved in a project) Rust has already
 * started the run exactly as `tests_run` does: follow `runId` like a ▶ run.
 */
export interface TestsOpenEvent {
  testId: string;
  name?: string;
  env?: string;
  projectRoot?: string;
  play?: TestsOpenPlay;
  ts?: number;
}

/** The run an agent started from `test_open_in_astral({play: true})`. */
export interface TestsOpenPlay {
  runId: string;
  tabId: string;
  slowMoMs: number;
  /** The MCP client's name, for "Started by …". */
  startedBy: string;
}

export const TESTS_PROGRESS_EVENT = 'tests:progress';
export const TESTS_FINISHED_EVENT = 'tests:finished';
export const TESTS_OPEN_EVENT = 'tests:open';

export type CredentialSource = 'keychain' | 'env' | 'local';

export interface AstralCredentialField {
  /** `password`, `otpSecret`, or a `fields` key. */
  field: string;
  source: CredentialSource;
  /** The keychain id, `ASTRAL_TEST_*` variable name, or local key. Never a value. */
  reference?: string;
  /** Whether a value is available. The value itself never crosses IPC. */
  set?: boolean;
  /** Keychain secrets that are set: the origins they may be typed on. */
  origins?: string[];
}

export interface AstralCredential {
  name: string;
  username?: string;
  /** Secret fields only. */
  fields: AstralCredentialField[];
  /** Every secret of this credential has a value. */
  ready: boolean;
}

export interface AstralEnv {
  name: string;
  baseUrl: string;
  /** The base URL's origin (where keychain secrets may be typed). */
  origin: string;
  /**
   * Only `readOnly` tests may run here (#36). Rust also treats an env on the
   * same host (any scheme or port) as a protected env as protected: see `isEnvProtected` in
   * `lib/saved-tests.ts`.
   */
  protected: boolean;
}

/** `collections.<id>` of `.astral/config.json`: saved tests run in order (#36). */
export interface AstralCollection {
  id: string;
  name: string;
  /** Saved test ids, in run order. */
  tests: string[];
}

/** One env as `astral_envs_save` takes it. */
export interface AstralEnvEdit {
  name: string;
  baseUrl: string;
  protected?: boolean;
}

export interface SecretsLocalInfo {
  /** `.astral/secrets.local.json` exists. */
  exists: boolean;
  /** Git ignores it (Astral refuses to write it otherwise). */
  ignored: boolean;
}

/** A row of `astral_projects_list`. */
export interface AstralProject {
  root: string;
  /** `project` from the config, else the folder name. */
  name: string;
  /** `user` = added in Astral; `mcp` = an MCP client's root (not removable here). */
  origin: 'user' | 'mcp';
  /** `.astral/config.json` exists. */
  hasConfig: boolean;
  /** The config could not be read. */
  error?: string;
  envs: AstralEnv[];
  defaultEnv?: string;
  credentials: AstralCredential[];
  /** By id. An unknown test id in one is the config's `error`. */
  collections: AstralCollection[];
  secretsLocal: SecretsLocalInfo;
  warnings: string[];
}

/** `astral_config_get`. */
export interface AstralProjectConfig {
  projectRoot: string;
  /** The config's project name (absent without a config). */
  project?: string;
  hasConfig: boolean;
  /** The config could not be read (also the first warning). */
  error?: string;
  envs: AstralEnv[];
  /** `''` when there is none. */
  defaultEnv: string;
  credentials: AstralCredential[];
  /** By id. An unknown test id in one is the config's `error` (and first warning). */
  collections: AstralCollection[];
  secretsLocal: SecretsLocalInfo;
  warnings: string[];
}

/* ── Collections and run history (issue #36) ── */

export type CollectionTestStatus = 'pending' | 'running' | 'passed' | 'failed' | 'stopped' | 'skipped';

/** One test of a collection run. */
export interface CollectionTestResult {
  id: string;
  name: string;
  readOnly: boolean;
  status: CollectionTestStatus;
  /** The run folder id, once its report exists (`tests_open_report` takes it). */
  runId?: string;
  /** The replay id: `tests:progress` / `tests:finished` and `tests_pause`/`step`/`resume`/`stop`. */
  replayId?: string;
  /** The test's report.html. */
  reportPath?: string;
  durationMs: number;
  /** Why it was skipped or failed before running (English, from Rust). */
  reason?: string;
}

/** `skipped` = nothing ran. */
export type CollectionRunStatus = 'running' | 'passed' | 'failed' | 'stopped' | 'skipped';

/**
 * `tests:collection`: the whole state of a collection run on every change.
 * Also emitted for an agent's MCP `collection_run`.
 */
export interface CollectionRun {
  version: 1;
  collectionRunId: string;
  /** The collection report folder id, once written (`tests_open_collection_report`). */
  reportId?: string;
  collectionId: string;
  name: string;
  projectRoot: string;
  env?: string;
  baseUrl?: string;
  protected: boolean;
  status: CollectionRunStatus;
  /** The tab the tests run in, once open. */
  tabId?: string;
  /** 0-based index of the test running now (or the last one). */
  current: number;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  perTest: CollectionTestResult[];
  /** Epoch ms. */
  startedAt: number;
  endedAt?: number;
  durationMs: number;
  /** `Astral` (▶ Play) or the MCP client's name. */
  startedBy?: string;
  /** report.html of the collection run; `''` until it ends. */
  reportHtml: string;
  reportJson: string;
  ts: number;
}

export interface TestsCollectionRunArgs {
  projectRoot: string;
  collectionId: string;
  env?: string;
  record?: TestRecordMode;
  /** Rust's default is 600. */
  slowMoMs?: number;
}

export interface TestsCollectionStarted {
  collectionRunId: string;
}

/** One finished replay in the local run history (`test-history.jsonl`). */
export interface TestHistoryEntry {
  testId: string;
  /** The env name it ran against (`url` for a bare base URL). */
  env?: string;
  projectRoot?: string;
  status: 'passed' | 'failed' | 'stopped';
  /** The replay id. */
  runId: string;
  /** The run folder id, when a report was written. */
  reportId?: string;
  /** When it started, epoch ms. */
  at: number;
  durationMs: number;
  /** The collection run it was part of. */
  collectionRunId?: string;
}

export const TESTS_COLLECTION_EVENT = 'tests:collection';

/**
 * Where saved-test and project commands go: Tauri normally, the in-memory
 * fixtures (`lib/tests-fixtures.ts`) in a dev build started with
 * `VITE_ASTRAL_TESTS_FIXTURES=1`, and in tests. Same shape as `PluginBackend`.
 */
export type TestsBackend = PluginBackend;

const tauriTestsBackend: TestsBackend = {
  invoke: <T,>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args),
};

let testsBackend: TestsBackend = tauriTestsBackend;

/** Swap the tests backend. `null` restores Tauri. */
export function setTestsBackend(next: TestsBackend | null): void {
  testsBackend = next ?? tauriTestsBackend;
}

export function currentTestsBackend(): TestsBackend {
  return testsBackend;
}

/** Drop `undefined` so Rust's `Option`s see a missing key, not `null`. */
function defined(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
}

export const testsList = (filter: { projectRoot?: string; ticket?: string } = {}): Promise<SavedTest[]> =>
  testsBackend.invoke<SavedTest[]>('tests_list', defined(filter));

/** Rust asks the user in a native dialog; cancelling rejects with `cancelled by the user`. */
export const testsApproveReadOnly = (id: string, seenHash: string, projectRoot?: string): Promise<SavedTest> =>
  testsBackend.invoke<SavedTest>('tests_approve_read_only', defined({ id, projectRoot, seenHash }));

export const testsRevokeReadOnly = (id: string, projectRoot?: string): Promise<SavedTest> =>
  testsBackend.invoke<SavedTest>('tests_revoke_read_only', defined({ id, projectRoot }));

/** The rejection `tests_approve_read_only` gives when the file changed after the user opened the row. */
export const isReadOnlyStale = (error: unknown): boolean =>
  (error instanceof Error ? error.message : String(error)).includes('changed since you opened it');

/** The rejection `tests_approve_read_only` gives when the user cancels the dialog. */
export const isReadOnlyCancel = (error: unknown): boolean =>
  (error instanceof Error ? error.message : String(error)).includes('cancelled by the user');

export const testsGet = (id: string, projectRoot?: string): Promise<SavedTestDetail> =>
  testsBackend.invoke<SavedTestDetail>('tests_get', defined({ id, projectRoot }));

export const testsRun = (args: TestsRunArgs): Promise<TestsRunStarted> =>
  testsBackend.invoke<TestsRunStarted>('tests_run', defined({ ...args }));

export const testsPause = (runId: string): Promise<void> => testsBackend.invoke('tests_pause', { runId });
export const testsResume = (runId: string): Promise<void> => testsBackend.invoke('tests_resume', { runId });
export const testsStep = (runId: string): Promise<void> => testsBackend.invoke('tests_step', { runId });
export const testsStop = (runId: string): Promise<void> => testsBackend.invoke('tests_stop', { runId });

/**
 * Open a run's report with the system, show its folder (`folder`), or open
 * its recording (`video`). `runId` is a replay id or a run folder id.
 */
export const testsOpenReport = (runId: string, what: 'report' | 'folder' | 'video' = 'report'): Promise<void> =>
  testsBackend.invoke('tests_open_report', defined({ runId, reveal: what === 'folder' ? true : undefined, video: what === 'video' ? true : undefined }));

export const astralProjectsList = (): Promise<AstralProject[]> => testsBackend.invoke<AstralProject[]>('astral_projects_list');
export const astralProjectsAdd = (root: string): Promise<void> => testsBackend.invoke('astral_projects_add', { root });
/**
 * The OS folder picker (`tauri-plugin-dialog`, `dialog:allow-open` only).
 * Resolves the chosen folder's path, or `null` when the user cancels. The path
 * is not trusted: it goes to `astral_projects_add`, which validates it in Rust
 * exactly like a typed one.
 */
export type FolderPicker = (title: string) => Promise<string | null>;

const dialogFolderPicker: FolderPicker = async (title) => {
  const picked = await openDialog({ directory: true, multiple: false, title });
  return typeof picked === 'string' ? picked : null;
};

let folderPicker: FolderPicker = dialogFolderPicker;

/** Swap the folder picker (tests, fixtures). `null` restores the OS dialog. */
export function setFolderPicker(next: FolderPicker | null): void {
  folderPicker = next ?? dialogFolderPicker;
}

export const pickFolder = (title: string): Promise<string | null> => folderPicker(title);
export const astralProjectsRemove = (root: string): Promise<void> => testsBackend.invoke('astral_projects_remove', { root });
export const astralConfigGet = (projectRoot: string): Promise<AstralProjectConfig> =>
  testsBackend.invoke<AstralProjectConfig>('astral_config_get', { projectRoot });

/**
 * Write-only: store a credential field's value where its SecretRef says — the
 * OS keychain (`{keychain}`) or the gitignored `.astral/secrets.local.json`
 * (`{local}`; refused unless git ignores it). `{env}` refs are refused.
 * Nothing is returned.
 */
export const astralSecretSet = (projectRoot: string, credential: string, field: string, value: string): Promise<void> =>
  testsBackend.invoke('astral_secret_set', { projectRoot, credential, field, value });

export const astralSecretClear = (projectRoot: string, credential: string, field: string): Promise<void> =>
  testsBackend.invoke('astral_secret_clear', { projectRoot, credential, field });

/**
 * Replace the project's envs in `.astral/config.json` (send the full list).
 * Rust validates (names, http(s) base URLs without user/password, no
 * duplicates) and keeps every other key. `defaultEnv`: `undefined` = keep
 * (dropped if its env is gone), `''` = remove, a name = set.
 */
export const astralEnvsSave = (projectRoot: string, envs: AstralEnvEdit[], defaultEnv?: string): Promise<AstralProjectConfig> =>
  testsBackend.invoke<AstralProjectConfig>('astral_envs_save', defined({ projectRoot, envs, defaultEnv }));

/** ▶ a collection: its tests in order in one visible tab. Follow `tests:collection`. */
export const testsCollectionRun = (args: TestsCollectionRunArgs): Promise<TestsCollectionStarted> =>
  testsBackend.invoke<TestsCollectionStarted>('tests_collection_run', defined({ ...args }));

/** Stop a collection run: the running test stops, the rest are skipped. */
export const testsCollectionStop = (collectionRunId: string): Promise<void> => testsBackend.invoke('tests_collection_stop', { collectionRunId });

/** Open a collection run's report.html, or (`folder`) show its folder. */
export const testsOpenCollectionReport = (reportId: string, what: 'report' | 'folder' = 'report'): Promise<void> =>
  testsBackend.invoke('tests_open_collection_report', defined({ reportId, reveal: what === 'folder' ? true : undefined }));

/** A test's run history, newest first (`limit` 20 by default, at most 200). */
export const testsHistory = (args: { id: string; env?: string; projectRoot?: string; limit?: number }): Promise<TestHistoryEntry[]> =>
  testsBackend.invoke<TestHistoryEntry[]>('tests_history', defined({ ...args }));

/** The newest runs of every test by test id, newest first (`perTest` 5 by default, at most 50). */
export const testsHistoryRecent = (args: { env?: string; projectRoot?: string; perTest?: number } = {}): Promise<Record<string, TestHistoryEntry[]>> =>
  testsBackend.invoke<Record<string, TestHistoryEntry[]>>('tests_history_recent', defined({ ...args }));

// ── Chat browser mode (#17, `agent_runtime/browser_agent.rs`) ─────────────────
//
// The chat drives one browser tab with astral-mcp's tools, run on this device
// with the user's own OpenRouter key (read from the keychain inside Rust; it
// never reaches TypeScript). Main window only. Errors are strings
// `"<code>: <message>"` — `BrowserTurnErrorCode` lists the codes.

/** `agent_browser_turn`'s answer. */
export interface BrowserTurnResult {
  /** The model's final answer (markdown), in the user's language. */
  message: string;
  /** Tool calls run this turn. */
  toolCalls: number;
  /** The OpenRouter model id that answered. */
  model: string;
  /** The tab this chat controls (after `open_tab` or the given tabId). */
  tabId?: string;
  /** The sites this chat may use, e.g. `["https://example.com"]`. */
  origins: string[];
}

export interface BrowserTurnArgs {
  /** `[A-Za-z0-9_-]{1,128}`; one turn at a time per chat. */
  chatId: string;
  /**
   * A browser tab the user opened. It becomes the chat's only tab and its site
   * the chat's only site. Without it the model opens one with `open_tab`.
   */
  tabId?: string;
  /** The user's message, 1..=16000 bytes. */
  text: string;
  /** OpenRouter model id; default: the chat's picked model, else Rust's default. */
  model?: string;
}

export type BrowserStepStatus = 'running' | 'ok' | 'error';
export type BrowserStepErrorCode = 'denied' | 'origin_not_allowed' | 'expired' | 'tool_error' | 'not_run';

/** `chat-browser:step`: each tool call sends `running`, then `ok` or `error` with the same `index`. */
export interface BrowserStepEvent {
  chatId: string;
  /** One per `agent_browser_turn` call. */
  turnId: string;
  /** 1-based tool call number within the turn. */
  index: number;
  /** snapshot, click, type, navigate, open_tab, … */
  tool: string;
  /** Short human summary: `url=https://…, ref=e12, text="…"`. */
  args: string;
  status: BrowserStepStatus;
  /** ok/error: one short line (≤ 200 chars). */
  result?: string;
  errorCode?: BrowserStepErrorCode;
  tabId?: string;
  /** Epoch ms. */
  ts: number;
}

export const CHAT_BROWSER_STEP_EVENT = 'chat-browser:step';

/** In-chat confirmation (`agent_runtime/chat_confirm.rs`). */
export const CHAT_CONFIRM_REQUEST_EVENT = 'chat:confirm-request';
export const CHAT_CONFIRM_RESOLVED_EVENT = 'chat:confirm-resolved';

export interface ChatConfirmRequest {
  id: string;
  tool: string;
  /** Contains page-controlled words: render as plain text only. */
  summary: string;
  origin: string | null;
}

export type ChatConfirmOutcome = 'allowed' | 'declined' | 'timeout';

export interface ChatConfirmResolved {
  id: string;
  outcome: ChatConfirmOutcome;
}

export const chatConfirmRespond = (id: string, allow: boolean): Promise<void> =>
  invoke<void>('chat_confirm_respond', { id, allow });

/** One browser turn. Resolves with the model's final answer. */
export const agentBrowserTurn = (args: BrowserTurnArgs): Promise<BrowserTurnResult> =>
  invoke<BrowserTurnResult>('agent_browser_turn', {
    chatId: args.chatId,
    text: args.text,
    ...(args.tabId ? { tabId: args.tabId } : {}),
    ...(args.model ? { model: args.model } : {}),
  });

/** Stop a chat's running browser turn. `true` if one was running. */
export const agentBrowserStop = (chatId: string): Promise<boolean> => invoke<boolean>('agent_browser_stop', { chatId });

/** Forget a chat's browser history, tab and sites. Rejects with `busy` while a turn runs. */
export const agentBrowserReset = (chatId: string): Promise<void> => invoke('agent_browser_reset', { chatId });

// ── Bookmarks (#35, `src-tauri/src/bookmarks/mod.rs`) ─────────────────────────
//
// Local-first: one SQLite file on the device, no network, no account. Main
// window only. Arguments are camelCase, times epoch ms. A rejected invoke
// carries a JSON string `{"error": BookmarkErrorCode, "message": string}` —
// `parseBookmarkError` (lib/bookmarks.ts) turns any rejection into that shape.

export type BookmarkKind = 'bookmark' | 'folder';
export type BookmarkSource = 'chrome' | 'edge' | 'brave' | 'arc' | 'opera' | 'opera_gx' | 'vivaldi' | 'firefox' | 'safari' | 'html' | 'astral';

export interface Bookmark {
  /** UUID, stable forever. */
  id: string;
  /** `null` only for the two roots. */
  parentId: string | null;
  kind: BookmarkKind;
  title: string;
  /** `null` for folders. */
  url: string | null;
  /** Sort key among siblings (fractional): compare, never display. */
  position: number;
  createdAt: number;
  updatedAt: number;
  /** Tombstone; only non-null in `bookmarks_list({ sinceUpdatedAt })`. */
  deletedAt: number | null;
  source: BookmarkSource;
  faviconUrl: string | null;
}

export interface BookmarkNode extends Bookmark {
  children: BookmarkNode[];
}

/** Root "Bookmarks bar". */
export const BOOKMARKS_BAR_ID = '00000000-0000-4000-8000-000000000001';
/** Root "Other bookmarks" (the default parent, and where imports land). */
export const OTHER_BOOKMARKS_ID = '00000000-0000-4000-8000-000000000002';

export interface NewBookmark {
  kind?: BookmarkKind;
  title: string;
  url?: string;
  /** Default: Other bookmarks. */
  parentId?: string;
  /** Default: append. */
  index?: number;
  faviconUrl?: string;
}

/** `faviconUrl: ''` clears it. */
export interface BookmarkPatch {
  title?: string;
  url?: string;
  faviconUrl?: string;
  parentId?: string;
  index?: number;
}

export type ImportUnavailableReason = 'needs_full_disk_access' | 'unreadable' | 'empty';

export interface ImportSource {
  /** Opaque (`chrome:Default`; `edge:*` = a folder the OS refused). Pass back as-is. */
  id: string;
  browser: Exclude<BookmarkSource, 'html' | 'astral'>;
  profile: string | null;
  /** `Brave (Personal)`; never a path. */
  label: string;
  /** Bookmarks (not folders) found; `null` when it could not be read. */
  countEstimate: number | null;
  available: boolean;
  reason?: ImportUnavailableReason;
}

export interface ImportReport {
  added: number;
  skippedDuplicates: number;
  skippedUnsupported: number;
  folders: number;
  /** The new "Imported from …" folder; `null` when nothing was added. */
  folderId: string | null;
}

export type BookmarksChangedReason = 'add' | 'update' | 'move' | 'delete' | 'import';

export interface BookmarksChangedEvent {
  reason: BookmarksChangedReason;
  /** Rows touched (import: the new folder's id). */
  ids: string[];
}

export const BOOKMARKS_CHANGED_EVENT = 'bookmarks:changed';

export type BookmarkErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'invalid_input'
  | 'root_immutable'
  | 'not_a_folder'
  | 'invalid_move'
  | 'unknown_source'
  | 'needs_full_disk_access'
  | 'source_unreadable'
  | 'parse_error'
  | 'io'
  | 'storage';

/** `[live roots]`: Bookmarks bar, then Other bookmarks. */
export const bookmarksTree = (): Promise<BookmarkNode[]> => invoke<BookmarkNode[]>('bookmarks_tree');

/** Flat. With `sinceUpdatedAt` (exclusive): the changed rows, tombstones included. */
export const bookmarksList = (sinceUpdatedAt?: number): Promise<Bookmark[]> =>
  invoke<Bookmark[]>('bookmarks_list', sinceUpdatedAt === undefined ? {} : { sinceUpdatedAt });

/** Title/URL; every word must match, case- and accent-insensitive. Default limit 50. */
export const bookmarksSearch = (query: string, limit?: number): Promise<Bookmark[]> =>
  invoke<Bookmark[]>('bookmarks_search', limit === undefined ? { query } : { query, limit });

/** By normalized URL (Rust normalizes; pass the URL as shown). */
export const bookmarksIsBookmarked = (url: string): Promise<boolean> => invoke<boolean>('bookmarks_is_bookmarked', { url });

/** Every live bookmark with that normalized URL. */
export const bookmarksByUrl = (url: string): Promise<Bookmark[]> => invoke<Bookmark[]>('bookmarks_by_url', { url });

export const bookmarksAdd = (input: NewBookmark): Promise<Bookmark> => invoke<Bookmark>('bookmarks_add', { input });

export const bookmarksUpdate = (id: string, patch: BookmarkPatch): Promise<Bookmark> =>
  invoke<Bookmark>('bookmarks_update', { id, patch });

/** `index` among the new parent's live children; default: append. */
export const bookmarksMove = (id: string, parentId: string, index?: number): Promise<Bookmark> =>
  invoke<Bookmark>('bookmarks_move', index === undefined ? { id, parentId } : { id, parentId, index });

/** Tombstones it (a folder: with everything inside). Returns the ids. */
export const bookmarksDelete = (id: string): Promise<string[]> => invoke<string[]>('bookmarks_delete', { id });

export const bookmarksImportSources = (): Promise<ImportSource[]> => invoke<ImportSource[]>('bookmarks_import_sources');

/** Import a detected browser profile (an `ImportSource.id`). */
export const bookmarksImportSource = (source: string): Promise<ImportReport> =>
  invoke<ImportReport>('bookmarks_import', { source });

/** Import a Netscape HTML file chosen in the open dialog (.html/.htm). */
export const bookmarksImportHtml = (htmlPath: string): Promise<ImportReport> =>
  invoke<ImportReport>('bookmarks_import', { htmlPath });

/** Write every live bookmark as Netscape HTML. Returns how many were written. */
export const bookmarksExportHtml = (path: string): Promise<number> => invoke<number>('bookmarks_export_html', { path });

/**
 * The native file pickers for bookmark import/export (`dialog:allow-open`,
 * `dialog:allow-save`). Resolve the chosen path, or `null` on cancel. Rust
 * re-checks the path (absolute, .html/.htm). Swappable for tests.
 */
export interface BookmarkFilePickers {
  openHtml(title: string): Promise<string | null>;
  saveHtml(title: string, defaultName: string): Promise<string | null>;
}

const HTML_FILTERS = [{ name: 'HTML', extensions: ['html', 'htm'] }];

const dialogBookmarkPickers: BookmarkFilePickers = {
  async openHtml(title) {
    const picked = await openDialog({ multiple: false, directory: false, title, filters: HTML_FILTERS });
    return typeof picked === 'string' ? picked : null;
  },
  async saveHtml(title, defaultName) {
    const picked = await saveDialog({ title, defaultPath: defaultName, filters: HTML_FILTERS });
    return typeof picked === 'string' ? picked : null;
  },
};

let bookmarkPickers: BookmarkFilePickers = dialogBookmarkPickers;

/** Swap the bookmark file pickers (tests). `null` restores the OS dialogs. */
export function setBookmarkFilePickers(next: BookmarkFilePickers | null): void {
  bookmarkPickers = next ?? dialogBookmarkPickers;
}

export const pickBookmarksHtmlToImport = (title: string): Promise<string | null> => bookmarkPickers.openHtml(title);
export const pickBookmarksHtmlToExport = (title: string, defaultName: string): Promise<string | null> =>
  bookmarkPickers.saveHtml(title, defaultName);

/**
 * macOS System Settings → Privacy & Security → Full Disk Access, through the
 * opener plugin (the capability allows exactly the `x-apple.systempreferences:`
 * scheme besides the defaults). Rejects off macOS or when the OS refuses.
 */
export const FULL_DISK_ACCESS_SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles';

export async function openFullDiskAccessSettings(): Promise<void> {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(FULL_DISK_ACCESS_SETTINGS_URL);
}

// Local services (#172). Developer mode only; the main window only.
export interface LocalServiceProcess {
  pid: number;
  name: string;
  cwd: string | null;
  /** Unix ms. */
  startedTs: number | null;
}

export interface LocalServiceContainerPort {
  public: number | null;
  private: number;
  proto: string;
  ip: string;
}

export interface LocalServiceContainer {
  id12: string;
  name: string;
  image: string;
  state: string;
  status: string;
  /** Unix seconds. */
  createdTs: number;
  composeProject: string | null;
  composeService: string | null;
  composeDir: string | null;
  ports: LocalServiceContainerPort[];
}

export interface LocalServiceProbe {
  /** `http`, `https`, or `tcp` for a port that is not probed. */
  scheme: string;
  status: number | null;
  /** Page text: untrusted. */
  title: string | null;
  ms: number;
  redirect: string | null;
  error: string | null;
  /** Omitted by Rust when false. */
  skipped?: boolean;
}

export interface LocalService {
  /** `p:3000` or `c:<12 hex>`. */
  key: string;
  port: number | null;
  addrs: string[];
  url: string | null;
  process: LocalServiceProcess | null;
  container: LocalServiceContainer | null;
  probe: LocalServiceProbe | null;
  agent: string | null;
  /** Looks like a developer's service, not a system or GUI-app listener. */
  relevant: boolean;
  /** The project the process runs in; omitted by Rust when there is none. */
  project?: LocalServiceProject;
}

export interface LocalServiceProject {
  root: string;
  name: string;
  kind: 'git' | 'compose' | 'astral';
}

export interface LocalServiceStopResult {
  key: string;
  pid: number;
  name: string;
  port: number | null;
  /** False when the user declined the native confirmation. */
  confirmed: boolean;
  signal: 'SIGTERM' | 'SIGKILL' | null;
  stillRunning: boolean;
}

export interface LocalServicesDocker {
  state: 'ok' | 'absent' | 'unreachable' | 'unsupported';
  socket: string | null;
  error: string | null;
}

export interface LocalServicesSnapshot {
  ts: number;
  services: LocalService[];
  docker: LocalServicesDocker;
  notes: string[];
  truncated: boolean;
}

export interface LocalServicesScanOptions {
  /** Probe each returned row over loopback. */
  probe?: boolean;
  includeStopped?: boolean;
  /** Also the non-relevant listeners and portless containers. */
  includeAll?: boolean;
}

export const localServicesScan = (options: LocalServicesScanOptions = {}): Promise<LocalServicesSnapshot> =>
  invoke('local_services_scan', { options });

/** `key` must be in the last scan; rejects otherwise, and when Developer mode is off. */
export const localServicesProbe = (key: string): Promise<LocalServiceProbe> =>
  invoke('local_services_probe', { key });

/**
 * Stop the process behind a `p:` row after a native confirmation. Rejects (string) for a refusal: not your process,
 * Astral itself, a container, Windows. `force` sends SIGKILL.
 */
export const localServicesStop = (key: string, force = false): Promise<LocalServiceStopResult> =>
  invoke('local_services_stop', force ? { key, force } : { key });

export interface LocalServiceStopManyEntry {
  key: string;
  pid: number;
  name: string;
  port: number | null;
  signal: 'SIGTERM' | 'SIGKILL' | null;
  stillRunning: boolean;
  error?: string;
}

export interface LocalServicesStopManyResult {
  /** False when the user declined the single native confirmation (nothing was signalled). */
  confirmed: boolean;
  results: LocalServiceStopManyEntry[];
  refused: { key: string; error: string }[];
}

/** Stop several `p:` rows with ONE native confirmation. `force` sends SIGKILL. Rejects (string) when the call itself fails. */
export const localServicesStopMany = (keys: string[], force = false): Promise<LocalServicesStopManyResult> =>
  invoke('local_services_stop_many', force ? { keys, force } : { keys });

// ── Saved API requests (#173) ───────────────────────────────────────────────
// Main window only, and only while Developer mode is on (each rejects otherwise).
// They run the same code as the `request_*` MCP tools. No command returns a secret:
// a variable is listed by name and whether it is set, never by value.

export type RequestTransport = 'auto' | 'direct' | 'tab';

/** `201`, `'2xx'`, or a list of either. */
export type RequestStatusSpec = number | string | Array<number | string>;

export interface RequestJsonPathCheck {
  path: string;
  exists?: boolean;
  equals?: unknown;
  notEquals?: unknown;
}

export interface RequestExpect {
  status?: RequestStatusSpec;
  /** Compared with the median when a run is repeated. */
  maxMs?: number;
  contains?: string;
  jsonPath?: RequestJsonPathCheck[];
  headers?: Record<string, { contains?: string; equals?: string }>;
}

export type RequestBody =
  | { type: 'none' }
  | { type: 'json'; json: unknown }
  | { type: 'text'; text: string; contentType?: string }
  | { type: 'form'; form: Record<string, string> };

/** The saved file, `{{variables}}` unresolved. Unknown keys are refused by Rust. */
export interface SavedRequest {
  version: number;
  name: string;
  ticket?: string;
  /** GET | HEAD | POST | PUT | PATCH | DELETE | OPTIONS */
  method: string;
  url: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: RequestBody;
  transport?: RequestTransport;
  expect?: RequestExpect;
  notes?: string;
  /** Named variants (#212). The request's own fields are the implicit `Default`. */
  scenarios?: RequestScenario[];
}

/**
 * A named variant of a request. A field that is present REPLACES the request's field wholesale (an empty `query` or
 * `headers` object empties it, no merging); an absent one inherits it. The name is 1-80 characters, unique per request
 * ignoring case, never `Default`; at most 50 scenarios.
 */
export interface RequestScenario {
  name: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: RequestBody;
  expect?: RequestExpect;
  notes?: string;
}

/** A variable of the config. Never its value. */
export interface RequestVarInfo {
  name: string;
  source: 'plain' | 'keychain' | 'env' | 'local';
  /** Keychain id, environment variable or local key of a secret. */
  reference?: string;
  /** Secrets only: a value is available right now. */
  set?: boolean;
  /** Keychain secrets that are set: the origins they may be sent to. */
  origins?: string[];
}

export interface RequestEnvInfo {
  name: string;
  baseUrl: string;
  origin: string;
  /** By its own flag, or by sharing the origin of a protected env. */
  protected: boolean;
}

export interface RequestsProject {
  root: string;
  name: string;
  /** The config could not be read. */
  error?: string;
  envs: RequestEnvInfo[];
  defaultEnv?: string;
  vars: RequestVarInfo[];
  /** Variables per env name. */
  envVars: Record<string, RequestVarInfo[]>;
}

export interface RequestBrief {
  /** `name` or `folder/name`. */
  id: string;
  name: string;
  method: string;
  url: string;
  ticket?: string;
  transport: RequestTransport;
  /** `orders/create-order POST {{baseUrl}}/api/orders expect=201,<800ms` */
  summary: string;
  /** Names of the request's scenarios (the request itself is the implicit `Default`). Rust always sends it. */
  scenarios?: string[];
  /** The file is not a valid request: why (the other fields are empty). */
  error?: string;
}

export interface RequestSaved {
  id: string;
  /** Relative to the project: `.astral/requests/orders/create-order.json`. */
  path: string;
  summary: string;
}

export interface RequestNewVariable {
  name: string;
  hint: string;
}

export interface RequestImported {
  request: SavedRequest;
  /** Credentials became these variables: define them before sending. */
  variables: RequestNewVariable[];
  /** What the text did not say (`method`, `url`). */
  missing: string[];
  notes: string[];
}

/** Either `id` (a saved request) or `request` (an unsaved draft), never both. */
export interface RequestRunArgs {
  project: string;
  id?: string;
  /** A scenario of the request by name (absent or `Default`: the request itself). Works for a draft too. */
  scenario?: string;
  request?: Partial<SavedRequest> & Pick<SavedRequest, 'method' | 'url'>;
  env?: string;
  /** This run's variables (highest precedence), plain text. */
  vars?: Record<string, string>;
  /** 1..50 */
  repeat?: number;
  /** Replaces the request's `expect` for this run. */
  expect?: RequestExpect;
  repeatWrites?: boolean;
  /** `tab` is refused here. */
  transport?: 'auto' | 'direct';
  /** Loopback only. */
  insecureTls?: boolean;
}

// The run outcome keeps Rust's snake_case field names.
export interface RequestShownTimings {
  dns_ms: number | null;
  ttfb_ms: number | null;
  download_ms: number | null;
  total_ms: number;
}

export interface RequestShownResponse {
  status: number;
  headers: Array<[string, string]>;
  /** Redacted text, null for a body that is not text. Untrusted: render it as text. */
  body: string | null;
  binary: boolean;
  truncated: boolean;
  size: number;
  redirected: boolean;
  location: string | null;
  remote_ip: string | null;
}

export interface RequestSampleOutcome {
  ms: number;
  status: number | null;
  ok: boolean;
  error: string | null;
  timings: RequestShownTimings;
}

export interface RequestExpectResult {
  check: string;
  pass: boolean;
  detail: string;
}

export interface RequestRunOutcome {
  request: { method: string; url: string; path: string; headers: Array<[string, string]>; body: string | null };
  env: string | null;
  transport: 'direct' | 'tab';
  /** `local`, the env's name, or `tab`. */
  target: string;
  /** Names of the secret variables used, never values. */
  secret_vars: string[];
  samples: RequestSampleOutcome[];
  response: RequestShownResponse | null;
  timings: RequestShownTimings | null;
  stats: { stats: { n: number; min: number; median: number; p95: number; max: number }; failed: number; cold_extra_ms: number | null } | null;
  expects: RequestExpectResult[];
  error: string | null;
  /** A person confirmed a protected write for this run. */
  confirmed: boolean;
  notes: string[];
}

export interface RequestRunResult {
  /** The scenario that was run, as the request names it; absent for the request itself. */
  scenario?: string;
  /** Absent when the run could not be recorded (see `note`). */
  runId?: string;
  headline: string;
  repeatLine?: string;
  /** It answered and every assertion held. */
  passed: boolean;
  outcome: RequestRunOutcome;
  note?: string;
}

export interface RequestHistoryEntry {
  runId: string;
  requestId?: string;
  /** Canonical root of the project the run was made in. */
  project?: string;
  name: string;
  /** The scenario that was run; absent for the request itself. */
  scenario?: string;
  env?: string;
  /** Epoch ms. */
  at: number;
  status?: number;
  /** Median ms. */
  ms?: number;
  passed: boolean;
  repeats: number;
  gitHead?: string;
}

export interface RequestStoredRun {
  version: number;
  runId: string;
  requestId?: string;
  /** Canonical root of the project the run was made in; an export goes only there. */
  project?: string;
  name: string;
  ticket?: string;
  /** The scenario that was run; absent for the request itself. */
  scenario?: string;
  at: number;
  astralVersion: string;
  git?: { head?: string; dirty: boolean; changed?: number };
  passed: boolean;
  headline: string;
  repeatLine?: string;
  /** curl with the `{{variables}}` unresolved, never a secret. */
  curl?: string;
  outcome: RequestRunOutcome;
}

/** The panel's rectangle in the main window, CSS px (`getBoundingClientRect()`). */
export interface RequestPanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RequestEvidenceExport {
  runId: string;
  /** `<project>/.astral/exports/requests/<runId>` */
  dir: string;
  markdownPath: string;
  jsonPath: string;
  panelPath?: string;
  files: string[];
  bytes: number;
  /** For the clipboard (cut at 64 KB). */
  markdown: string;
  summary: string;
}

/** The projects added in Astral: envs (with `protected`) and variable names. */
export const requestsProjects = (): Promise<RequestsProject[]> => invoke('requests_projects');

export const requestsList = (project: string): Promise<RequestBrief[]> => invoke('requests_list', { project });

export const requestsGet = (project: string, id: string): Promise<SavedRequest> => invoke('requests_get', { project, id });

/**
 * Rejects on a literal that looks like a credential (use `{{name}}`), on an existing id without
 * `replace: true`, and past 500 requests. `id` or `folder` picks the file; neither = slug of the name.
 */
export const requestsSave = (
  project: string,
  request: Partial<SavedRequest> & Pick<SavedRequest, 'name' | 'method' | 'url'>,
  opts: { id?: string; folder?: string; replace?: boolean } = {},
): Promise<RequestSaved> => invoke('requests_save', { project, request, id: opts.id, folder: opts.folder, replace: opts.replace });

/** Ask the user first: Rust does not. */
export const requestsDelete = (project: string, id: string): Promise<void> => invoke('requests_delete', { project, id });

/** curl, HAR entry, `{method,url,headers,body}` or bare JSON. Nothing is saved or sent. */
export const requestsImport = (text: string, baseUrl?: string): Promise<RequestImported> => invoke('requests_import', { text, baseUrl });

/**
 * A write on a protected env, or a first request to an undeclared loopback port, opens a native
 * confirmation drawn by Rust; declined or timed out rejects.
 */
export const requestsRun = (args: RequestRunArgs): Promise<RequestRunResult> => invoke('requests_run', { args });

/** Newest first; only runs made in the projects you added. */
export const requestsHistory = (id?: string, limit?: number): Promise<RequestHistoryEntry[]> => invoke('requests_history', { id, limit });

export const requestsRunGet = (runId: string): Promise<RequestStoredRun> => invoke('requests_run_get', { runId });

/** Only into the project the run was made in (rejects otherwise). With `includeScreenshot` Rust photographs `panelRect` of the window itself (native capture); rejects when it cannot. */
export const requestsExportEvidence = (
  runId: string,
  project: string,
  opts: { includeScreenshot?: boolean; panelRect?: RequestPanelRect } = {},
): Promise<RequestEvidenceExport> =>
  invoke('requests_export_evidence', { runId, project, includeScreenshot: opts.includeScreenshot ?? false, panelRect: opts.panelRect });

/**
 * Stores a secret variable in the OS keychain, bound to the env's origin (every env's when `env`
 * is omitted), and writes only a reference into `.astral/config.json`. Write-only: the value is
 * sent once and never read back; list with `requestsProjects` (`set`).
 */
export const requestsVarSetSecret = (project: string, name: string, value: string, env?: string): Promise<void> =>
  invoke('requests_var_set_secret', { project, env, name, value });

/** A request as the Network feed holds it, for "Save as request" (already redacted). */
export interface RequestFromNetArgs {
  method: string;
  url: string;
  requestHeaders: Array<[string, string]>;
  requestBodyPreview?: string;
}

/** The draft, plus the project and env whose origin the URL matched (the URL is then `{{baseUrl}}/…`). */
export interface RequestNetImported extends RequestImported {
  project?: string;
  env?: string;
}

/**
 * DevTools → Network → "Save as request" (#173): a captured request as a draft. Credential headers
 * become `{{variables}}` (`authorization` becomes `Bearer {{authToken}}`). Nothing is saved or sent.
 */
export const requestsFromNet = (args: RequestFromNetArgs): Promise<RequestNetImported> => invoke('requests_from_net', { args });

/** One call the page made that Astral remembered: the last 5 per `METHOD /path/{id}`. */
export interface RequestRecent {
  origin: string;
  /** `POST /api/orders/{id}` */
  key: string;
  /** How many calls of this endpoint are kept. */
  seen: number;
  /** The call as a request: absolute URL, credentials as `{{variables}}`. */
  request: SavedRequest;
  /** Variables the request needs for its credentials. */
  variables: string[];
  status?: number;
  ms?: number;
  /** Epoch ms. */
  ts: number;
}

/** Recent calls of loopback and your projects' env origins, newest first; `origin` narrows it. */
export const requestsRecents = (origin?: string): Promise<RequestRecent[]> => invoke('requests_recents', { origin });

/** Where `{{baseUrl}}` of an imported OpenAPI document comes from (`astral_mcp::requests::openapi::BaseUrl`). */
export interface OpenApiBaseUrl {
  /** Empty when `source` is `none`. */
  value: string;
  source: 'servers' | 'host' | 'fallback' | 'none';
}

export interface OpenApiOperation {
  /** The id it will be saved under: `folder/name`. */
  id: string;
  /** Upper case. */
  method: string;
  /** The path template, `/products/{id}`. */
  path: string;
  operationId?: string;
  summary: string;
  tag?: string;
  folder?: string;
  deprecated: boolean;
  request: SavedRequest;
}

/** `requests_openapi_preview`: what a document would become. Nothing is saved. */
export interface OpenApiPreview {
  title: string;
  version: string;
  /** `openapi 3.1.0` or `swagger 2.0`. */
  spec: string;
  baseUrl: OpenApiBaseUrl;
  operations: OpenApiOperation[];
  /** Operations the document has, before the cap and drops. */
  totalOperations: number;
  truncated: boolean;
  variables: RequestNewVariable[];
  notes?: string[];
  /** Ids that already exist in the given `project` (importing replaces them). */
  existing: string[];
  /** SHA-256 of the document the preview read; `requests_openapi_import` must send it back. */
  specSha256: string;
}

/** `requests_openapi_import`. One operation failing is in `failed`, not an error. */
export interface OpenApiImported {
  created: string[];
  updated: string[];
  failed: Array<{ id: string; error: string }>;
  baseUrl: OpenApiBaseUrl;
  variables: RequestNewVariable[];
  notes?: string[];
}

/** A spec given as pasted `text`, or fetched by Astral from `url` (exactly one). */
export interface OpenApiSource {
  text?: string;
  url?: string;
  /** The URL's own origin (or the page's): fills a relative `servers`. Rust trusts only a public one; a loopback origin goes through the native confirmation. */
  fallbackOrigin?: string;
}

/** Developer mode, main window. JSON only; a URL fetch is capped at 1 MB. */
export const requestsOpenApiPreview = (source: OpenApiSource, project?: string): Promise<OpenApiPreview> =>
  invoke('requests_openapi_preview', { ...source, project });

/** Re-reads the document: send the same source as the preview. `operations` omitted = all. */
export const requestsOpenApiImport = (
  project: string,
  source: OpenApiSource,
  specSha256: string,
  operations?: string[],
): Promise<OpenApiImported> => invoke('requests_openapi_import', { project, ...source, specSha256, operations });

// ── Request folders, order and collections (#212) ───────────────────────────

/** Create an empty folder at a path of up to 3 levels (`orders`, `orders/admin`; each name `a-z 0-9 -`, 1-64); missing parents are created. */
export const requestsFolderCreate = (project: string, folder: string): Promise<void> =>
  invoke('requests_folder_create', { project, folder });

/**
 * Rename a folder, or move it with its subfolders under another parent (`from` and `to` are paths). Every request in the
 * subtree gets a new id (`from/x` to `to/x`); the order and collection items follow. Refused if `to` exists, is inside
 * `from`, or would put a subfolder deeper than 3 levels.
 */
export const requestsFolderRename = (project: string, from: string, to: string): Promise<void> =>
  invoke('requests_folder_rename', { project, from, to });

/** Delete a folder and its subfolders; refused when the tree holds requests unless `deleteRequests`. Resolves to how many requests were deleted. */
export const requestsFolderDelete = (project: string, folder: string, deleteRequests = false): Promise<number> =>
  invoke('requests_folder_delete', { project, folder, deleteRequests });

/** Move a request into `folder` (a path; `null`: the top level). Resolves to the NEW id. Refused on a name collision. */
export const requestsMove = (project: string, id: string, folder: string | null): Promise<string> =>
  invoke('requests_move', { project, id, folder });

/**
 * The saved order. `folders` lists every folder path (`a`, `a/b`; also empty ones); `items` is keyed by folder path
 * (`""` is the top level) with full request ids. Always consistent with the files: unknown ids are dropped, new ones appended.
 */
export interface RequestsOrder {
  version: 1;
  folders: string[];
  items: Record<string, string[]>;
}

export const requestsOrderGet = (project: string): Promise<RequestsOrder> => invoke('requests_order_get', { project });

/** Save the arranged order; resolves to what was stored (reconciled with the files). */
export const requestsOrderSet = (project: string, order: RequestsOrder): Promise<RequestsOrder> =>
  invoke('requests_order_set', { project, order });

export interface RequestCollectionItem {
  /** A saved request id. */
  id: string;
  /** A scenario of that request; absent is the request itself. */
  scenario?: string;
}

/** `.astral/requests/_collections/<id>.json`: name 1-80, at most 200 items. */
export interface RequestCollection {
  version: number;
  name: string;
  items: RequestCollectionItem[];
  /** After a failed item, skip the rest. */
  stopOnFailure: boolean;
  notes?: string;
}

export interface RequestCollectionBrief {
  id: string;
  name: string;
  itemCount: number;
  stopOnFailure: boolean;
  /** The file is not a valid collection: why. */
  error?: string;
}

export const requestsCollectionsList = (project: string): Promise<RequestCollectionBrief[]> =>
  invoke('requests_collections_list', { project });

export const requestsCollectionGet = (project: string, id: string): Promise<RequestCollection> =>
  invoke('requests_collection_get', { project, id });

/** Save a collection. Without `id` it is the slug of the name; an existing id needs `replace`. */
export const requestsCollectionSave = (
  project: string,
  collection: Pick<RequestCollection, 'name'> & Partial<Omit<RequestCollection, 'name'>>,
  opts: { id?: string; replace?: boolean } = {},
): Promise<RequestSaved> => invoke('requests_collection_save', { project, collection, id: opts.id, replace: opts.replace });

export const requestsCollectionDelete = (project: string, id: string): Promise<void> =>
  invoke('requests_collection_delete', { project, id });

/** One item of a collection run. `skipped` is absent unless true (an earlier failure with `stopOnFailure`, or a cancel). */
export interface RequestCollectionItemResult {
  id: string;
  /** The request's name; the id when the request could not be read. */
  name: string;
  scenario?: string;
  runId?: string;
  status?: number;
  passed: boolean;
  skipped?: boolean;
  /** Median ms. */
  ms?: number;
  error?: string;
}

export interface RequestCollectionRun {
  /** The collection's id. */
  collection: string;
  name: string;
  env?: string | null;
  /** Epoch ms. */
  startedAt: number;
  totalMs: number;
  passed: number;
  failed: number;
  skipped: number;
  /** Present (true) when the run was cancelled. */
  cancelled?: boolean;
  items: RequestCollectionItemResult[];
}

/** Payload of the `requests:collection-progress` event, emitted to the main window after each item (skipped ones too). */
export interface RequestCollectionProgress {
  /** The project, as `requestsCollectionRun` was called with it. */
  project: string;
  /** The collection's id. */
  collection: string;
  /** 0-based index of the item that just finished. */
  index: number;
  total: number;
  item: RequestCollectionItemResult;
}

export const REQUESTS_COLLECTION_PROGRESS_EVENT = 'requests:collection-progress';

/**
 * Run a collection in order through the same path as `requestsRun` (a protected write or a new loopback port asks
 * the user per item). Resolves when it is over; failed items are in the result, not a rejection. Listen to
 * `REQUESTS_COLLECTION_PROGRESS_EVENT` for live progress.
 */
export const requestsCollectionRun = (project: string, id: string, env?: string): Promise<RequestCollectionRun> =>
  invoke('requests_collection_run', { project, id, env });

/** Stop a running collection after the item in flight. Resolves to whether it was running. */
export const requestsCollectionCancel = (project: string, id: string): Promise<boolean> =>
  invoke('requests_collection_cancel', { project, id });
