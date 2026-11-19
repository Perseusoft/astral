//! `--reporter junit`: `<out>/junit.xml`, one `<testcase>` per saved test,
//! in the dialect GitHub Actions test reporters and GitLab read.

use std::fmt::Write as _;
use std::path::PathBuf;

use super::Reporter;
use crate::events::{EngineRef, EnvRef, Event, TestEnd, TestStatus};

pub struct Junit {
    path: PathBuf,
    suite: String,
    engine: Option<EngineRef>,
    env: Option<EnvRef>,
    files: Vec<(String, String)>,
    tests: Vec<TestEnd>,
    started_at: i64,
    duration_ms: u64,
}

impl Junit {
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path, suite: "astral-test".into(), engine: None, env: None, files: Vec::new(), tests: Vec::new(), started_at: 0, duration_ms: 0 }
    }

    /// The document.
    #[must_use]
    pub fn render(&self) -> String {
        let count = |s: TestStatus| self.tests.iter().filter(|t| t.status == s).count();
        let (failures, errors, skipped) = (count(TestStatus::Failed), count(TestStatus::Error), count(TestStatus::Skipped));
        let total_ms = if self.duration_ms > 0 { self.duration_ms } else { self.tests.iter().map(|t| t.duration_ms).sum() };
        let mut x = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        let _ = writeln!(
            x,
            "<testsuites name=\"astral-test\" tests=\"{}\" failures=\"{failures}\" errors=\"{errors}\" skipped=\"{skipped}\" time=\"{}\">",
            self.tests.len(),
            secs(total_ms)
        );
        let _ = writeln!(
            x,
            "  <testsuite name=\"{}\" tests=\"{}\" failures=\"{failures}\" errors=\"{errors}\" skipped=\"{skipped}\" time=\"{}\" timestamp=\"{}\">",
            esc(&self.suite),
            self.tests.len(),
            secs(total_ms),
            esc(&astral_mcp::testrun::utc_string(self.started_at).replace(" UTC", "Z").replace(' ', "T"))
        );
        let mut props: Vec<(&str, String)> = Vec::new();
        if let Some(e) = &self.engine {
            props.push(("engine", format!("{} {}", e.kind, e.product)));
        }
        if let Some(e) = &self.env {
            props.push(("env", format!("{} {}", e.name, e.base_url)));
        }
        if !props.is_empty() {
            x.push_str("    <properties>\n");
            for (k, v) in props {
                let _ = writeln!(x, "      <property name=\"{k}\" value=\"{}\"/>", esc(&v));
            }
            x.push_str("    </properties>\n");
        }
        // The language is a name suffix only when the run had several: the same test id repeats.
        let several_langs = self.tests.iter().filter_map(|t| t.lang.as_deref()).collect::<std::collections::BTreeSet<_>>().len() > 1;
        for t in &self.tests {
            let file = self.files.iter().find(|(id, _)| id == &t.test_id).map(|(_, f)| format!(" file=\"{}\"", esc(f))).unwrap_or_default();
            // One testcase per test × viewport: the viewport is a name suffix.
            let vp = t.viewport.as_ref().map(|v| format!(" [{}]", v.viewport.name)).unwrap_or_default() + &t.lang.as_deref().filter(|_| several_langs).map(|l| format!(" [{l}]")).unwrap_or_default();
            let _ = write!(x, "    <testcase classname=\"{}\" name=\"{}\" time=\"{}\"{file}", esc(&self.suite), esc(&format!("{}: {}{vp}", t.test_id, t.name)), secs(t.duration_ms));
            let mut body = String::new();
            match t.status {
                TestStatus::Passed => {}
                TestStatus::Skipped => {
                    let _ = writeln!(body, "      <skipped message=\"{}\"/>", esc(t.skip_reason.as_deref().unwrap_or("skipped")));
                }
                TestStatus::Failed | TestStatus::Error => {
                    let tag = if t.status == TestStatus::Failed { "failure" } else { "error" };
                    let f = t.failure.as_ref();
                    let msg = f.map_or("failed", |f| f.message.as_str());
                    let kind = f.map(|f| serde_json::to_value(f.kind).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default()).unwrap_or_default();
                    let _ = writeln!(body, "      <{tag} message=\"{}\" type=\"{}\">{}</{tag}>", esc(msg), esc(&kind), esc(&details(t)));
                }
            }
            let mut out: Vec<String> = Vec::new();
            if let Some(h) = &t.report_html {
                out.push(format!("report: {h}"));
            }
            if let Some(v) = &t.viewport {
                out.push(format!("viewport: {}{}", v.viewport.label(), v.emulation.as_ref().map(|e| format!(" ({})", e.line())).unwrap_or_default()));
            }
            for c in &t.layout {
                out.push(c.summary(10));
                if let Some(s) = &c.screenshot {
                    out.push(format!("layout screenshot: {s}"));
                }
            }
            if !out.is_empty() {
                let _ = writeln!(body, "      <system-out>{}</system-out>", esc(&out.join("\n")));
            }
            if body.is_empty() {
                x.push_str("/>\n");
            } else {
                x.push_str(">\n");
                x.push_str(&body);
                x.push_str("    </testcase>\n");
            }
        }
        x.push_str("  </testsuite>\n</testsuites>\n");
        x
    }
}

