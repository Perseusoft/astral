//! Actions against a scripted page, through the real bridge, socket and rmcp
//! server: navigation settle after a click, native-input confirmation and
//! fallback, obscured clicks, batches, snapshot_diff and wait_for.
//!
//! The fake host simulates one tab's timeline: a click on the "Next" link
//! (e2) starts a navigation 100 ms later (WebKit `isLoading`), commits a new
//! document at 300 ms and finishes loading at 500 ms — the shape measured on
//! news.ycombinator.com, where `wait_for(networkIdle)` right after a click
//! used to answer about the old page.
#![cfg(unix)]

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::input::{NativeInput, NativeReport};
use astral_mcp::policy::{CueConfig, Groups, Settings, TabKind};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, PageState, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

struct Page {
    doc: String,
    url: String,
    /// When a navigation was started (by a native or synthetic click on e2).
    nav_started: Option<Instant>,
    tree: String,
    native: Vec<NativeInput>,
    synthetic_clicks: Vec<String>,
    /// The probe saw a trusted mousedown.
    trusted_down: bool,
    /// e4 swallows native events (the probe never sees them).
    swallow: bool,
    /// The ref `point` last aimed at: where a native click lands.
    aimed: String,
    /// What the last `Host::navigate` was asked to do.
    last_nav: Option<NavAction>,
}

fn ok_err(msg: &str) -> Result<String, String> {
    Ok(json!({"ok": false, "error": msg}).to_string())
}

struct Fake {
    hub: DevHub,
    page: Mutex<Page>,
    activity: Mutex<Vec<Activity>>,
    /// Action cues (#112): what `Host::action_cues` answers.
    cues: Mutex<Option<CueConfig>>,
    /// Cue-relevant calls in order: page ops `cue`/`cueHide`/`point`/`focusField`, and `native`.
    log: Mutex<Vec<String>>,
    /// Whether a cue draws (false: a test-run marker already did).
    cue_draws: Mutex<bool>,
    /// The page errors on `cue`.
    cue_fails: Mutex<bool>,
    /// The page navigates while the pointer glides (right after answering `cue`).
    nav_on_cue: Mutex<bool>,
    /// A different tab list than the single shared `p1` (the #135 hint tests).
    tabs_override: Mutex<Option<Vec<TabInfo>>>,
    /// `Settings.scope` is `browser` (every browser tab reachable, shared or not).
    scope_browser: Mutex<bool>,
    /// What `focusTarget` says about focus: an editable field has it.
    editable: Mutex<bool>,
    /// What `focusTarget` says about focus: it is on a frame or closed root Astral cannot look into.
    focus_unknown: Mutex<bool>,
    /// Any native key starts a navigation (a page shortcut, Backspace-as-back).
    key_navigates: Mutex<bool>,
    /// Any native key changes only the URL's #fragment.
    key_hash: Mutex<bool>,
    /// The arguments of every `focusField` call.
    field_asks: Mutex<Vec<Value>>,
}

const TREE: &str = "- document \"Fake\" [url=https://fake.test/]\n  - button \"Go\" [ref=e1]\n  - link \"Next\" [ref=e2] [url=/next]\n  - text: 3 items";

