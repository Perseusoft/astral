//! A failed run, said the way an agent can act on it: which step, what was
//! expected and what happened, which element, where the page was, a few
//! lines of the page around the element, and what the console said.
//!
//! Everything comes from the sealed `report.json` (already redacted by
//! `astral_mcp`), except the DOM excerpt, which the runner takes from the
//! page right after the run and masks the same way.

use std::path::Path;

use astral_mcp::testrun::{Evidence, Report, Status, Step};

use crate::events::{ConsoleBrief, ErrorBrief, Failure, FailureKind, RequestBrief, StepBrief, StepStatus};

/// Lines of the DOM excerpt before and after the matching line.
const EXCERPT_BEFORE: usize = 6;
const EXCERPT_AFTER: usize = 10;
/// Lines from the top when the target is not on the page.
const EXCERPT_TOP: usize = 25;
const EXCERPT_MAX_CHARS: usize = 2500;
const MAX_LIST: usize = 10;

/// The steps as `test_end` lists them.
#[must_use]
pub fn steps_of(r: &Report) -> Vec<StepBrief> {
    r.steps
        .iter()
        .map(|s| StepBrief {
            step: s.index,
            name: s.name.clone(),
            status: if s.status == Status::Failed { StepStatus::Failed } else { StepStatus::Passed },
            duration_ms: s.duration_ms,
            error: s.error.clone(),
        })
        .collect()
}

/// What kind of failure an error message describes.
#[must_use]
pub fn kind_of(message: &str, failed_action: bool, stopped: bool) -> FailureKind {
    let m = message.to_ascii_lowercase();
    if stopped || m.contains("stopped by the user") {
        FailureKind::Stopped
    } else if m.contains("time ran out") || m.contains("timed out") || m.contains("did not stop after") || m.contains("time limit") {
        FailureKind::Timeout
    } else if m.contains("keychain") || (m.contains("credential") && (m.contains("not set") || m.contains("not declare") || m.contains("has no key"))) || m.contains("environment variable") {
        FailureKind::Config
    } else if m.contains("devtools connection") || m.contains("the tab is gone") || (m.contains("did not answer") && m.contains("browser")) {
        FailureKind::Engine
    } else if failed_action {
        FailureKind::Action
    } else {
        FailureKind::Script
    }
}

/// What to do about a failure, when the runner knows.
#[must_use]
pub fn hint_for(kind: FailureKind, message: &str) -> Option<String> {
    match kind {
        FailureKind::Config if message.contains("keychain") => Some(crate::host::NO_KEYCHAIN.to_owned()),
        FailureKind::Config => Some("check .astral/config.json and the ASTRAL_TEST_* variables / .astral/secrets.local.json (astral-test doctor)".into()),
        FailureKind::Timeout => Some("the step waited for something that never happened; raise --timeout-ms only if the app is just slow".into()),
        FailureKind::Engine => Some("the browser stopped answering; run astral-test doctor, or try the other engine".into()),
        _ => None,
    }
}

fn evidence_lists(ev: &Evidence, f: &mut Failure) {
    f.console = ev.console.iter().take(MAX_LIST).map(|c| ConsoleBrief { level: c.level.clone(), text: c.text.clone(), source: c.source.clone() }).collect();
    f.errors = ev.errors.iter().take(MAX_LIST).map(|e| ErrorBrief { kind: e.kind.clone(), message: e.message.clone(), count: e.count, at: e.at.clone() }).collect();
    f.failing_requests = ev
        .network
        .as_ref()
        .map(|n| {
            n.failing
                .iter()
                .take(MAX_LIST)
                .map(|r| RequestBrief {
                    method: r.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_owned(),
                    url: r.get("url").and_then(|v| v.as_str()).unwrap_or_default().to_owned(),
                    status: r.get("status").and_then(serde_json::Value::as_u64),
                })
                .collect()
        })
        .unwrap_or_default();
    f.url.clone_from(&ev.url);
    f.title.clone_from(&ev.title);
}

