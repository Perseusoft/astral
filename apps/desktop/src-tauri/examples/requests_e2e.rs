//! End-to-end check of saved API requests (#173) in a real Tauri app, over MCP
//! (the bridge binary), against DevLab:
//!
//! * `request_run` of a pasted `GET /api/products` with `expect: 200` passes;
//! * a saved `POST /api/orders` with `Authorization: Bearer {{apiToken}}` (a
//!   keychain variable, seeded in the in-memory secret store and bound to
//!   DevLab's origin) gets `authorizationReceived: true`, and the token is in
//!   no output, no stored run, no evidence file;
//! * `repeat: 5` prints the stats line;
//! * `request_save` then `request_list` shows the request; `request_history`
//!   lists the run; `request_evidence` writes `evidence.md` with a "Replay"
//!   section and no token;
//! * a write on a protected env (a second loopback port) is refused when the
//!   native confirmation is answered no (`apireq::CONFIRM_ANSWER_FOR_EXAMPLES`
//!   stands in for the dialog);
//! * a loopback port no project declares is refused the same way;
//! * `run_script` with `astral.request` returns the status and no token, and
//!   refuses a protected write without asking;
//! * the DevLab API console (`/api-console.html`) is opened in a tab and its
//!   form submitted (a `POST /api/orders` with a bearer token typed in, then a
//!   `GET /api/orders/<id>`): `request_list({recent: true})` shows
//!   `POST /api/orders` and `GET /api/orders/{id}` with the token turned into a
//!   `{{authToken}}` variable, and the token is in no file under
//!   `request-recents` (the tab is opened and the form clicked by this
//!   example, not by an MCP client);
//! * `request_get` reads a saved request in full and `request_scenario` adds,
//!   updates (null removes an override) and deletes scenarios; a delete or a
//!   `request_save` overwrite the user declines writes nothing, and neither is
//!   callable from a script (#212);
//! * the `requests` group switched off: `request_*` leave `tools/list` and a
//!   call by name is refused.
//!
//! Not a `cargo test`: it needs a window server and DevLab. It sends a few
//! `GET`s and one `POST /api/orders` to DevLab and nothing anywhere else.
//! Secrets live in the in-memory store (`keep_examples_offline`), never the OS
//! keychain. Run it under a temporary `HOME` and a short `ASTRAL_DEV_DIR`
//! (see the e2e-verify skill):
//!
//! ```text
//! node tools/devlab/server.mjs --port 4565 &
//! cargo build -p astral-mcp && cargo build -p astral-desktop --example requests_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   REQUESTS_E2E_URL=http://127.0.0.1:4565 REQUESTS_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
//!   target/debug/examples/requests_e2e
//! ```
//!
//! The port after DevLab's (4566) is the protected env and the one after
//! (4567) the undeclared port; nothing needs to listen on them. Prints one
//! line per check and exits 1 if any failed.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use astral_desktop::{commands::browser, devmcp};
use serde_json::{json, Value};
use tauri::Manager;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

/// A fake value that DevLab's `POST /api/orders` accepts as a bearer token.
const TOKEN: &str = "fake-token-requests-e2e-4417";
const KEYCHAIN_ID: &str = "requests.apiToken";

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
    /// Everything every tool returned, to look for the token at the end.
    seen: String,
}

