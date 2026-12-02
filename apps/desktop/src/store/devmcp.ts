/**
 * Developer mode / MCP — the main window's half.
 *
 * Rust owns everything that matters (`src-tauri/src/devmcp/mod.rs`, and the
 * permission matrix in `crates/astral-mcp/src/policy.rs`): the settings, the
 * socket, which tabs are shared, and the check every tool call goes through.
 * This module only mirrors it so the UI can show it:
 *
 *  • **Status.** `devmcp:status` carries the whole picture after any change,
 *    and `devmcp_status` is asked once at boot because an HMR reload misses
 *    every event sent before it listened. Listeners go first; the boot answer
 *    is dropped if a status event arrived while it was in flight — the event is
 *    the newer fact (same rule as `store/streaming-media.ts`).
 *  • **Shared tabs.** `devmcp:tab-shared` (the user's toggle, or an agent's
 *    `open_tab`) on top of `status.sharedTabs`.
 *  • **Clients.** `devmcp:client`, then a `devmcp_status` to reconcile: the
 *    status Rust emits right after a client event reads a cache refreshed with
 *    `try_lock`, which can be one change behind.
 *  • **Activity.** `devmcp:activity` on a tab lights that panel's banner for
 *    `BANNER_IDLE_MS`, then it fades to the panel's dot.
 *  • **Uploads** (#151). `devmcp:upload` shows a notice on that tab's panel for
 *    `UPLOAD_NOTICE_MS`, whatever the in-page cue setting says.
 *  • **Activate and close** (#162). `devmcp:activate-tab` brings a panel to the
 *    front of the canvas (restoring it) without touching the OS window focus;
 *    `devmcp:close-tab` closes it like the user's own close. Rust has already
 *    decided the agent may.
 *  • **Agent tabs.** `devmcp:open-tab-request` creates a browser panel whose
 *    id is exactly the requested tab id, through the same `spawnBrowserPanel`
 *    every other browser panel uses.
 *  • **Astral's chat** (#17). A chat's browser turn shows up as a client
 *    ("Astral chat", `sessionId >= 2^40`) with activity on its tab — with
 *    Developer mode on or off, so its banner and Stop never depend on it. A
 *    tab the chat opens (`owner.kind === 'chat'`) is NOT shared with MCP
 *    agents: it opens as a normal panel, bound to that chat.
 *
 * Plain signals replaced whole, like `streaming-media.ts`, to keep clear of
 * the Solid store trap where deleting a key inside a setter deletes nothing.
 */

import { createSignal } from 'solid-js';

import { formatBytes } from '../lib/devtools-format';

import {
  DEVMCP_ACTIVATE_TAB_EVENT,
  DEVMCP_ACTIVITY_EVENT,
  DEVMCP_CLOSE_TAB_EVENT,
  DEVMCP_CLIENT_EVENT,
  DEVMCP_OPEN_TAB_REQUEST_EVENT,
  DEVMCP_STATUS_EVENT,
  DEVMCP_TAB_SHARED_EVENT,
  DEVMCP_STREAM_SEND_EVENT,
  DEVMCP_UPLOAD_EVENT,
  devmcpDisconnect,
  devmcpSetSettings,
  devmcpSetTabShared,
  devmcpStatus,
  type DevMcpActivityEvent,
  type DevMcpClient,
  type DevMcpClientEvent,
  type DevMcpOpenTabRequest,
  type DevMcpSettings,
  type DevMcpStatus,
  type DevMcpTabEvent,
  type DevMcpTabSharedEvent,
  type DevMcpStreamSendEvent,
  type DevMcpUploadDetail,
  type DevMcpUploadEvent,
} from '../lib/commands';
import type { TabProfile } from '../lib/commands';
import { isChatSession } from '../lib/browser-agent';
import { isTauri } from '../lib/platform';
import { t } from '../i18n';
import { browserStore } from './browser';
import { noteChatTabOpened } from './browser-agent';
import { dataStore } from './data';

