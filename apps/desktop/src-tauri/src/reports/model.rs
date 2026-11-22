//! The `astral-report/1` wire shape (`docs/Astral_Error_Reports.md`) and the
//! caps the gateway enforces. [`Report::finalize`] is the one place every
//! string is redacted and every field capped, so nothing that is stored or sent
//! skipped it.

use serde::{Deserialize, Serialize};

use super::redact::{cap_utf16, redact, redact_capped};

pub const SCHEMA: &str = "astral-report/1";
/// The gateway answers 413 above this.
pub const MAX_BODY_BYTES: usize = 262_144;
/// Stay clear of the limit: the envelope is added after measuring.
const BODY_BUDGET: usize = 250_000;
pub const MAX_EVENTS: usize = 500;
pub const MAX_CALLS: usize = 300;
pub const MAX_CLIENTS: usize = 16;
const MAX_SUMMARY: usize = 500;
const MAX_MESSAGE: usize = 2000;
const MAX_TARGET: usize = 128;
const MAX_TOOL: usize = 64;
const MAX_CLIENT: usize = 64;
const MAX_NOTE: usize = 2000;
const MAX_OS_VERSION: usize = 64;
const MAX_APP_VERSION: usize = 32;
const MAX_SESSION_ID: usize = 64;
const MAX_MS: u64 = 86_400_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Crash,
    AbnormalExit,
    Error,
    Mcp,
    Manual,
}

impl Kind {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Crash => "crash",
            Self::AbnormalExit => "abnormal_exit",
            Self::Error => "error",
            Self::Mcp => "mcp",
            Self::Manual => "manual",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Event {
    pub ts: String,
    /// `ERROR` | `WARN` | `INFO`
    pub level: String,
    pub target: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Call {
    pub ts: String,
    pub tool: String,
    /// `ok` | `error` | `denied`
    pub outcome: String,
    pub ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpInfo {
    pub clients: Vec<String>,
    pub calls: Vec<Call>,
}

/// The body of `POST /v1/reports`. No other top-level key may exist: the gateway
/// answers 400 to one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Report {
    pub schema: String,
    pub kind: Kind,
    pub fingerprint: String,
    pub app_version: String,
    pub os: String,
    pub os_version: String,
    pub arch: String,
    pub session_id: String,
    pub occurred_at: String,
    pub summary: String,
    pub events: Vec<Event>,
    pub mcp: Option<McpInfo>,
    pub note: Option<String>,
}

/// RFC 3339 UTC, the form the gateway parses.
#[must_use]
pub fn rfc3339_now() -> String {
    rfc3339_from_ms(now_ms())
}

#[must_use]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0))
}

#[must_use]
pub fn rfc3339_from_ms(ms: i64) -> String {
    use time::format_description::well_known::Rfc3339;
    time::OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .ok()
        .and_then(|t| t.format(&Rfc3339).ok())
        .unwrap_or_else(|| "1970-01-01T00:00:00Z".to_owned())
}

/// `kind` plus the first error or panic message with its digits stripped, so
/// the same fault at another line or port groups together. Hex SHA-256, 64 chars.
#[must_use]
pub fn fingerprint(kind: Kind, message: &str) -> String {
    let normalized: String = redact(message).chars().filter(|c| !c.is_ascii_digit()).collect::<String>().trim().to_lowercase();
    let input = format!("{}\n{normalized}", kind.as_str());
    let d = ring::digest::digest(&ring::digest::SHA256, input.as_bytes());
    d.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

/// `macos` | `windows` | `linux`
#[must_use]
pub fn os_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    }
}

/// `aarch64` | `x86_64` (the gateway's two values).
#[must_use]
pub fn arch_name() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "aarch64"
    } else {
        "x86_64"
    }
}

static OS_VERSION: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Ask the OS for its version (a process spawn on macOS). Call it off the hot
/// path, at launch; [`os_version`] never does it itself.
pub fn warm_os_version() {
    OS_VERSION.get_or_init(|| {
        let raw = if cfg!(target_os = "macos") {
            std::process::Command::new("sw_vers").arg("-productVersion").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
        } else if cfg!(target_os = "linux") {
            std::fs::read_to_string("/etc/os-release")
                .ok()
                .and_then(|s| s.lines().find_map(|l| l.strip_prefix("PRETTY_NAME=").map(|v| v.trim_matches('"').to_owned())))
        } else {
            None
        };
        raw.filter(|v| !v.is_empty()).unwrap_or_else(|| "unknown".to_owned())
    });
}

/// The OS version if [`warm_os_version`] has run, else `unknown`. Safe in a panic hook.
#[must_use]
pub fn os_version() -> String {
    OS_VERSION.get().cloned().unwrap_or_else(|| "unknown".to_owned())
}

