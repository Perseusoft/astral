//! Developer mode: an AI agent (Claude Code, …) drives the browser tabs the
//! user shared with it, over MCP, without screenshots.
//!
//! Verified end to end against a real panel by `examples/devmcp_e2e.rs`.
//!
//! The engine — MCP server, permission matrix, capture validation, the stdio
//! bridge — is the `astral-mcp` crate. This module is the platform half: it
//! owns the settings, the per-tab "shared with AI" flags and the capture
//! scripts, implements [`astral_mcp::server::Host`] against Tauri webviews
//! (`engine/`: WebKit on macOS, WebView2 over CDP on Windows, WebKitGTK on
//! Linux), and exposes
//! the commands and events the settings UI and the banner use.
//!
//! ## Contract for the frontend (main window only)
//!
//! ```ts
//! type Scope = 'shared' | 'browser' | 'browser_and_streaming';
//! interface DevMcpSettings {
//!   enabled: boolean;            // default false
//!   scope: Scope;                // default 'shared'
//!   groups: { read, navigate, interact, network, console, screenshot: boolean;  // default true
//!             evaluate, fetch, passwordFields: boolean;                         // default false
//!             script: boolean;     // default false: the `run_script` tool (agent JS in Astral's sandbox)
//!             tests: boolean };    // default true, effective only with script: astral.test + test_runs_* tools
//!   slowApiMs: number;           // default 1500 (clamped to 100..=120000): Error Inbox `slow` threshold
//!   compactTools: boolean;       // default false. Code mode: with groups.script on, tools/list shows only
//!                                // run_script, list_tabs, open_tab, snapshot, screenshot, errors (each still
//!                                // subject to its own group) and test_run_get; the rest is reached through run_script.
//!   testRunsKeep: number;        // default 50 (clamped to 1..=1000): test-run folders kept
//! }
//! // Missing keys in a saved file or in devmcp_set_settings take their defaults, so older
//! // frontends keep working. Changing groups/compactTools sends notifications/tools/list_changed
//! // to connected agents.
//! interface DevMcpClient { sessionId: number; name?: string; version?: string; connectedAt: number }
//! interface DevMcpStatus {
//!   settings: DevMcpSettings; listening: boolean; platformSupported: boolean;
//!   socketPath?: string; auditLogPath?: string;
//!   bridgePath?: string;     // absolute path of the astral-mcp bridge (bundled sidecar, or next to the dev binary)
//!   bridgeWarning?: string;  // why bridgePath is missing or should not be written into a client config
//!   connectCommand: string;  // `claude mcp add --scope user astral -- "<bridgePath>"`
//!   clients: DevMcpClient[]; sharedTabs: string[]; error?: string;
//! }
//! await invoke<DevMcpSettings>('devmcp_get_settings');
//! await invoke<DevMcpStatus>('devmcp_set_settings', { settings });
//! await invoke('devmcp_set_tab_shared', { tabId, shared });
//! await invoke('devmcp_disconnect');
//! await invoke<DevMcpStatus>('devmcp_status');
//!
//! listen<{ sessionId, state: 'connected'|'disconnected', clientName?, clientVersion?, ts }>('devmcp:client', …);
//! listen<{ sessionId, tool, tabId?, ok, ts }>('devmcp:activity', …);
//! listen<{ tabId, shared }>('devmcp:tab-shared', …);       // the agent opened (and so shared) a tab
//! listen<DevMcpStatus>('devmcp:status', …);                 // after any settings/connection change
//! listen<{ requestId, tabId, url, owner?: { kind: 'chat', chatId: string } }>('devmcp:open-tab-request', …);
//!   // Create a browser panel whose id is exactly `tabId` and mount it (browser_tab_open(tabId, url, …)).
//!   // Rust resolves the request when that webview is created; it times out after 15 s.
//!   // With `owner` (Astral's chat opened it, id `panel-chat-…`), the tab is NOT shared with AI:
//!   // do not mark it shared; only that chat reaches it (`agent_runtime/browser_agent.rs`).
//! listen<{ tabId, close: boolean, view?: 'issues'|'network'|'console'|'performance', requestId?, detailTab?: 'timing', ts }>(
//!   'devmcp:devtools-show', …);  // an agent's devtools_show: open/switch (or close) that tab's DevTools drawer;
//!   // with requestId select that request in Network and open its detailTab. Rust already checked the tab is reachable.
//! listen<{ tabId }>('devmcp:activate-tab', …);   // an agent's activate_tab: bring that panel to the front of the
//!   // canvas (restore it if hidden or minimized); never raise Astral's OS window. Rust already checked the tab is shared.
//! listen<{ tabId }>('devmcp:close-tab', …);      // an agent's close_tab: close that panel like the user's own close.
//! // listen<{ tabId, shared, auto?: true }>('devmcp:tab-shared') also fires for a tab shared by an auto-share rule.
//! await invoke<{ enabled, rules: { origin, confirmedPublic }[] }>('devmcp_get_auto_share');
//! await invoke('devmcp_set_auto_share', { autoShare });   // exact origins; a public one needs confirmedPublic (autoshare.rs)
//! // Astral's chat driving a tab shows up as a client named "Astral chat" (sessionId >= 2^40) in
//! // devmcp:client / status.clients while its turn runs, with devmcp:activity on its tab —
//! // also with Developer mode off. devmcp_disconnect (the banner's Stop) stops it too.
//! ```
//!
//! ## Test runs (`testrun.rs` / `testexec.rs` in `astral-mcp`, #31), main window only
//!
//! An agent's `run_script` can record a test run (`astral.test`); each run is
//! a folder `<data_dir>/astral/test-runs/<id>/` with `report.html`,
//! `report.json` and the PNGs (plus `recording.png`/`recording.mp4` and
//! `frames/` with `record: 'video'`; the mp4 is encoded by `video.rs` with
//! AVFoundation on macOS). The newest `testRunsKeep` folders are kept.
//!
//! ```ts
//! // TestRunBrief: see crates/astral-mcp/src/testrun.rs `RunBrief` (camelCase):
//! // { id, name, status: 'running'|'passed'|'failed', startedAt, durationMs,
//! //   totals: { steps, passed, failed, assertions, assertionsFailed, screenshots },
//! //   summary /* markdown */, error?, dir, reportHtml, reportJson }
//! await invoke<TestRunBrief[]>('devtools_test_runs_list', { limit });   // newest first, default 50
//! await invoke('devtools_test_run_open', { id, reveal });               // report.html in the browser, or reveal the folder
//! ```
//!
//! ## Error Inbox (`errors.rs` in `astral-mcp`), main window only
//!
//! While Developer mode is on, every browser panel (never a streaming
//! surface) carries the capture script, so errors are collected even in tabs
//! not shared with AI; those tabs run it in errors-only mode (no network or
//! console log is kept). Agents still see an inbox only for tabs they can
//! reach, filtered by the console/network groups. Off: no capture at all.
//!
//! ```ts
//! // ErrorGroup / ErrorList: see crates/astral-mcp/src/errors.rs (camelCase).
//! // All timestamps (firstTs, lastTs, action.ts) are epoch milliseconds.
//! await invoke<ErrorList>('devtools_errors_list', { tabId, sinceSeq });   // sinceSeq optional; groups most recently changed first
//! await invoke('devtools_errors_clear', { tabId });
//! await invoke<{ tabs: { tabId: string; total: number; unseen: number }[] }>('devtools_errors_summary');
//! await invoke('devtools_errors_mark_seen', { tabId });
//! listen<{ tabId: string; total: number; unseen: number; latest: ErrorGroup }>('devtools:errors', …);  // ≤ 4/s per tab
//! ```
//! `total` counts groups; `unseen` counts groups new or recurred since the
//! last `devtools_errors_mark_seen` (or clear).
//!
//! ## DevTools feed (`feed.rs` in `astral-mcp`), main window only
//!
//! The user's DevTools drawer (#16): the full network and console history of
//! a tab, across reloads and navigations. While Developer mode is on and the
//! drawer watches a browser panel, that panel runs the full capture even when
//! it is not shared with AI — and what is captured that way never reaches an
//! agent (the agent's log is a separate store). Shared tabs feed it whether
//! or not the drawer watches them. A watched tab is drained every 250 ms, and
//! every panel once more when a navigation starts, so what the old document
//! did just before it went is not lost. History is per tab, bounded (1000
//! requests, 2000 console entries, 200 navigation marks; oldest dropped) and
//! cleared when the tab closes or Developer mode is turned off.
//!
//! ```ts
//! type NavKind = 'load' | 'reload' | 'spa';
//! interface NavMark { seq: number; navId: number; url: string; ts: number; kind: NavKind }
//! interface NetRequest {
//!   seq: number; id: string; navId: number; method: string; url: string;
//!   status?: number; statusText?: string;
//!   kind: 'fetch'|'xhr'|'document'|'script'|'stylesheet'|'image'|'font'|'other';
//!   startTs: number; durationMs?: number; sizeBytes?: number; pending: boolean; failed?: string;
//!   requestHeaders: [string, string][]; responseHeaders: [string, string][];
//!   requestBodyPreview?: string; responseBodyPreview?: string;   // ≤ 8 KB, redacted
//!   serverTiming?: { name: string; dur?: number; desc?: string }[];
//!   timing?: { queueMs?: number; dnsMs?: number; connectMs?: number; tlsMs?: number; ttfbMs?: number; downloadMs?: number;
//!             restricted?: true };   // phases withheld: cross-origin without Timing-Allow-Origin (only durationMs is real)
//!   action?: { kind: 'click'|'submit'|'key'|'navigate'; label: string; role?: string; ts: number };
//!   initiator?: string;   // fetch/xhr: `url:line:col` of the calling page frame; resources: initiatorType
//!   errorGroupId?: string;
//! }
//! interface ConsoleEntry {
//!   seq: number; navId: number; level: 'log'|'info'|'warn'|'error'|'debug'; text: string; ts: number;
//!   source?: { url: string; line: number; col: number }; stack?: string; pageUrl: string;
//!   count: number;        // consecutive identical messages of one drain, folded (keeps the first's seq; never re-sent)
//!   errorGroupId?: string;
//! }
//! await invoke('devtools_watch', { tabId, on });       // the drawer opened/closed for that tab
//! await invoke<{ requests: NetRequest[]; lastSeq: number }>('devtools_network_list', { tabId, sinceSeq?, limit? });
//! await invoke<{ entries: ConsoleEntry[]; lastSeq: number }>('devtools_console_list', { tabId, sinceSeq?, limit? });
//! await invoke<NavMark[]>('devtools_navigations_list', { tabId, sinceSeq? });
//! await invoke('devtools_activity_clear', { tabId, what: 'network' | 'console' | 'perf' | 'all' });
//! listen<{ tabId: string; requests?: NetRequest[]; entries?: ConsoleEntry[]; navigations?: NavMark[];
//!          perf?: PerfRecord[] }>('devtools:activity', …);   // PerfRecord: see "Page performance" below
//! ```
//!
//! `seq` is the agent's `seq`: one counter for every tab, so a request or
//! console entry the agent's log also holds (a tab an agent can reach) has
//! the same number in `network_requests` / `console_messages`, which take
//! `seq` (and `id` for requests) to fetch exactly one. Pending rows, document
//! rows and entries captured only for the drawer have numbers no agent sees.
//! `errorGroupId` (on both kinds) is the Error Inbox group the item fed
//! (`error_detail`). Headers are `[name, value]` pairs in order (the Error
//! Inbox's shape). `devtools_navigations_list` takes an optional `sinceSeq`.
//! `devtools_activity_clear('all')` also drops the navigation marks;
//! 'network' / 'console' keep them.
//!
//! The drawer also works with Developer mode **off**: a watched panel then
//! runs a local-only capture (the MCP socket is closed and no agent log is
//! kept), and turning Developer mode off keeps the history of watched tabs.
//! `seq` is monotonic across navigations and never reused, even after a
//! clear. Lists return entries with `seq > sinceSeq`, oldest first; past
//! `limit`, the newest `limit`. `lastSeq` is the tab's newest seq of any kind.
//! A request is sent when it starts (`pending: true`) and again, same `id`,
//! new `seq`, when it ends; resource timing arriving later re-sends it with
//! the same `seq` (event only). Keep the newest row per id.
//! A load or reload ends whatever the old document left pending with
//! `failed: "canceled: the page navigated away"`. `devtools:activity` is sent
//! for watched tabs only, at most once per drain (≈ 4/s).
//!
//! ## Page performance (`perf.rs` in `astral-mcp`, #33), main window only
//!
//! Load and render timing of every document a captured tab shows (the same
//! tabs as the feed: watched by the drawer or reachable by an agent; works
//! with Developer mode off for a watched tab). Measured in the isolated
//! world (`js/agent.js`), so the page can neither see nor fake it. One
//! record per *document* (an SPA route change is not a new record), updated
//! in place: every change re-sends it in `devtools:activity.perf` with a new
//! `seq` — keep the newest row per `id`. Its `navId` is the navigation mark
//! of its document (same `ts`); a record that arrives before its mark is
//! re-sent with the right `navId` once the mark comes (so key rows by `id`,
//! not `navId`). At most 50 per tab; gone with the tab.
//!
//! Feature-detected, never assumed: what the engine cannot measure is
//! `status: 'unsupported'` (show "no disponible"), what it can but has not
//! seen yet is `'pending'` — never 0. On WebKit (macOS 27, measured): TTFB,
//! FCP, LCP (+ element) and INP are supported; CLS (`layout-shift`), long
//! tasks and `performance.memory` are not, and there is no first-paint
//! entry (`fpMs` absent). INP stays `pending` until the user interacts.
//!
//! ```ts
//! type Rating = 'good' | 'needs-improvement' | 'poor';
//! // web-vitals thresholds (good ≤ a, poor > b): TTFB 800/1800 ms, FCP 1800/3000 ms,
//! // LCP 2500/4000 ms, CLS 0.1/0.25, INP 200/500 ms.
//! interface Vital { status: 'measured' | 'pending' | 'unsupported'; value?: number; rating?: Rating }  // ms; CLS unitless
//! interface Vitals { ttfb: Vital; fcp: Vital; lcp: Vital; cls: Vital; inp: Vital }
//! interface PerfSupport { navigation: boolean; paint: boolean; lcp: boolean; cls: boolean; inp: boolean;
//!                         longTasks: boolean; memory: boolean }
//! interface NavTiming {                       // ms; *Ms phases are durations, the rest offsets from navigation start
//!   navType: 'navigate' | 'reload' | 'back_forward' | 'prerender';
//!   redirectMs?: number; dnsMs?: number; connectMs?: number /* TLS included */; tlsMs?: number;
//!   waitMs?: number /* request sent → first byte */; ttfbMs?: number; downloadMs?: number;
//!   domInteractiveMs?: number; domContentLoadedMs?: number; loadMs?: number;   // absent until it happened
//!   transferBytes: number; encodedBytes: number; decodedBytes: number; protocol?: string;
//! }
//! interface ResourceTypeSummary { initiatorType: string; count: number; transferBytes: number; decodedBytes: number;
//!                                 restricted: number /* cross-origin without Timing-Allow-Origin: sizes are 0 */ }
//! interface PerfRecord {
//!   id: string;          // the document (stable across updates)
//!   seq: number; navId: number; url: string;
//!   ts: number;          // epoch ms the navigation started (performance.timeOrigin) = its NavMark's ts
//!   updatedTs: number;
//!   phase: 'loading' | 'loaded' | 'final';   // final: the page was hidden or left (pagehide)
//!   support: PerfSupport;
//!   navigation?: NavTiming;                  // absent only where Navigation Timing is unsupported
//!   fpMs?: number;                           // first paint (WebKit: never)
//!   vitals: Vitals;
//!   lcpElement?: string;                     // "img https://…/hero.png", "h1"
//!   interactions: number;                    // INP's sample size
//!   longTasks?: { count: number; totalMs: number; maxMs: number; blockingMs: number };  // only if support.longTasks
//!   resources: { count: number; transferBytes: number; decodedBytes: number; restricted: number;
//!                byType: ResourceTypeSummary[] /* heaviest first */ };   // sub-resources, not the document
//!   memory?: { usedBytes: number; totalBytes: number; limitBytes: number };  // only if support.memory
//! }
//! interface PerfSample {                     // one load of a page, for comparing loads
//!   tabId: string; navId: number; seq: number; url: string; ts: number; phase: PerfRecord['phase'];
//!   navType?: string; vitals: Vitals; domContentLoadedMs?: number; loadMs?: number;
//!   transferBytes: number /* document + sub-resources */; resourceCount: number;
//! }
//! await invoke<{ records: PerfRecord[]; lastSeq: number }>('devtools_perf_list', { tabId, sinceSeq? });  // oldest first
//! await invoke<PerfSample[]>('devtools_perf_history', { url, limit? });  // same page (origin + path), any tab, newest first;
//!                                                                         // limit default 10, max 20
//! ```
//!
//! The history keeps the last 20 loads of the 200 most recently loaded
//! pages, across reloads, navigations and tabs, **in memory only**: it
//! survives closing the tab but not quitting Astral (a test run's
//! `report.json` keeps the numbers of its own navigations on disk). It is
//! dropped when Developer mode is turned off with no drawer open;
//! `devtools_activity_clear('perf' | 'all')` empties the tab's list, not the
//! history. Agents read the same data with the `page_performance` MCP tool
//! (network group), only for tabs they can reach.
//!
//! ## Saved tests (#32), main window only
//!
//! The Tests panel (▶ Play, pause, step, stop), the project list and
//! project credentials: commands, events and their TypeScript contract are
//! in `saved_tests.rs`. Docs: `docs/Astral_Tests.md`.
//!
//! One-click client setup (`devmcp_client_targets`, `devmcp_client_install`,
//! `devmcp_client_uninstall`) is documented in `clients.rs`.
//!
//! ## Where the bridge comes from
//!
//! Release builds ship `astral-mcp` as a Tauri `externalBin` sidecar
//! (`tauri.sidecar.conf.json`, merged only by the release workflow), which
//! lands next to the app's executable: `Astral.app/Contents/MacOS/astral-mcp`,
//! beside `astral.exe` on Windows, `/usr/bin/astral-mcp` for the .deb. In
//! `cargo tauri dev` the `beforeDevCommand` builds it into the same
//! `target/debug` as the app. [`resolve_bridge`] finds it in both.