/** How long a panel's "being controlled" banner stays after the agent's last call there. */
export const BANNER_IDLE_MS = 5_000;

/**
 * How long an agent-opened panel gets to create its own webview before it is
 * created off-screen instead. Well inside Rust's 15 s `open_tab` timeout.
 */
export const OPEN_TAB_FALLBACK_MS = 1_500;

/**
 * How long an upload notice stays on its panel (#151). Longer than the banner:
 * it is a security notice and has to be readable, and each new upload on the
 * tab restarts nothing for the others, they expire on their own.
 */
export const UPLOAD_NOTICE_MS = 8_000;

/** Rust's prefixes for streaming surfaces (`commands/streaming_app.rs`). */
const STREAMING_MOUNT_PREFIX = 'streaming-app-';
const STREAMING_WINDOW_PREFIX = 'astral-app-';

/** A tab id Rust could have produced: a panel id, `panel-mcp-…`, `streaming-app-…`. */
const TAB_ID = /^[A-Za-z0-9_-]{1,128}$/;

/* ── State ────────────────────────────────────────────────────────────────── */

export interface TabActivity {
  sessionId: number;
  tool: string;
  ok: boolean;
  ts: number;
  detail?: DevMcpUploadDetail;
}

/** An upload going into a tab's page, as the panel's notice shows it. */
export interface UploadNotice {
  id: number;
  /** The client's display name, or `null` when it gave none. */
  client: string | null;
  origin: string;
  files: Array<{ name: string; size: number }>;
  bytes: number;
  ts: number;
}

const [status, setStatus] = createSignal<DevMcpStatus | null>(null);
const [shared, setShared] = createSignal<ReadonlySet<string>>(new Set());
const [clients, setClients] = createSignal<readonly DevMcpClient[]>([]);
const [activity, setActivity] = createSignal<ReadonlyMap<string, TabActivity>>(new Map());

/** A message an agent sent on a page's WebSocket (#161), as the panel's notice shows it. */
export interface StreamSendNotice {
  id: number;
  client: string | null;
  host: string;
  size: string;
  ts: number;
}
const [streamSends, setStreamSends] = createSignal<ReadonlyMap<string, readonly StreamSendNotice[]>>(new Map());
let streamSendSeq = 0;
const streamSendTimers = new Map<number, ReturnType<typeof setTimeout>>();

const [uploads, setUploads] = createSignal<ReadonlyMap<string, readonly UploadNotice[]>>(new Map());
let uploadSeq = 0;
const uploadTimers = new Map<number, ReturnType<typeof setTimeout>>();

const bannerTimers = new Map<string, ReturnType<typeof setTimeout>>();

/** The last `devmcp_status` / `devmcp:status`, or `null` before the first one. */
export { status as devmcpStatusSignal };

/** The settings Rust has, or `null` before the first status. */
export const devmcpSettings = (): DevMcpSettings | null => status()?.settings ?? null;

/** Developer mode is on (as far as Rust last said). */
export const devmcpEnabled = (): boolean => !!status()?.settings.enabled;

/** Connected MCP clients. */
export const devmcpClients = (): readonly DevMcpClient[] => clients();

/** At least one MCP client is connected. */
export const devmcpClientConnected = (): boolean => clients().length > 0;

/** Ids of the tabs shared with AI. Reactive. */
export const devmcpSharedTabs = (): ReadonlySet<string> => shared();

export function isTabShared(tabId: string): boolean {
  return shared().has(tabId);
}

/** `policy.rs` `TabKind`, read off the id the way `devmcp::tab_of_label` does. */
export function tabKindOf(tabId: string): 'browser' | 'streaming' {
  return tabId.startsWith(STREAMING_MOUNT_PREFIX) || tabId.startsWith(STREAMING_WINDOW_PREFIX) ? 'streaming' : 'browser';
}

