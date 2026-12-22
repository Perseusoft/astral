//! Tab windows (#165): a browser tab living in an OS window of its own.
//!
//! Two kinds, both a native window whose own webview (the **chrome**, the
//! `tabwin.html` entry) draws a bar at the top, with the page webview placed
//! right below it and resized with the window:
//!
//! * **Detached** (`astral-tabwin-<n>`): the user moved a canvas panel out.
//!   One tab. The page webview is *moved* into the window with
//!   `Webview::reparent`, never rebuilt: no reload, same session, same
//!   `performance.timeOrigin`. Closing the window, or `browser_attach`, moves
//!   it back. Detached windows are remembered across a restart.
//! * **Agent** (`astral-agentwin-<agent>[-<project>][-<n>]`, Developer mode):
//!   one MCP agent's tabs. Created by `open_tab` (the setting
//!   `agentWindows`, or `open_tab {window}`), titled `<client> · <project>`,
//!   several tabs with one visible at a time. Not remembered: the agent's
//!   session does not survive a restart.
//!
//! Mind `Manager::get_webview_window`: once a page webview is a child of a
//! window, Tauri no longer sees it as a "webview window" and returns `None`.
//! Everything here goes through `get_window`.
//!
//! A tab that lives in one of these windows is **not on the canvas**: the
//! canvas's `browser_tab_set_bounds`, `browser_tab_hide`,
//! `browser_tabs_hide_all` and `browser_tab_open` leave it alone, so the
//! frontend may keep calling them for a panel it has hidden without moving
//! the page.
//!
//! # Platforms
//!
//! macOS: verified (`examples/agent_tools_e2e.rs`). Windows: compiled and
//! unit-tested in CI only, not verified on a real machine (#34). Linux:
//! **off**: WebKitGTK cannot place a child webview in a second window
//! without the `linux_panels` overlay that only the main window has, so
//! detaching returns an error, `open_tab {window: "new"}` too, and agent tabs
//! open in `main` as before. See [`supported`].
//!
//! # The contract with the chrome frontend (`src/tabwin/`)
//!
//! The chrome webview's label is the window's label. It may call, and only
//! these (`capabilities/tabwin.json`):
//!
//! | command | does |
//! |---|---|
//! | `tabwin_info()` | the [`WindowState`] of the calling window |
//! | `tabwin_set_chrome_height {height}` | tell Rust how tall the bar is (CSS px); the page is laid out below it. Default 48 (detached), 84 (agent: bar plus tab strip) |
//! | `tabwin_nav {tabId, action, url?}` | `back` \| `forward` \| `reload` \| `hardReload` \| `navigate` (+`url`) |
//! | `tabwin_activate_tab {tabId}` | agent window: show that tab |
//! | `tabwin_close_tab {tabId}` | agent window: close that tab (the last one closes the window) |
//! | `tabwin_set_shared {tabId, shared}` | the "shared with AI" toggle |
//! | `browser_attach {tabId}` | detached window: put the tab back on the canvas (closes the window) |
//! | `browser_tab_set_zoom {tabId, factor}` | zoom, as #156 (the window's own tab only) |
//! | `browser_find`, `browser_find_go`, `browser_find_clear` | find in page, as #156 (the window's own tab only) |
//!
//! Events, to the chrome webview of the window concerned:
//!
//! * `tabwin:state`: a full [`WindowState`], sent whenever a tab is added,
//!   removed, activated, finishes or starts loading, or the window's title
//!   changes. The URL of a single-page app changes without a page load: read
//!   `tabwin_info` every second or so for that.
//!
//! Events, to the **main** window:
//!
//! * `browser:detached {tabId, windowLabel}`: the panel's page is now in that
//!   window; hide the canvas panel (keep it in the store) and show a
//!   "Return to canvas" affordance.
//! * `browser:attached {tabId}`: the page is back in the main window,
//!   parked; show the panel and call `browser_tab_set_bounds`.
//! * `tabwin:windows`: `WindowSummary[]`, every open tab window, on any change.
//!
//! Commands of the main window: `browser_detach {tabId} -> {windowLabel}`,
//! `browser_attach {tabId}`, `tabwin_list() -> WindowSummary[]`.
//!
//! Restoring: after a restart the canvas restores its panels and calls
//! `browser_tab_open` for each as usual. A panel that was detached comes back
//! in its window (`browser_tab_open` redirects it) and `browser:detached` is
//! sent; `tabwin_list` is the way to ask afterwards.

pub mod model;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent,
};

use crate::commands::browser::{browser_tab_open_in, label_for, park_webview, unpark_webview, MAIN_WINDOW};
use crate::commands::browser_profile::ProfileRequest;
pub use model::{kind_of, Bounds, DetachedRecord, Registry, Route, WinKind, WinRec};

const CHROME_ENTRY: &str = "tabwin.html";
pub const EVENT_STATE: &str = "tabwin:state";
pub const EVENT_WINDOWS: &str = "tabwin:windows";
pub const EVENT_DETACHED: &str = "browser:detached";
pub const EVENT_ATTACHED: &str = "browser:attached";

const MIN_WINDOW: (f64, f64) = (360.0, 260.0);
const DEFAULT_AGENT_WINDOW: (f64, f64) = (1100.0, 780.0);
/// Records that nobody asked for this long after launch are forgotten.
const RESTORE_GRACE: Duration = Duration::from_secs(300);
const SAVE_DELAY: Duration = Duration::from_millis(400);
const UNSUPPORTED: &str = "tab windows are not available on this platform yet (macOS and Windows only)";

