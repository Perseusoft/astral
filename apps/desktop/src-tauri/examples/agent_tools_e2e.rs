//! End-to-end check of the agent-facing MCP behaviour added in the 0.2.x
//! batch, against real tab webviews and DevLab, over MCP through the real
//! `astral-mcp` bridge:
//!
//! * #151 `upload`: a visible file input and the hidden one behind a label get
//!   the right name, size and SHA-256 (the page hashes the bytes it received);
//!   a hidden file, a file outside the project root and the group being off
//!   are refused; the `devmcp:upload` notice and the audit line exist;
//! * #188 a tab opened on an unreachable host does not crash the app: `list_tabs`
//!   right after answers and lists it;
//! * #143 `type` without a target writes into the focused field;
//! * #144 a `{css}` locator clicks and types;
//! * #145 `find` returns `obscuredBy` for a covered element and
//!   `hiddenByDialog` under an open `<dialog>`;
//! * #146 Backspace with no editable focus: `auto` does not go back in
//!   history, `native` refuses, and in a focused input it deletes a character;
//! * #147 `read_page` returns `readable` text;
//! * #149 a `fetch` started from `evaluate` is in `network_requests` with
//!   `initiator` agent;
//! * #150 `screenshot {devtools: true}` after `devtools_show`. The drawer is a
//!   part of Astral's own UI, which this example does not load, so the expected
//!   answer here is the refusal, printed as a NOTE; two images print PASS;
//! * #152 a page that calls `window.open` gives the popup notice in the next
//!   result and in `list_tabs`;
//! * #162 `activate_tab` changes which panel is in front, a `requestAnimationFrame`
//!   animation keeps advancing in a hidden agent tab (and `visibilityState` is
//!   printed), `close_tab` closes the agent's tab and refuses the person's one
//!   without the Manage tabs group (and the last tab, and an unshared one), and
//!   a new tab on a listed origin is shared with AI while one on another origin
//!   or with the rule off is not. `AGENT_E2E_HIDE_WINDOW=1` also minimises
//!   Astral's window and prints the animation's pace with and without the
//!   keep-active setting (information only; it flashes the window).
//! * #165 a panel is detached into its own window and attached back without a
//!   reload (same `performance.timeOrigin`, same page state), a window saved
//!   by a previous run comes back where it was, two MCP clients with different
//!   `clientInfo` names open tabs at the same time and each lands in a window
//!   of its own (titled with its name and project), both take screenshots in
//!   parallel, `window: "new" | "main" | <id>` and `profile: "ephemeral"` are
//!   honoured, `activate_tab` raises a window, and closing a window's last tab
//!   closes the window.
//! * #166 two overlapping browser panels stay live: the webviews are stacked
//!   in canvas order, the back one is masked where the front panel's header
//!   and a menu are (read back from the layer, and clicks there reach the main
//!   webview), its `requestAnimationFrame` keeps advancing with
//!   `visibilityState` visible, an agent's screenshot of it is the whole page,
//!   the mask follows a move, and bringing it to front reorders. Prints a rough
//!   CPU figure for four overlapping animated panels, live vs three parked.
//!   A real mouse-down/up posted through `-[NSWindow sendEvent:]` on the front
//!   panel's header over the back page reaches the main webview and not the
//!   back page, and one on the visible back page reaches it; #182: real
//!   clicks on both pages before the first mask (so AppKit meets the webview
//!   class first, as in the running app), then a real drag by the front
//!   header over the back page (mouse-down, six mouse-dragged, mouse-up, the
//!   panel moved and the mask re-synced at each step like the canvas) reaches
//!   only the main webview, moves the panel, and went through the routed
//!   `hitTest:` (`AGENT_E2E_REAL_CLICKS=1`, opt-in: it raises and focuses the
//!   window and needs it to be key, else it prints NOT RUN);
//!   `AGENT_E2E_NO_HIT_ROUTE=1` turns hit-test routing off to compare.
//!   `AGENT_E2E_CAPTURE=1` also captures the window (raises it; needs
//!   screen-recording permission) and checks what is on screen;
//!   `AGENT_E2E_ONLY=166` runs only this section.
//! * The #162 and #166 animation checks need the main window on screen: with
//!   the screen locked (`caffeinate -u` wakes the display but does not unlock
//!   it), the display asleep or the window covered, macOS reports it occluded
//!   and WebKit pauses `requestAnimationFrame` in every page in it. The example
//!   reads `NSWindow.occlusionState` first and fails with that reason;
//!   `AGENT_E2E_ALLOW_OCCLUDED=1` skips just those checks with a NOTE.
//!   `AGENT_E2E_ONLY=162` runs only the #162 section.
//! * #161 stream tools against DevLab's /streams.html: `streams_list` shows a
//!   WebSocket, an EventSource and a streamed fetch; `stream_messages` reads
//!   both directions (a token in a message is redacted); `stream_wait` finds a
//!   pushed message; `stream_send` is refused with the group off, echoed with it
//!   on (listed with `initiator: "agent"`, announced on `devmcp:stream-send`,
//!   refused on an EventSource, a closed socket and a protected env); a saved
//!   test with `astral.expect.stream` and `astral.streams.send` passes and its
//!   report names the assertion and the agent's send. `AGENT_E2E_ONLY=161` runs
//!   only this section.
//! * #165 a tab belongs to the agent that opened it: `open_tab` says its
//!   window, `list_tabs` says `mine` and the other agent's `owner`, a second
//!   client is refused on every acting and reading tool (batch and `run_script`
//!   too) until the person shares the tab (then it may read, never drive), a
//!   tab the person opened stays usable by everyone, and a bridge that
//!   reconnects keeps its tabs while another client with another bridge does not.
//! * #148 the bridge answers again after its connection to the app drops (the
//!   bridge talks to the app through a proxy this example can cut).
//!
//! The project root the upload reads from is advertised the way an MCP client
//! does: the example answers the bridge's `roots/list`.
//!
//! ```text
//! node tools/devlab/server.mjs --port 4555 &
//! cargo build -p astral-mcp && cargo build -p astral-desktop --example agent_tools_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   AGENT_E2E_URL=http://127.0.0.1:4555 AGENT_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
//!   target/debug/examples/agent_tools_e2e
//! ```
//!
//! Needs a window server. Prints one line per check; exits 1 on the first
//! failure.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::Listener as _;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
    roots: Vec<PathBuf>,
}

impl Mcp {
    async fn spawn(bridge: &str, dev_dir: Option<&Path>, roots: Vec<PathBuf>) -> (Self, tokio::process::Child) {
        let mut cmd = tokio::process::Command::new(bridge);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).kill_on_drop(true);
        if let Some(d) = dev_dir {
            cmd.env("ASTRAL_DEV_DIR", d);
        }
        let mut child = cmd.spawn().expect("bridge");
        let mcp = Self { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0, roots };
        (mcp, child)
    }

    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let msg = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(120), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            // The server asks the client for its roots: answer like a client does.
            if v["method"] == "roots/list" {
                let roots: Vec<Value> = self.roots.iter().filter_map(|p| url::Url::from_file_path(p).ok()).map(|u| json!({"uri": u.as_str(), "name": "project"})).collect();
                let reply = json!({"jsonrpc": "2.0", "id": v["id"], "result": {"roots": roots}});
                self.stdin.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                continue;
            }
            if v["id"] == json!(self.id) && v.get("method").is_none() {
                return v;
            }
        }
    }
    async fn init(&mut self) -> Value {
        self.init_named("agent-tools-e2e").await
    }
    async fn init_named(&mut self, name: &str) -> Value {
        let init = self.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {"roots": {}}, "clientInfo": {"name": name, "version": "1"}})).await;
        self.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();
        init
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
    /// The value of an expression, without the untrusted-content wrapper.
    async fn eval(&mut self, tab: &str, expression: &str) -> String {
        let r = self.call("evaluate", json!({"tabId": tab, "expression": expression})).await;
        let t = text(&r);
        let start = t.find(">>>\n").map_or(0, |i| i + 4);
        let end = t.rfind("\n<<<END").unwrap_or(t.len());
        t[start..end].to_owned()
    }
    async fn nav(&mut self, tab: &str, url: &str) {
        let r = text(&self.call("navigate", json!({"tabId": tab, "url": url})).await);
        check(&format!("navigate to {url}"), r.contains("\"navigated\":true"), &r);
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

/// The JSON inside an untrusted-content wrapper.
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

/// Why the main window shows nothing on screen right now, if it does not.
///
/// macOS calls a window occluded when no part of it is on screen: the screen is
/// locked (waking the display with `caffeinate -u` does not unlock it), the
/// display is asleep, or other windows cover it. WebKit then stops
/// `requestAnimationFrame`, throttles timers and reports
/// `document.visibilityState` hidden in every page in that window, whatever
/// Astral does, so the animation checks (#162, #166) measure nothing.
#[cfg(target_os = "macos")]
async fn window_off_screen(app: &tauri::AppHandle) -> Option<String> {
    use objc2_app_kit::{NSWindow, NSWindowOcclusionState};
    let (tx, rx) = tokio::sync::oneshot::channel();
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = tauri::Manager::get_window(&a, "main").and_then(|w| w.ns_window().ok()).map(|ptr| {
            // SAFETY: `ns_window()` is the live `NSWindow` behind the main window
            // (held by `a` for this closure), and this runs on the main thread,
            // where `NSWindow` may be used. `occlusionState` is a plain getter.
            let win: &NSWindow = unsafe { &*ptr.cast::<NSWindow>() };
            win.occlusionState().0
        });
        let _ = tx.send(state);
    });
    let state = rx.await.ok().flatten()?;
    if state & NSWindowOcclusionState::Visible.0 != 0 {
        return None;
    }
    // ioreg's root entry carries the console session's lock flag.
    let locked = std::process::Command::new("ioreg")
        .args(["-n", "Root", "-d1", "-a"])
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).split_whitespace().collect::<String>())
        .is_some_and(|s| s.contains("<key>CGSSessionScreenIsLocked</key><true/>"));
    Some(if locked {
        "the screen is locked".to_owned()
    } else {
        "the window is occluded (display asleep or covered by other windows)".to_owned()
    })
}

#[cfg(not(target_os = "macos"))]
async fn window_off_screen(_app: &tauri::AppHandle) -> Option<String> {
    None
}

/// Can a page animate in the main window now? If not, the animation checks
/// fail with the reason, or, with `AGENT_E2E_ALLOW_OCCLUDED=1`, are skipped
/// with a NOTE so the rest of the run still checks something.
async fn animation_measurable(app: &tauri::AppHandle, section: &str) -> bool {
    let Some(why) = window_off_screen(app).await else { return true };
    if std::env::var("AGENT_E2E_ALLOW_OCCLUDED").is_ok_and(|v| v == "1") {
        println!("NOTE {section} requestAnimationFrame checks NOT RUN: {why}; macOS pauses every page in an occluded window");
        return false;
    }
    check(
        &format!("{section} the main window is on screen, so a page in it can animate"),
        false,
        &format!("{why}: macOS reports the window occluded and WebKit pauses requestAnimationFrame in every page in it; unlock the screen and keep the display awake, or set AGENT_E2E_ALLOW_OCCLUDED=1 to skip these checks"),
    );
    false
}

fn settings(upload: bool) -> astral_mcp::policy::Settings {
    serde_json::from_value(json!({
        "enabled": true, "scope": "browser",
        "agentWindows": false, "groups": {"evaluate": true, "script": true, "tests": true, "upload": upload}
    }))
    .expect("settings")
}