// Product names (PiP, WebKit) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

pub mod agent_files;
pub mod autoshare;
pub mod background;
pub mod clients;
pub mod saved_tests;
pub mod video;
pub mod engine;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;

use astral_mcp::audit::AuditLog;
use astral_mcp::hub::DevHub;
use astral_mcp::inprocess::{Caller, InProcess, InProcessHost};
use astral_mcp::errors::{ErrorGroup, ErrorList};
use astral_mcp::policy::{tab_reachable, Settings, TabFacts, TabKind};
use astral_mcp::scripts::{self, CaptureConfig};
use astral_mcp::input::{NativeInput, NativeReport};
use astral_mcp::server::{self, Activity, ClientEvent, ClientInfo, Host, McpServer, NavAction, OpenTabRequest, PageState, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use url::Url;

use crate::commands::browser::{label_for, MAIN_WINDOW};
use crate::commands::streaming_app::{MOUNT_TAB_PREFIX, WINDOW_PREFIX};

const TAB_PREFIX: &str = "astral-tab-";
/// How often captured activity is pulled out of a tab the DevTools drawer
/// watches.
const DRAIN_WATCHED_EVERY: Duration = Duration::from_millis(250);
/// …and out of every other captured tab, in ticks of [`DRAIN_WATCHED_EVERY`]
/// (2 s).
const DRAIN_OTHERS_EVERY_TICKS: u32 = 8;
const OPEN_TAB_TIMEOUT: Duration = Duration::from_secs(15);

pub const EVENT_CLIENT: &str = "devmcp:client";
pub const EVENT_ACTIVITY: &str = "devmcp:activity";
/// Files from this computer are about to go into a tab's page (`upload`, #151):
/// `{sessionId, client?, tabId, origin, files: [{name, size}], bytes, ts}`.
pub const EVENT_UPLOAD: &str = "devmcp:upload";
/// An agent is about to send a message on a page's WebSocket (`stream_send`,
/// #161): `{sessionId, client?, tabId, origin, streamId, url, kind, size,
/// preview?, ts}`. The person sees what the agent injected.
pub const EVENT_STREAM_SEND: &str = "devmcp:stream-send";
pub const EVENT_TAB_SHARED: &str = "devmcp:tab-shared";
pub const EVENT_STATUS: &str = "devmcp:status";
pub const EVENT_OPEN_TAB_REQUEST: &str = "devmcp:open-tab-request";
/// An agent's `devtools_show`: open, switch or close a tab's DevTools drawer.
pub const EVENT_DEVTOOLS_SHOW: &str = "devmcp:devtools-show";
/// An agent's `activate_tab`: bring that tab's panel to the front of the canvas.
pub const EVENT_ACTIVATE_TAB: &str = "devmcp:activate-tab";
/// An agent's `close_tab`: close that tab's panel. Rust already decided it may.
pub const EVENT_CLOSE_TAB: &str = "devmcp:close-tab";
pub const EVENT_ERRORS: &str = "devtools:errors";
pub const EVENT_DEVTOOLS_ACTIVITY: &str = "devtools:activity";
/// `devtools:errors` is sent at most this often per tab (trailing edge kept).
const ERRORS_EVENT_EVERY: Duration = Duration::from_millis(250);

/// The state behind every command, event and MCP session.
pub struct DevMcp {
    app: AppHandle,
    settings: RwLock<Settings>,
    shared_tabs: Mutex<HashSet<String>>,
    /// Tabs the user's DevTools drawer is open on (`devtools_watch`).
    watched: Mutex<HashSet<String>>,
    hub: DevHub,
    /// Random per launch: the page-world property name of the capture API.
    capture_key: String,
    /// Tab id → how its capture is configured, for every tab whose webview
    /// carries our scripts right now.
    installed: Mutex<HashMap<String, CaptureConfig>>,
    /// Per tab: when `devtools:errors` was last sent, and the group waiting
    /// to be sent once the throttle allows (`Some` = a send is scheduled).
    errors_throttle: Mutex<HashMap<String, (std::time::Instant, Option<ErrorGroup>)>>,
    pending_opens: Mutex<HashMap<String, tokio::sync::oneshot::Sender<()>>>,
    /// Tabs an agent opened with `open_tab` (#162): `close_tab` closes these
    /// without the Manage tabs group.
    agent_tabs: Mutex<HashSet<String>>,
    /// Agent tabs the person turned sharing on for (the share toggle) after the
    /// agent opened them: other agents may read these, never drive them (#165).
    person_shared: Mutex<HashSet<String>>,
    /// Tabs an auto-share rule shared (#162), so a navigation to an origin no
    /// rule lists can unshare them. A tab the person shared is not in here.
    auto_shared: Mutex<HashSet<String>>,
    /// Tabs whose webview is told not to throttle itself while hidden (#162).
    kept_active: Mutex<HashSet<String>>,
    /// Auto-share by exact origin (#162); persisted in `auto_share_path`.
    auto_share: RwLock<autoshare::AutoShare>,
    auto_share_path: Option<PathBuf>,
    /// Wakes the drain ticker when it is parked (Developer mode off and no tab watched).
    drain_wake: tokio::sync::Notify,
    server: tokio::sync::Mutex<Option<McpServer<DevMcp>>>,
    listening: Mutex<bool>,
    clients_cache: Mutex<Vec<ClientInfo>>,
    last_error: Mutex<Option<String>>,
    paths: Option<DevPaths>,
    audit: Option<AuditLog>,
    settings_path: Option<PathBuf>,
    /// The tools for Astral's own chat (`astral_mcp::inprocess`, #17). Set
    /// once in [`init`]; exists whether or not Developer mode (and its
    /// socket) is on.
    in_process: OnceLock<InProcess<DevMcp>>,
    /// Chats running a browser turn right now, shown as MCP clients so the
    /// panel banner can name them ("Astral chat").
    chat_clients: Mutex<Vec<ClientInfo>>,
}

static STATE: OnceLock<Arc<DevMcp>> = OnceLock::new();

fn state() -> Result<&'static Arc<DevMcp>, String> {
    STATE.get().ok_or_else(|| "Developer mode is not initialised yet".to_owned())
}

/// Is this panel shown, i.e. not parked off-screen by `browser_tab_hide`?
/// On Linux Tauri reports every child webview at (0, 0), so the bounds Astral
/// gave it are read from `crate::linux_panels` instead.
fn panel_shown(wv: &tauri::Webview) -> bool {
    #[cfg(target_os = "linux")]
    {
        crate::linux_panels::bounds(wv.label()).is_none_or(|b| !b.parked())
    }
    #[cfg(not(target_os = "linux"))]
    {
        wv.position().is_ok_and(|p| p.x > -50_000 && p.y > -50_000)
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

// ── Settings persistence ─────────────────────────────────────────────────────

fn settings_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("devmcp-settings.json"))
}

fn load_settings(path: Option<&PathBuf>) -> Settings {
    path.and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_settings(path: Option<&PathBuf>, s: &Settings) -> Result<(), String> {
    let Some(path) = path else { return Err("no data directory to save settings in".into()) };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("could not save Developer settings: {e}"))?;
    }
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| format!("could not save Developer settings: {e}"))
}

/// The saved auto-share rules; anything unreadable or no longer acceptable
/// (a hand-edited public origin without its confirmation) means "off".
fn load_auto_share(path: Option<&PathBuf>) -> autoshare::AutoShare {
    path.and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<autoshare::AutoShare>(&raw).ok())
        .and_then(|a| a.validated().ok())
        .unwrap_or_default()
}

fn save_auto_share(path: Option<&PathBuf>, a: &autoshare::AutoShare) -> Result<(), String> {
    let Some(path) = path else { return Err("no data directory to save the auto-share rules in".into()) };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("could not save the auto-share rules: {e}"))?;
    }
    let json = serde_json::to_string_pretty(a).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| format!("could not save the auto-share rules: {e}"))
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

/// The tab a webview label is, if it is one an agent could ever reach.
/// The main window, PiP, popups and anything else map to `None`.
#[must_use]
pub fn tab_of_label(label: &str) -> Option<(String, TabKind)> {
    if let Some(id) = label.strip_prefix(TAB_PREFIX) {
        if id.is_empty() {
            return None;
        }
        let kind = if id.starts_with(MOUNT_TAB_PREFIX) { TabKind::Streaming } else { TabKind::Browser };
        return Some((id.to_owned(), kind));
    }
    if label.starts_with(WINDOW_PREFIX) && crate::commands::streaming_media::surface_for_label(label).is_some() {
        return Some((label.to_owned(), TabKind::Streaming));
    }
    None
}

/// The webview label of a tab id, verified to round-trip.
#[must_use]
pub fn label_of_tab(tab_id: &str) -> Option<String> {
    let label = if tab_id.starts_with(WINDOW_PREFIX) { tab_id.to_owned() } else { label_for(tab_id) };
    match tab_of_label(&label) {
        Some((id, _)) if id == tab_id => Some(label),
        _ => None,
    }
}

impl DevMcp {
    fn emit<S: Serialize + Clone>(&self, event: &str, payload: S) {
        let _ = self.app.emit_to(EventTarget::webview(MAIN_WINDOW), event, payload);
    }

    fn webview(&self, tab_id: &str) -> Result<tauri::Webview, String> {
        label_of_tab(tab_id)
            .and_then(|l| self.app.get_webview(&l))
            .ok_or_else(|| format!("tab {tab_id} does not exist or is not shared with AI"))
    }

    fn is_shared(&self, tab_id: &str) -> bool {
        lock(&self.shared_tabs).contains(tab_id)
    }

    fn is_watched(&self, tab_id: &str) -> bool {
        lock(&self.watched).contains(tab_id)
    }

    /// Can an agent reach this tab under the current settings?
    fn agent_reachable(&self, tab_id: &str) -> bool {
        let settings = *self.settings.read().unwrap_or_else(std::sync::PoisonError::into_inner);
        label_of_tab(tab_id)
            .as_deref()
            .and_then(tab_of_label)
            .is_some_and(|(_, kind)| tab_reachable(&settings, kind, self.is_shared(tab_id), is_user_private_id(tab_id)))
    }

    /// Every tab webview that exists, with its kind.
    fn tab_webviews(&self) -> Vec<(String, TabKind, tauri::Webview)> {
        self.app
            .webviews()
            .into_iter()
            .filter_map(|(label, wv)| tab_of_label(&label).map(|(id, kind)| (id, kind, wv)))
            .collect()
    }

    fn status(&self) -> DevMcpStatus {
        let resolved = resolve_bridge();
        let bridge = resolved.path;
        let connect_command = match &bridge {
            Some(p) => format!("claude mcp add --scope user astral -- \"{}\"", p.display()),
            None => "claude mcp add --scope user astral -- astral-mcp".to_owned(),
        };
        DevMcpStatus {
            settings: *self.settings.read().unwrap_or_else(std::sync::PoisonError::into_inner),
            listening: *lock(&self.listening),
            platform_supported: engine::platform_supported(),
            socket_path: self.paths.as_ref().map(|p| p.socket.display().to_string()),
            audit_log_path: self.audit.as_ref().map(|a| a.path().display().to_string()),
            bridge_path: bridge.map(|p| p.display().to_string()),
            bridge_warning: resolved.warning,
            connect_command,
            clients: {
                let mut v = lock(&self.clients_cache).clone();
                v.extend(lock(&self.chat_clients).iter().cloned());
                v
            },
            shared_tabs: {
                let mut v: Vec<String> = lock(&self.shared_tabs).iter().cloned().collect();
                v.sort();
                v
            },
            error: lock(&self.last_error).clone(),
        }
    }

    fn emit_status(&self) {
        self.emit(EVENT_STATUS, self.status());
    }

