//! End-to-end check of test runs (#31) against a real WKWebView panel and
//! DevLab: `run_script` + `astral.test` drives a login, a password reset
//! through DevLab's mailbox and a failing checkout, and each run leaves a
//! report folder with screenshots, evidence, an action timeline and (for one
//! run) a recording; a fourth run is a guide (#48): a Spanish sign-up guide
//! with `guide.md` and `guide.html`.
//!
//! Not a `cargo test`: it needs a window server and DevLab with the account
//! pages (`tools/devlab`, `/login`, `/forgot-password`, `/__devlab/mailbox`).
//! Run by hand (macOS):
//!
//! ```text
//! node tools/devlab/server.mjs --port 4557 &
//! cargo build -p astral-mcp
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev \
//!   TEST_RUNS_E2E_URL=http://127.0.0.1:4557 TEST_RUNS_E2E_BRIDGE=target/debug/astral-mcp \
//!   cargo run -p astral-desktop --example test_runs_e2e
//! ```
//!
//! `HOME` is overridden so settings, the audit log and the test runs go to a
//! scratch directory (`<data_dir>/astral/test-runs`, under that `HOME`).
//! The example resets DevLab first (`POST /__devlab/reset`). It opens
//! nothing on its own: it prints the report paths. One line per check;
//! exits 1 on the first failure.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

const TAB: &str = "panel-tests";
const SECRETS: &[&str] = &["Demo1234!", "Nueva5678", "mala-clave"];

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
}

impl Mcp {
    /// A request; notifications seen meanwhile are printed (progress) and returned.
    async fn request(&mut self, method: &str, params: Value) -> (Value, Vec<Value>) {
        self.id += 1;
        let msg = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        let mut notes = Vec::new();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(150), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(self.id) {
                return (v, notes);
            }
            if v["method"] == "notifications/progress" {
                println!("      · {}", v["params"]["message"].as_str().unwrap_or_default());
            }
            notes.push(v);
        }
    }
    async fn notify(&mut self, method: &str) {
        let msg = json!({"jsonrpc": "2.0", "method": method});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await.0["result"].clone()
    }
    async fn script(&mut self, code: &str, timeout_ms: u64) -> (Value, Vec<Value>) {
        let (r, notes) = self.request("tools/call", json!({"name": "run_script", "arguments": {"code": code, "tabId": TAB, "timeoutMs": timeout_ms}, "_meta": {"progressToken": format!("e2e-{}", self.id)}})).await;
        (r["result"].clone(), notes)
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

fn body(r: &Value) -> Value {
    let t = text(r);
    let start = t.find(">>>\n").map_or(0, |i| i + 4);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| json!({"unparsed": t, "error": e.to_string()}))
}

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

fn all_bytes(dir: &Path) -> Vec<u8> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            out.extend(all_bytes(&p));
        } else if let Ok(b) = std::fs::read(&p) {
            out.extend(b);
        }
    }
    out
}

