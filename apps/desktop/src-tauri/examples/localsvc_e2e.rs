//! End-to-end check of local services (#172) in a real Tauri app, over MCP
//! (the bridge binary): `services_list` against two DevLab servers, a fake
//! Docker socket, the `services` tool group, the Developer-mode gate of the
//! IPC command, and which agent a service is attributed to.
//!
//! * `services_list probe=true` lists `:4561` and `:4562` as `node`, status
//!   200, with "DevLab" in the title;
//! * `port=4562` returns exactly one service line;
//! * a fake Docker (a `UnixListener` under the temp dir, reached through
//!   `DOCKER_HOST=unix://...`) answers `GET /containers/json` with one
//!   container publishing a port and a traefik label: the container row
//!   appears, the label (not on the allowlist) never reaches the output, and
//!   Astral asked Docker for nothing but the container list;
//! * the bridge client answers `roots/list` with the DevLab repo folder, so
//!   the two DevLab rows carry `agent=<client name>`;
//! * the `services` group switched off: `services_list` leaves `tools/list`
//!   and a call by name is refused;
//! * Developer mode off: the `local_services_scan` IPC command (called with
//!   the real main webview, the same function the frontend reaches) returns
//!   `Err("Developer mode is off")`.
//!
//! Not a `cargo test`: it needs a window server and DevLab on two ports.
//! Read-only against DevLab (one `GET /` per port). Run it under a temporary
//! `HOME` and a short `ASTRAL_DEV_DIR` (see the e2e-verify skill):
//!
//! ```text
//! node tools/devlab/server.mjs --port 4561 &
//! node tools/devlab/server.mjs --port 4562 &
//! cargo build -p astral-mcp && cargo build -p astral-desktop --example localsvc_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   LOCALSVC_E2E_PORTS=4561,4562 LOCALSVC_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
//!   target/debug/examples/localsvc_e2e
//! ```
//!
//! `LOCALSVC_E2E_ROOT` is the folder DevLab was started from (a git
//! repository); it defaults to the repository this example is built from.
//! Prints one line per check and exits 1 if any failed.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::Manager as _;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

const CLIENT: &str = "localsvc-e2e";
const LABEL_MARKER: &str = "NOLABEL-MARKER-7f3a";
const DOCKER_BODY: &str = r#"[{"Id":"0123456789abcdef0123","Names":["/shop-db-1"],"Image":"postgres:16","State":"running","Status":"Up 2 hours","Created":1700000000,"Ports":[{"IP":"0.0.0.0","PrivatePort":5432,"PublicPort":5433,"Type":"tcp"}],"Labels":{"com.docker.compose.project":"shop","com.docker.compose.service":"db","traefik.http.middlewares.auth.basicauth.users":"NOLABEL-MARKER-7f3a"}}]"#;

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
    root: String,
    roots_asked: u32,
}