/**
 * `policy.rs` `tab_reachable`, mirrored to decide what to *show*. Rust
 * re-checks it on every call; a drift here could only mislabel a panel.
 */
export function isTabReachable(tabId: string): boolean {
  const s = status()?.settings;
  if (!s?.enabled) return false;
  const kind = tabKindOf(tabId);
  switch (s.scope) {
    case 'browser_and_streaming':
      return true;
    case 'browser':
      return kind === 'browser';
    case 'shared':
      return kind === 'browser' && isTabShared(tabId);
  }
}

const KNOWN_CLIENTS: Record<string, string> = {
  'claude-code': 'Claude Code',
  'claude-ai': 'Claude',
  cursor: 'Cursor',
  'cursor-vscode': 'Cursor',
  'visual-studio-code': 'VS Code',
  windsurf: 'Windsurf',
  codex: 'Codex',
  'codex-mcp-client': 'Codex',
  zed: 'Zed',
};

/**
 * A client's display name, or `null` when it gave none. Client-supplied text:
 * only ever rendered as text, and capped so a long one cannot push the
 * banner's Stop button out of the header.
 */
export function clientDisplayName(name: string | undefined | null): string | null {
  const raw = (name ?? '').trim();
  if (!raw) return null;
  const known = KNOWN_CLIENTS[raw.toLowerCase()];
  if (known) return known;
  return raw.length > 40 ? `${raw.slice(0, 39)}…` : raw;
}

export interface PanelBanner {
  /** The client's display name, or `null` when it gave none. */
  client: string | null;
  /** Astral's own chat is the one acting (its Stop stops the chat's turn). */
  chat: boolean;
  tool: string;
  ok: boolean;
  /** What an upload puts into the page; only when `tool` is `upload_files`. */
  detail?: DevMcpUploadDetail;
}

/** A tool's name as the banner shows it; unknown tools show as they are. */
export function toolLabel(tool: string): string {
  if (tool === 'upload_files') return t('devmcp.tool.upload_files');
  if (tool === 'stream_send_message') return t('devmcp.tool.stream_send_message');
  return tool;
}

/** `notes.txt (11 B)`, up to three of them and `+N more`. Names only, never a path. */
export function uploadFilesText(files: ReadonlyArray<{ name: string; size: number }>): string {
  const shown = files.slice(0, 3).map((f) => t('devmcp.upload.file', { name: f.name, size: formatBytes(f.size) }));
  if (files.length > 3) shown.push(t('devmcp.upload.more', { n: String(files.length - 3) }));
  return shown.join(', ');
}

/** Stream-send notices on this tab, oldest first. Reactive. */
export const streamSendNoticesFor = (tabId: string): readonly StreamSendNotice[] => streamSends().get(tabId) ?? [];

/** The notices on this tab, oldest first. Reactive. */
export const uploadNoticesFor = (tabId: string): readonly UploadNotice[] => uploads().get(tabId) ?? [];

/**
 * What the banner on this tab's panel says, or `null` when there is none: no
 * call there in the last `BANNER_IDLE_MS`, or the client that made it is gone.
 */
export function bannerFor(tabId: string): PanelBanner | null {
  const a = activity().get(tabId);
  if (!a) return null;
  const client = clients().find((c) => c.sessionId === a.sessionId);
  if (!client) return null;
  const chat = isChatSession(client.sessionId);
  return { client: chat ? t('browse.client_name') : clientDisplayName(client.name), chat, tool: a.tool, ok: a.ok, ...(a.detail ? { detail: a.detail } : {}) };
}

/**
 * Whether the panel's persistent dot shows: a client is connected and could
 * reach this tab right now.
 */
export function showsAgentDot(tabId: string): boolean {
  return devmcpClientConnected() && isTabReachable(tabId);
}

/* ── Applying what Rust says ──────────────────────────────────────────────── */

