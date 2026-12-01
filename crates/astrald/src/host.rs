//! The service's [`Host`]: astral-test's headless browser host, started only
//! when a run opens its first tab and closed when the connection ends, plus
//! the app's own folders, approvals and keychain.
//!
//! | `Host` | here |
//! |---|---|
//! | `settings` | the app's saved Developer settings, scope `browser` (the service has no user tab to protect) |
//! | `open_tab` | launches Chrome/Chromium (Lightpanda only with `ASTRAL_LIGHTPANDA` set) on first use, then astral-test's `BrowserHost` |
//! | page calls | the `BrowserHost`, or "no tab" before a browser exists |
//! | `test_runs_dir`, `tests_dir`, `user_projects`, `upload_folders` | the app's (`<data dir>/astral/…`): runs show up in Astral |
//! | `read_only_trust` | the app's approval store (never a test's own header) |
//! | `secret_get` | the OS keychain, scope `astral-test`, as in the app; never returned to the agent |
//!
//! Chrome is started with `--remote-debugging-pipe` (Unix): the protocol runs
//! on two pipes to this process and no DevTools port is opened, so no other
//! local process can drive the browser. Windows keeps the loopback port (not
//! verified on Windows); Lightpanda, only with `ASTRAL_LIGHTPANDA`, has no pipe
//! mode and keeps its loopback port too.
//!
//! **The grant** ([`Grant`]): the token the connection authenticated with. Every
//! page call, tab opening and keychain read first checks that it is still the
//! token on disk; Stop (a new token and epoch) or Developer mode off (no token)
//! fails the call and marks the host revoked, which ends the connection and
//! closes the browser (`proxy::serve`, which also re-checks every
//! [`GRANT_RECHECK`] while a connection is open, for a step that waits).

use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use astral_mcp::approvals::{ApprovalStore, ReadOnlyTrust};
use astral_mcp::hub::DevHub;
use astral_mcp::input::{NativeInput, NativeReport};
use astral_mcp::layout::{Emulation, Viewport};
use astral_mcp::policy::{Scope, Settings};
use astral_mcp::server::{Activity, ClientEvent, Host, NavAction, OpenTabRequest, PageState, TabInfo};
use astral_mcp::transport::{self, DevPaths};
use astral_test::cli::EngineKind;
use astral_test::engine::{self, discover, Engine, Transport};
use astral_test::host::BrowserHost;
use url::Url;

/// What the agent is told when no browser can be found or started.
pub const NO_BROWSER: &str = "The background service found no Chrome or Chromium to run this test headless. Install Google Chrome or Chromium (or set ASTRAL_CHROME), or open Astral and run the test there.";

struct Live {
    host: BrowserHost,
    engine: Mutex<Option<Engine>>,
}

/// What the agent is told when its grant was revoked mid-run.
pub const REVOKED: &str = "Access was revoked in Astral (Stop, or Developer mode turned off): the background service ended this run. Restart the MCP server to connect again.";

/// How often an open connection re-checks its grant (besides every page call).
pub const GRANT_RECHECK: Duration = Duration::from_secs(2);

/// The token a connection authenticated with, and whether it was revoked since.
pub struct Grant {
    paths: DevPaths,
    token: String,
    revoked: tokio::sync::watch::Sender<bool>,
}

impl Grant {
    /// The grant of a connection that authenticated with `token`.
    #[must_use]
    pub fn new(paths: DevPaths, token: String) -> Self {
        Self { paths, token, revoked: tokio::sync::watch::Sender::new(false) }
    }

    /// Is `token` still the one on disk? Reads one small file.
    fn holds(&self) -> bool {
        !self.token.is_empty() && transport::read_token(&self.paths).is_ok_and(|t| t == self.token)
    }
}

