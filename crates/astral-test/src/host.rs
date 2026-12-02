//! [`astral_mcp::server::Host`] over a browser reached by CDP: the seam
//! that lets a saved test written in the app run unchanged in CI.
//!
//! | `Host` | here |
//! |---|---|
//! | `open_tab` | `Target.createTarget` (about:blank) in the test's browser context → `attachToTarget {flatten}` → install `capture.js` (page world) and `agent.js` (isolated world) → `Page.navigate` |
//! | `call_isolated` / `drain_page` | `astral_mcp::cdp::Session::call_function` (isolated world, or the page world on a browser without isolated worlds) |
//! | `page_streams` | the page hook's streams (`capture.js`), merged with the `Network.webSocket*` events kept per tab: a Worker's sockets are only seen this way (#161) |
//! | `navigate`, `page_state`, `screenshot`, `native_input` | `astral_mcp::cdp::Session` (`Target.getTargetInfo` for the browser's URL and title) |
//! | `renders` | `false` on `lite`: evidence is DOM snapshots |
//! | `set_viewport` | `Emulation.setDeviceMetricsOverride` + `setTouchEmulationEnabled` + `setUserAgentOverride` (#39) |
//! | `set_locale` | `Emulation.setLocaleOverride` + `Emulation.setUserAgentOverride {acceptLanguage}` (guide `--lang`) |
//! | `action_cues` | never overridden: `None`, so no cue call and no wait (#112) |
//! | `secret_get` | always an error: there is no keychain in CI |
//! | `test_runs_dir` | `--out` |
//! | `on_test_progress` | the runner's step events |
//!
//! Each test gets a fresh browser context ([`BrowserHost::begin_test`]):
//! no cookie, storage or cache crosses from one test to the next.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use astral_mcp::cdp::{self, Channel, Session, SessionState, World};
use astral_mcp::hub::DevHub;
use astral_mcp::input::{NativeInput, NativeReport};
use astral_mcp::layout::{Applied, Emulation, Measured, Viewport};
use astral_mcp::policy::{Settings, TabKind};
use astral_mcp::scripts::{self, CaptureConfig};
use astral_mcp::server::{Activity, ClientEvent, Host, NavAction, PageState, TabInfo, TabProfile};
use serde_json::{json, Value};
use url::Url;

use crate::engine::ws::{is_unsupported, Conn};

/// What `secret_get` says: the keychain is the app's, never the runner's.
pub const NO_KEYCHAIN: &str = "astral-test cannot read the OS keychain: a credential stored with {\"keychain\": …} only works in the Astral app. \
For CI, reference it as {\"env\": \"ASTRAL_TEST_<NAME>\"} (set the variable as a CI secret) or {\"local\": \"<key>\"} (.astral/secrets.local.json, gitignored) in .astral/config.json";

/// Per-step progress, as the runner wants it.
pub type ProgressSink = Box<dyn Fn(astral_mcp::savedexec::TestProgress) + Send + Sync>;

/// A CDP channel on one attached tab.
#[derive(Clone)]
pub struct TabChannel {
    conn: Arc<Conn>,
    session: String,
}

impl Channel for TabChannel {
    async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        self.conn.call(method, params, Some(&self.session)).await
    }
}

struct Tab {
    target: String,
    session: String,
    state: Arc<SessionState>,
    /// The browser has no isolated worlds (some CDP implementations): the
    /// agent library runs in the page's world instead.
    page_world_only: AtomicBool,
}

