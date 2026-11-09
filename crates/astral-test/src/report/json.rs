//! `--reporter json`: one event per line on stdout, flushed per line so an
//! agent reading the pipe sees each step as it ends.

use std::io::Write;

use super::Reporter;
use crate::events::Event;

pub struct Ndjson {
    w: Box<dyn Write + Send>,
}

impl Ndjson {
    #[must_use]
    pub fn new(w: Box<dyn Write + Send>) -> Self {
        Self { w }
    }
}

impl Reporter for Ndjson {
    fn event(&mut self, ts: i64, e: &Event) {
        let _ = writeln!(self.w, "{}", e.to_line(ts));
        let _ = self.w.flush();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::SCHEMA_VERSION;
    use crate::report::testkit::{run, Buf};
    use serde_json::Value;

    #[test]
    fn one_valid_json_object_per_line_in_order_ending_with_run_end() {
        let buf = Buf::default();
        let mut r = Ndjson::new(Box::new(buf.clone()));
        for e in run() {
            r.event(42, &e);
        }
        let text = buf.text();
        let lines: Vec<Value> = text.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        let types: Vec<&str> = lines.iter().map(|v| v["type"].as_str().unwrap()).collect();
        assert_eq!(types, ["run_start", "test_start", "step_start", "step_end", "test_end", "test_start", "test_end", "test_end", "run_end"]);
        assert!(lines.iter().all(|v| v["schemaVersion"] == SCHEMA_VERSION && v["ts"] == 42));
        let failed = &lines[6];
        assert_eq!(failed["failure"]["expected"], "/account");
        assert_eq!(failed["failure"]["domExcerpt"], "> - button \"Sign in\" [ref=e5]");
        assert_eq!(lines[8]["exitCode"], 1);
        assert!(text.ends_with('\n'));
    }
}
