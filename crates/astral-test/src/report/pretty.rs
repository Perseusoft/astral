//! `--reporter pretty`: for a person at a terminal (or a CI log).
//!
//! ```text
//! astral-test 0.1.10 · DevLab · env local (http://127.0.0.1:4555/) · cdp HeadlessChrome/142 (412 ms)
//!  PASS  home   Home  (1 step, 1.5 s)
//!  FAIL  login  Login  (2.3 s)
//!        step 1 «Sign in»: the URL is http://127.0.0.1:4555/login
//!          expected  /account
//!          actual    http://127.0.0.1:4555/login
//!          …
//! 3 tests: 1 passed, 1 failed, 1 skipped · 4.1 s
//! ```
//!
//! Live step lines only on a terminal; colors only when enabled.

use std::fmt::Write as _;
use std::io::Write;

use super::Reporter;
use crate::events::{Event, RunStatus, StepStatus, TestEnd, TestStatus};

pub struct Pretty {
    w: Box<dyn Write + Send>,
    color: bool,
    live: bool,
}

const GREEN: &str = "32";
const RED: &str = "31";
const YELLOW: &str = "33";
const MAGENTA: &str = "35";
const DIM: &str = "2";
const BOLD: &str = "1";

impl Pretty {
    #[must_use]
    pub fn new(w: Box<dyn Write + Send>, color: bool, live: bool) -> Self {
        Self { w, color, live }
    }

    fn paint(&self, code: &str, s: &str) -> String {
        if self.color {
            format!("\x1b[{code}m{s}\x1b[0m")
        } else {
            s.to_owned()
        }
    }

    fn test_end(&self, t: &TestEnd) -> String {
        let (label, code) = match t.status {
            TestStatus::Passed => (" PASS ", GREEN),
            TestStatus::Failed => (" FAIL ", RED),
            TestStatus::Skipped => (" SKIP ", YELLOW),
            TestStatus::Error => (" ERROR", MAGENTA),
        };
        let mut s = String::new();
        let steps = match t.steps.len() {
            0 => String::new(),
            1 => "1 step, ".into(),
            n => format!("{n} steps, "),
        };
        let time = if t.status == TestStatus::Skipped { String::new() } else { self.paint(DIM, &format!("  ({steps}{})", dur(t.duration_ms))) };
        let _ = writeln!(s, "{} {}  {}{time}", self.paint(&format!("{BOLD};{code}"), label), self.paint(BOLD, &t.test_id), t.name);
        if let Some(r) = &t.skip_reason {
            let _ = writeln!(s, "        {}", self.paint(DIM, r));
        }
        for w in &t.warnings {
            let _ = writeln!(s, "        {} {w}", self.paint(YELLOW, "warning:"));
        }
        if let Some(f) = &t.failure {
            let at = match (f.step, &f.step_name) {
                (Some(n), Some(name)) => format!("step {n} «{name}»: "),
                _ => String::new(),
            };
            let _ = writeln!(s, "        {}{}", at, self.paint(RED, &f.message));
            let row = |s: &mut String, k: &str, v: &str| {
                let _ = writeln!(s, "          {} {v}", self.paint(DIM, &format!("{k:<10}")));
            };
            for (k, v) in [("assertion", &f.assertion), ("expected", &f.expected), ("actual", &f.actual), ("target", &f.target), ("url", &f.url)] {
                if let Some(v) = v {
                    row(&mut s, k, v);
                }
            }
            for r in f.failing_requests.iter().take(3) {
                row(&mut s, "request", &format!("{} {} {}", r.method, r.url, r.status.map_or_else(|| "failed".into(), |c| c.to_string())));
            }
            for c in f.console.iter().take(3) {
                row(&mut s, "console", &format!("{} {}", c.level, c.text));
            }
            for e in f.errors.iter().take(3) {
                row(&mut s, "error", &format!("{} {}", e.kind, e.message));
            }
            if let Some(d) = &f.dom_excerpt {
                row(&mut s, "page", "");
                for l in d.lines().take(18) {
                    let _ = writeln!(s, "            {l}");
                }
            }
            for (k, v) in [("screenshot", &f.screenshot), ("dom", &f.dom_snapshot), ("hint", &f.hint)] {
                if let Some(v) = v {
                    row(&mut s, k, v);
                }
            }
        }
        if t.status != TestStatus::Passed {
            if let Some(h) = &t.report_html {
                let _ = writeln!(s, "          {} {h}", self.paint(DIM, &format!("{:<10}", "report")));
            }
        }
        s
    }
}

fn dur(ms: u64) -> String {
    if ms < 1000 {
        format!("{ms} ms")
    } else {
        format!("{}.{} s", ms / 1000, (ms % 1000) / 100)
    }
}