    /// Ask the UI for a browser panel and wait for its webview. An MCP
    /// agent's tab (`owner: None`) is shared with AI; a chat's tab is not —
    /// only that chat's grant reaches it — and the request says whose it is.
    ///
    /// `req` carries who asked and the optional `window` and `profile` of an
    /// agent's `open_tab` (#165). A chat's tab (`owner`) ignores it: it always
    /// opens on the canvas, on an ephemeral profile.
    async fn open_tab_as(&self, url: Url, owner: Option<&Caller>, req: &OpenTabRequest) -> Result<String, String> {
        let token = astral_mcp::transport::new_token().map_err(|e| e.to_string())?;
        let tab_id = if owner.is_some() { format!("panel-chat-{}", &token[..10]) } else { format!("panel-mcp-{}", &token[..10]) };
        let share = owner.is_none();
        // Only an ephemeral jar can be asked for; anything else was refused upstream.
        let ephemeral = share && matches!(req.profile, Some(TabProfile::Ephemeral));
        if share {
            // The caller owns the tab from the moment it has an id, before any other agent can list it (#165).
            req.owner.claim(&tab_id);
            lock(&self.shared_tabs).insert(tab_id.clone());
            // In a window of the agent's own (or `new`, or a named one): no canvas panel.
            let agent_windows = self.settings.read().is_ok_and(|s| s.agent_windows);
            match crate::tabwin::open_routed(&self.app, req, agent_windows, &tab_id, &url, ephemeral).await {
                Ok(Some(_window)) => {
                    lock(&self.agent_tabs).insert(tab_id.clone());
                    self.emit(EVENT_TAB_SHARED, serde_json::json!({ "tabId": tab_id, "shared": true }));
                    self.emit_status();
                    self.sync_keep_active();
                    return Ok(tab_id);
                }
                Ok(None) => {}
                Err(e) => {
                    lock(&self.shared_tabs).remove(&tab_id);
                    return Err(e);
                }
            }
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        lock(&self.pending_opens).insert(tab_id.clone(), tx);
        let mut request = serde_json::json!({ "requestId": tab_id, "tabId": tab_id, "url": url.as_str() });
        if ephemeral {
            request["profile"] = serde_json::json!({ "kind": "ephemeral" });
        }
        if let Some(Caller::Chat { chat_id }) = owner {
            request["owner"] = serde_json::json!({ "kind": "chat", "chatId": chat_id });
        }
        self.emit(EVENT_OPEN_TAB_REQUEST, request);
        if tokio::time::timeout(OPEN_TAB_TIMEOUT, rx).await.is_ok_and(|r| r.is_ok()) {
            if share {
                lock(&self.agent_tabs).insert(tab_id.clone());
                self.emit(EVENT_TAB_SHARED, serde_json::json!({ "tabId": tab_id, "shared": true }));
                self.emit_status();
                self.sync_keep_active();
            }
            Ok(tab_id)
        } else {
            lock(&self.pending_opens).remove(&tab_id);
            if share {
                lock(&self.shared_tabs).remove(&tab_id);
            }
            Err("Astral did not open the tab within 15 s (the window may be busy, or this build's UI does not handle agent tab requests yet)".into())
        }
    }

    /// Is an MCP client connected right now? Read from the live server when it
    /// is free, from the last cache otherwise.
    fn has_clients(&self) -> bool {
        if let Ok(guard) = self.server.try_lock() {
            if let Some(s) = guard.as_ref() {
                return !s.clients().is_empty();
            }
        }
        !lock(&self.clients_cache).is_empty()
    }

    /// While an MCP client is connected, a shared browser tab is not throttled
    /// when it is hidden (#162): WebKit would pause its timers and
    /// `requestAnimationFrame`, and a test of an animated UI would fail. Put
    /// back as soon as the tab is unshared, the last client leaves, Developer
    /// mode goes off or the tab closes. Costs CPU for a tab nobody sees,
    /// which is why it is tied to a connected agent and nothing else.
    fn sync_keep_active(&self) {
        let enabled = self.settings.read().is_ok_and(|s| s.enabled);
        let want_any = enabled && self.has_clients();
        let tabs = self.tab_webviews();
        let live: HashSet<String> = tabs.iter().map(|(id, _, _)| id.clone()).collect();
        lock(&self.kept_active).retain(|id| live.contains(id));
        for (id, kind, wv) in tabs {
            let want = want_any && kind == TabKind::Browser && self.is_shared(&id);
            let have = lock(&self.kept_active).contains(&id);
            if want == have {
                continue;
            }
            if want {
                lock(&self.kept_active).insert(id.clone());
            } else {
                lock(&self.kept_active).remove(&id);
            }
            // A panel that is already parked was hidden (or not) under the old rule:
            // show it, still off-screen, so WebKit sees it as visible, or hide it again.
            #[cfg(not(target_os = "linux"))]
            if !panel_shown(&wv) {
                let _ = if want { wv.show() } else { wv.hide() };
            }
            tauri::async_runtime::spawn(async move {
                if let Err(e) = engine::keep_active(&wv, want).await {
                    tracing::debug!(tab = %id, on = want, error = %e, "devmcp: scheduling of a hidden tab unchanged");
                }
            });
        }
    }

    /// Share a tab that opened on an origin the user listed (#162). Only an
    /// ordinary browser panel, only with Developer mode on, and never a tab
    /// Astral's chat opened (those belong to that chat).
    fn auto_share_new_tab(&self, tab_id: &str, opened_with: Option<&Url>) {
        let Some((_, TabKind::Browser)) = label_of_tab(tab_id).as_deref().and_then(tab_of_label) else { return };
        // A user's private tab (#213) is never shared by a rule: only by the person, by hand.
        if !auto_share_allowed(tab_id) || self.is_shared(tab_id) || !self.settings.read().is_ok_and(|s| s.enabled) {
            return;
        }
        let Ok(wv) = self.webview(tab_id) else { return };
        let Some(url) = url_to_check(crate::webview_url::current_url(&wv), opened_with) else { return };
        if !self.auto_share.read().unwrap_or_else(std::sync::PoisonError::into_inner).matches(&url) {
            return;
        }
        lock(&self.shared_tabs).insert(tab_id.to_owned());
        lock(&self.auto_shared).insert(tab_id.to_owned());
        tracing::info!(tab = %tab_id, origin = %url.origin().ascii_serialization(), "devmcp: tab shared automatically by an origin rule");
        self.sync_capture();
        self.notify_resources_changed();
        self.emit(EVENT_TAB_SHARED, serde_json::json!({ "tabId": tab_id, "shared": true, "auto": true }));
        self.emit_status();
        self.sync_keep_active();
    }

    /// Install or remove the background service to match the settings (#160),
    /// off the async runtime (it may run `launchctl` / `systemctl`).
    fn sync_background(&self) {
        let settings = *self.settings.read().unwrap_or_else(std::sync::PoisonError::into_inner);
        let paths = self.paths.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(e) = background::sync(&settings, paths.as_ref()) {
                tracing::warn!(error = %e, "devmcp: background service");
            }
        });
    }

    /// A navigation of `tab_id` committed on `url` (#162). A tab an auto-share
    /// rule shared stays shared only while its origin still matches a rule:
    /// a page that sends it elsewhere must not carry the share along. A tab
    /// the person shared by hand is left alone.
    fn recheck_auto_shared(self: &Arc<Self>, tab_id: &str, url: &Url) {
        if !lock(&self.auto_shared).contains(tab_id) {
            return;
        }
        let by_person = lock(&self.person_shared).contains(tab_id);
        let keep = autoshare::keeps_share(&self.auto_share.read().unwrap_or_else(std::sync::PoisonError::into_inner), by_person, url);
        if keep {
            if by_person {
                lock(&self.auto_shared).remove(tab_id);
            }
            return;
        }
        lock(&self.auto_shared).remove(tab_id);
        lock(&self.shared_tabs).remove(tab_id);
        tracing::info!(tab = %tab_id, origin = %url.origin().ascii_serialization(), "devmcp: tab unshared, it left the origins of the auto-share rules");
        // The share is already gone above. The rest tells clients and needs the async
        // runtime, which the webview's page-load callback (the main thread) does not have.
        let st = Arc::clone(self);
        let tab_id = tab_id.to_owned();
        tauri::async_runtime::spawn(async move {
            st.sync_capture();
            st.notify_resources_changed();
            st.emit(EVENT_TAB_SHARED, serde_json::json!({ "tabId": tab_id, "shared": false, "auto": true }));
            st.emit_status();
            st.sync_keep_active();
        });
    }

    /// Start or stop the socket to match `enabled`, and tell connected clients
    /// their tool list may have changed.
    async fn apply_server(self: &Arc<Self>) {
        let enabled = self.settings.read().is_ok_and(|s| s.enabled);
        if enabled && self.paths.is_some() {
            // Tool output can now reach an external agent: mask the BYOK key values in it.
            // Done before taking the server lock: a pending keychain consent dialog must
            // not stall everything that locks the server. The socket still starts only
            // after the registration, because `McpServer::start` is below.
            crate::commands::secret::ensure_byok_literals().await;
        }
        let mut guard = self.server.lock().await;
        match (enabled, guard.is_some()) {
            (true, false) => {
                let Some(paths) = self.paths.clone() else {
                    *lock(&self.last_error) = Some("no data directory for the MCP socket".into());
                    return;
                };
                match McpServer::start(Arc::clone(self), paths, self.audit.clone()) {
                    Ok(s) => {
                        *guard = Some(s);
                        *lock(&self.listening) = true;
                        *lock(&self.last_error) = None;
                    }
                    Err(e) => {
                        tracing::error!(error = %e, "devmcp: could not start the MCP socket");
                        *lock(&self.last_error) = Some(e.to_string());
                    }
                }
            }
            (false, true) => {
                if let Some(s) = guard.take() {
                    s.stop();
                }
                *lock(&self.listening) = false;
                lock(&self.clients_cache).clear();
                // Everything goes but the history of tabs the drawer is
                // open on (it keeps working with Developer mode off).
                let watched = lock(&self.watched).clone();
                self.hub.clear_keeping_feed(|t| watched.contains(t));
            }
            (true, true) => {
                if let Some(s) = guard.as_ref() {
                    s.notify_tools_changed();
                }
            }
            (false, false) => {}
        }
    }

    /// What capture a tab should run: full on a tab an agent can reach or
    /// the DevTools drawer watches, errors-only on every other browser
    /// panel, none otherwise (Developer mode off, or a streaming surface out
    /// of scope). The drawer gets body previews whatever the agent's
    /// `network` group says; the agent still sees bodies only through that
    /// group.
    fn wanted_capture(&self, settings: &Settings, kind: TabKind, id: &str) -> Option<CaptureConfig> {
        let slow_api_ms = settings.slow_api_ms();
        // The drawer works with Developer mode off too: a local-only capture
        // (the MCP socket is closed then, and no agent log is kept).
        let watched = kind == TabKind::Browser && self.is_watched(id);
        if tab_reachable(settings, kind, self.is_shared(id), is_user_private_id(id)) {
            Some(CaptureConfig { bodies: settings.groups.network || watched, full: true, slow_api_ms })
        } else if watched {
            Some(CaptureConfig { bodies: true, full: true, slow_api_ms })
        } else if settings.enabled && kind == TabKind::Browser {
            Some(CaptureConfig { bodies: false, full: false, slow_api_ms })
        } else {
            None
        }
    }

    /// Make every tab's capture scripts match the settings (see
    /// [`Self::wanted_capture`]), and remove them from every other tab.
    fn sync_capture(&self) {
        let settings = *self.settings.read().unwrap_or_else(std::sync::PoisonError::into_inner);
        let tabs = self.tab_webviews();
        let live: HashSet<String> = tabs.iter().map(|(id, _, _)| id.clone()).collect();
        lock(&self.installed).retain(|id, _| live.contains(id));
        for (id, kind, wv) in tabs {
            let want = self.wanted_capture(&settings, kind, &id);
            let current = lock(&self.installed).get(&id).copied();
            match (want, current) {
                (Some(w), Some(c)) if w == c => {}
                (Some(w), _) => {
                    let capture = scripts::capture_source(&self.capture_key, &w);
                    match engine::install(&wv, &capture, scripts::AGENT_JS) {
                        Ok(()) => {
                            lock(&self.installed).insert(id.clone(), w);
                            if current.is_some() && !self.agent_reachable(&id) {
                                // No longer reachable: its agent log goes; its
                                // inbox and the user's feed stay.
                                self.hub.forget_log(&id);
                            }
                            // The current document gets the capture now; the
                            // user script covers every later one.
                            let wv2 = wv.clone();
                            let key = self.capture_key.clone();
                            tauri::async_runtime::spawn(async move {
                                if current.is_some() {
                                    let cfg = w.configure_json();
                                    let _ = engine::call_js(&wv2, engine::World::Page, scripts::CAPTURE_CONFIGURE_BODY.into(), vec![("key", key), ("cfg", cfg)], Duration::from_secs(3)).await;
                                } else {
                                    let _ = engine::call_js(&wv2, engine::World::Page, format!("{capture}\nreturn null;"), vec![], Duration::from_secs(3)).await;
                                }
                            });
                        }
                        Err(e) => tracing::debug!(tab = %id, error = %e, "devmcp: capture not installed"),
                    }
                }
                (None, Some(_)) => {
                    let _ = engine::uninstall(&wv);
                    lock(&self.installed).remove(&id);
                    self.hub.forget(&id);
                    lock(&self.errors_throttle).remove(&id);
                    let key = self.capture_key.clone();
                    tauri::async_runtime::spawn(async move {
                        let cfg = serde_json::json!({ "enabled": false }).to_string();
                        let _ = engine::call_js(&wv, engine::World::Page, scripts::CAPTURE_CONFIGURE_BODY.into(), vec![("key", key), ("cfg", cfg)], Duration::from_secs(3)).await;
                    });
                }
                (None, None) => {}
            }
        }
    }

    /// Tell connected MCP clients the resource list (one Error Inbox per
    /// reachable tab) may have changed.
    fn notify_resources_changed(&self) {
        if let Ok(guard) = self.server.try_lock() {
            if let Some(s) = guard.as_ref() {
                s.notify_resources_changed();
            }
        }
    }

    /// Send `devtools:errors` for a tab now (with `latest`, or the newest group).
    fn emit_errors(&self, tab_id: &str, latest: Option<ErrorGroup>) {
        let latest = latest.or_else(|| self.hub.errors.list(tab_id, 0).groups.into_iter().next());
        let Some(latest) = latest else { return };
        let (total, unseen) = self.hub.errors.counts(tab_id);
        self.emit(EVENT_ERRORS, ErrorsEvent { tab_id: tab_id.to_owned(), total, unseen, latest });
    }
}

/// `devtools:errors` payload.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorsEvent {
    pub tab_id: String,
    pub total: usize,
    pub unseen: usize,
    pub latest: ErrorGroup,
}

/// `devtools:activity` payload.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub tab_id: String,
    #[serde(flatten)]
    pub activity: astral_mcp::feed::Activity,
}

/// `devtools_network_list` result.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkList {
    pub requests: Vec<astral_mcp::feed::NetRequest>,
    pub last_seq: u64,
}

/// `devtools_console_list` result.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleList {
    pub entries: Vec<astral_mcp::feed::FeedConsoleEntry>,
    pub last_seq: u64,
}

/// `devtools_perf_list` result.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfList {
    pub records: Vec<astral_mcp::perf::PerfRecord>,
    pub last_seq: u64,
}

/// `devtools_errors_summary` result.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorsSummary {
    pub tabs: Vec<astral_mcp::errors::TabErrorSummary>,
}

/// The throttle decision for one `devtools:errors`: send now, or schedule a
/// trailing send after the returned delay (`None`: one is already scheduled).
fn throttle_errors(
    state: &mut HashMap<String, (std::time::Instant, Option<ErrorGroup>)>,
    tab_id: &str,
    latest: ErrorGroup,
    now: std::time::Instant,
) -> Result<(), Option<Duration>> {
    match state.get_mut(tab_id) {
        Some((last, pending)) if now.duration_since(*last) < ERRORS_EVENT_EVERY => {
            let scheduled = pending.is_some();
            *pending = Some(latest);
            if scheduled {
                Err(None)
            } else {
                Err(Some(ERRORS_EVENT_EVERY.saturating_sub(now.duration_since(*last))))
            }
        }
        _ => {
            state.insert(tab_id.to_owned(), (now, None));
            Ok(())
        }
    }
}

