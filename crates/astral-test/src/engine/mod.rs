//! Which browser a run drives, and getting it to the point where it answers
//! the DevTools protocol.
//!
//! | engine | browser | screenshots | notes |
//! |---|---|---|---|
//! | `lite` | Lightpanda (`lightpanda serve`, if installed) | no: DOM snapshots | no rendering, fast start, small memory; AGPL-3.0, run as a separate process only |
//! | `cdp` | a DevTools endpoint (`--cdp-url`) or a local Chrome/Chromium/Edge launched headless | yes | full fidelity |
//!
//! Default: `lite` when Lightpanda is installed, else `cdp` (`--cdp-url`, or
//! an installed Chrome-family browser), else exit 3 with how to install one.

pub mod discover;
pub mod launch;
pub mod ws;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::cli::{parse_cdp_url, CdpTarget, EngineKind};
use crate::events::EngineRef;
use crate::Fatal;

/// How to get a browser.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Plan {
    /// Launch Lightpanda.
    Lite(PathBuf),
    /// Launch a Chrome-family browser headless.
    Launch(PathBuf),
    /// Connect to an existing endpoint.
    Connect(CdpTarget),
}

impl Plan {
    #[must_use]
    pub fn kind(&self) -> EngineKind {
        match self {
            Self::Lite(_) => EngineKind::Lite,
            Self::Launch(_) | Self::Connect(_) => EngineKind::Cdp,
        }
    }
}

/// What to install when nothing is found.
pub const INSTALL_HINT: &str = "install one of: Lightpanda (lite engine, https://lightpanda.io: put `lightpanda` on PATH or set ASTRAL_LIGHTPANDA=/path/to/lightpanda), \
or Google Chrome / Chromium / Microsoft Edge (cdp engine; or set ASTRAL_CHROME=/path/to/chrome), \
or pass --cdp-url ws://host:port/devtools/browser/… of a browser you started. astral-test never downloads a browser.";

/// Pick the engine from the flags and what is installed.
///
/// # Errors
///
/// A bad `--cdp-url` (exit 2), or the engine asked for (or any engine) is
/// not available (exit 3, with an install hint).
pub fn plan(engine: Option<EngineKind>, cdp_url: Option<&str>, found: &discover::Found) -> Result<Plan, Fatal> {
    let connect = cdp_url.map(parse_cdp_url).transpose()?;
    match (engine, connect) {
        (Some(EngineKind::Lite), Some(_)) => Err(Fatal::usage("--cdp-url drives an existing browser: it goes with --engine cdp, not lite")),
        (_, Some(t)) => Ok(Plan::Connect(t)),
        (Some(EngineKind::Lite), None) => found.lightpanda.clone().map(Plan::Lite).ok_or_else(|| {
            Fatal::engine(format!("the lite engine needs Lightpanda, which was not found{}", bad_env(found)))
                .with_hint("install Lightpanda (https://lightpanda.io) and put `lightpanda` on PATH or set ASTRAL_LIGHTPANDA=/path/to/lightpanda; or use --engine cdp")
        }),
        (Some(EngineKind::Cdp), None) => found.chrome.clone().map(Plan::Launch).ok_or_else(|| {
            Fatal::engine(format!("the cdp engine found no Chrome, Chromium or Edge{}", bad_env(found)))
                .with_hint("install Google Chrome, Chromium or Microsoft Edge (or set ASTRAL_CHROME=/path/to/chrome), or pass --cdp-url of a running browser")
        }),
        (None, None) => found
            .lightpanda
            .clone()
            .map(Plan::Lite)
            .or_else(|| found.chrome.clone().map(Plan::Launch))
            .ok_or_else(|| Fatal::engine(format!("no browser engine found{}", bad_env(found))).with_hint(INSTALL_HINT)),
    }
}

fn bad_env(found: &discover::Found) -> String {
    if found.bad_env.is_empty() {
        String::new()
    } else {
        format!(" ({})", found.bad_env.join("; "))
    }
}

