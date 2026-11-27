//! `refresh_capture` feeds the user's devtools drawer (`feed.rs`) and the
//! agent's log (`hub.rs`) separately: a tab the drawer watches but no agent
//! can reach fills the feed and leaves the agent's log empty, and the feed
//! keeps the first document's activity after a reload.

use std::sync::Mutex;
use std::time::Duration;

use astral_mcp::feed::Activity as FeedActivity;
use astral_mcp::hub::{DevHub, NetworkQuery};
use astral_mcp::policy::Settings;
use astral_mcp::server::{refresh_capture, Activity, ClientEvent, Host, NavAction, TabInfo};
use serde_json::json;
use url::Url;

fn now() -> i64 {
    astral_mcp::server::now_ms()
}

struct Fake {
    hub: DevHub,
    agent: bool,
    drains: Mutex<Vec<String>>,
    resources: Mutex<Vec<String>>,
    fed: Mutex<Vec<FeedActivity>>,
    bodies: bool,
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        Settings { enabled: true, ..Settings::default() }
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        Vec::new()
    }
    async fn call_isolated(&self, _tab: &str, op: &str, _args: String, _timeout: Duration) -> Result<String, String> {
        assert_eq!(op, "drainResources");
        let next = self.resources.lock().unwrap().pop();
        Ok(next.unwrap_or_else(|| json!({"ok": true, "value": {"resources": []}}).to_string()))
    }
    async fn drain_page(&self, _tab: &str) -> Result<Option<String>, String> {
        Ok(self.drains.lock().unwrap().pop())
    }
    async fn navigate(&self, _tab: &str, _action: NavAction) -> Result<(), String> {
        Ok(())
    }
    async fn open_tab(&self, _url: Url) -> Result<String, String> {
        Err("no".into())
    }
    async fn screenshot(&self, _tab: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
    fn capture_full(&self, _tab: &str) -> bool {
        self.agent
    }
    fn feed_full(&self, _tab: &str) -> bool {
        true
    }
    fn capture_bodies(&self, _tab: &str) -> bool {
        self.bodies
    }
    fn on_feed(&self, _tab: &str, activity: FeedActivity) {
        self.fed.lock().unwrap().push(activity);
    }
}

fn fake(agent: bool) -> Fake {
    fake_at(agent, now())
}

/// The fake page with its marks stamped relative to `t`, so a test can stamp
/// a record with the same clock reading (a second `now()` may be later).
fn fake_at(agent: bool, t: i64) -> Fake {
    // Popped from the end: the first document, then the reloaded one.
    let drains = vec![
        json!({"navs": [{"kind": "reload", "url": "http://localhost:4555/", "ts": t - 1000}],
               "net": [{"kind": "fetch", "rid": "b-1", "url": "http://localhost:4555/api/after", "ts": t - 900, "status": 200}],
               "con": [{"level": "log", "text": "after reload", "ts": t - 900}]})
        .to_string(),
        json!({"navs": [{"kind": "load", "url": "http://localhost:4555/", "ts": t - 5000}],
               "net": [{"kind": "fetch", "rid": "a-1", "url": "http://localhost:4555/api/before?token=SECRET", "ts": t - 4900, "status": 200,
                        "requestHeaders": [["authorization", "Bearer X"]]},
                       {"kind": "fetch", "rid": "a-3", "method": "POST", "url": "http://localhost:4555/api/pay", "ts": t - 4700, "status": 500, "duration": 100}],
               "errs": [{"kind": "http", "ts": t - 4600, "pageUrl": "http://localhost:4555/",
                         "request": {"method": "POST", "url": "http://localhost:4555/api/pay", "status": 500, "startTs": t - 4700, "durationMs": 100}},
                        {"kind": "console", "message": "before reload", "ts": t - 4900}],
               "pend": [{"kind": "xhr", "rid": "a-2", "url": "http://localhost:4555/api/hanging", "ts": t - 4800}],
               "con": [{"level": "error", "text": "before reload password=hunter2", "ts": t - 4900}]})
        .to_string(),
    ];
    let resources = vec![json!({"ok": true, "value": {"resources": [
        {"url": "http://localhost:4555/", "initiatorType": "navigation", "duration": 20, "responseStatus": 200, "ts": t - 5000},
        {"url": "http://localhost:4555/app.js", "initiatorType": "script", "duration": 5, "ts": t - 4990},
    ]}})
    .to_string()];
    Fake { hub: DevHub::new(), agent, drains: Mutex::new(drains), resources: Mutex::new(resources), fed: Mutex::new(Vec::new()), bodies: true }
}