/// `POST <base><path>` with a JSON body, the minimal way.
async fn post(base: &str, path: &str, body: &str) {
    let hostport = base.trim_start_matches("http://").trim_end_matches('/');
    let Ok(mut s) = tokio::net::TcpStream::connect(hostport).await else { return };
    let req = format!("POST {path} HTTP/1.1\r\nHost: {hostport}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    let _ = s.write_all(req.as_bytes()).await;
    let mut buf = Vec::new();
    let _ = tokio::time::timeout(Duration::from_secs(3), s.read_to_end(&mut buf)).await;
}

/// Check one finished run: its folder, report and that no secret leaked.
fn check_run(label: &str, run: &Value, want: &str) -> (PathBuf, Value) {
    check(&format!("{label}: the run is {want}"), run["status"] == want, &run.to_string());
    let dir = PathBuf::from(run["dir"].as_str().unwrap_or_default());
    let report: Value = serde_json::from_slice(&std::fs::read(dir.join("report.json")).unwrap_or_default()).unwrap_or(Value::Null);
    let html = std::fs::read_to_string(dir.join("report.html")).unwrap_or_default();
    check(&format!("{label}: report.json and report.html written"), report["id"] == run["id"] && html.contains("<html lang=\"en\""), &dir.display().to_string());
    let bytes = all_bytes(&dir);
    for s in SECRETS {
        check(&format!("{label}: «{s}» appears nowhere in the run folder"), !bytes.windows(s.len()).any(|w| w == s.as_bytes()), "");
    }
    check(&format!("{label}: a markdown summary"), report["summary"].as_str().is_some_and(|m| m.contains("report.html")), &report["summary"].to_string());
    (dir, report)
}

async fn scenario(app: tauri::AppHandle) {
    let base = std::env::var("TEST_RUNS_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4557".into());
    let bridge = std::env::var("TEST_RUNS_E2E_BRIDGE").expect("TEST_RUNS_E2E_BRIDGE");
    post(&base, "/__devlab/reset", "{}").await;

    astral_desktop::commands::browser::browser_tab_open(app.clone(), TAB.into(), Some(format!("{base}/")), 0.0, 40.0, 1000.0, 760.0, None)
        .await
        .expect("browser_tab_open");
    tokio::time::sleep(Duration::from_secs(3)).await;

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0 };
    let (init, _) = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test-runs-e2e", "version": "1"}})).await;
    check("initialize", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.notify("notifications/initialized").await;
    let (list, _) = mcp.request("tools/list", json!({})).await;
    check("tools/list has the test-run tools", list.to_string().contains("\"test_runs_list\"") && list.to_string().contains("\"test_run_get\""), &list.to_string());

    // ── (a) Login: wrong password, then the right one. record: actions ──
    let login = format!(
        r#"
return await astral.test('Login with an account', async () => {{
  await astral.step('Open /account signed out', async () => {{
    await astral.navigate({{url: '{base}/account'}});
    await astral.expect.url('/login?next=');
    await astral.expect.visible({{role: 'heading', name: 'Sign in'}});
  }});
  await astral.step('Wrong password', async () => {{
    await astral.type({{locator: {{role: 'textbox', name: 'Email'}}, text: 'demo@devlab.test'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Password', exact: true}}, text: 'mala-clave'}});
    await astral.click({{locator: {{role: 'button', name: 'Sign in'}}}});
    await astral.expect.text('Incorrect email or password');
    await astral.expect.request({{urlContains: '/api/auth/login', method: 'POST', status: 401}});
    await astral.expect.noErrors({{ignoreStatus: [401]}});
  }});
  await astral.step('Right password', async () => {{
    await astral.type({{locator: {{role: 'textbox', name: 'Password', exact: true}}, text: 'Demo1234!'}});
    await astral.click({{locator: {{role: 'button', name: 'Sign in'}}}});
    await astral.expect.url(/\/account$/, {{timeoutMs: 8000}});
    await astral.expect.text('Hi, Demo User');
    await astral.expect.noErrors();
  }});
}}, {{record: 'actions'}});
"#
    );
    let (r, notes) = mcp.script(&login, 90_000).await;
    let v = body(&r);
    check("login: run_script answered with testRuns", v["testRuns"].is_array(), &v.to_string());
    let run = v["result"].clone();
    check("login: progress notifications arrived live", notes.iter().any(|n| n["params"]["message"].as_str().is_some_and(|m| m.contains("step 2 «Wrong password»"))), &format!("{notes:?}"));
    let (dir, report) = check_run("login", &run, "passed");
    let steps = report["steps"].as_array().cloned().unwrap_or_default();
    let typed: Vec<Value> = steps.iter().flat_map(|s| s["actions"].as_array().cloned().unwrap_or_default()).filter(|a| a["tool"] == "type").collect();
    check("login: the e-mail is shown, passwords are masked", typed.iter().any(|a| a["detail"] == "demo@devlab.test") && typed.iter().filter(|a| a["detail"] == "••••••").count() == 2, &format!("{typed:?}"));
    let clicks: Vec<Value> = steps.iter().flat_map(|s| s["actions"].as_array().cloned().unwrap_or_default()).filter(|a| a["tool"] == "click").collect();
    check(
        "login: each click has a marker point, a caption and a screenshot",
        !clicks.is_empty() && clicks.iter().all(|a| a["caption"] == "click «Sign in»" && a["shot"].as_str().is_some_and(|f| dir.join(f).exists())) && clicks.iter().any(|a| a["point"]["x"].is_number()),
        &format!("{clicks:?}"),
    );
    println!("      report: {}", dir.join("report.html").display());

    // ── (b) Forgot password through the mailbox. record: video ──
    let forgot = format!(
        r#"
return await astral.test('Reset a forgotten password', async () => {{
  await astral.step('Request the link', async () => {{
    await astral.navigate({{url: '{base}/forgot-password'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Email'}}, text: 'demo@devlab.test'}});
    await astral.click({{locator: {{role: 'button', name: 'Send link'}}}});
    await astral.expect.text('If that email is registered');
    await astral.expect.request({{urlContains: '/api/auth/forgot', method: 'POST', status: '2xx'}});
  }});
  await astral.step('Open the email', async () => {{
    await astral.navigate({{url: '{base}/__devlab/mailbox'}});
    await astral.click({{locator: {{role: 'link', name: 'Reset password', nth: 0}}}});
    await astral.expect.url('/reset-password?token=', {{timeoutMs: 8000}});
  }});
  await astral.step('Set a new password', async () => {{
    await astral.type({{locator: {{role: 'textbox', name: 'New password'}}, text: 'Nueva5678'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Confirm password'}}, text: 'Nueva5678'}});
    await astral.click({{locator: {{role: 'button', name: 'Save password'}}}});
    await astral.expect.text('Password updated');
    await astral.screenshot({{name: 'password saved'}});
  }});
  await astral.step('Sign in with the new password', async () => {{
    await astral.navigate({{url: '{base}/login'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Email'}}, text: 'demo@devlab.test'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Password', exact: true}}, text: 'Nueva5678'}});
    await astral.click({{locator: {{role: 'button', name: 'Sign in'}}}});
    await astral.expect.url(/\/account$/, {{timeoutMs: 8000}});
  }});
}}, {{record: 'video'}});
"#
    );
    let (r, _) = mcp.script(&forgot, 120_000).await;
    let v = body(&r);
    let run = v["result"].clone();
    let (dir, report) = check_run("forgot password", &run, "passed");
    let video = &report["video"];
    check("forgot password: frames recorded", video["frames"].as_array().is_some_and(|f| f.len() >= 8), &video.to_string());
    check("forgot password: animated PNG written", video["file"] == "recording.png" && dir.join("recording.png").exists(), &video.to_string());
    if cfg!(target_os = "macos") {
        check("forgot password: H.264 mp4 written by AVFoundation", video["mp4"] == "recording.mp4" && std::fs::metadata(dir.join("recording.mp4")).is_ok_and(|m| m.len() > 1000), &video.to_string());
    } else {
        // No native encoder off macOS (`devmcp/video.rs`): the animated PNG is the video.
        check("forgot password: no mp4 off macOS, the animated PNG stands in", video.get("mp4").is_none_or(Value::is_null) && !dir.join("recording.mp4").exists(), &video.to_string());
    }
    println!("      report: {}", dir.join("report.html").display());

    // ── (c) Checkout fails: evidence of the failure. record: steps ──
    let checkout = format!(
        r#"
return await astral.test('Pay in the store', async () => {{
  await astral.step('Sign in to the store', async () => {{
    await astral.navigate({{url: '{base}/'}});
    // The previous run left a session: log out first.
    if ((await astral.find({{role: 'button', name: 'Sign out'}})).count) await astral.click({{locator: {{role: 'button', name: 'Sign out'}}}});
    await astral.type({{locator: {{role: 'textbox', name: 'Username'}}, text: 'demo'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Password', exact: true}}, text: 'demo'}});
    await astral.click({{locator: {{role: 'button', name: 'Sign in'}}}});
    await astral.expect.visible({{role: 'button', name: 'Sign out'}});
  }});
  await astral.step('Pay', async () => {{
    await astral.click({{locator: {{role: 'button', name: 'Pay'}}}});
    await astral.expect.request({{urlContains: '/api/checkout', method: 'POST', status: '2xx'}});
  }});
  await astral.step('No errors after paying', async () => {{
    await astral.expect.noErrors({{waitMs: 800}});
  }});
}}, {{continueOnFailure: true}});
"#
    );
    let (r, _) = mcp.script(&checkout, 90_000).await;
    let v = body(&r);
    let run = v["result"].clone();
    let (dir, report) = check_run("checkout", &run, "failed");
    let pay = &report["steps"][1];
    check("checkout: the Pay step failed on expect.request with the 500", pay["status"] == "failed" && pay["failedAssertion"]["kind"] == "request" && pay["failedAssertion"]["actual"].as_str().is_some_and(|a| a.contains("500")), &pay.to_string());
    check("checkout: the failing request in detail", pay["evidence"]["network"]["failing"].as_array().is_some_and(|f| f.iter().any(|x| x["url"].as_str().is_some_and(|u| u.contains("/api/checkout")))), &pay["evidence"]["network"].to_string());
    check("checkout: Error Inbox groups with error_detail and MCP hints", pay["evidence"]["errorDetails"].as_array().is_some_and(|d| !d.is_empty()) && pay["evidence"]["debug"]["tabId"] == TAB, &pay["evidence"].to_string());
    check("checkout: a screenshot of the failure", pay["evidence"]["screenshots"].as_array().is_some_and(|s| s.iter().any(|x| x["file"].as_str().is_some_and(|f| dir.join(f).exists()))), "");
    check("checkout: continueOnFailure ran the third step", report["steps"].as_array().is_some_and(|s| s.len() == 3), "");
    println!("      report: {}", dir.join("report.html").display());
    println!("      summary:\n{}", report["summary"].as_str().unwrap_or_default());

    // ── (d) Guide mode: the sign-up flow written up as a Spanish user guide ──
    let guide = format!(
        r#"
await astral.navigate({{url: '{base}/logout'}}); // earlier runs left the tab signed in
return await astral.test('Create an account', async () => {{
  await astral.step('Abre la página de registro', () => astral.navigate({{url: '{base}/register'}}));
  await astral.step('Rellena tus datos', async () => {{
    await astral.type({{locator: {{role: 'textbox', name: 'Name'}}, text: 'Ana Guía'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Email'}}, text: 'ana@devlab.test'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Password', exact: true}}, text: 'Nueva5678'}});
    await astral.type({{locator: {{role: 'textbox', name: 'Confirm password'}}, text: 'Nueva5678'}});
  }});
  await astral.step('Crea la cuenta', async () => {{
    await astral.click({{locator: {{role: 'button', name: 'Create account'}}}});
    await astral.expect.url(/\/account$/, {{timeoutMs: 8000}});
  }});
}}, {{record: 'video', guide: {{lang: 'es', title: 'Cómo crear una cuenta', intro: 'Esta guía te lleva por el registro paso a paso.'}}}});
"#
    );
    let (r, _) = mcp.script(&guide, 120_000).await;
    let v = body(&r);
    let (gdir, greport) = check_run("guide", &v["result"], "passed");
    check("guide: the result and report.json name the guide files", v["result"]["guide"]["md"] == "guide.md" && v["result"]["guide"]["html"] == "guide.html" && v["result"]["guide"]["lang"] == "es" && greport["guide"]["lang"] == "es", &v["result"].to_string());
    let gmd = std::fs::read_to_string(gdir.join("guide.md")).unwrap_or_default();
    let ghtml = std::fs::read_to_string(gdir.join("guide.html")).unwrap_or_default();
    check("guide: guide.md has the title, the intro and the steps", gmd.starts_with("# Cómo crear una cuenta") && gmd.contains("Esta guía te lleva") && gmd.contains("## 2. Rellena tus datos"), &gmd);
    check("guide: instructions are in Spanish", gmd.contains("Haz clic en «Create account»") && gmd.contains("Escribe «Ana Guía» en «Name»") && gmd.contains("Ve a "), &gmd);
    check("guide: the password is masked", gmd.contains("Escribe tu contraseña en «Password»") && !gmd.contains("••••••") && !gmd.contains("Nueva5678") && !ghtml.contains("Nueva5678"), &gmd);
    check("guide: guide.html is the same guide", ghtml.contains("Haz clic en «Create account»") && ghtml.contains("<style>"), "");
    let imgs: Vec<&str> = gmd.split("](").skip(1).filter_map(|p| p.split(')').next()).collect();
    check("guide: every image is a file of the run folder (relative path)", !imgs.is_empty() && imgs.iter().all(|f| !f.starts_with('/') && !f.contains("://") && gdir.join(f).exists()), &format!("{imgs:?}"));
    let click_img = gmd.split("Haz clic en «Create account»").nth(1).and_then(|t| t.split("](").nth(1)).and_then(|t| t.split(')').next()).unwrap_or_default().to_owned();
    check("guide: the «Create account» click image is the pre-click shot", click_img.ends_with("click-before.png") && gdir.join(&click_img).exists(), &click_img);
    println!("      click image: {}", gdir.join(&click_img).display());
    check("guide: the recording is linked", gmd.contains("](recording."), &gmd);
    println!("      guide.md:   {}", gdir.join("guide.md").display());
    println!("      guide.html: {}", gdir.join("guide.html").display());

    // ── the tools ──
    let l = mcp.call("test_runs_list", json!({})).await;
    check("test_runs_list lists the three runs", text(&l).matches("\n").count() >= 2 && text(&l).contains("reset-a-forgotten-password"), &text(&l));
    let g = mcp.call("test_run_get", json!({"id": run["id"], "includeScreenshot": true})).await;
    let content = g["content"].as_array().cloned().unwrap_or_default();
    check("test_run_get returns the failed step's screenshot as an image", content.len() == 2 && content[1]["type"] == "image", &g.to_string());

    // ── #137: export a run's evidence ──
    let rid = run["id"].as_str().unwrap_or_default().to_owned();
    let data = std::fs::canonicalize(dirs::data_dir().expect("data dir").join("astral")).expect("data dir exists");
    let x = body(&mcp.call("test_run_export", json!({"id": rid})).await);
    let xdir = PathBuf::from(x["dir"].as_str().unwrap_or_default());
    check("test_run_export (no project) writes under Astral's exports folder", xdir == data.join("exports").join(&rid) && xdir.join("report.html").is_file(), &x.to_string());
    check("the export holds the screenshots next to report.html", std::fs::read_dir(&xdir).map(|d| d.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "png")).count()).unwrap_or(0) >= 1, &x.to_string());
    let xbytes = all_bytes(&xdir);
    for sec in SECRETS {
        check(&format!("export: «{sec}» appears nowhere in the exported folder"), !xbytes.windows(sec.len()).any(|w| w == sec.as_bytes()), "");
    }
    let proj = std::fs::canonicalize(std::env::temp_dir()).unwrap_or_default().join(format!("ae2e-proj-{}", std::process::id()));
    std::fs::create_dir_all(proj.join(".astral")).unwrap();
    std::fs::write(data.join("projects.json"), json!([{ "root": proj.display().to_string(), "addedAt": 1 }]).to_string()).unwrap();
    let x = body(&mcp.call("test_run_export", json!({"id": rid})).await);
    check("test_run_export in a project writes <project>/.astral/exports/<run-id>", PathBuf::from(x["dir"].as_str().unwrap_or_default()) == proj.join(".astral/exports").join(&rid) && proj.join(".astral/exports").join(&rid).join("report.html").is_file(), &x.to_string());
    for bad in ["../../etc", "/etc", ".."] {
        let r = mcp.call("test_run_export", json!({"id": bad})).await;
        check(&format!("test_run_export refuses the id {bad:?}"), r["isError"] == true, &r.to_string());
    }
    let outside = proj.with_file_name(format!("ae2e-outside-{}", std::process::id()));
    std::fs::create_dir_all(&outside).unwrap();
    let _ = std::fs::remove_dir_all(proj.join(".astral/exports"));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, proj.join(".astral/exports")).unwrap();
        let r = mcp.call("test_run_export", json!({"id": rid})).await;
        check("test_run_export refuses an exports folder that is a symlink out of the project", r["isError"] == true, &r.to_string());
        check("…and nothing was written outside", std::fs::read_dir(&outside).map(|mut d| d.next().is_none()).unwrap_or(false), &outside.display().to_string());
    }
    let _ = std::fs::remove_dir_all(&outside);
    let _ = std::fs::remove_dir_all(&proj);

    let _ = child.kill().await;
    std::process::exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    assert!(std::env::var_os("HOME").is_some(), "run with a scratch HOME");
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","groups":{"script":true,"passwordFields":true}}"#).unwrap();

    tauri::Builder::default()
        .setup(|app| {
            astral_desktop::devmcp::init(app.handle());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(600)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