impl Reporter for Pretty {
    fn event(&mut self, _ts: i64, e: &Event) {
        let text = match e {
            Event::RunStart(r) => {
                let env = r.env.as_ref().map(|e| format!(" · env {} ({}){}", e.name, e.base_url, if e.protected { ", protected" } else { "" })).unwrap_or_default();
                let n = r.tests.len();
                format!(
                    "{} {} · {}{env} · {} {} ({})\n{}\n",
                    self.paint(BOLD, &r.runner.name),
                    r.runner.version,
                    r.project.name,
                    r.engine.kind,
                    r.engine.product,
                    if r.engine.launched { format!("started in {}", dur(r.engine.start_ms)) } else { format!("connected in {}", dur(r.engine.start_ms)) },
                    self.paint(DIM, &format!("{n} test{}", if n == 1 { "" } else { "s" })),
                )
            }
            Event::TestStart(t) if self.live => self.paint(DIM, &format!("  … {} ({}/{})\n", t.test_id, t.index, t.total)),
            Event::StepEnd(s) if self.live => {
                let mark = if s.status == StepStatus::Passed { self.paint(GREEN, "ok  ") } else { self.paint(RED, "fail") };
                self.paint(DIM, &format!("    {mark} step {} {} ({})\n", s.step, s.name, dur(s.duration_ms)))
            }
            Event::TestStart(_) | Event::StepStart(_) | Event::StepEnd(_) => String::new(),
            Event::TestEnd(t) => self.test_end(t),
            Event::RunEnd(r) => {
                let t = r.totals;
                let mut parts = vec![format!("{} passed", t.passed)];
                if t.failed > 0 {
                    parts.push(self.paint(RED, &format!("{} failed", t.failed)));
                }
                if t.errors > 0 {
                    parts.push(self.paint(MAGENTA, &format!("{} errors", t.errors)));
                }
                if t.skipped > 0 {
                    parts.push(self.paint(YELLOW, &format!("{} skipped", t.skipped)));
                }
                let mut s = format!("\n{} test{}: {} · {}", t.tests, if t.tests == 1 { "" } else { "s" }, parts.join(", "), dur(r.duration_ms));
                if let Some(o) = &r.out {
                    let _ = write!(s, " · artifacts in {o}");
                }
                if let Some(j) = &r.junit {
                    let _ = write!(s, " · {j}");
                }
                s.push('\n');
                if let Some(e) = &r.error {
                    let _ = writeln!(s, "{} {}", self.paint(&format!("{BOLD};{RED}"), "error:"), e.message);
                    if let Some(h) = &e.hint {
                        let _ = writeln!(s, "{} {h}", self.paint(DIM, "hint:"));
                    }
                } else if r.status == RunStatus::Passed {
                    s = s.replacen('\n', "", 1);
                    s = format!("\n{}", self.paint(GREEN, s.trim_start()));
                    s.push('\n');
                }
                s
            }
        };
        if !text.is_empty() {
            let _ = self.w.write_all(text.as_bytes());
            let _ = self.w.flush();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::testkit::{run, Buf};

    fn render(color: bool, live: bool) -> String {
        let buf = Buf::default();
        let mut p = Pretty::new(Box::new(buf.clone()), color, live);
        for e in run() {
            p.event(0, &e);
        }
        buf.text()
    }

    #[test]
    fn plain_output_for_a_log() {
        let t = render(false, false);
        assert!(!t.contains('\x1b'), "no colors when off");
        assert!(t.starts_with("astral-test 0.1.10 · DevLab · env local (http://127.0.0.1:4555/) · cdp HeadlessChrome/142.0.0.0 (started in 412 ms)"));
        assert!(t.contains(" PASS  home  Home  (1 step, 1.5 s)"));
        assert!(t.contains(" FAIL  login  Login  (1 step, 2.2 s)"));
        assert!(t.contains("step 1 «Sign in»: the URL is http://127.0.0.1:4555/login"));
        assert!(t.contains("expected   /account") && t.contains("request    POST http://127.0.0.1:4555/api/auth/login 401"));
        assert!(t.contains("> - button \"Sign in\" [ref=e5]"));
        assert!(t.contains(" SKIP  prod-only  Prod only\n        env \"prod\" is protected"));
        assert!(t.contains("3 tests: 1 passed, 1 failed, 1 skipped · 4.1 s · artifacts in /out · /out/junit.xml"));
        assert!(!t.contains("ok   step"), "no live step lines off a terminal");
    }

    #[test]
    fn terminal_output_is_colored_and_live() {
        let t = render(true, true);
        assert!(t.contains("\x1b[1;32m PASS \x1b[0m"));
        assert!(t.contains("step 1 Open the home page (120 ms)"));
    }
}
