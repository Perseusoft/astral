//! Test runs (`astral.test` / `astral.step` / `astral.expect`) through the
//! real bridge, socket and rmcp server, against a scripted page: the report
//! folder, evidence per step, masking of typed passwords, action markers and
//! screenshots, live progress, the `test_runs_*` tools, retention and the
//! `tests` switch.
#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Groups, Settings, TabKind};
use astral_mcp::server::{now_ms, Activity, ClientEvent, Host, McpServer, NavAction, PageState, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

const PASSWORD: &str = "hunter2-Secret";

#[derive(Default)]
struct Page {
    logged_in: bool,
    /// The next page drain (what the page did since the last one).
    pending: Option<Value>,
    marks: Vec<Value>,
    cleared: usize,
    shots: usize,
    /// The document's `timeOrigin` (set on the first resource drain).
    origin: i64,
}

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    page: Mutex<Page>,
    runs: PathBuf,
    projects: Mutex<Vec<PathBuf>>,
}

/// A tiny but well-formed PNG (the APNG assembler copies its chunks).
fn png(n: u8) -> Vec<u8> {
    fn chunk(v: &mut Vec<u8>, ty: &[u8; 4], data: &[u8]) {
        v.extend_from_slice(&u32::try_from(data.len()).unwrap().to_be_bytes());
        v.extend_from_slice(ty);
        v.extend_from_slice(data);
        v.extend_from_slice(&astral_mcp::apng::crc32(&[ty, data]).to_be_bytes());
    }
    let mut v = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    chunk(&mut v, b"IHDR", &[0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
    chunk(&mut v, b"IDAT", &[n; 8]);
    chunk(&mut v, b"IEND", &[]);
    v
}

fn ref_of(args: &Value) -> String {
    if let Some(r) = args["ref"].as_str() {
        return r.to_owned();
    }
    match args["locator"]["name"].as_str().or_else(|| args["name"].as_str()).unwrap_or_default() {
        "Usuario" => "e1",
        "Contraseña" => "e2",
        "Iniciar sesión" => "e3",
        "Pagar" => "e4",
        "Cerrar sesión" => "e5",
        _ => "e9",
    }
    .to_owned()
}

impl Host for Fake {
    fn user_projects(&self) -> Vec<PathBuf> {
        self.projects.lock().unwrap().clone()
    }
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        vec![TabInfo { id: "p1".into(), title: "DevLab".into(), url: "https://shop.test/".into(), kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, op: &str, args_json: String, _timeout: Duration) -> Result<String, String> {
        let args: Value = serde_json::from_str(&args_json).unwrap();
        let mut p = self.page.lock().unwrap();
        let ok = |v: Value| Ok(json!({"ok": true, "value": v}).to_string());
        let r = ref_of(&args);
        match op {
            // The screenshot's masking step (shots.rs): nothing to cover, no region.
            "shotBegin" => ok(json!({"region": null, "masked": 0, "drawn": false, "scroll": {"x": 0, "y": 0}, "changed": false})),
            "shotEnd" => ok(json!({"cleared": true, "intact": true})),
            "info" => ok(json!({"doc": "d1", "url": "https://shop.test/", "readyState": "complete", "lastResourceMsAgo": 10_000})),
            "point" => ok(json!({"x": 100, "y": 50, "ref": r, "doc": "d1", "url": "https://shop.test/", "obscuredBy": null, "fingerprint": {"role": "button", "name": "x"}})),
            "click" => {
                if r == "e3" {
                    p.logged_in = true;
                }
                if r == "e4" {
                    let now = now_ms();
                    p.pending = Some(json!({
                        "net": [{"kind": "fetch", "method": "POST", "url": "https://shop.test/api/pay", "status": 500, "duration": 40, "responseBody": "{\"error\":\"card declined\"}"}],
                        "con": [{"level": "error", "text": "Failed to load resource: the server responded with a status of 500 (Internal Server Error)"}],
                        "errs": [{"kind": "http", "pageUrl": "https://shop.test/", "ts": now,
                                  "request": {"method": "POST", "url": "https://shop.test/api/pay", "status": 500, "startTs": now - 40, "durationMs": 40,
                                              "bodyPreview": "{\"error\":\"card declined\"}"}}]
                    }));
                }
                ok(json!({"clicked": true}))
            }
            "focusField" => ok(json!({"ref": r, "doc": "d1", "url": "https://shop.test/", "multiline": false, "sensitive": r == "e2",
                "fingerprint": {"role": "textbox", "name": if r == "e2" { "Contraseña" } else { "Usuario" }}})),
            "type" => ok(json!({"typed": true})),
            "verifyElement" => {
                let pass = args["name"] == "Cerrar sesión" && p.logged_in;
                ok(json!({"pass": pass, "evidence": if pass { "visible" } else { "no element matches" }}))
            }
            "find" => ok(json!({"count": 0, "matches": []})),
            "markAction" => {
                p.marks.push(args.clone());
                ok(json!({"found": true, "sensitive": r == "e2", "x": 100, "y": 50, "vw": 800, "vh": 600, "box": {"x": 80, "y": 40, "w": 40, "h": 20}}))
            }
            "clearMarks" => {
                p.cleared += 1;
                ok(json!({"cleared": true}))
            }
            "drainResources" => {
                if p.origin == 0 {
                    p.origin = now_ms() - 800;
                }
                ok(json!({"resources": [], "lastResourceMsAgo": 10_000, "perf": {
                    "doc": "d1", "url": "https://shop.test/", "timeOrigin": p.origin, "phase": "loaded",
                    "types": ["event", "first-input", "largest-contentful-paint", "navigation", "paint", "resource"],
                    "nav": {"type": "navigate", "ttfb": 120, "dcl": 300, "load": 650, "transfer": 3000},
                    "fcp": 400, "lcp": 2700, "lcpEl": "h1", "interactions": if p.logged_in { 1 } else { 0 }, "inp": 90,
                    "res": {"script": {"count": 2, "transfer": 40000, "decoded": 120_000, "restricted": 0}}
                }}))
            }
            _ => Ok(json!({"ok": false, "error": format!("op {op} not scripted")}).to_string()),
        }
    }
    async fn drain_page(&self, _tab_id: &str) -> Result<Option<String>, String> {
        Ok(self.page.lock().unwrap().pending.take().map(|v| v.to_string()))
    }
    async fn navigate(&self, _tab_id: &str, _action: NavAction) -> Result<(), String> {
        Ok(())
    }
    async fn open_tab(&self, _url: Url) -> Result<String, String> {
        Err("no".into())
    }
    async fn screenshot(&self, _tab_id: &str, _full: bool) -> Result<Vec<u8>, String> {
        let mut p = self.page.lock().unwrap();
        p.shots += 1;
        Ok(png(u8::try_from(p.shots % 200).unwrap()))
    }
    async fn page_state(&self, _tab_id: &str) -> Result<PageState, String> {
        Ok(PageState { url: "https://shop.test/".into(), loading: false })
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
    fn test_runs_dir(&self) -> Option<PathBuf> {
        Some(self.runs.clone())
    }
}

struct Client {
    to_bridge: DuplexStream,
    from_bridge: Lines<BufReader<DuplexStream>>,
    next_id: u64,
}

impl Client {
    async fn request(&mut self, method: &str, params: Value) -> (Value, Vec<Value>) {
        self.next_id += 1;
        let id = self.next_id;
        let mut s = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string();
        s.push('\n');
        self.to_bridge.write_all(s.as_bytes()).await.unwrap();
        let mut notes = Vec::new();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(30), self.from_bridge.next_line()).await.expect("timed out").unwrap().expect("closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v.get("id") == Some(&json!(id)) {
                return (v, notes);
            }
            notes.push(v);
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await.0["result"].clone()
    }
}

fn text(result: &Value) -> String {
    result["content"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")
}

fn body(result: &Value) -> Value {
    let t = text(result);
    let start = t.find(">>>\n").map(|i| i + 4).unwrap_or(0);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| panic!("{e}: {t}"))
}

fn settings() -> Settings {
    Settings { enabled: true, groups: Groups { script: true, password_fields: true, ..Groups::default() }, ..Settings::default() }
}

async fn connect() -> (Arc<Fake>, McpServer<Fake>, Client, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let host = Arc::new(Fake { hub: DevHub::new(), settings: Mutex::new(settings()), page: Mutex::default(), runs: dir.path().join("test-runs"), projects: Mutex::default() });
    let server = McpServer::start(Arc::clone(&host), paths.clone(), Some(astral_mcp::audit::AuditLog::new(dir.path().join("audit.log")))).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})).await;
    let mut s = json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string();
    s.push('\n');
    c.to_bridge.write_all(s.as_bytes()).await.unwrap();
    (host, server, c, dir)
}