/// Can this platform host a page webview in a second window? Linux cannot:
/// its child webviews are placed by `linux_panels`, which only knows the main
/// window, and `reparent` there is not verified.
#[must_use]
pub const fn supported() -> bool {
    cfg!(any(target_os = "macos", target_os = "windows"))
}

fn registry() -> &'static Mutex<Registry> {
    static R: OnceLock<Mutex<Registry>> = OnceLock::new();
    R.get_or_init(|| Mutex::new(Registry::default()))
}

fn pending_restores() -> &'static Mutex<HashMap<String, DetachedRecord>> {
    static R: OnceLock<Mutex<HashMap<String, DetachedRecord>>> = OnceLock::new();
    R.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Serialises "decide the window, make it, put the tab in it" so two agents
/// opening at once never both create the same window.
fn build_gate() -> &'static tokio::sync::Mutex<()> {
    static G: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    G.get_or_init(|| tokio::sync::Mutex::new(()))
}

static QUITTING: AtomicBool = AtomicBool::new(false);
static SAVE_PENDING: AtomicBool = AtomicBool::new(false);
static NEXT_DETACHED: AtomicU64 = AtomicU64::new(1);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn data_path() -> Option<std::path::PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("tabwin.json"))
}

// ── Queries used by the rest of the app ──────────────────────────────────────

/// Does this tab live in a window other than the main one?
#[must_use]
pub fn in_own_window(tab_id: &str) -> bool {
    lock(registry()).window_of(tab_id).is_some()
}

/// [`in_own_window`] for a tab webview's label (`astral-tab-<id>`).
#[must_use]
pub fn label_in_own_window(webview_label: &str) -> bool {
    webview_label.strip_prefix("astral-tab-").is_some_and(in_own_window)
}

/// The window a tab is in: `main`, or a tab window's label.
#[must_use]
pub fn window_of(tab_id: &str) -> String {
    lock(registry()).window_of(tab_id).unwrap_or(MAIN_WINDOW).to_owned()
}

/// The kind of window a tab is in (`None`: the main window).
#[must_use]
pub fn kind_of_tab(tab_id: &str) -> Option<WinKind> {
    let g = lock(registry());
    g.window_of(tab_id).and_then(|l| g.window(l)).map(|w| w.kind)
}

/// Is `caller` (a webview label) the chrome of the window that holds `tab_id`?
#[must_use]
pub fn caller_hosts(caller: &str, tab_id: &str) -> bool {
    kind_of(caller).is_some() && lock(registry()).window_of(tab_id) == Some(caller)
}

fn require_chrome(caller: &tauri::Webview) -> Result<String, String> {
    let label = caller.label();
    if kind_of(label).is_some() && lock(registry()).window(label).is_some() {
        Ok(label.to_owned())
    } else {
        Err("only available to a tab window".into())
    }
}

fn require_main(caller: &tauri::Webview, command: &str) -> Result<(), String> {
    if caller.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err(format!("{command} is only available to the main window"))
    }
}

/// The main window, or the chrome of the window that holds the tab.
fn require_main_or_host(caller: &tauri::Webview, tab_id: &str, command: &str) -> Result<(), String> {
    if caller.label() == MAIN_WINDOW || caller_hosts(caller.label(), tab_id) {
        Ok(())
    } else {
        Err(format!("{command} is only available to the main window or the tab's own window"))
    }
}

/// True for the label of a tab window's own window (`astral-tabwin-*` or `astral-agentwin-*`).
pub fn is_tabwin_label(label: &str) -> bool {
    label.starts_with("astral-tabwin-") || label.starts_with("astral-agentwin-")
}

/// The label of the tab window that is the key window right now, if one is.
/// Menu accelerators use it to reach that window's chrome even when its page
/// webview holds the keyboard focus (#165).
pub fn focused_tabwin_label(app: &AppHandle) -> Option<String> {
    app.webview_windows()
        .into_iter()
        .find(|(label, w)| is_tabwin_label(label) && w.is_focused().unwrap_or(false))
        .map(|(label, _)| label)
}

pub fn set_quitting() {
    if !QUITTING.swap(true, Ordering::SeqCst) {
        persist_now();
    }
}

// ── What the chrome shows ────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabEntry {
    pub tab_id: String,
    pub title: String,
    pub url: String,
    pub active: bool,
    /// Shared with AI right now.
    pub shared: bool,
    /// An agent opened it with `open_tab`.
    pub opened_by_agent: bool,
}

/// Everything a window's chrome draws.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub window_label: String,
    pub kind: WinKind,
    /// `<client> · <project>` for an agent window; the page title for a detached one.
    pub title: String,
    /// The agent the window belongs to (agent windows).
    pub client: Option<String>,
    pub project: Option<String>,
    pub chrome_height: f64,
    pub active_tab_id: Option<String>,
    pub tabs: Vec<TabEntry>,
    /// MCP clients connected right now: when non-empty and a tab is `shared`,
    /// the chrome shows its "an agent can see this tab" banner.
    pub agents: Vec<String>,
    /// Developer mode is on.
    pub developer_mode: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowSummary {
    pub window_label: String,
    pub kind: WinKind,
    pub title: String,
    pub client: Option<String>,
    pub project: Option<String>,
    pub tab_ids: Vec<String>,
    pub active_tab_id: Option<String>,
}

fn summaries() -> Vec<WindowSummary> {
    lock(registry())
        .windows()
        .map(|(label, w)| WindowSummary {
            window_label: label.clone(),
            kind: w.kind,
            title: w.title.clone(),
            client: w.client.clone(),
            project: w.project.clone(),
            tab_ids: w.tabs.clone(),
            active_tab_id: w.active.clone(),
        })
        .collect()
}