impl Report {
    /// A report for the running app: version, OS and session filled in.
    #[must_use]
    pub fn new(kind: Kind, summary: &str, events: Vec<Event>, mcp: Option<McpInfo>, note: Option<String>) -> Self {
        Self {
            schema: SCHEMA.to_owned(),
            kind,
            fingerprint: String::new(),
            app_version: env!("CARGO_PKG_VERSION").to_owned(),
            os: os_name().to_owned(),
            os_version: os_version(),
            arch: arch_name().to_owned(),
            session_id: super::session_id(),
            occurred_at: rfc3339_now(),
            summary: summary.to_owned(),
            events,
            mcp,
            note,
        }
    }

    /// Redact every string, enforce every cap, compute the fingerprint (from the
    /// first event when there is one, else the summary) and shrink the events
    /// until the body fits [`MAX_BODY_BYTES`]. Idempotent.
    #[must_use]
    pub fn finalize(mut self) -> Self {
        self.schema = SCHEMA.to_owned();
        self.app_version = cap_utf16(&self.app_version, MAX_APP_VERSION);
        self.os_version = redact_capped(&self.os_version, MAX_OS_VERSION);
        self.session_id = cap_utf16(&self.session_id, MAX_SESSION_ID);
        self.summary = redact_capped(&self.summary, MAX_SUMMARY);
        self.note = self.note.take().map(|n| redact_capped(&n, MAX_NOTE)).filter(|n| !n.trim().is_empty());
        let skip = self.events.len().saturating_sub(MAX_EVENTS);
        self.events = self
            .events
            .drain(..)
            .skip(skip)
            .map(|e| Event {
                ts: e.ts,
                level: match e.level.as_str() {
                    "ERROR" | "WARN" => e.level,
                    _ => "INFO".to_owned(),
                },
                target: redact_capped(&e.target, MAX_TARGET),
                message: redact_capped(&e.message, MAX_MESSAGE),
            })
            .collect();
        if let Some(m) = self.mcp.take() {
            let skip = m.calls.len().saturating_sub(MAX_CALLS);
            let mut clients: Vec<String> = m.clients.iter().map(|c| redact_capped(c, MAX_CLIENT)).collect();
            clients.dedup();
            clients.truncate(MAX_CLIENTS);
            self.mcp = Some(McpInfo {
                clients,
                calls: m
                    .calls
                    .into_iter()
                    .skip(skip)
                    .map(|c| Call {
                        ts: c.ts,
                        tool: redact_capped(&c.tool, MAX_TOOL),
                        outcome: match c.outcome.as_str() {
                            "ok" | "denied" => c.outcome,
                            _ => "error".to_owned(),
                        },
                        ms: c.ms.min(MAX_MS),
                    })
                    .collect(),
            });
        }
        let first = self.events.iter().find(|e| e.level == "ERROR").map(|e| e.message.clone()).unwrap_or_else(|| self.summary.clone());
        let basis = if self.kind == Kind::Manual { self.note.clone().unwrap_or_else(|| self.summary.clone()) } else if self.kind == Kind::Mcp { self.summary.clone() } else { first };
        self.fingerprint = fingerprint(self.kind, &basis);
        while self.events.len() > 1 && serde_json::to_vec(&self).map_or(0, |b| b.len()) > BODY_BUDGET {
            let cut = self.events.len() / 4 + 1;
            self.events.drain(..cut.min(self.events.len() - 1));
        }
        self
    }