/// How a launched Chrome is talked to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Transport {
    /// A DevTools WebSocket on a loopback port (`--remote-debugging-port=0`).
    #[default]
    WebSocket,
    /// A pipe pair (`--remote-debugging-pipe`): no port at all. Unix only; on
    /// other systems it falls back to [`Transport::WebSocket`]. Only for a
    /// launched Chrome: Lightpanda and `--cdp-url` keep their socket.
    Pipe,
}

/// A browser answering CDP.
pub struct Engine {
    pub kind: EngineKind,
    pub conn: Arc<ws::Conn>,
    pub launched: Option<launch::Launched>,
    pub info: EngineRef,
}

impl Engine {
    /// Launch or connect, then ask the browser what it is.
    ///
    /// # Errors
    ///
    /// The browser did not start, or does not answer (exit 3).
    pub async fn start(plan: &Plan, env: discover::Env<'_>) -> Result<Self, Fatal> {
        Self::start_with(plan, env, Transport::WebSocket).await
    }

    /// [`Self::start`], choosing how a launched Chrome is talked to.
    ///
    /// # Errors
    ///
    /// As [`Self::start`].
    pub async fn start_with(plan: &Plan, env: discover::Env<'_>, transport: Transport) -> Result<Self, Fatal> {
        let t0 = Instant::now();
        #[cfg(unix)]
        if let (Plan::Launch(bin), Transport::Pipe) = (plan, transport) {
            let (l, conn) = launch::chrome_piped(bin, launch::chrome_needs_no_sandbox(env)).map_err(Fatal::engine)?;
            // A piped Chrome has no "listening" line: its first answer is the sign it is up.
            let version = match tokio::time::timeout(launch::START_TIMEOUT, conn.call("Browser.getVersion", json!({}), None)).await {
                Ok(Ok(v)) => v,
                Ok(Err(e)) => return Err(Fatal::engine(format!("{} does not answer the DevTools protocol on its pipe: {e}\n{}", bin.display(), l.stderr_tail()))),
                Err(_) => return Err(Fatal::engine(format!("{} did not answer on its DevTools pipe within {} s:\n{}", bin.display(), launch::START_TIMEOUT.as_secs(), l.stderr_tail()))),
            };
            return Ok(Self::assemble(plan, conn, Some(l), &version, t0));
        }
        #[cfg(not(unix))]
        let _ = transport;
        let (launched, url) = match plan {
            Plan::Lite(bin) => {
                let l = launch::lightpanda(bin, env).await.map_err(|e| Fatal::engine(e).with_hint("check that `lightpanda serve` works on this machine (astral-test doctor)"))?;
                let u = l.ws_url.clone();
                (Some(l), u)
            }
            Plan::Launch(bin) => {
                let l = launch::chrome(bin, launch::chrome_needs_no_sandbox(env))
                    .await
                    .map_err(|e| Fatal::engine(e).with_hint("in a container running as root set ASTRAL_CHROME_NO_SANDBOX=1; or point --cdp-url at a browser you started"))?;
                let u = l.ws_url.clone();
                (Some(l), u)
            }
            Plan::Connect(CdpTarget::Ws(u)) => (None, u.to_string()),
            Plan::Connect(CdpTarget::Http(u)) => {
                let host = u.host_str().unwrap_or("127.0.0.1").to_owned();
                let port = u.port_or_known_default().unwrap_or(9222);
                let ws = launch::ws_from_http(&host, port).await.map_err(|e| Fatal::engine(format!("--cdp-url {u}: {e}")))?;
                (None, ws)
            }
        };
        let conn = match ws::Conn::connect(&url).await {
            Ok(c) => c,
            Err(e) => {
                let tail = launched.as_ref().map(launch::Launched::stderr_tail).filter(|t| !t.is_empty()).map(|t| format!("\n{t}")).unwrap_or_default();
                return Err(Fatal::engine(format!("{e}{tail}")));
            }
        };
        let version = conn.call("Browser.getVersion", json!({}), None).await.map_err(|e| Fatal::engine(format!("the browser does not answer the DevTools protocol: {e}")))?;
        Ok(Self::assemble(plan, conn, launched, &version, t0))
    }