fn emit_windows(app: &AppHandle) {
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_WINDOWS, summaries());
}

async fn window_state(app: &AppHandle, label: &str) -> Option<WindowState> {
    let (rec, ids) = {
        let g = lock(registry());
        let w = g.window(label)?.clone();
        let ids = w.tabs.clone();
        (w, ids)
    };
    let mut tabs = Vec::with_capacity(ids.len());
    for id in ids {
        let Some(wv) = app.get_webview(&label_for(&id)) else { continue };
        let url = crate::webview_url::current_url_string(&wv);
        let title = crate::devmcp::engine::title(&wv).await.unwrap_or_default();
        tabs.push(TabEntry {
            active: rec.active.as_deref() == Some(id.as_str()),
            shared: crate::devmcp::is_tab_shared(&id),
            opened_by_agent: crate::devmcp::opened_by_agent_tab(&id),
            title: astral_mcp::capture::clean_text(&title, 200, false),
            url,
            tab_id: id,
        });
    }
    let title = match rec.kind {
        WinKind::Agent => rec.title.clone(),
        WinKind::Detached => tabs.first().map(|t| t.title.clone()).filter(|t| !t.is_empty()).unwrap_or_else(|| rec.title.clone()),
    };
    Some(WindowState {
        window_label: label.to_owned(),
        kind: rec.kind,
        title,
        client: rec.client,
        project: rec.project,
        chrome_height: rec.chrome_h,
        active_tab_id: rec.active,
        tabs,
        agents: crate::devmcp::connected_client_names(),
        developer_mode: crate::devmcp::developer_mode_on(),
    })
}

/// Tell a window's chrome what it shows now. Fire and forget.
fn emit_state(app: &AppHandle, label: &str) {
    let (app, label) = (app.clone(), label.to_owned());
    tauri::async_runtime::spawn(async move {
        if let Some(state) = window_state(&app, &label).await {
            // A detached window's native title follows its page.
            if state.kind == WinKind::Detached && !state.title.is_empty() {
                if let Some(w) = app.get_window(&label) {
                    let _ = w.set_title(&state.title);
                }
            }
            let _ = app.emit_to(EventTarget::webview(&label), EVENT_STATE, state);
        }
    });
}

/// A page in a tab window started or finished loading (called from the tab's
/// page-load handler): refresh that window's chrome.
pub fn page_changed(app: &AppHandle, tab_id: &str) {
    let label = lock(registry()).window_of(tab_id).map(str::to_owned);
    if let Some(label) = label {
        emit_state(app, &label);
    }
}

// ── Geometry ─────────────────────────────────────────────────────────────────

fn inner_logical(win: &Window) -> (f64, f64) {
    let scale = win.scale_factor().unwrap_or(1.0);
    win.inner_size().map_or((1000.0, 700.0), |s| {
        let l = s.to_logical::<f64>(scale);
        (l.width, l.height)
    })
}

/// Put every tab of a window where it belongs: below the chrome bar, as wide
/// as the window; the visible tab shown, the others parked.
fn layout(app: &AppHandle, label: &str) {
    let Some(win) = app.get_window(label) else { return };
    let (iw, ih) = inner_logical(&win);
    let (tabs, active, chrome) = {
        let g = lock(registry());
        let Some(w) = g.window(label) else { return };
        (w.tabs.clone(), w.active.clone(), w.chrome_h)
    };
    let h = (ih - chrome).max(1.0);
    for id in tabs {
        let Some(wv) = app.get_webview(&label_for(&id)) else { continue };
        let _ = wv.set_size(LogicalSize::new(iw.max(1.0), h));
        if active.as_deref() == Some(id.as_str()) {
            let _ = wv.set_position(LogicalPosition::new(0.0, chrome));
            unpark_webview(&wv);
        } else {
            let _ = park_webview(&wv);
        }
    }
}

fn note_bounds(app: &AppHandle, label: &str) {
    let Some(win) = app.get_window(label) else { return };
    let scale = win.scale_factor().unwrap_or(1.0);
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.inner_size()) else { return };
    let (p, s) = (pos.to_logical::<f64>(scale), size.to_logical::<f64>(scale));
    let changed = {
        let mut g = lock(registry());
        let Some(w) = g.window_mut(label) else { return };
        let b = Bounds { x: p.x, y: p.y, w: s.width, h: s.height };
        let changed = w.bounds != Some(b);
        w.bounds = Some(b);
        changed && w.kind == WinKind::Detached
    };
    if changed {
        schedule_save();
    }
}

// ── Persistence ──────────────────────────────────────────────────────────────

/// Is this tab a private (ephemeral) one? Unknown tabs are not.
fn is_private(tab_id: &str) -> bool {
    crate::commands::browser_profile::known_profile_of(tab_id) == Some(astral_mcp::server::TabProfile::Ephemeral)
}

/// Write the detached windows (and the ones still waiting to be restored).
fn persist_now() {
    // A private tab (#213) is never written: not its id, not its window title.
    let mut records = lock(registry()).detached_records_where(|t| !is_private(t));
    let live: Vec<String> = records.iter().map(|r| r.tab_id.clone()).collect();
    records.extend(lock(pending_restores()).values().filter(|r| !live.contains(&r.tab_id) && !is_private(&r.tab_id)).cloned());
    if let Err(e) = model::save(data_path().as_deref(), &records) {
        tracing::warn!("tabwin: {e}");
    }
}

fn schedule_save() {
    if QUITTING.load(Ordering::SeqCst) || SAVE_PENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(SAVE_DELAY).await;
        SAVE_PENDING.store(false, Ordering::SeqCst);
        if !QUITTING.load(Ordering::SeqCst) {
            persist_now();
        }
    });
}