/// Where the bridge is, and whether that path is fit to write into a client's
/// config.
#[derive(Debug, Clone, Default)]
pub struct ResolvedBridge {
    pub path: Option<PathBuf>,
    pub warning: Option<String>,
    /// The warning means a client config must not be written with this path.
    pub blocking: bool,
}

const BRIDGE_NAME: &str = if cfg!(windows) { "astral-mcp.exe" } else { "astral-mcp" };

/// The `astral-mcp` bridge next to the running executable — the bundled
/// sidecar in an installed build, `target/<profile>/astral-mcp` in dev.
#[must_use]
pub fn resolve_bridge() -> ResolvedBridge {
    let Some(exe) = std::env::current_exe().ok().map(|e| e.canonicalize().unwrap_or(e)) else {
        return ResolvedBridge { warning: Some("cannot locate Astral's own executable".into()), blocking: true, ..Default::default() };
    };
    let Some(dir) = exe.parent() else {
        return ResolvedBridge::default();
    };
    let candidate = dir.join(BRIDGE_NAME);
    if !candidate.is_file() {
        let hint = if cfg!(debug_assertions) {
            " In development, run `cargo build -p astral-mcp` (cargo tauri dev does it through beforeDevCommand)."
        } else {
            " This installation is missing its bundled bridge; reinstall Astral."
        };
        return ResolvedBridge {
            warning: Some(format!("{BRIDGE_NAME} was not found next to Astral ({}).{hint}", dir.display())),
            blocking: true,
            ..Default::default()
        };
    }
    stable_bridge(candidate)
}

/// Paths that are real but change between launches cannot go into a config.
fn stable_bridge(candidate: PathBuf) -> ResolvedBridge {
    let shown = candidate.display().to_string();
    // Gatekeeper's App Translocation runs a quarantined app from a random
    // read-only path until the user moves it; that path dies with the launch.
    if shown.contains("/AppTranslocation/") {
        return ResolvedBridge {
            path: Some(candidate),
            warning: Some("Astral is running from a temporary (translocated) location. Move Astral.app to Applications and reopen it before connecting an MCP client.".into()),
            blocking: true,
        };
    }
    // An AppImage is mounted at a new /tmp/.mount_* path on every launch, so
    // the bridge is copied to a stable place first.
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        return match copy_out_of_appimage(&candidate) {
            Ok(stable) => ResolvedBridge { path: Some(stable), warning: None, blocking: false },
            Err(e) => ResolvedBridge {
                path: Some(candidate),
                warning: Some(format!("could not copy the bridge out of the AppImage ({e}); its path changes on every launch")),
                blocking: true,
            },
        };
    }
    ResolvedBridge { path: Some(candidate), warning: None, blocking: false }
}

#[cfg(target_os = "linux")]
fn copy_out_of_appimage(from: &std::path::Path) -> Result<PathBuf, String> {
    use std::os::unix::fs::PermissionsExt as _;
    let dest_dir = dirs::data_dir().ok_or("no data directory")?.join("astral").join("bin");
    let dest = dest_dir.join(BRIDGE_NAME);
    let bytes = std::fs::read(from).map_err(|e| e.to_string())?;
    if std::fs::read(&dest).ok().as_deref() != Some(bytes.as_slice()) {
        std::fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;
        let tmp = dest_dir.join(format!(".{BRIDGE_NAME}.tmp-{}", std::process::id()));
        std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
    }
    Ok(dest)
}

/// What `devmcp_status` returns (camelCase on the wire).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevMcpStatus {
    pub settings: Settings,
    pub listening: bool,
    pub platform_supported: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub socket_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audit_log_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bridge_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bridge_warning: Option<String>,
    pub connect_command: String,
    pub clients: Vec<ClientInfo>,
    pub shared_tabs: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

// ── Host ─────────────────────────────────────────────────────────────────────

impl Host for DevMcp {
    fn settings(&self) -> Settings {
        *self.settings.read().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn agent_files_outdated(&self, client_name: &str) -> bool {
        agent_files::outdated_for_client(client_name)
    }

    fn action_cues(&self) -> Option<astral_mcp::policy::CueConfig> {
        self.settings().action_cues.config()
    }

    fn hub(&self) -> &DevHub {
        &self.hub
    }

    async fn list_tabs(&self) -> Vec<TabInfo> {
        let tabs = self.tab_webviews();
        let mut out = Vec::with_capacity(tabs.len());
        for (id, kind, wv) in tabs {
            let url = crate::webview_url::current_url_string(&wv);
            let title = engine::title(&wv).await.unwrap_or_default();
            let active = if id.starts_with(WINDOW_PREFIX) {
                true
            } else {
                panel_shown(&wv)
            };
            out.push(TabInfo {
                shared: self.is_shared(&id),
                title: astral_mcp::capture::clean_text(&title, 200, false),
                profile: crate::commands::browser_profile::profile_of(&id),
                window: crate::tabwin::window_of(&id),
                id,
                url,
                kind,
                active,
            });
        }
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    async fn call_isolated(&self, tab_id: &str, op: &str, args_json: String, timeout: Duration) -> Result<String, String> {
        let wv = self.webview(tab_id)?;
        engine::call_js(&wv, engine::World::Isolated, scripts::call_body_for(op), vec![("op", op.to_owned()), ("args", args_json)], timeout)
            .await?
            .ok_or_else(|| "the page returned nothing".to_owned())
    }

    async fn drain_page(&self, tab_id: &str) -> Result<Option<String>, String> {
        let wv = self.webview(tab_id)?;
        engine::call_js(&wv, engine::World::Page, scripts::CAPTURE_DRAIN_BODY.into(), vec![("key", self.capture_key.clone())], Duration::from_secs(3)).await
    }

    async fn page_fetch(&self, tab_id: &str, req: String, timeout: Duration) -> Result<String, String> {
        let wv = self.webview(tab_id)?;
        engine::call_js(&wv, engine::World::Page, scripts::CAPTURE_FETCH_BODY.into(), vec![("key", self.capture_key.clone()), ("req", req)], timeout)
            .await?
            .ok_or_else(|| "the page returned nothing".to_owned())
    }

    /// The page-world capture's streams: WebSockets, EventSource, streamed
    /// fetches (#161). The page hook only: a socket opened in a Worker is not
    /// seen on the WebKit engines (the DevTools protocol of astral-test with
    /// Chrome does see it).
    async fn page_streams(&self, tab_id: &str, req: String, timeout: Duration) -> Result<String, String> {
        let wv = self.webview(tab_id)?;
        engine::call_js(&wv, engine::World::Page, scripts::CAPTURE_STREAMS_BODY.into(), vec![("key", self.capture_key.clone()), ("req", req)], timeout)
            .await?
            .ok_or_else(|| "the page returned nothing".to_owned())
    }

    async fn navigate(&self, tab_id: &str, action: NavAction) -> Result<(), String> {
        let wv = self.webview(tab_id)?;
        match action {
            NavAction::Url(url) => {
                if crate::commands::streaming_app::is_mounted_service_tab(tab_id) || tab_id.starts_with(WINDOW_PREFIX) {
                    return Err("navigate is not available on streaming tabs".into());
                }
                wv.navigate(url).map_err(|e| format!("navigate: {e}"))
            }
            NavAction::Back => engine::history(&wv, engine::History::Back).await,
            NavAction::Forward => engine::history(&wv, engine::History::Forward).await,
            NavAction::Reload => engine::history(&wv, engine::History::Reload).await,
            NavAction::HardReload => crate::commands::browser_site_data::hard_reload_webview(&wv).await,
        }
    }

    async fn open_tab(&self, url: Url) -> Result<String, String> {
        self.open_tab_as(url, None, &OpenTabRequest::default()).await
    }

    async fn open_tab_with(&self, url: Url, req: OpenTabRequest) -> Result<String, String> {
        self.open_tab_as(url, None, &req).await
    }

    async fn activate_tab(&self, tab_id: &str) -> Result<(), String> {
        let wv = self.webview(tab_id)?;
        // In a window of its own: show it there and raise that window, without
        // taking the focus from another app (#165).
        if crate::tabwin::in_own_window(tab_id) {
            return crate::tabwin::activate(&self.app, tab_id).await;
        }
        self.emit(EVENT_ACTIVATE_TAB, serde_json::json!({ "tabId": tab_id }));
        // The panel moves on the next frame of the main window; give it a moment so
        // `list_tabs` right after reads `active: true`. Not an error when it does not
        // show (another sheet may be covering the canvas): the agent can look.
        for _ in 0..15 {
            if panel_shown(&wv) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Ok(())
    }

    async fn close_tab(&self, tab_id: &str) -> Result<(), String> {
        let label = label_of_tab(tab_id).ok_or_else(|| format!("tab {tab_id} does not exist or is not shared with AI"))?;
        self.webview(tab_id)?;
        // An agent window has no canvas panel to ask: close the tab itself. A detached panel is
        // still a canvas panel (hidden), and the canvas closes it.
        if crate::tabwin::kind_of_tab(tab_id) == Some(crate::tabwin::WinKind::Agent) {
            crate::commands::browser::browser_tab_close(self.app.clone(), tab_id.to_owned()).await?;
        } else {
            self.emit(EVENT_CLOSE_TAB, serde_json::json!({ "tabId": tab_id }));
        }
        for _ in 0..50 {
            if self.app.get_webview(&label).is_none() {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Err(format!("Astral did not close tab {tab_id} within 5 s (the window may be busy)"))
    }

    fn opened_by_agent(&self, tab_id: &str) -> bool {
        lock(&self.agent_tabs).contains(tab_id)
    }

    fn shared_by_person(&self, tab_id: &str) -> bool {
        self.is_shared(tab_id) && lock(&self.person_shared).contains(tab_id)
    }

    async fn screenshot(&self, tab_id: &str, full_page: bool) -> Result<Vec<u8>, String> {
        let wv = self.webview(tab_id)?;
        let height = if full_page {
            let raw = engine::call_js(
                &wv,
                engine::World::Isolated,
                "return String(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));".into(),
                vec![],
                Duration::from_secs(3),
            )
            .await?;
            raw.and_then(|s| s.parse::<f64>().ok()).filter(|h| h.is_finite() && *h > 0.0).map(|h| h.min(16_384.0))
        } else {
            None
        };
        engine::snapshot(&wv, height).await
    }

    async fn screenshot_region(&self, tab_id: &str, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
        let wv = self.webview(tab_id)?;
        engine::snapshot_region(&wv, region, scale).await
    }

    /// The user's DevTools drawer for this tab, from the app window's own
    /// snapshot, cropped to the drawer's rectangle (see [`drawer_probe`]).
    async fn screenshot_devtools_drawer(&self, tab_id: &str) -> Result<astral_mcp::server::DrawerPicture, String> {
        if tab_of_label(&label_of_tab(tab_id).unwrap_or_default()).is_none_or(|(_, k)| k != TabKind::Browser) {
            return Err("the DevTools drawer exists only for browser tabs".into());
        }
        let main = self.app.get_webview(MAIN_WINDOW).ok_or("Astral's window is not available")?;
        let before = drawer_probe(&main, tab_id).await?;
        let png = engine::snapshot_region(&main, before.region, 1.0).await?;
        // The user, or a page timer in the shell, may have moved or switched it meanwhile.
        let after = drawer_probe(&main, tab_id).await?;
        if after != before {
            return Err("the DevTools drawer changed while it was photographed: try again".into());
        }
        Ok(astral_mcp::server::DrawerPicture { png, view: before.view })
    }

    /// The app's engines (WKWebView, WebView2, WebKitGTK) resize the tab's
    /// panel to the viewport's CSS size; DPR, touch and the user agent stay
    /// the system's and are reported `notEmulated` (#39).
    async fn set_viewport(&self, tab_id: &str, viewport: Option<&astral_mcp::layout::Viewport>) -> Result<astral_mcp::layout::Emulation, String> {
        let wv = self.webview(tab_id)?;
        if tab_id.starts_with(WINDOW_PREFIX) || crate::commands::streaming_app::is_mounted_service_tab(tab_id) {
            return Err("viewports apply to browser tabs, not streaming ones".into());
        }
        let Some(vp) = viewport else {
            let viewport_width = page_width(&wv).await;
            let restored = crate::commands::browser::set_viewport_override(&self.app, tab_id, None)?;
            // Return once the page has its own size back: the resize is
            // asynchronous (on WebKitGTK the allocation lands on a later
            // frame), and the next call may measure or screenshot the page.
            if let (Some(from), Some(resize)) = (viewport_width, restored) {
                if resize.changes_width() {
                    let read = || async {
                        if self.webview(tab_id).is_err() {
                            return WidthRead::Gone;
                        }
                        page_width(&wv).await.map_or(WidthRead::Unknown, WidthRead::Width)
                    };
                    let _ = width_changed_from(from, VIEWPORT_RESTORE_TIMEOUT, Duration::from_millis(50), read).await;
                }
            }
            use astral_mcp::layout::{Applied, Emulation};
            return Ok(Emulation {
                size: Applied::Resized,
                dpr: Applied::NotEmulated,
                touch: Applied::NotEmulated,
                user_agent: None,
                measured: None,
                notes: vec!["the panel is back to the size Astral's layout gives it".into()],
            });
        };
        let _ = crate::commands::browser::set_viewport_override(&self.app, tab_id, Some((f64::from(vp.width), f64::from(vp.height))))?;
        tokio::time::sleep(Duration::from_millis(300)).await;
        let mut e = astral_mcp::layout::Emulation::resized(vp);
        e.notes.push("Astral resized the tab's panel to the viewport's CSS size; its device pixel ratio, touch input and user agent are the system's (not emulated)".into());
        if let Ok(Some(raw)) = engine::call_js(&wv, engine::World::Isolated, astral_mcp::layout::MEASURE_BODY.into(), vec![], Duration::from_secs(3)).await {
            e.measured = serde_json::from_str::<serde_json::Value>(&raw).ok().as_ref().and_then(astral_mcp::layout::Measured::of);
        }
        Ok(e)
    }

    async fn page_state(&self, tab_id: &str) -> Result<PageState, String> {
        let wv = self.webview(tab_id)?;
        let (url, loading) = engine::page_state(&wv).await?;
        Ok(PageState { url, loading })
    }

    async fn native_input(&self, tab_id: &str, input: NativeInput) -> Result<NativeReport, String> {
        let wv = self.webview(tab_id)?;
        engine::native_input(&wv, input).await
    }

    fn on_client(&self, event: ClientEvent) {
        if let Ok(guard) = self.server.try_lock() {
            if let Some(s) = guard.as_ref() {
                *lock(&self.clients_cache) = s.clients();
            }
        }
        tracing::info!(session = event.session_id, state = event.state, client = ?event.client_name, "devmcp: MCP client");
        if event.state == "connected" {
            crate::reports::mcp_client_connected(event.session_id, event.client_name.clone());
        }
        self.emit(EVENT_CLIENT, event);
        self.emit_status();
        // The client list read here can be one change behind; look again shortly.
        if let Ok(st) = state() {
            st.sync_keep_active();
            let st = Arc::clone(st);
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(500)).await;
                st.sync_keep_active();
            });
        }
    }

    fn on_activity(&self, event: Activity) {
        self.emit(EVENT_ACTIVITY, event);
    }

    /// Shown by the app outside the page (the in-page cue is optional, this is not).
    fn on_upload(&self, event: astral_mcp::server::UploadNotice) {
        tracing::info!(session = event.session_id, tab = %event.tab_id, origin = %event.origin, files = event.files.len(), bytes = event.bytes, "devmcp: an upload is going into a page");
        self.emit(EVENT_UPLOAD, event);
    }

    /// Shown by the app outside the page, like an upload: the agent's message is not hidden in the page.
    fn on_stream_send(&self, event: astral_mcp::server::StreamSendNotice) {
        tracing::info!(session = event.session_id, tab = %event.tab_id, origin = %event.origin, stream = %event.stream_id, kind = event.kind, size = event.size, "devmcp: an agent is sending on a page's WebSocket");
        self.emit(EVENT_STREAM_SEND, event);
    }

    fn on_tool_call(&self, call: astral_mcp::server::ToolCall) {
        crate::reports::mcp_tool_call(&call);
    }

    fn on_session_end(&self, end: astral_mcp::server::SessionEnd) {
        crate::reports::mcp_session_end(&end);
    }

    /// The agent's log is kept only for tabs an agent can reach — not for a
    /// tab running the full capture only because the drawer watches it.
    fn capture_full(&self, tab_id: &str) -> bool {
        lock(&self.installed).get(tab_id).is_none_or(|c| c.full) && self.agent_reachable(tab_id)
    }

    fn feed_full(&self, tab_id: &str) -> bool {
        lock(&self.installed).get(tab_id).is_some_and(|c| c.full)
    }

    fn capture_bodies(&self, tab_id: &str) -> bool {
        lock(&self.installed).get(tab_id).is_none_or(|c| c.bodies)
    }

    fn on_feed(&self, tab_id: &str, activity: astral_mcp::feed::Activity) {
        remember_recents(&activity.requests);
        if self.is_watched(tab_id) {
            self.emit(EVENT_DEVTOOLS_ACTIVITY, ActivityEvent { tab_id: tab_id.to_owned(), activity });
        }
    }

    async fn fetch_dev_resource(&self, url: Url, max_bytes: usize) -> Result<Vec<u8>, String> {
        fetch_local(url, max_bytes).await
    }

    async fn local_services(&self, req: astral_mcp::services::ServicesRequest) -> Result<astral_mcp::services::ServicesSnapshot, String> {
        if !developer_mode_on() {
            return Err("Developer mode is off".to_owned());
        }
        Ok(crate::localsvc::scan_request(&req).await)
    }

    async fn http_request(&self, req: astral_mcp::requests::plan::HttpRequest) -> Result<Vec<astral_mcp::requests::plan::HttpSample>, String> {
        if !developer_mode_on() {
            return Err("Developer mode is off".to_owned());
        }
        crate::apireq::send(req).await
    }

    async fn confirm_request(&self, notice: astral_mcp::requests::plan::ConfirmNotice) -> bool {
        crate::apireq::confirm(&self.app, &notice).await
    }

    /// A relevant Local services listener on `port` that runs from a project
    /// the user added (never an MCP client's declared roots, which could
    /// name any folder). Uses the shared, two-second scan cache.
    async fn loopback_port_trusted(&self, port: u16) -> bool {
        if !developer_mode_on() {
            return false;
        }
        let roots = saved_tests::user_projects();
        if roots.is_empty() {
            return false;
        }
        let snap = crate::localsvc::scan(astral_mcp::services::ScanOptions::default()).await;
        astral_mcp::services::project_owns_port(&snap, port, &roots)
    }

    fn test_runs_dir(&self) -> Option<PathBuf> {
        test_runs_dir()
    }

    fn tests_dir(&self) -> Option<PathBuf> {
        saved_tests::tests_dir()
    }

    fn user_projects(&self) -> Vec<PathBuf> {
        saved_tests::user_projects()
    }

    /// The folders the user allowed for `upload` in Settings (#151).
    fn upload_folders(&self) -> Vec<astral_mcp::upload::AllowedRoot> {
        saved_tests::upload_roots()
    }

    /// Only the approval store counts here, never a test's own header.
    fn read_only_trust(&self) -> astral_mcp::approvals::ReadOnlyTrust {
        saved_tests::read_only_trust()
    }

    fn secret_get(&self, key: &str) -> Result<Option<String>, String> {
        saved_tests::host_secret_get(key)
    }

    fn on_test_progress(&self, event: astral_mcp::savedexec::TestProgress) {
        self.emit(saved_tests::EVENT_PROGRESS, event);
    }

    fn on_test_finished(&self, event: astral_mcp::savedexec::TestFinished) {
        self.emit(saved_tests::EVENT_FINISHED, event);
    }

    fn on_test_open(&self, event: astral_mcp::savedexec::TestOpen) {
        self.emit(saved_tests::EVENT_OPEN, event);
    }

    fn on_collection_progress(&self, event: astral_mcp::collections::CollectionRun) {
        self.emit(saved_tests::EVENT_COLLECTION, event);
    }

    fn show_devtools(&self, event: astral_mcp::ui::DevtoolsShow) -> Result<(), String> {
        self.app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_DEVTOOLS_SHOW, event).map_err(|e| format!("could not reach Astral's window: {e}"))
    }

    async fn encode_video(&self, frames: Vec<(PathBuf, u64)>, out: PathBuf) -> Result<(), String> {
        tokio::task::spawn_blocking(move || video::encode_mp4(&frames, &out)).await.map_err(|e| e.to_string())?
    }

    fn on_errors(&self, tab_id: &str, changed: &[ErrorGroup]) {
        let Some(latest) = changed.last().cloned() else { return };
        // Agents: only reachable tabs, only kinds their groups allow (checked
        // by `notify_errors`).
        if let Some((_, kind)) = label_of_tab(tab_id).as_deref().and_then(tab_of_label) {
            if let Ok(guard) = self.server.try_lock() {
                if let Some(s) = guard.as_ref() {
                    s.notify_errors(tab_id, TabFacts { kind, shared: self.is_shared(tab_id), private: is_user_private_id(tab_id) }, changed);
                }
            }
        }
        // The UI: throttled per tab, trailing edge kept.
        let decision = throttle_errors(&mut lock(&self.errors_throttle), tab_id, latest.clone(), std::time::Instant::now());
        match decision {
            Ok(()) => self.emit_errors(tab_id, Some(latest)),
            Err(Some(wait)) => {
                let tab = tab_id.to_owned();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(wait).await;
                    let Ok(st) = state() else { return };
                    let pending = lock(&st.errors_throttle).get_mut(&tab).and_then(|(last, p)| {
                        *last = std::time::Instant::now();
                        p.take()
                    });
                    if pending.is_some() {
                        st.emit_errors(&tab, pending);
                    }
                });
            }
            Err(None) => {}
        }
    }
}