fn sha256_hex(bytes: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, bytes).as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// What DevLab's /upload page lists as received, once every file is hashed.
async fn received(mcp: &mut Mcp, tab: &str, files: usize) -> String {
    let mut last = String::new();
    for _ in 0..40 {
        last = mcp.eval(tab, "JSON.stringify([...document.querySelectorAll('[data-testid=received-file]')].map(l => l.textContent))").await;
        if last.matches("sha256").count() >= files && files > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    last
}

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(app: tauri::AppHandle, home: PathBuf) {
    use tauri::Manager as _;
    let base = std::env::var("AGENT_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4555".into());
    let bridge = std::env::var("AGENT_E2E_BRIDGE").expect("AGENT_E2E_BRIDGE");
    let dev_dir = PathBuf::from(std::env::var("ASTRAL_DEV_DIR").expect("ASTRAL_DEV_DIR"));
    let data = dirs::data_dir().expect("a data directory under HOME").join("astral");

    // A project root with .astral/ and files: the one upload may read from.
    let root = home.join("upload-project");
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    std::fs::write(root.join(".astral/config.json"), json!({"project": "upload-e2e", "envs": {"local": {"baseUrl": base}}, "defaultEnv": "local"}).to_string()).unwrap();
    let visible = b"hello from the project root\nsecond line\n".to_vec();
    let second = b"# notes\nanother visible file\n".to_vec();
    std::fs::write(root.join("visible.txt"), &visible).unwrap();
    std::fs::write(root.join("notes.md"), &second).unwrap();
    std::fs::write(root.join(".hidden.txt"), b"never uploaded").unwrap();
    let outside = home.join("outside.txt");
    std::fs::write(&outside, b"outside the root").unwrap();
    let root = std::fs::canonicalize(&root).unwrap();

    let uploads: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = Arc::clone(&uploads);
    app.listen_any(astral_desktop::devmcp::EVENT_UPLOAD, move |e| {
        if let Ok(v) = serde_json::from_str::<Value>(e.payload()) {
            sink.lock().unwrap().push(v);
        }
    });

    let (mut mcp, _child) = Mcp::spawn(&bridge, None, vec![root.clone()]).await;
    let init = mcp.init().await;
    check("initialize through the real bridge and socket", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    // AGENT_E2E_ONLY=162: just the tab-control section (#162).
    if std::env::var("AGENT_E2E_ONLY").is_ok_and(|v| v == "162") {
        tab_control(&mut mcp, &app, &base).await;
        std::process::exit(0);
    }

    // AGENT_E2E_ONLY=166: just the live-layers section (#166).
    if std::env::var("AGENT_E2E_ONLY").is_ok_and(|v| v == "166") {
        live_layers(&mut mcp, &app, &base).await;
        std::process::exit(0);
    }

    // AGENT_E2E_ONLY=166cpu: CPU of four panels in several layouts, per process kind (#166).
    if std::env::var("AGENT_E2E_ONLY").is_ok_and(|v| v == "166cpu") {
        layers_cpu_bench(&app, &base).await;
        std::process::exit(0);
    }

    // AGENT_E2E_ONLY=165: just the windows, tab ownership and reconnect sections (#165, #148).
    if std::env::var("AGENT_E2E_ONLY").is_ok_and(|v| v == "165") {
        astral_desktop::devmcp::apply_settings(windows_settings()).await.expect("apply_settings");
        tab_windows(&mut mcp, &app, &base, &bridge, &home).await;
        reconnect_check(&bridge, &dev_dir, &base).await;
        std::process::exit(0);
    }

    // AGENT_E2E_ONLY=161: just the stream tools (#161).
    if std::env::var("AGENT_E2E_ONLY").is_ok_and(|v| v == "161") {
        streams(&mut mcp, &app, &base, &root).await;
        std::process::exit(0);
    }

    // ── #188 a tab on an unreachable host: no crash reading its address ──
    // Nothing listens on port 9, so the navigation fails and WebKit has no URL
    // for a moment; list_tabs right away must still answer and show the tab.
    let r = mcp.call("open_tab", json!({"url": "http://127.0.0.1:9/"})).await;
    let dead = text(&r).split('"').find(|s| s.starts_with("panel-mcp-")).unwrap_or_default().to_owned();
    let listed = text(&mcp.call("list_tabs", json!({})).await);
    check("#188 list_tabs right after opening an unreachable host answers and lists the tab", !dead.is_empty() && listed.contains(&dead), &listed);
    let again = text(&mcp.call("list_tabs", json!({})).await);
    check("#188 …and the app is still alive for a second call", again.contains(&dead), &again);
    let _ = mcp.call("close_tab", json!({"tabId": dead, "force": true})).await;

    // ── #151 upload ──
    let r = mcp.call("open_tab", json!({"url": format!("{base}/upload")})).await;
    let tab = text(&r).split('"').find(|s| s.starts_with("panel-mcp-")).unwrap_or_default().to_owned();
    check("open_tab opens DevLab's /upload", r["isError"] != true && !tab.is_empty(), &text(&r));

    // The group is off by default: refused, with the reason.
    astral_desktop::devmcp::apply_settings(settings(false)).await.expect("apply_settings");
    let r = mcp.call("upload", json!({"tabId": tab, "locator": {"css": "#single-input"}, "paths": ["visible.txt"]})).await;
    check("upload with the group off is refused", r["isError"] == true, &text(&r));
    println!("      refusal: {}", text(&r).lines().next().unwrap_or_default());
    let held = mcp.eval(&tab, "document.getElementById('received-count').textContent").await;
    check("…and nothing reached the page", held.contains("0 files"), &held);

    astral_desktop::devmcp::apply_settings(settings(true)).await.expect("apply_settings");
    let r = mcp.call("upload", json!({"tabId": tab, "locator": {"css": "#single-input"}, "paths": ["visible.txt"]})).await;
    check("upload into the visible input", r["isError"] != true && text(&r).contains("visible.txt"), &text(&r));
    let got = received(&mut mcp, &tab, 1).await;
    let want_sha = sha256_hex(&visible);
    check(
        "the page reports the right name, size and SHA-256 (visible input)",
        got.contains("visible.txt") && got.contains(&format!("{} bytes", visible.len())) && got.contains(&want_sha),
        &format!("{got} want {} bytes {want_sha}", visible.len()),
    );
    println!("      page: {got}");
    let events = mcp.eval(&tab, "document.getElementById('events').textContent").await;
    check("the page saw input and change events", events.contains("input x1") && events.contains("change x1"), &events);

    // The hidden input, by CSS, with two files.
    let r = mcp.call("upload", json!({"tabId": tab, "locator": {"css": "#attach-input"}, "paths": ["visible.txt", "notes.md"]})).await;
    check("upload into the hidden input by CSS", r["isError"] != true, &text(&r));
    let got = received(&mut mcp, &tab, 2).await;
    check(
        "the page holds both files with the right size and SHA-256 (hidden input)",
        got.contains("visible.txt") && got.contains("notes.md") && got.contains(&want_sha) && got.contains(&sha256_hex(&second)) && got.contains(&format!("{} bytes", second.len())),
        &got,
    );
    // The label that points at it.
    let r = mcp.call("upload", json!({"tabId": tab, "locator": {"css": "label[data-testid=attach-button]"}, "paths": ["notes.md"]})).await;
    check("upload through the label that points at the hidden input", r["isError"] != true, &text(&r));
    let got = received(&mut mcp, &tab, 1).await;
    check("the label's input now holds just that file, replaced", got.contains("notes.md") && !got.contains("visible.txt") && got.contains(&sha256_hex(&second)), &got);

    // Refusals.
    for (what, path) in [("a hidden file", ".hidden.txt".to_owned()), ("a file outside the root", outside.display().to_string()), ("a path with ..", "../outside.txt".to_owned())] {
        let r = mcp.call("upload", json!({"tabId": tab, "locator": {"css": "#single-input"}, "paths": [path]})).await;
        check(&format!("upload refuses {what}"), r["isError"] == true, &text(&r));
        println!("      refusal ({what}): {}", text(&r).lines().next().unwrap_or_default());
    }
    let after = mcp.eval(&tab, "document.querySelector('[data-testid=single-input]').files.length").await;
    check("a refused upload attached nothing", after.trim() == "1", &after);

    // The notice and the audit line.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let seen = uploads.lock().unwrap().clone();
    let first = seen.first().cloned().unwrap_or(Value::Null);
    check(
        "the devmcp:upload notice exists, with names and sizes and no path",
        seen.len() >= 3 && first["tabId"] == tab.as_str() && first["origin"] == base.as_str() && first["files"][0]["name"] == "visible.txt" && !first.to_string().contains(&root.display().to_string()),
        &format!("{seen:?}"),
    );
    println!("      notice: {first}");
    let audit = std::fs::read_to_string(data.join("devmcp-audit.log")).unwrap_or_default();
    let line = audit.lines().find(|l| l.contains("\"tool\":\"upload\"") && l.contains("\"ok\":true")).unwrap_or_default().to_owned();
    check("the audit log has a successful upload line", !line.is_empty(), &audit);
    println!("      audit: {line}");

    // ── Page interaction on DevLab's sign-in page ──
    mcp.nav(&tab, &format!("{base}/login")).await;
    let value_of = |sel: &str| format!("document.querySelector('{sel}').value");

    // #144: a {css} locator, click and type.
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"css": "#login-email"}})).await;
    check("#144 click with a {css} locator", c["isError"] != true, &text(&c));
    let focused = mcp.eval(&tab, "document.activeElement && document.activeElement.id").await;
    check("#144 …and that field has focus", focused.contains("login-email"), &focused);
    let t = mcp.call("type", json!({"tabId": tab, "locator": {"css": "#login-email"}, "text": "typed-by-css"})).await;
    check("#144 type with a {css} locator", t["isError"] != true, &text(&t));
    let v = mcp.eval(&tab, &value_of("#login-email")).await;
    check("#144 …the text is in that field", v.contains("typed-by-css"), &v);

    // #143: type with no target goes into the focused field.
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"css": "#login-email"}})).await;
    check("#143 focus the email field", c["isError"] != true, &text(&c));
    let t = mcp.call("type", json!({"tabId": tab, "text": "focused@devlab.test"})).await;
    check("#143 type with no ref or locator succeeds", t["isError"] != true, &text(&t));
    let v = mcp.eval(&tab, &value_of("#login-email")).await;
    check("#143 …the text went into the focused field", v.contains("focused@devlab.test"), &v);
    check("#143 …replacing the earlier text, in that field only", !v.contains("typed-by-css"), &v);

    // #145: obscuredBy for a covered element, hiddenByDialog under a dialog.
    let cover = "(() => { const d = document.createElement('div'); d.id = 'e2e-cover'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Date picker'); d.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;background:#fff;z-index:2147483000'; const b = document.createElement('button'); b.textContent = 'Pick'; d.appendChild(b); document.body.appendChild(d); return 'covered'; })()";
    check("#145 inject an overlay over the page", mcp.eval(&tab, cover).await.contains("covered"), "");
    let f = body(&mcp.call("find", json!({"tabId": tab, "role": "textbox", "name": "Email"})).await);
    let m = &f["matches"][0];
    check("#145 find still lists the covered element and says what covers it", f["count"] == 1 && m["obscuredBy"]["role"] == "dialog" && m["obscuredBy"]["name"] == "Date picker", &f.to_string());
    println!("      obscuredBy: {}", m["obscuredBy"]);
    mcp.eval(&tab, "document.getElementById('e2e-cover').remove()").await;
    let f = body(&mcp.call("find", json!({"tabId": tab, "role": "textbox", "name": "Email"})).await);
    check("#145 with the overlay gone obscuredBy is null", f["count"] == 1 && f["matches"][0]["obscuredBy"].is_null(), &f.to_string());
    let modal = "(() => { for (const c of [...document.body.children]) c.setAttribute('aria-hidden', 'true'); const d = document.createElement('dialog'); d.id = 'e2e-dialog'; d.setAttribute('aria-label', 'Confirm'); const b = document.createElement('button'); b.textContent = 'OK'; d.appendChild(b); document.body.appendChild(d); d.showModal(); return d.open ? 'open' : 'closed'; })()";
    check("#145 open a modal <dialog> over the page", mcp.eval(&tab, modal).await.contains("open"), "");
    let f = body(&mcp.call("find", json!({"tabId": tab, "role": "textbox", "name": "Email"})).await);
    let h = &f["hiddenByDialog"][0];
    check("#145 find with count 0 lists hiddenByDialog", f["count"] == 0 && h["name"].as_str().is_some_and(|n| n.contains("Email")) && !h["obscuredBy"].is_null(), &f.to_string());
    println!("      hiddenByDialog: {h}");
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"role": "textbox", "name": "Email"}})).await;
    check("#145 a locator that finds nothing names the dialog", c["isError"] == true && text(&c).contains("Confirm"), &text(&c));
    mcp.eval(&tab, "document.getElementById('e2e-dialog').close(); document.getElementById('e2e-dialog').remove(); for (const c of document.body.children) c.removeAttribute('aria-hidden');").await;

    // #146: Backspace.
    mcp.nav(&tab, &format!("{base}/")).await;
    mcp.nav(&tab, &format!("{base}/login")).await;
    mcp.eval(&tab, "document.activeElement && document.activeElement.blur()").await;
    let url_before = mcp.eval(&tab, "location.href").await;
    let r = mcp.call("press_key", json!({"tabId": tab, "key": "Backspace"})).await;
    check("#146 auto: Backspace with no field focused is not an error", r["isError"] != true, &text(&r));
    println!("      auto result: {}", text(&r).lines().next().unwrap_or_default());
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let url_after = mcp.eval(&tab, "location.href").await;
    check("#146 auto: the tab did not go back in history", url_after == url_before && url_after.contains("/login"), &format!("{url_before} -> {url_after}"));
    let r = mcp.call("press_key", json!({"tabId": tab, "key": "Backspace", "input": "native"})).await;
    check("#146 native: Backspace with no field focused is refused", r["isError"] == true, &text(&r));
    println!("      native refusal: {}", text(&r).lines().next().unwrap_or_default());
    tokio::time::sleep(Duration::from_millis(1000)).await;
    let url_native = mcp.eval(&tab, "location.href").await;
    check("#146 native: the tab did not go back either", url_native == url_before, &url_native);
    let t = mcp.call("type", json!({"tabId": tab, "locator": {"css": "#login-email"}, "text": "abc"})).await;
    check("#146 type abc in the email field", t["isError"] != true, &text(&t));
    let r = mcp.call("press_key", json!({"tabId": tab, "key": "Backspace"})).await;
    check("#146 Backspace in a focused input", r["isError"] != true, &text(&r));
    let v = mcp.eval(&tab, &value_of("#login-email")).await;
    check("#146 …deleted one character (abc -> ab)", v.trim_matches('"') == "ab", &v);
    let r = mcp.call("press_key", json!({"tabId": tab, "key": "Backspace", "input": "native"})).await;
    let v = mcp.eval(&tab, &value_of("#login-email")).await;
    check("#146 native Backspace in a focused input works (ab -> a)", r["isError"] != true && v.trim_matches('"') == "a", &format!("{} / {v}", text(&r)));

    // #147: read_page readable text.
    mcp.nav(&tab, &format!("{base}/article.html")).await;
    let rp = mcp.call("read_page", json!({"tabId": tab})).await;
    let b = body(&rp);
    let readable_text = b["readable"]["text"].as_str().unwrap_or_default();
    check("#147 read_page returns readable text", rp["isError"] != true && readable_text.contains("112 steps"), &text(&rp));
    println!("      readable keys: {:?}, {} chars", b["readable"].as_object().map(|o| o.keys().cloned().collect::<Vec<_>>()), readable_text.len());

    // #149: a fetch from evaluate is in network_requests as agent.
    let st = mcp.eval(&tab, "fetch('/api/profile?from=agent-e2e').then(r => r.status)").await;
    check("#149 a fetch from evaluate ran", st.contains("401") || st.contains("200"), &st);
    tokio::time::sleep(Duration::from_millis(800)).await;
    let net = text(&mcp.call("network_requests", json!({"tabId": tab, "urlContains": "from=agent-e2e"})).await);
    check("#149 the compact line says fetch (agent)", net.contains("fetch (agent)"), &net);
    let full = text(&mcp.call("network_requests", json!({"tabId": tab, "urlContains": "from=agent-e2e", "verbose": true})).await);
    check("#149 the full entry has \"initiator\":\"agent\"", full.contains("\"initiator\":\"agent\""), &full);
    println!("      network: {}", net.lines().find(|l| l.contains("agent-e2e")).unwrap_or_default());

    // #150: screenshot devtools:true after devtools_show.
    let shown = text(&mcp.call("devtools_show", json!({"tabId": tab, "view": "network"})).await);
    println!("      devtools_show: {shown}");
    tokio::time::sleep(Duration::from_millis(800)).await;
    let shot = mcp.call("screenshot", json!({"tabId": tab, "devtools": true})).await;
    let images = shot["content"].as_array().map_or(0, |a| a.iter().filter(|c| c["mimeType"] == "image/png").count());
    if shot["isError"] != true && images == 2 {
        println!("PASS #150 screenshot devtools:true returns two images");
    } else {
        println!("NOTE #150 screenshot devtools:true did not return two images (images={images}, isError={}): {}", shot["isError"], text(&shot));
    }
    let _ = mcp.call("devtools_show", json!({"tabId": tab, "close": true})).await;

    // #152: a popup is announced once, in the next result and in list_tabs.
    mcp.nav(&tab, &format!("{base}/popup.html")).await;
    let c = text(&mcp.call("click", json!({"tabId": tab, "locator": {"role": "button", "name": "Open popup"}})).await);
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let next = text(&mcp.call("snapshot", json!({"tabId": tab})).await);
    let status = mcp.eval(&tab, "document.getElementById('popup-status').textContent").await;
    check("#152 the page's window.open ran", status.contains("opened"), &status);
    let notice = |t: &str| t.contains("opened a popup window") && t.contains("not a tab");
    check("#152 the notice reaches the agent in the click or the next result", notice(&c) || notice(&next), &format!("click: {c}\nnext: {next}"));
    println!("      notice came in the {}", if notice(&c) { "click result" } else { "next result (snapshot)" });
    let again = text(&mcp.call("snapshot", json!({"tabId": tab})).await);
    check("#152 it is told once", !notice(&again), &again);
    // A popup the agent did not cause (the user clicks the button): list_tabs is the next thing it asks.
    let wv = app.get_webview(&format!("astral-tab-{tab}")).expect("the tab's webview");
    wv.eval("document.getElementById('open-popup').click()").expect("eval");
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let tabs = text(&mcp.call("list_tabs", json!({})).await);
    check("#152 list_tabs carries the notice for a popup the user opened", notice(&tabs) && tabs.contains(&tab), &tabs);
    let tabs = text(&mcp.call("list_tabs", json!({})).await);
    check("#152 …and list_tabs tells it once", !notice(&tabs), &tabs);

    tab_control(&mut mcp, &app, &base).await;

    live_layers(&mut mcp, &app, &base).await;

    streams(&mut mcp, &app, &base, &root).await;

    tab_windows(&mut mcp, &app, &base, &bridge, &home).await;

    // #148: the bridge answers again after the app connection drops.
    reconnect_check(&bridge, &dev_dir, &base).await;

    std::process::exit(0);
}


/// `(id, active)` of the tabs `list_tabs` shows.
async fn tab_states(mcp: &mut Mcp) -> Vec<(String, bool)> {
    let b = body(&mcp.call("list_tabs", json!({})).await);
    b["tabs"].as_array().map(|a| a.iter().map(|t| (t["id"].as_str().unwrap_or_default().to_owned(), t["active"] == true)).collect()).unwrap_or_default()
}

fn tab_settings(tabs_manage: bool) -> astral_mcp::policy::Settings {
    serde_json::from_value(json!({
        "enabled": true, "scope": "shared",
        "agentWindows": false, "groups": {"evaluate": true, "script": true, "tests": true, "tabsManage": tabs_manage}
    }))
    .expect("settings")
}

/// Counts of the DevLab /raf.html animation: (frames, ticks, visibility).
async fn animation(mcp: &mut Mcp, tab: &str) -> (u64, u64, String) {
    let raw = mcp.eval(tab, "JSON.stringify([document.getElementById('frames').textContent, document.getElementById('ticks').textContent, document.visibilityState])").await;
    let v: Vec<String> = serde_json::from_str(&serde_json::from_str::<String>(raw.trim()).unwrap_or_default()).unwrap_or_default();
    let n = |i: usize| v.get(i).and_then(|x| x.parse().ok()).unwrap_or(0);
    (n(0), n(1), v.get(2).cloned().unwrap_or_default())
}