    /// The exact bytes `POST /v1/reports` carries (and what "View" shows, pretty-printed).
    ///
    /// # Errors
    ///
    /// When serialization fails (it cannot for these types).
    pub fn to_body(&self) -> Result<Vec<u8>, String> {
        serde_json::to_vec(self).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(level: &str, msg: &str) -> Event {
        Event { ts: "2026-11-18T10:00:00Z".into(), level: level.into(), target: "t".into(), message: msg.into() }
    }

    #[test]
    fn the_payload_has_exactly_the_contract_keys() {
        let r = Report::new(Kind::Crash, "boom", vec![ev("ERROR", "x")], None, None).finalize();
        let v: serde_json::Value = serde_json::from_slice(&r.to_body().unwrap()).unwrap();
        let mut keys: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        let mut want = vec!["schema", "kind", "fingerprint", "app_version", "os", "os_version", "arch", "session_id", "occurred_at", "summary", "events", "mcp", "note"];
        want.sort_unstable();
        assert_eq!(keys, want);
        assert_eq!(v["schema"], "astral-report/1");
        assert_eq!(v["kind"], "crash");
        assert!(v["mcp"].is_null() && v["note"].is_null());
        assert_eq!(v["fingerprint"].as_str().unwrap().len(), 64);
        assert!(["macos", "windows", "linux"].contains(&v["os"].as_str().unwrap()));
        assert!(["aarch64", "x86_64"].contains(&v["arch"].as_str().unwrap()));
        // RFC 3339 and a valid event shape.
        assert!(v["occurred_at"].as_str().unwrap().ends_with('Z'));
        assert_eq!(v["events"][0]["level"], "ERROR");
        assert_eq!(serde_json::to_value(Kind::AbnormalExit).unwrap(), "abnormal_exit");
    }

    #[test]
    fn every_field_cap_holds() {
        let long = "word ".repeat(1000);
        let events: Vec<Event> = (0..800).map(|i| Event { ts: "t".into(), level: if i % 2 == 0 { "DEBUG".into() } else { "WARN".into() }, target: long.clone(), message: long.clone() }).collect();
        let calls: Vec<Call> = (0..500).map(|_| Call { ts: "t".into(), tool: long.clone(), outcome: "weird".into(), ms: u64::MAX }).collect();
        let mcp = McpInfo { clients: (0..40).map(|i| format!("{i}{long}")).collect(), calls };
        let mut r = Report::new(Kind::Mcp, &long, events, Some(mcp), Some(long.clone()));
        r.app_version = "9".repeat(80);
        r.session_id = "s".repeat(200);
        r.os_version = long.clone();
        let r = r.finalize();
        assert!(r.summary.chars().count() <= 500);
        assert!(r.events.len() <= MAX_EVENTS);
        assert!(r.events.iter().all(|e| e.message.chars().count() <= 2000 && e.target.chars().count() <= 128 && ["ERROR", "WARN", "INFO"].contains(&e.level.as_str())));
        let m = r.mcp.as_ref().unwrap();
        assert!(m.calls.len() <= MAX_CALLS && m.clients.len() <= MAX_CLIENTS);
        assert!(m.clients.iter().all(|c| c.chars().count() <= 64));
        assert!(m.calls.iter().all(|c| c.tool.chars().count() <= 64 && c.ms <= 86_400_000 && c.outcome == "error"));
        assert!(r.note.as_ref().unwrap().chars().count() <= 2000);
        assert!(r.app_version.len() <= 32 && r.session_id.len() <= 64 && r.os_version.chars().count() <= 64);
        assert!(r.to_body().unwrap().len() <= MAX_BODY_BYTES);
    }

    #[test]
    fn caps_count_utf16_units_for_every_field() {
        let emoji = "😀".repeat(3000);
        let u = |s: &str| s.encode_utf16().count();
        let events: Vec<Event> = (0..5).map(|_| Event { ts: "t".into(), level: "ERROR".into(), target: emoji.clone(), message: emoji.clone() }).collect();
        let mcp = McpInfo { clients: vec![emoji.clone()], calls: vec![Call { ts: "t".into(), tool: emoji.clone(), outcome: "ok".into(), ms: 1 }] };
        let mut r = Report::new(Kind::Mcp, &emoji, events, Some(mcp), Some(emoji.clone()));
        r.app_version = emoji.clone();
        r.session_id = emoji.clone();
        r.os_version = emoji.clone();
        let r = r.finalize();
        assert!(u(&r.summary) <= 500 && u(&r.note.clone().unwrap()) <= 2000);
        assert!(r.events.iter().all(|e| u(&e.message) <= 2000 && u(&e.target) <= 128));
        let m = r.mcp.unwrap();
        assert!(m.clients.iter().all(|c| u(c) <= 64) && m.calls.iter().all(|c| u(&c.tool) <= 64));
        assert!(u(&r.app_version) <= 32 && u(&r.session_id) <= 64 && u(&r.os_version) <= 64);
    }

    #[test]
    fn a_huge_event_list_is_shrunk_to_fit_the_body_limit() {
        // 500 events of 2000 distinct characters each is about a megabyte.
        let events: Vec<Event> = (0..500).map(|i| ev("ERROR", &format!("{i} {}", "ab cd ".repeat(330)))).collect();
        let r = Report::new(Kind::Crash, "boom", events, None, None).finalize();
        assert!(r.to_body().unwrap().len() <= MAX_BODY_BYTES);
        assert!(!r.events.is_empty());
    }

    #[test]
    fn fingerprints_ignore_digits_and_separate_kinds() {
        assert_eq!(fingerprint(Kind::Error, "failed on port 4030 after 12 tries"), fingerprint(Kind::Error, "failed on port 4031 after 3 tries"));
        assert_ne!(fingerprint(Kind::Error, "failed"), fingerprint(Kind::Crash, "failed"));
        assert_ne!(fingerprint(Kind::Error, "failed a"), fingerprint(Kind::Error, "failed b"));
    }

    #[test]
    fn finalize_redacts_and_is_idempotent() {
        let r = Report::new(Kind::Manual, "see https://x.io/p?token=abc", vec![ev("ERROR", "Bearer abc.def at jane@x.io")], None, Some("my mail is jane@x.io".into())).finalize();
        assert_eq!(r.summary, "see https://x.io/p");
        assert_eq!(r.events[0].message, "Bearer [redacted] at [email]");
        assert_eq!(r.note.as_deref(), Some("my mail is [email]"));
        assert_eq!(r.clone().finalize(), r);
    }
}