impl InProcessHost for DevMcp {
    async fn open_tab_for(&self, caller: &Caller, url: Url) -> Result<String, String> {
        self.open_tab_as(url, Some(caller), &OpenTabRequest::default()).await
    }
}

/// GET a local dev-server URL for source maps: no redirects (one to another
/// host would bypass the locality check), 2 s timeout, capped body.
async fn fetch_local(url: Url, max_bytes: usize) -> Result<Vec<u8>, String> {
    if !astral_mcp::sourcemaps::is_local_dev_url(&url) {
        return Err("not a local URL".into());
    }
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(astral_mcp::sourcemaps::FETCH_TIMEOUT)
                .no_proxy()
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)?;
    let mut resp = client.get(url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    if resp.content_length().is_some_and(|n| n > max_bytes as u64) {
        return Err("too large".into());
    }
    let mut out = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
        if out.len() + chunk.len() > max_bytes {
            return Err("too large".into());
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

// ── Lifecycle hooks ──────────────────────────────────────────────────────────

/// Called once from `setup`. Loads settings, starts the socket if Developer
/// mode was left on, and starts the drain ticker.
pub fn init(app: &AppHandle) {
    let settings_path = settings_path();
    let settings = load_settings(settings_path.as_ref());
    let auto_share_path = dirs::data_dir().map(|d| d.join("astral").join("devmcp-autoshare.json"));
    let paths = DevPaths::default_location();
    let audit = dirs::data_dir().map(|d| AuditLog::new(d.join("astral").join("devmcp-audit.log")));
    let capture_key = match astral_mcp::transport::new_token() {
        Ok(t) => format!("__astral_dev_{}", &t[..16]),
        Err(_) => "__astral_dev_capture".to_owned(),
    };
    let st = Arc::new(DevMcp {
        app: app.clone(),
        settings: RwLock::new(settings),
        shared_tabs: Mutex::new(HashSet::new()),
        watched: Mutex::new(HashSet::new()),
        hub: DevHub::new(),
        capture_key,
        installed: Mutex::new(HashMap::new()),
        errors_throttle: Mutex::new(HashMap::new()),
        pending_opens: Mutex::new(HashMap::new()),
        agent_tabs: Mutex::new(HashSet::new()),
        person_shared: Mutex::new(HashSet::new()),
        auto_shared: Mutex::new(HashSet::new()),
        kept_active: Mutex::new(HashSet::new()),
        auto_share: RwLock::new(load_auto_share(auto_share_path.as_ref())),
        auto_share_path,
        drain_wake: tokio::sync::Notify::new(),
        server: tokio::sync::Mutex::new(None),
        listening: Mutex::new(false),
        clients_cache: Mutex::new(Vec::new()),
        last_error: Mutex::new(None),
        paths,
        audit,
        settings_path,
        in_process: OnceLock::new(),
        chat_clients: Mutex::new(Vec::new()),
    });
    // The chat's tools hold the host (`st`) for the life of the app, like
    // `STATE` does: no socket, no Developer mode needed.
    let _ = st.in_process.set(InProcess::new(Arc::clone(&st), st.audit.clone()));
    if STATE.set(Arc::clone(&st)).is_err() {
        return;
    }
    saved_tests::prune_on_startup();
    // The background service follows the settings: installed (once; a running
    // service is left alone) or removed after a change made while Astral was closed.
    st.sync_background();
    if settings.enabled {
        let s = Arc::clone(&st);
        tauri::async_runtime::spawn(async move { s.apply_server().await });
    } else if let Some(paths) = &st.paths {
        // Developer mode is off: a token left by a crash must not tell a bridge
        // that it may open Astral, nor keep an old grant alive.
        astral_mcp::transport::cleanup(paths);
    }
    // The ticker: keeps page buffers small and lets captured activity survive
    // navigations — every 250 ms for tabs the DevTools drawer watches, every
    // 2 s for the rest. Idle (one settings read) while Developer mode is off.
    tauri::async_runtime::spawn(async move {
        let mut tick: u32 = 0;
        loop {
            // Parked (no timer at all) while Developer mode is off and no tab
            // is watched; `drain_wake` is signalled by whatever changes that.
            // A permit stored before this point makes `notified()` return
            // at once, so a wake is never lost.
            let enabled = Host::settings(&*st).enabled;
            if !enabled && lock(&st.watched).is_empty() {
                st.drain_wake.notified().await;
                continue;
            }
            tokio::time::sleep(DRAIN_WATCHED_EVERY).await;
            tick = tick.wrapping_add(1);
            let everyone = enabled && tick.is_multiple_of(DRAIN_OTHERS_EVERY_TICKS);
            let ids: Vec<String> = lock(&st.installed).keys().filter(|id| everyone || st.is_watched(id)).cloned().collect();
            for id in ids {
                server::refresh_capture(&*st, &id).await;
            }
        }
    });
}

/// Called when Astral quits, so no socket outlives the app. The token and its
/// epoch stay (#159): a bridge that is still running reconnects to the next
/// start with the grant it holds, and the token file existing is how a bridge
/// knows Developer mode was on and may open Astral for an agent. Stop and
/// turning Developer mode off are what revoke it.
pub fn shutdown() {
    if let Some(st) = STATE.get() {
        if let Some(paths) = &st.paths {
            astral_mcp::transport::cleanup_socket(paths);
        }
    }
}

/// The address an auto-share rule is checked against for a new tab: what the
/// webview reports, or, while WebKit has none yet (it is nil right after
/// creation, #188), the address the tab was opened with.
fn url_to_check(current: Option<Url>, opened_with: Option<&Url>) -> Option<Url> {
    current.or_else(|| opened_with.cloned())
}

/// A tab webview was just created (`browser_tab_open`, `streaming_app_mount`,
/// a streaming window). Resolves an agent's pending `open_tab` and installs
/// the capture if the tab is reachable.
pub fn tab_created(tab_id: &str, opened_with: Option<&Url>) {
    let Ok(st) = state() else { return };
    if let Some(tx) = lock(&st.pending_opens).remove(tab_id) {
        let _ = tx.send(());
    }
    if st.settings.read().is_ok_and(|s| s.enabled) || !lock(&st.watched).is_empty() {
        st.sync_capture();
    }
    st.auto_share_new_tab(tab_id, opened_with);
}

/// A navigation of a browser tab committed (`PageLoadEvent::Started`, and
/// `Finished` for the address after redirects): unshare a tab an auto-share
/// rule shared when its new origin no longer matches one (#162).
pub fn page_committed(tab_id: &str, url: &Url) {
    let Ok(st) = state() else { return };
    st.recheck_auto_shared(tab_id, url);
}

/// A navigation started in a tab (`PageLoadEvent::Started`): drain it now,
/// while the old document — and what it captured since the last drain — is
/// still there.
pub fn page_load_started(tab_id: &str) {
    let Ok(st) = state() else { return };
    if !lock(&st.installed).contains_key(tab_id) {
        return;
    }
    let st = Arc::clone(st);
    let tab = tab_id.to_owned();
    tauri::async_runtime::spawn(async move { server::refresh_capture(&*st, &tab).await });
}

/// Can an AI agent reach this tab right now? True when Developer mode lets MCP
/// clients reach it (on, and the tab shared or in scope) **or** when Astral's
/// own chat holds it (Browse mode bound it to a grant), which works with
/// Developer mode off. The password manager refuses such tabs. Before
/// Developer mode is initialised nothing is reachable.
#[must_use]
pub fn tab_reachable_by_agent(tab_id: &str) -> bool {
    state().is_ok_and(|st| crate::passwords::agent_reach(st.agent_reachable(tab_id), st.in_process.get().is_some_and(|ip| ip.holds_tab(tab_id))))
}

/// Where the drawer is and what it shows, as the app shell reports it.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct DrawerProbe {
    pub region: astral_mcp::shots::Region,
    pub view: String,
}

/// Runs in the app shell (the main webview). Finds the one
/// `[data-devtools-drawer=<tab>]` section and answers its rectangle in the
/// window's CSS px and the selected view, or says why not: absent, too small,
/// not wholly inside the window, or covered by anything that is not the
/// drawer (a menu, a dialog, a toast), tested at five points. Only that
/// rectangle is ever photographed: never the chat, never another panel.
pub(crate) const DRAWER_PROBE_BODY: &str = r#"
const all = Array.from(document.querySelectorAll('[data-devtools-drawer]')).filter((e) => e.getAttribute('data-devtools-drawer') === tab);
if (all.length !== 1) return JSON.stringify({ ok: false, error: 'the DevTools drawer is not open for this tab: open it with devtools_show' });
const el = all[0];
const r = el.getBoundingClientRect();
if (r.width < 40 || r.height < 40) return JSON.stringify({ ok: false, error: 'the DevTools drawer is too small to photograph' });
if (r.left < 0 || r.top < 0 || r.right > window.innerWidth + 0.5 || r.bottom > window.innerHeight + 0.5) return JSON.stringify({ ok: false, error: 'the DevTools drawer is not wholly inside the window' });
for (const [fx, fy] of [[0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95], [0.5, 0.5]]) {
  const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
  if (!hit || !el.contains(hit)) return JSON.stringify({ ok: false, error: 'something covers the DevTools drawer (a menu or a dialog): close it first' });
}
const sel = el.querySelector('[role="tab"][aria-selected="true"]');
const id = sel ? sel.id || '' : '';
const at = id.lastIndexOf('-tab-');
return JSON.stringify({ ok: true, x: r.left, y: r.top, w: r.width, h: r.height, view: at < 0 ? '' : id.slice(at + 5) });
"#;

pub(crate) async fn drawer_probe(main: &tauri::Webview, tab_id: &str) -> Result<DrawerProbe, String> {
    let raw = engine::call_js(main, engine::World::Page, DRAWER_PROBE_BODY.into(), vec![("tab", tab_id.to_owned())], Duration::from_secs(3))
        .await?
        .ok_or("Astral's window returned nothing")?;
    parse_drawer_probe(&raw)
}

pub(crate) fn parse_drawer_probe(raw: &str) -> Result<DrawerProbe, String> {
    let v: serde_json::Value = serde_json::from_str(raw).map_err(|_| "Astral's window answered something unexpected".to_owned())?;
    if v.get("ok").and_then(serde_json::Value::as_bool) != Some(true) {
        let why = v.get("error").and_then(serde_json::Value::as_str).unwrap_or("the DevTools drawer cannot be photographed");
        return Err(astral_mcp::capture::clean_text(why, 200, false));
    }
    let n = |k: &str| v.get(k).and_then(serde_json::Value::as_f64).filter(|x| x.is_finite()).ok_or_else(|| "Astral's window gave no drawer size".to_owned());
    let region = astral_mcp::shots::Region { x: n("x")?, y: n("y")?, w: n("w")?, h: n("h")? };
    let view = v.get("view").and_then(serde_json::Value::as_str).unwrap_or_default();
    if !matches!(view, "issues" | "network" | "console" | "perf") {
        return Err("the DevTools drawer shows a view this build does not capture".into());
    }
    if region.w > 8192.0 || region.h > 8192.0 {
        return Err("the DevTools drawer is larger than the capture limit".into());
    }
    Ok(DrawerProbe { region, view: view.to_owned() })
}

/// A page in `tab_id` opened a popup window (`window.open`, a sign-in). The
/// popup is a native window, not a tab: no id, not drivable. Record it, origin
/// only, so an agent that reaches the opener is told and does not mistake the
/// popup or the document change for a new tab id. Nothing is recorded for a
/// tab no agent reaches.
pub fn popup_opened(tab_id: &str, url: &str) {
    let Ok(st) = state() else { return };
    if st.agent_reachable(tab_id) {
        st.hub.note_popup(tab_id, url);
    }
}

/// A private tab of the user (ephemeral profile; not an agent's or the chat's,
/// whose test data is theirs to keep) closed: its page addresses leave the
/// in-memory perf histories too (#213). Call before the profile is forgotten.
pub fn private_tab_closing(tab_id: &str) {
    if !is_user_private(tab_id, crate::commands::browser_profile::known_profile_of(tab_id).as_ref()) {
        return;
    }
    if let Ok(st) = state() {
        st.hub.forget_private(tab_id);
    }
}

fn is_user_private(tab_id: &str, profile: Option<&TabProfile>) -> bool {
    astral_mcp::policy::is_user_private_tab(tab_id, profile == Some(&TabProfile::Ephemeral))
}

/// May an origin rule share this tab? Not Astral's chat tabs, and never a user's private tab (#213).
fn auto_share_allowed(tab_id: &str) -> bool {
    !tab_id.starts_with("panel-chat-") && !is_user_private_id(tab_id)
}

fn is_user_private_id(tab_id: &str) -> bool {
    is_user_private(tab_id, crate::commands::browser_profile::known_profile_of(tab_id).as_ref())
}

/// A tab is gone: drop its buffers, its share flag and its install record.
pub fn tab_closed(tab_id: &str) {
    let Ok(st) = state() else { return };
    if let Some(ip) = st.in_process.get() {
        ip.tab_closed(tab_id);
    }
    lock(&st.watched).remove(tab_id);
    lock(&st.agent_tabs).remove(tab_id);
    lock(&st.person_shared).remove(tab_id);
    lock(&st.auto_shared).remove(tab_id);
    lock(&st.kept_active).remove(tab_id);
    if st.is_shared(tab_id) {
        // So list_tabs can say a shared tab is gone and a new one is not shared.
        st.hub.note_shared_closed(tab_id);
    }
    st.hub.forget(tab_id);
    lock(&st.installed).remove(tab_id);
    lock(&st.errors_throttle).remove(tab_id);
    st.notify_resources_changed();
    if lock(&st.shared_tabs).remove(tab_id) {
        st.emit_status();
    }
}

// ── Astral's chat (#17) ───────────────────────────────────────────────────────

/// The chat's in-process tools (`agent_runtime/browser_agent.rs`).
///
/// # Errors
///
/// Before [`init`] ran.
pub fn in_process() -> Result<&'static InProcess<DevMcp>, String> {
    state()?.in_process.get().ok_or_else(|| "the browser tools are not initialised yet".to_owned())
}