/// The failure body: the same facts as the NDJSON `failure`, as text.
fn details(t: &TestEnd) -> String {
    let mut s = String::new();
    let Some(f) = &t.failure else { return s };
    if let (Some(n), Some(name)) = (f.step, &f.step_name) {
        let _ = writeln!(s, "step {n} «{name}»");
    }
    let _ = writeln!(s, "{}", f.message);
    for (k, v) in [("assertion", &f.assertion), ("expected", &f.expected), ("actual", &f.actual), ("target", &f.target), ("url", &f.url), ("screenshot", &f.screenshot), ("dom snapshot", &f.dom_snapshot), ("hint", &f.hint)] {
        if let Some(v) = v {
            let _ = writeln!(s, "{k}: {v}");
        }
    }
    for r in &f.failing_requests {
        let _ = writeln!(s, "request: {} {} {}", r.method, r.url, r.status.map_or_else(|| "failed".into(), |c| c.to_string()));
    }
    for c in &f.console {
        let _ = writeln!(s, "console {}: {}", c.level, c.text);
    }
    if let Some(d) = &f.dom_excerpt {
        let _ = writeln!(s, "page:\n{d}");
    }
    s
}

fn secs(ms: u64) -> String {
    format!("{}.{:03}", ms / 1000, ms % 1000)
}

/// XML text/attribute escaping; characters XML 1.0 cannot hold are dropped.
#[must_use]
pub fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if (c as u32) < 0x20 || c == '\u{fffe}' || c == '\u{ffff}' => {}
            c => out.push(c),
        }
    }
    out
}

impl Reporter for Junit {
    fn event(&mut self, ts: i64, e: &Event) {
        match e {
            Event::RunStart(s) => {
                self.suite.clone_from(&s.project.name);
                self.engine = Some(s.engine.clone());
                self.env.clone_from(&s.env);
                self.started_at = ts;
            }
            Event::TestStart(t) => self.files.push((t.test_id.clone(), t.file.clone())),
            Event::TestEnd(t) => self.tests.push(t.clone()),
            Event::RunEnd(r) => self.duration_ms = r.duration_ms,
            Event::StepStart(_) | Event::StepEnd(_) => {}
        }
    }