/// The saved window of a panel the canvas is about to reopen, if any.
#[must_use]
pub fn take_restore(tab_id: &str) -> Option<DetachedRecord> {
    if !supported() {
        return None;
    }
    lock(pending_restores()).remove(tab_id)
}

// ── Windows ──────────────────────────────────────────────────────────────────

struct Spec {
    label: String,
    title: String,
    size: (f64, f64),
    pos: Option<(f64, f64)>,
    /// A window the user asked for takes focus; an agent's does not.
    focused: bool,
}

/// Build a tab window. On the main thread, like the PiP window: building a
/// window from an async command's worker thread hangs on macOS (`pip_open`).
async fn build_window(app: &AppHandle, spec: Spec) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let app_for_main = app.clone();
    app.run_on_main_thread(move || {
        let mut b = WebviewWindowBuilder::new(&app_for_main, &spec.label, WebviewUrl::App(CHROME_ENTRY.into()))
            .title(&spec.title)
            .inner_size(spec.size.0, spec.size.1)
            .min_inner_size(MIN_WINDOW.0, MIN_WINDOW.1)
            .resizable(true)
            .focused(spec.focused)
            // The page, not this window, takes a dropped file (as in the main window).
            .disable_drag_drop_handler();
        // macOS: Tauri's default title bar style makes the content view full-size, so the
        // window's inner size and the webviews' y origin include the native title bar and
        // the top of the chrome bar hides under it while the page sits one title bar too
        // high. `Transparent` keeps the native title bar and starts the content below it.
        #[cfg(target_os = "macos")]
        {
            b = b.title_bar_style(tauri::TitleBarStyle::Transparent);
        }
        b = match spec.pos {
            Some((x, y)) => b.position(x, y),
            None => b.center(),
        };
        let built = b.build().map_err(|e| format!("could not open the window: {e}"));
        if let Ok(w) = &built {
            wire_events(&app_for_main, w);
        }
        let _ = tx.send(built.map(|_| ()));
    })
    .map_err(|e| format!("could not reach the main thread to open a window: {e}"))?;
    rx.await.map_err(|_| "the main thread dropped the window request".to_owned())?
}

fn wire_events(app: &AppHandle, window: &WebviewWindow) {
    let app = app.clone();
    let label = window.label().to_owned();
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_) => {
            layout(&app, &label);
            note_bounds(&app, &label);
        }
        WindowEvent::Moved(_) => note_bounds(&app, &label),
        WindowEvent::CloseRequested { api, .. } => {
            if QUITTING.load(Ordering::SeqCst) {
                return;
            }
            // The user closed it: a detached page goes back to the canvas, an agent window's tabs close.
            api.prevent_close();
            let (app, label) = (app.clone(), label.clone());
            tauri::async_runtime::spawn(async move { closed_by_user(&app, &label).await });
        }
        WindowEvent::Destroyed => forget_window(&app, &label),
        _ => {}
    });
}

async fn closed_by_user(app: &AppHandle, label: &str) {
    let tabs = lock(registry()).window(label).map(|w| (w.kind, w.tabs.clone()));
    match tabs {
        Some((WinKind::Detached, tabs)) => {
            for t in tabs {
                if let Err(e) = attach(app, &t).await {
                    tracing::warn!(tab = %t, "tabwin: could not put the tab back, closing it: {e}");
                    let _ = crate::commands::browser::browser_tab_close(app.clone(), t).await;
                }
            }
        }
        Some((WinKind::Agent, tabs)) => {
            for t in tabs {
                let _ = crate::commands::browser::browser_tab_close(app.clone(), t).await;
            }
        }
        None => {}
    }
    if let Some(w) = app.get_window(label) {
        let _ = w.destroy();
    }
}

/// The OS window is gone: drop what we know about it. Tabs still in it went
/// down with it.
fn forget_window(app: &AppHandle, label: &str) {
    if QUITTING.load(Ordering::SeqCst) {
        return;
    }
    let Some(rec) = lock(registry()).remove_window(label) else { return };
    for t in rec.tabs {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = crate::commands::browser::browser_tab_close(app, t).await;
        });
    }
    schedule_save();
    emit_windows(app);
}

fn destroy_window(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_window(label) {
        let _ = w.destroy();
    }
}

fn alloc_detached_label() -> String {
    loop {
        let n = NEXT_DETACHED.fetch_add(1, Ordering::SeqCst);
        let label = format!("{}{n}", model::DETACHED_PREFIX);
        if lock(registry()).window(&label).is_none() {
            return label;
        }
    }
}

fn cascade_origin(app: &AppHandle, nth: usize) -> Option<(f64, f64)> {
    let main = app.get_window(MAIN_WINDOW)?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let p = main.outer_position().ok()?.to_logical::<f64>(scale);
    #[allow(clippy::cast_precision_loss)]
    let step = 28.0 * (nth % 8) as f64;
    Some((p.x + 48.0 + step, p.y + 48.0 + step))
}

/// A remembered position is only used while it is on a monitor that still exists.
fn on_a_monitor(app: &AppHandle, x: f64, y: f64) -> bool {
    app.available_monitors().is_ok_and(|ms| {
        ms.iter().any(|m| {
            let s = m.scale_factor();
            let (p, z) = (m.position().to_logical::<f64>(s), m.size().to_logical::<f64>(s));
            x + 40.0 >= p.x && x <= p.x + z.width - 40.0 && y >= p.y && y <= p.y + z.height - 40.0
        })
    })
}

// ── Detach and attach ────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetachResult {
    pub window_label: String,
}

