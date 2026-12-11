//! "Export evidence" for a saved API request run (#173, D3): a markdown file
//! ready to paste into a GitHub issue, and the same facts as JSON.
//!
//! Written to `<project>/.astral/exports/requests/<runId>/`:
//! `evidence.md`, `evidence.json` and, when the UI hands one over, `panel.png`
//! (a screenshot of the panel; this module only checks it is a PNG).
//!
//! Everything is built from a stored run ([`StoredRun`]), which holds no
//! secret, and scrubbed once more with the run's literal secrets. The folder
//! is written with the checks of [`crate::evidence_export`]: the root must
//! resolve inside the project, no folder or file on the way is followed as a
//! symlink, the run id must be a run id.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use super::history::{self, StoredRun};
use crate::testrun;

/// Response and request bodies in the markdown are cut at this many bytes.
pub const BODY_BYTES: usize = 8 * 1024;
const MAX_PANEL_BYTES: usize = 8 * 1024 * 1024;
const MAX_ROWS: usize = 60;
/// Where exports go, relative to the project root.
pub const EXPORTS_REL: &str = ".astral/exports/requests";

/// What was exported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    pub run_id: String,
    pub dir: String,
    pub markdown_path: String,
    pub json_path: String,
    /// Present when a screenshot was included.
    pub panel_path: Option<String>,
    pub files: Vec<String>,
    pub bytes: u64,
    /// The markdown, for a clipboard or a ticket comment.
    pub markdown: String,
    /// Three lines for a person or an agent.
    pub summary: String,
}

// ── markdown ─────────────────────────────────────────────────────────────────

/// Text for a table cell: one line, `|` escaped, at most `max` characters.
fn cell(s: &str, max: usize) -> String {
    let one: String = s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let cut: String = one.chars().take(max).collect();
    let mut out = cut.replace('|', "\\|");
    if one.chars().count() > max {
        out.push('…');
    }
    out
}

/// A code fence longer than any run of backticks in `body`.
fn fenced(lang: &str, body: &str) -> String {
    let mut longest = 0;
    let mut run = 0;
    for c in body.chars() {
        run = if c == '`' { run + 1 } else { 0 };
        longest = longest.max(run);
    }
    let fence = "`".repeat((longest + 1).max(3));
    format!("{fence}{lang}\n{body}\n{fence}\n")
}

/// `body` cut at [`BODY_BYTES`] (on a character boundary), pretty-printed
/// when it is JSON; the second value says it was cut.
fn body_block(body: &str) -> (String, &'static str, bool) {
    let (text, lang) = match serde_json::from_str::<Value>(body) {
        Ok(v @ (Value::Object(_) | Value::Array(_))) => (serde_json::to_string_pretty(&v).unwrap_or_else(|_| body.to_owned()), "json"),
        _ => (body.to_owned(), "text"),
    };
    if text.len() <= BODY_BYTES {
        return (text, lang, false);
    }
    // A cut JSON is no longer JSON.
    let end = text.floor_char_boundary(BODY_BYTES);
    (text[..end].to_owned(), "text", true)
}

fn s<'a>(v: &'a Value, ptr: &str) -> Option<&'a str> {
    v.pointer(ptr).and_then(Value::as_str)
}

fn ms(v: Option<f64>) -> String {
    v.map_or_else(|| "n/a".to_owned(), |x| format!("{x:.1}"))
}

fn pairs(v: &Value, ptr: &str) -> Vec<(String, String)> {
    v.pointer(ptr)
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|p| {
                    let p = p.as_array()?;
                    Some((p.first()?.as_str()?.to_owned(), p.get(1)?.as_str()?.to_owned()))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn size(n: u64) -> String {
    #[allow(clippy::cast_precision_loss)]
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / 1_048_576.0)
    } else if n >= 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{n} B")
    }
}