/// The display name a chat gets in `devmcp:client` and the panel banner.
pub const CHAT_CLIENT_NAME: &str = "Astral chat";

/// A chat started driving a tab: it shows as a connected client (so the
/// banner says "Astral chat is controlling this panel") until
/// [`chat_turn_ended`].
pub fn chat_turn_started(session: u64) {
    let Ok(st) = state() else { return };
    let ts = server::now_ms();
    {
        let mut v = lock(&st.chat_clients);
        v.retain(|c| c.session_id != session);
        v.push(ClientInfo { session_id: session, name: Some(CHAT_CLIENT_NAME.into()), version: None, connected_at: ts });
    }
    st.emit(EVENT_CLIENT, ClientEvent { session_id: session, state: "connected", client_name: Some(CHAT_CLIENT_NAME.into()), client_version: None, ts });
}

pub fn chat_turn_ended(session: u64) {
    let Ok(st) = state() else { return };
    let was = {
        let mut v = lock(&st.chat_clients);
        let n = v.len();
        v.retain(|c| c.session_id != session);
        n != v.len()
    };
    if was {
        st.emit(EVENT_CLIENT, ClientEvent { session_id: session, state: "disconnected", client_name: None, client_version: None, ts: server::now_ms() });
    }
}

// ── Commands (main window only) ──────────────────────────────────────────────

/// What the background-service commands read: the settings and the dev paths.
pub(crate) fn background_inputs() -> Result<(Settings, Option<DevPaths>), String> {
    let st = state()?;
    Ok((*st.settings.read().unwrap_or_else(std::sync::PoisonError::into_inner), st.paths.clone()))
}

pub(crate) fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("Developer mode commands are only available to Astral's main window".into())
    }
}

/// The persisted Developer mode settings.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devmcp_get_settings(webview: tauri::Webview) -> Result<Settings, String> {
    main_only(&webview)?;
    Ok(Host::settings(&**state()?))
}

/// Save and apply settings live: starts/stops the socket, re-syncs capture,
/// sends `tools/list_changed`. Returns the new status.
///
/// # Errors
///
/// When called from anything but the main window, or when the settings cannot be saved.
#[tauri::command]
pub async fn devmcp_set_settings(webview: tauri::Webview, settings: Settings) -> Result<DevMcpStatus, String> {
    main_only(&webview)?;
    apply_settings(settings).await
}

/// What `devmcp_set_settings` does, without the caller check (used by the
/// e2e example).
///
/// # Errors
///
/// When Developer mode is not initialised or the settings cannot be saved.
pub async fn apply_settings(settings: Settings) -> Result<DevMcpStatus, String> {
    let st = Arc::clone(state()?);
    save_settings(st.settings_path.as_ref(), &settings)?;
    *st.settings.write().unwrap_or_else(std::sync::PoisonError::into_inner) = settings;
    st.drain_wake.notify_one();
    st.apply_server().await;
    st.sync_capture();
    st.sync_keep_active();
    st.notify_resources_changed();
    st.sync_background();
    tracing::info!(enabled = settings.enabled, scope = ?settings.scope, "devmcp: settings changed");
    st.emit_status();
    Ok(st.status())
}

/// Mark a tab shared (or not) with AI. Applies to the next call.
///
/// # Errors
///
/// When called from anything but the main window, or for an id that is not a tab.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devmcp_set_tab_shared(webview: tauri::Webview, tab_id: String, shared: bool) -> Result<(), String> {
    main_only(&webview)?;
    set_tab_shared(&tab_id, shared)
}

/// What [`devmcp_set_tab_shared`] does, for a caller that has already been
/// checked (the main window, or a tab window's own chrome).
///
/// # Errors
///
/// For an id that is not a tab, or before Developer mode is initialised.
pub fn set_tab_shared(tab_id: &str, shared: bool) -> Result<(), String> {
    let tab_id = tab_id.to_owned();
    let st = state()?;
    if label_of_tab(&tab_id).is_none() {
        return Err(format!("{tab_id} is not a tab"));
    }
    {
        let mut set = lock(&st.shared_tabs);
        // The person's own toggle is what lets another agent read a tab an agent opened (#165).
        let mut by_person = lock(&st.person_shared);
        // Either way the person has decided: no rule decides for this tab any more.
        lock(&st.auto_shared).remove(&tab_id);
        if shared {
            set.insert(tab_id.clone());
            by_person.insert(tab_id.clone());
        } else {
            set.remove(&tab_id);
            by_person.remove(&tab_id);
        }
    }
    st.sync_capture();
    st.sync_keep_active();
    st.notify_resources_changed();
    st.emit(EVENT_TAB_SHARED, serde_json::json!({ "tabId": tab_id, "shared": shared }));
    st.emit_status();
    Ok(())
}

/// The auto-share rules (#162): which exact origins share their new tabs with AI.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devmcp_get_auto_share(webview: tauri::Webview) -> Result<autoshare::AutoShare, String> {
    main_only(&webview)?;
    Ok(state()?.auto_share.read().unwrap_or_else(std::sync::PoisonError::into_inner).clone())
}

/// Save the auto-share rules. Every rule is an exact origin; a public origin
/// needs `confirmedPublic`. Returns what was saved (origins normalised).
///
/// # Errors
///
/// When called from anything but the main window, a rule is not acceptable, or the file cannot be written.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devmcp_set_auto_share(webview: tauri::Webview, auto_share: autoshare::AutoShare) -> Result<autoshare::AutoShare, String> {
    main_only(&webview)?;
    apply_auto_share(&auto_share)
}

/// What `devmcp_set_auto_share` does, without the caller check (used by the
/// e2e example).
///
/// # Errors
///
/// Developer mode not initialised, a rule that is not acceptable, or the file cannot be written.
pub fn apply_auto_share(auto_share: &autoshare::AutoShare) -> Result<autoshare::AutoShare, String> {
    let st = state()?;
    let clean = auto_share.validated()?;
    save_auto_share(st.auto_share_path.as_ref(), &clean)?;
    *st.auto_share.write().unwrap_or_else(std::sync::PoisonError::into_inner) = clean.clone();
    tracing::info!(enabled = clean.enabled, rules = clean.rules.len(), "devmcp: auto-share rules changed");
    Ok(clean)
}

/// Is this tab shared with AI right now?
#[must_use]
pub fn is_tab_shared(tab_id: &str) -> bool {
    state().is_ok_and(|st| st.is_shared(tab_id))
}

/// Did an agent open this tab with `open_tab`?
#[must_use]
pub fn opened_by_agent_tab(tab_id: &str) -> bool {
    state().is_ok_and(|st| lock(&st.agent_tabs).contains(tab_id))
}

/// The project folders of every connected agent, with the agent's name, as the
/// server last learned them (empty while the server is not running).
pub async fn client_roots_named() -> Vec<(String, PathBuf)> {
    match state() {
        Ok(st) => st.server.lock().await.as_ref().map(|s| s.player().client_roots_named()).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

/// The running Developer mode host, for the IPC commands that run the same
/// code as the MCP tools (saved requests).
///
/// # Errors
///
/// Developer mode has not been initialised yet.
pub(crate) fn host() -> Result<Arc<DevMcp>, String> {
    state().cloned()
}

/// A picture of a rectangle of Astral's own window (CSS px, window
/// coordinates): the Requests panel for an evidence export. Native capture,
/// the same mechanism as the DevTools drawer picture; nothing comes from the
/// webview but the rectangle, which is bounded here.
///
/// # Errors
///
/// A rectangle that is not finite, empty or larger than 8192 CSS px a side,
/// the window missing, or the engine unable to capture.
pub(crate) async fn snapshot_main_rect(app: &AppHandle, x: f64, y: f64, w: f64, h: f64) -> Result<Vec<u8>, String> {
    let sane = [x, y, w, h].iter().all(|v| v.is_finite()) && x >= 0.0 && y >= 0.0 && w >= 1.0 && h >= 1.0 && w <= 8192.0 && h <= 8192.0;
    if !sane {
        return Err("the panel rectangle is not a usable size".into());
    }
    let main = app.get_webview(MAIN_WINDOW).ok_or("Astral's window is not available")?;
    engine::snapshot_region(&main, astral_mcp::shots::Region { x, y, w, h }, 1.0).await
}

/// Is Developer mode on?
#[must_use]
pub fn developer_mode_on() -> bool {
    state().is_ok_and(|st| st.settings.read().is_ok_and(|s| s.enabled))
}

/// The names of the MCP clients connected right now (Astral's own chat is not one).
#[must_use]
pub fn connected_client_names() -> Vec<String> {
    let Ok(st) = state() else { return Vec::new() };
    let mut v: Vec<String> = lock(&st.clients_cache).iter().filter_map(|c| c.name.clone()).collect();
    v.sort();
    v.dedup();
    v
}

/// Is this webview (by label) a tab an agent is driving, which is parked
/// off-screen without being hidden so the page keeps running (#162)?
#[must_use]
pub fn keeps_running(label: &str) -> bool {
    let Ok(st) = state() else { return false };
    tab_of_label(label).is_some_and(|(id, _)| lock(&st.kept_active).contains(&id))
}

/// The tabs whose webview is currently told not to throttle itself while
/// hidden (sorted). For the e2e example.
#[must_use]
pub fn kept_active_tabs() -> Vec<String> {
    let Ok(st) = state() else { return Vec::new() };
    let mut v: Vec<String> = lock(&st.kept_active).iter().cloned().collect();
    v.sort();
    v
}

/// Kill every MCP session and rotate the token.
///
/// # Errors
///
/// When called from anything but the main window, or when the new token cannot be written.
#[tauri::command]
pub async fn devmcp_disconnect(webview: tauri::Webview) -> Result<(), String> {
    main_only(&webview)?;
    // The banner's Stop also stops Astral's own chat driving a tab.
    crate::agent_runtime::browser_agent::stop_all();
    let st = Arc::clone(state()?);
    let guard = st.server.lock().await;
    if let Some(s) = guard.as_ref() {
        s.disconnect_all().map_err(|e| e.to_string())?;
    }
    drop(guard);
    lock(&st.clients_cache).clear();
    st.emit_status();
    Ok(())
}

/// Listening state, clients, shared tabs and the connect command.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
pub async fn devmcp_status(webview: tauri::Webview) -> Result<DevMcpStatus, String> {
    main_only(&webview)?;
    let st = state()?;
    if let Some(s) = st.server.lock().await.as_ref() {
        *lock(&st.clients_cache) = s.clients();
    }
    Ok(st.status())
}

// ── Error Inbox commands (main window only) ──────────────────────────────────

/// A tab's Error Inbox, from Rust (used by the e2e example).
#[must_use]
#[allow(dead_code)] // the binary does not call it; the library's example does
pub fn errors_of(tab_id: &str) -> Option<ErrorList> {
    state().ok().map(|st| st.hub.errors.list(tab_id, 0))
}

/// A tab's grouped errors, most recently changed first; with `sinceSeq`,
/// only groups new or recurred after that cursor.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_errors_list(webview: tauri::Webview, tab_id: String, since_seq: Option<u64>) -> Result<ErrorList, String> {
    main_only(&webview)?;
    Ok(state()?.hub.errors.list(&tab_id, since_seq.unwrap_or(0)))
}

/// Empty a tab's inbox (its seq keeps counting).
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_errors_clear(webview: tauri::Webview, tab_id: String) -> Result<(), String> {
    main_only(&webview)?;
    state()?.hub.errors.clear(&tab_id);
    Ok(())
}

/// `{ tabs: [{ tabId, total, unseen }] }` for every tab with an inbox.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_errors_summary(webview: tauri::Webview) -> Result<ErrorsSummary, String> {
    main_only(&webview)?;
    Ok(ErrorsSummary { tabs: state()?.hub.errors.summary() })
}