/// Move a canvas panel's page into a window of its own, without reloading it.
///
/// # Errors
///
/// Anywhere but the main window, on a platform without tab windows (Linux),
/// for a streaming service, an unknown tab or one that is already in a
/// window, or when the window cannot be made or the page cannot be moved.
#[tauri::command]
pub async fn browser_detach(caller: tauri::Webview, app: AppHandle, tab_id: String) -> Result<DetachResult, String> {
    require_main(&caller, "browser_detach")?;
    detach(&app, &tab_id).await.map(|window_label| DetachResult { window_label })
}

/// [`browser_detach`] without the caller check (for the e2e example).
///
/// # Errors
///
/// As [`browser_detach`].
pub async fn detach(app: &AppHandle, tab_id: &str) -> Result<String, String> {
    if !supported() {
        return Err(UNSUPPORTED.into());
    }
    if crate::commands::streaming_app::is_mounted_service_tab(tab_id) {
        return Err("a streaming service cannot be moved to its own window".into());
    }
    let wv = app.get_webview(&label_for(tab_id)).ok_or_else(|| format!("Tab {tab_id} not found"))?;
    if in_own_window(tab_id) {
        return Err(format!("tab {tab_id} is already in its own window"));
    }
    let main = app.get_window(MAIN_WINDOW).ok_or("Main window not found")?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let (pw, ph) = wv.size().map_or((900.0, 640.0), |s| {
        let l = s.to_logical::<f64>(scale);
        (l.width, l.height)
    });
    let chrome = model::DEFAULT_CHROME_DETACHED;
    let size = (pw.clamp(480.0, 2400.0), (ph + chrome).clamp(MIN_WINDOW.1 + chrome, 1600.0));
    let title = {
        let t = crate::devmcp::engine::title(&wv).await.unwrap_or_default();
        let t = model::clean_name(&t);
        if t.is_empty() { crate::webview_url::current_url(&wv).and_then(|u| u.host_str().map(str::to_owned)).unwrap_or_else(|| "Astral".to_owned()) } else { t }
    };
    let label = alloc_detached_label();
    let nth = lock(registry()).windows().count();
    build_window(app, Spec { label: label.clone(), title: title.clone(), size, pos: cascade_origin(app, nth), focused: true }).await?;
    let win = app.get_window(&label).ok_or("the new window disappeared")?;
    let mut rec = WinRec::new(WinKind::Detached, title, None, None);
    rec.tabs = vec![tab_id.to_owned()];
    rec.active = Some(tab_id.to_owned());
    lock(registry()).insert_window(&label, rec);
    if let Err(e) = wv.reparent(&win) {
        lock(registry()).remove_window(&label);
        destroy_window(app, &label);
        return Err(format!("could not move the page to its window: {e}"));
    }
    // The canvas set the page to follow it; here a bar sits above it instead.
    let _ = wv.set_auto_resize(false);
    layout(app, &label);
    note_bounds(app, &label);
    persist_now();
    emit_state(app, &label);
    emit_windows(app);
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_DETACHED, serde_json::json!({ "tabId": tab_id, "windowLabel": label }));
    tracing::info!(tab = %tab_id, window = %label, "tabwin: panel detached");
    Ok(label)
}

/// Put a detached page back in the main window and close its window. The
/// page is moved, not rebuilt.
///
/// # Errors
///
/// From anywhere but the main window or the tab's own window; for a tab that
/// is not in a detached window (an agent's tab has no canvas panel to go
/// back to); or when the page cannot be moved.
#[tauri::command]
pub async fn browser_attach(caller: tauri::Webview, app: AppHandle, tab_id: String) -> Result<(), String> {
    require_main_or_host(&caller, &tab_id, "browser_attach")?;
    attach(&app, &tab_id).await
}

/// [`browser_attach`] without the caller check (for the e2e example).
///
/// # Errors
///
/// As [`browser_attach`].
pub async fn attach(app: &AppHandle, tab_id: &str) -> Result<(), String> {
    let label = lock(registry()).window_of(tab_id).map(str::to_owned).ok_or_else(|| format!("tab {tab_id} is not in its own window"))?;
    if lock(registry()).window(&label).map(|w| w.kind) != Some(WinKind::Detached) {
        return Err("a tab in an agent window has no canvas panel to go back to".into());
    }
    let wv = app.get_webview(&label_for(tab_id)).ok_or_else(|| format!("Tab {tab_id} not found"))?;
    let main = app.get_window(MAIN_WINDOW).ok_or("Main window not found")?;
    wv.reparent(&main).map_err(|e| format!("could not move the page back: {e}"))?;
    // The canvas places it, as for every panel (`commands/browser.rs`): no auto-resize.
    let _ = wv.set_auto_resize(false);
    // Out of sight until the canvas lays it out again (`browser:attached`).
    park_webview(&wv)?;
    {
        let mut g = lock(registry());
        g.remove_tab(tab_id);
        g.remove_window(&label);
    }
    destroy_window(app, &label);
    persist_now();
    emit_windows(app);
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_ATTACHED, serde_json::json!({ "tabId": tab_id }));
    tracing::info!(tab = %tab_id, window = %label, "tabwin: panel attached");
    Ok(())
}

/// Every open tab window.
///
/// # Errors
///
/// From anywhere but the main window.
#[tauri::command]
pub fn tabwin_list(caller: tauri::Webview) -> Result<Vec<WindowSummary>, String> {
    require_main(&caller, "tabwin_list")?;
    Ok(summaries())
}