function dropActivity(keep: (a: TabActivity, tabId: string) => boolean): void {
  const prev = activity();
  let changed = false;
  const next = new Map<string, TabActivity>();
  for (const [tabId, a] of prev) {
    if (keep(a, tabId)) next.set(tabId, a);
    else {
      changed = true;
      const timer = bannerTimers.get(tabId);
      if (timer) clearTimeout(timer);
      bannerTimers.delete(tabId);
    }
  }
  if (changed) setActivity(next);
}

/** `devmcp:status`, and every command that answers with a status. */
export function applyDevMcpStatus(next: DevMcpStatus | null | undefined): void {
  if (!next || typeof next !== 'object' || !next.settings) return;
  setStatus(next);
  setShared(new Set(next.sharedTabs ?? []));
  setClients([...(next.clients ?? [])]);
  const live = new Set((next.clients ?? []).map((c) => c.sessionId));
  // Developer mode off ends every MCP agent's activity, but not the chat's:
  // the chat drives tabs without Developer mode, and its banner + Stop must show.
  dropActivity((a) => live.has(a.sessionId) && (next.settings.enabled || isChatSession(a.sessionId)));
}

/** `devmcp:tab-shared`. */
export function applyTabShared(e: DevMcpTabSharedEvent): void {
  if (!e || typeof e.tabId !== 'string') return;
  const prev = shared();
  if (prev.has(e.tabId) === !!e.shared) return;
  const next = new Set(prev);
  if (e.shared) next.add(e.tabId);
  else next.delete(e.tabId);
  setShared(next);
}

/** `devmcp:client`. */
export function applyClientEvent(e: DevMcpClientEvent): void {
  if (!e || typeof e.sessionId !== 'number') return;
  if (e.state === 'connected') {
    const rest = clients().filter((c) => c.sessionId !== e.sessionId);
    setClients([...rest, { sessionId: e.sessionId, name: e.clientName, version: e.clientVersion, connectedAt: e.ts }]);
  } else {
    if (clients().some((c) => c.sessionId === e.sessionId)) {
      setClients(clients().filter((c) => c.sessionId !== e.sessionId));
    }
    dropActivity((a) => a.sessionId !== e.sessionId);
  }
}

/** `devmcp:activity`. Only calls that name a tab light a banner. */
export function applyActivity(e: DevMcpActivityEvent): void {
  if (!e || typeof e.tabId !== 'string' || !e.tabId) return;
  const tabId = e.tabId;
  const next = new Map(activity());
  const detail = e.tool === 'upload_files' ? cleanUpload(e.detail) : null;
  next.set(tabId, { sessionId: e.sessionId, tool: String(e.tool ?? ''), ok: !!e.ok, ts: e.ts, ...(detail ? { detail } : {}) });
  setActivity(next);
  const old = bannerTimers.get(tabId);
  if (old) clearTimeout(old);
  bannerTimers.set(
    tabId,
    setTimeout(() => {
      bannerTimers.delete(tabId);
      dropActivity((_, id) => id !== tabId);
    }, BANNER_IDLE_MS),
  );
}

/** Keep only what the UI may show: names, sizes, origin. Anything else (a path) is dropped. */
function cleanUpload(raw: unknown): DevMcpUploadDetail | null {
  const d = raw as Partial<DevMcpUploadDetail> | null | undefined;
  if (!d || typeof d.origin !== 'string' || !Array.isArray(d.files)) return null;
  const files = d.files
    .filter((f) => f && typeof f.name === 'string' && typeof f.size === 'number')
    .map((f) => ({ name: f.name.length > 80 ? `${f.name.slice(0, 79)}…` : f.name, size: f.size }));
  const bytes = typeof d.bytes === 'number' ? d.bytes : files.reduce((n, f) => n + f.size, 0);
  return { origin: d.origin, files, bytes };
}

