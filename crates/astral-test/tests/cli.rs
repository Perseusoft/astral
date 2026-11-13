//! The binary's contract without a browser: exit codes, the `run_end` event
//! on errors, `list --json`. Every case here is decided before an engine
//! would start, or forces "no engine".

use std::path::Path;
use std::process::{Command, Output};

use serde_json::Value;

fn bin() -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_astral-test"));
    // No engine can be found through PATH or our variables.
    c.env("PATH", "").env_remove("ASTRAL_LIGHTPANDA").env_remove("ASTRAL_CHROME").env("NO_COLOR", "1");
    c
}

fn project() -> tempfile::TempDir {
    let d = tempfile::tempdir().unwrap();
    let t = d.path().join(".astral/tests");
    std::fs::create_dir_all(&t).unwrap();
    std::fs::write(d.path().join(".astral/config.json"), r#"{"project":"Fixture","envs":{"local":{"baseUrl":"http://127.0.0.1:9"}},"defaultEnv":"local"}"#).unwrap();
    std::fs::write(t.join("home.astral.js"), "/* astral-test {\"version\":1,\"id\":\"home\",\"name\":\"Home\",\"createdAt\":1} */\nreturn await astral.test('Home', async () => {});\n").unwrap();
    d
}

fn lines(o: &Output) -> Vec<Value> {
    String::from_utf8_lossy(&o.stdout).lines().map(|l| serde_json::from_str(l).unwrap_or_else(|e| panic!("not JSON ({e}): {l}"))).collect()
}

fn run_in(dir: &Path, args: &[&str]) -> Output {
    bin().current_dir(dir).args(args).output().unwrap()
}

#[test]
fn a_bad_command_line_exits_2_and_says_so_as_json_when_asked() {
    let d = project();
    let o = run_in(d.path(), &["run", "--engine", "chrome", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
    let l = lines(&o);
    let last = l.last().unwrap();
    assert_eq!((last["type"].as_str(), last["exitCode"].as_u64(), last["error"]["kind"].as_str()), (Some("run_end"), Some(2), Some("usage")));
    assert_eq!(run_in(d.path(), &["frobnicate"]).status.code(), Some(2));
    assert_eq!(run_in(d.path(), &["--help"]).status.code(), Some(0));
}

#[test]
fn no_project_and_unknown_tests_exit_2_before_any_browser() {
    let empty = tempfile::tempdir().unwrap();
    let o = run_in(empty.path(), &["run", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
    let l = lines(&o);
    assert_eq!(l.len(), 1, "only run_end");
    assert!(l[0]["error"]["message"].as_str().unwrap().contains("no .astral/ folder"));
    assert!(l[0]["error"]["hint"].is_string());

    let d = project();
    let o = run_in(d.path(), &["run", "--test", "nope", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
    assert!(lines(&o)[0]["error"]["message"].as_str().unwrap().contains("no saved test nope (tests: home)"));
    let o = run_in(d.path(), &["run", "--env", "staging", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
    let o = run_in(d.path(), &["run", "--collection", "smoke", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
}

#[test]
fn no_engine_exits_3_with_an_install_hint() {
    let d = project();
    let o = run_in(d.path(), &["run", "--engine", "lite", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(3));
    let e = &lines(&o)[0]["error"];
    assert_eq!(e["kind"], "engine");
    assert!(e["hint"].as_str().unwrap().contains("ASTRAL_LIGHTPANDA"));
    // A DevTools endpoint nobody listens on.
    let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let o = run_in(d.path(), &["run", "--cdp-url", &format!("ws://127.0.0.1:{port}/devtools/browser/x"), "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(3));
}

#[test]
fn pretty_errors_go_to_the_terminal_with_the_hint() {
    let d = project();
    let o = run_in(d.path(), &["run", "--engine", "lite"]);
    assert_eq!(o.status.code(), Some(3));
    let out = String::from_utf8_lossy(&o.stdout);
    assert!(out.contains("error: the lite engine needs Lightpanda") && out.contains("hint: "), "{out}");
}

#[test]
fn list_json_is_one_document() {
    let d = project();
    let o = run_in(d.path(), &["list", "--json"]);
    assert_eq!(o.status.code(), Some(0));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["schemaVersion"], 1);
    assert_eq!(v["project"]["name"], "Fixture");
    assert_eq!(v["tests"][0]["id"], "home");
    let empty = tempfile::tempdir().unwrap();
    assert_eq!(run_in(empty.path(), &["list"]).status.code(), Some(2));
}

#[test]
fn doctor_json_reports_checks_and_exit_code() {
    let d = project();
    let o = run_in(d.path(), &["doctor", "--engine", "lite", "--json"]);
    assert_eq!(o.status.code(), Some(3));
    let v: Value = serde_json::from_slice(&o.stdout).unwrap();
    assert_eq!(v["exitCode"], 3);
    assert!(v["checks"].as_array().unwrap().iter().any(|c| c["area"] == "project" && c["level"] == "ok"));
}

#[test]
fn guide_export_needs_its_folder_and_a_known_format() {
    let d = project();
    for args in [&["run", "--guide-export", "azure-devops-wiki"][..], &["run", "--guide-export-dir", "wiki"], &["run", "--guide-export", "pdf", "--guide-export-dir", "wiki"], &["run", "--guide-export", "docx", "--guide-export-dir", "wiki", "--guide-wiki-path", "G"], &["run", "--guide-export", "html", "--guide-export-dir", "wiki", "--guide-wiki-path", "G"]] {
        assert_eq!(run_in(d.path(), args).status.code(), Some(2), "{args:?}");
    }
    let o = run_in(d.path(), &["run", "--guide-export", "azure-devops-wiki", "--guide-export-dir", "wiki", "--guide-wiki-path", "..", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
    assert!(lines(&o)[0]["error"]["message"].as_str().unwrap().contains("--guide-wiki-path"));
    let o = run_in(d.path(), &["run", "--guide-export", "docx", "--guide-export-dir", "out", "--guide-export-title", "README", "--reporter", "json"]);
    assert_eq!(o.status.code(), Some(2));
    assert!(lines(&o)[0]["error"]["message"].as_str().unwrap().contains("--guide-export-title"));
    let help = String::from_utf8_lossy(&run_in(d.path(), &["run", "--help"]).stdout).into_owned();
    assert!(help.contains("--guide-export") && help.contains("--guide-export-dir") && help.contains("--guide-wiki-path") && help.contains("--guide-export-title") && help.contains("docx") && help.contains("html") && help.contains("--guide-export-overwrite"), "{help}");
}