/// A tab is closing (`browser_tab_close`): take it out of its window, and
/// close the window when it was the last tab.
pub fn on_tab_closed(app: &AppHandle, tab_id: &str) {
    let Some(removed) = lock(registry()).remove_tab(tab_id) else { return };
    let kind = lock(registry()).window(&removed.label).map(|w| w.kind);
    if removed.empty {
        lock(registry()).remove_window(&removed.label);
        destroy_window(app, &removed.label);
    } else {
        layout(app, &removed.label);
        emit_state(app, &removed.label);
    }
    if kind == Some(WinKind::Detached) {
        schedule_save();
        // The canvas panel is going too, but tell it the page is no longer in a window.
        let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_ATTACHED, serde_json::json!({ "tabId": tab_id, "closed": true }));
    }
    emit_windows(app);
}

// ── Agent windows ────────────────────────────────────────────────────────────

/// Open an agent's tab where its request says (#165). `Ok(None)`: the tab
/// belongs on the canvas, and the caller opens it the usual way. `Ok(Some(label))`:
/// it is open, shared by the caller, in that window.
///
/// The window is chosen by [`Registry::route`] from the client name and
/// project, the `window` argument and the `agentWindows` setting.
///
/// # Errors
///
/// A `window` that does not exist or this platform cannot make, or Tauri
/// failing to make the window or the webview.
pub async fn open_routed(
    app: &AppHandle,
    req: &astral_mcp::server::OpenTabRequest,
    agent_windows: bool,
    tab_id: &str,
    url: &url::Url,
    ephemeral: bool,
) -> Result<Option<String>, String> {
    let _gate = build_gate().lock().await;
    let route = lock(registry()).route(req, agent_windows, supported())?;
    let (label, created) = match route {
        Route::Main => return Ok(None),
        Route::Existing(label) => {
            if app.get_window(&label).is_none() {
                lock(registry()).remove_window(&label);
                return Err(format!("window {label} is closed"));
            }
            (label, false)
        }
        Route::Create { label, title, client, project, owner } => {
            let nth = lock(registry()).windows().count();
            let main = app.get_window(MAIN_WINDOW);
            let size = main.as_ref().map_or(DEFAULT_AGENT_WINDOW, |m| {
                let (w, h) = inner_logical(m);
                (w.clamp(MIN_WINDOW.0, DEFAULT_AGENT_WINDOW.0), h.clamp(MIN_WINDOW.1, DEFAULT_AGENT_WINDOW.1))
            });
            build_window(app, Spec { label: label.clone(), title: title.clone(), size, pos: cascade_origin(app, nth + 1), focused: false }).await?;
            lock(registry()).insert_window(&label, WinRec::new(WinKind::Agent, title, client, project).with_owner(owner));
            (label, true)
        }
    };
    let win = app.get_window(&label).ok_or("the window disappeared")?;
    let (iw, ih) = inner_logical(&win);
    let previous = lock(registry()).add_tab(&label, tab_id).flatten();
    let chrome = lock(registry()).window(&label).map_or(model::DEFAULT_CHROME_AGENT, |w| w.chrome_h);
    let profile = ephemeral.then_some(ProfileRequest::Ephemeral);
    let opened = browser_tab_open_in(app, tab_id.to_owned(), Some(url.to_string()), (0.0, chrome, iw, (ih - chrome).max(1.0)), profile, &label).await;
    if let Err(e) = opened {
        let mut g = lock(registry());
        g.remove_tab(tab_id);
        if created {
            g.remove_window(&label);
            drop(g);
            destroy_window(app, &label);
        } else if let Some(p) = previous {
            g.activate(&p);
        }
        return Err(e);
    }
    layout(app, &label);
    emit_state(app, &label);
    emit_windows(app);
    tracing::info!(tab = %tab_id, window = %label, created, "tabwin: agent tab opened in its window");
    Ok(Some(label))
}

/// Show a tab that lives in its own window: make it the visible tab of its
/// window and bring the window forward **within Astral**. Never takes the
/// focus from another app: on macOS the window is ordered front without
/// activating Astral unless Astral is already the active app.
///
/// # Errors
///
/// When the tab is not in a window of its own.
pub async fn activate(app: &AppHandle, tab_id: &str) -> Result<(), String> {
    let (label, previous) = lock(registry()).activate(tab_id).ok_or_else(|| format!("tab {tab_id} is not in its own window"))?;
    if let Some(p) = previous {
        if let Some(wv) = app.get_webview(&label_for(&p)) {
            let _ = park_webview(&wv);
        }
    }
    layout(app, &label);
    emit_state(app, &label);
    emit_windows(app);
    raise(app, &label);
    Ok(())
}

fn raise(app: &AppHandle, label: &str) {
    let Some(win) = app.get_window(label) else { return };
    if win.is_minimized().unwrap_or(false) {
        let _ = win.unminimize();
    }
    #[cfg(target_os = "macos")]
    order_front_without_activating(app, &win);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        let _ = win.show();
    }
}

/// `orderFront:` the window; focus it only when Astral is already the active
/// app, so an agent driving a tab never pulls the user out of another app.
#[cfg(target_os = "macos")]
fn order_front_without_activating(app: &AppHandle, win: &Window) {
    let win = win.clone();
    let _ = app.run_on_main_thread(move || {
        use objc2::runtime::AnyObject;
        let Some(mtm) = objc2::MainThreadMarker::new() else { return };
        if objc2_app_kit::NSApplication::sharedApplication(mtm).isActive() {
            let _ = win.show();
            let _ = win.set_focus();
            return;
        }
        let Ok(ptr) = win.ns_window() else { return };
        if ptr.is_null() {
            return;
        }
        // SAFETY: `ns_window()` is the `NSWindow` this live `WebviewWindow` is
        // backed by (non-null, checked), we are on the main thread (inside
        // `run_on_main_thread`), and `orderFront:` takes a nullable sender.
        // Unlike `makeKeyAndOrderFront:` or `set_focus`, it does not activate the app.
        unsafe {
            let ns: &AnyObject = &*ptr.cast::<AnyObject>();
            let _: () = objc2::msg_send![ns, orderFront: std::ptr::null::<AnyObject>()];
        }
    });
}

