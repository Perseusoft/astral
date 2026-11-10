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
        h("wrong", ",\"readOnly\":true,\"readOnlyApproved\":true")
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

// ── Viewports and the layout validator (#39) ────────────────────────────────

/// DevLab's `public/layout/` pages, served as static files.
fn serve_layout_pages() -> String {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tools/devlab/public/layout");
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = l.local_addr().unwrap();
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let dir = dir.clone();
            std::thread::spawn(move || {
                let mut s = s;
                let mut b = [0u8; 4096];
                let n = s.read(&mut b).unwrap_or(0);
                let req = String::from_utf8_lossy(&b[..n]).to_string();
                let path = req.split_whitespace().nth(1).unwrap_or("/").split('?').next().unwrap_or("/").to_owned();
                let file = path.strip_prefix("/layout/").filter(|f| matches!(*f, "broken.html" | "clean.html"));
                let (status, body) = match file.and_then(|f| std::fs::read(dir.join(f)).ok()) {
                    Some(body) => ("200 OK", body),
                    None => ("404 Not Found", b"<!doctype html><html lang=en><title>Not found</title><h1>Not found</h1></html>".to_vec()),
                };
                let head = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all(head.as_bytes());
                let _ = s.write_all(&body);
            });
        }
    });
    format!("http://{addr}")
}

fn rules_of(end: &Value) -> Vec<String> {
    let mut v: Vec<String> = end["layout"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|c| c["findings"].as_array().cloned().unwrap_or_default())
        .filter_map(|f| f["rule"].as_str().map(str::to_owned))
        .collect();
    v.sort();
    v.dedup();
    v
}

