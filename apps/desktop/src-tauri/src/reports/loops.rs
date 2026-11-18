//! Agent-loop detection and the per-session call list of an `mcp` report.
//!
//! A loop is the same tool with the same arguments (compared by hash; the
//! arguments themselves are never kept) at least [`THRESHOLD`] times within
//! [`WINDOW_MS`] from one session. The first crossing for a key is a WARN; the
//! first crossing for a (session, tool) is also an `mcp` report.

use std::collections::{HashMap, HashSet, VecDeque};

use astral_mcp::server::ToolCall;

use super::model::{rfc3339_from_ms, Call, McpInfo, MAX_CALLS};

pub const THRESHOLD: usize = 8;
pub const WINDOW_MS: i64 = 60_000;
/// Distinct (tool, arguments) keys tracked per session before the table resets.
const MAX_KEYS: usize = 256;

/// What the caller must do about a call just recorded.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Verdict {
    /// Log `possible agent loop` at WARN.
    pub warn: bool,
    /// File an `mcp` report (first time for this session and tool).
    pub report: bool,
    /// How many identical calls are inside the window.
    pub count: usize,
}

#[derive(Default)]
struct Session {
    client: Option<String>,
    recent: HashMap<(String, u64), VecDeque<i64>>,
    warned: HashSet<(String, u64)>,
    reported_tools: HashSet<String>,
    calls: VecDeque<Call>,
    count: u64,
}

#[derive(Default)]
pub struct LoopDetector {
    sessions: HashMap<u64, Session>,
    /// The session most recently active, for a manual report's `mcp` block.
    last: Option<u64>,
}

impl LoopDetector {
    pub fn client_connected(&mut self, session: u64, name: Option<String>) {
        let s = self.sessions.entry(session).or_default();
        if name.is_some() {
            s.client = name;
        }
    }

    /// Record one finished call.
    pub fn record(&mut self, call: &ToolCall) -> Verdict {
        let (session, tool, ts_ms) = (call.session_id, call.tool.as_str(), call.ts);
        self.last = Some(session);
        let s = self.sessions.entry(session).or_default();
        if s.client.is_none() {
            s.client.clone_from(&call.client);
        }
        s.count += 1;
        if s.calls.len() >= MAX_CALLS {
            s.calls.pop_front();
        }
        s.calls.push_back(Call { ts: rfc3339_from_ms(ts_ms), tool: tool.to_owned(), outcome: call.outcome.to_owned(), ms: call.ms });
        if s.recent.len() >= MAX_KEYS {
            s.recent.clear();
            s.warned.clear();
        }
        let key = (tool.to_owned(), call.args_hash);
        let q = s.recent.entry(key.clone()).or_default();
        q.push_back(ts_ms);
        while q.front().is_some_and(|t| ts_ms - *t > WINDOW_MS) {
            q.pop_front();
        }
        let count = q.len();
        if count < THRESHOLD {
            s.warned.remove(&key);
            return Verdict { count, ..Verdict::default() };
        }
        let warn = s.warned.insert(key);
        let report = s.reported_tools.insert(tool.to_owned());
        Verdict { warn, report, count }
    }

    /// The `mcp` block for a report about `session` (its client and calls).
    #[must_use]
    pub fn info(&self, session: u64) -> Option<McpInfo> {
        let s = self.sessions.get(&session)?;
        Some(McpInfo { clients: s.client.iter().cloned().collect(), calls: s.calls.iter().cloned().collect() })
    }

    /// The block for whichever session was last active.
    #[must_use]
    pub fn latest_info(&self) -> Option<McpInfo> {
        self.last.and_then(|id| self.info(id))
    }

    /// Forget a session; returns how many calls it made.
    pub fn end(&mut self, session: u64) -> u64 {
        self.sessions.remove(&session).map_or(0, |s| s.count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(session: u64, tool: &str, hash: u64, ts: i64) -> ToolCall {
        ToolCall { session_id: session, client: Some("claude-code".into()), tool: tool.into(), args_hash: hash, outcome: "ok", ms: 5, ts }
    }

    fn feed(d: &mut LoopDetector, session: u64, tool: &str, hash: u64, n: usize, start: i64, step: i64) -> Vec<Verdict> {
        (0..n).map(|i| d.record(&call(session, tool, hash, start + step * i as i64))).collect()
    }

    #[test]
    fn the_eighth_identical_call_inside_a_minute_trips_it_and_the_seventh_does_not() {
        let mut d = LoopDetector::default();
        let v = feed(&mut d, 1, "click", 42, 8, 0, 1000);
        assert!(v[..7].iter().all(|v| !v.warn && !v.report), "{v:?}");
        assert_eq!(v[7], Verdict { warn: true, report: true, count: 8 });
    }

    #[test]
    fn calls_spread_beyond_the_window_never_trip() {
        let mut d = LoopDetector::default();
        // One call every 10 s: at most 7 inside 60 s (0..=60 s inclusive is 7 points).
        let v = feed(&mut d, 1, "click", 1, 40, 0, 10_000);
        assert!(v.iter().all(|v| !v.warn && v.count <= 7), "{:?}", v.iter().map(|v| v.count).max());
    }

    #[test]
    fn different_arguments_or_tools_or_sessions_do_not_add_up() {
        let mut d = LoopDetector::default();
        for i in 0..20u64 {
            assert!(!d.record(&call(1, "click", i, i as i64)).warn);
        }
        for i in 0..7 {
            d.record(&call(1, "read_page", 9, 100 + i));
            d.record(&call(2, "read_page", 9, 100 + i));
        }
        assert!(!d.record(&call(1, "snapshot", 9, 200)).warn);
        assert!(!d.record(&call(3, "read_page", 9, 200)).warn);
    }

    #[test]
    fn it_warns_once_per_burst_and_reports_once_per_session_and_tool() {
        let mut d = LoopDetector::default();
        let v = feed(&mut d, 1, "click", 7, 20, 0, 100);
        assert_eq!(v.iter().filter(|v| v.warn).count(), 1);
        assert_eq!(v.iter().filter(|v| v.report).count(), 1);
        // A second burst later: warns again, but the report was already filed...
        let v2 = feed(&mut d, 1, "click", 7, 10, 10 * 60_000, 100);
        assert_eq!(v2.iter().filter(|v| v.warn).count(), 1);
        assert_eq!(v2.iter().filter(|v| v.report).count(), 0);
        // ...while another tool in the same session and the same tool in another session each report.
        assert!(feed(&mut d, 1, "type", 7, 8, 0, 100)[7].report);
        assert!(feed(&mut d, 2, "click", 7, 8, 0, 100)[7].report);
    }

    #[test]
    fn the_call_list_is_bounded_and_holds_no_arguments() {
        let mut d = LoopDetector::default();
        feed(&mut d, 1, "click", 3, 400, 0, 1);
        let info = d.info(1).unwrap();
        assert_eq!(info.calls.len(), MAX_CALLS);
        assert_eq!(info.clients, vec!["claude-code".to_owned()]);
        let json = serde_json::to_string(&info).unwrap();
        assert!(!json.contains("args") && !json.contains("hash"));
        assert_eq!(d.end(1), 400);
        assert!(d.info(1).is_none());
    }
}