#[tokio::test]
async fn a_watched_unshared_tab_feeds_the_drawer_only_and_survives_a_reload() {
    let host = fake(false);
    refresh_capture(&host, "t").await;
    refresh_capture(&host, "t").await;

    let (reqs, last) = host.hub.feed.network("t", 0, None);
    let urls: Vec<(&str, u64, bool)> = reqs.iter().map(|r| (r.url.as_str(), r.nav_id, r.pending)).collect();
    assert!(urls.contains(&("http://localhost:4555/api/after", 2, false)), "{urls:?}");
    assert!(reqs.iter().any(|r| r.url.starts_with("http://localhost:4555/api/before") && r.nav_id == 1), "the first document's request survived: {urls:?}");
    assert!(reqs.iter().all(|r| !r.url.contains("SECRET")), "{urls:?}");
    let hanging = reqs.iter().find(|r| r.id == "a-2").unwrap();
    assert!(!hanging.pending && hanging.failed.is_some(), "the reload ended what the old document left pending");
    assert!(reqs.iter().any(|r| r.url == "http://localhost:4555/" && r.nav_id == 1 && format!("{:?}", r.kind) == "Document"));
    assert!(last > 0);

    let (con, _) = host.hub.feed.console("t", 0, None);
    assert_eq!(con.len(), 2);
    assert!(!con[0].text.contains("hunter2"), "{}", con[0].text);
    assert_eq!(host.hub.feed.navigations("t", 0).len(), 2);

    let fed = host.fed.lock().unwrap();
    assert_eq!(fed.len(), 2, "one devtools:activity per drain");
    assert!(fed.iter().all(|a| !a.is_empty()));

    // Items that fed the Error Inbox point at their group.
    let groups = host.hub.errors.list("t", 0).groups;
    let pay = reqs.iter().find(|r| r.id == "a-3").unwrap();
    let http = groups.iter().find(|g| g.message.contains("/api/pay")).unwrap();
    assert_eq!(pay.error_group_id.as_deref(), Some(http.id.as_str()));
    let console = groups.iter().find(|g| g.message.contains("before reload")).unwrap();
    assert_eq!(con[0].error_group_id.as_deref(), Some(console.id.as_str()));
    assert!(con[1].error_group_id.is_none());

    // No agent can reach the tab: its log stays empty.
    assert!(host.hub.network("t", &NetworkQuery::default()).0.is_empty());
}

#[tokio::test]
async fn a_shared_tab_feeds_both_and_the_agent_never_sees_the_document_row() {
    let host = fake(true);
    refresh_capture(&host, "t").await;
    let (agent, _) = host.hub.network("t", &NetworkQuery { limit: 100, ..Default::default() });
    let urls: Vec<&str> = agent.iter().map(|e| e.url.as_str()).collect();
    assert!(urls.iter().any(|u| u.starts_with("http://localhost:4555/api/before")), "{urls:?}");
    assert!(urls.contains(&"http://localhost:4555/app.js"));
    assert!(!urls.contains(&"http://localhost:4555/"), "the document request stays out of the agent's log: {urls:?}");
    assert!(agent.iter().all(|e| !e.url.contains("hanging")), "pending requests are not the agent's");
    // Same seq in both stores, so the agent can fetch exactly what the user
    // points at.
    let (feed, _) = host.hub.feed.network("t", 0, None);
    for e in &agent {
        let row = feed.iter().find(|r| r.url == e.url).unwrap_or_else(|| panic!("{} not in the feed", e.url));
        assert_eq!(row.seq, e.seq, "{}", e.url);
        let (one, _) = host.hub.network("t", &NetworkQuery { seq: Some(row.seq), ..Default::default() });
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].url, e.url);
    }
    let pay = feed.iter().find(|r| r.id == "a-3").unwrap();
    let (by_id, _) = host.hub.network("t", &NetworkQuery { id: Some("a-3".into()), ..Default::default() });
    assert_eq!(by_id[0].seq, pay.seq);
    let (con, _) = host.hub.feed.console("t", 0, None);
    let (agent_con, _) = host.hub.console("t", &astral_mcp::hub::ConsoleQuery { seq: Some(con[0].seq), ..Default::default() });
    assert_eq!(agent_con.len(), 1);
    // Navigation marks sort before what happened in their document.
    let nav = &host.hub.feed.navigations("t", 0)[0];
    assert!(feed.iter().filter(|r| r.nav_id == nav.nav_id).all(|r| r.seq > nav.seq));
}

