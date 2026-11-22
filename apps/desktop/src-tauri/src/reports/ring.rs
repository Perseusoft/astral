//! The bounded in-memory ring of WARN/ERROR events (a `tracing` layer) and the
//! parser that turns the tail of a previous run's log file back into events.

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::sync::Mutex;

use tracing::field::{Field, Visit};
use tracing_subscriber::layer::Context;
use tracing_subscriber::Layer;

use super::model::{rfc3339_now, Event, MAX_EVENTS};
use super::redact::redact_capped;

static RING: Mutex<VecDeque<Event>> = Mutex::new(VecDeque::new());

fn push(e: Event) {
    let mut g = RING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if g.len() >= MAX_EVENTS {
        g.pop_front();
    }
    g.push_back(e);
}

/// What the ring holds now, oldest first. `try_lock`: a panic hook that fires
/// while this thread holds the ring must not deadlock on it.
#[must_use]
pub fn snapshot() -> Vec<Event> {
    match RING.try_lock() {
        Ok(g) => g.iter().cloned().collect(),
        Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner().iter().cloned().collect(),
        Err(std::sync::TryLockError::WouldBlock) => Vec::new(),
    }
}

#[cfg(test)]
pub fn clear() {
    RING.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clear();
}

#[derive(Default)]
struct Fields {
    message: String,
    rest: String,
}

impl Visit for Fields {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            let _ = write!(self.message, "{value:?}");
        } else {
            let _ = write!(self.rest, " {}={value:?}", field.name());
        }
    }
}

/// Records every WARN and ERROR event (redacted and capped at once) into the ring.
pub struct RingLayer;

impl<S: tracing::Subscriber> Layer<S> for RingLayer {
    fn on_event(&self, event: &tracing::Event<'_>, _ctx: Context<'_, S>) {
        let level = *event.metadata().level();
        if level > tracing::Level::WARN {
            return;
        }
        let mut f = Fields::default();
        event.record(&mut f);
        let text = format!("{}{}", f.message, f.rest);
        push(Event {
            ts: rfc3339_now(),
            level: if level == tracing::Level::ERROR { "ERROR" } else { "WARN" }.to_owned(),
            target: event.metadata().target().to_owned(),
            message: redact_capped(&text, 2000),
        });
    }
}

/// Events from log text in `tracing-subscriber`'s default format
/// (`<rfc3339> <LEVEL> <target>: <message>`); a line that does not start that
/// way continues the previous event. Only WARN and ERROR are kept: INFO lines
/// describe what the user did, and an abnormal-exit report has no business with
/// them. At most [`MAX_EVENTS`] (the last ones).
#[must_use]
pub fn events_from_log(text: &str) -> Vec<Event> {
    let mut events: Vec<Event> = Vec::new();
    // Whether the last start line was kept (a continuation of a dropped line is dropped too).
    let mut keeping = false;
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let (Some(ts), Some(level)) = (parts.next(), parts.next()) else { continue };
        let is_start = ts.len() >= 20 && ts.as_bytes()[4] == b'-' && ts.contains('T') && matches!(level, "ERROR" | "WARN" | "INFO" | "DEBUG" | "TRACE");
        if is_start {
            keeping = matches!(level, "ERROR" | "WARN");
            if !keeping {
                continue;
            }
            let rest = line.splitn(3, char::is_whitespace).nth(2).unwrap_or("").trim_start();
            let rest = rest.strip_prefix(level).unwrap_or(rest).trim_start();
            let (target, message) = rest.split_once(": ").unwrap_or(("", rest));
            events.push(Event { ts: ts.to_owned(), level: level.to_owned(), target: target.to_owned(), message: message.to_owned() });
        } else if keeping {
            if let Some(last) = events.last_mut() {
                if last.message.len() < 4000 {
                    last.message.push(' ');
                    last.message.push_str(line.trim());
                }
            }
        }
    }
    let skip = events.len().saturating_sub(MAX_EVENTS);
    events.drain(..skip);
    events
}

#[cfg(test)]
mod tests {
    use super::*;
    use tracing_subscriber::layer::SubscriberExt;

    #[test]
    fn the_ring_keeps_warn_and_error_only_and_stays_bounded() {
        let _g = TEST_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        clear();
        let sub = tracing_subscriber::registry().with(RingLayer);
        tracing::subscriber::with_default(sub, || {
            tracing::info!("not recorded");
            tracing::warn!(tool = "click", "possible agent loop");
            tracing::error!("bad thing at https://x.io/a?token=zz");
            for i in 0..600 {
                tracing::warn!("w{i}");
            }
        });
        let snap = snapshot();
        assert_eq!(snap.len(), MAX_EVENTS);
        assert!(snap.iter().all(|e| e.level == "WARN"));
        assert_eq!(snap.last().unwrap().message, "w599");
        clear();
        let sub = tracing_subscriber::registry().with(RingLayer);
        tracing::subscriber::with_default(sub, || {
            tracing::warn!(tool = "click", "possible agent loop");
            tracing::error!("bad thing at https://x.io/a?token=zz");
        });
        let snap = snapshot();
        assert_eq!(snap.len(), 2);
        assert_eq!(snap[0].message, "possible agent loop tool=\"click\"");
        assert_eq!(snap[1].message, "bad thing at https://x.io/a");
        assert_eq!(snap[1].level, "ERROR");
        clear();
    }

    pub(crate) static TEST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn log_text_becomes_events() {
        let log = "2026-11-18T10:00:00.100000Z  INFO astral_desktop: astral starting version=\"0.2.6\"\n\
2026-11-18T10:00:01.000000Z  WARN astral_desktop::devmcp: devmcp: refused a bridge error=bad token\n\
2026-11-18T10:00:02.000000Z ERROR astral_desktop: astral panicked panic=boom\n\
   0: backtrace frame\n\
2026-11-18T10:00:03.000000Z  INFO astral_desktop: later\n";
        let ev = events_from_log(log);
        assert_eq!(ev.len(), 2, "INFO lines are not kept: {ev:?}");
        assert_eq!(ev[0].level, "WARN");
        assert_eq!(ev[0].target, "astral_desktop::devmcp");
        assert_eq!(ev[0].message, "devmcp: refused a bridge error=bad token");
        assert_eq!(ev[1].level, "ERROR");
        assert!(ev[1].message.ends_with("panic=boom 0: backtrace frame"));
        assert!(!ev.iter().any(|e| e.message.contains("later") || e.message.contains("starting")));
        // A continuation line of an INFO event is dropped with it.
        assert!(events_from_log("2026-11-18T10:00:00.1Z  INFO a: x\n   continued secret\n").is_empty());
        assert!(events_from_log("garbage\n\n").is_empty());
    }
}