/// The failure of a report, `None` when it passed.
#[must_use]
pub fn of_report(r: &Report, dir: &Path) -> Option<Failure> {
    if r.status == Status::Passed && !r.stopped {
        return None;
    }
    let step: Option<&Step> = r.steps.iter().find(|s| s.status == Status::Failed);
    let assertion = step.and_then(|s| s.failed_assertion.clone()).or_else(|| r.failed_assertion.clone());
    let failed_action = step.and_then(|s| s.actions.iter().rev().find(|a| !a.ok));
    let message = assertion
        .as_ref()
        .map(|a| a.message.clone().unwrap_or_else(|| a.description.clone()))
        .or_else(|| step.and_then(|s| s.error.clone()))
        .or_else(|| r.error.clone())
        .unwrap_or_else(|| "the test failed".into());
    let kind = if assertion.is_some() { FailureKind::Assertion } else { kind_of(&message, failed_action.is_some(), r.stopped) };
    let target = failed_action.and_then(|a| a.target.clone()).or_else(|| step.and_then(|s| s.actions.last()).and_then(|a| a.target.clone()));
    let mut f = Failure {
        kind,
        message: message.clone(),
        step: step.map(|s| s.index),
        step_name: step.map(|s| s.name.clone()),
        assertion: assertion.as_ref().map(|a| if a.description.is_empty() { a.kind.clone() } else { format!("{}: {}", a.kind, a.description) }),
        expected: assertion.as_ref().and_then(|a| a.expected.clone()),
        actual: assertion.as_ref().and_then(|a| a.actual.clone()),
        target,
        url: None,
        title: None,
        dom_excerpt: None,
        console: vec![],
        errors: vec![],
        failing_requests: vec![],
        screenshot: None,
        dom_snapshot: None,
        hint: hint_for(kind, &message),
    };
    let ev = step.map(|s| &s.evidence).or(r.evidence.as_ref());
    if let Some(ev) = ev {
        evidence_lists(ev, &mut f);
        // `expect.url('/x')` records no actual: the page's URL is it.
        if f.actual.is_none() && assertion.as_ref().is_some_and(|a| a.kind == "url") {
            f.actual.clone_from(&f.url);
        }
        if let Some(s) = ev.screenshots.iter().rev().find(|s| s.auto).or_else(|| ev.screenshots.last()) {
            let p = dir.join(&s.file).display().to_string();
            if s.file.ends_with(".dom.txt") {
                f.dom_snapshot = Some(p);
            } else {
                f.screenshot = Some(p);
            }
        }
    }
    Some(f)
}

/// The quoted name in a target description (`textbox "Email"` → `"Email"`).
#[must_use]
pub fn needle_of(target: &str) -> Option<String> {
    let s = target.find('"')?;
    let e = target[s + 1..].find('"')? + s + 1;
    (e > s + 1).then(|| target[s..=e].to_owned())
}

/// A few lines of a snapshot tree around the first line naming `target`
/// (or its top), `>` marking the match, capped.
#[must_use]
pub fn excerpt(tree: &str, target: Option<&str>) -> String {
    let lines: Vec<&str> = tree.lines().collect();
    let hit = target.and_then(needle_of).and_then(|n| lines.iter().position(|l| l.contains(&n)));
    let (from, to) = match hit {
        Some(i) => (i.saturating_sub(EXCERPT_BEFORE), (i + EXCERPT_AFTER + 1).min(lines.len())),
        None => (0, EXCERPT_TOP.min(lines.len())),
    };
    let mut out = String::new();
    if hit.is_none() && target.is_some() {
        out.push_str("(the target is not in the page's tree; its top:)\n");
    }
    for (i, l) in lines[from..to].iter().enumerate() {
        out.push_str(if Some(from + i) == hit { "> " } else { "  " });
        out.push_str(l);
        out.push('\n');
    }
    if out.chars().count() > EXCERPT_MAX_CHARS {
        out = out.chars().take(EXCERPT_MAX_CHARS).collect::<String>() + "\n…";
    }
    out.trim_end().to_owned()
}

/// [`scrub`] every text of a failure.
pub fn scrub_failure(f: &mut Failure, secrets: &[String]) {
    for s in [&mut f.message].into_iter().chain([&mut f.expected, &mut f.actual, &mut f.dom_excerpt, &mut f.assertion, &mut f.target, &mut f.title].into_iter().flatten()) {
        *s = scrub(s, secrets);
    }
    for c in &mut f.console {
        c.text = scrub(&c.text, secrets);
    }
    for e in &mut f.errors {
        e.message = scrub(&e.message, secrets);
    }
}