// ── Restoring a detached panel ───────────────────────────────────────────────

/// `browser_tab_open` for a panel that was detached when Astral last closed:
/// make its window where it was and open the page in it.
///
/// # Errors
///
/// As `browser_tab_open`. A window that cannot be made is not an error: the
/// panel then opens on the canvas.
pub async fn restore_tab(app: &AppHandle, rec: DetachedRecord, url: Option<String>, profile: Option<ProfileRequest>) -> Result<(), String> {
    let _gate = build_gate().lock().await;
    let pos = on_a_monitor(app, rec.x, rec.y).then_some((rec.x, rec.y));
    let label = if lock(registry()).window(&rec.window_label).is_none() { rec.window_label.clone() } else { alloc_detached_label() };
    let canvas = |url: Option<String>, profile: Option<ProfileRequest>| {
        let (app, tab) = (app.clone(), rec.tab_id.clone());
        async move { browser_tab_open_in(&app, tab, url, (0.0, 0.0, 800.0, 600.0), profile, MAIN_WINDOW).await }
    };
    if build_window(app, Spec { label: label.clone(), title: rec.title.clone(), size: (rec.w, rec.h), pos, focused: false }).await.is_err() {
        return canvas(url, profile).await;
    }
    let mut w = WinRec::new(WinKind::Detached, rec.title.clone(), None, None);
    w.tabs = vec![rec.tab_id.clone()];
    w.active = Some(rec.tab_id.clone());
    lock(registry()).insert_window(&label, w);
    let win = app.get_window(&label).ok_or("the window disappeared")?;
    let (iw, ih) = inner_logical(&win);
    let chrome = model::DEFAULT_CHROME_DETACHED;
    if let Err(e) = browser_tab_open_in(app, rec.tab_id.clone(), url.clone(), (0.0, chrome, iw, (ih - chrome).max(1.0)), profile.clone(), &label).await {
        lock(registry()).remove_window(&label);
        destroy_window(app, &label);
        tracing::warn!(tab = %rec.tab_id, "tabwin: could not restore the window, opening on the canvas: {e}");
        return canvas(url, profile).await;
    }
    layout(app, &label);
    note_bounds(app, &label);
    emit_state(app, &label);
    emit_windows(app);
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_DETACHED, serde_json::json!({ "tabId": rec.tab_id, "windowLabel": label, "restored": true }));
    Ok(())
}

// ── Commands of the windows' own chrome ──────────────────────────────────────

/// What the calling window shows.
///
/// # Errors
///
/// From anything that is not a tab window's chrome.
#[tauri::command]
pub async fn tabwin_info(caller: tauri::Webview, app: AppHandle) -> Result<WindowState, String> {
    let label = require_chrome(&caller)?;
    window_state(&app, &label).await.ok_or_else(|| "this window is closing".to_owned())
}

/// Tell Rust how tall the chrome bar is (CSS px), so the page is placed below it.
///
/// # Errors
///
/// From anything that is not a tab window's chrome, or for a height outside 16 to 400.
#[tauri::command]
pub fn tabwin_set_chrome_height(caller: tauri::Webview, app: AppHandle, height: f64) -> Result<(), String> {
    let label = require_chrome(&caller)?;
    if !height.is_finite() || !(16.0..=400.0).contains(&height) {
        return Err("the chrome height must be between 16 and 400".into());
    }
    if let Some(w) = lock(registry()).window_mut(&label) {
        w.chrome_h = height.round();
    }
    layout(&app, &label);
    Ok(())
}

/// Back, forward, reload or navigate the window's own tab.
///
/// # Errors
///
/// From anything that is not the chrome of the window holding `tab_id`, an unknown action, or the navigation failing.
#[tauri::command]
pub async fn tabwin_nav(caller: tauri::Webview, app: AppHandle, tab_id: String, action: String, url: Option<String>) -> Result<(), String> {
    if !caller_hosts(caller.label(), &tab_id) {
        return Err("tabwin_nav is only available to the tab's own window".into());
    }
    let wv = app.get_webview(&label_for(&tab_id)).ok_or_else(|| format!("Tab {tab_id} not found"))?;
    use crate::devmcp::engine::{self, History};
    match action.as_str() {
        "back" => engine::history(&wv, History::Back).await,
        "forward" => engine::history(&wv, History::Forward).await,
        "reload" => engine::history(&wv, History::Reload).await,
        "hardReload" => crate::commands::browser_site_data::hard_reload_webview(&wv).await,
        "navigate" => crate::commands::browser::browser_tab_navigate(app.clone(), tab_id, url.ok_or("navigate needs a url")?).await,
        other => Err(format!("unknown action {other:?}")),
    }
}

/// Show another tab of an agent window.
///
/// # Errors
///
/// From anything that is not the chrome of the window holding `tab_id`.
#[tauri::command]
pub async fn tabwin_activate_tab(caller: tauri::Webview, app: AppHandle, tab_id: String) -> Result<(), String> {
    if !caller_hosts(caller.label(), &tab_id) {
        return Err("tabwin_activate_tab is only available to the tab's own window".into());
    }
    // From the user's own click: the window is in front already.
    let (label, previous) = lock(registry()).activate(&tab_id).ok_or("tab not found")?;
    if let Some(p) = previous {
        if let Some(wv) = app.get_webview(&label_for(&p)) {
            let _ = park_webview(&wv);
        }
    }
    layout(&app, &label);
    emit_state(&app, &label);
    emit_windows(&app);
    Ok(())
}