impl Mcp {
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let msg = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(60), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            // The server asks this client for its project folders.
            if v["method"] == "roots/list" && v.get("id").is_some() {
                self.roots_asked += 1;
                let reply = json!({"jsonrpc": "2.0", "id": v["id"], "result": {"roots": [{"uri": format!("file://{}", self.root), "name": "devlab"}]}});
                self.stdin.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                continue;
            }
            if v["id"] == json!(self.id) && v.get("method").is_none() {
                return v;
            }
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

/// The service lines of a `services_list` answer: `:<port> ...`.
fn service_lines(t: &str) -> Vec<String> {
    t.lines().filter(|l| l.starts_with(':') && l[1..].starts_with(|c: char| c.is_ascii_digit())).map(str::to_owned).collect()
}

struct Checks(u32);

impl Checks {
    fn check(&mut self, name: &str, ok: bool, detail: &str) {
        if ok {
            println!("PASS {name}");
        } else {
            println!("FAIL {name}: {detail}");
            self.0 += 1;
        }
    }
}

/// A Docker daemon that only knows `GET /containers/json`. Records each request line.
#[cfg(unix)]
fn fake_docker(sock: &Path, seen: Arc<Mutex<Vec<String>>>) {
    // Bound now (no runtime yet in `setup`), served once the runtime runs.
    let std_listener = std::os::unix::net::UnixListener::bind(sock).expect("bind the fake Docker socket");
    std_listener.set_nonblocking(true).expect("non-blocking socket");
    tauri::async_runtime::spawn(async move {
        let listener = tokio::net::UnixListener::from_std(std_listener).expect("Tokio listener");
        loop {
            let Ok((mut s, _)) = listener.accept().await else { return };
            let seen = Arc::clone(&seen);
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut b = [0u8; 1024];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    match s.read(&mut b).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&b[..n]),
                    }
                }
                let first = String::from_utf8_lossy(&buf).lines().next().unwrap_or_default().to_owned();
                seen.lock().unwrap().push(first.clone());
                let (status, body) = if first.starts_with("GET /containers/json") { ("200 OK", DOCKER_BODY) } else { ("404 Not Found", "{}") };
                let resp = format!("HTTP/1.0 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
                let _ = s.shutdown().await;
            });
        }
    });
}

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(app: tauri::AppHandle, seen: Arc<Mutex<Vec<String>>>) {
    let bridge = std::env::var("LOCALSVC_E2E_BRIDGE").expect("LOCALSVC_E2E_BRIDGE");
    let ports: Vec<u16> = std::env::var("LOCALSVC_E2E_PORTS").unwrap_or_else(|_| "4561,4562".into()).split(',').filter_map(|p| p.trim().parse().ok()).collect();
    assert!(ports.len() == 2, "LOCALSVC_E2E_PORTS wants two ports");
    let (p1, p2) = (ports[0], ports[1]);
    let root = std::env::var("LOCALSVC_E2E_ROOT").unwrap_or_else(|_| Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(3).unwrap().display().to_string());
    let mut c = Checks(0);

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0, root: root.clone(), roots_asked: 0 };
    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {"roots": {}}, "clientInfo": {"name": CLIENT, "version": "1"}})).await;
    c.check("initialize", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();
    let list = mcp.request("tools/list", json!({})).await.to_string();
    c.check("services_list is in tools/list with Developer mode on (group default)", list.contains("\"services_list\""), &list);

    // 1 and 3 and 6: one full call.
    let r = mcp.call("services_list", json!({"probe": true})).await;
    let t = text(&r);
    let all = service_lines(&t);
    let line_of = |p: u16| all.iter().find(|l| l.starts_with(&format!(":{p} "))).cloned().unwrap_or_default();
    for p in [p1, p2] {
        let l = line_of(p);
        c.check(&format!("1. :{p} is listed as node, status 200, DevLab in the title"), l.contains(" node ") && l.contains(" 200 ") && l.contains("DevLab"), &t);
    }

    let docker = all.iter().find(|l| l.starts_with(":5433 ")).cloned().unwrap_or_default();
    c.check("3. the fake Docker container appears as a row (:5433 docker shop-db-1 postgres:16 compose=shop)", docker.contains("docker shop-db-1 postgres:16") && docker.contains("compose=shop") && docker.contains("running"), &t);
    c.check("3. the trailer says docker: ok", t.contains("docker: ok"), &t);
    let everything = serde_json::to_string(&r).unwrap_or_default();
    c.check("3. the non-allowlisted label (traefik basicauth) is absent from the output", !everything.contains(LABEL_MARKER) && !everything.to_lowercase().contains("basicauth"), &t);
    let requests = seen.lock().unwrap().clone();
    c.check("3. Astral asked Docker for the container list only", !requests.is_empty() && requests.iter().all(|r| r.starts_with("GET /containers/json")), &format!("{requests:?}"));

    let agent = format!("agent={CLIENT}");
    if mcp.roots_asked == 0 {
        println!("NOT RUN 6. attribution: the server never asked the client for roots/list");
    } else {
        c.check("6. both DevLab rows carry the MCP client as agent", line_of(p1).contains(&agent) && line_of(p2).contains(&agent), &t);
        c.check("6. the container row (no folder of that client) has no agent", !docker.contains("agent="), &docker);
    }

    // 2.
    let r = mcp.call("services_list", json!({"port": p2})).await;
    let lines = service_lines(&text(&r));
    c.check(&format!("2. port={p2} returns exactly one service line"), lines.len() == 1 && lines[0].starts_with(&format!(":{p2} ")), &text(&r));

    // 4. The group off.
    let mut settings = astral_mcp::policy::Settings { enabled: true, ..Default::default() };
    settings.groups.services = false;
    astral_desktop::devmcp::apply_settings(settings).await.expect("apply_settings");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let list = mcp.request("tools/list", json!({})).await.to_string();
    c.check("4. with the services group off, services_list is not in tools/list", !list.contains("\"services_list\""), &list);
    let r = mcp.call("services_list", json!({})).await;
    c.check("4. …and calling it is refused", r["isError"] == true && service_lines(&text(&r)).is_empty(), &r.to_string());

    // 5. Developer mode off: the IPC command, with the real main webview.
    astral_desktop::devmcp::apply_settings(astral_mcp::policy::Settings::default()).await.expect("apply_settings");
    tokio::time::sleep(Duration::from_millis(500)).await;
    match app.get_webview_window("main") {
        Some(w) => {
            let r = astral_desktop::commands::local_services::local_services_scan(w.as_ref().clone(), None).await;
            c.check("5. Developer mode off: local_services_scan returns Err", r.as_ref().err().is_some_and(|e| e == "Developer mode is off"), &format!("{:?}", r.map(|s| s.services.len())));
        }
        None => println!("NOT RUN 5. no main window in this app"),
    }
    let _ = child.kill().await;

    println!("{}", if c.0 == 0 { "ALL CHECKS PASSED" } else { "SOME CHECKS FAILED" });
    astral_desktop::devmcp::shutdown();
    std::process::exit(i32::from(c.0 != 0));
}

/// The fake Docker is a Unix socket, so there is nothing to run on Windows.
#[cfg(not(unix))]
fn main() {
    // Every main starts with the guard (tests/shipped_config.rs), even one that only skips.
    astral_desktop::gateway_auth::keep_examples_offline();
    println!("SKIP localsvc_e2e: needs a Unix socket (not verified on Windows)");
}

#[cfg(unix)]
fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    assert!(std::env::var_os("HOME").is_some(), "run with a scratch HOME");
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser"}"#).unwrap();

    // The fake Docker lives next to the app's data (a short path under the temp dir).
    let sock_dir = PathBuf::from(std::env::var("ASTRAL_DEV_DIR").expect("ASTRAL_DEV_DIR")).parent().expect("a parent folder").to_path_buf();
    let sock = sock_dir.join("docker.sock");
    // Read once by the scan, before any thread of ours looks at the environment.
    std::env::set_var("DOCKER_HOST", format!("unix://{}", sock.display()));
    let seen = Arc::new(Mutex::new(Vec::new()));

    tauri::Builder::default()
        .setup(move |app| {
            astral_desktop::devmcp::init(app.handle());
            fake_docker(&sock, Arc::clone(&seen));
            let h = app.handle().clone();
            let seen = Arc::clone(&seen);
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h, seen).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(120)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
