//! `astral-test doctor [--probe]`: is this machine and project ready to run
//! the tests, and what is not?
//!
//! Checks the project, its config, its tests, every credential's secret
//! source (named, never valued), `.astral/secrets.local.json` being
//! gitignored, and the engines. `--probe` starts the engine and walks
//! through every CDP capability a replay uses against a tiny local page:
//! that is the Lightpanda spike (`astral-test doctor --engine lite --probe`).
//!
//! Exit: 0 ready (warnings allowed), 2 project/config problem, 3 no usable
//! engine or a failed probe.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use astral_mcp::input::NativeInput;
use astral_mcp::server::{Host as _, NavAction};
use serde::Serialize;
use serde_json::{json, Value};

use crate::cli::DoctorArgs;
use crate::engine::{self, discover, Engine, Plan};
use crate::events::SCHEMA_VERSION;
use crate::host::BrowserHost;
use crate::project;
use crate::{Exit, VERSION};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    Ok,
    Warn,
    Fail,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub area: &'static str,
    pub name: String,
    pub level: Level,
    pub detail: String,
    /// Which exit code a failure of this check means.
    #[serde(skip)]
    pub exit: Exit,
}

fn check(area: &'static str, name: impl Into<String>, level: Level, detail: impl Into<String>, exit: Exit) -> Check {
    Check { area, name: name.into(), level, detail: detail.into(), exit }
}

/// Project, config, tests and credentials.
#[must_use]
pub fn project_checks(path: &Path) -> Vec<Check> {
    let mut v = Vec::new();
    let root = match project::find_root(path) {
        Ok(r) => r,
        Err(e) => {
            v.push(check("project", "project", Level::Fail, format!("{}{}", e.message, e.hint.map(|h| format!(" — {h}")).unwrap_or_default()), Exit::Usage));
            return v;
        }
    };
    v.push(check("project", "project", Level::Ok, root.display().to_string(), Exit::Pass));
    let p = match project::load(&root) {
        Ok(p) => p,
        Err(e) => {
            v.push(check("project", "config", Level::Fail, e.message, Exit::Usage));
            return v;
        }
    };
    let envs: Vec<String> = p.config.envs.values().map(|e| format!("{} {}", e.name, e.base_url)).collect();
    v.push(check("project", "config", if p.config.warnings.is_empty() { Level::Ok } else { Level::Warn }, {
        let mut d = if envs.is_empty() { "no envs".to_owned() } else { format!("envs: {}", envs.join(", ")) };
        for w in &p.config.warnings {
            d.push_str("; ");
            d.push_str(w);
        }
        d
    }, Exit::Usage));
    v.push(check(
        "project",
        "tests",
        if p.tests.is_empty() { Level::Warn } else { Level::Ok },
        format!("{} saved test{} in .astral/tests", p.tests.len(), if p.tests.len() == 1 { "" } else { "s" }),
        Exit::Usage,
    ));
    for (f, e) in &p.invalid {
        v.push(check("project", format!("test file {}", f.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()), Level::Fail, e.clone(), Exit::Usage));
    }
    for c in p.config.credentials.values() {
        for (field, r) in c.secret_fields() {
            let name = format!("credential {}.{field}", c.name);
            match project::secret_warning(&p.root, &c.name, &field, r) {
                None => v.push(check("credentials", name, Level::Ok, format!("{} reference resolves here", r.kind()), Exit::Pass)),
                // Not fatal: a test that does not use it still runs.
                Some(w) => v.push(check("credentials", name, Level::Warn, w, Exit::Pass)),
            }
        }
    }
    if astral_mcp::project::secrets_local_exists(&p.root) {
        let ignored = astral_mcp::project::secrets_local_ignored(&p.root) == astral_mcp::project::Ignored::Yes;
        v.push(check(
            "credentials",
            astral_mcp::project::SECRETS_LOCAL_REL,
            if ignored { Level::Ok } else { Level::Fail },
            if ignored { "exists and is gitignored".to_owned() } else { format!("exists but is NOT ignored by git: add {} to .gitignore", astral_mcp::project::SECRETS_LOCAL_REL) },
            Exit::Usage,
        ));
    }
    v
}