/// Close a tab of an agent window (the last one closes the window).
///
/// # Errors
///
/// From anything that is not the chrome of the window holding `tab_id`, or for a detached window's tab (use `browser_attach`).
#[tauri::command]
pub async fn tabwin_close_tab(caller: tauri::Webview, app: AppHandle, tab_id: String) -> Result<(), String> {
    if !caller_hosts(caller.label(), &tab_id) {
        return Err("tabwin_close_tab is only available to the tab's own window".into());
    }
    if kind_of_tab(&tab_id) != Some(WinKind::Agent) {
        return Err("close a detached tab by putting it back (browser_attach)".into());
    }
    crate::commands::browser::browser_tab_close(app, tab_id).await
}

/// The "shared with AI" switch of the window's own tab.
///
/// # Errors
///
/// From anything that is not the chrome of the window holding `tab_id`, or for an id that is not a tab.
#[tauri::command]
pub fn tabwin_set_shared(caller: tauri::Webview, app: AppHandle, tab_id: String, shared: bool) -> Result<(), String> {
    if !caller_hosts(caller.label(), &tab_id) {
        return Err("tabwin_set_shared is only available to the tab's own window".into());
    }
    crate::devmcp::set_tab_shared(&tab_id, shared)?;
    if let Some(label) = lock(registry()).window_of(&tab_id).map(str::to_owned) {
        emit_state(&app, &label);
    }
    Ok(())
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

/// Load the saved windows and hook the main window's close: with a tab window
/// open Tauri would not exit when the main window goes, and the windows must
/// be written down before they go.
pub fn init(app: &AppHandle) {
    let saved = model::load(data_path().as_deref());
    let highest = saved.iter().filter_map(|r| r.window_label.strip_prefix(model::DETACHED_PREFIX)?.parse::<u64>().ok()).max().unwrap_or(0);
    NEXT_DETACHED.store(highest + 1, Ordering::SeqCst);
    if supported() {
        lock(pending_restores()).extend(saved.into_iter().map(|r| (r.tab_id.clone(), r)));
    }
    if let Some(main) = app.get_window(MAIN_WINDOW) {
        let app = app.clone();
        main.on_window_event(move |event| match event {
            WindowEvent::CloseRequested { .. } => set_quitting(),
            WindowEvent::Destroyed => {
                set_quitting();
                let labels: Vec<String> = lock(registry()).windows().map(|(l, _)| l.clone()).collect();
                for l in labels {
                    destroy_window(&app, &l);
                }
            }
            _ => {}
        });
    }
    let _ = app;
    // A panel that never came back asking for its window is not coming.
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(RESTORE_GRACE).await;
        let had = std::mem::take(&mut *lock(pending_restores()));
        if !had.is_empty() && !QUITTING.load(Ordering::SeqCst) {
            persist_now();
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn tabwin_labels_are_recognised() {
        assert!(super::is_tabwin_label("astral-tabwin-3"));
        assert!(super::is_tabwin_label("astral-agentwin-claude-code-x"));
        assert!(!super::is_tabwin_label("main"));
        assert!(!super::is_tabwin_label("panel-a"));
    }

    use super::*;

    #[test]
    fn the_chrome_may_only_use_its_own_windows_tab() {
        let mut g = lock(registry());
        g.insert_window("astral-agentwin-test-mod", {
            let mut w = WinRec::new(WinKind::Agent, "T".into(), None, None);
            w.tabs = vec!["panel-mod-1".into()];
            w
        });
        drop(g);
        assert!(caller_hosts("astral-agentwin-test-mod", "panel-mod-1"));
        assert!(!caller_hosts("astral-agentwin-other", "panel-mod-1"), "another window's chrome");
        assert!(!caller_hosts("main", "panel-mod-1"), "main is not a tab window");
        assert!(!caller_hosts("astral-agentwin-test-mod", "panel-elsewhere"));
        assert!(in_own_window("panel-mod-1") && label_in_own_window("astral-tab-panel-mod-1"));
        assert_eq!(window_of("panel-mod-1"), "astral-agentwin-test-mod");
        assert_eq!(window_of("panel-canvas"), "main");
        assert_eq!(kind_of_tab("panel-mod-1"), Some(WinKind::Agent));
        assert_eq!(kind_of_tab("panel-canvas"), None);
        lock(registry()).remove_window("astral-agentwin-test-mod");
        assert!(!in_own_window("panel-mod-1"));
    }

    #[test]
    fn a_private_tab_is_known_as_private_and_forgotten_with_its_tab() {
        use crate::commands::browser_profile::{forget, remember};
        use astral_mcp::server::TabProfile;
        assert!(!is_private("panel-priv-unknown"), "an unknown tab is not private");
        remember("panel-priv-1", TabProfile::Ephemeral);
        remember("panel-priv-2", TabProfile::Default);
        assert!(is_private("panel-priv-1"));
        assert!(!is_private("panel-priv-2"));
        forget("panel-priv-1");
        forget("panel-priv-2");
    }

    #[test]
    fn restores_are_taken_once() {
        let rec = DetachedRecord { tab_id: "panel-r1".into(), window_label: "astral-tabwin-9".into(), title: "x".into(), x: 0.0, y: 0.0, w: 800.0, h: 600.0 };
        lock(pending_restores()).insert("panel-r1".into(), rec.clone());
        if supported() {
            assert_eq!(take_restore("panel-r1"), Some(rec));
        }
        assert_eq!(take_restore("panel-r1"), None);
    }
}