/// The evidence as markdown (English).
#[must_use]
#[allow(clippy::too_many_lines)] // one section after another
pub fn markdown(run: &StoredRun) -> String {
    let o = &run.outcome;
    let mut m = String::new();
    let title = run.request_id.as_deref().unwrap_or(&run.name);
    let _ = writeln!(m, "# Request run: {}\n", cell(&run.name, 120));
    let _ = writeln!(m, "- **Result:** {}", if run.passed { "PASS" } else { "FAIL" });
    let _ = writeln!(
        m,
        "- **Request:** `{}`{}{}",
        cell(title, 120),
        run.scenario.as_deref().map(|s| format!(" · scenario {}", cell(s, 80))).unwrap_or_default(),
        run.ticket.as_deref().map(|t| format!(" · {}", cell(t, 80))).unwrap_or_default()
    );
    let _ = writeln!(
        m,
        "- **Env:** {} · **Transport:** {} · **Target:** {}",
        s(o, "/env").unwrap_or("none"),
        s(o, "/transport").unwrap_or("?"),
        cell(s(o, "/target").unwrap_or("?"), 80)
    );
    let _ = writeln!(m, "- **Date:** {}", testrun::utc_string(run.at));
    let _ = writeln!(m, "- **Astral:** {}", run.astral_version);
    let _ = writeln!(m, "- **Git:** {}", run.git.as_ref().map_or_else(|| "not a git repository".to_owned(), crate::gitstate::GitState::line));
    let _ = writeln!(m, "- **Run:** `{}`", run.run_id);
    if o.get("confirmed").and_then(Value::as_bool) == Some(true) {
        let _ = writeln!(m, "- **Confirmed:** a person approved this write on a protected env");
    }
    let _ = writeln!(m, "\n> {}\n", cell(&run.headline, 400));

    // Request
    let _ = writeln!(m, "## Request\n\n| Field | Value |\n|---|---|");
    let _ = writeln!(m, "| Method | {} |", cell(s(o, "/request/method").unwrap_or("?"), 16));
    let _ = writeln!(m, "| URL | {} |", cell(s(o, "/request/url").unwrap_or("?"), 400));
    for (k, v) in pairs(o, "/request/headers").iter().take(MAX_ROWS) {
        let _ = writeln!(m, "| Header `{}` | {} |", cell(k, 80), cell(v, 300));
    }
    let secrets: Vec<&str> = o.get("secret_vars").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    if !secrets.is_empty() {
        let _ = writeln!(m, "| Secret variables | {} (values are never shown) |", cell(&secrets.join(", "), 300));
    }
    m.push('\n');
    if let Some(b) = s(o, "/request/body").filter(|b| !b.is_empty()) {
        let (t, lang, cut) = body_block(b);
        m.push_str("Request body:\n\n");
        m.push_str(&fenced(lang, &t));
        if cut {
            m.push_str("\n_(cut)_\n");
        }
    }

    // Response
    let _ = writeln!(m, "\n## Response\n");
    if let Some(r) = o.get("response").filter(|r| r.is_object()) {
        let _ = writeln!(m, "| Field | Value |\n|---|---|");
        let _ = writeln!(m, "| Status | {} |", r.get("status").and_then(Value::as_u64).unwrap_or(0));
        let _ = writeln!(m, "| Size | {} |", size(r.get("size").and_then(Value::as_u64).unwrap_or(0)));
        if let Some(ip) = s(r, "/remote_ip") {
            let _ = writeln!(m, "| Remote | {} |", cell(ip, 64));
        }
        if r.get("redirected").and_then(Value::as_bool) == Some(true) {
            let _ = writeln!(m, "| Redirect | to {} (not followed) |", cell(s(r, "/location").unwrap_or("?"), 300));
        }
        for (k, v) in pairs(r, "/headers").iter().take(MAX_ROWS) {
            let _ = writeln!(m, "| Header `{}` | {} |", cell(k, 80), cell(v, 300));
        }
        m.push('\n');
        if r.get("binary").and_then(Value::as_bool) == Some(true) {
            m.push_str("_The body is binary and is not shown._\n");
        } else if let Some(b) = s(r, "/body").filter(|b| !b.is_empty()) {
            let (t, lang, cut) = body_block(b);
            m.push_str(&fenced(lang, &t));
            if cut || r.get("truncated").and_then(Value::as_bool) == Some(true) {
                let _ = writeln!(m, "\n_(cut: the first {} of {})_", size(t.len() as u64), size(r.get("size").and_then(Value::as_u64).unwrap_or(0)));
            }
        } else {
            m.push_str("_The body is empty._\n");
        }
    } else {
        let _ = writeln!(m, "No response: {}", cell(s(o, "/error").unwrap_or("nothing answered"), 400));
    }

    // Timings
    let _ = writeln!(m, "\n## Timings\n");
    if let Some(t) = o.get("timings").filter(|t| t.is_object()) {
        let g = |k: &str| t.get(k).and_then(Value::as_f64);
        let _ = writeln!(m, "| Metric | ms |\n|---|---|");
        let _ = writeln!(m, "| DNS | {} |\n| Time to first byte | {} |\n| Download | {} |\n| Total | {} |", ms(g("dns_ms")), ms(g("ttfb_ms")), ms(g("download_ms")), ms(g("total_ms")));
    } else {
        m.push_str("No timings: nothing answered.\n");
    }
    if let Some(l) = &run.repeat_line {
        let _ = writeln!(m, "\n{}", cell(l, 300));
    }
    let samples = o.get("samples").and_then(Value::as_array).cloned().unwrap_or_default();
    if samples.len() > 1 {
        let _ = writeln!(m, "\n| # | Status | ms | OK |\n|---|---|---|---|");
        for (i, x) in samples.iter().enumerate().take(MAX_ROWS) {
            let _ = writeln!(
                m,
                "| {} | {} | {} | {} |",
                i + 1,
                x.get("status").and_then(Value::as_u64).map_or_else(|| "-".into(), |v| v.to_string()),
                ms(x.get("ms").and_then(Value::as_f64)),
                if x.get("ok").and_then(Value::as_bool) == Some(true) { "yes" } else { "no" }
            );
        }
    }

    // Assertions
    let _ = writeln!(m, "\n## Assertions\n");
    let expects = o.get("expects").and_then(Value::as_array).cloned().unwrap_or_default();
    if expects.is_empty() {
        m.push_str("No assertions saved with this request.\n");
    } else {
        let _ = writeln!(m, "| Check | Result | Detail |\n|---|---|---|");
        for e in expects.iter().take(MAX_ROWS) {
            let _ = writeln!(
                m,
                "| {} | {} | {} |",
                cell(s(e, "/check").unwrap_or("?"), 120),
                if e.get("pass").and_then(Value::as_bool) == Some(true) { "PASS" } else { "FAIL" },
                cell(s(e, "/detail").unwrap_or(""), 300)
            );
        }
    }
    let notes: Vec<&str> = o.get("notes").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    if !notes.is_empty() {
        m.push_str("\n## Notes\n\n");
        for n in notes {
            let _ = writeln!(m, "- {}", cell(n, 400));
        }
    }

    // Replay
    let _ = writeln!(m, "\n## Replay\n");
    if let Some(id) = &run.request_id {
        let env = s(o, "/env").map_or_else(String::new, |e| format!(", \"env\": {}", Value::String(e.to_owned())));
        m.push_str("With Astral's MCP:\n\n");
        let scenario = run.scenario.as_ref().map_or_else(String::new, |sc| format!(", \"scenario\": {}", Value::String(sc.clone())));
        m.push_str(&fenced("", &format!("request_run({{\"id\": {}{scenario}{env}}})", Value::String(id.clone()))));
    } else {
        m.push_str("This request was not saved, so it has no id to replay by.\n");
    }
    if let Some(c) = &run.curl {
        m.push_str("\nWith curl (the `{{variables}}` are not resolved: fill them in; secrets are never written here):\n\n");
        m.push_str(&fenced("bash", c));
    }
    m
}

