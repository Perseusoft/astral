//! Did that action navigate? The settle logic behind every action that may.
//!
//! A click on a link, Enter in a search box, a form submit or
//! `navigate/back/forward/reload` starts a load *asynchronously*: right after
//! the action returns, the old document is still there, still idle, and a
//! naive `wait_for(networkIdle)` reports "idle" about the page that is about
//! to go away (measured on news.ycombinator.com: `met:true, waitedMs:0`).
//!
//! So an action records what the tab showed before it (`Before`: the
//! document id `agent.js` mints per document, and the URL) and then watches
//! (`NavWatch::observe`) for a short window:
//!
//! * if nothing changes within `start_window_ms` — WebKit not loading, same
//!   URL, same document — it did not navigate;
//! * once anything changes, it waits until WebKit stopped loading, the
//!   document is `complete`, no fetch/XHR is in flight and the network has
//!   been quiet for `quiet_ms`, and reports where it landed;
//! * a load that starts and ends with the same document and URL (a download,
//!   a cancelled navigation, a 204) is "did not navigate";
//! * a URL change with the same document is an in-page (SPA) navigation.
//!
//! Pure and synchronous, so it is unit-tested with scripted observations; the
//! server feeds it real ones.

// Product names (WebKit, WebDriver, AppKit) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

use serde::Serialize;

/// The tab before the action.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Before {
    pub url: String,
    /// `agent.js`'s per-document id. Empty when unknown.
    pub doc: String,
}

/// One look at the tab.
#[derive(Debug, Clone, Default)]
pub struct Obs {
    pub elapsed_ms: u64,
    /// WebKit's `isLoading`; `None` when the host cannot tell.
    pub loading: Option<bool>,
    pub url: Option<String>,
    /// `None` while the page cannot be asked (mid-commit).
    pub doc: Option<String>,
    pub ready_state: Option<String>,
    pub inflight: u32,
    pub quiet_ms: i64,
}

/// Where an action landed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Landed {
    pub navigated: bool,
    pub url: String,
    /// A new document (refs from earlier snapshots are stale), as opposed to
    /// an in-page URL change.
    pub new_document: bool,
    /// Loaded and quiet. False when the timeout came first.
    pub settled: bool,
    pub waited_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// Keep watching.
    Pending,
    Done(Landed),
}

#[derive(Debug, Clone)]
pub struct NavWatch {
    before: Before,
    /// How long to wait for a navigation to *start*.
    pub start_window_ms: u64,
    /// How long to wait, in total, for it to settle once started.
    pub timeout_ms: u64,
    /// Network quiet that counts as settled.
    pub quiet_ms: i64,
    changed: bool,
    last_url: Option<String>,
    last_doc: Option<String>,
}

impl NavWatch {
    #[must_use]
    pub fn new(before: Before, start_window_ms: u64, timeout_ms: u64, quiet_ms: i64) -> Self {
        Self { before, start_window_ms, timeout_ms: timeout_ms.max(start_window_ms), quiet_ms, changed: false, last_url: None, last_doc: None }
    }

    #[must_use]
    pub fn started(&self) -> bool {
        self.changed
    }

    pub fn observe(&mut self, o: &Obs) -> Verdict {
        if let Some(u) = &o.url {
            self.last_url = Some(u.clone());
        }
        if let Some(d) = &o.doc {
            self.last_doc = Some(d.clone());
        }
        let url_changed = self.last_url.as_ref().is_some_and(|u| !self.before.url.is_empty() && u != &self.before.url);
        let doc_changed = self.last_doc.as_ref().is_some_and(|d| !self.before.doc.is_empty() && d != &self.before.doc);
        let loading = o.loading.unwrap_or(false);
        if loading || url_changed || doc_changed {
            self.changed = true;
        }
        let landed = |settled: bool| Landed {
            navigated: url_changed || doc_changed,
            url: self.last_url.clone().unwrap_or_else(|| self.before.url.clone()),
            new_document: doc_changed,
            settled,
            waited_ms: o.elapsed_ms,
        };
        if !self.changed {
            return if o.elapsed_ms >= self.start_window_ms { Verdict::Done(landed(true)) } else { Verdict::Pending };
        }
        // Loaded: WebKit is done and the page answers (or, for a page that
        // never answers — a PDF, an error page — WebKit alone says so).
        let loaded = !loading && (o.doc.is_some() || o.loading.is_some()) && o.ready_state.as_deref().is_none_or(|r| r == "complete");
        let quiet = o.inflight == 0 && o.quiet_ms >= self.quiet_ms;
        if loaded && quiet {
            return Verdict::Done(landed(true));
        }
        if o.elapsed_ms >= self.timeout_ms {
            return Verdict::Done(landed(false));
        }
        Verdict::Pending
    }
}

/// How long an action watches for a navigation to start.
pub const ACTION_SETTLE_MS: u64 = 400;
/// `select`: shorter (onchange navigations exist, but are rare).
pub const SELECT_SETTLE_MS: u64 = 150;
/// `navigate/back/forward/reload`: the load is certain, its start is not instant.
pub const NAVIGATE_START_MS: u64 = 2000;
/// Total budget for a started navigation to settle, unless the call says otherwise.
pub const SETTLE_TIMEOUT_MS: u64 = 10_000;
/// Quiet network that counts as settled after an action.
pub const SETTLE_QUIET_MS: i64 = 300;

