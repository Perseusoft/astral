//! `services_list` (#172) through the real bridge, socket and rmcp server,
//! against a fake host that returns a canned snapshot: the group switch, the
//! compact lines, the port filter, which agent a service is attributed to and
//! the health path handed to the probe.
#![cfg(unix)]

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Groups, Settings, TabKind};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, TabInfo, TabProfile};
use astral_mcp::services::{ContainerInfo, DockerState, DockerStatus, LocalService, ProcessInfo, Probe, ServicesRequest, ServicesSnapshot};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    snapshot: Mutex<ServicesSnapshot>,
    supported: bool,
    requests: Mutex<Vec<ServicesRequest>>,
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        vec![TabInfo { id: "p1".into(), title: "Fake".into(), url: "https://fake.test/".into(), kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, _op: &str, _args: String, _timeout: Duration) -> Result<String, String> {
        Ok(json!({"ok": true, "value": {}}).to_string())
    }
    async fn drain_page(&self, _tab: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn navigate(&self, _tab: &str, _action: NavAction) -> Result<(), String> {
        Ok(())
    }
    async fn open_tab(&self, _url: Url) -> Result<String, String> {
        Err("no".into())
    }
    async fn screenshot(&self, _tab: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    async fn local_services(&self, req: ServicesRequest) -> Result<ServicesSnapshot, String> {
        if !self.supported {
            return Err("local services are not available on this host".into());
        }
        self.requests.lock().unwrap().push(req);
        Ok(self.snapshot.lock().unwrap().clone())
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
}

struct Client {
    to_bridge: DuplexStream,
    from_bridge: Lines<BufReader<DuplexStream>>,
    next_id: u64,
    roots: Vec<String>,
}

impl Client {
    async fn send(&mut self, v: &Value) {
        let mut s = v.to_string();
        s.push('\n');
        self.to_bridge.write_all(s.as_bytes()).await.unwrap();
    }
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).await;
        loop {
            let line = tokio::time::timeout(Duration::from_secs(30), self.from_bridge.next_line()).await.expect("timed out").unwrap().expect("closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["method"] == "roots/list" {
                let roots: Vec<Value> = self.roots.iter().map(|u| json!({"uri": u, "name": "repo"})).collect();
                self.send(&json!({"jsonrpc": "2.0", "id": v["id"], "result": {"roots": roots}})).await;
                continue;
            }
            if v.get("id") == Some(&json!(id)) && v.get("method").is_none() {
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

/// The lines inside the untrusted wrapper.
fn lines(result: &Value) -> Vec<String> {
    let t = text(result);
    let start = t.find(">>>\n").map_or(0, |i| i + 4);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    t[start..end].lines().map(str::to_owned).collect()
}

fn write(p: &std::path::Path, bytes: &[u8]) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

struct Rig {
    host: Arc<Fake>,
    c: Client,
    root: PathBuf,
    _server: McpServer<Fake>,
    _dir: tempfile::TempDir,
}

fn snapshot(root: &std::path::Path) -> ServicesSnapshot {
    let node = LocalService {
        key: "p:4561".into(),
        port: Some(4561),
        addrs: vec!["127.0.0.1".into()],
        process: Some(ProcessInfo { pid: 4242, name: "node".into(), cwd: Some(root.display().to_string()), started_ts: None }),
        probe: Some(Probe { scheme: "http".into(), status: Some(200), title: Some("DevLab\n\"Test\" store".into()), ..Probe::default() }),
        relevant: true,
        ..LocalService::default()
    };
    let elsewhere = LocalService {
        key: "p:4562".into(),
        port: Some(4562),
        process: Some(ProcessInfo { pid: 4243, name: "node".into(), cwd: Some("/srv/other".into()), started_ts: None }),
        relevant: true,
        ..LocalService::default()
    };
    let db = LocalService {
        key: "c:abcdef012345".into(),
        port: Some(5433),
        container: Some(ContainerInfo {
            id12: "abcdef012345".into(),
            name: "shop-db-1".into(),
            image: "postgres:16".into(),
            state: "running".into(),
            status: "Up 2 hours (healthy)".into(),
            compose_project: Some("shop".into()),
            compose_dir: Some("/srv/other/shop".into()),
            ..ContainerInfo::default()
        }),
        relevant: true,
        ..LocalService::default()
    };
    ServicesSnapshot { ts: 1, services: vec![node, elsewhere, db], docker: DockerStatus { state: DockerState::Ok, ..DockerStatus::default() }, ..ServicesSnapshot::default() }
}

async fn connect(groups: Groups, supported: bool, client_roots: bool, config: Option<&str>) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let paths = DevPaths::in_dir(base.join("dev"));
    let root = base.join("repo");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    if let Some(c) = config {
        write(&root.join(".astral/config.json"), c.as_bytes());
    }
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(Settings { enabled: true, groups, ..Settings::default() }),
        snapshot: Mutex::new(snapshot(&root)),
        supported,
        requests: Mutex::default(),
    });
    let server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let roots = if client_roots { vec![Url::from_file_path(&root).unwrap().to_string()] } else { vec![] };
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0, roots };
    let caps = if client_roots { json!({"roots": {"listChanged": true}}) } else { json!({}) };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": caps, "clientInfo": {"name": "claude-code", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    Rig { host, c, root, _server: server, _dir: dir }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn it_is_listed_by_default_and_prints_one_compact_line_per_service() {
    let Rig { mut c, root, _dir, _server, .. } = connect(Groups::default(), true, true, None).await;
    let list = c.request("tools/list", json!({})).await.to_string();
    assert!(list.contains("\"services_list\""), "the services group is on by default");
    let r = c.call("services_list", json!({})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(text(&r).contains("untrusted"), "titles and names are wrapped as untrusted");
    let l = lines(&r);
    assert_eq!(l.len(), 3, "{l:?}");
    assert_eq!(l[0], format!(":4561 node {} 200 \"DevLab 'Test' store\" agent=claude-code", root.display()));
    assert_eq!(l[1], ":4562 node /srv/other -", "no client root owns it: no agent");
    assert_eq!(l[2], ":5433 docker shop-db-1 postgres:16 compose=shop running 2h -", "the compose folder is not under the root either");
    let t = text(&r);
    assert!(t.ends_with("3 services · docker: ok · probe=true checks HTTP / · open one with open_tab"), "{t}");
    assert!(!t.contains("4242"), "no process id in the compact form");
    let verbose = lines(&c.call("services_list", json!({"verbose": true})).await);
    assert!(verbose[0].contains("pid=4242") && verbose[0].contains("bind=127.0.0.1"), "{verbose:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_group_off_hides_it_and_refuses_it_by_name() {
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups { services: false, ..Groups::default() }, true, true, None).await;
    let list = c.request("tools/list", json!({})).await.to_string();
    assert!(!list.contains("\"services_list\""));
    let r = c.call("services_list", json!({})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("turned off by the user"), "{}", text(&r));
    assert!(host.requests.lock().unwrap().is_empty(), "the host was never asked");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_port_filters_before_probing_and_lists_it_even_if_not_relevant() {
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups::default(), true, true, None).await;
    let r = c.call("services_list", json!({"port": 4562, "probe": true})).await;
    let l = lines(&r);
    assert_eq!(l.len(), 1, "{l:?}");
    assert!(l[0].starts_with(":4562 "));
    let req = host.requests.lock().unwrap().last().cloned().unwrap();
    assert_eq!((req.port, req.probe, req.include_all), (Some(4562), true, true));
    assert!(!text(&r).contains("probe=true checks"), "the hint is for a call that did not probe");
    let bad = c.call("services_list", json!({"port": 70000})).await;
    assert_eq!(bad["isError"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_roots_nothing_is_attributed() {
    let Rig { mut c, _dir, _server, .. } = connect(Groups::default(), true, false, None).await;
    let l = lines(&c.call("services_list", json!({})).await);
    assert!(l.iter().all(|x| !x.contains("agent=")), "{l:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_compose_folder_inside_the_root_is_attributed_too() {
    let Rig { host, mut c, root, _dir, _server, .. } = connect(Groups::default(), true, true, None).await;
    let c2 = |dir: &std::path::Path, project: &str| {
        let mut g = host.snapshot.lock().unwrap();
        let ct = g.services[2].container.as_mut().unwrap();
        ct.compose_dir = Some(dir.display().to_string());
        ct.compose_project = Some(project.to_owned());
    };
    // The project label must be the one Compose derives from the root's folder name ("repo").
    c2(&root.join("deploy"), "shop");
    let l = lines(&c.call("services_list", json!({})).await);
    assert!(!l[2].contains("agent="), "a label an image can set is not proof: {l:?}");
    c2(&root.join("deploy"), "repo");
    let l = lines(&c.call("services_list", json!({})).await);
    assert!(l[2].ends_with("agent=claude-code"), "{l:?}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_projects_health_path_reaches_the_probe() {
    let cfg = r#"{"services": {"4561": {"health": "/healthz"}, "4562": {"health": "//evil.example"}, "nope": {}}}"#;
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups::default(), true, true, Some(cfg)).await;
    c.call("services_list", json!({"probe": true})).await;
    let req = host.requests.lock().unwrap().last().cloned().unwrap();
    assert_eq!(req.health.get(&4561).map(String::as_str), Some("/healthz"));
    assert!(!req.health.contains_key(&4562), "an invalid path is dropped: {:?}", req.health);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_host_without_local_services_says_so() {
    let Rig { mut c, _dir, _server, .. } = connect(Groups::default(), false, true, None).await;
    let r = c.call("services_list", json!({})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("local services are not available on this host"), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_script_cannot_call_it() {
    let Rig { mut c, _dir, _server, .. } = connect(Groups { script: true, ..Groups::default() }, true, true, None).await;
    let r = c.call("run_script", json!({"code": "return await astral.call('services_list', {})"})).await;
    assert!(text(&r).contains("cannot run inside a script"), "{}", text(&r));
}