// ── json ─────────────────────────────────────────────────────────────────────

fn evidence_json(run: &StoredRun, has_panel: bool) -> Result<Vec<u8>, String> {
    let mut v = serde_json::to_value(run).map_err(|e| e.to_string())?;
    if let Some(m) = v.as_object_mut() {
        m.insert("replay".into(), serde_json::json!({ "request": run.request_id, "curl": run.curl }));
        m.insert("panel".into(), if has_panel { Value::String("panel.png".into()) } else { Value::Null });
    }
    serde_json::to_vec_pretty(&v).map_err(|e| e.to_string())
}

fn is_png(b: &[u8]) -> bool {
    b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
}

// ── export ───────────────────────────────────────────────────────────────────

/// Build `evidence.md` and `evidence.json` for the stored run `run_id` and
/// write them (with `panel.png` when given) to
/// `<project_root>/.astral/exports/requests/<run_id>/`. An earlier export of
/// the same run is replaced.
///
/// `secrets` are the run's literal secret values: everything is scrubbed with
/// them once more, and an export that would still hold one is refused.
///
/// # Errors
///
/// The run id is not valid or the run is missing; the run was made in another
/// project than `project_root`; the screenshot is not a PNG
/// or is too large; a check of [`crate::evidence_export`] fails (the export
/// root leaves the project through a symlink, the destination or a file in it
/// is a link); a file cannot be written. Nothing is written when a check fails.
pub fn export(runs_root: &Path, run_id: &str, project_root: &Path, secrets: &[String], panel_png: Option<&[u8]>) -> Result<Exported, String> {
    let run = history::read_run(runs_root, run_id)?;
    export_run(&run, project_root, secrets, panel_png)
}

