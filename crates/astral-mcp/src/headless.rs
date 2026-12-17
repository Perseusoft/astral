//! Replaying saved tests outside the app (`astral-test`, #37).
//!
//! A headless runner has no MCP socket, no client and no user: it implements
//! [`Host`] over some browser (Chrome or Lightpanda, driven over CDP) and
//! calls [`HeadlessRunner::run`] once per test. The replay goes
//! through exactly what `test_run` goes through — `savedexec::prepare` finds
//! the test, its project, env and credentials and opens the tab;
//! `savedexec::execute` runs the script in the same sandbox, with the same
//! `astral.test` recording, evidence, redaction and `report.json` /
//! `report.html` as in the app. Only the host differs.
//!
//! The runner's settings are [`headless_settings`]: Developer mode on, every
//! tool group on, scope `browser` (every tab the runner opened). There is no
//! user browsing session to protect: the runner starts each test in a fresh
//! browser context, and the code it runs is the project's own committed
//! test.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::Value;

use crate::policy::{Groups, Scope, Settings};
use crate::savedexec::{new_run_id, report_of_run, PlayRequest, RunControl};
use crate::server::{Handler, Host, Shared};

/// The session id the runner's calls are recorded under.
const SESSION: u64 = 1;

/// Settings of a headless run: everything on, every opened tab reachable.
#[must_use]
pub fn headless_settings() -> Settings {
    headless_settings_with(false)
}

/// [`headless_settings`], with the `fetch` group (`astral.fetch`: requests with
/// the page's session, any method) on only when the caller asked for it.
#[must_use]
pub fn headless_settings_with(allow_fetch: bool) -> Settings {
    Settings {
        enabled: true,
        scope: Scope::Browser,
        groups: Groups {
            read: true,
            navigate: true,
            interact: true,
            network: true,
            console: true,
            screenshot: true,
            evaluate: true,
            // Off: a test that sends writes from the page needs `--allow-fetch`
            // (see `headless_settings_with`).
            fetch: allow_fetch,
            // Off: a test that puts project files into a page needs
            // `--allow-upload` (`BrowserHost::with_upload` in astral-test).
            upload: false,
            // Off: a test that sends messages on a page's WebSocket needs
            // `--allow-stream-send` (`BrowserHost::with_stream_send` in astral-test).
            stream_send: false,
            tabs_manage: false,
            password_fields: true,
            script: true,
            tests: true,
            services: false,
            requests: false,
        },
        compact_tools: false,
        test_runs_keep: *crate::policy::TEST_RUNS_KEEP_RANGE.end(),
        ..Settings::default()
    }
}

/// One saved test to replay.
#[derive(Debug, Clone)]
pub struct HeadlessRequest {
    /// The saved test's id (`.astral/tests/<id>.astral.js`).
    pub id: String,
    /// The project folder (the one holding `.astral/`).
    pub project_root: PathBuf,
    /// An env of `.astral/config.json` (or an http(s) URL); `None`: the
    /// test's own, else the config's default.
    pub env: Option<String>,
    /// `off` | `steps` | `actions` | `video`, over the test's own.
    pub record: Option<String>,
    /// The whole run's time limit.
    pub timeout: Duration,
    /// The viewport of this cell of the test × viewport matrix (#39);
    /// `None`: the engine's own size.
    pub viewport: Option<crate::layout::Viewport>,
    /// Check the layout after the test (`layoutCheck` of the test, its
    /// `tests.<id>` entry or the collection).
    pub layout_check: bool,
    /// The guide's language (`--lang`): captions, the texts of the test's
    /// `<id>.guide.json` and the browser's locale. `None`: as the script says.
    pub lang: Option<crate::guide::Lang>,
}

/// Where a headless replay stopped short.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stage {
    /// Finding the test, its env and credentials, or opening its tab: no
    /// run was recorded.
    Prepare,
    /// The script could not be run to the end (it did not start, or the
    /// sandbox gave up); a report may still exist.
    Run,
}

/// What a replay produced.
#[derive(Debug, Clone)]
pub struct HeadlessOutcome {
    /// The replay's run id (`play-…`).
    pub run_id: String,
    /// The tab the test ran in (still open: the caller closes it).
    pub tab_id: Option<String>,
    /// The run folder under [`Host::test_runs_dir`], when a run was
    /// recorded.
    pub report_id: Option<String>,
    /// `run_script`'s result object (`ok`, `result` | `error`/`errorKind`,
    /// `logs`, `tests`, …), or where and why it stopped short.
    pub result: Result<Value, (Stage, String)>,
}

