//! End to end (#160): the real `astrald` binary under a temporary `HOME`, the
//! real bridge with Astral absent, a DevLab saved test run in headless Chrome,
//! then `kill -9` of the service and a relaunch (as launchd / systemd would)
//! that the bridge uses for the next call.
//!
//! Skipped unless `ASTRALD_E2E_DEVLAB_URL` names a running DevLab:
//!
//! ```sh
//! node tools/devlab/server.mjs --port 4572 &
//! ASTRALD_E2E_DEVLAB_URL=http://127.0.0.1:4572 ASTRAL_TEST_DEVLAB_DEMO_PASSWORD='Demo1234!' \
//!   cargo test -p astrald --test devlab_e2e -- --nocapture
//! ```
//!
//! Needs Chrome or Chromium on the machine. Only the child process gets the
//! temporary `HOME`; nothing is written to the real data directory, keychain
//! or `~/Library/LaunchAgents` (no supervisor is installed: the test plays it).

#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::time::{Duration, Instant};

use astral_mcp::bridge::{self, Backoff};
use astral_mcp::daemon;
use astral_mcp::transport::{self, DevPaths};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};

struct Client {
    to_bridge: tokio::io::DuplexStream,
    from_bridge: Lines<BufReader<tokio::io::DuplexStream>>,
    project: PathBuf,
}

impl Client {
    async fn send(&mut self, v: Value) {
        self.to_bridge.write_all(format!("{v}\n").as_bytes()).await.unwrap();
    }

    /// The answer to `id`, answering the service's `roots/list` on the way.
    async fn answer(&mut self, id: i64, limit: Duration) -> Value {
        let deadline = Instant::now() + limit;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let line = tokio::time::timeout(left, self.from_bridge.next_line()).await.expect("an answer in time").unwrap().expect("stdout open");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["method"] == "roots/list" {
                let uri = format!("file://{}", self.project.display());
                self.send(json!({"jsonrpc":"2.0","id":v["id"],"result":{"roots":[{"uri":uri,"name":"proj"}]}})).await;
                continue;
            }
            if v.get("method").is_none() && v["id"] == id {
                return v;
            }
        }
    }

    async fn call(&mut self, id: i64, tool: &str, args: Value, limit: Duration) -> Value {
        self.send(json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":tool,"arguments":args}})).await;
        self.answer(id, limit).await
    }
}

fn text_of(r: &Value) -> String {
    r["result"]["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_else(|| r.to_string())
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap() {
        let e = e.unwrap();
        let p = to.join(e.file_name());
        if e.file_type().unwrap().is_dir() {
            copy_dir(&e.path(), &p);
        } else {
            std::fs::copy(e.path(), p).unwrap();
        }
    }
}

/// The child's app data folder for `home` (what `dirs::data_dir` gives it).
fn data_dir(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support").join("astral")
    } else {
        home.join(".local").join("share").join("astral")
    }
}

/// Kills the service if the test ends early (a panic), so no `astrald` is left behind.
struct Service(Child);