/// Mask known secret values and credential-shaped text.
#[must_use]
pub fn scrub(s: &str, secrets: &[String]) -> String {
    astral_mcp::redact::redact_text(&astral_mcp::testrun::scrub(s, secrets))
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::testrun::{Action, Assertion, ConsoleLine, NetEvidence, Shot};
    use serde_json::json;

    fn report() -> Report {
        let mut r = Report::new("20261109-120000-login".into(), "Login".into(), 1, "run".into());
        r.status = Status::Failed;
        r
    }

    fn step(index: usize, status: Status) -> Step {
        Step {
            index,
            name: format!("step {index}"),
            status,
            started_at: 0,
            ended_at: 10,
            duration_ms: 10,
            error: None,
            failed_assertion: None,
            assertions: vec![],
            actions: vec![],
            evidence: Evidence::default(),
        }
    }

    fn action(target: &str, ok: bool) -> Action {
        Action { tool: "click".into(), target: Some(target.into()), detail: None, ok, error: (!ok).then(|| "no element matches".into()), ms: 1, ts: 0, caption: None, point: None, shot: None, navigated: false, guide_shot: None, guide_caption: None }
    }

    #[test]
    fn a_failed_assertion_gives_expected_actual_url_and_console() {
        let mut r = report();
        let mut s = step(2, Status::Failed);
        s.name = "Sign in".into();
        s.error = Some("expect.url failed".into());
        s.actions = vec![action("button \"Sign in\"", true)];
        s.failed_assertion = Some(Assertion { kind: "url".into(), description: "URL contains \"/account\"".into(), pass: false, expected: Some("/account".into()), actual: Some("http://127.0.0.1:4555/login".into()), message: Some("the URL is http://127.0.0.1:4555/login".into()), ts: 0 });
        s.evidence = Evidence {
            url: Some("http://127.0.0.1:4555/login".into()),
            title: Some("Sign in".into()),
            screenshots: vec![Shot { file: "03-step2-failure.png".into(), name: "failure".into(), auto: true, bytes: 1, ts: 0, annotated: false }],
            network: Some(NetEvidence { total: 2, failed: 1, lines: vec![], failing: vec![json!({ "method": "POST", "url": "http://127.0.0.1:4555/api/auth/login", "status": 401 })], truncated: false }),
            console: vec![ConsoleLine { level: "error".into(), kind: None, text: "Login failed".into(), source: None }],
            ..Evidence::default()
        };
        r.steps = vec![step(1, Status::Passed), s];
        let f = of_report(&r, Path::new("/out/login")).unwrap();
        assert_eq!(f.kind, FailureKind::Assertion);
        assert_eq!((f.step, f.step_name.as_deref()), (Some(2), Some("Sign in")));
        assert_eq!((f.expected.as_deref(), f.actual.as_deref()), (Some("/account"), Some("http://127.0.0.1:4555/login")));
        assert_eq!(f.assertion.as_deref(), Some("url: URL contains \"/account\""));
        assert_eq!(f.target.as_deref(), Some("button \"Sign in\""));
        assert_eq!(f.failing_requests[0].status, Some(401));
        assert_eq!(f.console[0].text, "Login failed");
        assert_eq!(f.screenshot.as_deref(), Some(Path::new("/out/login").join("03-step2-failure.png").to_str().unwrap()));
        assert_eq!(steps_of(&r)[1].status, StepStatus::Failed);
    }

    #[test]
    fn a_failed_action_names_its_target_and_lite_runs_point_at_the_dom_snapshot() {
        let mut r = report();
        let mut s = step(1, Status::Failed);
        s.error = Some("no element matches role=button name=\"Pay\"".into());
        s.actions = vec![action("textbox \"Email\"", true), action("button \"Pay\"", false)];
        s.evidence.screenshots = vec![Shot { file: "02-step1-failure.dom.txt".into(), name: "failure".into(), auto: true, bytes: 1, ts: 0, annotated: false }];
        r.steps = vec![s];
        let f = of_report(&r, Path::new("/o")).unwrap();
        assert_eq!(f.kind, FailureKind::Action);
        assert_eq!(f.target.as_deref(), Some("button \"Pay\""));
        assert_eq!(f.dom_snapshot.as_deref(), Some(Path::new("/o").join("02-step1-failure.dom.txt").to_str().unwrap()));
        assert!(f.screenshot.is_none() && f.expected.is_none());
    }

    #[test]
    fn kinds_and_hints() {
        assert_eq!(kind_of("fill did not finish before the script's time ran out", false, false), FailureKind::Timeout);
        assert_eq!(kind_of("astral-test cannot read the OS keychain: …", true, false), FailureKind::Config);
        assert_eq!(kind_of("the environment variable ASTRAL_TEST_X is not set in Astral's process", true, false), FailureKind::Config);
        assert_eq!(kind_of("the browser closed the DevTools connection", false, false), FailureKind::Engine);
        assert_eq!(kind_of("ReferenceError: x is not defined", false, false), FailureKind::Script);
        assert_eq!(kind_of("whatever", false, true), FailureKind::Stopped);
        assert!(hint_for(FailureKind::Config, "keychain").unwrap().contains("ASTRAL_TEST_"));
        assert!(hint_for(FailureKind::Assertion, "x").is_none());
        let mut ok = report();
        ok.status = Status::Passed;
        assert!(of_report(&ok, Path::new("/")).is_none());
    }

    #[test]
    fn excerpts_center_on_the_target() {
        let tree = (0..40).map(|i| if i == 20 { "  - button \"Sign in\" [ref=e20]".to_owned() } else { format!("  - text: line {i}") }).collect::<Vec<_>>().join("\n");
        let e = excerpt(&tree, Some("button \"Sign in\""));
        assert!(e.contains("> ") && e.contains("\"Sign in\""));
        assert!(e.contains("line 14") && !e.contains("line 13") && e.contains("line 30") && !e.contains("line 31"));
        let top = excerpt(&tree, Some("button \"Pay\""));
        assert!(top.starts_with("(the target is not in the page's tree") && top.contains("line 0") && !top.contains("line 25"));
        assert_eq!(needle_of("textbox \"Email\" nth 2").as_deref(), Some("\"Email\""));
        assert_eq!(needle_of("ref e3"), None);
        let long = "x".repeat(10_000);
        assert!(excerpt(&long, None).chars().count() <= EXCERPT_MAX_CHARS + 2);
    }

    #[test]
    fn scrubbing_masks_typed_secrets() {
        assert!(!scrub("value=Hunter2Secret!", &["Hunter2Secret!".into()]).contains("Hunter2Secret!"));
        let mut f = Failure {
            kind: FailureKind::Assertion,
            message: "saw Hunter2Secret!".into(),
            step: None,
            step_name: None,
            assertion: None,
            expected: None,
            actual: Some("Test account: Hunter2Secret!".into()),
            target: None,
            url: None,
            title: None,
            dom_excerpt: Some("- text: Hunter2Secret!".into()),
            console: vec![ConsoleBrief { level: "error".into(), text: "pw Hunter2Secret!".into(), source: None }],
            errors: vec![],
            failing_requests: vec![],
            screenshot: None,
            dom_snapshot: None,
            hint: None,
        };
        scrub_failure(&mut f, &["Hunter2Secret!".into()]);
        assert!(!serde_json::to_string(&f).unwrap().contains("Hunter2Secret!"));
    }

    #[test]
    fn a_url_assertion_takes_the_page_url_as_actual() {
        let mut r = report();
        let mut s = step(1, Status::Failed);
        s.failed_assertion = Some(Assertion { kind: "url".into(), description: "URL contains \"/account\"".into(), pass: false, expected: Some("/account".into()), actual: None, message: None, ts: 0 });
        s.evidence.url = Some("http://127.0.0.1:4555/login".into());
        r.steps = vec![s];
        assert_eq!(of_report(&r, Path::new("/")).unwrap().actual.as_deref(), Some("http://127.0.0.1:4555/login"));
    }
}