/// #162: activate_tab, an animation in a hidden agent tab, close_tab, auto-share.
#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn tab_control(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str) {
    use astral_desktop::commands::browser::{browser_tab_close, browser_tab_hide, browser_tab_navigate, browser_tab_open};
    use astral_desktop::devmcp::autoshare::{AutoShare, AutoShareRule};

    // Start from no tabs: the earlier sections' tab would be one more "other tab".
    {
        use tauri::Manager as _;
        for (label, _) in app.webviews() {
            if let Some(id) = label.strip_prefix("astral-tab-") {
                let _ = browser_tab_close(app.clone(), id.to_owned()).await;
            }
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    astral_desktop::devmcp::apply_settings(tab_settings(false)).await.expect("apply_settings");
    // Rules start off.
    check("#162 auto-share is off and empty by default", astral_desktop::devmcp::apply_auto_share(&AutoShare::default()).is_ok_and(|a| !a.enabled && a.rules.is_empty()), "");

    // The agent's tab, and two the person opened: one shared, one not.
    let r = mcp.call("open_tab", json!({"url": format!("{base}/raf.html")})).await;
    let agent = text(&r).split('"').find(|s| s.starts_with("panel-mcp-")).unwrap_or_default().to_owned();
    check("#162 open_tab opens DevLab's animation page", r["isError"] != true && !agent.is_empty(), &text(&r));
    let (person, private) = ("panel-user-e2e".to_owned(), "panel-user-private".to_owned());
    for id in [&person, &private] {
        browser_tab_open(app.clone(), id.clone(), Some(format!("{base}/")), 0.0, 40.0, 1000.0, 760.0, None).await.expect("the person's tab");
    }
    astral_desktop::devmcp::set_shared_for_test(&person, true).expect("share");
    check("#162 an agent-opened tab is kept un-throttled while a client is connected", astral_desktop::devmcp::kept_active_tabs().contains(&agent), &format!("{:?}", astral_desktop::devmcp::kept_active_tabs()));
    check("#162 a tab the person opened and did not share is not", !astral_desktop::devmcp::kept_active_tabs().contains(&private), "");
    tokio::time::sleep(Duration::from_millis(1200)).await;

    // The agent's tab is hidden behind the person's: its animation keeps going.
    browser_tab_hide(app.clone(), agent.clone()).await.expect("hide");
    let states = tab_states(mcp).await;
    println!("      tabs: {states:?}");
    check("#162 the hidden agent tab reads active: false and the person's active: true", states.contains(&(agent.clone(), false)) && states.contains(&(person.clone(), true)), &format!("{states:?}"));
    // Windows of other apps that cover Astral's entirely make macOS call it occluded and WebKit then
    // pauses every page in it (as #166 below explains): keep it above them, without taking focus.
    let main_window = tauri::Manager::get_window(app, "main");
    if let Some(w) = &main_window {
        let _ = w.set_always_on_top(true);
    }
    tokio::time::sleep(Duration::from_millis(800)).await;
    if animation_measurable(app, "#162").await {
        let (f0, t0, vis0) = animation(mcp, &agent).await;
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let (f1, t1, vis1) = animation(mcp, &agent).await;
        println!("      hidden tab: frames {f0} -> {f1}, ticks {t0} -> {t1}, document.visibilityState = {vis0}/{vis1}");
        check("#162 requestAnimationFrame and timers keep advancing in the hidden agent tab", f1 > f0 + 10 && t1 > t0 + 5, &format!("frames {f0}->{f1}, ticks {t0}->{t1}"));
    }
    if let Some(w) = &main_window {
        let _ = w.set_always_on_top(false);
    }

    if std::env::var("AGENT_E2E_HIDE_WINDOW").is_ok_and(|v| v == "1") {
        use tauri::Manager as _;
        if let Some(win) = app.get_window("main") {
            let wv = app.get_webview(&format!("astral-tab-{agent}")).expect("agent webview");
            for (name, keep) in [("keep-active on ", true), ("keep-active off", false)] {
                let _ = astral_desktop::devmcp::engine::keep_active(&wv, keep).await;
                let _ = win.minimize();
                tokio::time::sleep(Duration::from_millis(1500)).await;
                let (a, ta, _) = animation(mcp, &agent).await;
                tokio::time::sleep(Duration::from_millis(2000)).await;
                let (b, tb, vis) = animation(mcp, &agent).await;
                println!("NOTE #162 window minimised, {name}: frames {a} -> {b}, ticks {ta} -> {tb} in 2 s, visibilityState = {vis}");
                let _ = win.unminimize();
                tokio::time::sleep(Duration::from_millis(800)).await;
            }
            let _ = astral_desktop::devmcp::engine::keep_active(&wv, true).await;
        }
    }

    // activate_tab: a shared tab comes to the front; an unshared one is refused.
    let r = mcp.call("activate_tab", json!({"tabId": agent})).await;
    check("#162 activate_tab on the agent's tab succeeds", r["isError"] != true, &text(&r));
    let states = tab_states(mcp).await;
    check("#162 …it is now the front tab and the person's is not", states.contains(&(agent.clone(), true)) && states.contains(&(person.clone(), false)), &format!("{states:?}"));
    let r = mcp.call("activate_tab", json!({"tabId": private})).await;
    check("#162 activate_tab on an unshared tab is refused like a missing one", r["isError"] == true && text(&r).contains("not shared with AI"), &text(&r));

    // close_tab: the person's tab needs the group; the agent's does not; never the last.
    let r = mcp.call("close_tab", json!({"tabId": person})).await;
    check("#162 close_tab on the person's tab is refused without Manage tabs", r["isError"] == true && text(&r).contains("Manage tabs"), &text(&r));
    println!("      refusal: {}", text(&r).lines().next().unwrap_or_default());
    check("#162 …and that tab is still open", tab_states(mcp).await.iter().any(|(id, _)| *id == person), "");
    let r = mcp.call("close_tab", json!({"tabId": agent})).await;
    check("#162 close_tab closes the tab the agent opened", r["isError"] != true, &text(&r));
    let states = tab_states(mcp).await;
    check("#162 …it is gone from list_tabs", !states.iter().any(|(id, _)| *id == agent), &format!("{states:?}"));
    check("#162 …and no longer kept un-throttled", !astral_desktop::devmcp::kept_active_tabs().contains(&agent), "");
    browser_tab_close(app.clone(), private.clone()).await.expect("close");
    tokio::time::sleep(Duration::from_millis(300)).await;
    astral_desktop::devmcp::apply_settings(tab_settings(true)).await.expect("apply_settings");
    let r = mcp.call("close_tab", json!({"tabId": person})).await;
    check("#162 with Manage tabs on, the last tab is still never closed", r["isError"] == true && text(&r).contains("last open tab"), &text(&r));
    let r = mcp.call("open_tab", json!({"url": format!("{base}/")})).await;
    let second = text(&r).split('"').find(|s| s.starts_with("panel-mcp-")).unwrap_or_default().to_owned();
    let r = mcp.call("close_tab", json!({"tabId": person})).await;
    check("#162 with Manage tabs on, the person's tab closes once it is not the last", r["isError"] != true, &text(&r));
    astral_desktop::devmcp::apply_settings(tab_settings(false)).await.expect("apply_settings");

    // Auto-share by exact origin.
    let rule = |origin: &str, confirmed: bool| AutoShare { enabled: true, rules: vec![AutoShareRule { origin: origin.into(), confirmed_public: confirmed }] };
    check("#162 a public origin without confirmedPublic is refused", astral_desktop::devmcp::apply_auto_share(&rule("https://example.com", false)).is_err(), "");
    check("#162 a wildcard origin is refused", astral_desktop::devmcp::apply_auto_share(&rule("http://*.localhost:8013", false)).is_err(), "");
    let open_plain = |id: &str, url: String| {
        let app = app.clone();
        let id = id.to_owned();
        async move { browser_tab_open(app, id, Some(url), 0.0, 40.0, 1000.0, 760.0, None).await.expect("tab") }
    };
    open_plain("panel-user-norule", format!("{base}/")).await;
    check("#162 with no rule a new local tab is not shared", !astral_desktop::devmcp::tab_reachable_by_agent("panel-user-norule"), "");
    let origin = url::Url::parse(base).unwrap().origin().ascii_serialization();
    astral_desktop::devmcp::apply_auto_share(&rule(&origin, false)).expect("a local origin needs no confirmation");
    open_plain("panel-user-rule", format!("{base}/login")).await;
    check("#162 with the rule on, a new tab on that origin comes out shared", astral_desktop::devmcp::tab_reachable_by_agent("panel-user-rule"), "");
    let states = tab_states(mcp).await;
    check("#162 …and list_tabs shows it shared", states.iter().any(|(id, _)| id == "panel-user-rule"), &format!("{states:?}"));
    let other = if base.contains("127.0.0.1") { base.replace("127.0.0.1", "localhost") } else { base.replace("localhost", "127.0.0.1") };
    open_plain("panel-user-otherhost", format!("{other}/")).await;
    check("#162 a tab on another host (same port) is not shared", !astral_desktop::devmcp::tab_reachable_by_agent("panel-user-otherhost"), &other);
    // A tab a rule shared stops being shared when it navigates to an origin no rule lists; one the person shared by hand does not.
    open_plain("panel-user-manual", format!("{base}/")).await;
    check("#162 a second tab on the rule's origin is shared by the rule", astral_desktop::devmcp::tab_reachable_by_agent("panel-user-manual"), "");
    astral_desktop::devmcp::set_tab_shared("panel-user-manual", true).expect("share by hand");
    check("#162 (the second tab is now shared by hand, still on the rule's origin)", astral_desktop::devmcp::tab_reachable_by_agent("panel-user-manual"), "");
    browser_tab_navigate(app.clone(), "panel-user-rule".to_owned(), format!("{other}/")).await.expect("navigate away");
    browser_tab_navigate(app.clone(), "panel-user-manual".to_owned(), format!("{other}/")).await.expect("navigate away");
    let mut left = false;
    for _ in 0..40 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if !astral_desktop::devmcp::tab_reachable_by_agent("panel-user-rule") {
            left = true;
            break;
        }
    }
    check("#162 a rule-shared tab that navigated to another origin is unshared", left, "still shared");
    check("#162 …and list_tabs no longer shows it shared", !tab_states(mcp).await.iter().any(|(id, _)| id == "panel-user-rule"), "");
    check("#162 a tab the person shared by hand stays shared after navigating away", astral_desktop::devmcp::tab_reachable_by_agent("panel-user-manual"), "");
    let off = AutoShare { enabled: false, ..rule(&origin, false) };
    astral_desktop::devmcp::apply_auto_share(&off).expect("off");
    open_plain("panel-user-ruleoff", format!("{base}/")).await;
    check("#162 with the switch off the same origin is not shared", !astral_desktop::devmcp::tab_reachable_by_agent("panel-user-ruleoff"), "");
    astral_desktop::devmcp::apply_auto_share(&AutoShare::default()).expect("reset");
    for id in ["panel-user-norule", "panel-user-rule", "panel-user-otherhost", "panel-user-ruleoff", "panel-user-manual", &second] {
        let _ = browser_tab_close(app.clone(), id.to_owned()).await;
    }
}

fn windows_settings() -> astral_mcp::policy::Settings {
    serde_json::from_value(json!({
        "enabled": true, "scope": "shared", "agentWindows": true,
        "groups": {"evaluate": true, "script": true, "tests": true}
    }))
    .expect("settings")
}

/// A folder that qualifies as a project root, named `name`.
fn project(home: &Path, name: &str) -> PathBuf {
    let root = home.join(name);
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    std::fs::write(root.join(".astral/config.json"), json!({"project": name}).to_string()).unwrap();
    std::fs::canonicalize(&root).unwrap()
}

/// `{tabId: window}` of what `list_tabs` shows.
async fn windows_of(mcp: &mut Mcp) -> std::collections::BTreeMap<String, String> {
    let b = body(&mcp.call("list_tabs", json!({})).await);
    b["tabs"].as_array().map(|a| a.iter().map(|t| (t["id"].as_str().unwrap_or_default().to_owned(), t["window"].as_str().unwrap_or("?").to_owned())).collect()).unwrap_or_default()
}

fn tab_id_of(r: &Value) -> String {
    text(r).split('"').find(|s| s.starts_with("panel-mcp-")).unwrap_or_default().to_owned()
}

fn png_len(r: &Value) -> usize {
    r["content"].as_array().and_then(|a| a.iter().find(|c| c["mimeType"] == "image/png")).and_then(|c| c["data"].as_str()).map_or(0, str::len)
}

/// Decode a PNG to (width, height, RGB triples).
fn decode_png(bytes: &[u8]) -> Option<(u32, u32, Vec<[u8; 3]>)> {
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes)).read_info().ok()?;
    let mut buf = vec![0; reader.output_buffer_size()?];
    let info = reader.next_frame(&mut buf).ok()?;
    let n = info.color_type.samples();
    if n < 3 || info.bit_depth != png::BitDepth::Eight {
        return None;
    }
    let px = buf[..info.buffer_size()].chunks(n).map(|c| [c[0], c[1], c[2]]).collect();
    Some((info.width, info.height, px))
}

fn is_magenta(p: [u8; 3]) -> bool {
    p[0] > 200 && p[1] < 60 && p[2] > 200
}

/// `AGENT_E2E_NO_HIT_ROUTE=1`: run #166 without routing AppKit's hit test, to
/// show the real-click check fails without it (debug builds only): the click
/// on the front header then lands in the back page, the bug the owner saw.
fn routing_disabled() -> bool {
    std::env::var("AGENT_E2E_NO_HIT_ROUTE").is_ok_and(|v| v == "1")
}

/// Post a left mouse-down and mouse-up at `(x, y)` (viewport) to the main
/// window through `-[NSWindow sendEvent:]`, the path a real click takes. The
/// two go in separate main-thread turns, like a person's, each with its own
/// event number.
#[cfg(target_os = "macos")]
async fn post_click(app: &tauri::AppHandle, x: f64, y: f64) -> Result<(), String> {
    post_button(app, x, y, MouseStep::Down).await?;
    tokio::time::sleep(Duration::from_millis(80)).await;
    post_button(app, x, y, MouseStep::Up).await
}

/// One step of a left-button gesture.
#[derive(Clone, Copy)]
enum MouseStep {
    Down,
    Drag,
    Up,
}

/// Post one left-button event (down, dragged or up) at `(x, y)` (viewport).
#[cfg(target_os = "macos")]
async fn post_button(app: &tauri::AppHandle, x: f64, y: f64, step: MouseStep) -> Result<(), String> {
    use objc2_app_kit::NSEventType;
    let (ty, pressure) = match step {
        MouseStep::Down => (NSEventType::LeftMouseDown, 1.0),
        MouseStep::Drag => (NSEventType::LeftMouseDragged, 1.0),
        MouseStep::Up => (NSEventType::LeftMouseUp, 0.0),
    };
    post_mouse(app, x, y, ty, pressure).await
}

#[cfg(not(target_os = "macos"))]
async fn post_button(_app: &tauri::AppHandle, _x: f64, _y: f64, _step: MouseStep) -> Result<(), String> {
    Err("real mouse events are posted on macOS only".into())
}

/// Post through the application's event queue (`-[NSApplication postEvent:atStart:]`)
/// instead of straight to the window, so `NSApp.currentEvent` is the click (#186).
/// Defined on every platform: the test body sets it unconditionally; only macOS reads it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
static QUEUED_CLICKS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[cfg(target_os = "macos")]
async fn post_mouse(app: &tauri::AppHandle, x: f64, y: f64, ty: objc2_app_kit::NSEventType, pressure: f32) -> Result<(), String> {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSWindow};
    use objc2_foundation::{NSPoint, NSProcessInfo};
    use std::sync::atomic::{AtomicIsize, Ordering};
    static EVENT_NUMBER: AtomicIsize = AtomicIsize::new(1000);
    let number = EVENT_NUMBER.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = tokio::sync::oneshot::channel();
    let a = app.clone();
    app.run_on_main_thread(move || {
        let r = (|| -> Result<(), String> {
            let ptr = tauri::Manager::get_window(&a, "main").ok_or("no main window")?.ns_window().map_err(|e| e.to_string())?;
            // SAFETY: the live `NSWindow` behind the main window (held by `a`),
            // used on the main thread, where this closure runs.
            let win: &NSWindow = unsafe { &*ptr.cast::<NSWindow>() };
            let content = win.contentView().ok_or("no content view")?;
            let local = if content.isFlipped() { NSPoint::new(x, y) } else { NSPoint::new(x, content.bounds().size.height - y) };
            let in_window = content.convertPoint_toView(local, None);
            let ev = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                ty, in_window, NSEventModifierFlags::empty(), NSProcessInfo::processInfo().systemUptime(), win.windowNumber(), None, number, 1, pressure,
            )
            .ok_or("AppKit refused to build a mouse event")?;
            if QUEUED_CLICKS.load(Ordering::SeqCst) {
                let mtm = objc2_foundation::MainThreadMarker::new().ok_or("not on the main thread")?;
                objc2_app_kit::NSApplication::sharedApplication(mtm).postEvent_atStart(&ev, false);
            } else {
                win.sendEvent(&ev);
            }
            Ok(())
        })();
        let _ = tx.send(r);
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}