/**
 * `devmcp:upload`: files are about to go into this tab's page. Always shown on
 * the panel, whatever the in-page cue setting is, for `UPLOAD_NOTICE_MS`.
 */
export function applyUpload(e: DevMcpUploadEvent): void {
  if (!e || typeof e.tabId !== 'string' || !e.tabId) return;
  const d = cleanUpload(e);
  if (!d) return;
  const id = ++uploadSeq;
  const chat = typeof e.sessionId === 'number' && isChatSession(e.sessionId);
  const notice: UploadNotice = {
    id,
    client: chat ? t('browse.client_name') : clientDisplayName(e.client),
    ...d,
    ts: e.ts,
  };
  const tabId = e.tabId;
  const next = new Map(uploads());
  next.set(tabId, [...(next.get(tabId) ?? []), notice]);
  setUploads(next);
  uploadTimers.set(
    id,
    setTimeout(() => {
      uploadTimers.delete(id);
      const left = new Map(uploads());
      const rest = (left.get(tabId) ?? []).filter((n) => n.id !== id);
      if (rest.length) left.set(tabId, rest);
      else left.delete(tabId);
      setUploads(left);
    }, UPLOAD_NOTICE_MS),
  );
}

/** `devmcp:stream-send`: shown on the tab's panel for `UPLOAD_NOTICE_MS`. A tab with no panel never renders it. */
export function applyStreamSend(e: DevMcpStreamSendEvent): void {
  if (!e || typeof e.tabId !== 'string' || !TAB_ID.test(e.tabId)) return;
  let host = typeof e.origin === 'string' ? e.origin : '';
  try {
    host = new URL(typeof e.url === 'string' ? e.url : host).host || host;
  } catch {
    // keep the origin text
  }
  const id = ++streamSendSeq;
  const chat = typeof e.sessionId === 'number' && isChatSession(e.sessionId);
  const notice: StreamSendNotice = {
    id,
    client: chat ? t('browse.client_name') : clientDisplayName(e.client),
    host: host.length > 80 ? `${host.slice(0, 79)}…` : host,
    size: formatBytes(typeof e.size === 'number' ? e.size : 0),
    ts: e.ts,
  };
  const tabId = e.tabId;
  const next = new Map(streamSends());
  next.set(tabId, [...(next.get(tabId) ?? []), notice]);
  setStreamSends(next);
  streamSendTimers.set(
    id,
    setTimeout(() => {
      streamSendTimers.delete(id);
      const left = new Map(streamSends());
      const rest = (left.get(tabId) ?? []).filter((n) => n.id !== id);
      if (rest.length) left.set(tabId, rest);
      else left.delete(tabId);
      setStreamSends(left);
    }, UPLOAD_NOTICE_MS),
  );
}

/* ── Agent-opened tabs ────────────────────────────────────────────────────── */

function isHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * `devmcp:open-tab-request`: open a browser panel whose id is exactly
 * `tabId`, the normal way (`dataStore.spawnBrowserPanel` → `BrowserPanelBody`
 * → `browser_tab_open(tabId, url, bounds)`), and mark it shared here at once —
 * Rust already did.
 *
 * A tab Astral's chat asked for (`owner.kind === 'chat'`) is the exception:
 * Rust did not share it and neither does this. It opens in front, as a normal
 * browser panel, and becomes that chat's tab (`store/browser-agent.ts`).
 *
 * If the panel cannot create its webview soon (the Settings sheet is open and
 * every webview is parked, the canvas is narrower than the panel…), the
 * webview is created off-screen so the agent's `open_tab` resolves; the panel
 * moves it into place when it can show it.
 *
 * Returns the panel id, or `null` for a payload that is not a request Rust
 * could have sent (Rust then times out and tells the agent).
 */