/// Every file under `dir`, as lossy text.
fn all_text(dir: &Path) -> String {
    let mut out = String::new();
    for e in std::fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            out.push_str(&all_text(&p));
        } else {
            out.push_str(&String::from_utf8_lossy(&std::fs::read(&p).unwrap()));
        }
    }
    out
}

const FLOW: &str = r"
  await astral.step('Sign in', async () => {
    await astral.type({locator: {role: 'textbox', name: 'Usuario'}, text: 'demo-user'});
    await astral.type({ref: 'e2', text: 'hunter2-Secret'});
    await astral.click({locator: {role: 'button', name: 'Iniciar sesión'}});
    await astral.expect.visible({role: 'button', name: 'Cerrar sesión'});
    await astral.expect.noErrors({waitMs: 0});
  });
  await astral.step('Pay', async () => {
    await astral.click({locator: {role: 'button', name: 'Pagar'}});
    await astral.expect.request({urlContains: '/api/pay', method: 'POST', status: '2xx', timeoutMs: 300});
  });
  await astral.step('After paying', async () => {
    await astral.screenshot({name: 'at the end'});
    await astral.expect.noErrors({waitMs: 0});
  });
";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_run_writes_a_report_with_evidence_and_never_the_password() {
    let (host, _server, mut c, dir) = connect().await;
    let code = format!("return await astral.test('Login and payment', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true, record: 'actions'}});");
    let (resp, notes) = c.request("tools/call", json!({"name": "run_script", "arguments": {"code": code, "timeoutMs": 30000}, "_meta": {"progressToken": "tok-1"}})).await;
    let r = resp["result"].clone();
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    let run = &v["result"];
    assert_eq!(run["status"], "failed", "{v}");
    assert_eq!(run["totals"]["steps"], 3);
    assert_eq!(run["totals"]["passed"], 2);
    assert_eq!(run["totals"]["failed"], 1);
    assert_eq!(run["firstFailure"]["step"], 2, "{run}");
    assert_eq!(v["testRuns"][0]["id"], run["id"], "run_script's result names the run");
    let summary = run["summary"].as_str().unwrap();
    assert!(summary.contains("FAILED") && summary.contains("| 2 | Pay | **failed**") && summary.contains("report.html"), "{summary}");

    // Live progress on the run_script call.
    let progress: Vec<String> = notes.iter().filter(|n| n["method"] == "notifications/progress").filter_map(|n| n["params"]["message"].as_str().map(str::to_owned)).collect();
    assert!(progress.iter().any(|m| m.starts_with("test «Login and payment» started")), "{progress:?}");
    assert!(progress.iter().any(|m| m.contains("step 2 «Pay» failed") && m.contains("expect.request")), "{progress:?}");
    assert!(progress.iter().any(|m| m.contains("click «Pagar»")), "{progress:?}");
    assert!(progress.iter().all(|m| !m.contains(PASSWORD)), "{progress:?}");
    assert!(notes.iter().filter(|n| n["method"] == "notifications/progress").all(|n| n["params"]["progressToken"] == "tok-1"));

    // The folder.
    let id = run["id"].as_str().unwrap().to_owned();
    let folder = dir.path().join("test-runs").join(&id);
    assert!(id.ends_with("-login-and-payment"), "{id}");
    let report: Value = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
    let html = std::fs::read_to_string(folder.join("report.html")).unwrap();
    assert!(html.contains("Step 2 · Pay") && html.contains("Failed") && html.contains("Failed assertion"));
    assert!(!all_text(&folder).contains(PASSWORD), "the typed password is nowhere in the run folder");
    let steps = report["steps"].as_array().unwrap();
    let login = &steps[0];
    let typed: Vec<&Value> = login["actions"].as_array().unwrap().iter().filter(|a| a["tool"] == "type").collect();
    assert_eq!(typed[0]["detail"], "demo-user");
    assert_eq!(typed[1]["detail"], "••••••");
    assert_eq!(typed[1]["caption"], "type «••••••» into «Contraseña»");
    assert_eq!(login["assertions"].as_array().unwrap().len(), 2);
    // record 'actions': a screenshot after every marked action, with its point.
    let actions = login["actions"].as_array().unwrap();
    assert!(actions.iter().all(|a| a["shot"].as_str().is_some_and(|f| folder.join(f).exists())), "{actions:?}");
    assert_eq!(actions[2]["point"]["x"], 100.0);
    assert_eq!(actions[2]["caption"], "click «Iniciar sesión»");
    // The step's own screenshot and URL.
    assert!(login["evidence"]["screenshots"][0]["file"].as_str().is_some_and(|f| folder.join(f).exists()));
    assert_eq!(login["evidence"]["url"], "https://shop.test/");

    // The failed step: the assertion, the failing request in detail, the
    // console error, the Error Inbox group with its detail and the MCP hints.
    let pay = &steps[1];
    assert_eq!(pay["status"], "failed");
    assert_eq!(pay["failedAssertion"]["kind"], "request");
    assert!(pay["failedAssertion"]["actual"].as_str().unwrap().contains("POST /api/pay 500"), "{pay}");
    assert_eq!(pay["evidence"]["network"]["failed"], 1);
    assert!(pay["evidence"]["network"]["failing"][0]["responseBody"].as_str().unwrap().contains("card declined"));
    assert!(pay["evidence"]["console"][0]["text"].as_str().unwrap().contains("status of 500"));
    assert_eq!(pay["evidence"]["errors"][0]["kind"], "http");
    assert_eq!(pay["evidence"]["errorDetails"][0]["group"]["kind"], "http");
    assert_eq!(pay["evidence"]["debug"]["tabId"], "p1");
    assert_eq!(pay["evidence"]["debug"]["errorIds"][0], pay["evidence"]["errors"][0]["id"]);
    // continueOnFailure: step 3 ran, with its explicit screenshot; the
    // earlier 500 is not "new" there.
    let after = &steps[2];
    assert_eq!(after["status"], "passed", "{after}");
    assert!(after["evidence"]["screenshots"].as_array().unwrap().iter().any(|s| s["name"] == "at the end" && s["auto"] == false));

    // Markers were drawn for actions and cleared at the end; the page got
    // the typed text only to mask it itself.
    {
        let p = host.page.lock().unwrap();
        assert!(p.marks.iter().any(|m| m["caption"] == "click «Pagar»"));
        assert!(p.cleared >= 1);
    }

    // ── the tools ──
    let list = c.call("test_runs_list", json!({})).await;
    assert!(text(&list).contains(&format!("{id} failed 2/3")), "{list}");
    let got = c.call("test_run_get", json!({"id": id, "includeScreenshot": true})).await;
    let content = got["content"].as_array().unwrap();
    assert_eq!(content.len(), 2, "text + the failed step's screenshot");
    assert_eq!(content[1]["type"], "image");
    let g = body(&json!({"content": [content[0].clone()]}));
    assert_eq!(g["steps"][0]["status"], "passed");
    assert!(g["steps"][0].get("actions").is_some_and(Value::is_number), "passed steps are one line: {g}");
    assert_eq!(g["steps"][1]["failedAssertion"]["kind"], "request");
    let bad = c.call("test_run_get", json!({"id": "../../etc"})).await;
    assert_eq!(bad["isError"], true);

    // ── the live resource ──
    let (res, _) = c.request("resources/read", json!({"uri": format!("astral://test-runs/{id}")})).await;
    assert!(res["result"]["contents"][0]["text"].as_str().unwrap().contains("\"status\": \"failed\""), "{res}");
    let (lst, _) = c.request("resources/list", json!({})).await;
    assert!(lst.to_string().contains(&format!("astral://test-runs/{id}")));

    // ── page performance: in the report and through page_performance ──
    let perf = report["performance"].as_array().unwrap();
    assert_eq!(perf.len(), 1, "the page the run started on: {perf:?}");
    assert_eq!(perf[0]["vitals"]["lcp"]["rating"], "needs-improvement");
    assert_eq!(perf[0]["vitals"]["inp"]["rating"], "good", "the run's clicks made it measured");
    assert_eq!(perf[0]["vitals"]["cls"]["status"], "unsupported");
    assert!(summary.contains("#### Performance per navigation") && summary.contains("2.70 s (needs improvement)"), "{summary}");
    assert!(html.contains("<h2>Performance</h2>"));
    let pp = c.call("page_performance", json!({"tabId": "p1"})).await;
    let t = text(&pp);
    assert!(t.contains("LCP 2.70 s needs-improvement") && t.contains("CLS unsupported") && t.contains("web-vitals thresholds"), "{t}");
    let pp = c.call("page_performance", json!({"tabId": "p1", "navId": 99})).await;
    assert_eq!(pp["isError"], true, "{pp}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stop_on_failure_test_option_video_retention_and_the_switch() {
    let (host, _server, mut c, dir) = connect().await;

    // run_script's test option, stopping at the first failure.
    let r = c.call("run_script", json!({"code": FLOW, "tabId": "p1", "test": {"name": "Stop", "record": "steps"}})).await;
    let v = body(&r);
    let run = &v["testRuns"][0];
    assert_eq!(run["status"], "failed", "{v}");
    assert_eq!(run["totals"]["steps"], 2, "stopped after the failed step: {run}");

    // expect.noErrors can ignore expected statuses (an expected 500 here).
    let code = "return await astral.test('Ignore an expected 500', async () => { await astral.step('Pay', async () => { await astral.click({locator: {role: 'button', name: 'Pagar'}}); await astral.expect.noErrors({waitMs: 0, ignoreStatus: [500]}); }); }, {tabId: 'p1'});";
    let v = body(&c.call("run_script", json!({"code": code})).await);
    assert_eq!(v["result"]["status"], "passed", "{v}");

    // A script that never finishes its test: closed with the timeout as the error.
    let code = "await astral.test('Hangs', async () => { await astral.step('Endless loop', async () => { for (;;) {} }); }, {tabId: 'p1'});";
    let r = c.call("run_script", json!({"code": code, "timeoutMs": 1000})).await;
    assert_eq!(r["isError"], true);
    let v = body(&r);
    assert_eq!(v["testRuns"][0]["status"], "failed", "{v}");

    // record 'video': frames, assembled into an animated PNG.
    let code = "return await astral.test('Video', async () => { await astral.step('Wait', () => astral.sleep(900)); }, {tabId: 'p1', record: 'video'});";
    let v = body(&c.call("run_script", json!({"code": code})).await);
    let id = v["result"]["id"].as_str().unwrap().to_owned();
    let folder = dir.path().join("test-runs").join(&id);
    let report: Value = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
    let frames = report["video"]["frames"].as_array().unwrap().len();
    assert!(frames >= 2, "{report}");
    assert_eq!(report["video"]["file"], "recording.png");
    let apng = std::fs::read(folder.join("recording.png")).unwrap();
    assert!(apng.windows(4).any(|w| w == b"acTL") && apng.windows(4).any(|w| w == b"fdAT"));
    assert!(std::fs::read_to_string(folder.join("report.html")).unwrap().contains("Frame-by-frame player"));

    // Retention: keep the newest N.
    host.settings.lock().unwrap().test_runs_keep = 2;
    let code = "return await astral.test('Short', async () => { await astral.step('Nothing', async () => {}); }, {tabId: 'p1', record: 'off'});";
    let v = body(&c.call("run_script", json!({"code": code})).await);
    assert_eq!(v["result"]["status"], "passed");
    assert_eq!(v["result"]["totals"]["screenshots"], 0, "record off: no screenshot of a passing step");
    let left = std::fs::read_dir(dir.path().join("test-runs")).unwrap().count();
    assert_eq!(left, 2);

    // The tests switch: refused inside scripts, hidden from the list.
    host.settings.lock().unwrap().groups.tests = false;
    let r = c.call("run_script", json!({"code": "return await astral.test('x', async () => {})"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("test runs are turned off"), "{r}");
    let r = c.call("test_runs_list", json!({})).await;
    assert_eq!(r["isError"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn guide_mode_writes_a_spanish_guide_and_masks_the_password() {
    let (host, _server, mut c, dir) = connect().await;
    // `record` is not given: a guide implies 'actions'. The run fails at "Pay", so the guide is marked.
    let code = format!(
        "return await astral.test('Login and payment', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true, guide: {{lang: 'es', title: 'Cómo pagar', intro: 'Inicia sesión y paga.'}}}});"
    );
    let v = body(&c.call("run_script", json!({"code": code, "timeoutMs": 30000})).await);
    let run = &v["result"];
    assert_eq!(run["guide"], json!({"md": "guide.md", "html": "guide.html", "lang": "es", "title": "Cómo pagar", "intro": "Inicia sesión y paga."}), "{run}");
    let folder = dir.path().join("test-runs").join(run["id"].as_str().unwrap());
    let md = std::fs::read_to_string(folder.join("guide.md")).unwrap();
    let html = std::fs::read_to_string(folder.join("guide.html")).unwrap();
    assert!(md.starts_with("# Cómo pagar") && md.contains("Inicia sesión y paga."), "{md}");
    assert!(md.contains("Haz clic en «Iniciar sesión»") && md.contains("Escribe tu contraseña en «Contraseña»") && !md.contains("••••••") && md.contains("Escribe «demo-user» en «Usuario»"), "{md}");
    assert!(md.contains("Este recorrido no se completó: falló el paso 2.") && md.contains("## Resultado"), "{md}");
    assert!(html.contains("Haz clic en «Iniciar sesión»") && html.contains("class=\"warn\""));
    assert!(!md.contains(PASSWORD) && !html.contains(PASSWORD) && !all_text(&folder).contains(PASSWORD));
    // Images are plain file names that exist in the run folder.
    for part in md.split("](").skip(1) {
        let f = part.split(')').next().unwrap();
        assert!(!f.starts_with('/') && !f.contains("://") && folder.join(f).exists(), "{f}");
    }
    let report: Value = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
    assert_eq!(report["guide"]["lang"], "es");
    assert_eq!(report["record"], "actions");
    assert!(std::fs::read_to_string(folder.join("report.html")).unwrap().contains("guide.html"));
    // The report keeps the masked caption; the guide does not show it.
    assert_eq!(report["steps"][0]["actions"][1]["caption"], "escribe «••••••» en «Contraseña»");
    // A page-changing click is photographed before it runs, and the guide uses that shot.
    let click = &report["steps"][0]["actions"][2];
    let before = click["guideShot"].as_str().unwrap();
    assert!(before.ends_with("click-before.png") && folder.join(before).exists() && click["shot"] != click["guideShot"], "{click}");
    assert!(md.contains(&format!("({before})")) && !md.contains(&format!("({})", click["shot"].as_str().unwrap())), "{md}");
    // The marker on the page read in Spanish too.
    assert!(host.page.lock().unwrap().marks.iter().any(|m| m["caption"] == "haz clic en «Pagar»"));
    // The secret field's on-page caption is the guide wording (the page fills it in for a sensitive field).
    assert!(host.page.lock().unwrap().marks.iter().any(|m| m["secretCaptions"]["password"].as_str().is_some_and(|c| c.starts_with("escribe tu contraseña en «"))));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn guide_export_writes_an_azure_devops_wiki_tree() {
    let (_host, _server, mut c, dir) = connect().await;
    let guide = |title: &str| format!("return await astral.test('Login and payment', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true, guide: {{lang: 'en', title: '{title}', intro: 'Sign in and pay.'}}}});");
    let mut ids = Vec::new();
    for title in ["Pay: the basics", "Pay again"] {
        let v = body(&c.call("run_script", json!({"code": guide(title), "timeoutMs": 30000})).await);
        ids.push(v["result"]["id"].as_str().unwrap().to_owned());
    }
    let plain = body(&c.call("run_script", json!({"code": format!("return await astral.test('No guide here', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true}});"), "timeoutMs": 30000})).await);
    let plain_id = plain["result"]["id"].as_str().unwrap().to_owned();

    // The default folder is under the exports folder next to the runs.
    let r = c.call("guide_export", json!({"runIds": ids, "format": "azure-devops-wiki", "wikiPath": "Guides/Onboarding"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    let out = PathBuf::from(v["outDir"].as_str().unwrap());
    let exports = std::fs::canonicalize(dir.path().join("exports")).unwrap();
    assert!(out.starts_with(&exports) && out.to_string_lossy().ends_with("-azure-devops-wiki"), "{out:?}");
    // A second default export in the same second gets its own folder.
    let v2 = body(&c.call("guide_export", json!({"runIds": ids, "format": "azure-devops-wiki"})).await);
    let out2 = PathBuf::from(v2["outDir"].as_str().unwrap());
    assert_ne!(out2, out, "the default folder is never reused");
    assert!(out2.starts_with(&exports));
    assert_eq!(v["pages"][0]["title"], "Pay: the basics");
    assert_eq!(v["pages"][0]["file"], "Guides/Onboarding/Pay%3A-the-basics.md");
    assert_eq!(v["pages"][1]["file"], "Guides/Onboarding/Pay-again.md");
    assert!(v["attachments"].as_u64().unwrap() >= 2 && v["next"].as_str().unwrap().contains(".attachments"), "{v}");
    assert_eq!(std::fs::read_to_string(out.join("Guides/Onboarding/.order")).unwrap(), "Pay%3A-the-basics\nPay-again\n");
    assert!(!out.join("Guides.md").exists() && !out.join("Guides/Onboarding.md").exists());
    let page = std::fs::read_to_string(out.join("Guides/Onboarding/Pay%3A-the-basics.md")).unwrap();
    let mut links = 0;
    for part in page.split("](").skip(1) {
        let f = part.split(')').next().unwrap();
        assert!(f.starts_with("/.attachments/pay-the-basics-") && f.ends_with(".png") && out.join(f.trim_start_matches('/')).is_file(), "{f}");
        links += 1;
    }
    assert!(links >= 2, "{page}");
    assert!(!page.contains(PASSWORD) && !all_text(&out).contains(PASSWORD));
    // The two runs share file names but not attachments.
    assert_eq!(std::fs::read_dir(out.join(".attachments")).unwrap().count() as u64, v["attachments"].as_u64().unwrap());

    // An explicit folder inside the exports folder, again without overwrite: refused, nothing new.
    let again = exports.join("mine");
    let args = json!({"runIds": ids, "format": "azure-devops-wiki", "outDir": again.display().to_string()});
    assert_ne!(c.call("guide_export", args.clone()).await["isError"], true);
    let r = c.call("guide_export", args.clone()).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("already exists") && text(&r).contains(".md"), "{}", text(&r));
    let mut over = args.clone();
    over["overwrite"] = json!(true);
    assert_ne!(c.call("guide_export", over).await["isError"], true);

    // The audit log says where it wrote and what.
    let audit = std::fs::read_to_string(dir.path().join("audit.log")).unwrap();
    let line = audit.lines().find(|l| l.contains("\"tool\":\"guide_export\"") && l.contains("\"created\":[\"")).expect("an audit line with the created files");
    let rec: Value = serde_json::from_str(line).unwrap();
    assert_eq!(rec["detail"]["overwrite"], false);
    assert!(rec["detail"]["outDir"].as_str().unwrap().contains("azure-devops-wiki") && rec["detail"]["created"].as_array().unwrap().len() >= 5, "{rec}");
    assert!(audit.lines().any(|l| l.contains("\"tool\":\"guide_export\"") && l.contains("\"ok\":false")), "refusals are audited too");
    assert!(audit.lines().any(|l| l.contains("\"overwrite\":true") && l.contains("\"replaced\":[\"")), "{audit}");

    // Not callable from a script, like test_run.
    let code = format!("return await astral.guideExport({{runIds: [{:?}], format: 'azure-devops-wiki'}});", ids[0]);
    let r = c.call("run_script", json!({"code": code, "timeoutMs": 30000})).await;
    assert!(text(&r).contains("cannot run inside a script"), "{}", text(&r));

    // Refusals.
    for (args, want) in [
        (json!({"runIds": [plain_id], "format": "azure-devops-wiki"}), "has no guide"),
        (json!({"runIds": ids, "format": "pdf"}), "azure-devops-wiki, docx, html"),
        (json!({"runIds": ids, "format": "docx", "wikiPath": "G"}), "wikiPath applies"),
        (json!({"runIds": ids, "format": "azure-devops-wiki", "title": "T"}), "title applies"),
        (json!({"runIds": ids, "format": "html", "title": "README"}), "instructions"),
        (json!({"runIds": [], "format": "azure-devops-wiki"}), "1 to 50"),
        (json!({"runIds": ["20260101-000000-nope"], "format": "azure-devops-wiki"}), "no test run"),
        (json!({"runIds": ids, "format": "azure-devops-wiki", "outDir": "relative/dir"}), "absolute"),
        (json!({"runIds": ids, "format": "azure-devops-wiki", "outDir": format!("{}/exports/../x", dir.path().display())}), ".."),
        (json!({"runIds": ids, "format": "azure-devops-wiki", "outDir": exports.join(".git").display().to_string()}), "dot-folder"),
        (json!({"runIds": ids, "format": "azure-devops-wiki", "outDir": std::env::temp_dir().join("astral-guide-export-elsewhere").display().to_string()}), "neither"),
    ] {
        let r = c.call("guide_export", args).await;
        assert!(r["isError"] == true && text(&r).contains(want), "{want}: {}", text(&r));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn guide_export_writes_one_docx_and_one_html() {
    let (_host, _server, mut c, dir) = connect().await;
    let guide = |title: &str| format!("return await astral.test('Login and payment', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true, guide: {{lang: 'en', title: '{title}', intro: 'Sign in and pay.'}}}});");
    let mut ids = Vec::new();
    for title in ["Pay: the basics", "Pay again"] {
        let v = body(&c.call("run_script", json!({"code": guide(title), "timeoutMs": 30000})).await);
        ids.push(v["result"]["id"].as_str().unwrap().to_owned());
    }

    // docx: default folder, the title param names the file.
    let r = c.call("guide_export", json!({"runIds": ids, "format": "docx", "title": "Pay <&> guide"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    let exports = std::fs::canonicalize(dir.path().join("exports")).unwrap();
    let out = PathBuf::from(v["outDir"].as_str().unwrap());
    assert!(out.starts_with(&exports) && out.to_string_lossy().ends_with("-docx"), "{out:?}");
    assert_eq!(v["file"], "Pay-%3C&%3E-guide.docx", "relative to outDir");
    let file = out.join(v["file"].as_str().unwrap());
    assert!(v["media"].as_u64().unwrap() >= 2 && v["media"].as_u64() <= v["images"].as_u64(), "{v}");
    assert_eq!((v["pages"].as_u64(), v["steps"].as_u64().unwrap() >= 2, v["images"].as_u64().unwrap() >= 4), (Some(2), true, true), "{v}");
    assert!(v["next"].as_str().unwrap().contains("SharePoint document library") && v["created"] == json!(["Pay-%3C&%3E-guide.docx"]), "{v}");
    assert_eq!(std::fs::read_dir(&out).unwrap().count(), 1, "one file, nothing else");
    let bytes = std::fs::read(&file).unwrap();
    assert!(bytes.starts_with(b"PK\x03\x04"));
    let has = |needle: &str| bytes.windows(needle.len()).any(|w| w == needle.as_bytes());
    assert!(has("[Content_Types].xml") && has("word/document.xml") && has("word/_rels/document.xml.rels") && has("Pay: the basics") && has("Pay again"));
    // Stored entries: every embedded picture is a PNG in the file; a screenshot shown twice is embedded once.
    let pngs = bytes.windows(8).filter(|w| *w == b"\x89PNG\r\n\x1a\n").count() as u64;
    assert!(pngs >= 2 && pngs <= v["images"].as_u64().unwrap(), "{pngs} {v}");
    assert!(!has(PASSWORD));

    // html: no title, two runs, "Guides"; a project folder is not involved, so the exports folder rule applies.
    let r = c.call("guide_export", json!({"runIds": ids, "format": "html"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!(v["file"], "Guides.html");
    let file = PathBuf::from(v["outDir"].as_str().unwrap()).join("Guides.html");
    assert!(file.is_file() && v["outDir"].as_str().unwrap().ends_with("-html"), "{v}");
    let h = std::fs::read_to_string(&file).unwrap();
    assert_eq!(h.matches("data:image/png;base64,").count() as u64, v["images"].as_u64().unwrap());
    assert_eq!(h.matches("<script").count(), 1);
    assert!(h.contains("Content-Security-Policy") && h.contains("Pay: the basics") && !h.contains(PASSWORD));
    assert!(v["next"].as_str().unwrap().contains("press Copy") && v["next"].as_str().unwrap().contains("not verified"), "{v}");

    // An explicit folder: refuse a second time without overwrite, then replace; the audit says which.
    let args = json!({"runIds": ids, "format": "html", "outDir": exports.join("mine").display().to_string(), "title": "Mine"});
    assert_ne!(c.call("guide_export", args.clone()).await["isError"], true);
    let r = c.call("guide_export", args.clone()).await;
    assert!(r["isError"] == true && text(&r).contains("already exists") && text(&r).contains("Mine.html"), "{}", text(&r));
    let mut over = args.clone();
    over["overwrite"] = json!(true);
    let v = body(&c.call("guide_export", over).await);
    assert_eq!(v["replaced"], json!(["Mine.html"]));
    let audit = std::fs::read_to_string(dir.path().join("audit.log")).unwrap();
    assert!(audit.lines().any(|l| l.contains("\"tool\":\"guide_export\"") && l.contains("\"overwrite\":true") && l.contains("\"replaced\":[\"Mine.html\"]") && l.contains("\"format\":\"html\"") && l.contains("\"title\":\"Mine\"")), "{audit}");
}

/// In a project folder only a file this tool wrote is replaced; in Astral's exports folder any file is.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn guide_export_never_replaces_a_persons_own_file_in_a_project() {
    let (host, _server, mut c, dir) = connect().await;
    let proj = std::fs::canonicalize(dir.path()).unwrap().join("proj");
    std::fs::create_dir_all(proj.join(".astral")).unwrap();
    host.projects.lock().unwrap().push(proj.clone());
    let code = format!("return await astral.test('Login and payment', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true, guide: {{lang: 'en', title: 'Pay', intro: 'Sign in and pay.'}}}});");
    let id = body(&c.call("run_script", json!({"code": code, "timeoutMs": 30000})).await)["result"]["id"].as_str().unwrap().to_owned();
    let out = proj.join("docs-out");
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(out.join("index.html"), "mine").unwrap();
    // A folder with someone's index.html is not a folder of exports.
    let args = json!({"runIds": [id], "format": "html", "outDir": out.display().to_string(), "title": "index", "overwrite": true});
    let r = c.call("guide_export", args).await;
    assert!(r["isError"] == true && text(&r).contains("previous exports"), "{}", text(&r));
    // In a fresh folder, an export is marked and may be replaced by the next one.
    let fresh = proj.join("fresh");
    let args = json!({"runIds": [id], "format": "docx", "outDir": fresh.display().to_string()});
    assert_ne!(c.call("guide_export", args.clone()).await["isError"], true);
    let mut over = args.clone();
    over["overwrite"] = json!(true);
    assert_eq!(body(&c.call("guide_export", over).await)["replaced"], json!(["Pay.docx"]));
    assert_eq!(std::fs::read_to_string(out.join("index.html")).unwrap(), "mine");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_secret_named_field_never_sends_its_text_to_the_page() {
    for guide in [false, true] {
        let (host, _server, mut c, dir) = connect().await;
        let opts = if guide { "{tabId: 'p1', guide: {lang: 'es'}}" } else { "{tabId: 'p1'}" };
        let code = format!("return await astral.test('PIN', async () => {{ await astral.step('Enter the PIN', async () => {{ await astral.type({{locator: {{name: 'PIN'}}, text: '123456'}}); }}); }}, {opts});");
        let v = body(&c.call("run_script", json!({"code": code, "timeoutMs": 30000})).await);
        assert_eq!(v["result"]["status"], "passed", "{v}");
        let marks = host.page.lock().unwrap().marks.clone();
        assert!(!marks.is_empty());
        assert!(!serde_json::to_string(&marks).unwrap().contains("123456"), "the page was sent the PIN: {marks:?}");
        assert_eq!(marks[0]["typed"], "••••••");
        if guide {
            assert_eq!(marks[0]["caption"], "escribe el valor en «PIN»", "{marks:?}");
        }
        assert!(!all_text(&dir.path().join("test-runs")).contains("123456"));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn test_run_export_copies_the_evidence_into_the_project_and_takes_no_path() {
    let (host, _server, mut c, dir) = connect().await;
    let proj = std::fs::canonicalize(dir.path()).unwrap().join("proj");
    std::fs::create_dir_all(proj.join(".astral")).unwrap();
    host.projects.lock().unwrap().push(proj.clone());
    let code = format!("return await astral.test('Login and payment', async () => {{{FLOW}}}, {{tabId: 'p1', continueOnFailure: true}});");
    let id = body(&c.call("run_script", json!({"code": code, "timeoutMs": 30000})).await)["result"]["id"].as_str().unwrap().to_owned();
    let r = c.call("test_run_export", json!({"id": id})).await;
    assert_ne!(r["isError"], true, "{}", text(&r));
    let v = body(&r);
    let want = proj.join(".astral/exports").join(&id);
    assert_eq!(v["dir"], want.display().to_string(), "{v}");
    assert!(want.join("report.html").is_file());
    assert!(v["files"].as_array().unwrap().iter().any(|f| f.as_str().unwrap().ends_with(".png")), "{v}");
    assert!(!want.join("report.json").exists());
    // The exported report is the run's already-redacted one: no secret.
    assert!(!all_text(&want).contains(PASSWORD), "no secret in the export");
    // No path argument exists, and an id is not a path.
    for bad in ["../../etc", "/etc/passwd", ".."] {
        assert_eq!(c.call("test_run_export", json!({"id": bad})).await["isError"], true, "{bad}");
    }
    let r = c.call("test_run_export", json!({"id": id, "outDir": "/tmp/x"})).await;
    assert!(!std::path::Path::new("/tmp/x").join("report.html").exists(), "{}", text(&r));
}