/// The headless host.
pub struct BrowserHost {
    conn: Arc<Conn>,
    hub: DevHub,
    settings: Settings,
    runs_dir: PathBuf,
    project: PathBuf,
    capture_key: String,
    renders: bool,
    tabs: Mutex<BTreeMap<String, Arc<Tab>>>,
    context: Mutex<Option<String>>,
    next_tab: AtomicU64,
    progress: ProgressSink,
    notes: Mutex<Vec<String>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl BrowserHost {
    /// Turn the `fetch` group (`astral.fetch`) on or off; off by default.
    #[must_use]
    pub fn with_fetch(mut self, on: bool) -> Self {
        self.settings.groups.fetch = on;
        self
    }

    /// Turn the `upload` group (`astral.upload`) on or off; off by default. On,
    /// a test may put files of its own project folder into a page.
    #[must_use]
    pub fn with_upload(mut self, on: bool) -> Self {
        self.settings.groups.upload = on;
        self
    }

    /// Turn the `streamSend` group (`astral.streams.send`) on or off; off by
    /// default. On, a test may send a message on a WebSocket its page opened.
    #[must_use]
    pub fn with_stream_send(mut self, on: bool) -> Self {
        self.settings.groups.stream_send = on;
        self
    }

    /// `renders`: the engine produces pixels (screenshots) — `false` for
    /// Lightpanda.
    pub fn new(conn: Arc<Conn>, runs_dir: PathBuf, project: PathBuf, renders: bool, progress: ProgressSink) -> Self {
        Self {
            conn,
            hub: DevHub::new(),
            settings: astral_mcp::headless::headless_settings(),
            runs_dir,
            project,
            capture_key: format!("__astral_devmcp_{}", random_hex()),
            renders,
            tabs: Mutex::new(BTreeMap::new()),
            context: Mutex::new(None),
            next_tab: AtomicU64::new(1),
            progress,
            notes: Mutex::new(Vec::new()),
        }
    }

    /// Things the engine could not do as the app would (said once each).
    #[must_use]
    pub fn take_notes(&self) -> Vec<String> {
        std::mem::take(&mut *lock(&self.notes))
    }

    fn note(&self, n: String) {
        let mut g = lock(&self.notes);
        if !g.contains(&n) {
            g.push(n);
        }
    }

    /// A fresh browser context for the next test (cookies, storage, cache).
    /// A browser that cannot make one keeps the default context, noted.
    pub async fn begin_test(&self) {
        match self.conn.call("Target.createBrowserContext", json!({ "disposeOnDetach": true }), None).await {
            Ok(v) => *lock(&self.context) = v.get("browserContextId").and_then(Value::as_str).map(str::to_owned),
            Err(e) => {
                *lock(&self.context) = None;
                self.note(format!("the browser could not create an isolated context per test ({e}): tests share cookies and storage"));
            }
        }
    }

    /// Close the test's tabs and context.
    pub async fn end_test(&self) {
        let tabs: Vec<(String, Arc<Tab>)> = std::mem::take(&mut *lock(&self.tabs)).into_iter().collect();
        for (_, t) in tabs {
            let _ = tokio::time::timeout(Duration::from_secs(3), self.conn.call("Target.closeTarget", json!({ "targetId": t.target }), None)).await;
            self.conn.unregister(&t.session);
        }
        let ctx = lock(&self.context).take();
        if let Some(c) = ctx {
            let _ = tokio::time::timeout(Duration::from_secs(3), self.conn.call("Target.disposeBrowserContext", json!({ "browserContextId": c }), None)).await;
        }
    }

    fn tab(&self, id: &str) -> Result<Arc<Tab>, String> {
        lock(&self.tabs).get(id).cloned().ok_or_else(|| format!("no tab {id}"))
    }

    fn session(&self, t: &Tab) -> Session<TabChannel> {
        Session::new(TabChannel { conn: Arc::clone(&self.conn), session: t.session.clone() }, Arc::clone(&t.state))
    }

    /// The browser's URL and title of a tab (not the page's claim).
    async fn target_info(&self, t: &Tab) -> Result<(String, String), String> {
        let v = self.conn.call("Target.getTargetInfo", json!({ "targetId": t.target }), None).await?;
        let info = v.get("targetInfo").ok_or("no target info")?;
        Ok((
            info.get("url").and_then(Value::as_str).unwrap_or_default().to_owned(),
            info.get("title").and_then(Value::as_str).unwrap_or_default().to_owned(),
        ))
    }

    /// Run a body in the agent's world: isolated, or the page's on a browser
    /// without isolated worlds (switched once, noted).
    async fn call_agent_world(&self, t: &Tab, body: &str, args: &[(&str, String)]) -> Result<Option<String>, String> {
        let s = self.session(t);
        if !t.page_world_only.load(Ordering::Relaxed) {
            match s.call_function(World::Isolated, body, args).await {
                Err(e) if is_unsupported(&e) => {
                    t.page_world_only.store(true, Ordering::Relaxed);
                    self.note(format!("this browser has no isolated JS worlds ({e}): Astral's page library runs in the page's own world"));
                }
                other => return other,
            }
        }
        s.call_function(World::Page, body, args).await
    }

    /// Run a function body in a tab's page world (the probe's checks).
    ///
    /// # Errors
    ///
    /// No such tab, the page threw, or the protocol error.
    pub async fn eval_page(&self, tab_id: &str, body: &str) -> Result<Option<String>, String> {
        let t = self.tab(tab_id)?;
        within(Duration::from_secs(10), self.session(&t).call_function(World::Page, body, &[])).await
    }

    async fn install(&self, t: &Tab) -> Result<(), String> {
        let s = self.session(t);
        let capture = scripts::capture_source(&self.capture_key, &CaptureConfig { bodies: true, full: true, slow_api_ms: self.settings.slow_api_ms() });
        // The protocol's own view of WebSockets: it also sees the ones a Worker opens, which the
        // page hook never does. A browser without it (Lightpanda) keeps the page hook alone.
        if let Err(e) = s.watch_sockets().await {
            self.note(format!("this browser does not report WebSockets over the DevTools protocol ({e}): sockets opened in a Worker are not seen"));
        }
        match s.install(&capture, scripts::AGENT_JS).await {
            Ok(()) => Ok(()),
            Err(e) if is_unsupported(&e) => {
                // No per-document scripts: the agent library is prepended to
                // every call anyway; only the page capture (network/console
                // evidence) is missing.
                self.note(format!("this browser cannot install scripts for new documents ({e}): network and console evidence is not captured"));
                Ok(())
            }
            Err(e) => Err(e),
        }
    }
}

fn random_hex() -> String {
    use std::hash::{BuildHasher as _, Hasher as _};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
    format!("{:016x}", h.finish())
}

async fn within<T>(timeout: Duration, f: impl std::future::Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(timeout, f).await.unwrap_or_else(|_| Err(format!("the page did not answer within {} s", timeout.as_secs())))
}

impl Host for BrowserHost {
    fn settings(&self) -> Settings {
        self.settings
    }