/// One connection's host.
pub struct DaemonHost {
    settings: Settings,
    /// `<data dir>/astral`.
    data: Option<PathBuf>,
    live: tokio::sync::OnceCell<Live>,
    idle_hub: DevHub,
    /// Lightpanda was asked for (`ASTRAL_LIGHTPANDA`): no screenshots.
    lite: bool,
    /// The dev directory: where started browsers are listed (`reap`).
    dev_dir: Option<PathBuf>,
    /// The connection's grant; `None` in tests that need none.
    grant: Option<Grant>,
}

/// The app's saved Developer settings (`<data dir>/astral/devmcp-settings.json`).
#[must_use]
pub fn app_settings() -> Settings {
    dirs::data_dir()
        .map(|d| d.join("astral").join("devmcp-settings.json"))
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

impl DaemonHost {
    /// A host with the app's settings and folders.
    #[must_use]
    pub fn new(settings: Settings, dev_dir: PathBuf) -> Self {
        let mut h = Self::with_data_dir(settings, dirs::data_dir().map(|d| d.join("astral")));
        h.dev_dir = Some(dev_dir);
        h
    }

    /// As [`Self::new`], with the app's data folder given (tests).
    #[must_use]
    pub fn with_data_dir(mut settings: Settings, data: Option<PathBuf>) -> Self {
        settings.scope = Scope::Browser;
        let lite = discover::process_env(discover::ENV_LIGHTPANDA).is_some();
        Self { settings, data, live: tokio::sync::OnceCell::new(), idle_hub: DevHub::new(), lite, dev_dir: None, grant: None }
    }

    /// Tie the host to the grant its connection authenticated with.
    #[must_use]
    pub fn with_grant(mut self, grant: Grant) -> Self {
        self.grant = Some(grant);
        self
    }

    /// Fail when the grant was revoked (and mark it, which ends the connection).
    ///
    /// # Errors
    ///
    /// [`REVOKED`].
    pub fn check_grant(&self) -> Result<(), String> {
        let Some(g) = &self.grant else { return Ok(()) };
        if *g.revoked.borrow() || !g.holds() {
            g.revoked.send_replace(true);
            return Err(REVOKED.to_owned());
        }
        Ok(())
    }

    /// Resolves once the grant is found revoked; never without a grant.
    pub async fn revoked(&self) {
        match &self.grant {
            Some(g) => {
                let mut rx = g.revoked.subscribe();
                let _ = rx.wait_for(|r| *r).await;
            }
            None => std::future::pending().await,
        }
    }

    async fn live(&self) -> Result<&Live, String> {
        self.live.get_or_try_init(|| self.launch()).await
    }

    async fn launch(&self) -> Result<Live, String> {
        let env: discover::Env<'_> = &discover::process_env;
        let found = discover::find(env);
        let kind = if self.lite { EngineKind::Lite } else { EngineKind::Cdp };
        let plan = engine::plan(Some(kind), None, &found).map_err(|_| NO_BROWSER.to_owned())?;
        let eng = Engine::start_with(&plan, env, Transport::Pipe).await.map_err(|e| format!("The background service could not start the browser ({}). Open Astral and run the test there.", e.message))?;
        if let (Some(dir), Some(l)) = (&self.dev_dir, eng.launched.as_ref()) {
            if let Some(pid) = l.pid() {
                crate::reap::record(dir, pid, l.profile_path());
            }
        }
        let runs = self.test_runs_dir().unwrap_or_else(std::env::temp_dir);
        let project = self.data.clone().unwrap_or_else(std::env::temp_dir);
        let g = self.settings.groups;
        let host = BrowserHost::new(std::sync::Arc::clone(&eng.conn), runs, project, eng.info.screenshots, Box::new(|_| {}))
            .with_fetch(g.fetch)
            .with_upload(g.upload)
            .with_stream_send(g.stream_send);
        host.begin_test().await;
        Ok(Live { host, engine: Mutex::new(Some(eng)) })
    }

    /// A browser was started for this connection.
    #[must_use]
    pub fn browser_started(&self) -> bool {
        self.live.initialized()
    }

    /// Close the tabs, the browser context and the browser, if one was started.
    pub async fn shutdown(&self) {
        let Some(live) = self.live.get() else { return };
        live.host.end_test().await;
        let eng = live.engine.lock().unwrap_or_else(PoisonError::into_inner).take();
        if let Some(e) = eng {
            let pid = e.launched.as_ref().and_then(astral_test::engine::launch::Launched::pid);
            e.shutdown().await;
            if let (Some(dir), Some(pid)) = (&self.dev_dir, pid) {
                crate::reap::forget(dir, pid);
            }
        }
    }

    fn no_tab(tab_id: &str) -> String {
        format!("no tab {tab_id}")
    }
}

impl Host for DaemonHost {
    fn settings(&self) -> Settings {
        self.settings
    }

    fn hub(&self) -> &DevHub {
        self.live.get().map_or(&self.idle_hub, |l| l.host.hub())
    }

    async fn list_tabs(&self) -> Vec<TabInfo> {
        match self.live.get() {
            Some(l) => l.host.list_tabs().await,
            None => Vec::new(),
        }
    }

    async fn call_isolated(&self, tab_id: &str, op: &str, args_json: String, timeout: Duration) -> Result<String, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.call_isolated(tab_id, op, args_json, timeout).await
    }

    async fn drain_page(&self, tab_id: &str) -> Result<Option<String>, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.drain_page(tab_id).await
    }

    async fn page_fetch(&self, tab_id: &str, req: String, timeout: Duration) -> Result<String, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.page_fetch(tab_id, req, timeout).await
    }

    async fn page_streams(&self, tab_id: &str, req: String, timeout: Duration) -> Result<String, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.page_streams(tab_id, req, timeout).await
    }

    async fn navigate(&self, tab_id: &str, action: NavAction) -> Result<(), String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.navigate(tab_id, action).await
    }

    async fn open_tab_with(&self, url: Url, req: OpenTabRequest) -> Result<String, String> {
        self.check_grant()?;
        self.live().await?.host.open_tab_with(url, req).await
    }

    async fn open_tab(&self, url: Url) -> Result<String, String> {
        self.check_grant()?;
        self.live().await?.host.open_tab(url).await
    }

    async fn screenshot(&self, tab_id: &str, full_page: bool) -> Result<Vec<u8>, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.screenshot(tab_id, full_page).await
    }

    async fn screenshot_region(&self, tab_id: &str, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.screenshot_region(tab_id, region, scale).await
    }

    fn renders(&self) -> bool {
        self.live.get().map_or(!self.lite, |l| l.host.renders())
    }

    async fn set_viewport(&self, tab_id: &str, viewport: Option<&Viewport>) -> Result<Emulation, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.set_viewport(tab_id, viewport).await
    }

    async fn set_locale(&self, tab_id: &str, locale: Option<&str>) -> Result<(), String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.set_locale(tab_id, locale).await
    }

    async fn page_state(&self, tab_id: &str) -> Result<PageState, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.page_state(tab_id).await
    }

    async fn native_input(&self, tab_id: &str, input: NativeInput) -> Result<NativeReport, String> {
        self.check_grant()?;
        self.live.get().ok_or_else(|| Self::no_tab(tab_id))?.host.native_input(tab_id, input).await
    }

    fn on_client(&self, _event: ClientEvent) {}

    fn on_activity(&self, _event: Activity) {}

    fn test_runs_dir(&self) -> Option<PathBuf> {
        self.data.as_ref().map(|d| d.join("test-runs"))
    }

    fn tests_dir(&self) -> Option<PathBuf> {
        self.data.as_ref().map(|d| d.join("tests"))
    }

    fn user_projects(&self) -> Vec<PathBuf> {
        let Some(p) = self.data.as_ref().map(|d| d.join("projects.json")) else { return Vec::new() };
        astral_mcp::project::load_projects(&p).into_iter().map(|e| PathBuf::from(e.root)).collect()
    }

    fn upload_folders(&self) -> Vec<astral_mcp::upload::AllowedRoot> {
        let Some(p) = self.data.as_ref().map(|d| d.join("upload-folders.json")) else { return Vec::new() };
        astral_mcp::upload::load_folders(&p).iter().map(astral_mcp::upload::UploadFolder::root).collect()
    }

    /// The app's approval store: only a person's approval in Astral lets a
    /// `readOnly` test run on a protected env.
    fn read_only_trust(&self) -> ReadOnlyTrust {
        self.data.as_ref().map_or(ReadOnlyTrust::Nobody, |d| ReadOnlyTrust::Store(ApprovalStore::new(d.join(astral_mcp::approvals::STORE_FILE))))
    }

    fn secret_get(&self, key: &str) -> Result<Option<String>, String> {
        // Never a keychain read for a grant Stop has revoked.
        self.check_grant()?;
        identity_broker::SecretStore::get(astral_mcp::project::KEYCHAIN_SCOPE, key).map_err(|e| format!("could not read the keychain: {e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn nothing_starts_a_browser_but_opening_a_tab() {
        let tmp = tempfile::tempdir().unwrap();
        let h = DaemonHost::with_data_dir(Settings { enabled: true, ..Settings::default() }, Some(tmp.path().to_path_buf()));
        assert_eq!(h.settings().scope, Scope::Browser, "no user tab to protect");
        assert!(h.list_tabs().await.is_empty());
        assert!(h.call_isolated("tab-1", "x", "{}".into(), Duration::from_secs(1)).await.unwrap_err().contains("no tab"));
        assert!(h.page_state("tab-1").await.is_err());
        assert!(!h.browser_started());
        assert_eq!(h.test_runs_dir(), Some(tmp.path().join("test-runs")));
        assert_eq!(h.tests_dir(), Some(tmp.path().join("tests")));
        assert!(h.user_projects().is_empty());
        assert!(matches!(h.read_only_trust(), ReadOnlyTrust::Store(_)), "the app's approvals, never the test's header");
        h.shutdown().await;
    }

    /// Security L2: a revoked grant fails the next page call and keychain read,
    /// and marks the host revoked (which ends the connection).
    #[tokio::test]
    async fn stop_revokes_a_running_connection() {
        let tmp = tempfile::tempdir().unwrap();
        let dev = DevPaths::in_dir(tmp.path().join("dev"));
        transport::prepare_dir(&dev).unwrap();
        let token = transport::load_credentials(&dev).unwrap();
        let h = DaemonHost::with_data_dir(Settings { enabled: true, ..Settings::default() }, Some(tmp.path().to_path_buf())).with_grant(Grant::new(dev.clone(), token));
        assert_eq!(h.check_grant(), Ok(()));
        assert!(h.call_isolated("tab-1", "x", "{}".into(), Duration::from_secs(1)).await.unwrap_err().contains("no tab"), "still allowed");
        // Stop: a new token and epoch.
        transport::write_credentials(&dev, &transport::new_token().unwrap()).unwrap();
        assert_eq!(h.call_isolated("tab-1", "x", "{}".into(), Duration::from_secs(1)).await.unwrap_err(), REVOKED);
        assert_eq!(h.secret_get("k").unwrap_err(), REVOKED, "no keychain read after Stop");
        tokio::time::timeout(Duration::from_secs(1), h.revoked()).await.expect("the host reports the revocation");
        // Developer mode off: no token at all, still revoked.
        transport::cleanup(&dev);
        assert!(h.check_grant().is_err());
    }

    #[test]
    fn the_app_project_list_is_read() {
        let tmp = tempfile::tempdir().unwrap();
        let proj = tmp.path().join("p");
        std::fs::create_dir_all(&proj).unwrap();
        astral_mcp::project::save_projects(&tmp.path().join("projects.json"), &[astral_mcp::project::ProjectEntry { root: proj.display().to_string(), added_at: 1 }]).unwrap();
        let h = DaemonHost::with_data_dir(Settings::default(), Some(tmp.path().to_path_buf()));
        assert_eq!(h.user_projects(), vec![proj]);
    }
}