    fn assemble(plan: &Plan, conn: Arc<ws::Conn>, launched: Option<launch::Launched>, version: &Value, t0: Instant) -> Self {
        let kind = plan.kind();
        let info = EngineRef {
            kind: kind.as_str().to_owned(),
            product: product_of(version),
            launched: launched.is_some(),
            binary: launched.as_ref().map(|l| l.binary.display().to_string()),
            start_ms: u64::try_from(t0.elapsed().as_millis()).unwrap_or(u64::MAX),
            screenshots: kind == EngineKind::Cdp,
        };
        Self { kind, conn, launched, info }
    }

    /// Close the browser (only one this run launched; a `--cdp-url` browser
    /// is left running).
    pub async fn shutdown(self) {
        if let Some(l) = self.launched {
            let _ = tokio::time::timeout(Duration::from_secs(2), self.conn.call("Browser.close", json!({}), None)).await;
            l.shutdown(Duration::from_secs(2)).await;
        }
    }

    /// Why the engine is unusable now, if it is (connection closed).
    #[must_use]
    pub fn dead(&self) -> Option<String> {
        self.conn.closed()
    }
}

/// `product` of `Browser.getVersion` (`HeadlessChrome/142.0.…`, `Lightpanda/…`).
#[must_use]
pub fn product_of(v: &Value) -> String {
    v.get("product").and_then(Value::as_str).filter(|s| !s.is_empty()).unwrap_or("unknown").chars().take(120).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use discover::Found;

    fn found(lp: bool, chrome: bool) -> Found {
        Found { lightpanda: lp.then(|| PathBuf::from("/bin/lightpanda")), chrome: chrome.then(|| PathBuf::from("/bin/chrome")), bad_env: vec![] }
    }

    #[test]
    fn default_prefers_lite_then_chrome_then_fails_with_exit_3() {
        assert_eq!(plan(None, None, &found(true, true)).unwrap(), Plan::Lite("/bin/lightpanda".into()));
        assert_eq!(plan(None, None, &found(false, true)).unwrap(), Plan::Launch("/bin/chrome".into()));
        let e = plan(None, None, &found(false, false)).unwrap_err();
        assert_eq!(e.exit, crate::Exit::Engine);
        assert!(e.hint.as_deref().is_some_and(|h| h.contains("never downloads")));
    }

    #[test]
    fn explicit_engines_and_cdp_url() {
        assert_eq!(plan(Some(EngineKind::Cdp), None, &found(true, true)).unwrap(), Plan::Launch("/bin/chrome".into()));
        assert_eq!(plan(Some(EngineKind::Lite), None, &found(false, true)).unwrap_err().exit, crate::Exit::Engine);
        assert_eq!(plan(Some(EngineKind::Cdp), None, &found(true, false)).unwrap_err().exit, crate::Exit::Engine);
        assert!(matches!(plan(None, Some("ws://127.0.0.1:9222/devtools/browser/x"), &found(true, true)).unwrap(), Plan::Connect(CdpTarget::Ws(_))));
        assert!(matches!(plan(Some(EngineKind::Cdp), Some("http://127.0.0.1:9222"), &found(false, false)).unwrap(), Plan::Connect(CdpTarget::Http(_))));
        assert_eq!(plan(Some(EngineKind::Lite), Some("ws://x:1"), &found(true, true)).unwrap_err().exit, crate::Exit::Usage);
        assert_eq!(plan(None, Some("nope"), &found(true, true)).unwrap_err().exit, crate::Exit::Usage);
    }

    #[test]
    fn bad_env_variables_are_named() {
        let f = Found { bad_env: vec!["ASTRAL_CHROME=/x is not a file".into()], ..Found::default() };
        assert!(plan(Some(EngineKind::Cdp), None, &f).unwrap_err().message.contains("ASTRAL_CHROME=/x"));
    }

    #[test]
    fn products() {
        assert_eq!(product_of(&json!({ "product": "HeadlessChrome/142.0.0.0" })), "HeadlessChrome/142.0.0.0");
        assert_eq!(product_of(&json!({})), "unknown");
    }
}