/// Page performance: the drawer gets it for any tab it watches; the agent's
/// copy (same seq and navId) only for a tab it can reach.
#[tokio::test]
async fn page_performance_reaches_the_agent_only_on_a_reachable_tab() {
    for agent in [false, true] {
        // One clock reading for the reload mark and the record's timeOrigin:
        // they must match within SAME_DOCUMENT_MS (2 ms) to link, and two
        // separate now() calls drift past that when the machine is busy.
        let t = now();
        let host = fake_at(agent, t);
        *host.resources.lock().unwrap() = vec![json!({"ok": true, "value": {"resources": [], "perf": {
            "doc": "abc", "url": "http://localhost:4555/", "timeOrigin": t - 1000, "phase": "loaded",
            "types": ["navigation", "paint", "largest-contentful-paint", "event"],
            "nav": {"type": "reload", "ttfb": 30, "load": 200}, "fcp": 80, "lcp": 120, "interactions": 0, "res": {}
        }}})
        .to_string()];
        refresh_capture(&host, "t").await;
        refresh_capture(&host, "t").await;
        let (feed, _) = host.hub.feed.perf("t", 0);
        assert_eq!(feed.len(), 1);
        assert_eq!(feed[0].nav_id, 2, "linked to the reload's mark (same timeOrigin)");
        let fed: Vec<_> = host.fed.lock().unwrap().iter().flat_map(|a| a.perf.clone()).collect();
        assert_eq!(fed.last().map(|p| p.seq), Some(feed[0].seq), "sent with devtools:activity");
        let agent_copy = host.hub.perf("t");
        if agent {
            assert_eq!(agent_copy.iter().map(|p| (p.seq, p.nav_id)).collect::<Vec<_>>(), [(feed[0].seq, 2)]);
            assert_eq!(host.hub.perf_history("http://localhost:4555/", 5).len(), 1);
        } else {
            assert!(agent_copy.is_empty() && host.hub.perf_history("http://localhost:4555/", 5).is_empty(), "never visible to an agent");
            assert_eq!(host.hub.feed.perf_history("http://localhost:4555/", 5).len(), 1);
        }
    }
}

/// #149: a request the agent made from `evaluate` (the isolated world's own
/// fetch) reaches `network_requests`, marked `agent`, redacted like the page's,
/// and with its bodies only where the tab keeps bodies.
#[tokio::test]
async fn requests_made_from_evaluate_are_logged_as_agent_requests() {
    let t = now();
    let drain = |t: i64| {
        json!({"ok": true, "value": {"resources": [], "agentRequests": [{
            "kind": "fetch", "method": "POST", "url": "http://localhost:4555/api/tasks?api_key=K1", "ts": t - 100, "status": 201, "duration": 9,
            "requestHeaders": [["authorization", "Bearer X"]], "requestBody": "{\"title\":\"a\",\"password\":\"pw1\"}",
            "responseBody": "{\"id\":1,\"token\":\"T1\"}"
        }]}})
        .to_string()
    };
    for bodies in [true, false] {
        let mut host = fake_at(true, t);
        host.bodies = bodies;
        *host.resources.lock().unwrap() = vec![drain(t)];
        refresh_capture(&host, "t").await;
        let (all, _) = host.hub.network("t", &NetworkQuery::default());
        let mine = all.iter().find(|e| e.url.contains("/api/tasks")).unwrap_or_else(|| panic!("the agent's request is in the log: {all:#?}"));
        assert_eq!(mine.initiated_by.as_deref(), Some("agent"));
        let json = serde_json::to_string(mine).unwrap();
        assert!(json.contains("\"initiator\":\"agent\""), "{json}");
        for leaked in ["K1", "pw1", "T1", "Bearer"] {
            assert!(!json.contains(leaked), "{leaked} leaked: {json}");
        }
        assert_eq!(mine.request_body.is_some() && mine.response_body.is_some(), bodies, "{json}");
        assert!(all.iter().filter(|e| e.initiated_by.is_none()).all(|e| e.url != mine.url), "the page's own requests are not marked");
    }
}