/// [`export`] for a run already in hand.
///
/// # Errors
///
/// See [`export`].
pub fn export_run(run: &StoredRun, project_root: &Path, secrets: &[String], panel_png: Option<&[u8]>) -> Result<Exported, String> {
    if !testrun::valid_run_id(&run.run_id) {
        return Err("not a request run id".into());
    }
    if !history::in_project(run.project.as_deref(), project_root) {
        return Err("this run was made in another project (or before runs recorded theirs): export it into the project it ran in".into());
    }
    if let Some(p) = panel_png {
        if !is_png(p) || p.len() > MAX_PANEL_BYTES {
            return Err("the screenshot is not a PNG of at most 8 MB".into());
        }
    }
    // Scrub the stored record once more, then render from the scrubbed copy.
    let clean: StoredRun = {
        let raw = serde_json::to_string(run).map_err(|e| e.to_string())?;
        let v: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        serde_json::from_value(scrub_all(&v, secrets)).map_err(|e| e.to_string())?
    };
    let md = markdown(&clean);
    let json = evidence_json(&clean, panel_png.is_some())?;
    if history::holds_secret(&md, secrets) || history::holds_secret(&String::from_utf8_lossy(&json), secrets) {
        return Err("refusing to export: the evidence would still hold a secret value".into());
    }
    let mut files = vec![("evidence.md".to_owned(), md.clone().into_bytes()), ("evidence.json".to_owned(), json)];
    if let Some(p) = panel_png {
        files.push(("panel.png".to_owned(), p.to_vec()));
    }
    let base = project_root.join(EXPORTS_REL);
    let (dest, names, bytes) = crate::evidence_export::export_files(&clean.run_id, files, &base, project_root)?;
    let path = |n: &str| dest.join(n).display().to_string();
    let summary = format!(
        "{}\nevidence: {}\n{}",
        clean.headline,
        path("evidence.md"),
        clean.ticket.as_deref().map_or_else(|| "paste evidence.md into the issue".to_owned(), |t| format!("paste evidence.md into {t}"))
    );
    Ok(Exported {
        run_id: clean.run_id.clone(),
        dir: dest.display().to_string(),
        markdown_path: path("evidence.md"),
        json_path: path("evidence.json"),
        panel_path: panel_png.map(|_| path("panel.png")),
        files: names,
        bytes,
        markdown: md,
        summary,
    })
}

