//! Design delta debouncer.
//!
//! Aggregates rapid-fire design deltas into a single [`ComponentConfigDelta`]
//! so the agent is not overwhelmed by per-pixel events.

use std::sync::Mutex;
use std::time::Instant;

use super::ComponentConfigDelta;

/// Debounces [`ComponentConfigDelta`] events, merging those that arrive
/// within `window_ms` of each other into a single accumulated delta.
///
/// SAFETY: uses `std::sync::Mutex` deliberately — `push` and `flush` are
/// synchronous and never hold the lock across an `.await` point. Do NOT
/// add async operations inside the lock without switching to `tokio::sync::Mutex`.
pub struct DesignDebouncer {
    window_ms: u64,
    state: Mutex<DebouncerState>,
}

struct DebouncerState {
    pending: Option<ComponentConfigDelta>,
    last_event: Option<Instant>,
}

impl DesignDebouncer {
    /// Create a new debouncer with the given window in milliseconds.
    pub fn new(window_ms: u64) -> Self {
        Self {
            window_ms,
            state: Mutex::new(DebouncerState {
                pending: None,
                last_event: None,
            }),
        }
    }

    /// Push a new delta.
    ///
    /// Returns `Some(merged)` if the debounce window has elapsed since the
    /// last event (i.e., the previous batch is ready to be emitted).
    /// Returns `None` if the delta was merged into the pending batch.
    pub fn push(&self, delta: ComponentConfigDelta) -> Option<ComponentConfigDelta> {
        let mut state = self.state.lock().expect("debouncer lock poisoned");
        let now = Instant::now();

        let should_flush = match state.last_event {
            Some(last) => now.duration_since(last).as_millis() as u64 >= self.window_ms,
            None => false,
        };

        let flushed = if should_flush {
            state.pending.take()
        } else {
            None
        };

        // Merge incoming delta into pending.
        match state.pending.as_mut() {
            Some(existing) => {
                existing.field_changes.extend(delta.field_changes);
                if delta.layout_change.is_some() {
                    existing.layout_change = delta.layout_change;
                }
                if delta.theme_change.is_some() {
                    existing.theme_change = delta.theme_change;
                }
            }
            None => {
                state.pending = Some(delta);
            }
        }

        state.last_event = Some(now);
        flushed
    }

    /// Force-flush any pending delta regardless of the window.
    pub fn flush(&self) -> Option<ComponentConfigDelta> {
        let mut state = self.state.lock().expect("debouncer lock poisoned");
        state.last_event = None;
        state.pending.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_runtime::input::FieldChange;

    #[test]
    fn test_debouncer_merges_rapid_deltas() {
        let db = DesignDebouncer::new(300);

        let d1 = ComponentConfigDelta {
            field_changes: vec![FieldChange {
                field: "a".into(),
                visible: Some(false),
                position: None,
                style: None,
            }],
            layout_change: None,
            theme_change: None,
        };

        // First push — nothing flushed yet.
        assert!(db.push(d1).is_none());

        let d2 = ComponentConfigDelta {
            field_changes: vec![FieldChange {
                field: "b".into(),
                visible: Some(true),
                position: None,
                style: None,
            }],
            layout_change: None,
            theme_change: None,
        };

        // Immediate second push within the window — still no flush.
        assert!(db.push(d2).is_none());

        // Manual flush should return the merged delta.
        let merged = db.flush().expect("should have pending");
        assert_eq!(merged.field_changes.len(), 2);
    }
}