impl Fake {
    fn new() -> Self {
        Self {
            hub: DevHub::new(),
            page: Mutex::new(Page {
                doc: "d1".into(),
                url: "https://fake.test/".into(),
                nav_started: None,
                tree: TREE.into(),
                native: vec![],
                synthetic_clicks: vec![],
                trusted_down: false,
                swallow: false,
                aimed: String::new(),
                last_nav: None,
            }),
            activity: Mutex::new(vec![]),
            cues: Mutex::new(None),
            log: Mutex::new(vec![]),
            cue_draws: Mutex::new(true),
            cue_fails: Mutex::new(false),
            nav_on_cue: Mutex::new(false),
            tabs_override: Mutex::new(None),
            scope_browser: Mutex::new(false),
            editable: Mutex::new(false),
            focus_unknown: Mutex::new(false),
            key_navigates: Mutex::new(false),
            key_hash: Mutex::new(false),
            field_asks: Mutex::new(vec![]),
        }
    }
    /// Advance the simulated navigation; returns `loading`.
    fn tick(p: &mut Page) -> bool {
        let Some(t) = p.nav_started else { return false };
        let ms = t.elapsed().as_millis();
        if ms >= 300 && p.doc == "d1" {
            p.doc = "d2".into();
            p.url = "https://fake.test/next".into();
            p.tree = "- document \"Next\" [url=https://fake.test/next]\n  - heading \"Page two\" [level=1] [ref=e1]".into();
            p.trusted_down = false;
        }
        (100..500).contains(&ms)
    }
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        let scope = if *self.scope_browser.lock().unwrap() { astral_mcp::policy::Scope::Browser } else { astral_mcp::policy::Scope::Shared };
        Settings { enabled: true, scope, groups: Groups { evaluate: true, ..Groups::default() }, ..Settings::default() }
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        if let Some(t) = self.tabs_override.lock().unwrap().clone() {
            return t;
        }
        let url = self.page.lock().unwrap().url.clone();
        vec![TabInfo { id: "p1".into(), title: "Fake".into(), url, kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, op: &str, args_json: String, _timeout: Duration) -> Result<String, String> {
        let args: Value = serde_json::from_str(&args_json).unwrap();
        let mut p = self.page.lock().unwrap();
        let loading = Fake::tick(&mut p);
        let doc = p.doc.clone();
        let url = p.url.clone();
        let ok = |v: Value| Ok(json!({"ok": true, "value": v}).to_string());
        if matches!(op, "cue" | "cueHide" | "point" | "focusField" | "focusTarget" | "select" | "click" | "type") {
            self.log.lock().unwrap().push(if op == "cue" { format!("cue:{}", args["kind"].as_str().unwrap_or_default()) } else { op.to_owned() });
        }
        // The page library's `expectDoc` guard: a different document refuses.
        if args["expectDoc"].as_str().is_some_and(|d| d != doc) {
            return ok_err("the page changed while the pointer moved (a new document loaded): nothing was done, look again and retry");
        }
        let target_ref = args["ref"].as_str().map(str::to_owned).or_else(|| (args["locator"]["name"] == "Next").then(|| "e2".to_owned()));
        match op {
            // The screenshot's masking step (shots.rs): nothing to cover, no region.
            "shotBegin" => ok(json!({"region": null, "masked": 0, "drawn": false, "scroll": {"x": 0, "y": 0}, "changed": false})),
            "shotEnd" => ok(json!({"cleared": true, "intact": true})),
            "info" => ok(json!({"doc": doc, "url": url, "readyState": if loading { "loading" } else { "complete" }, "lastResourceMsAgo": 10_000})),
            "point" => {
                let r = target_ref.ok_or("pass ref")?;
                if doc != "d1" && r == "e2" {
                    return Ok(json!({"ok": false, "error": "stale ref e2: it was never issued in the document this tab shows now"}).to_string());
                }
                p.swallow = r == "e4";
                p.aimed.clone_from(&r);
                let obscured = if r == "e3" { json!({"role": "dialog", "name": "Cookies", "tag": "div", "ref": "e9"}) } else { Value::Null };
                ok(json!({"x": 10, "y": 20, "ref": r, "doc": doc, "url": url, "obscuredBy": obscured,
                    "fingerprint": {"role": "link", "name": "Next", "tag": "a", "textHash": "0badf00d", "css": "#next", "nth": 0, "count": 1}}))
            }
            "cue" => {
                // Nothing typed ever reaches a cue.
                assert!(args.get("text").is_none() && args.get("typed").is_none() && args.get("values").is_none(), "{args}");
                if *self.cue_fails.lock().unwrap() {
                    return Ok(json!({"ok": false, "error": "cue exploded"}).to_string());
                }
                let answer = json!({"drawn": *self.cue_draws.lock().unwrap(), "doc": doc});
                if *self.nav_on_cue.lock().unwrap() {
                    p.doc = "d2".into();
                }
                ok(answer)
            }
            "focusTarget" => ok(json!({"ref": "e1", "doc": doc, "url": url, "editable": *self.editable.lock().unwrap(), "focusUnknown": *self.focus_unknown.lock().unwrap(), "activeTag": "body"})),
            "select" => ok(json!({"selected": ["a"], "ref": "e1", "doc": doc, "url": url, "fingerprint": null})),
            "pressKey" => ok(json!({"effect": null})),
            "cueHide" => ok(json!({"hidden": true})),
            "focusField" => {
                self.field_asks.lock().unwrap().push(args.clone());
                ok(json!({"ref": "e5", "doc": doc, "url": url, "sensitive": true, "multiline": false, "fingerprint": null}))
            }
            "checkField" => ok(json!({"matches": true, "changed": true})),
            "probe" => ok(json!({"doc": doc, "armed": true, "trustedMouseDown": p.trusted_down, "trustedKeyDown": false})),
            "click" => {
                let r = args["ref"].as_str().unwrap_or_default().to_owned();
                if r == "e2" {
                    p.nav_started = Some(Instant::now());
                }
                p.synthetic_clicks.push(r);
                ok(json!({"clicked": true}))
            }
            "snapshot" => ok(json!({"tree": p.tree, "doc": doc, "refs": 3, "newRefs": 0, "truncated": false, "opaqueIframes": 0})),
            "verifyText" => {
                let want = args["text"].as_str().unwrap_or_default();
                let pass = p.tree.contains(want);
                ok(json!({"pass": pass, "evidence": if pass { "visible" } else { "the text is not on the page" }}))
            }
            "drainResources" => ok(json!({"resources": [], "lastResourceMsAgo": 10_000})),
            _ => Ok(json!({"ok": false, "error": format!("op {op} not scripted")}).to_string()),
        }
    }
    async fn drain_page(&self, _tab_id: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn navigate(&self, _tab_id: &str, action: NavAction) -> Result<(), String> {
        let mut p = self.page.lock().unwrap();
        p.nav_started = Some(Instant::now());
        p.last_nav = Some(action);
        Ok(())
    }
    async fn open_tab(&self, _url: Url) -> Result<String, String> {
        Err("no".into())
    }
    async fn screenshot(&self, _tab_id: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    async fn page_state(&self, _tab_id: &str) -> Result<PageState, String> {
        let mut p = self.page.lock().unwrap();
        let loading = Fake::tick(&mut p);
        Ok(PageState { url: p.url.clone(), loading })
    }
    fn action_cues(&self) -> Option<CueConfig> {
        *self.cues.lock().unwrap()
    }
    async fn native_input(&self, _tab_id: &str, input: NativeInput) -> Result<NativeReport, String> {
        self.log.lock().unwrap().push("native".into());
        let mut p = self.page.lock().unwrap();
        if let NativeInput::Click { .. } = &input {
            if !p.swallow {
                p.trusted_down = true;
                if p.aimed == "e2" {
                    p.nav_started = Some(Instant::now());
                }
            }
        }
        if matches!(input, NativeInput::Keys(_)) && *self.key_navigates.lock().unwrap() {
            p.nav_started = Some(Instant::now());
        }
        if matches!(input, NativeInput::Keys(_)) && *self.key_hash.lock().unwrap() {
            p.url = "https://fake.test/#section".into();
        }
        p.native.push(input);
        Ok(NativeReport { app_active: false, window_key: false, on_screen: true })
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, event: Activity) {
        self.activity.lock().unwrap().push(event);
    }
}

struct Client {
    to_bridge: DuplexStream,
    from_bridge: Lines<BufReader<DuplexStream>>,
    next_id: u64,
}

impl Client {
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        let mut s = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}).to_string();
        s.push('\n');
        self.to_bridge.write_all(s.as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(20), self.from_bridge.next_line()).await.expect("timed out").unwrap().expect("closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v.get("id") == Some(&json!(id)) {
                return v;
            }
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
}

fn text(result: &Value) -> String {
    result["content"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")
}

/// The JSON inside an untrusted block.
fn body(result: &Value) -> Value {
    let t = text(result);
    let start = t.find(">>>\n").map(|i| i + 4).unwrap_or(0);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| panic!("{e}: {t}"))
}

async fn connect() -> (Arc<Fake>, McpServer<Fake>, Client, tempfile::TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let host = Arc::new(Fake::new());
    let server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})).await;
    (host, server, c, dir)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_click_that_navigates_waits_for_the_new_page() {
    let (host, server, mut c, _d) = connect().await;
    let r = c.call("click", json!({"tabId": "p1", "locator": {"role": "link", "name": "Next"}})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!(v["input"], "native", "{v}");
    assert_eq!(v["navigated"], true, "{v}");
    assert_eq!(v["newDocument"], true);
    assert_eq!(v["settled"], true);
    assert_eq!(v["url"], "https://fake.test/next");
    assert_eq!(v["target"]["css"], "#next", "the fingerprint is carried");
    assert!(host.page.lock().unwrap().synthetic_clicks.is_empty(), "no double click");
    // The page is the new one when the agent next looks.
    let idle = text(&c.call("wait_for", json!({"tabId": "p1", "networkIdle": true, "timeoutMs": 3000})).await);
    assert!(idle.contains("\"met\":true"), "{idle}");
    let snap = text(&c.call("snapshot", json!({"tabId": "p1"})).await);
    assert!(snap.contains("Page two"), "{snap}");
    // wait_for(navigation) is met at once: the last action already navigated.
    let t0 = Instant::now();
    let nav = body(&c.call("wait_for", json!({"tabId": "p1", "navigation": true, "timeoutMs": 3000})).await);
    assert_eq!(nav["met"], true, "{nav}");
    assert!(t0.elapsed() < Duration::from_millis(1500));
    // The old ref is stale now and says why.
    let r = c.call("click", json!({"tabId": "p1", "ref": "e2"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("never issued"), "{r}");
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_click_that_does_not_navigate_says_so_after_the_settle_window() {
    let (host, server, mut c, _d) = connect().await;
    let t0 = Instant::now();
    let v = body(&c.call("click", json!({"tabId": "p1", "ref": "e1"})).await);
    let took = t0.elapsed();
    assert_eq!(v, json!({"clicked": true, "ref": "e1", "target": v["target"], "input": "native", "navigated": false}), "{v}");
    assert!(took >= Duration::from_millis(400) && took < Duration::from_secs(3), "{took:?}");
    assert!(matches!(host.page.lock().unwrap().native.last(), Some(NativeInput::Click { count: 1, .. })));
    let v = body(&c.call("click", json!({"tabId": "p1", "ref": "e1", "doubleClick": true, "input": "synthetic"})).await);
    assert_eq!(v["input"], "synthetic");
    assert_eq!(host.page.lock().unwrap().synthetic_clicks, vec!["e1".to_owned()]);
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unconfirmed_native_click_falls_back_and_an_obscured_one_is_refused() {
    let (host, server, mut c, _d) = connect().await;
    let v = body(&c.call("click", json!({"tabId": "p1", "ref": "e4"})).await);
    assert_eq!(v["input"], "synthetic", "{v}");
    assert!(v["inputNote"].as_str().unwrap().contains("no native mousedown"));
    assert_eq!(host.page.lock().unwrap().synthetic_clicks, vec!["e4".to_owned()]);

    let r = c.call("click", json!({"tabId": "p1", "ref": "e4", "input": "native"})).await;
    assert_eq!(r["isError"], true, "input=native never falls back: {r}");

    let natives = host.page.lock().unwrap().native.len();
    let v = body(&c.call("click", json!({"tabId": "p1", "ref": "e3"})).await);
    assert_eq!(v["ok"], false);
    assert_eq!(v["clicked"], false);
    assert_eq!(v["obscuredBy"]["ref"], "e9");
    assert_eq!(host.page.lock().unwrap().native.len(), natives, "nothing was clicked");
    let v = body(&c.call("click", json!({"tabId": "p1", "ref": "e3", "force": true})).await);
    assert_eq!(v["clicked"], true);
    assert_eq!(v["input"], "synthetic", "force goes to the target, not to what covers it");
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_batch_stops_at_the_first_failure_and_checks_every_step() {
    let (host, server, mut c, _d) = connect().await;
    let r = c
        .call("batch", json!({"tabId": "p1", "steps": [
            {"tool": "verify_text_visible", "args": {"text": "3 items"}},
            {"tool": "click", "args": {"ref": "e1", "input": "synthetic", "tabId": "elsewhere"}},
            {"tool": "verify_text_visible", "args": {"text": "nope"}},
            {"tool": "click", "args": {"ref": "e2"}},
        ]}))
        .await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!(v["ok"], false);
    assert_eq!(v["completed"], 2);
    assert_eq!(v["stoppedAt"], 2);
    assert_eq!(v["results"].as_array().unwrap().len(), 3);
    assert_eq!(v["results"][2]["result"]["pass"], false);
    assert_eq!(host.page.lock().unwrap().synthetic_clicks, vec!["e1".to_owned()], "step 4 never ran");
    let steps: Vec<String> = host.activity.lock().unwrap().iter().map(|a| a.tool.clone()).collect();
    assert!(steps.contains(&"batch:click".to_owned()) && steps.contains(&"batch:verify_text_visible".to_owned()), "{steps:?}");

    let v = body(&c.call("batch", json!({"tabId": "p1", "steps": [{"tool": "evaluate", "args": {"expression": "1"}}]})).await);
    assert_eq!(v["ok"], false);
    assert!(v["results"][0]["error"].as_str().unwrap().contains("cannot run in a batch"));
    let v = body(&c.call("batch", json!({"tabId": "p1", "steps": [{"tool": "type", "args": {"ref": "e1", "fromEval": "document.title"}}]})).await);
    assert_eq!(v["ok"], false);
    assert!(v["results"][0]["error"].as_str().unwrap().contains("fromEval cannot run in a batch"), "{v}");
    let r = c.call("batch", json!({"tabId": "p1", "steps": []})).await;
    assert_eq!(r["isError"], true);
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn snapshot_diff_reports_changes_then_a_new_document() {
    let (host, server, mut c, _d) = connect().await;
    let first = text(&c.call("snapshot_diff", json!({"tabId": "p1"})).await);
    assert!(first.contains("button \"Go\"") && first.contains("No earlier snapshot"), "{first}");
    host.page.lock().unwrap().tree = TREE.replace("3 items", "4 items").replace("[ref=e1]", "[disabled] [ref=e1]");
    let d = text(&c.call("snapshot_diff", json!({"tabId": "p1"})).await);
    assert!(d.contains("0 added, 0 removed, 2 changed"), "{d}");
    assert!(d.contains("text: 3 items → text: 4 items"), "{d}");
    let same = text(&c.call("snapshot_diff", json!({"tabId": "p1"})).await);
    assert!(same.contains("no changes"), "{same}");
    let nav = body(&c.call("navigate", json!({"tabId": "p1", "url": "https://fake.test/next"})).await);
    assert_eq!(nav["navigated"], true, "{nav}");
    let after = text(&c.call("snapshot_diff", json!({"tabId": "p1"})).await);
    assert!(after.contains("new document") && after.contains("Page two"), "{after}");
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn hard_reload_settles_like_reload_and_runs_in_a_batch() {
    let (host, server, mut c, _d) = connect().await;
    let r = c.call("hard_reload", json!({"tabId": "p1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!(host.page.lock().unwrap().last_nav, Some(NavAction::HardReload));
    assert_eq!(v["navigated"], true, "{v}");
    assert_eq!(v["newDocument"], true, "{v}");
    assert_eq!(v["settled"], true, "{v}");
    assert!(v["url"].is_string(), "{v}");
    assert!(v["waitedMs"].is_u64(), "{v}");

    host.page.lock().unwrap().last_nav = None;
    let v = body(&c.call("batch", json!({"tabId": "p1", "steps": [{"tool": "hard_reload", "args": {}}]})).await);
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["completed"], 1, "{v}");
    assert_eq!(host.page.lock().unwrap().last_nav, Some(NavAction::HardReload));
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_click_cues_before_the_point_and_the_input_and_waits_for_the_pointer() {
    let (host, server, mut c, _d) = connect().await;
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 300 });
    let t0 = Instant::now();
    let r = c.call("click", json!({"tabId": "p1", "ref": "e1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(t0.elapsed() >= Duration::from_millis(300), "the action waited for the pointer");
    let log = host.log.lock().unwrap().clone();
    assert_eq!(&log[..3], ["cue:click", "point", "native"], "the pointer arrives before the click is aimed: {log:?}");
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_type_cues_before_the_field_is_focused_and_never_carries_the_text() {
    let (host, server, mut c, _d) = connect().await;
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 0 });
    let r = c.call("type", json!({"tabId": "p1", "ref": "e5", "text": "hunter2-not-a-secret"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let log = host.log.lock().unwrap().clone();
    assert_eq!(&log[..3], ["cue:type", "focusField", "native"], "the cue comes before the field is focused: {log:?}");
    server.stop();
}

/// #143: `type({text})` with no ref or locator types into the focused element.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_type_without_a_target_types_into_the_focused_element() {
    let (host, server, mut c, _d) = connect().await;
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 0 });
    let r = c.call("type", json!({"tabId": "p1", "text": "hello"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!(v["typed"], 5, "{v}");
    let log = host.log.lock().unwrap().clone();
    assert_eq!(&log[..3], ["cue:key", "focusField", "native"], "no target: the cue follows the focus: {log:?}");
    let asked = host.field_asks.lock().unwrap().clone();
    assert!(asked[0].get("ref").is_none() && asked[0].get("locator").is_none(), "{asked:?}");
    server.stop();
}

/// #146: Backspace (and Alt/Cmd+Arrow) is the browser's back button when no
/// text field has focus: `auto` sends it to the page only (with a note),
/// `native` refuses, and neither takes the tab off the page.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn backspace_without_a_focused_field_goes_to_the_page_only_in_auto_and_is_refused_in_native() {
    let (host, server, mut c, _d) = connect().await;
    for key in ["Backspace", "Alt+ArrowLeft"] {
        let r = c.call("press_key", json!({"tabId": "p1", "key": key})).await;
        assert_ne!(r["isError"], true, "{key}: {r}");
        let v = body(&r);
        assert_eq!(v["input"], "synthetic", "{v}");
        let note = v["inputNote"].as_str().unwrap_or_default();
        assert!(note.contains(key) && note.contains("no editable element has focus"), "{v}");
        let r = c.call("press_key", json!({"tabId": "p1", "key": key, "input": "native"})).await;
        assert_eq!(r["isError"], true, "{key}: {r}");
        let t = text(&r);
        assert!(t.contains(key) && t.contains("no editable element has focus"), "{t}");
    }
    assert!(host.page.lock().unwrap().native.is_empty(), "nothing reached the page natively");
    // Asking for synthetic is plain: no note.
    let v = body(&c.call("press_key", json!({"tabId": "p1", "key": "Backspace", "input": "synthetic"})).await);
    assert_eq!(v["input"], "synthetic");
    assert!(v.get("inputNote").is_none(), "{v}");
    assert!(host.page.lock().unwrap().native.is_empty());
    // Focus inside a frame or closed root Astral cannot see: unknown, so the native key goes, with a note.
    *host.focus_unknown.lock().unwrap() = true;
    let v = body(&c.call("press_key", json!({"tabId": "p1", "ref": "e1", "key": "Backspace"})).await);
    assert!(v["inputNote"].as_str().unwrap_or_default().contains("cannot inspect"), "{v}");
    assert_eq!(host.page.lock().unwrap().native.len(), 1);
    *host.focus_unknown.lock().unwrap() = false;
    // With an editable field focused it is a plain edit.
    *host.editable.lock().unwrap() = true;
    let r = c.call("press_key", json!({"tabId": "p1", "ref": "e1", "key": "Backspace"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert_eq!(host.page.lock().unwrap().native.len(), 2);
    server.stop();
}

/// #146: a navigation that any key caused is reported, not only Enter and Space.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_key_that_navigates_the_tab_says_so() {
    let (host, server, mut c, _d) = connect().await;
    let v = body(&c.call("press_key", json!({"tabId": "p1", "ref": "e1", "key": "Tab"})).await);
    assert_eq!(v["navigated"], Value::Null, "a quiet key stays quiet: {v}");
    *host.key_navigates.lock().unwrap() = true;
    let v = body(&c.call("press_key", json!({"tabId": "p1", "ref": "e1", "key": "g"})).await);
    assert_eq!(v["navigated"], true, "{v}");
    assert_eq!(v["url"], "https://fake.test/next", "{v}");
    server.stop();
}

/// A key that only changes the #fragment is not a navigation: no settle, no report.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_key_that_only_changes_the_hash_is_not_a_navigation() {
    let (host, server, mut c, _d) = connect().await;
    *host.key_hash.lock().unwrap() = true;
    let t0 = Instant::now();
    let v = body(&c.call("press_key", json!({"tabId": "p1", "ref": "e1", "key": "g"})).await);
    assert_eq!(v["navigated"], Value::Null, "{v}");
    assert!(t0.elapsed() < Duration::from_millis(1500), "no full settle: {:?}", t0.elapsed());
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn no_cue_and_no_wait_when_cues_are_off_or_the_page_drew_nothing() {
    let (host, server, mut c, _d) = connect().await;
    // Off (the host default, as in astral-test): no cue op at all.
    let r = c.call("click", json!({"tabId": "p1", "ref": "e1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(!host.log.lock().unwrap().iter().any(|o| o.starts_with("cue")), "{:?}", host.log.lock().unwrap());
    // On, but a test-run marker drew already: the op runs, nothing is waited for.
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 1000 });
    *host.cue_draws.lock().unwrap() = false;
    let t0 = Instant::now();
    let r = c.call("click", json!({"tabId": "p1", "ref": "e1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(t0.elapsed() < Duration::from_millis(1000), "no wait when nothing was drawn");
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn select_and_press_key_cue_before_they_touch_the_page() {
    let (host, server, mut c, _d) = connect().await;
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 0 });
    let r = c.call("select", json!({"tabId": "p1", "ref": "e1", "values": ["a"]})).await;
    assert_ne!(r["isError"], true, "{r}");
    let r = c.call("press_key", json!({"tabId": "p1", "ref": "e1", "key": "Tab"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let log = host.log.lock().unwrap().clone();
    let pos = |name: &str| log.iter().position(|o| o == name).unwrap_or_else(|| panic!("{name} missing in {log:?}"));
    assert!(pos("cue:select") < pos("select"), "{log:?}");
    assert!(pos("cue:key") < pos("focusTarget"), "{log:?}");
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_page_that_errors_on_the_cue_does_not_stop_or_delay_the_action() {
    let (host, server, mut c, _d) = connect().await;
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 1000 });
    *host.cue_fails.lock().unwrap() = true;
    let t0 = Instant::now();
    let r = c.call("click", json!({"tabId": "p1", "ref": "e1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(t0.elapsed() < Duration::from_millis(1000), "no wait after a failed cue");
    assert!(host.log.lock().unwrap().iter().any(|o| o == "native"));
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_page_that_navigates_during_the_cue_gets_no_action() {
    let (host, server, mut c, _d) = connect().await;
    *host.cues.lock().unwrap() = Some(CueConfig { move_ms: 0 });
    for (tool, args) in [
        ("click", json!({"tabId": "p1", "ref": "e1"})),
        ("press_key", json!({"tabId": "p1", "ref": "e1", "key": "Tab"})),
        ("select", json!({"tabId": "p1", "ref": "e1", "values": ["a"]})),
        ("type", json!({"tabId": "p1", "ref": "e5", "text": "x"})),
    ] {
        *host.page.lock().unwrap() = Fake::new().page.into_inner().unwrap();
        host.log.lock().unwrap().clear();
        host.page.lock().unwrap().native.clear();
        *host.nav_on_cue.lock().unwrap() = true;
        let r = c.call(tool, args).await;
        assert_eq!(r["isError"], true, "{tool}: {r}");
        assert!(text(&r).contains("the page changed while the pointer moved"), "{tool}: {r}");
        let log = host.log.lock().unwrap().clone();
        assert!(!log.iter().any(|o| o == "native"), "{tool}: no input reached the new page: {log:?}");
        assert!(host.page.lock().unwrap().native.is_empty() && host.page.lock().unwrap().synthetic_clicks.is_empty(), "{tool}");
    }
    server.stop();
}

fn entry(url: &str, status: u16) -> astral_mcp::capture::NetworkEntry {
    astral_mcp::capture::NetworkEntry {
        seq: 0,
        kind: astral_mcp::capture::NetKind::Fetch,
        method: Some("GET".into()),
        url: url.into(),
        status,
        ts: 0,
        duration_ms: 1.0,
        request_headers: vec![],
        response_headers: vec![],
        request_body: None,
        response_body: None,
        body_note: None,
        body_truncated: false,
        error: None,
        timing: None,
        initiated_by: None,
        extra: Default::default(),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn list_tabs_filters_shared_tabs_by_origin_or_prefix() {
    let (_host, server, mut c, _d) = connect().await;
    let ids = |r: &Value| body(r)["tabs"].as_array().unwrap().iter().map(|t| t["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(ids(&c.call("list_tabs", json!({"url": "https://fake.test"})).await), ["p1"], "bare origin");
    assert_eq!(ids(&c.call("list_tabs", json!({"url": "https://fake.test/"})).await), ["p1"]);
    assert_eq!(ids(&c.call("list_tabs", json!({})).await), ["p1"]);
    let none = c.call("list_tabs", json!({"url": "https://other.test"})).await;
    assert!(ids(&none).is_empty(), "{none}");
    let t = text(&none);
    assert!(t.contains("No shared tab matches") && t.contains("share a tab"), "{t}");
    assert!(!t.contains("fake.test"), "an unmatched filter reveals nothing about other tabs: {t}");
    server.stop();
}

/// #135: a new tab never inherits the share of a closed one, and the "ask the user to share"
/// line is said only when sharing is what is missing.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_new_tab_is_not_shared_and_the_share_hint_is_said_only_when_it_helps() {
    let (host, server, mut c, _d) = connect().await;
    let tab = |id: &str| TabInfo { id: id.into(), title: "New".into(), url: "https://fake.test/new".into(), kind: TabKind::Browser, shared: false, active: true, profile: TabProfile::Default, window: "main".into() };
    // p1 (shared) was closed and a new tab p2 took its place: p2 is not shared, so it is not listed.
    host.hub.note_shared_closed("p1");
    *host.tabs_override.lock().unwrap() = Some(vec![tab("p2")]);
    let r = c.call("list_tabs", json!({})).await;
    assert!(body(&r)["tabs"].as_array().unwrap().is_empty(), "the new tab is not shared: {r}");
    let t = text(&r);
    assert!(t.contains("has been closed") && t.contains("never shared automatically") && t.contains("Ask the user to share"), "{t}");
    host.hub.clear_closed_shared();
    // Nothing shared at all: the user is asked.
    assert!(text(&c.call("list_tabs", json!({})).await).contains("No tabs are shared with you. Ask the user to share"));
    // Scope `browser` lists the unshared tab: nothing is missing, so nobody is asked.
    *host.scope_browser.lock().unwrap() = true;
    let r = c.call("list_tabs", json!({})).await;
    assert_eq!(body(&r)["tabs"][0]["shared"], false, "{r}");
    assert!(!text(&r).contains("Ask the user to share"), "{}", text(&r));
    // A url filter that matches nothing still asks.
    assert!(text(&c.call("list_tabs", json!({"url": "https://nowhere.test"})).await).contains("Ask the user to share"));
    server.stop();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_shared_tabs_own_401_after_a_2xx_adds_a_session_hint() {
    let (host, server, mut c, _d) = connect().await;
    host.hub.ingest_page("p1", astral_mcp::capture::PageDrain { network: vec![entry("https://fake.test/api/me", 200), entry("https://fake.test/api/me", 401)], ..Default::default() }, 0);
    let t = text(&c.call("network_requests", json!({"tabId": "p1"})).await);
    assert!(t.contains("session looks expired"), "{t}");
    let t = text(&c.call("list_tabs", json!({})).await);
    assert!(t.contains("session looks expired") && t.contains("[p1]"), "{t}");
    host.hub.ingest_page("p1", astral_mcp::capture::PageDrain { network: vec![entry("https://fake.test/api/me", 200)], ..Default::default() }, 0);
    let t = text(&c.call("network_requests", json!({"tabId": "p1"})).await);
    assert!(!t.contains("session looks expired"), "signing in again clears it: {t}");
    server.stop();
}