/// Mark every group of a tab seen (`unseen` drops to 0).
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_errors_mark_seen(webview: tauri::Webview, tab_id: String) -> Result<(), String> {
    main_only(&webview)?;
    state()?.hub.errors.mark_seen(&tab_id);
    Ok(())
}

// ── DevTools feed commands (main window only) ────────────────────────────────

/// The DevTools drawer opened (`on: true`) or closed on a tab. While open,
/// the tab runs the full capture even if no agent can reach it. Closing it
/// keeps the history (until the tab closes).
///
/// # Errors
///
/// When called from anything but the main window, or `on: true` for an id
/// that is not a tab.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_watch(webview: tauri::Webview, tab_id: String, on: bool) -> Result<(), String> {
    main_only(&webview)?;
    let st = Arc::clone(state()?);
    if on {
        let label = label_of_tab(&tab_id).ok_or_else(|| format!("{tab_id} is not a tab"))?;
        lock(&st.watched).insert(tab_id.clone());
        st.drain_wake.notify_one();
        // The document already showing never reported its navigation to the
        // feed (an errors-only tab's marks are kept, so usually it did).
        if let Some(url) = st.app.get_webview(&label).and_then(|wv| crate::webview_url::current_url(&wv)) {
            if let Some(mark) = st.hub.feed.ensure_nav(&tab_id, url.as_str(), server::now_ms()) {
                st.emit(EVENT_DEVTOOLS_ACTIVITY, ActivityEvent {
                    tab_id: tab_id.clone(),
                    activity: astral_mcp::feed::Activity { navigations: vec![mark], ..Default::default() },
                });
            }
        }
    } else {
        lock(&st.watched).remove(&tab_id);
    }
    st.sync_capture();
    if on {
        tauri::async_runtime::spawn(async move { server::refresh_capture(&*st, &tab_id).await });
    }
    Ok(())
}

/// A tab's requests after `sinceSeq`, oldest first (the newest `limit` past it).
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_network_list(webview: tauri::Webview, tab_id: String, since_seq: Option<u64>, limit: Option<usize>) -> Result<NetworkList, String> {
    main_only(&webview)?;
    let (requests, last_seq) = state()?.hub.feed.network(&tab_id, since_seq.unwrap_or(0), limit);
    Ok(NetworkList { requests, last_seq })
}

/// A tab's console entries after `sinceSeq`, oldest first (the newest `limit` past it).
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_console_list(webview: tauri::Webview, tab_id: String, since_seq: Option<u64>, limit: Option<usize>) -> Result<ConsoleList, String> {
    main_only(&webview)?;
    let (entries, last_seq) = state()?.hub.feed.console(&tab_id, since_seq.unwrap_or(0), limit);
    Ok(ConsoleList { entries, last_seq })
}

/// A tab's navigation marks after `sinceSeq`, oldest first.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_navigations_list(webview: tauri::Webview, tab_id: String, since_seq: Option<u64>) -> Result<Vec<astral_mcp::feed::NavMark>, String> {
    main_only(&webview)?;
    Ok(state()?.hub.feed.navigations(&tab_id, since_seq.unwrap_or(0)))
}

/// A tab's WebSocket / EventSource / streamed-fetch connections, or, with
/// `streamId`, that stream's messages after `since` (#161), for the DevTools
/// drawer's Streams tab. The same shapes and the same redaction as the agent's
/// `streams_list` / `stream_messages`. It is the person asking, so no agent
/// policy applies; only a tab that exists.
///
/// Returns `{ streams }` without `streamId`, `{ messages, nextSince, more }` with it.
///
/// # Errors
///
/// When called from anything but the main window, for a tab that does not
/// exist, a malformed `streamId`, or a page whose capture is not running.
#[tauri::command]
pub async fn devtools_streams(webview: tauri::Webview, tab_id: String, stream_id: Option<String>, since: Option<u64>, limit: Option<u64>) -> Result<serde_json::Value, String> {
    main_only(&webview)?;
    streams_for_ui(&tab_id, stream_id.as_deref(), since, limit).await
}

/// What [`devtools_streams`] does, without the caller check (used by the e2e example).
///
/// # Errors
///
/// As [`devtools_streams`].
pub async fn streams_for_ui(tab_id: &str, stream_id: Option<&str>, since: Option<u64>, limit: Option<u64>) -> Result<serde_json::Value, String> {
    let st = state()?;
    let req = astral_mcp::streams::ui_request(stream_id, since, limit)?;
    // Not `webview()`: its error says "not shared with AI", which is not the question here.
    label_of_tab(tab_id).and_then(|l| st.app.get_webview(&l)).ok_or_else(|| format!("tab {tab_id} does not exist"))?;
    let raw = Host::page_streams(&**st, tab_id, req.to_string(), Duration::from_secs(8)).await.map_err(|e| {
        if e.contains("capture is not installed") {
            "stream capture is not running in this page: reload the tab".to_owned()
        } else {
            astral_mcp::capture::clean_text(&e, 300, false)
        }
    })?;
    astral_mcp::streams::ui_answer(Host::hub(&**st).agent_sends(), tab_id, &raw, stream_id, since)
}

/// A tab's page-performance records changed after `sinceSeq` (one per
/// document; an update re-sends the record with a new `seq`), oldest first.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_perf_list(webview: tauri::Webview, tab_id: String, since_seq: Option<u64>) -> Result<PerfList, String> {
    main_only(&webview)?;
    let (records, last_seq) = state()?.hub.feed.perf(&tab_id, since_seq.unwrap_or(0));
    Ok(PerfList { records, last_seq })
}

/// The last `limit` loads (default 10, at most 20) of the page `url` is on
/// (origin + path, any tab, this session), newest first.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_perf_history(webview: tauri::Webview, url: String, limit: Option<usize>) -> Result<Vec<astral_mcp::perf::PerfSample>, String> {
    main_only(&webview)?;
    let limit = limit.unwrap_or(10).clamp(1, astral_mcp::perf::MAX_HISTORY_PER_URL);
    Ok(state()?.hub.feed.perf_history(&url, limit))
}

/// Empty a tab's network list, console list, performance records, or all of
/// them (`all`, which also drops every navigation mark but the current one).
/// `seq` keeps counting.
///
/// # Errors
///
/// When called from anything but the main window, or for an unknown `what`.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_activity_clear(webview: tauri::Webview, tab_id: String, what: String) -> Result<(), String> {
    main_only(&webview)?;
    let what = astral_mcp::feed::ClearWhat::parse(&what).ok_or_else(|| format!("what must be 'network', 'console', 'perf' or 'all', not {what:?}"))?;
    state()?.hub.feed.clear(&tab_id, what);
    Ok(())
}

// ── Test runs (main window only) ─────────────────────────────────────────────

/// Remember the page's finished API calls per endpoint (#173): loopback and the
/// origins of the envs of projects the user added, nothing else. Developer mode
/// only; the files are written off the capture path.
fn remember_recents(requests: &[astral_mcp::feed::NetRequest]) {
    if requests.iter().all(|r| r.pending) || !developer_mode_on() {
        return;
    }
    let Some(dir) = dirs::data_dir().map(|d| astral_mcp::requests::recents::dir_in(&d.join("astral"))) else { return };
    let batch: Vec<astral_mcp::feed::NetRequest> = requests.iter().filter(|r| !r.pending).cloned().collect();
    tauri::async_runtime::spawn_blocking(move || {
        let origins = || {
            saved_tests::user_projects()
                .iter()
                .filter_map(|root| astral_mcp::project::load_config(root).ok().flatten())
                .flat_map(|cfg| astral_mcp::project::env_origins(&cfg))
                .collect::<Vec<String>>()
        };
        if let Err(e) = astral_mcp::requests::recents::observe(&dir, &batch, origins) {
            tracing::debug!(error = %e, "devmcp: recent requests not kept");
        }
    });
}

/// `<data_dir>/astral/test-runs`: where `astral.test` writes its reports.
#[must_use]
pub fn test_runs_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("test-runs"))
}

/// The recorded test runs, newest first (`limit`, default 50).
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn devtools_test_runs_list(webview: tauri::Webview, limit: Option<usize>) -> Result<Vec<astral_mcp::testrun::RunBrief>, String> {
    main_only(&webview)?;
    let Some(root) = test_runs_dir() else { return Ok(Vec::new()) };
    let limit = limit.unwrap_or(50).clamp(1, 1000);
    tokio::task::spawn_blocking(move || astral_mcp::testrun::list_runs(&root, limit)).await.map_err(|e| e.to_string())
}

/// Open a run's `report.html` in the default browser, or (`reveal: true`)
/// show its folder in Finder / the file manager.
///
/// # Errors
///
/// When called from anything but the main window, for an unknown id, or when
/// the system cannot open it.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn devtools_test_run_open(webview: tauri::Webview, id: String, reveal: Option<bool>) -> Result<(), String> {
    main_only(&webview)?;
    let report = test_run_report_path(&id)?;
    if reveal.unwrap_or(false) {
        tauri_plugin_opener::reveal_item_in_dir(&report).map_err(|e| format!("could not show the report: {e}"))
    } else {
        tauri_plugin_opener::open_path(&report, None::<&str>).map_err(|e| format!("could not open the report: {e}"))
    }
}

/// The `report.html` of a run, if the id is one of ours and it exists.
fn test_run_report_path(id: &str) -> Result<PathBuf, String> {
    if !astral_mcp::testrun::valid_run_id(id) {
        return Err("not a test run id".into());
    }
    let path = test_runs_dir().ok_or("no data directory")?.join(id).join("report.html");
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!("no report for test run {id}"))
    }
}

/// A tab's feed, from Rust (used by the e2e example).
#[must_use]
#[allow(dead_code)] // the binary does not call it; the library's example does
pub fn feed_of(tab_id: &str) -> Option<(Vec<astral_mcp::feed::NetRequest>, Vec<astral_mcp::feed::FeedConsoleEntry>, Vec<astral_mcp::feed::NavMark>)> {
    let st = state().ok()?;
    Some((st.hub.feed.network(tab_id, 0, None).0, st.hub.feed.console(tab_id, 0, None).0, st.hub.feed.navigations(tab_id, 0)))
}

/// Share a tab with agents without the caller check (used by the e2e example).
///
/// # Errors
///
/// When Developer mode is not initialised or the id is not a tab.
#[allow(dead_code)] // the binary does not call it; the library's example does
pub fn set_shared_for_test(tab_id: &str, shared: bool) -> Result<(), String> {
    let st = state()?;
    label_of_tab(tab_id).ok_or_else(|| format!("{tab_id} is not a tab"))?;
    if shared {
        lock(&st.shared_tabs).insert(tab_id.to_owned());
    } else {
        lock(&st.shared_tabs).remove(tab_id);
    }
    st.sync_capture();
    st.sync_keep_active();
    Ok(())
}

/// The agent's network log of a tab, from Rust (used by the e2e example).
#[must_use]
#[allow(dead_code)] // the binary does not call it; the library's example does
pub fn agent_network_of(tab_id: &str) -> Vec<astral_mcp::capture::NetworkEntry> {
    state().map(|st| st.hub.network(tab_id, &astral_mcp::hub::NetworkQuery { limit: 1000, ..Default::default() }).0).unwrap_or_default()
}

/// `devtools_watch` without the caller check (used by the e2e example).
///
/// # Errors
///
/// When Developer mode is not initialised or the id is not a tab.
#[allow(dead_code)] // the binary does not call it; the library's example does
pub fn watch(tab_id: &str, on: bool) -> Result<(), String> {
    let st = Arc::clone(state()?);
    if on {
        label_of_tab(tab_id).ok_or_else(|| format!("{tab_id} is not a tab"))?;
        lock(&st.watched).insert(tab_id.to_owned());
        st.drain_wake.notify_one();
    } else {
        lock(&st.watched).remove(tab_id);
    }
    st.sync_capture();
    Ok(())
}

/// How long `set_viewport(None)` waits for the page to see its own size
/// again before returning anyway.
const VIEWPORT_RESTORE_TIMEOUT: Duration = Duration::from_secs(2);

/// The page's `innerWidth`, from the isolated world; `None` if it could not
/// be read.
async fn page_width(wv: &tauri::Webview) -> Option<f64> {
    let raw = engine::call_js(wv, engine::World::Isolated, "return String(innerWidth);".into(), vec![], Duration::from_secs(1)).await.ok()??;
    raw.trim().parse::<f64>().ok().filter(|w| w.is_finite())
}

/// One poll of the page's width while a viewport is restored.
#[derive(Debug, Clone, Copy, PartialEq)]
enum WidthRead {
    Width(f64),
    /// Not readable this time (the page is navigating, say): poll again.
    Unknown,
    /// The tab was closed: stop waiting.
    Gone,
}