fn scrub_all(v: &Value, secrets: &[String]) -> Value {
    match v {
        Value::String(s) => Value::String(testrun::scrub(s, secrets)),
        Value::Array(a) => Value::Array(a.iter().map(|x| scrub_all(x, secrets)).collect()),
        Value::Object(m) => Value::Object(m.iter().map(|(k, x)| (testrun::scrub(k, secrets), scrub_all(x, secrets))).collect()),
        other => other.clone(),
    }
}

/// `<project>/.astral/exports/requests`.
#[must_use]
pub fn exports_dir(project_root: &Path) -> PathBuf {
    project_root.join(EXPORTS_REL)
}

#[cfg(test)]
mod tests {
    use super::super::history::fixture::{outcome, template, SEED};
    use super::super::history::{self, RunMeta};
    use super::*;

    const T0: i64 = 1_796_307_120_000;

    fn stored(d: &Path, body: &str, secrets: &[String]) -> (PathBuf, String) {
        let root = history::runs_root(d);
        let t = template();
        let m = RunMeta { request_id: Some("orders/create-order"), template: Some(&t), project_root: Some(&project(d)), at: T0, scenario: None };
        let r = history::record(&root, &m, &outcome(body), secrets, 50).unwrap();
        (root, r.run_id)
    }

    fn project(d: &Path) -> PathBuf {
        let p = d.join("proj");
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn a_run_is_exported_only_into_the_project_it_ran_in() {
        let d = tempfile::tempdir().unwrap();
        let (root, id) = stored(d.path(), "{}", &[]);
        let other = d.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        let err = export(&root, &id, &other, &[], None).unwrap_err();
        assert!(err.contains("another project"), "{err}");
        assert!(!other.join(".astral").exists(), "nothing was written into the other project");
        assert!(export(&root, &id, &project(d.path()), &[], None).is_ok());
        // A run that recorded no project (an older one) is refused everywhere.
        let mut run = history::read_run(&root, &id).unwrap();
        run.project = None;
        assert!(export_run(&run, &project(d.path()), &[], None).is_err());
    }

    #[test]
    fn markdown_has_every_section() {
        let d = tempfile::tempdir().unwrap();
        let (root, id) = stored(d.path(), r#"{"id":"o1","status":"pending"}"#, &[]);
        let run = history::read_run(&root, &id).unwrap();
        let md = markdown(&run);
        for want in [
            "# Request run: Create order",
            "- **Result:** FAIL",
            "Perseusoft/astral#173",
            "- **Env:** local · **Transport:** direct",
            "- **Date:** 2026-12-03 14:12:00 UTC",
            "- **Astral:** ",
            "- **Git:** not a git repository",
            "## Request",
            "| Method | POST |",
            "| Secret variables | apiToken (values are never shown) |",
            "## Response",
            "| Status | 201 |",
            "```json\n{\n  \"id\": \"o1\"",
            "## Timings",
            "| Time to first byte | 96.0 |",
            "repeat 3: min 98",
            "| 1 | 201 | 190.0 | yes |",
            "## Assertions",
            "| status 201 | PASS |",
            "| maxMs 50 | FAIL |",
            "## Replay",
            "request_run({\"id\": \"orders/create-order\", \"env\": \"local\"})",
            "-H 'authorization: Bearer {{apiToken}}'",
        ] {
            assert!(md.contains(want), "missing {want:?} in:\n{md}");
        }
        assert!(md.contains("a\\|b"), "a pipe in a cell is escaped");
        println!("---- evidence.md ----\n{md}");
    }

    #[test]
    fn a_long_body_is_cut_at_8_kb_and_a_fence_in_it_cannot_break_out() {
        let d = tempfile::tempdir().unwrap();
        let body = format!("```\n# injected\n```{}", "x".repeat(20_000));
        let (root, id) = stored(d.path(), &body, &[]);
        let md = markdown(&history::read_run(&root, &id).unwrap());
        assert!(md.contains("````text\n```\n# injected"), "longer fence than the body's");
        assert!(md.len() < 20_000, "{}", md.len());
        assert!(md.contains("(cut: "));
    }

    #[test]
    fn exports_the_files_and_replaces_an_earlier_export() {
        let d = tempfile::tempdir().unwrap();
        let (root, id) = stored(d.path(), "{}", &[]);
        let proj = project(d.path());
        let png = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2];
        let out = export(&root, &id, &proj, &[], Some(&png)).unwrap();
        assert!(Path::new(&out.dir).ends_with(format!(".astral/exports/requests/{id}")), "{out:?}");
        assert_eq!(out.files, ["evidence.md", "evidence.json", "panel.png"]);
        assert_eq!(std::fs::read(Path::new(&out.dir).join("panel.png")).unwrap(), png);
        let j: Value = serde_json::from_slice(&std::fs::read(&out.json_path).unwrap()).unwrap();
        assert_eq!((j["runId"].as_str(), j["panel"].as_str(), j["replay"]["request"].as_str()), (Some(id.as_str()), Some("panel.png"), Some("orders/create-order")));
        let again = export(&root, &id, &proj, &[], None).unwrap();
        assert_eq!(again.files, ["evidence.md", "evidence.json"]);
        assert!(again.summary.contains("paste evidence.md into Perseusoft/astral#173"));
    }

    #[test]
    fn a_seeded_secret_is_in_none_of_the_exported_files() {
        let d = tempfile::tempdir().unwrap();
        let secrets = vec![SEED.to_owned()];
        // The run was stored by an older build that did not scrub: write it raw.
        let (root, id) = stored(d.path(), "{}", &[]);
        let f = root.join(&id).join(history::RUN_FILE);
        let leaked = std::fs::read_to_string(&f).unwrap().replace("\"first repeat was cold\"", &format!("\"first repeat was cold {SEED}\""));
        std::fs::write(&f, leaked).unwrap();
        let proj = project(d.path());
        let out = export(&root, &id, &proj, &secrets, None).unwrap();
        for n in ["evidence.md", "evidence.json"] {
            let t = std::fs::read_to_string(Path::new(&out.dir).join(n)).unwrap();
            assert!(!t.contains(SEED), "{n}");
        }
        assert!(!out.markdown.contains(SEED));
        let json = std::fs::read_to_string(&out.json_path).unwrap();
        assert!(!json.contains(SEED), "curl in evidence.json");
        let md = std::fs::read_to_string(&out.markdown_path).unwrap();
        assert!(md.contains("Bearer {{apiToken}}") && !md.contains(SEED));
    }

    #[test]
    fn invalid_run_ids_and_screenshots_are_refused() {
        let d = tempfile::tempdir().unwrap();
        let (root, id) = stored(d.path(), "{}", &[]);
        let proj = project(d.path());
        for bad in ["..", "../x", "/etc", "", "20261203-141200-../../x"] {
            assert!(export(&root, bad, &proj, &[], None).is_err(), "{bad}");
        }
        assert!(export(&root, &id, &proj, &[], Some(b"not a png")).is_err());
        assert!(!proj.join(".astral").exists(), "nothing was written");
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_export_folder_is_refused() {
        let d = tempfile::tempdir().unwrap();
        let (root, id) = stored(d.path(), "{}", &[]);
        let proj = project(d.path());
        let outside = d.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        // The run's own destination is a link.
        std::fs::create_dir_all(exports_dir(&proj)).unwrap();
        std::os::unix::fs::symlink(&outside, exports_dir(&proj).join(&id)).unwrap();
        assert!(export(&root, &id, &proj, &[], None).is_err());
        // `.astral` is a link out of the project.
        std::fs::remove_dir_all(proj.join(".astral")).unwrap();
        std::os::unix::fs::symlink(&outside, proj.join(".astral")).unwrap();
        let e = export(&root, &id, &proj, &[], None).unwrap_err();
        assert!(e.contains("outside"), "{e}");
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none(), "nothing written outside");
    }
}