#[cfg(test)]
mod tests {
    use super::*;

    fn before() -> Before {
        Before { url: "https://a/".into(), doc: "d1".into() }
    }
    fn obs(t: u64, loading: bool, url: &str, doc: Option<&str>, ready: &str, quiet: i64) -> Obs {
        Obs {
            elapsed_ms: t,
            loading: Some(loading),
            url: Some(url.into()),
            doc: doc.map(Into::into),
            ready_state: Some(ready.into()),
            inflight: 0,
            quiet_ms: quiet,
        }
    }

    #[test]
    fn nothing_happens_within_the_window() {
        let mut w = NavWatch::new(before(), 400, 10_000, 300);
        assert_eq!(w.observe(&obs(0, false, "https://a/", Some("d1"), "complete", 9999)), Verdict::Pending);
        assert_eq!(w.observe(&obs(200, false, "https://a/", Some("d1"), "complete", 9999)), Verdict::Pending);
        let Verdict::Done(l) = w.observe(&obs(420, false, "https://a/", Some("d1"), "complete", 9999)) else { panic!() };
        assert!(!l.navigated && l.settled && !w.started());
    }

    #[test]
    fn a_click_that_navigates_waits_for_the_new_document_to_load_and_go_quiet() {
        // The HN bug: idle old page first, the load starts ~100 ms later.
        let mut w = NavWatch::new(before(), 400, 10_000, 300);
        assert_eq!(w.observe(&obs(0, false, "https://a/", Some("d1"), "complete", 5000)), Verdict::Pending);
        assert_eq!(w.observe(&obs(100, true, "https://a/", Some("d1"), "complete", 5000)), Verdict::Pending, "provisional load");
        assert_eq!(w.observe(&obs(300, true, "https://a/next", None, "", 0)), Verdict::Pending, "committing");
        assert_eq!(w.observe(&obs(600, true, "https://a/next", Some("d2"), "interactive", 0)), Verdict::Pending, "loading");
        assert_eq!(w.observe(&obs(900, false, "https://a/next", Some("d2"), "complete", 100)), Verdict::Pending, "not quiet yet");
        let Verdict::Done(l) = w.observe(&obs(1200, false, "https://a/next", Some("d2"), "complete", 400)) else { panic!() };
        assert_eq!(l, Landed { navigated: true, url: "https://a/next".into(), new_document: true, settled: true, waited_ms: 1200 });
    }

    #[test]
    fn a_load_that_commits_nothing_is_not_a_navigation() {
        let mut w = NavWatch::new(before(), 400, 10_000, 300);
        assert_eq!(w.observe(&obs(50, true, "https://a/", Some("d1"), "complete", 0)), Verdict::Pending);
        let Verdict::Done(l) = w.observe(&obs(500, false, "https://a/", Some("d1"), "complete", 400)) else { panic!() };
        assert!(!l.navigated && !l.new_document);
    }

    #[test]
    fn an_in_page_url_change_is_a_navigation_without_a_new_document() {
        let mut w = NavWatch::new(before(), 400, 10_000, 300);
        assert_eq!(w.observe(&obs(50, false, "https://a/#/inbox", Some("d1"), "complete", 10)), Verdict::Pending);
        let Verdict::Done(l) = w.observe(&obs(400, false, "https://a/#/inbox", Some("d1"), "complete", 350)) else { panic!() };
        assert!(l.navigated && !l.new_document && l.settled);
    }

    #[test]
    fn a_slow_page_times_out_unsettled_but_navigated() {
        let mut w = NavWatch::new(before(), 400, 2000, 300);
        assert_eq!(w.observe(&obs(100, true, "https://b/", Some("d2"), "loading", 0)), Verdict::Pending);
        let Verdict::Done(l) = w.observe(&obs(2100, true, "https://b/", Some("d2"), "loading", 0)) else { panic!() };
        assert!(l.navigated && l.new_document && !l.settled);
    }

    #[test]
    fn without_native_state_the_document_id_still_tells() {
        let mut w = NavWatch::new(before(), 400, 10_000, 300);
        let o = |t, doc: Option<&str>, url: &str, quiet| Obs { elapsed_ms: t, loading: None, url: Some(url.into()), doc: doc.map(Into::into), ready_state: Some("complete".into()), inflight: 0, quiet_ms: quiet };
        assert_eq!(w.observe(&o(100, None, "https://a/", 0)), Verdict::Pending, "unreachable mid-commit is not a verdict either way");
        let Verdict::Done(l) = w.observe(&o(700, Some("d9"), "https://a/", 500)) else { panic!() };
        assert!(l.navigated && l.new_document, "a reload keeps the URL but not the document");
    }

    #[test]
    fn inflight_requests_hold_the_settle() {
        let mut w = NavWatch::new(before(), 400, 10_000, 300);
        let mut o = obs(100, false, "https://a/x", Some("d2"), "complete", 1000);
        o.inflight = 2;
        assert_eq!(w.observe(&o), Verdict::Pending);
        o.inflight = 0;
        o.elapsed_ms = 200;
        assert!(matches!(w.observe(&o), Verdict::Done(l) if l.settled && l.navigated));
    }
}