export function handleOpenTabRequest(req: DevMcpOpenTabRequest): string | null {
  if (!req || typeof req.tabId !== 'string' || typeof req.url !== 'string') return null;
  if (!TAB_ID.test(req.tabId) || tabKindOf(req.tabId) !== 'browser' || !isHttpUrl(req.url)) {
    console.warn('[devmcp] ignored a malformed open-tab request:', req);
    return null;
  }
  const chatOwner = req.owner && req.owner.kind === 'chat' && typeof req.owner.chatId === 'string' ? req.owner.chatId : null;
  if (req.owner !== undefined && chatOwner === null) {
    console.warn('[devmcp] ignored an open-tab request with an unknown owner:', req);
    return null;
  }
  // The in-app chat's tab gets a throwaway jar, so what the chat browses never
  // shares cookies or logins with the user's own tabs. An external agent's tab
  // (no chat owner) keeps the default profile, as before.
  const profile: TabProfile | undefined = chatOwner !== null || req.profile?.kind === 'ephemeral' ? { kind: 'ephemeral' } : undefined;
  const id = dataStore.spawnBrowserPanel(req.url, { id: req.tabId, ...(profile ? { profile } : {}) });
  const panel = dataStore.panels.find((p) => p.id === id);
  if (panel?.hidden) dataStore.showPanel(id);
  if (chatOwner !== null) {
    dataStore.bringToFront(id);
    noteChatTabOpened(chatOwner, id, req.url);
  } else {
    applyTabShared({ tabId: id, shared: true });
  }
  setTimeout(() => {
    const still = dataStore.panels.find((p) => p.id === id);
    if (!still || browserStore.isOpen(id)) return;
    void browserStore.mountHidden(id, req.url, { w: Math.max(320, still.width - 12), h: Math.max(200, still.height - 90) }, profile);
  }, OPEN_TAB_FALLBACK_MS);
  return id;
}

/**
 * `devmcp:activate-tab` (an agent's `activate_tab`): bring that browser panel
 * to the front of the canvas, restoring it when it was hidden or minimized.
 * Canvas state only: it never asks the OS to raise or focus Astral's window,
 * so the app the user is working in keeps the focus. Rust already checked the
 * tab is a shared one. Returns whether a panel was found.
 */
export function handleActivateTab(e: DevMcpTabEvent): boolean {
  if (!e || typeof e.tabId !== 'string' || !TAB_ID.test(e.tabId)) return false;
  const panel = dataStore.panels.find((p) => p.id === e.tabId && p.kind === 'browser');
  if (!panel) return false;
  if (panel.hidden) dataStore.showPanel(panel.id);
  if (panel.minimized) dataStore.toggleMinimize(panel.id);
  dataStore.bringToFront(panel.id);
  return true;
}

/**
 * `devmcp:close-tab` (an agent's `close_tab`): close that browser panel the
 * way the user's own close does. Rust already decided the agent may (its own
 * tab, or Manage tabs is on, and not the last tab). Returns whether a panel
 * was found.
 */
export function handleCloseTab(e: DevMcpTabEvent): boolean {
  if (!e || typeof e.tabId !== 'string' || !TAB_ID.test(e.tabId)) return false;
  const panel = dataStore.panels.find((p) => p.id === e.tabId && p.kind === 'browser');
  if (!panel) return false;
  dataStore.closePanel(panel.id);
  // The panel's own cleanup closes the webview; this covers a panel whose body was not mounted.
  void browserStore.close(panel.id);
  return true;
}

/* ── Commands ─────────────────────────────────────────────────────────────── */

/** Ask Rust for the status and apply it. Resolves `null` when it failed. */
export async function refreshDevMcpStatus(): Promise<DevMcpStatus | null> {
  if (!isTauri()) return null;
  try {
    const next = await devmcpStatus();
    applyDevMcpStatus(next);
    return next;
  } catch (error) {
    console.warn('[devmcp] devmcp_status failed:', error);
    return null;
  }
}

/**
 * Save and apply settings. Shown at once and put back if Rust refuses.
 * Rejects with Rust's message, for the settings pane to show.
 */