/// Is the main window the key window of the active app?
#[cfg(target_os = "macos")]
async fn main_window_is_key(app: &tauri::AppHandle) -> bool {
    use objc2_app_kit::{NSApplication, NSWindow};
    let (tx, rx) = tokio::sync::oneshot::channel();
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        let key = tauri::Manager::get_window(&a, "main").and_then(|w| w.ns_window().ok()).is_some_and(|ptr| {
            // SAFETY: as in `post_mouse`.
            let win: &NSWindow = unsafe { &*ptr.cast::<NSWindow>() };
            let active = objc2_foundation::MainThreadMarker::new().is_some_and(|mtm| NSApplication::sharedApplication(mtm).isActive());
            active && win.isKeyWindow()
        });
        let _ = tx.send(key);
    });
    rx.await.unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
async fn main_window_is_key(_app: &tauri::AppHandle) -> bool {
    false
}

#[cfg(not(target_os = "macos"))]
async fn post_click(_app: &tauri::AppHandle, _x: f64, _y: f64) -> Result<(), String> {
    Err("real clicks are posted on macOS only".into())
}

/// The counts once they reach `want`, or as they are after 3 s.
async fn counts_when(mcp: &mut Mcp, main_wv: &tauri::Webview, back: &str, front: &str, want: (u32, u32, u32)) -> (u32, u32, u32) {
    let mut got = click_counts(mcp, main_wv, back, front).await;
    for _ in 0..15 {
        if got == want {
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
        got = click_counts(mcp, main_wv, back, front).await;
    }
    got
}

/// What the main webview saw of the left button: mouse-downs, moves while
/// it was down, mouse-ups, and the last `clientX`. Read from its URL
/// fragment (`e2e-down-D-move-M-up-U-x-X`), where its counter writes it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct MainCounts {
    down: u32,
    moves: u32,
    up: u32,
    x: i64,
}

fn parse_main_counts(fragment: &str) -> Option<MainCounts> {
    let rest = fragment.strip_prefix("e2e-down-")?;
    let parts: Vec<&str> = rest.split('-').collect();
    match parts.as_slice() {
        [d, "move", m, "up", u, "x", x] => Some(MainCounts { down: d.parse().ok()?, moves: m.parse().ok()?, up: u.parse().ok()?, x: x.parse().ok()? }),
        _ => None,
    }
}

fn main_counts(main_wv: &tauri::Webview) -> MainCounts {
    astral_desktop::webview_url::current_url(main_wv).and_then(|u| u.fragment().and_then(parse_main_counts)).unwrap_or_default()
}

/// The main webview's counter: every mouse-down, every move between a
/// mouse-down and its mouse-up, every mouse-up, and the last `clientX`. It
/// tracks the button itself: a posted event leaves the hardware button state
/// (`MouseEvent.buttons`) at zero.
const MAIN_COUNTER: &str = "(() => { let d = 0, m = 0, u = 0, x = 0, held = false; \
    const put = () => { location.hash = `e2e-down-${d}-move-${m}-up-${u}-x-${Math.round(x)}`; }; \
    addEventListener('mousedown', e => { d++; held = true; x = e.clientX; put(); }, true); \
    addEventListener('mousemove', e => { if (held) { m++; x = e.clientX; put(); } }, true); \
    addEventListener('mouseup', e => { u++; held = false; x = e.clientX; put(); }, true); \
    put(); })();";

/// Mouse-downs counted so far in the back page, the front page and the main webview.
async fn click_counts(mcp: &mut Mcp, main_wv: &tauri::Webview, back: &str, front: &str) -> (u32, u32, u32) {
    let back_n = page_count(mcp, back, "__e2eDown").await;
    let front_n = page_count(mcp, front, "__e2eDown").await;
    (back_n, front_n, main_counts(main_wv).down)
}

/// A counter a page keeps in `window[name]`.
async fn page_count(mcp: &mut Mcp, tab: &str, name: &str) -> u32 {
    mcp.eval(tab, &format!("String(window.{name})")).await.trim().trim_matches('"').parse::<u32>().unwrap_or(u32::MAX)
}