    fn hub(&self) -> &DevHub {
        &self.hub
    }

    async fn list_tabs(&self) -> Vec<TabInfo> {
        let tabs: Vec<(String, Arc<Tab>)> = lock(&self.tabs).iter().map(|(k, v)| (k.clone(), Arc::clone(v))).collect();
        let mut out = Vec::with_capacity(tabs.len());
        for (id, t) in tabs {
            if self.conn.is_detached(&t.session) {
                continue;
            }
            let (url, title) = self.target_info(&t).await.unwrap_or_default();
            out.push(TabInfo { id, title: astral_mcp::capture::clean_text(&title, 200, false), url, kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Ephemeral, window: "main".into() });
        }
        out
    }

    async fn call_isolated(&self, tab_id: &str, op: &str, args_json: String, timeout: Duration) -> Result<String, String> {
        let t = self.tab(tab_id)?;
        within(timeout, self.call_agent_world(&t, &scripts::call_body_for(op), &[("op", op.to_owned()), ("args", args_json)])).await?.ok_or_else(|| "the page returned nothing".to_owned())
    }

    async fn drain_page(&self, tab_id: &str) -> Result<Option<String>, String> {
        let t = self.tab(tab_id)?;
        within(Duration::from_secs(3), self.session(&t).call_function(World::Page, scripts::CAPTURE_DRAIN_BODY, &[("key", self.capture_key.clone())])).await
    }

    async fn page_fetch(&self, tab_id: &str, req: String, timeout: Duration) -> Result<String, String> {
        let t = self.tab(tab_id)?;
        within(timeout, self.session(&t).call_function(World::Page, scripts::CAPTURE_FETCH_BODY, &[("key", self.capture_key.clone()), ("req", req)]))
            .await?
            .ok_or_else(|| "the page returned nothing".to_owned())
    }