impl Drop for Service {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn spawn_service(home: &Path, dev: &DevPaths) -> Service {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_astrald"));
    cmd.args(["--dir", &dev.dir.display().to_string(), "--idle-secs", "600"])
        .env("HOME", home)
        .env("XDG_DATA_HOME", home.join(".local").join("share"))
        .env("XDG_CONFIG_HOME", home.join(".config"))
        .env_remove("ASTRAL_DEV_DIR");
    if let Ok(pw) = std::env::var("ASTRAL_TEST_DEVLAB_DEMO_PASSWORD") {
        cmd.env("ASTRAL_TEST_DEVLAB_DEMO_PASSWORD", pw);
    }
    // stdout/stderr not inherited: a leftover child must not hold the test's output open.
    cmd.stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    let child = Service(cmd.spawn().expect("astrald starts"));
    let sock = daemon::daemon_paths(dev).socket;
    let t0 = Instant::now();
    while !sock.exists() {
        assert!(t0.elapsed() < Duration::from_secs(10), "astrald did not bind {}", sock.display());
        std::thread::sleep(Duration::from_millis(20));
    }
    child
}

#[tokio::test]
async fn a_saved_test_runs_in_the_background_service_and_survives_kill_9() {
    let Ok(url) = std::env::var("ASTRALD_E2E_DEVLAB_URL") else {
        eprintln!("skipped: set ASTRALD_E2E_DEVLAB_URL (see the file header)");
        return;
    };
    let port = url.rsplit(':').next().unwrap().trim_end_matches('/').to_owned();
    let tmp = tempfile::Builder::new().prefix("ade").tempdir_in("/tmp").unwrap();
    let home = tmp.path().join("h");
    let data = data_dir(&home);
    std::fs::create_dir_all(&data).unwrap();
    // Developer mode on, background service on (the app's saved settings).
    // Saved tests need the script group on (`Groups::allows`): the service honours the user's settings.
    let mut settings = astral_mcp::policy::Settings { enabled: true, background_service: true, ..Default::default() };
    settings.groups.script = true;
    settings.groups.tests = true;
    std::fs::write(data.join("devmcp-settings.json"), serde_json::to_string(&settings).unwrap()).unwrap();
    // The DevLab fixture project, pointed at this DevLab.
    let project = tmp.path().join("proj");
    copy_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../astral-test/fixtures/devlab-ci"), &project);
    let cfg = project.join(".astral").join("config.json");
    std::fs::write(&cfg, std::fs::read_to_string(&cfg).unwrap().replace(":4555", &format!(":{port}"))).unwrap();
    let project = std::fs::canonicalize(project).unwrap();

    let dev = DevPaths::in_dir(tmp.path().join("dev"));
    transport::prepare_dir(&dev).unwrap();
    transport::load_credentials(&dev).unwrap();
    // The bridge must never open an app here.
    std::env::set_var("ASTRAL_APP_LAUNCH", "exit 1");

    let mut svc = spawn_service(&home, &dev);
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    let bpaths = dev.clone();
    let backoff = Backoff { app_wait: Duration::from_secs(2), ..Backoff::default() };
    tokio::spawn(async move { bridge::run_with(&bpaths, bridge_in, bridge_out, backoff).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), project: project.clone() };
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{"roots":{"listChanged":false}},"clientInfo":{"name":"astrald-e2e","version":"1"}}})).await;
    let init = c.answer(1, Duration::from_secs(10)).await;
    assert!(init.get("result").is_some(), "the bridge answers initialize with Astral closed: {init}");
    c.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await;

    let t = Instant::now();
    let list = c.call(2, "test_list", json!({}), Duration::from_secs(30)).await;
    let text = text_of(&list);
    println!("test_list ({} ms):\n{}", t.elapsed().as_millis(), text.chars().take(600).collect::<String>());
    assert!(text.contains("login-demo"), "{list}");
    assert_eq!(list["result"]["_meta"]["ranBy"], "background service", "{list}");

    let t = Instant::now();
    let run = c.call(3, "test_run", json!({"id": "login-demo", "env": "local"}), Duration::from_secs(180)).await;
    let text = text_of(&run);
    println!("test_run login-demo ({} ms):\n{}", t.elapsed().as_millis(), text.chars().take(1500).collect::<String>());
    assert_ne!(run["result"]["isError"], true, "{run}");
    assert!(text.contains("passed"), "{run}");
    assert!(text.contains("ranBy: \"background service\""), "{run}");
    assert!(data.join("test-runs").is_dir(), "the run's report is where Astral looks");

    // A tool that needs a tab of the user's is not the service's.
    let snap = c.call(4, "snapshot", json!({"tabId": "x"}), Duration::from_secs(30)).await;
    assert!(snap.get("error").is_some() || snap["result"]["isError"] == true, "{snap}");

    // kill -9: the state says the service crashed; the supervisor (this test)
    // relaunches it and the bridge's next call reaches the new process.
    // The browser of the run may still be closing: kill -9 now leaves it
    // orphaned (its own process group), which the relaunch must clean up.
    let browsers = std::fs::read_to_string(dev.dir.join("astrald-browsers")).unwrap_or_default();
    println!("browsers listed before kill -9: {:?}", browsers.trim());
    let first = svc.0.id();
    Command::new("kill").args(["-9", &first.to_string()]).status().unwrap();
    let _ = svc.0.wait();
    let st = daemon::status(&dev.dir, true, env!("CARGO_PKG_VERSION"), daemon::pid_alive);
    println!("after kill -9: state={} lastError={:?}", st.state, st.last_error);
    assert_eq!(st.state, "crashed");
    let _ = std::fs::remove_file(daemon::daemon_paths(&dev).socket);
    let mut svc = spawn_service(&home, &dev);
    let state = daemon::read_state(&dev.dir).unwrap();
    std::thread::sleep(Duration::from_millis(300));
    for pid in browsers.lines().filter_map(|l| l.trim().parse::<u32>().ok()) {
        assert!(!daemon::pid_alive(pid), "the relaunch ended browser {pid} left by the killed service");
    }
    assert!(!dev.dir.join("astrald-browsers").exists());
    assert_eq!(state.crashes.len(), 1, "the relaunch counted one crash: {state:?}");
    assert_eq!(daemon::status(&dev.dir, true, env!("CARGO_PKG_VERSION"), daemon::pid_alive).state, "running");
    let runs = c.call(5, "test_runs_list", json!({}), Duration::from_secs(30)).await;
    println!("test_runs_list after relaunch:\n{}", text_of(&runs).chars().take(400).collect::<String>());
    assert_eq!(runs["result"]["_meta"]["ranBy"], "background service", "{runs}");
    assert!(text_of(&runs).contains("login-demo"), "{runs}");

    // A clean stop (SIGTERM, as launchctl bootout / systemctl stop): not a crash.
    Command::new("kill").args(["-TERM", &svc.0.id().to_string()]).status().unwrap();
    let _ = svc.0.wait();
    let st = daemon::status(&dev.dir, true, env!("CARGO_PKG_VERSION"), daemon::pid_alive);
    assert_eq!(st.state, "idle", "{st:?}");
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}