export async function updateDevMcpSettings(next: DevMcpSettings): Promise<void> {
  const before = status();
  if (before) setStatus({ ...before, settings: next });
  try {
    applyDevMcpStatus(await devmcpSetSettings(next));
  } catch (error) {
    if (before) setStatus(before);
    throw error;
  }
}

/** Share a tab with AI, or stop. Shown at once and put back if Rust refuses. */
export async function setTabSharedWithAi(tabId: string, value: boolean): Promise<void> {
  const was = isTabShared(tabId);
  applyTabShared({ tabId, shared: value });
  try {
    await devmcpSetTabShared(tabId, value);
  } catch (error) {
    applyTabShared({ tabId, shared: was });
    console.warn('[devmcp] devmcp_set_tab_shared failed:', error);
  }
}

/** Disconnect every client (Rust also rotates the token). */
export async function disconnectDevMcpClients(): Promise<void> {
  try {
    await devmcpDisconnect();
    setClients([]);
    dropActivity(() => false);
  } catch (error) {
    console.warn('[devmcp] devmcp_disconnect failed:', error);
    throw error;
  }
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */

/**
 * Listen to Rust and ask for the status. Call once from the app shell; returns
 * the cleanup. A no-op outside Tauri.
 */
export function installDevMcpBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  let sawStatus = false;
  const stops: Array<() => void> = [];

  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const pairs = await Promise.all([
        listen<DevMcpStatus>(DEVMCP_STATUS_EVENT, (e) => {
          sawStatus = true;
          applyDevMcpStatus(e.payload);
        }),
        listen<DevMcpClientEvent>(DEVMCP_CLIENT_EVENT, (e) => {
          applyClientEvent(e.payload);
          void refreshDevMcpStatus();
        }),
        listen<DevMcpActivityEvent>(DEVMCP_ACTIVITY_EVENT, (e) => applyActivity(e.payload)),
        listen<DevMcpUploadEvent>(DEVMCP_UPLOAD_EVENT, (e) => applyUpload(e.payload)),
        listen<DevMcpStreamSendEvent>(DEVMCP_STREAM_SEND_EVENT, (e) => applyStreamSend(e.payload)),
        listen<DevMcpTabSharedEvent>(DEVMCP_TAB_SHARED_EVENT, (e) => applyTabShared(e.payload)),
        listen<DevMcpOpenTabRequest>(DEVMCP_OPEN_TAB_REQUEST_EVENT, (e) => {
          handleOpenTabRequest(e.payload);
        }),
        listen<DevMcpTabEvent>(DEVMCP_ACTIVATE_TAB_EVENT, (e) => {
          handleActivateTab(e.payload);
        }),
        listen<DevMcpTabEvent>(DEVMCP_CLOSE_TAB_EVENT, (e) => {
          handleCloseTab(e.payload);
        }),
      ]);
      if (disposed) {
        pairs.forEach((stop) => stop());
        return;
      }
      stops.push(...pairs);
      const current = await devmcpStatus();
      if (!disposed && !sawStatus) applyDevMcpStatus(current);
    } catch (error) {
      console.warn('[devmcp] Developer mode bridge unavailable:', error);
    }
  })();

  return () => {
    disposed = true;
    stops.splice(0).forEach((stop) => stop());
  };
}

/** Cold start, for tests. */
export function resetDevMcpForTests(): void {
  for (const timer of bannerTimers.values()) clearTimeout(timer);
  bannerTimers.clear();
  for (const timer of uploadTimers.values()) clearTimeout(timer);
  uploadTimers.clear();
  setUploads(new Map());
  for (const timer of streamSendTimers.values()) clearTimeout(timer);
  streamSendTimers.clear();
  setStreamSends(new Map());
  setStatus(null);
  setShared(new Set<string>());
  setClients([]);
  setActivity(new Map());
}