/// Ask a binary its version (first line), briefly.
async fn version_of(bin: &Path, args: &[&str]) -> Option<String> {
    let out = tokio::time::timeout(Duration::from_secs(5), tokio::process::Command::new(bin).args(args).kill_on_drop(true).output()).await.ok()?.ok()?;
    let text = if out.stdout.is_empty() { out.stderr } else { out.stdout };
    String::from_utf8_lossy(&text).lines().find(|l| !l.trim().is_empty()).map(|l| l.trim().chars().take(120).collect())
}

/// What is installed, and what `run` would use.
pub async fn engine_checks(args: &DoctorArgs, env: discover::Env<'_>) -> (Vec<Check>, Option<Plan>) {
    let found = discover::find(env);
    let mut v = Vec::new();
    for b in &found.bad_env {
        v.push(check("engine", "environment", Level::Warn, b.clone(), Exit::Pass));
    }
    match &found.lightpanda {
        Some(p) => {
            let ver = version_of(p, &["version"]).await.unwrap_or_else(|| "version unknown".into());
            v.push(check("engine", "lite (Lightpanda)", Level::Ok, format!("{} ({ver})", p.display()), Exit::Pass));
        }
        None => v.push(check("engine", "lite (Lightpanda)", Level::Warn, "not found: put `lightpanda` on PATH or set ASTRAL_LIGHTPANDA (https://lightpanda.io; AGPL-3.0, run as a separate process)", Exit::Pass)),
    }
    match &found.chrome {
        Some(p) => {
            let ver = version_of(p, &["--version"]).await.unwrap_or_else(|| "version unknown".into());
            v.push(check("engine", "cdp (Chrome/Chromium/Edge)", Level::Ok, format!("{} ({ver})", p.display()), Exit::Pass));
        }
        None => v.push(check("engine", "cdp (Chrome/Chromium/Edge)", Level::Warn, "no Chrome, Chromium or Edge found (or set ASTRAL_CHROME)", Exit::Pass)),
    }
    if let Some(u) = &args.cdp_url {
        match crate::cli::parse_cdp_url(u) {
            Ok(crate::cli::CdpTarget::Http(url)) => {
                let r = engine::launch::ws_from_http(url.host_str().unwrap_or("127.0.0.1"), url.port_or_known_default().unwrap_or(9222)).await;
                v.push(match r {
                    Ok(ws) => check("engine", "--cdp-url", Level::Ok, ws, Exit::Pass),
                    Err(e) => check("engine", "--cdp-url", Level::Fail, e, Exit::Engine),
                });
            }
            Ok(crate::cli::CdpTarget::Ws(url)) => v.push(check("engine", "--cdp-url", Level::Ok, format!("{url} (reached when running)"), Exit::Pass)),
            Err(e) => v.push(check("engine", "--cdp-url", Level::Fail, e.message, Exit::Usage)),
        }
    }
    match engine::plan(args.engine, args.cdp_url.as_deref(), &found) {
        Ok(p) => {
            let what = match &p {
                Plan::Lite(b) => format!("lite: {}", b.display()),
                Plan::Launch(b) => format!("cdp: launch {}", b.display()),
                Plan::Connect(_) => "cdp: connect to --cdp-url".to_owned(),
            };
            v.push(check("engine", "run would use", Level::Ok, what, Exit::Pass));
            (v, Some(p))
        }
        Err(e) => {
            v.push(check("engine", "run would use", Level::Fail, format!("{}{}", e.message, e.hint.map(|h| format!(" — {h}")).unwrap_or_default()), e.exit));
            (v, None)
        }
    }
}