impl Mcp {
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let msg = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(60), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(self.id) && v.get("method").is_none() {
                self.seen.push_str(&line);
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

struct Checks(u32);

impl Checks {
    fn check(&mut self, name: &str, ok: bool, detail: &str) {
        if ok {
            println!("PASS {name}");
        } else {
            println!("FAIL {name}: {}", detail.chars().take(1200).collect::<String>());
            self.0 += 1;
        }
    }
}

fn make_project(home: &Path, base: &str, guarded: &str) -> PathBuf {
    let root = home.join("devlab-requests");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    let cfg = json!({
        "project": "devlab-requests",
        "envs": { "local": { "baseUrl": base }, "guarded": { "baseUrl": guarded, "protected": true } },
        "defaultEnv": "local",
        "vars": { "apiToken": { "keychain": KEYCHAIN_ID } }
    });
    std::fs::write(root.join(".astral/config.json"), serde_json::to_vec_pretty(&cfg).unwrap()).unwrap();
    root
}

/// The id after `run ` in a `request_run` answer.
fn run_id_of(t: &str) -> String {
    t.lines().find_map(|l| l.strip_prefix("run ")).and_then(|l| l.split(' ').next()).unwrap_or_default().to_owned()
}

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(app: tauri::AppHandle, home: PathBuf) {
    let base = std::env::var("REQUESTS_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4565".into());
    let bridge = std::env::var("REQUESTS_E2E_BRIDGE").expect("REQUESTS_E2E_BRIDGE");
    let port: u16 = base.rsplit(':').next().and_then(|p| p.trim_end_matches('/').parse().ok()).expect("REQUESTS_E2E_URL with a port");
    let (guarded, undeclared) = (format!("http://127.0.0.1:{}", port + 1), port + 2);
    let mut c = Checks(0);

    let root = make_project(&home, &base, &guarded);
    let data = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::write(data.join("projects.json"), json!([{ "root": root.display().to_string(), "addedAt": 1 }]).to_string()).unwrap();
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(2, std::sync::atomic::Ordering::SeqCst);

    // The keychain secret, written the way the UI writes it, into the in-memory store.
    assert!(identity_broker::keystore::memory_store_active(), "this example must use the in-memory secret store, never the OS keychain");
    let key = astral_mcp::project::keychain_key(&root, KEYCHAIN_ID);
    let entry = serde_json::to_string(&astral_mcp::project::KeychainEntry { v: TOKEN.into(), origins: vec![base.clone()] }).unwrap();
    identity_broker::SecretStore::set(astral_mcp::project::KEYCHAIN_SCOPE, &key, &entry).expect("seed the in-memory secret");
    println!("secret store used: in-memory store");

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0, seen: String::new() };
    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "requests-e2e", "version": "1"}})).await;
    c.check("initialize through the real bridge and socket", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();
    let list = mcp.request("tools/list", json!({})).await.to_string();
    let names = ["request_list", "request_run", "request_save", "request_history", "request_evidence"];
    c.check("the five request tools are listed with a settings file that does not mention the group", names.iter().all(|t| list.contains(&format!("\"{t}\""))), &list);

    // 1. A pasted GET with an assertion.
    let r = mcp.call("request_run", json!({"from": format!("curl {base}/api/products"), "expect": {"status": 200}})).await;
    let t = text(&r);
    println!("--- request_run GET /api/products ---\n{t}\n---");
    c.check("1. GET /api/products expect 200 passes", r["isError"] != true && t.starts_with("GET [local] 200") && t.contains("request: GET /api/products") && t.contains("expects 1/1 PASS"), &t);

    // 2. A saved POST with a keychain bearer token.
    let saved = mcp
        .call(
            "request_save",
            json!({
                "name": "Create order", "ticket": "Perseusoft/astral#173", "folder": "orders",
                "request": {
                    "method": "POST", "url": "{{baseUrl}}/api/orders",
                    "headers": {"content-type": "application/json", "authorization": "Bearer {{apiToken}}"},
                    "body": {"type": "json", "json": {"items": [{"productId": "p-1", "qty": 2}]}},
                    "expect": {"status": 201, "maxMs": 5000, "jsonPath": [{"path": "$.authorizationReceived", "equals": true}]}
                }
            }),
        )
        .await;
    c.check("request_save writes .astral/requests/orders/create-order.json", saved["isError"] != true && root.join(".astral/requests/orders/create-order.json").is_file(), &text(&saved));
    let listed = text(&mcp.call("request_list", json!({})).await);
    println!("--- request_list ---\n{listed}\n---");
    c.check("request_list shows it with its expectation", listed.contains("orders/create-order POST {{baseUrl}}/api/orders expect=201"), &listed);

    let r = mcp.call("request_run", json!({"id": "orders/create-order"})).await;
    let t = text(&r);
    println!("--- request_run orders/create-order ---\n{t}\n---");
    let compact: String = t.split_whitespace().collect();
    c.check("2. POST /api/orders with Bearer {{apiToken}}: authorizationReceived is true", r["isError"] != true && compact.contains("\"authorizationReceived\":true") && t.contains("expects 3/3 PASS"), &t);
    c.check("2. the token is not in the output", !t.contains(TOKEN), &t);
    let run_id = run_id_of(&t);
    c.check("2. the run has an id", !run_id.is_empty(), &t);

    // 3. Repeats.
    let r = mcp.call("request_run", json!({"id": "orders/create-order", "repeat": 5, "repeatWrites": true})).await;
    let t = text(&r);
    c.check("3. repeat 5 prints min, median, p95, max and the cold note", t.contains("repeat 5: min") && t.contains("median") && t.contains("p95") && t.contains("max") && t.contains("first cold"), &t);
    let r = mcp.call("request_run", json!({"from": format!("curl {base}/api/products"), "repeat": 5})).await;
    println!("--- request_run GET repeat 5 ---\n{}\n---", text(&r));
    c.check("3. a read repeats 5 times without repeatWrites", text(&r).contains("repeat 5: min"), &text(&r));

    // 4. History and evidence.
    let hist = text(&mcp.call("request_history", json!({"id": "orders/create-order"})).await);
    println!("--- request_history ---\n{hist}\n---");
    c.check("4. request_history lists the run", hist.contains(&run_id) && hist.contains("PASS"), &hist);
    let ev = mcp.call("request_evidence", json!({"runId": run_id})).await;
    println!("--- request_evidence ---\n{}\n---", text(&ev));
    let dir = root.join(".astral/exports/requests").join(&run_id);
    let md = std::fs::read_to_string(dir.join("evidence.md")).unwrap_or_default();
    c.check("4. request_evidence wrote evidence.md with a Replay section", ev["isError"] != true && md.contains("Replay") && md.contains("{{apiToken}}"), &format!("{} / {md}", text(&ev)));
    let stored = std::fs::read_to_string(data.join("request-runs").join(&run_id).join("run.json")).unwrap_or_default();
    let ejson = std::fs::read_to_string(dir.join("evidence.json")).unwrap_or_default();
    c.check("4. the token is in neither evidence.md, evidence.json nor run.json", !md.is_empty() && !stored.is_empty() && ![&md, &ejson, &stored].iter().any(|s| s.contains(TOKEN)), "");

    // 5. A write on a protected env, the confirmation answered no.
    let dry = mcp.call("request_save", json!({"name": "Dry order", "request": {"method": "POST", "url": "{{baseUrl}}/api/orders", "body": {"type": "json", "json": {"items": []}}}})).await;
    c.check("5. a request without a secret is saved", dry["isError"] != true, &text(&dry));
    let r = mcp.call("request_run", json!({"id": "dry-order", "env": "guarded"})).await;
    let t = text(&r);
    println!("--- protected env POST, confirmation answered no ---\n{t}\n---");
    c.check("5. a POST on the protected env is refused when the confirmation is no", r["isError"] == true && t.contains("confirmation"), &t);
    let r = mcp.call("request_run", json!({"id": "dry-order", "env": "guarded", "repeat": 3})).await;
    c.check("5. …also with repeat", r["isError"] == true && text(&r).contains("confirmation"), &text(&r));

    // 6. A loopback port nobody declared.
    let r = mcp.call("request_run", json!({"from": format!("curl http://127.0.0.1:{undeclared}/")})).await;
    let t = text(&r);
    println!("--- undeclared loopback port, answered no ---\n{t}\n---");
    c.check("6. an undeclared loopback port is refused when asked and answered no", r["isError"] == true && t.contains(&format!("port {undeclared}")), &t);

    // 7. astral.request in a script.
    let code = "const r = await astral.request('orders/create-order', {env: 'local'}); return {status: r.status, ok: r.ok, ms: r.ms, body: r.body};";
    let r = mcp.call("run_script", json!({"code": code})).await;
    let t = text(&r);
    println!("--- run_script astral.request ---\n{t}\n---");
    c.check("7. astral.request returns the status", r["isError"] != true && t.contains("\"status\":201") && t.contains("\"ok\":true"), &t);
    let r = mcp.call("run_script", json!({"code": "return await astral.request('dry-order', {env: 'guarded'});"})).await;
    c.check("7. a script's write on the protected env is refused without a dialog", r["isError"] == true && text(&r).contains("never sends one"), &text(&r));
    let r = mcp.call("run_script", json!({"code": "return await astral.call('request_evidence', {runId: 'x'});"})).await;
    c.check("7. request_evidence is not callable from a script", text(&r).contains("cannot run inside a script"), &text(&r));

    // 9. Recent calls per endpoint, from the page's own fetches (DevLab's API console).
    const TAB: &str = "panel-requests";
    browser::browser_tab_open(app.clone(), TAB.into(), Some(format!("{base}/api-console.html")), 0.0, 40.0, 900.0, 700.0, None).await.expect("open the API console");
    tokio::time::sleep(Duration::from_secs(2)).await;
    devmcp::watch(TAB, true).expect("watch the tab");
    tokio::time::sleep(Duration::from_secs(1)).await;
    let wv = app.get_webview(&format!("astral-tab-{TAB}")).expect("the tab's webview");
    wv.eval(format!("document.getElementById('order-token').value = '{TOKEN}'; document.querySelector('[data-testid=order-send]').click();")).expect("submit the form");
    tokio::time::sleep(Duration::from_secs(2)).await;
    wv.eval("document.querySelector('[data-testid=order-get]').click();").expect("get the order");
    let mut recent = String::new();
    for _ in 0..20 {
        recent = text(&mcp.call("request_list", json!({"recent": true})).await);
        if recent.contains("POST /api/orders") && recent.contains("GET /api/orders/{id}") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    println!("--- request_list recent ---\n{recent}\n---");
    c.check("9. request_list({recent: true}) shows POST /api/orders from the console form", recent.contains("POST /api/orders 201") && recent.contains(&base), &recent);
    c.check("9. a numeric id in the path is an {id} template", recent.contains("GET /api/orders/{id} 200"), &recent);
    let by_origin = text(&mcp.call("request_list", json!({"recent": true, "origin": base})).await);
    c.check("9. …and narrowing by origin keeps them", by_origin.contains("POST /api/orders"), &by_origin);
    let elsewhere = text(&mcp.call("request_list", json!({"recent": true, "origin": "https://example.org"})).await);
    c.check("9. …and another origin lists nothing", elsewhere.contains("nothing remembered"), &elsewhere);
    let dir = data.join("request-recents");
    let files: Vec<String> = std::fs::read_dir(&dir).map(|d| d.flatten().filter_map(|e| std::fs::read_to_string(e.path()).ok()).collect()).unwrap_or_default();
    let joined = files.join("\n");
    c.check("9. the file holds the call with the credential as {{authToken}} and never the token", joined.contains("POST /api/orders") && joined.contains("{{authToken}}") && !joined.contains(TOKEN), &joined);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let modes: Vec<u32> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.metadata().unwrap().permissions().mode() & 0o777).collect();
        c.check("9. the recents file is 0600", !modes.is_empty() && modes.iter().all(|m| *m == 0o600), &format!("{modes:?}"));
    }

    // 10. Setting a project up as an agent would (#212): the DevLab spec by URL into a folder, an env, a collection.
    let pre = text(&mcp.call("request_openapi_import", json!({"url": format!("{base}/openapi.json"), "folder": "devlab-api", "preview": true})).await);
    let sha = pre.split("specSha256 ").nth(1).and_then(|r| r.split_whitespace().next()).unwrap_or_default().to_owned();
    c.check("10. a preview of DevLab's openapi.json lists operations under the folder and a hash", pre.contains("devlab-api/orders/") && sha.len() == 64 && !root.join(".astral/requests/devlab-api").exists(), &pre);
    let r = mcp.call("request_openapi_import", json!({"url": format!("{base}/openapi.json"), "folder": "devlab-api", "specSha256": "0".repeat(64)})).await;
    c.check("10. an import with another hash is refused", r["isError"] == true && text(&r).contains("changed since the preview"), &text(&r));
    let r = mcp.call("request_openapi_import", json!({"url": format!("{base}/openapi.json"), "folder": "devlab-api", "specSha256": sha})).await;
    c.check("10. the import saves one request per operation, tags as folders", r["isError"] != true && root.join(".astral/requests/devlab-api/orders").is_dir() && text(&r).contains("0 failed"), &text(&r));
    let r = mcp.call("request_openapi_import", json!({"url": format!("http://127.0.0.1:{undeclared}/openapi.json"), "preview": true})).await;
    c.check("10. a spec on a loopback port nobody declared asks the user, who said no", r["isError"] == true, &text(&r));
    let r = mcp.call("request_env", json!({"action": "set", "env": "demo", "baseUrl": format!("http://127.0.0.1:{undeclared}")})).await;
    c.check("10. a new env in a project the user added asks the user (no) and writes nothing", r["isError"] == true && text(&r).contains("confirmation") && !std::fs::read_to_string(root.join(".astral/config.json")).unwrap().contains("demo"), &text(&r));
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(1, std::sync::atomic::Ordering::SeqCst);
    let r = mcp.call("request_env", json!({"action": "set", "env": "demo", "baseUrl": format!("http://127.0.0.1:{undeclared}"), "vars": {"authToken": {"keychain": "devlab-api.token"}}})).await;
    c.check("10. …and with a yes the env and the variable reference are written, with no secret", r["isError"] != true, &text(&r));
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(2, std::sync::atomic::Ordering::SeqCst);
    let cfg = std::fs::read_to_string(root.join(".astral/config.json")).unwrap();
    c.check("10. config.json holds the reference and never the token", cfg.contains("devlab-api.token") && !cfg.contains(TOKEN), &cfg);
    let r = mcp.call("request_env", json!({"action": "set", "env": "guarded", "protected": false})).await;
    c.check("10. an agent cannot turn a protected env off", r["isError"] == true && text(&r).contains("cannot turn protection off"), &text(&r));
    let r = mcp.call("request_env", json!({"action": "set", "env": "local", "vars": {"leak": TOKEN}})).await;
    c.check("10. a secret-looking value is refused", r["isError"] == true, &text(&r));
    let first = pre.lines().find(|l| l.starts_with("devlab-api/orders/")).and_then(|l| l.split(' ').next()).unwrap_or_default().to_owned();
    let r = mcp.call("request_collection_save", json!({"id": "devlab-smoke", "collection": {"name": "DevLab smoke", "items": [{"id": first}]}})).await;
    c.check("10. a collection of an imported request is saved", r["isError"] != true && root.join(".astral/requests/_collections/devlab-smoke.json").is_file(), &text(&r));
    let r = mcp.call("request_delete", json!({"id": first})).await;
    c.check("10. a delete without confirm is refused", r["isError"] == true && text(&r).contains("confirm: true"), &text(&r));
    // confirm: true alone is not enough: the native dialog (answered no here) must approve.
    let r = mcp.call("request_folder", json!({"action": "delete", "folder": "devlab-api", "deleteRequests": true, "confirm": true})).await;
    c.check("10. a folder delete the user declines in the dialog deletes nothing", r["isError"] == true && text(&r).contains("Nothing was deleted") && root.join(".astral/requests/devlab-api").exists(), &text(&r));
    let r = mcp.call("request_delete", json!({"id": first, "confirm": true})).await;
    c.check("10. a request delete the user declines deletes nothing", r["isError"] == true && root.join(format!(".astral/requests/{first}.json")).is_file(), &text(&r));
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(1, std::sync::atomic::Ordering::SeqCst);
    let r = mcp.call("request_folder", json!({"action": "delete", "folder": "devlab-api", "deleteRequests": true, "confirm": true})).await;
    c.check("10. …and once the user approves, the tree is removed", r["isError"] != true && !root.join(".astral/requests/devlab-api").exists(), &text(&r));
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(2, std::sync::atomic::Ordering::SeqCst);
    let r = mcp.call("run_script", json!({"code": "return await astral.requestEnv({action: 'list'});"})).await;
    c.check("10. a script cannot call the setup tools", text(&r).contains("cannot run inside a script") || r["isError"] == true, &text(&r));

    // 11. request_get and request_scenario (#212): read in full, edit only the scenarios, ask before a delete or an overwrite.
    let file = root.join(".astral/requests/orders/create-order.json");
    let r = mcp.call("request_get", json!({"id": "orders/create-order"})).await;
    c.check("11. request_get returns the whole request in an untrusted block", r["isError"] != true && text(&r).contains("UNTRUSTED") && text(&r).contains("{{baseUrl}}/api/orders") && text(&r).contains("0 scenario(s)"), &text(&r));
    let r = mcp.call("request_scenario", json!({"id": "orders/create-order", "action": "add", "name": "Missing items", "scenario": {"body": {"type": "json", "json": {}}, "expect": {"status": 400}}})).await;
    let on_disk: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap_or_default()).unwrap_or(Value::Null);
    c.check("11. request_scenario add writes one scenario and leaves the request alone", r["isError"] != true && on_disk["scenarios"].as_array().map(Vec::len) == Some(1) && on_disk["method"] == "POST", &text(&r));
    let r = mcp.call("request_scenario", json!({"id": "orders/create-order", "action": "update", "name": "missing items", "scenario": {"body": null}})).await;
    let on_disk: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap_or_default()).unwrap_or(Value::Null);
    c.check("11. update with null removes the override", r["isError"] != true && on_disk["scenarios"][0].get("body").is_none() && on_disk["scenarios"][0]["expect"]["status"] == 400, &text(&r));
    let r = mcp.call("request_scenario", json!({"id": "orders/create-order", "action": "add", "name": "Default"})).await;
    c.check("11. the name Default is refused", r["isError"] == true, &text(&r));
    let before = std::fs::read_to_string(&file).unwrap_or_default();
    let r = mcp.call("request_scenario", json!({"id": "orders/create-order", "action": "delete", "name": "Missing items"})).await;
    c.check("11. a scenario delete the user declines deletes nothing", r["isError"] == true && std::fs::read_to_string(&file).unwrap_or_default() == before, &text(&r));
    let r = mcp.call("request_save", json!({"name": "Create order", "folder": "orders", "replace": true, "request": {"method": "GET", "url": "{{baseUrl}}/api/orders"}})).await;
    c.check("11. an overwrite the user declines writes nothing", r["isError"] == true && std::fs::read_to_string(&file).unwrap_or_default() == before, &text(&r));
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(1, std::sync::atomic::Ordering::SeqCst);
    let r = mcp.call("request_scenario", json!({"id": "orders/create-order", "action": "delete", "name": "Missing items"})).await;
    let on_disk: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap_or_default()).unwrap_or(Value::Null);
    c.check("11. …and once approved the scenario is gone", r["isError"] != true && on_disk.get("scenarios").is_none(), &text(&r));
    #[cfg(debug_assertions)]
    astral_desktop::apireq::CONFIRM_ANSWER_FOR_EXAMPLES.store(2, std::sync::atomic::Ordering::SeqCst);
    let r = mcp.call("run_script", json!({"code": "return await astral.call('request_get', {id: 'orders/create-order'});"})).await;
    c.check("11. a script cannot call request_get", text(&r).contains("cannot run inside a script") || r["isError"] == true, &text(&r));

    // 8. The group off.
    let mut settings = astral_mcp::policy::Settings { enabled: true, ..Default::default() };
    settings.groups.requests = false;
    astral_desktop::devmcp::apply_settings(settings).await.expect("apply_settings");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let list = mcp.request("tools/list", json!({})).await.to_string();
    c.check("8. with the requests group off, no request_* tool is listed", !list.contains("\"request_"), &list);
    let r = mcp.call("request_run", json!({"id": "orders/create-order"})).await;
    c.check("8. …and a call by name is refused", r["isError"] == true && text(&r).contains("turned off by the user"), &text(&r));

    // The token went nowhere.
    c.check("the token is in nothing any tool returned", !mcp.seen.contains(TOKEN), "a tool output holds the token");
    let _ = child.kill().await;
    astral_desktop::devmcp::apply_settings(astral_mcp::policy::Settings::default()).await.ok();

    println!("{}", if c.0 == 0 { "ALL CHECKS PASSED" } else { "SOME CHECKS FAILED" });
    astral_desktop::devmcp::shutdown();
    std::process::exit(i32::from(c.0 != 0));
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine; secrets stay in memory.
    astral_desktop::gateway_auth::keep_examples_offline();
    let home = PathBuf::from(std::env::var_os("HOME").expect("run with a scratch HOME"));
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    // A settings file from before the requests group: it must come up on.
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","groups":{"script":true}}"#).unwrap();

    tauri::Builder::default()
        .setup(move |app| {
            astral_desktop::devmcp::init(app.handle());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle, home).await;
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