/// Poll `read` every `step` until it reports a width other than `from`, for
/// at most `timeout`, or until the tab is gone. Returns the new width, or
/// `None`. "Other than the viewport's" rather than "equal to the panel's":
/// a zoomed page's CSS width is not the panel's logical one.
async fn width_changed_from<F, Fut>(from: f64, timeout: Duration, step: Duration, mut read: F) -> Option<f64>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = WidthRead>,
{
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        match read().await {
            WidthRead::Width(w) if (w - from).abs() >= 1.0 => return Some(w),
            WidthRead::Gone => return None,
            WidthRead::Width(_) | WidthRead::Unknown => {}
        }
        if tokio::time::Instant::now() >= deadline {
            return None;
        }
        tokio::time::sleep(step).await;
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_fresh_tab_is_checked_against_the_address_it_was_opened_with() {
        let opened = url::Url::parse("https://app.example.test/").unwrap();
        let live = url::Url::parse("https://other.example.test/").unwrap();
        assert_eq!(super::url_to_check(None, Some(&opened)), Some(opened.clone()));
        assert_eq!(super::url_to_check(Some(live.clone()), Some(&opened)), Some(live));
        assert_eq!(super::url_to_check(None, None), None);
    }

    #[test]
    fn the_drawer_probe_answer_is_validated() {
        let ok = r#"{"ok":true,"x":10,"y":300.5,"w":900,"h":240,"view":"console"}"#;
        let p = super::parse_drawer_probe(ok).unwrap();
        assert_eq!(p.view, "console");
        assert_eq!(p.region.h, 240.0);
        let msg = |s: &str| super::parse_drawer_probe(s).unwrap_err();
        assert!(msg(r#"{"ok":false,"error":"something covers the DevTools drawer"}"#).contains("covers"));
        assert!(msg(r#"{"ok":true,"x":0,"y":0,"w":10,"h":10,"view":"tests"}"#).contains("view"));
        assert!(msg(r#"{"ok":true,"x":0,"y":0,"w":10,"h":10,"view":""}"#).contains("view"));
        assert!(msg(r#"{"ok":true,"x":0,"y":0,"w":99999,"h":10,"view":"network"}"#).contains("limit"));
        assert!(msg(r#"{"ok":true,"y":0,"w":10,"h":10,"view":"network"}"#).contains("size"));
        assert!(msg("nonsense").contains("unexpected"));
    }

    use super::*;

    #[tokio::test]
    async fn the_viewport_restore_waits_for_a_late_resize() {
        // WebKitGTK: the page keeps the viewport's width for a few frames.
        let reads = std::sync::atomic::AtomicUsize::new(0);
        let read = || {
            let n = reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            async move { WidthRead::Width(if n < 3 { 390.0 } else { 1000.0 }) }
        };
        let got = width_changed_from(390.0, Duration::from_secs(2), Duration::from_millis(1), read).await;
        assert_eq!(got, Some(1000.0));
        assert_eq!(reads.load(std::sync::atomic::Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn the_viewport_restore_gives_up_after_its_timeout() {
        let unread = || async { WidthRead::Unknown };
        assert_eq!(width_changed_from(390.0, Duration::from_millis(20), Duration::from_millis(5), unread).await, None);
        let stuck = || async { WidthRead::Width(390.4) };
        assert_eq!(width_changed_from(390.0, Duration::from_millis(20), Duration::from_millis(5), stuck).await, None);
    }

    #[tokio::test]
    async fn the_viewport_restore_stops_when_the_tab_is_gone() {
        let reads = std::sync::atomic::AtomicUsize::new(0);
        let read = || {
            reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            async { WidthRead::Gone }
        };
        let started = std::time::Instant::now();
        assert_eq!(width_changed_from(390.0, Duration::from_secs(5), Duration::from_millis(50), read).await, None);
        assert_eq!(reads.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn the_viewport_restore_waits_only_when_the_panel_width_changes() {
        use crate::commands::browser::ViewportResize;
        // Page zoom 1.25: the panel keeps 800 logical px, its innerWidth is
        // 640 CSS px. Comparing logical widths: nothing to wait for.
        assert!(!ViewportResize { from: (800.0, 600.0), to: (800.0, 700.0) }.changes_width());
        // Page zoom 2: a 1000 px viewport (innerWidth 500) back to a 500 px
        // panel (innerWidth 250). The width changes: wait.
        assert!(ViewportResize { from: (1000.0, 800.0), to: (500.0, 800.0) }.changes_width());
        // The e2e case: 390 back to 1000.
        assert!(ViewportResize { from: (390.0, 844.0), to: (1000.0, 700.0) }.changes_width());
        // Sub-pixel differences round away.
        assert!(!ViewportResize { from: (999.6, 1.0), to: (1000.4, 1.0) }.changes_width());
    }

    #[test]
    fn only_tab_surfaces_map_to_tabs() {
        assert_eq!(tab_of_label("astral-tab-panel-1"), Some(("panel-1".into(), TabKind::Browser)));
        assert_eq!(tab_of_label("astral-tab-streaming-app-netflix"), Some(("streaming-app-netflix".into(), TabKind::Streaming)));
        assert_eq!(tab_of_label("astral-app-netflix"), Some(("astral-app-netflix".into(), TabKind::Streaming)));
        for never in ["main", "pip", "astral-tab-", "astral-app-unknown-service", "popup-1", ""] {
            assert_eq!(tab_of_label(never), None, "{never} must never be a target");
        }
    }

    #[test]
    fn tab_ids_round_trip_and_nothing_else_does() {
        for id in ["panel-1", "streaming-app-netflix", "astral-app-netflix", "panel-mcp-0a1b2c3d4e"] {
            let label = label_of_tab(id).unwrap();
            assert_eq!(tab_of_label(&label).unwrap().0, id);
        }
        assert_eq!(label_of_tab("astral-app-nope"), None);
        assert_eq!(label_of_tab(""), None);
    }

    fn group(id: &str) -> ErrorGroup {
        serde_json::from_value(serde_json::json!({
            "id": id, "seq": 1, "kind": "console", "message": "m", "count": 1, "firstTs": 0, "lastTs": 0, "pageUrl": ""
        }))
        .unwrap()
    }

    #[test]
    fn errors_events_are_throttled_per_tab_keeping_the_latest() {
        let mut st = HashMap::new();
        let t0 = std::time::Instant::now();
        assert_eq!(throttle_errors(&mut st, "a", group("1"), t0), Ok(()));
        // Within 250 ms: schedule one trailing send…
        let wait = throttle_errors(&mut st, "a", group("2"), t0 + Duration::from_millis(100)).unwrap_err();
        assert_eq!(wait, Some(Duration::from_millis(150)));
        // …and only one; the pending group is replaced by the newest.
        assert_eq!(throttle_errors(&mut st, "a", group("3"), t0 + Duration::from_millis(120)), Err(None));
        assert_eq!(st["a"].1.as_ref().unwrap().id, "3");
        // Another tab is independent; after the window, sends go straight out.
        assert_eq!(throttle_errors(&mut st, "b", group("x"), t0 + Duration::from_millis(120)), Ok(()));
        assert_eq!(throttle_errors(&mut st, "a", group("4"), t0 + Duration::from_millis(400)), Ok(()));
    }

    #[test]
    fn the_wire_shapes_match_the_ui_contract() {
        let ev = serde_json::to_value(ErrorsEvent { tab_id: "panel-1".into(), total: 2, unseen: 1, latest: group("abc") }).unwrap();
        assert_eq!(ev["tabId"], "panel-1");
        assert_eq!(ev["latest"]["firstTs"], 0);
        let sum = serde_json::to_value(ErrorsSummary { tabs: vec![astral_mcp::errors::TabErrorSummary { tab_id: "p".into(), total: 1, unseen: 0 }] }).unwrap();
        assert_eq!(sum, serde_json::json!({"tabs": [{"tabId": "p", "total": 1, "unseen": 0}]}));
        let list = serde_json::to_value(ErrorList { tab_id: "p".into(), groups: vec![], next_seq: 3 }).unwrap();
        assert_eq!(list, serde_json::json!({"tabId": "p", "groups": [], "nextSeq": 3}));
        let net = serde_json::to_value(NetworkList { requests: vec![], last_seq: 9 }).unwrap();
        assert_eq!(net, serde_json::json!({"requests": [], "lastSeq": 9}));
        let con = serde_json::to_value(ConsoleList { entries: vec![], last_seq: 9 }).unwrap();
        assert_eq!(con, serde_json::json!({"entries": [], "lastSeq": 9}));
        let perf = serde_json::to_value(PerfList { records: vec![], last_seq: 9 }).unwrap();
        assert_eq!(perf, serde_json::json!({"records": [], "lastSeq": 9}));
        // devtools:activity: tabId plus only the lists that have something.
        let feed = astral_mcp::feed::DevFeed::new();
        let mark = feed.ensure_nav("panel-1", "http://localhost:4555/", 5).unwrap();
        let ev = serde_json::to_value(ActivityEvent {
            tab_id: "panel-1".into(),
            activity: astral_mcp::feed::Activity { navigations: vec![mark], ..Default::default() },
        })
        .unwrap();
        assert_eq!(ev, serde_json::json!({"tabId": "panel-1", "navigations": [{"seq": 1, "navId": 1, "url": "http://localhost:4555/", "ts": 5, "kind": "load"}]}));
        // devtools:activity with page performance (#33), and the history.
        let now = server::now_ms();
        let drain = astral_mcp::capture::parse_resource_drain(
            &serde_json::json!({"resources": [], "perf": {
                "doc": "abc", "url": "http://localhost:4555/", "timeOrigin": now - 1000, "phase": "loaded",
                "types": ["event", "first-input", "largest-contentful-paint", "mark", "measure", "navigation", "paint", "resource"],
                "nav": {"type": "navigate", "ttfb": 120, "dcl": 300, "load": 650, "transfer": 3000}, "fcp": 400, "lcp": 2700, "interactions": 0, "res": {}
            }}),
            now,
        );
        let activity = feed.ingest_resources("panel-1", &drain);
        let ev = serde_json::to_value(ActivityEvent { tab_id: "panel-1".into(), activity }).unwrap();
        let rec = &ev["perf"][0];
        assert_eq!(rec["navId"], 1);
        assert_eq!(rec["vitals"]["lcp"], serde_json::json!({"status": "measured", "value": 2700.0, "rating": "needs-improvement"}));
        assert_eq!(rec["vitals"]["cls"], serde_json::json!({"status": "unsupported"}));
        assert_eq!(rec["vitals"]["inp"], serde_json::json!({"status": "pending"}));
        assert_eq!(rec["support"], serde_json::json!({"navigation": true, "paint": true, "lcp": true, "cls": false, "inp": true, "longTasks": false, "memory": false}));
        assert_eq!(rec["navigation"]["loadMs"], 650.0);
        assert_eq!(rec["id"], "abc");
        for k in ["seq", "url", "ts", "updatedTs", "phase", "interactions", "resources"] {
            assert!(rec.get(k).is_some(), "{k} missing: {rec}");
        }
        let hist = serde_json::to_value(feed.perf_history("http://localhost:4555/?q=1", 10)).unwrap();
        assert_eq!(hist[0]["tabId"], "panel-1");
        for k in ["navId", "seq", "url", "ts", "phase", "navType", "vitals", "loadMs", "transferBytes", "resourceCount"] {
            assert!(hist[0].get(k).is_some(), "{k} missing: {hist}");
        }
    }

    #[test]
    fn only_a_users_private_tab_is_scrubbed_from_the_perf_history() {
        assert!(is_user_private("panel-1", Some(&TabProfile::Ephemeral)));
        assert!(!is_user_private("panel-1", Some(&TabProfile::Default)));
        assert!(!is_user_private("panel-1", None));
        assert!(!is_user_private("panel-mcp-ab", Some(&TabProfile::Ephemeral)), "an agent's test tab");
        assert!(!is_user_private("panel-chat-ab", Some(&TabProfile::Ephemeral)), "the chat's tab");
    }

    #[test]
    fn an_origin_rule_never_shares_a_users_private_tab() {
        use crate::commands::browser_profile::{forget, remember};
        remember("panel-autoshare-priv", TabProfile::Ephemeral);
        remember("panel-autoshare-def", TabProfile::Default);
        remember("panel-mcp-autoshare", TabProfile::Ephemeral);
        assert!(!auto_share_allowed("panel-autoshare-priv"), "a user's private tab");
        assert!(auto_share_allowed("panel-autoshare-def"));
        assert!(auto_share_allowed("panel-mcp-autoshare"), "an agent's own test tab");
        assert!(!auto_share_allowed("panel-chat-1"));
        assert!(auto_share_allowed("panel-autoshare-unknown"));
        // The scope check agrees: a private tab is unreachable until the person shares it.
        let settings = Settings { enabled: true, scope: astral_mcp::policy::Scope::Browser, ..Settings::default() };
        assert!(!tab_reachable(&settings, TabKind::Browser, false, is_user_private_id("panel-autoshare-priv")));
        assert!(tab_reachable(&settings, TabKind::Browser, true, is_user_private_id("panel-autoshare-priv")));
        assert!(tab_reachable(&settings, TabKind::Browser, false, is_user_private_id("panel-autoshare-def")));
        for id in ["panel-autoshare-priv", "panel-autoshare-def", "panel-mcp-autoshare"] {
            forget(id);
        }
    }

    #[test]
    fn auto_share_persists_and_a_forged_file_means_off() {
        let dir = std::env::temp_dir().join(format!("astral-devmcp-autoshare-test-{}", std::process::id()));
        let path = dir.join("devmcp-autoshare.json");
        assert_eq!(load_auto_share(Some(&path)), autoshare::AutoShare::default(), "no file: off");
        let a = autoshare::AutoShare { enabled: true, rules: vec![autoshare::AutoShareRule { origin: "http://localhost:8013".into(), confirmed_public: false }] };
        save_auto_share(Some(&path), &a).unwrap();
        assert_eq!(load_auto_share(Some(&path)), a);
        // Hand-edited: a public origin without its confirmation is not honoured.
        std::fs::write(&path, r#"{"enabled":true,"rules":[{"origin":"https://example.com"}]}"#).unwrap();
        assert_eq!(load_auto_share(Some(&path)), autoshare::AutoShare::default());
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(load_auto_share(Some(&path)), autoshare::AutoShare::default());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn settings_persist_and_bad_files_fall_back_to_defaults() {
        let dir = std::env::temp_dir().join(format!("astral-devmcp-test-{}", std::process::id()));
        let path = dir.join("devmcp-settings.json");
        let s = Settings {
            enabled: true,
            groups: astral_mcp::policy::Groups { evaluate: true, script: true, ..Default::default() },
            compact_tools: true,
            ..Settings::default()
        };
        save_settings(Some(&path), &s).unwrap();
        assert_eq!(load_settings(Some(&path)), s);
        let raw: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!((raw["groups"]["script"].clone(), raw["compactTools"].clone()), (serde_json::json!(true), serde_json::json!(true)));
        // Action cues (#112) round-trip as `actionCues: { enabled, moveMs }`; a file from before them loads with the default.
        assert_eq!(raw["actionCues"], serde_json::json!({"enabled": true, "moveMs": 180}));
        let old: Settings = serde_json::from_str(r#"{"enabled":true}"#).unwrap();
        assert!(old.action_cues.enabled && old.action_cues.move_ms == 180);
        let off = Settings { action_cues: astral_mcp::policy::ActionCues { enabled: false, move_ms: 50 }, ..Settings::default() };
        save_settings(Some(&path), &off).unwrap();
        assert_eq!(load_settings(Some(&path)), off);
        save_settings(Some(&path), &s).unwrap();
        // A file from before code mode: script off, full tool list.
        std::fs::write(&path, r#"{"enabled":true,"scope":"shared","groups":{"evaluate":true},"slowApiMs":300}"#).unwrap();
        let old = load_settings(Some(&path));
        assert!(old.enabled && old.groups.evaluate && !old.groups.script && !old.compact_tools);
        std::fs::write(&path, "{not json").unwrap();
        assert_eq!(load_settings(Some(&path)), Settings::default());
        assert_eq!(load_settings(None), Settings::default());
        let _ = std::fs::remove_dir_all(dir);
    }
}