const PROBE_PAGE: &str = r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><title>astral-test probe</title></head><body>
<h1>Probe</h1>
<form onsubmit="return false"><label>Email <input id="email" type="email" autocomplete="username"></label>
<label>Password <input id="pw" type="password" autocomplete="current-password"></label>
<button id="go" type="button" onclick="window.__clicked = event.isTrusted; fetch('/api/ping').then(function (r) { return r.text(); }); console.error('probe console error');">Sign in</button></form>
<a href="/next">Next page</a>
</body></html>"#;

/// A one-page local HTTP server for the probe; returns its base URL.
async fn probe_server() -> Result<String, String> {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let addr = l.local_addr().map_err(|e| e.to_string())?;
    tokio::spawn(async move {
        use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};
        while let Ok((mut s, _)) = l.accept().await {
            tokio::spawn(async move {
                let mut buf = vec![0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("/");
                let (ctype, body) = match path {
                    "/api/ping" => ("application/json", "{\"pong\":true}".to_owned()),
                    "/next" => ("text/html", "<!doctype html><title>next</title><p>Next</p>".to_owned()),
                    _ => ("text/html; charset=utf-8", PROBE_PAGE.to_owned()),
                };
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            });
        }
    });
    Ok(format!("http://{addr}/"))
}

fn op(raw: Result<String, String>) -> Result<Value, String> {
    raw.and_then(|r| astral_mcp::scripts::parse_op_result(&r))
}

