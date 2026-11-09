//! Live runs against a real engine and a tiny local site. Ignored by default;
//! each also skips itself when its engine is not installed:
//!
//! ```sh
//! cargo test -p astral-test --test live -- --ignored            # both engines
//! ASTRAL_LIGHTPANDA=/path/to/lightpanda cargo test -p astral-test --test live lite -- --ignored
//! ```

use std::io::{Read as _, Write as _};
use std::path::Path;
use std::process::{Command, Output};

use serde_json::Value;

/// A site with a button that answers through an API call.
fn serve() -> String {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = l.local_addr().unwrap();
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            std::thread::spawn(move || {
                let mut s = s;
                let mut b = [0u8; 4096];
                let n = s.read(&mut b).unwrap_or(0);
                let req = String::from_utf8_lossy(&b[..n]).to_string();
                let path = req.split_whitespace().nth(1).unwrap_or("/").to_owned();
                let (ct, body) = if path.starts_with("/api/buy") {
                    ("application/json", "{\"ok\":true}".to_owned())
                } else {
                    ("text/html; charset=utf-8", "<!doctype html><html lang=en><title>Shop</title><h1>Shop</h1>\
<label>Coupon <input id=c></label>\
<button onclick=\"fetch('/api/buy',{method:'POST'}).then(function(){document.getElementById('o').textContent='Thanks for buying'})\">Buy</button>\
<p id=o></p></html>"
                        .to_owned())
                };
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: {ct}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes());
            });
        }
    });
    format!("http://{addr}")
}

fn project(base: &str) -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    let t = d.path().join(".astral/tests");
    std::fs::create_dir_all(&t).unwrap();
    std::fs::write(
        d.path().join(".astral/config.json"),
        format!(
            r#"{{"project":"Live","envs":{{"local":{{"baseUrl":"{base}"}},"prod":{{"baseUrl":"{}","protected":true}}}},"defaultEnv":"local"}}"#,
            // The same server on another origin: protection follows origins.
            base.replace("127.0.0.1", "localhost")
        ),
    )
    .unwrap();
    let h = |id: &str, extra: &str| format!("/* astral-test {{\"version\":1,\"id\":\"{id}\",\"name\":\"{id}\",\"createdAt\":1{extra}}} */\n");
    std::fs::write(
        t.join("buy.astral.js"),
        h("buy", "")
            + "return await astral.test('Buy', async () => {\n\
  await astral.step('Open the shop', () => astral.navigate({url: astral.url('/')}));\n\
  await astral.step('Buy', async () => {\n\
    await astral.type({locator: {role: 'textbox', name: 'Coupon'}, text: 'SPRING'});\n\
    await astral.click({locator: {role: 'button', name: 'Buy'}});\n\
    await astral.expect.request({urlContains: '/api/buy', method: 'POST'});\n\
    await astral.expect.text('Thanks for buying');\n\
  });\n\
});\n",
    )
    .unwrap();
    std::fs::write(
        t.join("wrong.astral.js"),
        h("wrong", ",\"readOnly\":true")
            + "return await astral.test('Wrong', async () => {\n\
  await astral.step('Open the shop', () => astral.navigate({url: astral.url('/')}));\n\
  await astral.step('Expect a missing heading', async () => {\n\
    await astral.expect.text({role: 'heading', name: 'Shop'}, 'Store', {timeoutMs: 500});\n\
  });\n\
});\n",
    )
    .unwrap();
    d
}

fn run(dir: &Path, args: &[&str]) -> (Output, Vec<Value>) {
    let o = Command::new(env!("CARGO_BIN_EXE_astral-test")).current_dir(dir).args(args).arg("--reporter").arg("json").output().unwrap();
    let v = String::from_utf8_lossy(&o.stdout).lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    (o, v)
}

fn of_type<'a>(v: &'a [Value], t: &str) -> Vec<&'a Value> {
    v.iter().filter(|e| e["type"] == t).collect()
}

fn engine_present(engine: &str) -> bool {
    let env = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    let f = astral_test::engine::discover::find(&env);
    if engine == "lite" { f.lightpanda.is_some() } else { f.chrome.is_some() }
}

fn passes_fails_and_protects(engine: &str) {
    if !engine_present(engine) {
        eprintln!("skipped: no {engine} engine installed");
        return;
    }
    let base = serve();
    let d = project(&base);
    let out = d.path().join("results");
    let out_s = out.display().to_string();
    let (o, ev) = run(d.path(), &["run", "--engine", engine, "--out", &out_s, "--reporter", "junit"]);
    assert_eq!(o.status.code(), Some(1), "{}", String::from_utf8_lossy(&o.stderr));
    let start = of_type(&ev, "run_start")[0];
    assert_eq!(start["engine"]["kind"], engine);
    let ends = of_type(&ev, "test_end");
    let buy = ends.iter().find(|e| e["testId"] == "buy").unwrap();
    assert_eq!(buy["status"], "passed", "{buy}");
    assert_eq!(of_type(&ev, "step_end").iter().filter(|s| s["testId"] == "buy").count(), 2);
    let wrong = ends.iter().find(|e| e["testId"] == "wrong").unwrap();
    assert_eq!(wrong["status"], "failed");
    let f = &wrong["failure"];
    assert_eq!((f["kind"].as_str(), f["expected"].as_str(), f["step"].as_u64()), (Some("assertion"), Some("Store"), Some(2)));
    assert!(f["domExcerpt"].as_str().unwrap().contains("heading \"Shop\""), "{f}");
    assert!(out.join("buy/report.json").is_file() && out.join("buy/report.html").is_file() && out.join("junit.xml").is_file());
    if engine == "lite" {
        assert!(std::fs::read_dir(out.join("wrong")).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".dom.txt")), "lite keeps DOM snapshots");
    }
    // A protected env runs only readOnly tests; naming another is refused.
    let (o, ev) = run(d.path(), &["run", "--engine", engine, "--env", "prod", "--out", &out_s]);
    assert_eq!(o.status.code(), Some(1), "wrong still fails, buy is skipped");
    assert!(of_type(&ev, "test_end").iter().any(|e| e["testId"] == "buy" && e["status"] == "skipped"));
    let (o, _) = run(d.path(), &["run", "--engine", engine, "--env", "prod", "--test", "buy", "--out", &out_s]);
    assert_eq!(o.status.code(), Some(2));
}

#[test]
#[ignore = "needs an installed Chrome, Chromium or Edge"]
fn cdp_engine_passes_fails_and_protects() {
    passes_fails_and_protects("cdp");
}

#[test]
#[ignore = "needs Lightpanda (ASTRAL_LIGHTPANDA or lightpanda on PATH)"]
fn lite_engine_passes_fails_and_protects() {
    passes_fails_and_protects("lite");
}