    /// The page hook's streams, plus the WebSockets only the DevTools protocol
    /// saw (a Worker's): `Network.webSocket*` events kept per tab.
    async fn page_streams(&self, tab_id: &str, req: String, timeout: Duration) -> Result<String, String> {
        let t = self.tab(tab_id)?;
        let parsed: Value = serde_json::from_str(&req).map_err(|e| e.to_string())?;
        let op = parsed.get("op").and_then(Value::as_str).unwrap_or_default();
        let id = parsed.get("id").and_then(Value::as_str).unwrap_or_default();
        let sockets = t.state.sockets();
        if id.starts_with(astral_mcp::streams::NATIVE_PREFIX) {
            return match op {
                "messages" => sockets.messages(&parsed),
                _ => Err("this socket was only seen by the browser's DevTools protocol (it lives in a Worker or was opened before capture): stream_send only works on a WebSocket the page opened in its main frame".into()),
            };
        }
        let call = |req: &str| {
            let s = self.session(&t);
            let req = req.to_owned();
            async move { within(timeout, s.call_function(World::Page, scripts::CAPTURE_STREAMS_BODY, &[("key", self.capture_key.clone()), ("req", req)])).await }
        };
        let raw = call(&req).await?.ok_or_else(|| "the page returned nothing".to_owned())?;
        match op {
            "list" => sockets.merge_list(&raw),
            "messages" if id.is_empty() => {
                // Which protocol sockets the page hook also saw: from its own list.
                let list_raw = call(r#"{"op":"list"}"#).await?.ok_or_else(|| "the page returned nothing".to_owned())?;
                let list: Value = serde_json::from_str(&list_raw).map_err(|_| "the page returned a malformed stream list".to_owned())?;
                let page_list = list.get("streams").and_then(Value::as_array).cloned().unwrap_or_default();
                sockets.merge_messages(&raw, &parsed, &page_list)
            }
            _ => Ok(raw),
        }
    }

    async fn navigate(&self, tab_id: &str, action: NavAction) -> Result<(), String> {
        let t = self.tab(tab_id)?;
        let s = self.session(&t);
        within(Duration::from_secs(30), async {
            match action {
                NavAction::Url(u) => s.navigate(u.as_str()).await,
                NavAction::Back => s.history(cdp::History::Back).await,
                NavAction::Forward => s.history(cdp::History::Forward).await,
                NavAction::Reload => s.history(cdp::History::Reload).await,
                NavAction::HardReload => s.hard_reload().await,
            }
        })
        .await
    }

    /// The headless browser has one window and every tab is already
    /// ephemeral, so `window: "main"` and `profile: "ephemeral"` are what it
    /// does anyway; anything else is refused rather than ignored.
    async fn open_tab_with(&self, url: Url, req: astral_mcp::server::OpenTabRequest) -> Result<String, String> {
        if req.window.as_deref().is_some_and(|w| w != "main") {
            return Err("the headless runner has a single window: window can only be \"main\"".to_owned());
        }
        if req.profile.as_ref().is_some_and(|p| *p != TabProfile::Ephemeral) {
            return Err("the headless runner only opens ephemeral tabs".to_owned());
        }
        self.open_tab(url).await
    }

    async fn open_tab(&self, url: Url) -> Result<String, String> {
        let mut p = json!({ "url": "about:blank" });
        if let Some(c) = lock(&self.context).clone() {
            p["browserContextId"] = json!(c);
        }
        let target = self.conn.call("Target.createTarget", p, None).await?.get("targetId").and_then(Value::as_str).map(str::to_owned).ok_or("the browser opened no tab")?;
        let session = self
            .conn
            .call("Target.attachToTarget", json!({ "targetId": target, "flatten": true }), None)
            .await?
            .get("sessionId")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or("the browser did not attach to the new tab")?;
        let state = Arc::new(SessionState::default());
        self.conn.register(&session, Arc::clone(&state));
        let t = Arc::new(Tab { target, session, state, page_world_only: AtomicBool::new(false) });
        let s = self.session(&t);
        s.ensure_page_enabled().await?;
        self.install(&t).await?;
        let id = format!("tab-{}", self.next_tab.fetch_add(1, Ordering::Relaxed));
        lock(&self.tabs).insert(id.clone(), Arc::clone(&t));
        s.navigate(url.as_str()).await?;
        Ok(id)
    }

    async fn screenshot(&self, tab_id: &str, full_page: bool) -> Result<Vec<u8>, String> {
        if !self.renders {
            return Err("this engine (Lightpanda) does not render pages: no screenshots; the run keeps DOM snapshots instead".into());
        }
        let t = self.tab(tab_id)?;
        let height = if full_page {
            let raw = self
                .call_agent_world(&t, "return String(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));", &[])
                .await?;
            raw.and_then(|s| s.parse::<f64>().ok()).filter(|h| h.is_finite() && *h > 0.0).map(|h| h.min(16_384.0))
        } else {
            None
        };
        within(Duration::from_secs(15), self.session(&t).screenshot(height)).await
    }

    async fn screenshot_region(&self, tab_id: &str, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
        if !self.renders {
            return Err("this engine (Lightpanda) does not render pages: no screenshots".into());
        }
        let t = self.tab(tab_id)?;
        within(Duration::from_secs(15), self.session(&t).screenshot_region(region, scale)).await
    }

    fn renders(&self) -> bool {
        self.renders
    }

    /// `Emulation.setDeviceMetricsOverride` (size, DPR, `mobile`),
    /// `Emulation.setTouchEmulationEnabled` and
    /// `Emulation.setUserAgentOverride` on the tab's session. On `lite`
    /// (Lightpanda) whatever the engine refuses is reported `notEmulated`
    /// instead of failing the run: it does not lay out pages anyway, and its
    /// layout checks are skipped.
    async fn set_viewport(&self, tab_id: &str, viewport: Option<&Viewport>) -> Result<Emulation, String> {
        let t = self.tab(tab_id)?;
        let limit = Duration::from_secs(5);
        let Some(vp) = viewport else {
            for (m, p) in [("Emulation.clearDeviceMetricsOverride", json!({})), ("Emulation.setTouchEmulationEnabled", json!({ "enabled": false }))] {
                let _ = within(limit, self.conn.call(m, p, Some(&t.session))).await;
            }
            return Ok(Emulation { size: Applied::Emulated, dpr: Applied::Emulated, touch: Applied::Emulated, user_agent: None, measured: None, notes: vec!["reset to the engine's own viewport".into()] });
        };
        let soft = !self.renders;
        let mut e = Emulation::full(vp);
        let metrics = json!({ "width": vp.width, "height": vp.height, "deviceScaleFactor": vp.dpr, "mobile": vp.mobile(), "screenWidth": vp.width, "screenHeight": vp.height });
        if let Err(err) = within(limit, self.conn.call("Emulation.setDeviceMetricsOverride", metrics, Some(&t.session))).await {
            if !(soft || is_unsupported(&err)) {
                return Err(err);
            }
            e.size = Applied::NotEmulated;
            e.dpr = Applied::NotEmulated;
            e.notes.push(format!("this engine did not emulate the size and DPR ({err})"));
        }
        let touch = if vp.touch { json!({ "enabled": true, "maxTouchPoints": 5 }) } else { json!({ "enabled": false }) };
        if let Err(err) = within(limit, self.conn.call("Emulation.setTouchEmulationEnabled", touch, Some(&t.session))).await {
            e.touch = Applied::NotEmulated;
            e.notes.push(format!("this engine did not emulate touch ({err})"));
        }
        if let Some(ua) = &vp.user_agent {
            if let Err(err) = within(limit, self.conn.call("Emulation.setUserAgentOverride", json!({ "userAgent": ua }), Some(&t.session))).await {
                e.user_agent = Some(Applied::NotEmulated);
                e.notes.push(format!("this engine did not emulate the user agent ({err})"));
            }
        }
        if let Ok(Some(raw)) = within(limit, self.call_agent_world(&t, astral_mcp::layout::MEASURE_BODY, &[])).await {
            e.measured = serde_json::from_str::<Value>(&raw).ok().as_ref().and_then(Measured::of);
        }
        Ok(e)
    }

    /// `Emulation.setLocaleOverride` (Intl and date/number formats) and
    /// `Emulation.setUserAgentOverride {acceptLanguage}` (`navigator.language`
    /// and the `Accept-Language` header of every request), so an app that
    /// picks its language from either answers in it. The user agent string is
    /// the tab's own, read first, so a viewport's UA is kept. `None` clears
    /// both. An engine that refuses (Lightpanda) is an error: the run goes on
    /// and says so.
    async fn set_locale(&self, tab_id: &str, locale: Option<&str>) -> Result<(), String> {
        let t = self.tab(tab_id)?;
        let limit = Duration::from_secs(5);
        let ua = within(limit, self.call_agent_world(&t, "return navigator.userAgent;", &[])).await?.filter(|u| !u.is_empty()).ok_or("the page did not tell its user agent")?;
        let (loc, accept) = match locale {
            Some(l) => (json!({ "locale": l }), if l == "en" { "en".to_owned() } else { format!("{l},en") }),
            None => (json!({}), String::new()),
        };
        within(limit, self.conn.call("Emulation.setLocaleOverride", loc, Some(&t.session))).await?;
        within(limit, self.conn.call("Emulation.setUserAgentOverride", json!({ "userAgent": ua, "acceptLanguage": accept }), Some(&t.session))).await?;
        Ok(())
    }

    async fn page_state(&self, tab_id: &str) -> Result<PageState, String> {
        let t = self.tab(tab_id)?;
        let url = match self.target_info(&t).await {
            Ok((u, _)) => u,
            Err(_) => self.session(&t).page_state().await?.0,
        };
        // A context torn down mid-navigation means "loading".
        let loading = !matches!(self.call_agent_world(&t, "return document.readyState;", &[]).await, Ok(Some(ref s)) if s == "complete");
        Ok(PageState { url, loading })
    }

    async fn native_input(&self, tab_id: &str, input: NativeInput) -> Result<NativeReport, String> {
        let t = self.tab(tab_id)?;
        let s = self.session(&t);
        within(Duration::from_secs(20), async {
            match &input {
                NativeInput::Click { x, y, count } => s.click(*x, *y, *count).await?,
                NativeInput::Keys(strokes) => s.keys(strokes).await?,
            }
            // Headless: no window, but CDP input needs neither focus nor one.
            Ok(NativeReport { app_active: true, window_key: true, on_screen: true })
        })
        .await
    }

    fn on_client(&self, _event: ClientEvent) {}

    fn on_activity(&self, _event: Activity) {}

    fn test_runs_dir(&self) -> Option<PathBuf> {
        Some(self.runs_dir.clone())
    }

    /// Task sessions need a data folder of their own; `--out` is the user's
    /// folder, so none is created next to it.
    fn tasks_dir(&self) -> Option<PathBuf> {
        None
    }

    fn user_projects(&self) -> Vec<PathBuf> {
        vec![self.project.clone()]
    }

    /// The project the tests live in is the one folder uploads read from
    /// (there is no MCP client here to name roots, and no Settings).
    fn upload_folders(&self) -> Vec<astral_mcp::upload::AllowedRoot> {
        vec![astral_mcp::upload::AllowedRoot { path: self.project.clone(), allow_ignored: false }]
    }

    /// The repository is the source of truth in CI: keep trusting the test's
    /// header (see `project::scan_tests`). Changes to `.astral/` need review.
    fn read_only_trust(&self) -> astral_mcp::approvals::ReadOnlyTrust {
        astral_mcp::approvals::ReadOnlyTrust::Header
    }

    fn secret_get(&self, _key: &str) -> Result<Option<String>, String> {
        Err(NO_KEYCHAIN.into())
    }

    fn on_test_progress(&self, event: astral_mcp::savedexec::TestProgress) {
        (self.progress)(event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_keychain_message_says_what_to_do_in_ci() {
        assert!(NO_KEYCHAIN.contains("ASTRAL_TEST_") && NO_KEYCHAIN.contains("secrets.local.json"));
    }

    /// Action cues are for the person watching a tab in Astral. A headless run
    /// keeps the trait's `None` default: no cue call, no wait, timings as before.
    /// `BrowserHost` cannot be built without a browser, so the guard reads the
    /// crate's own sources: the name must not appear as an identifier at all.
    #[test]
    fn the_headless_host_never_draws_cues() {
        let needle = ["action", "_cues"].concat();
        let mut hits = vec![];
        let mut dirs = vec![std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/src"))];
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(&d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    dirs.push(p);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    let src = std::fs::read_to_string(&p).unwrap();
                    // Doc comments may name it; code may not.
                    if src.lines().any(|l| !l.trim_start().starts_with("//") && l.contains(needle.as_str())) {
                        hits.push(p);
                    }
                }
            }
        }
        assert!(hits.is_empty(), "astral-test must not implement or call the Host cue hook: {hits:?}");
    }

    #[test]
    fn capture_keys_differ() {
        assert_ne!(random_hex(), random_hex());
    }
}