/// Make the main window the active app's key window, where a real click
/// lands (kept above others until [`release_focus`]). `false` when macOS let
/// another app keep the focus (activation is cooperative): a window that is
/// not key does not take a click like a real one.
async fn focus_for_clicks(app: &tauri::AppHandle) -> bool {
    use tauri::Manager as _;
    if let Some(w) = app.get_window("main") {
        let _ = w.set_always_on_top(true);
        let _ = w.set_focus();
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    main_window_is_key(app).await
}

fn release_focus(app: &tauri::AppHandle) {
    use tauri::Manager as _;
    if let Some(w) = app.get_window("main") {
        let _ = w.set_always_on_top(false);
    }
}

/// #182: before any panel is masked, real clicks on both pages and on the
/// main webview, as a person's are in the running app. AppKit then meets the
/// webview class through real hit testing before `hitTest:` is added to it,
/// which is the case the masks must survive (a fresh example run otherwise
/// hits the class for the first time after the mask, and passed by luck).
async fn warm_up_clicks(app: &tauri::AppHandle, points: &[(f64, f64)]) {
    if !focus_for_clicks(app).await {
        println!("NOTE #182 warm-up clicks NOT RUN: Astral's window is not the key window");
        release_focus(app);
        return;
    }
    for &(x, y) in points {
        let posted = post_click(app, x, y).await;
        check(&format!("#182 a warm-up click at ({x}, {y}) before the first mask can be posted"), posted.is_ok(), &format!("{posted:?}"));
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    release_focus(app);
}

/// What the canvas would do while a panel is dragged, in viewport terms: the
/// front panel's webview at `frame`, its header 40 px above it.
struct DragSetup<'a> {
    back: &'a str,
    front: &'a str,
    /// The front panel's webview before the drag.
    frame: astral_desktop::commands::browser_layers::LayerRect,
    /// The open menu over the back panel (kept in its mask).
    menu: astral_desktop::commands::browser_layers::LayerRect,
}

/// The front panel's whole rect (header included) when its webview is at `frame`.
fn panel_rect(frame: astral_desktop::commands::browser_layers::LayerRect) -> astral_desktop::commands::browser_layers::LayerRect {
    astral_desktop::commands::browser_layers::LayerRect::new(frame.x, frame.y - 40.0, frame.w, frame.h + 40.0)
}

/// Stack `back` under `front` and mask the back page under the front panel and the menu.
async fn sync_pair(app: &tauri::AppHandle, main_wv: &tauri::Webview, s: &DragSetup<'_>, frame: astral_desktop::commands::browser_layers::LayerRect) -> Result<(), String> {
    use std::collections::HashMap;
    let masks: HashMap<String, Vec<_>> = HashMap::from([(s.back.to_owned(), vec![panel_rect(frame), s.menu]), (s.front.to_owned(), vec![])]);
    astral_desktop::commands::browser_layers::browser_layer_sync(main_wv.clone(), app.clone(), vec![s.back.to_owned(), s.front.to_owned()], masks).await
}

/// #182: a real mouse-down on the front panel's header over the back page,
/// six mouse-dragged steps to the left and a mouse-up. Like the canvas, each
/// step the main webview reports moves the front panel and re-syncs the back
/// page's mask. The main webview must get the whole gesture and the pages none.
#[allow(clippy::too_many_lines)] // one gesture, one check per line
async fn real_drag(mcp: &mut Mcp, app: &tauri::AppHandle, main_wv: &tauri::Webview, s: &DragSetup<'_>, start: (f64, f64)) {
    use astral_desktop::commands::browser::browser_tab_set_bounds;
    use astral_desktop::commands::browser_layers::{probe, LayerRect};
    let movers = "window.__e2eMove = 0; addEventListener('mousemove', () => { window.__e2eMove++; }, true); 'ok'";
    for tab in [s.back, s.front] {
        mcp.eval(tab, movers).await;
    }
    let (b0, f0, _) = click_counts(mcp, main_wv, s.back, s.front).await;
    let m0 = main_counts(main_wv);
    let routed0 = probe(app, vec![]).await.map(|p| (p.routed_hit_tests, p.masked_skips)).unwrap_or_default();
    let (step, steps) = (40.0, 6_u32);
    let mut posted = post_button(app, start.0, start.1, MouseStep::Down).await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    let mut at = s.frame;
    let mut last = start;
    for i in 1..=steps {
        last = (start.0 - step * f64::from(i), start.1);
        posted = posted.and(post_button(app, last.0, last.1, MouseStep::Drag).await);
        tokio::time::sleep(Duration::from_millis(120)).await;
        // The canvas: follow the pointer the main webview reports.
        let m = main_counts(main_wv);
        if m.down > m0.down {
            #[allow(clippy::cast_precision_loss)] // a viewport coordinate
            let x = s.frame.x + (m.x as f64 - start.0);
            if (x - at.x).abs() > f64::EPSILON {
                at = LayerRect::new(x, s.frame.y, s.frame.w, s.frame.h);
                let moved = browser_tab_set_bounds(app.clone(), s.front.to_owned(), at.x, at.y, at.w, at.h, None).await;
                let synced = sync_pair(app, main_wv, s, at).await;
                posted = posted.and(moved).and(synced);
            }
        }
    }
    posted = posted.and(post_button(app, last.0, last.1, MouseStep::Up).await);
    tokio::time::sleep(Duration::from_millis(300)).await;
    check("#182 a real mouse-down, six mouse-dragged and a mouse-up can be posted (and the panel moved with them)", posted.is_ok(), &format!("{posted:?}"));
    let m1 = main_counts(main_wv);
    let (b1, f1, _) = click_counts(mcp, main_wv, s.back, s.front).await;
    let (back_moves, front_moves) = (page_count(mcp, s.back, "__e2eMove").await, page_count(mcp, s.front, "__e2eMove").await);
    let pr = probe(app, vec![]).await.ok();
    let front_x = pr.as_ref().and_then(|p| p.views.iter().find(|v| v.label == format!("astral-tab-{}", s.front)).map(|v| v.frame.x));
    let routed1 = pr.as_ref().map(|p| (p.routed_hit_tests, p.masked_skips)).unwrap_or_default();
    println!(
        "      real drag from {start:?} to {last:?}: main webview down {}->{} moves {}->{} up {}->{} x {}; back page down {b0}->{b1} moves {back_moves}; front page down {f0}->{f1} moves {front_moves}; front panel x {front_x:?}; routed hitTest: calls {}->{} mask skips {}->{}",
        m0.down, m1.down, m0.moves, m1.moves, m0.up, m1.up, m1.x, routed0.0, routed1.0, routed0.1, routed1.1
    );
    check("#182 the drag's mouse-down on the front header over the back page reaches the main webview", m1.down == m0.down + 1, &format!("main down {}->{}", m0.down, m1.down));
    check("#182 …and the back page gets no mouse-down", b1 == b0, &format!("back {b0}->{b1}"));
    check("#182 …nor does the front page", f1 == f0, &format!("front {f0}->{f1}"));
    #[allow(clippy::cast_possible_truncation)] // a whole number of CSS pixels
    let end_x = last.0 as i64;
    check("#182 the main webview follows the drag to its end and gets the mouse-up", m1.moves >= m0.moves + 3 && m1.x == end_x && m1.up == m0.up + 1, &format!("moves {}->{} x {} (want {end_x}) up {}->{}", m0.moves, m1.moves, m1.x, m0.up, m1.up));
    let want_x = s.frame.x - step * f64::from(steps);
    check("#182 the front panel moved with the drag", front_x.is_some_and(|x| (x - want_x).abs() < 0.5), &format!("{front_x:?} (want {want_x})"));
    if routing_disabled() {
        println!("NOTE #182 AGENT_E2E_NO_HIT_ROUTE=1: hit-test routing is off on purpose; the checks above are expected to FAIL");
    } else {
        check("#182 real events reached the routed hitTest: and it stepped past the masked back page", routed1.0 > routed0.0 && routed1.1 > routed0.1, &format!("calls {}->{} skips {}->{}", routed0.0, routed1.0, routed0.1, routed1.1));
    }
    // Back where it was, for the checks that follow.
    let _ = browser_tab_set_bounds(app.clone(), s.front.to_owned(), s.frame.x, s.frame.y, s.frame.w, s.frame.h, None).await;
    let _ = sync_pair(app, main_wv, s, s.frame).await;
}

/// #166: a real click on the front panel's header, over the back page, goes
/// to the main webview (Astral's HTML), not to the page behind; a real click
/// where only the back page is still reaches it. #182: a real drag by that
/// header moves the panel.
async fn real_clicks(mcp: &mut Mcp, app: &tauri::AppHandle, s: &DragSetup<'_>, on_header: (f64, f64), on_back: (f64, f64)) {
    use tauri::Manager as _;
    let (back, front) = (s.back, s.front);
    let counter = "window.__e2eDown = 0; addEventListener('mousedown', () => { window.__e2eDown++; }, true); 'ok'";
    for tab in [back, front] {
        mcp.eval(tab, counter).await;
    }
    let Some(main_wv) = app.get_webview("main") else {
        check("#166 the main webview exists to count clicks", false, "");
        return;
    };
    // The main webview is not an MCP tab: its count goes into the URL
    // fragment. It loads `devUrl`, which may be a running Astral UI whose own
    // code moves the URL, so it holds a blank page for these clicks and gets
    // its page back afterwards.
    if !focus_for_clicks(app).await {
        println!("NOTE #166 real-click checks NOT RUN: Astral's window is not the key window (another app kept the focus); run again without using the computer");
        release_focus(app);
        return;
    }
    let original = astral_desktop::webview_url::current_url(&main_wv);
    let _ = main_wv.navigate("about:blank".parse().expect("url"));
    tokio::time::sleep(Duration::from_millis(500)).await;
    let _ = main_wv.eval(MAIN_COUNTER);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let armed = astral_desktop::webview_url::current_url_string(&main_wv);
    check("#166 the main webview's click counter is armed", armed.ends_with("#e2e-down-0-move-0-up-0-x-0"), &armed);
    // #186: the native `browser:focused` event a mouse-down in a page raises.
    let focused: Arc<Mutex<Vec<String>>> = Arc::default();
    let focus_listener = {
        let sink = Arc::clone(&focused);
        app.listen_any("browser:focused", move |e| {
            if let Ok(v) = serde_json::from_str::<Value>(e.payload()) {
                if let Some(id) = v.get("tab_id").and_then(Value::as_str) {
                    sink.lock().unwrap().push(id.to_owned());
                }
            }
        })
    };
    let posted = post_click(app, on_header.0, on_header.1).await;
    check("#166 a real mouse-down/up can be posted to the main window", posted.is_ok(), &format!("{posted:?}"));
    let (b, f, m) = counts_when(mcp, &main_wv, back, front, (0, 0, 1)).await;
    println!("      real click on the front header {on_header:?}: back page {b}, front page {f}, main webview {m}");
    check("#166 a real click on the front panel's header over the back page reaches the main webview, not the back page", b == 0 && f == 0 && m == 1, &format!("back {b} front {f} main {m}"));

    let posted = post_click(app, on_back.0, on_back.1).await;
    check("#166 a second real click can be posted", posted.is_ok(), &format!("{posted:?}"));
    let (b2, f2, m2) = counts_when(mcp, &main_wv, back, front, (b + 1, f, m)).await;
    println!("      real click on the visible back page {on_back:?}: back page {b2}, front page {f2}, main webview {m2}");
    check("#166 a real click on the visible part of the back page still reaches it", b2 == b + 1 && f2 == f && m2 == m, &format!("back {b}->{b2} front {f}->{f2} main {m}->{m2}"));

    // #186: the event comes from `NSApp.currentEvent`, which only events that
    // went through the application's queue set (a real click does; a bare
    // `-[NSWindow sendEvent:]` does not), so these two clicks are queued.
    focused.lock().unwrap().clear();
    QUEUED_CLICKS.store(true, std::sync::atomic::Ordering::SeqCst);
    let (h, b3) = (post_click(app, on_header.0, on_header.1).await, post_click(app, on_back.0, on_back.1).await);
    QUEUED_CLICKS.store(false, std::sync::atomic::Ordering::SeqCst);
    check("#186 queued mouse-down/up pairs can be posted", h.is_ok() && b3.is_ok(), &format!("{h:?} {b3:?}"));
    tokio::time::sleep(Duration::from_millis(400)).await;
    let got = focused.lock().unwrap().clone();
    check("#186 a real mouse-down on the back page emits browser:focused once, for that tab; the one on the header (main webview) emits none", got == [back.to_owned()], &format!("{got:?}"));
    app.unlisten(focus_listener);

    real_drag(mcp, app, &main_wv, s, on_header).await;
    if let Some(url) = original {
        let _ = main_wv.navigate(url);
    }
    release_focus(app);
}

/// #166: two overlapping browser panels stay live; native order and masks.
#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn live_layers(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str) {
    use astral_desktop::commands::browser::{browser_tab_close, browser_tab_hide, browser_tab_open, browser_tab_set_bounds};
    use astral_desktop::commands::browser_layers::{browser_layer_caps, browser_layer_sync, probe, LayerRect};
    use std::collections::HashMap;
    use tauri::Manager as _;

    for (label, _) in app.webviews() {
        if let Some(id) = label.strip_prefix("astral-tab-") {
            let _ = browser_tab_close(app.clone(), id.to_owned()).await;
        }
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    astral_desktop::devmcp::apply_settings(tab_settings(false)).await.expect("apply_settings");
    let main_wv = app.get_webview("main").expect("main webview");
    check("#166 browser_layer_caps says masks on macOS", browser_layer_caps(main_wv.clone()).is_ok_and(|c| c.masks), "");

    // The person's two panels: the back one animates, the front one overlaps it.
    let (back, front) = ("panel-user-layer-back".to_owned(), "panel-user-layer-front".to_owned());
    browser_tab_open(app.clone(), back.clone(), Some(format!("{base}/raf.html")), 0.0, 40.0, 700.0, 500.0, None).await.expect("back tab");
    browser_tab_open(app.clone(), front.clone(), Some(format!("{base}/")), 300.0, 200.0, 700.0, 500.0, None).await.expect("front tab");
    for id in [&back, &front] {
        astral_desktop::devmcp::set_shared_for_test(id, true).expect("share");
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;

    // What the canvas sends: the front panel's whole rect (header 40 px above
    // its webview) and an open menu over the back panel.
    let front_panel = LayerRect::new(300.0, 160.0, 700.0, 540.0);
    let menu = LayerRect::new(40.0, 80.0, 160.0, 120.0);
    let real = std::env::var("AGENT_E2E_REAL_CLICKS").is_ok_and(|v| v == "1");
    if real {
        // Where both pages are, where only the back one is, and the main webview.
        warm_up_clicks(app, &[(500.0, 300.0), (100.0, 400.0), (1100.0, 100.0)]).await;
    }
    let sync = |order: Vec<&String>, masks: Vec<(&String, Vec<LayerRect>)>| {
        let order: Vec<String> = order.into_iter().cloned().collect();
        let masks: HashMap<String, Vec<LayerRect>> = masks.into_iter().map(|(k, v)| (k.clone(), v)).collect();
        browser_layer_sync(main_wv.clone(), app.clone(), order, masks)
    };
    let r = sync(vec![&back, &front], vec![(&back, vec![front_panel, menu]), (&front, vec![])]).await;
    check("#166 browser_layer_sync applies order and masks", r.is_ok(), &format!("{r:?}"));
    // Only the main window may drive the layers: a panel's own webview is refused.
    if let Some(panel_wv) = app.get_webview(&format!("astral-tab-{back}")) {
        check("#166 browser_layer_sync and browser_layer_caps refuse a caller that is not the main window", browser_layer_sync(panel_wv.clone(), app.clone(), vec![], HashMap::new()).await.is_err() && browser_layer_caps(panel_wv).is_err(), "");
    } else {
        check("#166 a panel webview exists to try the main-only check", false, "no astral-tab webview");
    }

    // Points (viewport): in the menu, in the front panel's header, where both
    // webviews are, and where only the back one is.
    let (p_menu, p_header, p_both, p_back) = ((100.0, 140.0), (500.0, 180.0), (500.0, 300.0), (100.0, 400.0));
    let pr = probe(app, vec![p_menu, p_header, p_both, p_back]).await.expect("probe");
    println!("      probe: {}", serde_json::to_string(&pr).unwrap_or_default());
    let view = |pr: &astral_desktop::commands::browser_layers::Probe, id: &str| pr.views.iter().find(|v| v.label == format!("astral-tab-{id}")).cloned();
    let (b, f) = (view(&pr, &back).expect("back view"), view(&pr, &front).expect("front view"));
    check("#166 the back webview is stacked below the front one", b.index < f.index, &format!("{} / {}", b.index, f.index));
    check("#166 …and so are their layers", matches!((b.layer_index, f.layer_index), (Some(x), Some(y)) if x < y), &format!("{:?} / {:?}", b.layer_index, f.layer_index));
    check("#166 the back webview is masked and not hidden; the front one has no mask", b.masked && !b.hidden && !f.masked && !f.hidden, &format!("{b:?} {f:?}"));
    check("#166 the mask cuts the menu and the front panel's header out of the back page", b.paints == vec![false, false, false, true], &format!("{:?}", b.paints));
    let main_or_none = |h: &Option<String>| h.as_deref().is_none_or(|l| l == "main");
    check("#166 a click in the menu or the header reaches the HTML below, not the back page", main_or_none(&pr.hits[0]) && main_or_none(&pr.hits[1]), &format!("{:?}", pr.hits));
    if routing_disabled() {
        println!("NOTE #166 AGENT_E2E_NO_HIT_ROUTE=1: hit-test routing is off on purpose (routed: {}); the real-click check below is expected to FAIL", pr.hit_test_routed);
    } else {
        check("#166 AppKit is made to hit-test through the masks (content view routed, page class has hitTest:)", pr.hit_test_routed && pr.hit_test_masked, &format!("routed {} masked {}", pr.hit_test_routed, pr.hit_test_masked));
        check("#182 the probe reports no routing error (a KVO-observed content view would be one)", pr.route_error.is_none(), &format!("{:?} (content view {})", pr.route_error, pr.content_class));
    }
    check("#166 a click where both overlap reaches the front page, and the back page where only it is", pr.hits[2].as_deref() == Some(&*format!("astral-tab-{front}")) && pr.hits[3].as_deref() == Some(&*format!("astral-tab-{back}")), &format!("{:?}", pr.hits));

    // Real clicks, through -[NSWindow sendEvent:] like the window server's:
    // the probe above calls hitTest: itself, which AppKit does not do for a
    // tree of classes that never overrode it, so it cannot tell the two apart.
    // Opt-in (`AGENT_E2E_REAL_CLICKS=1`): it raises and focuses the window,
    // and needs it to be the key window, which this run does not control.
    if real {
        let setup = DragSetup { back: &back, front: &front, frame: LayerRect::new(300.0, 200.0, 700.0, 500.0), menu };
        real_clicks(mcp, app, &setup, p_header, p_back).await;
    } else {
        println!("NOTE #166 real-click checks NOT RUN: set AGENT_E2E_REAL_CLICKS=1 (raises and focuses the window)");
    }

    // The covered page keeps running. While a client is connected a shared tab
    // is kept un-throttled (#162), so the tab is unshared while it is measured:
    // what runs then runs on its own, not because an agent holds it. A window
    // that other apps' windows cover entirely is occluded for macOS, and WebKit
    // then pauses every page in it, covered panel or not: the window is kept
    // above others (without taking focus) for the measurement.
    let main_window = app.get_window("main");
    if let Some(w) = &main_window {
        let _ = w.set_always_on_top(true);
    }
    tokio::time::sleep(Duration::from_millis(800)).await;
    let measurable = animation_measurable(app, "#166").await;
    let (f0, t0, vis0) = animation(mcp, &back).await;
    astral_desktop::devmcp::set_shared_for_test(&back, false).expect("unshare");
    tokio::time::sleep(Duration::from_millis(300)).await;
    check("#166 the back tab is not one kept running for an agent (#162) while measured", !astral_desktop::devmcp::kept_active_tabs().contains(&back), &format!("{:?}", astral_desktop::devmcp::kept_active_tabs()));
    tokio::time::sleep(Duration::from_millis(1500)).await;
    astral_desktop::devmcp::set_shared_for_test(&back, true).expect("share");
    let (f1, t1, vis1) = animation(mcp, &back).await;
    if let Some(w) = &main_window {
        let _ = w.set_always_on_top(false);
    }
    println!("      covered tab: frames {f0} -> {f1}, ticks {t0} -> {t1}, document.visibilityState = {vis0}/{vis1}");
    if measurable {
        check("#166 requestAnimationFrame and timers keep advancing in the covered panel", f1 > f0 + 30 && t1 > t0 + 5, &format!("frames {f0}->{f1}, ticks {t0}->{t1}"));
        check("#166 …and the covered page reads document.visibilityState visible", vis0 == "visible" && vis1 == "visible", &format!("{vis0}/{vis1}"));
    }

    // An agent's screenshot of the covered panel is the whole page.
    mcp.eval(&back, "document.documentElement.style.background = 'rgb(255,0,255)'; document.body.style.background = 'rgb(255,0,255)'; 'ok'").await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let shot = mcp.call("screenshot", json!({"tabId": back})).await;
    let png_bytes = shot["content"].as_array().and_then(|a| a.iter().find(|c| c["mimeType"] == "image/png")).and_then(|c| c["data"].as_str()).and_then(|d| {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD.decode(d).ok()
    });
    let decoded = png_bytes.as_deref().and_then(decode_png);
    let (sw, sh, share) = decoded.as_ref().map_or((0, 0, 0.0), |(w, h, px)| (*w, *h, px.iter().filter(|p| is_magenta(**p)).count() as f64 / px.len().max(1) as f64));
    println!("      screenshot of the covered panel: {sw}x{sh}, {:.0}% page background", share * 100.0);
    let ratio = f64::from(sw) / f64::from(sh.max(1));
    check("#166 the agent's screenshot of the covered panel is the whole page, not a placeholder", shot["isError"] != true && (ratio - 1.4).abs() < 0.05 && share > 0.5, &format!("{sw}x{sh} share={share:.2} {}", text(&shot)));

    // Optional: what is on screen (AGENT_E2E_CAPTURE=1; needs screen-recording permission, raises the window).
    if std::env::var("AGENT_E2E_CAPTURE").is_ok_and(|v| v == "1") {
        visual_check(app, &[(p_menu, false), (p_header, false), (p_back, true), ((100.0, 440.0), true), ((150.0, 300.0), true)]).await;
    }

    // A move re-derives the mask from the new frame: the menu hole stays where the menu is.
    browser_tab_set_bounds(app.clone(), back.clone(), 20.0, 40.0, 700.0, 500.0, None).await.expect("move");
    // A stale mask would sit 20 px to the right: (215, 140) cut, (50, 140) painted.
    let pr = probe(app, vec![p_menu, (215.0, 140.0), (50.0, 140.0)]).await.expect("probe");
    let b = view(&pr, &back).expect("back view");
    check("#166 after the back panel moves, its hole is still under the menu", b.frame.x == 20.0 && b.paints == vec![false, true, false], &format!("{:?} {:?}", b.frame, b.paints));

    // Bring the back panel to the front: the order flips and the masks follow.
    let back_panel = LayerRect::new(20.0, 0.0, 700.0, 540.0);
    sync(vec![&front, &back], vec![(&front, vec![back_panel]), (&back, vec![])]).await.expect("sync");
    let pr = probe(app, vec![p_both]).await.expect("probe");
    let (b, f) = (view(&pr, &back).expect("back view"), view(&pr, &front).expect("front view"));
    check("#166 bringing it to front reorders the webviews and moves the mask", b.index > f.index && !b.masked && f.masked, &format!("{b:?} {f:?}"));
    check("#166 …and a click where they overlap now reaches it", pr.hits[0].as_deref() == Some(&*format!("astral-tab-{back}")), &format!("{:?}", pr.hits));
    sync(vec![&front, &back], vec![]).await.expect("sync");
    let pr = probe(app, vec![]).await.expect("probe");
    check("#166 an empty mask list removes the masks", pr.views.iter().all(|v| !v.masked), &format!("{:?}", pr.views));

    // Rough cost: four overlapping animated panels, all live and masked, against
    // the same four with three parked (hidden, as the old path did).
    let ids: Vec<String> = (0..4).map(|i| format!("panel-user-layer-{i}")).collect();
    let _ = browser_tab_close(app.clone(), back.clone()).await;
    let _ = browser_tab_close(app.clone(), front.clone()).await;
    for (i, id) in ids.iter().enumerate() {
        let o = 60.0 * i as f64;
        browser_tab_open(app.clone(), id.clone(), Some(format!("{base}/raf.html")), o, 40.0 + o, 600.0, 450.0, None).await.expect("tab");
    }
    let masks: Vec<(&String, Vec<LayerRect>)> = ids.iter().enumerate().map(|(i, id)| (id, ((i + 1)..4).map(|j| { let o = 60.0 * j as f64; LayerRect::new(o, o, 600.0, 490.0) }).collect())).collect();
    sync(ids.iter().collect(), masks).await.expect("sync");
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let cpu = || async {
        let _ = astral_desktop::commands::resources::sample(app).await;
        tokio::time::sleep(Duration::from_secs(4)).await;
        astral_desktop::commands::resources::sample(app).await.totals.cpu_percent.unwrap_or(-1.0)
    };
    let live = cpu().await;
    for id in &ids[..3] {
        browser_tab_hide(app.clone(), id.clone()).await.expect("hide");
    }
    sync(vec![&ids[3]], vec![]).await.expect("sync");
    tokio::time::sleep(Duration::from_millis(800)).await;
    let parked = cpu().await;
    println!("NOTE #166 CPU (Astral + its WebKit processes): four animated panels live and masked {live:.1}%, one animated and three parked {parked:.1}%. The gap is the three pages animating, not the masks: AGENT_E2E_ONLY=166cpu measures that");
    for id in &ids {
        let _ = browser_tab_close(app.clone(), id.clone()).await;
    }
    sync(vec![], vec![]).await.expect("sync");
}

/// `AGENT_E2E_ONLY=166cpu`: four panels in several layouts, CPU per process kind,
/// `AGENT_E2E_RUNS` windows of `AGENT_E2E_WINDOW` seconds each (defaults 5 and 5).
/// Measurement only: it asserts nothing.
async fn layers_cpu_bench(app: &tauri::AppHandle, base: &str) {
    use astral_desktop::commands::browser::{browser_tab_close, browser_tab_hide, browser_tab_open};
    use astral_desktop::commands::browser_layers::{browser_layer_sync, LayerRect};
    use astral_desktop::commands::resources::ProcessKind;
    use std::collections::HashMap;
    use tauri::Manager as _;

    let env_n = |k: &str, d: u64| std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(d);
    let (runs, window) = (env_n("AGENT_E2E_RUNS", 5), env_n("AGENT_E2E_WINDOW", 5));
    let main_wv = app.get_webview("main").expect("main webview");
    if let Some(w) = app.get_window("main") {
        let _ = w.set_always_on_top(true);
    }
    astral_desktop::devmcp::apply_settings(tab_settings(false)).await.expect("apply_settings");
    // (name, page, overlapping, masked, parked-but-one)
    let layouts: [(&str, &str, bool, bool, bool); 7] = [
        ("raf overlapping masked (live)", "raf.html", true, true, false),
        ("raf overlapping unmasked", "raf.html", true, false, false),
        ("raf side by side", "raf.html", false, false, false),
        ("raf overlapping, three parked", "raf.html", true, false, true),
        ("static overlapping masked", "", true, true, false),
        ("static side by side", "", false, false, false),
        ("raf single panel", "raf.html", false, false, true),
    ];
    let rounds = env_n("AGENT_E2E_ROUNDS", 1) as usize;
    let only = std::env::var("AGENT_E2E_LAYOUTS").ok();
    let mut all: Vec<(&str, Vec<[f64; 5]>)> = layouts.iter().map(|l| (l.0, vec![])).collect();
    // Each round walks the layouts from a different start, so a drift in the machine
    // (heat, other apps) is not attributed to whichever layout always runs first.
    for round in 0..rounds {
    for k in 0..layouts.len() {
        let idx = (k + round) % layouts.len();
        let (name, page, overlap, masked, parked) = layouts[idx];
        if only.as_deref().is_some_and(|o| !o.split(',').any(|n| name.starts_with(n))) {
            continue;
        }
        let ids: Vec<String> = (0..4).map(|i| format!("panel-user-bench-{i}")).collect();
        for (i, id) in ids.iter().enumerate() {
            let (x, y) = if overlap { (60.0 * i as f64, 40.0 + 60.0 * i as f64) } else { (310.0 * i as f64, 40.0) };
            let w = if overlap { 600.0 } else { 300.0 };
            browser_tab_open(app.clone(), id.clone(), Some(format!("{base}/{page}")), x, y, w, 450.0, None).await.expect("tab");
        }
        let masks: HashMap<String, Vec<LayerRect>> = if masked {
            ids.iter().enumerate().map(|(i, id)| (id.clone(), ((i + 1)..4).map(|j| { let o = 60.0 * j as f64; LayerRect::new(o, o, 600.0, 490.0) }).collect())).collect()
        } else {
            HashMap::new()
        };
        browser_layer_sync(main_wv.clone(), app.clone(), ids.clone(), masks).await.expect("sync");
        if parked {
            for id in &ids[..3] {
                browser_tab_hide(app.clone(), id.clone()).await.expect("hide");
            }
        }
        tokio::time::sleep(Duration::from_millis(2500)).await;
        let mut rows: Vec<[f64; 5]> = vec![];
        for _ in 0..runs {
            let _ = astral_desktop::commands::resources::sample(app).await;
            tokio::time::sleep(Duration::from_secs(window)).await;
            let s = astral_desktop::commands::resources::sample(app).await;
            let by = |k: ProcessKind| s.processes.iter().filter(|p| p.kind == k).filter_map(|p| p.cpu_percent).sum::<f64>();
            rows.push([s.totals.cpu_percent.unwrap_or(-1.0), by(ProcessKind::Ui), by(ProcessKind::Webcontent), by(ProcessKind::Networking), by(ProcessKind::Gpu)]);
        }
        all[idx].1.extend(rows);
        for id in &ids {
            let _ = browser_tab_close(app.clone(), id.clone()).await;
        }
        browser_layer_sync(main_wv.clone(), app.clone(), vec![], HashMap::new()).await.expect("sync");
        tokio::time::sleep(Duration::from_millis(800)).await;
    }
    }
    for (name, rows) in &all {
        if rows.is_empty() {
            continue;
        }
        let f = |c: usize| {
            let v: Vec<f64> = rows.iter().map(|r| r[c]).collect();
            let m = v.iter().sum::<f64>() / v.len() as f64;
            let sd = (v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (v.len().max(2) - 1) as f64).sqrt();
            format!("{m:5.1}±{sd:4.1}")
        };
        println!("BENCH {name:34} total {} | ui {} web {} gpu {} (n={}, {window}s)", f(0), f(1), f(2), f(4), rows.len());
    }
    if let Some(w) = app.get_window("main") {
        let _ = w.set_always_on_top(false);
    }
}

/// Capture the window and check, at viewport points, whether the back page's
/// magenta is what shows.
async fn visual_check(app: &tauri::AppHandle, points: &[((f64, f64), bool)]) {
    use tauri::Manager as _;
    let Some(win) = app.get_window("main") else { return };
    let _ = win.set_always_on_top(true);
    let _ = win.set_focus();
    tokio::time::sleep(Duration::from_millis(800)).await;
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = win.inner_position().map(|p| p.to_logical::<f64>(scale)).unwrap_or_default();
    let size = win.inner_size().map(|s| s.to_logical::<f64>(scale)).unwrap_or_default();
    let out = std::env::temp_dir().join(format!("astral-166-{}.png", std::process::id()));
    let status = std::process::Command::new("screencapture")
        .args(["-x", &format!("-R{},{},{},{}", pos.x, pos.y, size.width, size.height)])
        .arg(&out)
        .status();
    let _ = win.set_always_on_top(false);
    let bytes = std::fs::read(&out).unwrap_or_default();
    let _ = std::fs::remove_file(&out);
    let Some((w, _h, px)) = (status.is_ok_and(|s| s.success())).then(|| decode_png(&bytes)).flatten() else {
        println!("NOTE #166 screen capture unavailable; the visual check was skipped");
        return;
    };
    let k = f64::from(w) / size.width;
    let at = |(x, y): (f64, f64)| px.get((y * k) as usize * w as usize + (x * k) as usize).copied().unwrap_or([0, 0, 0]);
    let seen: Vec<String> = points.iter().map(|&(p, _)| format!("{p:?}={:?}", at(p))).collect();
    if !points.iter().any(|&(p, want)| want && is_magenta(at(p))) {
        println!("NOTE #166 the capture shows no page (no screen-recording permission?): {seen:?}");
        return;
    }
    println!("      on screen: {seen:?}");
    check("#166 on screen, the page shows where it is not covered and the HTML shows in its holes", points.iter().all(|&(p, want)| is_magenta(at(p)) == want), &format!("{seen:?}"));
}


/// #165: detach and attach without a reload, a restored window, one window per agent.
#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn tab_windows(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str, bridge: &str, home: &Path) {
    use astral_desktop::commands::browser::{browser_tab_close, browser_tab_open};
    use tauri::Manager as _;

    for (label, _) in app.webviews() {
        if let Some(id) = label.strip_prefix("astral-tab-") {
            let _ = browser_tab_close(app.clone(), id.to_owned()).await;
        }
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    astral_desktop::devmcp::apply_settings(windows_settings()).await.expect("apply_settings");
    let detached_events: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
    for ev in [astral_desktop::tabwin::EVENT_DETACHED, astral_desktop::tabwin::EVENT_ATTACHED] {
        let sink = Arc::clone(&detached_events);
        app.listen_any(ev, move |e| {
            if let Ok(v) = serde_json::from_str::<Value>(e.payload()) {
                sink.lock().unwrap().push((ev.to_owned(), v));
            }
        });
    }

    // ── a window saved by a previous run comes back where it was ──
    let restore = "panel-restore-e2e";
    browser_tab_open(app.clone(), restore.to_owned(), Some(format!("{base}/")), 0.0, 40.0, 1000.0, 760.0, None).await.expect("the restored tab");
    astral_desktop::devmcp::set_shared_for_test(restore, true).expect("share");
    let win = astral_desktop::tabwin::window_of(restore);
    check("#165 a saved detached panel reopens in its own window", win == "astral-tabwin-7" && app.get_window(&win).is_some(), &win);
    let at = app.get_window(&win).and_then(|w| w.outer_position().ok().map(|p| (p.x, p.y)));
    println!("      restored window {win} at {at:?}");
    let seen = detached_events.lock().unwrap().clone();
    check("#165 …and the canvas is told (browser:detached, restored)", seen.iter().any(|(e, v)| e == "browser:detached" && v["tabId"] == restore && v["restored"] == true), &format!("{seen:?}"));
    check("#165 list_tabs reports that window", windows_of(mcp).await.get(restore).is_some_and(|w| w == "astral-tabwin-7"), "");
    let _ = astral_desktop::tabwin::attach(app, restore).await;
    let _ = browser_tab_close(app.clone(), restore.to_owned()).await;

    // ── detach and attach: the page is moved, never reloaded ──
    let tab = "panel-detach-e2e";
    browser_tab_open(app.clone(), tab.to_owned(), Some(format!("{base}/login")), 0.0, 40.0, 1000.0, 760.0, None).await.expect("the panel");
    astral_desktop::devmcp::set_shared_for_test(tab, true).expect("share");
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let origin = mcp.eval(tab, "String(performance.timeOrigin)").await.trim().trim_matches('"').to_owned();
    mcp.eval(tab, "window.__e2eState = 'kept'; document.querySelector('#login-email').value = 'half-typed'; 'ok'").await;
    check("#165 the panel starts on the canvas (window main)", windows_of(mcp).await.get(tab).is_some_and(|w| w == "main"), "");

    let label = astral_desktop::tabwin::detach(app, tab).await.expect("detach");
    check("#165 browser_detach makes a window labelled astral-tabwin-<n>", label.starts_with("astral-tabwin-") && app.get_window(&label).is_some(), &label);
    check("#165 …the page's webview is now a child of that window", app.get_webview(&format!("astral-tab-{tab}")).is_some_and(|w| w.window().label() == label), "");
    tokio::time::sleep(Duration::from_millis(800)).await;
    let after = mcp.eval(tab, "String(performance.timeOrigin)").await.trim().trim_matches('"').to_owned();
    check("#165 detached: same performance.timeOrigin (no reload)", after == origin, &format!("{origin} -> {after}"));
    let kept = mcp.eval(tab, "window.__e2eState + '|' + document.querySelector('#login-email').value").await;
    check("#165 detached: page state and the half-typed field survive", kept.contains("kept|half-typed"), &kept);
    check("#165 list_tabs reports the window", windows_of(mcp).await.get(tab).is_some_and(|w| *w == label), "");
    let geometry = mcp.eval(tab, "JSON.stringify([innerWidth, innerHeight])").await;
    let win_inner = app.get_window(&label).and_then(|w| w.inner_size().ok().map(|s| (s.to_logical::<f64>(w.scale_factor().unwrap_or(1.0)).width, s.to_logical::<f64>(w.scale_factor().unwrap_or(1.0)).height)));
    println!("      page viewport {geometry}, window inner {win_inner:?}");
    let shot = mcp.call("screenshot", json!({"tabId": tab})).await;
    check("#165 a screenshot of a detached tab works", shot["isError"] != true && png_len(&shot) > 2000, &text(&shot));
    let saved = std::fs::read_to_string(dirs::data_dir().unwrap().join("astral").join("tabwin.json")).unwrap_or_default();
    check("#165 the window is written down (tabwin.json)", saved.contains(tab) && saved.contains(&label), &saved);
    // The canvas does not move a tab that is in a window.
    astral_desktop::commands::browser::browser_tab_hide(app.clone(), tab.to_owned()).await.unwrap();
    astral_desktop::commands::browser::browser_tabs_hide_all(app.clone()).await.unwrap();
    astral_desktop::commands::browser::browser_tab_set_bounds(app.clone(), tab.to_owned(), 5.0, 5.0, 300.0, 300.0, None).await.unwrap();
    let still = mcp.eval(tab, "String(performance.timeOrigin) + '|' + (innerWidth > 400)").await;
    check("#165 hide, hide_all and set_bounds from the canvas leave a detached page alone", still.contains(&origin) && still.contains("true"), &still);
    let r = mcp.call("activate_tab", json!({"tabId": tab})).await;
    check("#165 activate_tab on a detached tab raises its window", r["isError"] != true, &text(&r));

    astral_desktop::tabwin::attach(app, tab).await.expect("attach");
    tokio::time::sleep(Duration::from_millis(500)).await;
    check("#165 attach closes the window", app.get_window(&label).is_none(), &label);
    check("#165 …the page's webview is a child of the main window again", app.get_webview(&format!("astral-tab-{tab}")).is_some_and(|w| w.window().label() == "main"), "");
    let back = mcp.eval(tab, "String(performance.timeOrigin) + '|' + window.__e2eState + '|' + document.querySelector('#login-email').value").await;
    check("#165 attached back: same performance.timeOrigin and state (no reload)", back.contains(&origin) && back.contains("kept|half-typed"), &format!("{origin} -> {back}"));
    check("#165 list_tabs says main again", windows_of(mcp).await.get(tab).is_some_and(|w| w == "main"), "");
    let ev = detached_events.lock().unwrap().clone();
    check("#165 the canvas saw browser:detached then browser:attached", ev.iter().any(|(e, v)| e == "browser:detached" && v["tabId"] == tab) && ev.iter().any(|(e, v)| e == "browser:attached" && v["tabId"] == tab), &format!("{ev:?}"));
    let _ = browser_tab_close(app.clone(), tab.to_owned()).await;

    // ── two sessions of one client in one project each get their own window (#165) ──
    let shared_root = project(home, "shared-proj");
    let (mut c1, _c1) = Mcp::spawn(bridge, None, vec![shared_root.clone()]).await;
    let (mut c2, _c2) = Mcp::spawn(bridge, None, vec![shared_root]).await;
    c1.init_named("Carol Agent").await;
    c2.init_named("Carol Agent").await;
    let (r1, r2) = tokio::join!(c1.call("open_tab", json!({"url": format!("{base}/login")})), c2.call("open_tab", json!({"url": format!("{base}/article.html")})));
    let (t1, t2) = (tab_id_of(&r1), tab_id_of(&r2));
    let w = windows_of(mcp).await;
    let (w1, w2) = (w.get(&t1).cloned().unwrap_or_default(), w.get(&t2).cloned().unwrap_or_default());
    println!("      carol#1's tab {t1} in {w1}; carol#2's tab {t2} in {w2}");
    check("#165 two sessions with the same name and project get two different windows", r1["isError"] != true && r2["isError"] != true && w1.starts_with("astral-agentwin-carol-agent-shared-proj-") && w2.starts_with("astral-agentwin-carol-agent-shared-proj-") && w1 != w2, &format!("{w1} / {w2} / {} / {}", text(&r1), r2));
    let t = |l: &str| app.get_window(l).and_then(|w| w.title().ok()).unwrap_or_default();
    let mut titles = [t(&w1), t(&w2)];
    titles.sort();
    check("#165 …titled apart (\"(2)\" on the second)", titles == ["Carol Agent · shared-proj".to_owned(), "Carol Agent · shared-proj (2)".to_owned()], &format!("{titles:?}"));
    let again = c1.call("open_tab", json!({"url": format!("{base}/")})).await;
    let t1b = tab_id_of(&again);
    check("#165 a session's next tab goes to its own window, not the other's", windows_of(mcp).await.get(&t1b).is_some_and(|w| *w == w1), &text(&again));
    let r = c2.call("open_tab", json!({"url": format!("{base}/"), "window": w1})).await;
    check("#165 a session cannot open a tab in another session's window by id", r["isError"] == true && text(&r).contains("not one of your"), &text(&r));
    let r = c2.call("close_tab", json!({"tabId": t1})).await;
    check("#165 …nor close its tab", r["isError"] == true && text(&r).contains("belongs to another agent"), &text(&r));
    for id in [&t1, &t1b, &t2] {
        let _ = browser_tab_close(app.clone(), id.clone()).await;
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    check("#165 …and closing their tabs closes both windows", app.get_window(&w1).is_none() && app.get_window(&w2).is_none(), "");
    // An app serves at most four MCP sessions at once (server::MAX_SESSIONS): free these two for Alice and Bob.
    drop((c1, _c1, c2, _c2));
    tokio::time::sleep(Duration::from_millis(500)).await;

    // ── one window per agent, two clients at once ──
    let (alice_root, bob_root) = (project(home, "alice-proj"), project(home, "bob-proj"));
    let (mut alice, _a) = Mcp::spawn(bridge, None, vec![alice_root]).await;
    let (mut bob, _b) = Mcp::spawn(bridge, None, vec![bob_root]).await;
    alice.init_named("Alice Agent").await;
    bob.init_named("Bob Agent").await;
    let (ra, rb) = tokio::join!(alice.call("open_tab", json!({"url": format!("{base}/login")})), bob.call("open_tab", json!({"url": format!("{base}/article.html")})));
    let (ta, tb) = (tab_id_of(&ra), tab_id_of(&rb));
    check("#165 two clients open a tab at the same time", ra["isError"] != true && rb["isError"] != true && !ta.is_empty() && !tb.is_empty(), &format!("{} / {}", text(&ra), text(&rb)));
    let w = windows_of(mcp).await;
    let (wa, wb) = (w.get(&ta).cloned().unwrap_or_default(), w.get(&tb).cloned().unwrap_or_default());
    println!("      alice's tab {ta} in {wa}; bob's tab {tb} in {wb}");
    check("#165 each lands in a window named after it and its project", wa.starts_with("astral-agentwin-alice-agent-alice-proj-") && wb.starts_with("astral-agentwin-bob-agent-bob-proj-"), &format!("{wa} / {wb}"));
    let title = |label: &str| app.get_window(label).and_then(|w| w.title().ok()).unwrap_or_default();
    check("#165 the windows are titled \"<client> · <project>\"", title(&wa) == "Alice Agent · alice-proj" && title(&wb) == "Bob Agent · bob-proj", &format!("{} / {}", title(&wa), title(&wb)));
    check("#165 neither tab is on the canvas", app.get_webview(&format!("astral-tab-{ta}")).is_some_and(|w| w.window().label() == wa) && app.get_webview(&format!("astral-tab-{tb}")).is_some_and(|w| w.window().label() == wb), "");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let (sa, sb) = tokio::join!(alice.call("screenshot", json!({"tabId": ta})), bob.call("screenshot", json!({"tabId": tb})));
    check("#165 both take a screenshot in parallel", sa["isError"] != true && sb["isError"] != true && png_len(&sa) > 2000 && png_len(&sb) > 2000, &format!("{} / {}", text(&sa), text(&sb)));
    check("#165 …and they are different pictures", sa["content"] != sb["content"], "");
    let (pa, pb) = tokio::join!(alice.eval(&ta, "location.pathname"), bob.eval(&tb, "location.pathname"));
    check("#165 each drives its own page", pa.contains("/login") && pb.contains("/article.html"), &format!("{pa} / {pb}"));

    // ── a tab belongs to the agent that opened it (#165) ──
    check("#165 open_tab says which window the tab opened in", body(&ra)["window"] == wa.as_str(), &text(&ra));
    let own = |l: &Value, id: &str| l["tabs"].as_array().and_then(|a| a.iter().find(|t| t["id"] == id)).cloned().unwrap_or(Value::Null);
    let (la, lb) = (body(&alice.call("list_tabs", json!({})).await), body(&bob.call("list_tabs", json!({})).await));
    check("#165 list_tabs: mine is true for the opener's tab and false for the other's", own(&la, &ta)["mine"] == true && own(&la, &tb)["mine"] == false && own(&lb, &ta)["mine"] == false && own(&lb, &tb)["mine"] == true, &format!("{la} / {lb}"));
    check("#165 list_tabs names the other agent as owner and withholds its URL", own(&lb, &ta)["owner"] == "Alice Agent" && own(&lb, &ta)["url"] == "" && own(&la, &ta).get("owner").is_none(), &lb.to_string());
    let mut refused_all = true;
    let mut detail = String::new();
    for (tool, extra) in [
        ("navigate", json!({"url": format!("{base}/")})),
        ("reload", json!({})),
        ("click", json!({"ref": "e1"})),
        ("press_key", json!({"key": "Enter"})),
        ("scroll", json!({"direction": "down"})),
        ("evaluate", json!({"expression": "document.title"})),
        ("activate_tab", json!({})),
        ("close_tab", json!({})),
        ("snapshot", json!({})),
        ("read_page", json!({})),
        ("screenshot", json!({})),
        ("network_requests", json!({})),
        ("console_messages", json!({})),
        ("streams_list", json!({})),
    ] {
        let mut a = extra;
        a["tabId"] = json!(ta);
        let r = bob.call(tool, a).await;
        let t = text(&r);
        if !(r["isError"] == true && t.contains("belongs to another agent (Alice Agent)") && t.contains("open_tab")) {
            refused_all = false;
            detail = format!("{tool}: {t}");
            break;
        }
    }
    check("#165 another agent is refused on every acting and reading tool, naming the owner", refused_all, &detail);
    let still = alice.eval(&ta, "location.pathname").await;
    check("#165 …and the owner's page was not touched", still.contains("/login") && app.get_webview(&format!("astral-tab-{ta}")).is_some(), &still);
    let r = bob.call("batch", json!({"tabId": ta, "steps": [{"tool": "snapshot"}]})).await;
    check("#165 a batch cannot get around it", r["isError"] == true && text(&r).contains("belongs to another agent"), &text(&r));
    let r = bob.call("run_script", json!({"tabId": ta, "code": "return await astral.snapshot({})"})).await;
    check("#165 neither can run_script", text(&r).contains("belongs to another agent"), &text(&r));
    let r = alice.call("snapshot", json!({"tabId": ta})).await;
    check("#165 the owner still reads and drives its tab", r["isError"] != true, &text(&r));
    // The person's tabs are as before: the person opens one and shares it, both agents use it.
    let person_tab = "panel-person-e2e";
    browser_tab_open(app.clone(), person_tab.to_owned(), Some(format!("{base}/login")), 0.0, 40.0, 800.0, 600.0, None).await.expect("the person's panel");
    astral_desktop::devmcp::set_shared_for_test(person_tab, true).expect("share");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let (ra1, rb1) = (alice.call("snapshot", json!({"tabId": person_tab})).await, bob.call("navigate", json!({"tabId": person_tab, "url": format!("{base}/login")})).await);
    check("#165 a tab the person opened and shared stays usable by every agent", ra1["isError"] != true && rb1["isError"] != true, &format!("{} / {}", text(&ra1), text(&rb1)));
    let lp = body(&bob.call("list_tabs", json!({})).await);
    check("#165 …it has no owner and is not anyone's", own(&lp, person_tab)["mine"] == false && own(&lp, person_tab).get("owner").is_none(), &lp.to_string());
    let _ = browser_tab_close(app.clone(), person_tab.to_owned()).await;
    // The person shares Alice's tab explicitly: Bob may read it, still cannot drive it.
    astral_desktop::devmcp::set_tab_shared(&ta, true).expect("the person shares the tab");
    let r = bob.call("snapshot", json!({"tabId": ta})).await;
    check("#165 a tab the person shared explicitly is readable by another agent", r["isError"] != true, &text(&r));
    let r = bob.call("click", json!({"tabId": ta, "ref": "e1"})).await;
    check("#165 …but still not drivable", r["isError"] == true && text(&r).contains("belongs to another agent"), &text(&r));
    let r = bob.call("navigate", json!({"tabId": ta, "url": format!("{base}/")})).await;
    check("#165 …navigate included", r["isError"] == true && text(&r).contains("belongs to another agent"), &text(&r));

    // The same client again: same window, a second tab, one visible at a time.
    let r2 = alice.call("open_tab", json!({"url": format!("{base}/")})).await;
    let ta2 = tab_id_of(&r2);
    check("#165 the same client's next tab goes to the same window", windows_of(mcp).await.get(&ta2).is_some_and(|w| *w == wa), &text(&r2));
    let listed = body(&mcp.call("list_tabs", json!({})).await);
    let active_of = |id: &str| listed["tabs"].as_array().and_then(|a| a.iter().find(|t| t["id"] == id)).map(|t| t["active"] == true);
    check("#165 only the newest of its tabs is visible", active_of(&ta2) == Some(true) && active_of(&ta) == Some(false), &listed.to_string());
    let r = alice.call("activate_tab", json!({"tabId": ta})).await;
    let listed = body(&mcp.call("list_tabs", json!({})).await);
    let active_of = |id: &str| listed["tabs"].as_array().and_then(|a| a.iter().find(|t| t["id"] == id)).map(|t| t["active"] == true);
    check("#165 activate_tab shows the other tab of that window", r["isError"] != true && active_of(&ta) == Some(true) && active_of(&ta2) == Some(false), &listed.to_string());
    let shot = alice.call("screenshot", json!({"tabId": ta})).await;
    check("#165 …and the activated tab can be photographed", shot["isError"] != true && png_len(&shot) > 2000, &text(&shot));

    // window and profile.
    let r = alice.call("open_tab", json!({"url": format!("{base}/"), "window": "new", "profile": "ephemeral"})).await;
    let tn = tab_id_of(&r);
    let wn = windows_of(mcp).await.get(&tn).cloned().unwrap_or_default();
    check("#165 window: \"new\" opens another window of that agent", r["isError"] != true && wn.starts_with("astral-agentwin-alice-agent-alice-proj-") && wn != wa, &format!("{} / {wn}", text(&r)));
    let b = body(&mcp.call("list_tabs", json!({})).await);
    let profile = b["tabs"].as_array().and_then(|a| a.iter().find(|t| t["id"] == tn.as_str())).map(|t| t["profile"]["kind"].clone());
    check("#165 profile: \"ephemeral\" is honoured", profile == Some(json!("ephemeral")), &b.to_string());
    let r = alice.call("open_tab", json!({"url": format!("{base}/"), "window": wa})).await;
    let tj = tab_id_of(&r);
    check("#165 window: <id> opens in that existing window of the caller", windows_of(mcp).await.get(&tj).is_some_and(|w| *w == wa), &text(&r));
    let r = bob.call("open_tab", json!({"url": format!("{base}/"), "window": wa})).await;
    check("#165 window: <id> of another agent's window is refused", r["isError"] == true && windows_of(mcp).await.values().filter(|w| **w == wa).count() == 3, &text(&r));
    let r = bob.call("open_tab", json!({"url": format!("{base}/"), "window": "astral-agentwin-nobody"})).await;
    check("#165 an unknown window id is refused", r["isError"] == true, &text(&r));
    let r = bob.call("open_tab", json!({"url": format!("{base}/"), "window": "main"})).await;
    let tm = tab_id_of(&r);
    check("#165 window: \"main\" opens on the canvas", r["isError"] != true && windows_of(mcp).await.get(&tm).is_some_and(|w| w == "main"), &text(&r));

    // Closing a window's last tab closes the window; the user closing a window closes its tabs.
    let r = bob.call("close_tab", json!({"tabId": tb})).await;
    tokio::time::sleep(Duration::from_millis(400)).await;
    check("#165 closing the last tab of an agent window closes the window", r["isError"] != true && app.get_window(&wb).is_none(), &format!("{} / {:?}", text(&r), app.get_window(&wb).map(|w| w.label().to_owned())));
    check("#165 …and the other agent's window is untouched", app.get_window(&wa).is_some() && windows_of(mcp).await.contains_key(&ta), "");

    // Stop / Developer mode off: the windows stay.
    let mut off = windows_settings();
    off.enabled = false;
    astral_desktop::devmcp::apply_settings(off).await.expect("apply_settings");
    check("#165 with Developer mode off the agent windows stay open", app.get_window(&wa).is_some(), "");
    astral_desktop::devmcp::apply_settings(windows_settings()).await.expect("apply_settings");

    for id in [&ta, &ta2, &tn, &tj, &tm] {
        let _ = browser_tab_close(app.clone(), id.clone()).await;
    }
    tokio::time::sleep(Duration::from_millis(400)).await;
    check("#165 every agent window is gone with its tabs", app.windows().keys().all(|l| !l.starts_with("astral-agentwin-")), &format!("{:?}", app.windows().keys().collect::<Vec<_>>()));
}

/// Windows has no Unix socket to proxy: the reconnect check is skipped there.
#[cfg(not(unix))]
async fn reconnect_check(_bridge: &str, _dev_dir: &Path, _base: &str) {
    println!("SKIP reconnect check: needs a Unix socket (not verified on Windows)");
}

/// A proxy the example can cut stands between a second bridge and the app.
#[cfg(unix)]
async fn reconnect_check(bridge: &str, dev_dir: &Path, base: &str) {
    use std::os::unix::fs::{DirBuilderExt as _, PermissionsExt as _};
    let proxy_dir = dev_dir.parent().expect("dev dir has a parent").join("px");
    let _ = std::fs::remove_dir_all(&proxy_dir);
    std::fs::DirBuilder::new().mode(0o700).create(&proxy_dir).unwrap();
    let token = std::fs::read_to_string(dev_dir.join("token")).unwrap();
    std::fs::write(proxy_dir.join("token"), &token).unwrap();
    std::fs::set_permissions(proxy_dir.join("token"), std::fs::Permissions::from_mode(0o600)).unwrap();
    let listener = tokio::net::UnixListener::bind(proxy_dir.join("mcp.sock")).unwrap();
    std::fs::set_permissions(proxy_dir.join("mcp.sock"), std::fs::Permissions::from_mode(0o600)).unwrap();
    let real = dev_dir.join("mcp.sock");
    let live: Arc<Mutex<Vec<tokio::task::AbortHandle>>> = Arc::default();
    let live_in = Arc::clone(&live);
    tokio::spawn(async move {
        while let Ok((mut down, _)) = listener.accept().await {
            let real = real.clone();
            let h = tokio::spawn(async move {
                if let Ok(mut up) = tokio::net::UnixStream::connect(real).await {
                    let _ = tokio::io::copy_bidirectional(&mut down, &mut up).await;
                }
            });
            live_in.lock().unwrap().push(h.abort_handle());
        }
    });

    let (mut mcp, _child) = Mcp::spawn(bridge, Some(&proxy_dir), vec![]).await;
    let init = mcp.init().await;
    check("#148 a second bridge connects to the app through the proxy", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    let tabs = mcp.call("list_tabs", json!({})).await;
    check("#148 it answers before the drop", tabs["isError"] != true && !text(&tabs).is_empty(), &tabs.to_string());
    // A tab it opens before the drop is still its own after the reconnect (#165): ownership
    // follows the bridge process, not the connection.
    let opened = mcp.call("open_tab", json!({"url": format!("{base}/"), "window": "main"})).await;
    let kept = tab_id_of(&opened);
    check("#165 the proxied bridge opens a tab", opened["isError"] != true && !kept.is_empty(), &text(&opened));
    let (mut other, _o) = Mcp::spawn(bridge, None, vec![]).await;
    other.init_named("another client").await;
    let r = other.call("click", json!({"tabId": kept, "ref": "e1"})).await;
    check("#165 another client is refused on it", r["isError"] == true && text(&r).contains("belongs to another agent"), &text(&r));
    let cut: Vec<_> = live.lock().unwrap().drain(..).collect();
    for h in &cut {
        h.abort();
    }
    println!("      cut {} app connection(s)", cut.len());
    let mut answered = false;
    let mut last = Value::Null;
    for attempt in 1..=20 {
        let r = mcp.request("tools/call", json!({"name": "list_tabs", "arguments": {}})).await;
        if r["error"].is_null() && r["result"]["isError"] != true && !text(&r["result"]).is_empty() {
            answered = true;
            println!("      answered again on attempt {attempt}");
            break;
        }
        last = r;
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    check("#148 the bridge answers again after the app connection dropped", answered, &last.to_string());
    let r = mcp.call("snapshot", json!({"tabId": kept})).await;
    check("#165 after the reconnect (a new session) the same bridge still owns its tab", r["isError"] != true, &text(&r));
    let r = other.call("snapshot", json!({"tabId": kept})).await;
    check("#165 …and the other client is still refused", r["isError"] == true && text(&r).contains("belongs to another agent"), &text(&r));
    let r = mcp.call("close_tab", json!({"tabId": kept})).await;
    // The last open tab is never closed whoever asks, so only ownership is judged.
    check("#165 the owner is not refused when it closes it after the reconnect", !text(&r).contains("belongs to another agent"), &text(&r));
    println!("      last error while away: {}", if last.is_null() { "none (answered at once)".to_owned() } else { last.to_string() });
}

fn stream_settings(send: bool) -> astral_mcp::policy::Settings {
    serde_json::from_value(json!({
        "enabled": true, "scope": "shared",
        "agentWindows": false, "groups": {"evaluate": true, "script": true, "tests": true, "streamSend": send}
    }))
    .expect("settings")
}

/// POST `{text}` to DevLab's `/api/streams/push` (every open WebSocket and SSE client gets it).
async fn devlab_push(base: &str, text: &str) {
    use tokio::io::AsyncReadExt as _;
    let host = base.trim_start_matches("http://").trim_end_matches('/').to_owned();
    let body = json!({ "text": text }).to_string();
    let mut sock = tokio::net::TcpStream::connect(&host).await.expect("DevLab");
    let req = format!("POST /api/streams/push HTTP/1.1\r\nHost: {host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
    sock.write_all(req.as_bytes()).await.unwrap();
    let mut out = String::new();
    let _ = sock.read_to_string(&mut out).await;
    assert!(out.contains("200 OK"), "push: {out}");
}

/// How many `/api/streams/open` responses DevLab still has open.
async fn devlab_open_fetches(base: &str) -> i64 {
    use tokio::io::AsyncReadExt as _;
    let host = base.trim_start_matches("http://").trim_end_matches('/').to_owned();
    let mut sock = tokio::net::TcpStream::connect(&host).await.expect("DevLab");
    let req = format!("GET /api/streams/state HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    sock.write_all(req.as_bytes()).await.unwrap();
    let mut out = String::new();
    let _ = sock.read_to_string(&mut out).await;
    let json = out.split("\r\n\r\n").nth(1).unwrap_or("{}");
    serde_json::from_str::<Value>(json.trim()).ok().and_then(|v| v["openFetches"].as_i64()).unwrap_or(-1)
}

/// The saved test of #161: reads the three kinds of stream, sends on the socket, waits for the echo.
const STREAMS_TEST: &str = r#"return await astral.test('Streams are read and sent on', async () => {
  await astral.step('Open the streams page', () => astral.navigate({url: astral.url('/streams.html')}));
  let ws;
  await astral.step('The WebSocket greets the page', async () => {
    ws = (await astral.streams.list()).streams.find((s) => s.kind === 'websocket');
    if (!ws) throw new Error('no WebSocket was recorded');
    await astral.expect.stream({jsonPath: '$.event', equals: 'welcome'}, {streamId: ws.id});
  });
  await astral.step('The event stream says hello', async () => {
    await astral.expect.stream({text: 'sse-hello'}, {timeoutMs: 8000});
  });
  await astral.step('A streamed fetch delivers its last line', async () => {
    await astral.click({locator: {role: 'button', name: 'Start the stream'}});
    await astral.expect.stream({jsonPath: '$.done', equals: true}, {timeoutMs: 8000});
  });
  await astral.step('Send a ping and read the echo', async () => {
    await astral.streams.send({streamId: ws.id, data: '{"cmd":"ping"}'});
    await astral.expect.stream({jsonPath: '$.echo.cmd', equals: 'ping'}, {streamId: ws.id});
  });
});"#;

/// #161: stream tools against DevLab's /streams.html, in a real tab.
#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn streams(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str, root: &Path) {
    let notices: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = Arc::clone(&notices);
    app.listen_any(astral_desktop::devmcp::EVENT_STREAM_SEND, move |e| {
        if let Ok(v) = serde_json::from_str::<Value>(e.payload()) {
            sink.lock().unwrap().push(v);
        }
    });
    astral_desktop::devmcp::apply_settings(stream_settings(false)).await.expect("apply_settings");
    let list = mcp.request("tools/list", json!({})).await.to_string();
    check("#161 the read tools are listed and stream_send is not (group off)", ["streams_list", "stream_messages", "stream_wait"].iter().all(|t| list.contains(&format!("\"{t}\""))) && !list.contains("\"stream_send\""), "");

    let r = mcp.call("open_tab", json!({"url": format!("{base}/streams.html")})).await;
    let tab = tab_id_of(&r);
    check("#161 open_tab opens /streams.html", r["isError"] != true && !tab.is_empty(), &text(&r));
    // The WebSocket and the EventSource open as the page loads; the fetch on a click.
    let find = |v: &Value, kind: &str| v["streams"].as_array().and_then(|a| a.iter().find(|s| s["kind"] == kind)).cloned();
    let mut listed = Value::Null;
    for _ in 0..40 {
        listed = body(&mcp.call("streams_list", json!({"tabId": tab})).await);
        if find(&listed, "websocket").is_some_and(|s| s["state"] == "open") && find(&listed, "eventsource").is_some_and(|s| s["state"] == "open") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let (ws, es) = (find(&listed, "websocket").unwrap_or(Value::Null), find(&listed, "eventsource").unwrap_or(Value::Null));
    check("#161 streams_list shows an open WebSocket (url, protocol, canSend)", ws["url"].as_str().is_some_and(|u| u.ends_with("/ws")) && ws["protocols"] == json!(["devlab.v1"]) && ws["protocol"] == "devlab.v1" && ws["canSend"] == true, &listed.to_string());
    check("#161 …and an open EventSource that cannot be sent on", es["url"].as_str().is_some_and(|u| u.ends_with("/api/streams/sse")) && es["canSend"] == false, &listed.to_string());
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"role": "button", "name": "Start the stream"}})).await;
    check("#161 the page starts its streamed fetch", c["isError"] != true, &text(&c));
    let mut fx = Value::Null;
    for _ in 0..40 {
        listed = body(&mcp.call("streams_list", json!({"tabId": tab})).await);
        fx = find(&listed, "fetch").unwrap_or(Value::Null);
        if fx["state"] == "closed" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    check("#161 …and streams_list shows it, NDJSON, ended after three chunks", fx["contentType"].as_str().is_some_and(|t| t.contains("ndjson")) && fx["state"] == "closed" && fx["received"].as_u64().unwrap_or(0) >= 3, &listed.to_string());
    let (ws_id, es_id, fx_id) = (ws["id"].as_str().unwrap_or_default().to_owned(), es["id"].as_str().unwrap_or_default().to_owned(), fx["id"].as_str().unwrap_or_default().to_owned());

    // Messages, both ways, redacted.
    let m = text(&mcp.call("stream_messages", json!({"tabId": tab, "streamId": ws_id})).await);
    check("#161 the WebSocket's welcome is there, as an incoming text message", m.contains("welcome") && m.contains(" in text"), &m);
    let m = text(&mcp.call("stream_messages", json!({"tabId": tab, "streamId": es_id})).await);
    check("#161 the EventSource has its hello and the named price event", m.contains("sse-hello") && m.contains("event=price") && m.contains("ACME"), &m);
    let m = text(&mcp.call("stream_messages", json!({"tabId": tab, "streamId": fx_id})).await);
    check("#161 the streamed fetch has each chunk, and the token in it is redacted", m.contains("\"seq\":1") && m.contains("\"seq\":3") && !m.contains("ndjson-secret-token"), &m);
    println!("      fetch chunks:\n{}", m.lines().filter(|l| l.contains("chunk")).map(|l| format!("        {l}")).collect::<Vec<_>>().join("\n"));

    // The page cancels its own reader: the tap must let go of the connection too.
    let before = devlab_open_fetches(base).await;
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"role": "button", "name": "Open a stream that never ends"}})).await;
    check("#161 the page opens a stream that never ends", c["isError"] != true, &text(&c));
    tokio::time::sleep(Duration::from_millis(800)).await;
    let held = devlab_open_fetches(base).await;
    check("#161 an open streamed fetch is held while the page reads it", held == before + 1, &format!("before {before}, held {held}"));
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"role": "button", "name": "Cancel its reader"}})).await;
    check("#161 the page cancels its own reader", c["isError"] != true, &text(&c));
    let mut after = held;
    for _ in 0..20 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        after = devlab_open_fetches(base).await;
        if after == before {
            break;
        }
    }
    let diag = text(&mcp.call("streams_list", json!({"tabId": tab})).await);
    check("#161 …and the connection is released when the page cancels its reader (the tap does not keep it open)", after == before, &format!("before {before}, after {after}\n{diag}"));

    // A message pushed by the server while the agent waits.
    let b = base.to_owned();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(600)).await;
        devlab_push(&b, r#"{"event":"pushed","n":1,"token":"FAKE-TOKEN-FOR-REDACTION-TEST"}"#).await;
    });
    let w = body(&mcp.call("stream_wait", json!({"tabId": tab, "streamId": ws_id, "match": {"jsonPath": "$.event", "equals": "pushed"}, "timeoutMs": 8000})).await);
    check("#161 stream_wait finds the pushed message (redacted) after it was sent", w["matched"] == true && w["waitedMs"].as_u64().unwrap_or(0) >= 300 && w["message"]["data"].as_str().is_some_and(|d| d.contains("pushed") && !d.contains("FAKE-TOKEN-FOR")), &w.to_string());
    let w = body(&mcp.call("stream_wait", json!({"tabId": tab, "match": {"text": "never-sent"}, "timeoutMs": 500})).await);
    check("#161 a wait that finds nothing says matched: false, not an error", w["matched"] == false && w["checked"].as_u64().unwrap_or(0) > 0, &w.to_string());

    // stream_send: off, then on.
    let r = mcp.call("stream_send", json!({"tabId": tab, "streamId": ws_id, "data": "{\"cmd\":\"ping\"}"})).await;
    check("#161 stream_send with the group off is refused", r["isError"] == true && text(&r).contains("turned off"), &text(&r));
    let out = text(&mcp.call("stream_messages", json!({"tabId": tab, "streamId": ws_id, "direction": "out"})).await);
    check("#161 …and nothing went out", out.contains("(no messages") || !out.contains("ping"), &out);
    astral_desktop::devmcp::apply_settings(stream_settings(true)).await.expect("apply_settings");
    let r = mcp.call("stream_send", json!({"tabId": tab, "streamId": ws_id, "data": "{\"cmd\":\"ping\",\"password\":\"hunter2hunter2\"}"})).await;
    check("#161 stream_send with the group on sends", r["isError"] != true && body(&r)["sent"] == true && body(&r)["initiator"] == "agent", &text(&r));
    let w = body(&mcp.call("stream_wait", json!({"tabId": tab, "streamId": ws_id, "match": {"jsonPath": "$.echo.cmd", "equals": "ping"}, "timeoutMs": 5000})).await);
    check("#161 the server's echo of it comes back", w["matched"] == true, &w.to_string());
    let page_saw = mcp.eval(&tab, "document.getElementById('ws-log').textContent").await;
    check("#161 the page's own handler saw the echo like any message", page_saw.contains("echo") && page_saw.contains("ping"), &page_saw);
    // The page sends too: its own message is marked page.
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"role": "button", "name": "Send"}})).await;
    check("#161 the person's own Send button works", c["isError"] != true, &text(&c));
    tokio::time::sleep(Duration::from_millis(300)).await;
    let script = "return (await astral.streams.messages({tabId: '".to_owned() + &tab + "', streamId: '" + &ws_id + "', direction: 'out'})).messages.map((m) => m.initiator + ':' + m.data);";
    let r = mcp.call("run_script", json!({"code": script})).await;
    let initiators = body(&r)["result"].clone();
    check("#161 the message list marks who sent: agent first, then page", initiators.as_array().is_some_and(|a| a.len() == 2 && a[0].as_str().unwrap_or_default().starts_with("agent:") && a[1].as_str().unwrap_or_default().starts_with("page:")), &initiators.to_string());
    check("#161 …and a password in what the agent sent is redacted in the list", !initiators.to_string().contains("hunter2"), &initiators.to_string());
    tokio::time::sleep(Duration::from_millis(300)).await;
    let seen = notices.lock().unwrap().clone();
    check(
        "#161 the devmcp:stream-send notice names the tab, the socket, the kind and the size (once, for the agent's send only)",
        seen.len() == 1 && seen[0]["tabId"] == tab.as_str() && seen[0]["streamId"] == ws_id.as_str() && seen[0]["kind"] == "text" && seen[0]["size"].as_u64().is_some_and(|n| n > 10) && seen[0]["origin"] == base && !seen[0].to_string().contains("hunter2"),
        &format!("{seen:?}"),
    );
    println!("      notice: {}", seen.first().cloned().unwrap_or(Value::Null));
    let data = dirs::data_dir().expect("a data directory under HOME").join("astral");
    let audit = std::fs::read_to_string(data.join("devmcp-audit.log")).unwrap_or_default();
    check("#161 the audit log has the send", audit.lines().any(|l| l.contains("stream_send") && l.contains("\"ok\":true")), &audit);

    // Refusals.
    for (what, id, why) in [("an EventSource", es_id.clone(), "one-way"), ("a streamed fetch", fx_id.clone(), "one-way"), ("an unknown stream", "ws9-zzzz".to_owned(), "no such stream")] {
        let r = mcp.call("stream_send", json!({"tabId": tab, "streamId": id, "data": "x"})).await;
        check(&format!("#161 stream_send refuses {what}"), r["isError"] == true && text(&r).contains(why), &text(&r));
    }
    let config = root.join(".astral/config.json");
    let original = std::fs::read_to_string(&config).unwrap_or_default();
    std::fs::write(&config, json!({"project": "upload-e2e", "envs": {"local": {"baseUrl": base, "protected": true}}, "defaultEnv": "local"}).to_string()).unwrap();
    let r = mcp.call("stream_send", json!({"tabId": tab, "streamId": ws_id, "data": "x"})).await;
    std::fs::write(&config, &original).unwrap();
    check("#161 stream_send is refused on a protected env", r["isError"] == true && text(&r).contains("protected env"), &text(&r));
    let c = mcp.call("click", json!({"tabId": tab, "locator": {"role": "button", "name": "Close"}})).await;
    check("#161 the page closes its socket", c["isError"] != true, &text(&c));
    tokio::time::sleep(Duration::from_millis(500)).await;
    let r = mcp.call("stream_send", json!({"tabId": tab, "streamId": ws_id, "data": "x"})).await;
    check("#161 stream_send on a closed socket is refused", r["isError"] == true && text(&r).contains("not open"), &text(&r));
    let closed = text(&mcp.call("stream_messages", json!({"tabId": tab, "streamId": ws_id, "since": 0, "limit": 500})).await);
    check("#161 the close is in the list with its code and reason", closed.contains("meta close code=1005") || closed.contains("meta close code=1000"), &closed);

    // A saved test with stream assertions and an agent send, in the app.
    let saved = mcp.call("test_save", json!({"name": "Streams are read and sent on", "script": STREAMS_TEST, "replace": true})).await;
    let id = serde_json::from_str::<Value>(&text(&saved)).ok().and_then(|v| v["id"].as_str().map(str::to_owned)).unwrap_or_default();
    check("#161 test_save", !id.is_empty(), &text(&saved));
    let r = mcp.call("test_run", json!({"id": id, "tabId": tab, "timeoutMs": 90_000})).await;
    let run = body(&r)["testRuns"][0].clone();
    check("#161 the saved test with stream assertions passes in the app", run["status"] == "passed", &text(&r));
    let dir = PathBuf::from(run["dir"].as_str().unwrap_or_default());
    let report: Value = serde_json::from_slice(&std::fs::read(dir.join("report.json")).unwrap_or_default()).unwrap_or(Value::Null);
    let steps = report["steps"].as_array().cloned().unwrap_or_default();
    let assertions: Vec<Value> = steps.iter().flat_map(|s| s["assertions"].as_array().cloned().unwrap_or_default()).collect();
    let actions: Vec<Value> = steps.iter().flat_map(|s| s["actions"].as_array().cloned().unwrap_or_default()).collect();
    check("#161 the report records four stream assertions, all passed", assertions.iter().filter(|a| a["kind"] == "stream" && a["pass"] == true).count() == 4, &format!("{assertions:?}"));
    let send = actions.iter().find(|a| a["tool"] == "stream_send").cloned().unwrap_or(Value::Null);
    check("#161 …and the agent's send as an action, marked initiator agent", send["detail"].as_str().is_some_and(|d| d.contains("initiator agent") && d.contains("ping")) && send["ok"] == true, &send.to_string());
    println!("      report: {}", dir.join("report.html").display());
    // The same test with the group off fails at the send, and says why.
    astral_desktop::devmcp::apply_settings(stream_settings(false)).await.expect("apply_settings");
    let r = mcp.call("test_run", json!({"id": id, "tabId": tab, "timeoutMs": 90_000})).await;
    let run = body(&r)["testRuns"][0].clone();
    check("#161 with the group off the same test fails", run["status"] == "failed", &text(&r));
    let report: Value = serde_json::from_slice(&std::fs::read(PathBuf::from(run["dir"].as_str().unwrap_or_default()).join("report.json")).unwrap_or_default()).unwrap_or(Value::Null);
    check("#161 …at the send, with the group named", report.to_string().contains("stream_send") && report.to_string().contains("turned off"), &report.to_string());
    let _ = mcp.call("close_tab", json!({"tabId": tab, "force": true})).await;
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    if routing_disabled() {
        astral_desktop::commands::browser_layers::disable_hit_routing_for_examples();
    }
    let home = PathBuf::from(std::env::var("HOME").expect("HOME"));
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","agentWindows":false,"groups":{"evaluate":true,"script":true,"tests":true}}"#).unwrap();

    tauri::Builder::default()
        .setup(move |app| {
            // A window a previous run left detached (#165): written before `init` reads it.
            std::fs::write(
                dirs::data_dir().expect("a data directory under HOME").join("astral").join("tabwin.json"),
                json!({"version": 1, "windows": [{"tabId": "panel-restore-e2e", "windowLabel": "astral-tabwin-7", "title": "Restored", "x": 120.0, "y": 120.0, "w": 900.0, "h": 640.0}]}).to_string(),
            )
            .unwrap();
            astral_desktop::tabwin::init(app.handle());
            astral_desktop::devmcp::init(app.handle());
            // Stand in for the UI: open the tab an agent asked for.
            let h = app.handle().clone();
            app.handle().listen_any(astral_desktop::devmcp::EVENT_OPEN_TAB_REQUEST, move |e| {
                let Ok(v) = serde_json::from_str::<Value>(e.payload()) else { return };
                let (Some(tab), Some(url)) = (v["tabId"].as_str().map(str::to_owned), v["url"].as_str().map(str::to_owned)) else { return };
                let h = h.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = astral_desktop::commands::browser::browser_tab_open(h, tab, Some(url), 0.0, 40.0, 1000.0, 760.0, None).await {
                        println!("      (tab open failed: {err})");
                    }
                });
            });
            // Stand in for the canvas: activate_tab puts that panel in front (every
            // other browser panel is parked), close_tab closes it.
            let h = app.handle().clone();
            app.handle().listen_any(astral_desktop::devmcp::EVENT_ACTIVATE_TAB, move |e| {
                let Ok(v) = serde_json::from_str::<Value>(e.payload()) else { return };
                let Some(tab) = v["tabId"].as_str().map(str::to_owned) else { return };
                let h = h.clone();
                tauri::async_runtime::spawn(async move {
                    use tauri::Manager as _;
                    for (label, _) in h.webviews() {
                        let Some(id) = label.strip_prefix("astral-tab-").map(str::to_owned) else { continue };
                        if id == tab {
                            let _ = astral_desktop::commands::browser::browser_tab_set_bounds(h.clone(), id, 0.0, 40.0, 1000.0, 760.0, None).await;
                        } else {
                            let _ = astral_desktop::commands::browser::browser_tab_hide(h.clone(), id).await;
                        }
                    }
                });
            });
            let h = app.handle().clone();
            app.handle().listen_any(astral_desktop::devmcp::EVENT_CLOSE_TAB, move |e| {
                let Ok(v) = serde_json::from_str::<Value>(e.payload()) else { return };
                let Some(tab) = v["tabId"].as_str().map(str::to_owned) else { return };
                let h = h.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = astral_desktop::commands::browser::browser_tab_close(h, tab).await;
                });
            });
            let (h, home) = (app.handle().clone(), home.clone());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h, home).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(420)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