#[test]
#[ignore = "needs an installed Chrome, Chromium or Edge"]
#[allow(clippy::too_many_lines)] // one matrix, every cell checked
fn cdp_engine_runs_the_viewport_matrix_and_finds_the_layout_faults() {
    if !engine_present("cdp") {
        eprintln!("skipped: no cdp engine installed");
        return;
    }
    let base = serve_layout_pages();
    // The devlab-ci fixture as it is, with its `local` env pointed at the
    // page server (a collection runs on a config env, not a bare URL).
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/devlab-ci/.astral");
    let tmp = tempfile::tempdir().unwrap();
    let proj = tmp.path().join("devlab-ci");
    std::fs::create_dir_all(proj.join(".astral/tests")).unwrap();
    for e in std::fs::read_dir(fixture.join("tests")).unwrap().flatten() {
        std::fs::copy(e.path(), proj.join(".astral/tests").join(e.file_name())).unwrap();
    }
    let cfg = std::fs::read_to_string(fixture.join("config.json")).unwrap().replace("http://127.0.0.1:4555", &base);
    std::fs::write(proj.join(".astral/config.json"), cfg).unwrap();
    let out = tmp.path().join("results");
    let out_s = out.display().to_string();
    let (o, ev) = run(&proj, &["run", ".", "--engine", "cdp", "--collection", "layout", "--out", &out_s, "--reporter", "junit"]);
    assert_eq!(o.status.code(), Some(1), "the broken page fails: {}", String::from_utf8_lossy(&o.stderr));
    let starts = of_type(&ev, "test_start");
    assert_eq!(
        starts.iter().map(|s| format!("{}@{}", s["testId"].as_str().unwrap(), s["viewport"]["name"].as_str().unwrap())).collect::<Vec<_>>(),
        ["layout-clean@mobile", "layout-clean@tablet", "layout-clean@desktop", "layout-broken@mobile", "layout-broken@tablet", "layout-broken@desktop"],
        "2 tests x 3 viewports, each test at every viewport before the next"
    );
    assert_eq!(starts[0]["total"], 6);
    assert!(of_type(&ev, "step_end").iter().all(|s| s["viewport"].is_string()), "step events name their viewport");
    let ends = of_type(&ev, "test_end");
    let end = |id: &str, vp: &str| *ends.iter().find(|e| e["testId"] == id && e["viewport"]["name"] == vp).unwrap_or_else(|| panic!("no {id}@{vp}"));

    for (vp, w, h) in [("mobile", 390, 844), ("tablet", 820, 1180), ("desktop", 1440, 900)] {
        let clean = end("layout-clean", vp);
        assert_eq!(clean["status"], "passed", "{vp}: {clean}");
        assert_eq!(clean["layout"][0]["status"], "passed", "{vp}: {}", clean["layout"]);
        assert_eq!(clean["layout"][0]["errors"], 0, "{vp}: {}", clean["layout"]);
        let em = &clean["viewport"]["emulation"];
        assert_eq!((em["size"].as_str(), em["dpr"].as_str(), em["touch"].as_str()), (Some("emulated"), Some("emulated"), Some("emulated")), "{vp}: {em}");
        assert_eq!((em["measured"]["width"].as_u64(), em["measured"]["height"].as_u64()), (Some(w), Some(h)), "{vp}: the page sees the viewport's CSS size: {em}");
        assert!(out.join(format!("layout-clean@{vp}/report.json")).is_file(), "one folder per test x viewport");

        let broken = end("layout-broken", vp);
        assert_eq!(broken["status"], "failed", "{vp}: {broken}");
        let f = &broken["failure"];
        assert_eq!(f["kind"], "assertion", "{vp}: {f}");
        assert!(f["stepName"].as_str().unwrap().starts_with("Layout check ["), "{vp}: the automatic check is a step: {f}");
        let check = &broken["layout"][0];
        assert_eq!(check["status"], "failed");
        assert_eq!(check["viewport"], vp);
        let shot = check["screenshot"].as_str().unwrap_or_else(|| panic!("{vp}: an outlined screenshot: {check}"));
        assert!(Path::new(shot).is_file(), "{shot}");
        let findings = check["findings"].as_array().unwrap();
        for f in findings {
            for k in ["rule", "severity", "selector", "message", "fix", "viewport"] {
                assert!(f[k].as_str().is_some_and(|s| !s.is_empty()), "{vp}: finding without {k}: {f}");
            }
            assert!(f["rect"]["w"].is_number(), "{f}");
        }
        let rules = rules_of(broken);
        for r in ["horizontal-overflow", "overlap", "text-clipped"] {
            assert!(rules.iter().any(|x| x == r), "{vp}: {r} in {rules:?}");
        }
        assert_eq!(rules.iter().any(|x| x == "tap-target"), vp != "desktop", "{vp}: tap targets on touch viewports only: {rules:?}");
        assert_eq!(rules.iter().any(|x| x == "small-text"), vp == "mobile", "{vp}: small text on small screens only: {rules:?}");
        let has = |rule: &str, sel: &str| findings.iter().any(|f| f["rule"] == rule && f["selector"].as_str().is_some_and(|s| s.contains(sel)));
        assert!(has("overlap", "#pay") || has("overlap", "#promo"), "{vp}: the badge over the button: {findings:?}");
        assert!(has("text-clipped", "#title"), "{vp}: the headline: {findings:?}");
        if vp != "desktop" {
            assert!(has("tap-target", "#close"), "{vp}: the 16 px button: {findings:?}");
        }
        if vp == "mobile" {
            assert!(has("small-text", "#legal"), "{vp}: the 10 px text: {findings:?}");
            assert!(findings.iter().any(|f| f["fix"].as_str().unwrap().contains("clamp(")), "a clamp() fix for small text");
            assert!(findings.iter().any(|f| f["fix"].as_str().unwrap().contains("overflow-wrap: anywhere")), "an overflow-wrap fix for the headline");
        }
    }
    let junit = std::fs::read_to_string(out.join("junit.xml")).unwrap();
    assert!(junit.contains("name=\"layout-broken: Broken page fails the layout check (known faults) [mobile]\""), "{junit}");
    assert!(junit.contains("[desktop]") && junit.contains("failures=\"3\""), "{junit}");
}