    fn finish(&mut self) -> Result<Option<PathBuf>, String> {
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
        }
        std::fs::write(&self.path, self.render()).map_err(|e| format!("could not write {}: {e}", self.path.display()))?;
        Ok(Some(self.path.clone()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::testkit::run;

    #[test]
    fn a_testcase_per_test_with_failure_skip_and_escaping() {
        let mut j = Junit::new(PathBuf::from("/nowhere/junit.xml"));
        for e in run() {
            j.event(1_793_806_212_000, &e);
        }
        let x = j.render();
        assert!(x.starts_with("<?xml version=\"1.0\" encoding=\"UTF-8\"?>"));
        assert!(x.contains("<testsuites name=\"astral-test\" tests=\"3\" failures=\"1\" errors=\"0\" skipped=\"1\" time=\"4.100\">"));
        assert!(x.contains("<testsuite name=\"DevLab\""));
        assert!(x.contains("timestamp=\"2026-11-04T15:30:12Z\""), "{x}");
        assert!(x.contains("<testcase classname=\"DevLab\" name=\"home: Home\" time=\"1.500\" file=\"/p/devlab/.astral/tests/home.astral.js\">"));
        assert!(x.contains("<failure message=\"the URL is http://127.0.0.1:4555/login\" type=\"assertion\">step 1 «Sign in»"));
        assert!(x.contains("expected: /account") && x.contains("request: POST http://127.0.0.1:4555/api/auth/login 401"));
        assert!(x.contains("assertion: url: URL contains &quot;/account&quot;"));
        assert!(x.contains("<skipped message=\"env &quot;prod&quot; is protected\"/>"));
        assert!(x.contains("<property name=\"engine\" value=\"cdp HeadlessChrome/142.0.0.0\"/>"));
        assert!(!x.contains('\u{1}'), "control characters are dropped");
        assert_eq!(x.matches("<testcase ").count(), 3);
        assert_eq!(x.matches("</testcase>").count(), 3);
    }

    #[test]
    fn a_testcase_per_viewport_with_a_name_suffix_and_the_layout_in_system_out() {
        let mut j = Junit::new(PathBuf::from("/nowhere/junit.xml"));
        for e in crate::report::testkit::matrix() {
            j.event(1_793_806_212_000, &e);
        }
        let x = j.render();
        assert_eq!(x.matches("<testcase ").count(), 3);
        assert!(x.contains("name=\"home: Home [mobile]\"") && x.contains("name=\"home: Home [desktop]\"") && x.contains("name=\"home: Home [tablet]\""), "{x}");
        assert!(x.contains("tests=\"3\" failures=\"1\""));
        assert!(x.contains("layout [mobile]: failed — 1 error, 0 warnings\n- error small-text p.legal"), "{x}");
        assert!(x.contains("layout screenshot: /out/home@mobile/04-step2-layout-mobile.png"));
        assert!(x.contains("layout [tablet]: skipped — this engine does not lay out pages"), "a skipped check says why: {x}");
        assert!(x.contains("viewport: mobile 390x844 @3x touch (size emulated, dpr emulated, touch emulated, userAgent emulated)"));
        assert!(x.contains("Terms") || !x.contains("<conditions>"), "page text is escaped");
    }

    #[test]
    fn the_language_suffix_appears_only_with_several_languages() {
        let run = |langs: &[&str]| {
            let mut j = Junit::new(PathBuf::from("/nowhere/junit.xml"));
            for (i, l) in langs.iter().enumerate() {
                for mut e in crate::report::testkit::run().into_iter().filter(|e| matches!(e, Event::TestStart(_) | Event::TestEnd(_))).take(2) {
                    match &mut e {
                        Event::TestStart(t) => t.lang = Some((*l).to_owned()),
                        Event::TestEnd(t) => t.lang = Some((*l).to_owned()),
                        _ => {}
                    }
                    j.event(1_793_806_212_000 + i as i64, &e);
                }
            }
            j.render()
        };
        assert!(!run(&["pl"]).contains(" [pl]"), "one language: names as before");
        let two = run(&["en", "pl"]);
        assert!(two.contains(": Home [en]\"") && two.contains(": Home [pl]\""), "{two}");
    }

    #[test]
    fn escaping() {
        assert_eq!(esc("a<b>&\"c'\u{0}\n"), "a&lt;b&gt;&amp;&quot;c&apos;\n");
    }

    #[test]
    fn finish_writes_the_file() {
        let d = tempfile::tempdir().unwrap();
        let mut j = Junit::new(d.path().join("sub/junit.xml"));
        for e in run() {
            j.event(0, &e);
        }
        let p = j.finish().unwrap().unwrap();
        assert!(std::fs::read_to_string(p).unwrap().contains("<testsuites"));
    }
}