/// Walk through every capability a replay uses; one check each.
#[allow(clippy::too_many_lines)] // one probe step per capability
pub async fn probe(plan: &Plan, env: discover::Env<'_>) -> Vec<Check> {
    let mut checks = Vec::new();
    let mut add = |name: &str, r: Result<String, String>, required: bool| {
        let level = match (&r, required) {
            (Ok(_), _) => Level::Ok,
            (Err(_), true) => Level::Fail,
            (Err(_), false) => Level::Warn,
        };
        let detail = match r {
            Ok(d) | Err(d) => d,
        };
        checks.push(check("probe", name, level, detail, Exit::Engine));
        level != Level::Fail
    };
    let t0 = Instant::now();
    let eng = match Engine::start(plan, env).await {
        Ok(e) => e,
        Err(e) => {
            add("engine starts", Err(format!("{}{}", e.message, e.hint.map(|h| format!(" — {h}")).unwrap_or_default())), true);
            return checks;
        }
    };
    add("engine starts", Ok(format!("{} in {} ms", eng.info.product, eng.info.start_ms)), true);
    let dir = tempfile::tempdir().ok();
    let runs = dir.as_ref().map_or_else(std::env::temp_dir, |d| d.path().to_path_buf());
    let host = Arc::new(BrowserHost::new(Arc::clone(&eng.conn), runs.clone(), runs, true, Box::new(|_| {})));
    let base = match probe_server().await {
        Ok(b) => b,
        Err(e) => {
            add("local probe page", Err(e), true);
            eng.shutdown().await;
            return checks;
        }
    };
    host.begin_test().await;
    let notes = host.take_notes();
    add("isolated browser context per test", if notes.is_empty() { Ok("Target.createBrowserContext".into()) } else { Err(notes.join("; ")) }, false);
    let opened = match url::Url::parse(&base) {
        Ok(u) => host.open_tab(u).await,
        Err(e) => Err(e.to_string()),
    };
    let tab = match opened {
        Ok(t) => t,
        Err(e) => {
            add("open a tab, install scripts, navigate", Err(e), true);
            eng.shutdown().await;
            return checks;
        }
    };
    let mut loaded = false;
    for _ in 0..100 {
        if host.page_state(&tab).await.is_ok_and(|p| !p.loading) {
            loaded = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let state = host.page_state(&tab).await;
    add(
        "open a tab, install scripts, navigate",
        match (&state, loaded) {
            (Ok(p), true) if p.url.starts_with(&base) => Ok(format!("loaded {}", p.url)),
            (Ok(p), _) => Err(format!("page state: url {:?}, loading {}", p.url, p.loading)),
            (Err(e), _) => Err(e.clone()),
        },
        true,
    );
    let info = op(host.call_isolated(&tab, "info", "{}".into(), Duration::from_secs(10)).await);
    let notes = host.take_notes();
    add(
        "agent library in an isolated world",
        match (&info, notes.is_empty()) {
            (Ok(_), true) => Ok("Page.createIsolatedWorld + Runtime.callFunctionOn".into()),
            (Ok(_), false) => Err(format!("works, with a fallback: {}", notes.join("; "))),
            (Err(e), _) => Err(e.clone()),
        },
        info.is_ok(),
    );
    let snap = op(host.call_isolated(&tab, "snapshot", json!({ "compact": true }).to_string(), Duration::from_secs(10)).await);
    add(
        "accessibility snapshot",
        snap.and_then(|s| {
            let tree = s.get("tree").and_then(Value::as_str).unwrap_or_default().to_owned();
            if tree.contains("Sign in") { Ok(format!("{} lines", tree.lines().count())) } else { Err(format!("the tree misses the button: {}", tree.chars().take(200).collect::<String>())) }
        }),
        true,
    );
    let point = op(host.call_isolated(&tab, "point", json!({ "locator": { "role": "button", "name": "Sign in" } }).to_string(), Duration::from_secs(10)).await);
    let clicked = match point {
        Ok(p) => {
            let (x, y) = (p.get("x").and_then(Value::as_f64).unwrap_or(0.0), p.get("y").and_then(Value::as_f64).unwrap_or(0.0));
            match host.native_input(&tab, NativeInput::Click { x, y, count: 1 }).await {
                Ok(_) => {
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    match host.eval_page(&tab, "return String(window.__clicked);").await {
                        Ok(Some(s)) if s == "true" => Ok(format!("isTrusted click at ({x:.0}, {y:.0})")),
                        Ok(other) => Err(format!("the page saw no trusted click (window.__clicked = {other:?}); actions fall back to synthetic events")),
                        Err(e) => Err(e),
                    }
                }
                Err(e) => Err(e),
            }
        }
        Err(e) => Err(format!("locating the button: {e}")),
    };
    add("trusted mouse input (Input.dispatchMouseEvent)", clicked, false);
    let typed = match op(host.call_isolated(&tab, "focusField", json!({ "locator": { "role": "textbox", "name": "Email" }, "text": "x", "append": false, "allowPassword": false }).to_string(), Duration::from_secs(10)).await) {
        Ok(_) => match astral_mcp::input::text_strokes("probe@astral.test", false) {
            Ok(strokes) => match host.native_input(&tab, NativeInput::Keys(strokes)).await {
                Ok(_) => match host.eval_page(&tab, "return document.getElementById('email').value;").await {
                    Ok(Some(s)) if s == "probe@astral.test" => Ok("typed into a focused field".into()),
                    Ok(other) => Err(format!("the field holds {other:?}; typing falls back to synthetic events")),
                    Err(e) => Err(e),
                },
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        Err(e) => Err(format!("focusing the field: {e}")),
    };
    add("trusted keyboard input (Input.dispatchKeyEvent / insertText)", typed, false);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let drained = host.drain_page(&tab).await;
    add(
        "network and console capture (capture.js)",
        match drained {
            Ok(Some(raw)) if raw.contains("/api/ping") || raw.contains("probe console error") => Ok("fetch and console seen".into()),
            Ok(Some(raw)) => Err(format!("capture is installed but saw nothing of the click: {}", raw.chars().take(160).collect::<String>())),
            Ok(None) => Err("the capture script is not installed in the document (Page.addScriptToEvaluateOnNewDocument)".into()),
            Err(e) => Err(e),
        },
        false,
    );
    add(
        "screenshots (Page.captureScreenshot)",
        host.screenshot(&tab, false).await.map(|png| format!("{} bytes", png.len())).map_err(|e| format!("{e} — use DOM snapshots (the lite engine does)")),
        false,
    );
    let nav = async {
        host.navigate(&tab, NavAction::Url(url::Url::parse(&format!("{base}next")).map_err(|e| e.to_string())?)).await?;
        tokio::time::sleep(Duration::from_millis(500)).await;
        host.navigate(&tab, NavAction::Back).await?;
        tokio::time::sleep(Duration::from_millis(500)).await;
        let p = host.page_state(&tab).await?;
        if p.url == base { Ok("navigate, then back".to_owned()) } else { Err(format!("after back the tab is at {}", p.url)) }
    };
    add("navigation and history", nav.await, false);
    host.end_test().await;
    eng.shutdown().await;
    add("total probe time", Ok(format!("{} ms", t0.elapsed().as_millis())), false);
    checks
}

/// Run `doctor`; prints the checks and returns the exit code.
pub async fn doctor(args: &DoctorArgs) -> Exit {
    let env = &discover::process_env;
    let mut checks = project_checks(&args.path);
    let (eng, plan) = engine_checks(args, env).await;
    checks.extend(eng);
    if args.probe {
        if let Some(p) = &plan {
            checks.extend(probe(p, env).await);
        }
    }
    let exit = checks.iter().filter(|c| c.level == Level::Fail).map(|c| c.exit).fold(Exit::Pass, Exit::worst);
    if args.json {
        println!("{}", json!({ "schemaVersion": SCHEMA_VERSION, "runner": { "name": crate::RUNNER, "version": VERSION }, "exitCode": exit.code(), "checks": checks }));
    } else {
        println!("{}", text(&checks, exit));
    }
    exit
}

/// The checks as text.
#[must_use]
pub fn text(checks: &[Check], exit: Exit) -> String {
    use std::fmt::Write as _;
    let mut s = format!("astral-test {VERSION} doctor\n");
    let mut area = "";
    for c in checks {
        if c.area != area {
            area = c.area;
            let _ = writeln!(s, "\n{area}");
        }
        let tag = match c.level {
            Level::Ok => "  ok  ",
            Level::Warn => "  warn",
            Level::Fail => "  FAIL",
        };
        let _ = writeln!(s, "{tag}  {}: {}", c.name, c.detail);
    }
    let _ = write!(s, "\n{}", if exit == Exit::Pass { "ready".to_owned() } else { format!("not ready (exit {})", exit.code()) });
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_without_a_project_fails_with_exit_2() {
        let d = tempfile::tempdir().unwrap();
        let c = project_checks(d.path());
        assert_eq!(c.len(), 1);
        assert_eq!((c[0].level, c[0].exit), (Level::Fail, Exit::Usage));
    }

    #[test]
    fn credentials_are_checked_by_name_never_value() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".astral/tests")).unwrap();
        std::fs::write(d.path().join(".astral/config.json"), r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"}},"credentials":{"demo":{"username":"u","password":{"keychain":"demo.pw"}}}}"#).unwrap();
        let c = project_checks(d.path());
        let cred = c.iter().find(|c| c.name == "credential demo.password").unwrap();
        assert_eq!(cred.level, Level::Warn);
        assert!(cred.detail.contains("ASTRAL_TEST_DEMO_PASSWORD"));
        let t = text(&c, Exit::Pass);
        assert!(t.contains("  warn  credential demo.password") && t.ends_with("ready"));
    }

    #[tokio::test]
    async fn no_engine_is_exit_3() {
        let args = DoctorArgs { path: ".".into(), engine: None, cdp_url: None, json: true, probe: false };
        let (c, plan) = engine_checks(&args, &|_| None).await;
        assert!(plan.is_none() || cfg!(target_os = "macos") || cfg!(windows), "only system-wide browsers can be found without PATH");
        if plan.is_none() {
            assert!(c.iter().any(|c| c.level == Level::Fail && c.exit == Exit::Engine));
        }
    }
}