/// Replays saved tests on a host, one at a time.
pub struct HeadlessRunner<H: Host> {
    shared: Arc<Shared<H>>,
    current: Mutex<Option<Arc<RunControl>>>,
}

impl<H: Host> HeadlessRunner<H> {
    /// A runner whose runs and reports name `client` (e.g. `astral-test`).
    pub fn new(host: Arc<H>, client: &str) -> Self {
        let shared = Arc::new(Shared::detached(host, None));
        shared.name_session(SESSION, client.to_owned());
        Self { shared, current: Mutex::new(None) }
    }

    /// The host behind the runner.
    #[must_use]
    pub fn host(&self) -> &Arc<H> {
        &self.shared.host
    }

    /// Replay one saved test, to the end. The host's
    /// [`Host::on_test_progress`] sees every step as it happens and
    /// [`Host::on_test_finished`] the end.
    pub async fn run(&self, req: &HeadlessRequest) -> HeadlessOutcome {
        let handler = Handler::for_session(Arc::clone(&self.shared), SESSION);
        let control = RunControl::new(new_run_id(), req.id.clone(), 0, false);
        let run_id = control.run_id.clone();
        let play = PlayRequest {
            id: req.id.clone(),
            project_root: Some(req.project_root.clone()),
            env: req.env.clone(),
            record: req.record.clone(),
            slow_mo_ms: None,
            step_mode: false,
            tab_id: None,
            viewport: req.viewport.clone(),
            layout_check: Some(req.layout_check),
            lang: req.lang,
        };
        let prepared = match handler.prepare(&play, Arc::clone(&control), req.timeout).await {
            Ok(p) => p,
            Err(e) => return HeadlessOutcome { run_id, tab_id: None, report_id: None, result: Err((Stage::Prepare, e)) },
        };
        let tab_id = Some(prepared.tab.clone());
        self.shared.register_control(&control);
        *self.current.lock().unwrap_or_else(PoisonError::into_inner) = Some(Arc::clone(&control));
        let out = handler.execute(prepared).await;
        *self.current.lock().unwrap_or_else(PoisonError::into_inner) = None;
        self.shared.unregister_control(&run_id);
        let report_id = report_of_run(&run_id).filter(|r| r != &run_id);
        let result = out.map(crate::server::Out::into_script_value).map_err(|e| (Stage::Run, e));
        HeadlessOutcome { run_id, tab_id, report_id, result }
    }

    /// Stop the replay running now (Ctrl-C): it ends at its next step or
    /// action and its report is written, marked stopped.
    pub fn stop_current(&self) {
        if let Some(c) = self.current.lock().unwrap_or_else(PoisonError::into_inner).as_ref() {
            c.stop();
        }
    }
}

/// Serve one MCP session on `read`/`write` with `host`: the background
/// service `astrald` does this for each authenticated connection (#160), with
/// a fresh host per connection. The session's client name is `client` until the
/// peer's `initialize` names it. Returns when the peer hangs up.
///
/// # Errors
///
/// The MCP handshake failed.
pub async fn serve_session<H, R, W>(host: Arc<H>, audit: Option<crate::audit::AuditLog>, client: &str, read: R, write: W) -> Result<(), String>
where
    H: Host,
    R: tokio::io::AsyncRead + Unpin + Send + 'static,
    W: tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    use rmcp::ServiceExt as _;
    let shared = Arc::new(Shared::detached(host, audit));
    shared.name_session(SESSION, client.to_owned());
    let handler = Handler::for_session(Arc::clone(&shared), SESSION);
    let running = handler.serve((read, write)).await.map_err(|e| format!("the MCP session did not start: {e}"))?;
    let _ = running.waiting().await;
    shared.forget_session(SESSION);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::policy::{tab_reachable, TabKind, ToolGroup};

    #[test]
    fn headless_settings_reach_every_browser_tab_and_allow_tests() {
        let s = headless_settings();
        assert!(tab_reachable(&s, TabKind::Browser, false, false));
        assert!(!tab_reachable(&s, TabKind::Streaming, true, false));
        for g in [ToolGroup::Tests, ToolGroup::Network, ToolGroup::Console, ToolGroup::Errors] {
            assert!(s.groups.allows(g), "{g:?}");
        }
        assert!(crate::savedexec::tests_on(&s));
        assert_eq!(s.test_runs_keep(), 1000);
        assert!(!s.groups.fetch, "astral.fetch is off unless asked for");
        assert!(headless_settings_with(true).groups.fetch);
        assert!(!headless_settings_with(true).groups.upload, "astral.upload is off unless asked for");
    }
}
