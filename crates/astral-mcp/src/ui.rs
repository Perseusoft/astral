//! Driving Astral's own UI for the user to watch (demos, recordings, live
//! reviews): `devtools_show` opens, switches or closes a tab's DevTools
//! drawer. Nothing here reads anything the agent could not already read;
//! it only changes what the user's window shows.
//!
//! The host turns a [`DevtoolsShow`] into a `devmcp:devtools-show` event the
//! main window handles (`store/devtools-activity.ts`).

// "DevTools" is the product name of the drawer, prose here.
#![allow(clippy::doc_markdown)]

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::capture::clean_text;
use crate::policy::{Settings, TabKind};
use crate::server::{refresh_capture, Handler, Host, Out, TabInfo, ToolOut};

/// A view of the DevTools drawer, as the tool names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DevtoolsView {
    Issues,
    Network,
    Console,
    Performance,
}

impl DevtoolsView {
    fn parse(s: &str) -> Option<Self> {
        match s {
            "issues" => Some(Self::Issues),
            "network" => Some(Self::Network),
            "console" => Some(Self::Console),
            "performance" => Some(Self::Performance),
            _ => None,
        }
    }
}

/// `devmcp:devtools-show`: what the main window should show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevtoolsShow {
    pub tab_id: String,
    /// `true`: close the drawer (`view` and `request_id` are then absent).
    pub close: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<DevtoolsView>,
    /// The drawer's request id (`NetRequest.id`) to select, Network only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The request detail's tab to show (`timing` or `response`), with `request_id`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail_tab: Option<&'static str>,
    pub ts: i64,
}

/// A request the agent named: the drawer's id or its `seq`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RequestRef {
    Id(String),
    Seq(u64),
}

/// The validated arguments of `devtools_show`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShowArgs {
    pub close: bool,
    pub view: Option<DevtoolsView>,
    pub request: Option<RequestRef>,
    /// The request detail tab to open (`timing` unless `detail` says so).
    pub detail: Option<&'static str>,
}

/// Validate `devtools_show`'s arguments (the tab is checked by the policy).
///
/// # Errors
///
/// A missing or unknown `view`, `requestId` with a view other than network,
/// or `close` together with a view or request.
pub fn show_args(args: &Map<String, Value>) -> Result<ShowArgs, String> {
    let close = match args.get("close") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err("close must be a boolean".into()),
    };
    let request = match args.get("requestId") {
        None | Some(Value::Null) => None,
        Some(Value::Number(n)) => Some(RequestRef::Seq(n.as_u64().filter(|n| *n > 0).ok_or("requestId must be a request id or a positive seq")?)),
        Some(Value::String(s)) => {
            let s = s.trim();
            if s.is_empty() || s.chars().count() > 200 {
                return Err("requestId must be a request id or a positive seq".into());
            }
            Some(s.parse::<u64>().ok().filter(|n| *n > 0).map_or_else(|| RequestRef::Id(s.to_owned()), RequestRef::Seq))
        }
        Some(_) => return Err("requestId must be a request id or a positive seq".into()),
    };
    let detail = match args.get("detail") {
        None | Some(Value::Null) => None,
        // The drawer's Response tab pretty-prints JSON, so Preview is it. No Headers.
        Some(Value::String(s)) => Some(match s.as_str() {
            "timing" => "timing",
            "response" | "preview" => "response",
            _ => return Err("detail must be timing, response or preview (headers cannot be shown)".into()),
        }),
        Some(_) => return Err("detail must be timing, response or preview".into()),
    };
    let view = match args.get("view") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(DevtoolsView::parse(s).ok_or_else(|| format!("view must be issues, network, console or performance, not {:?}", clean_text(s, 20, false)))?),
        Some(_) => return Err("view must be issues, network, console or performance".into()),
    };
    if detail.is_some() && request.is_none() && !close {
        return Err("detail needs the requestId of the request to open".into());
    }
    if close {
        if view.is_some() || request.is_some() || detail.is_some() {
            return Err("close: true closes the drawer; leave out view and requestId".into());
        }
        return Ok(ShowArgs { close, view: None, request: None, detail: None });
    }
    let view = match (view, &request) {
        (None, Some(_)) | (Some(DevtoolsView::Network), _) => DevtoolsView::Network,
        (Some(_), Some(_)) => return Err("requestId only goes with view: network".into()),
        (Some(v), None) => v,
        (None, None) => return Err("missing view (issues, network, console or performance), or close: true".into()),
    };
    Ok(ShowArgs { close, view: Some(view), request, detail })
}

impl<H: Host> Handler<H> {
    /// `devtools_show`: open (or switch, or close) the tab's DevTools drawer
    /// in the user's window.
    pub(crate) async fn devtools_show(&self, id: &str, tab: Option<&TabInfo>, settings: &Settings, args: &Map<String, Value>) -> ToolOut {
        let a = show_args(args)?;
        if tab.is_some_and(|t| t.kind != TabKind::Browser) {
            return Err("the DevTools drawer exists only for browser tabs, not streaming ones".into());
        }
        let host = &*self.shared.host;
        let mut shown_request = None;
        let request_id = match &a.request {
            None => None,
            Some(r) => {
                refresh_capture(host, id).await;
                let (all, _) = host.hub().feed.network(id, 0, None);
                let found = all.iter().find(|q| match r {
                    RequestRef::Id(x) => &q.id == x,
                    RequestRef::Seq(n) => q.seq == *n,
                });
                let Some(q) = found else {
                    return Err(format!("no such request in tab {id}'s DevTools log: use network_requests for its seq (or id={{request id}}) first"));
                };
                // Only what the network group lets the agent read anyway.
                shown_request = Some(if settings.groups.network {
                    json!({ "id": q.id, "seq": q.seq, "method": q.method, "url": clean_text(&q.url, 300, false), "status": q.status })
                } else {
                    json!({ "id": q.id, "seq": q.seq })
                });
                Some(q.id.clone())
            }
        };
        let event = DevtoolsShow {
            tab_id: id.to_owned(),
            close: a.close,
            view: a.view,
            detail_tab: request_id.as_ref().map(|_| a.detail.unwrap_or("timing")),
            request_id,
            ts: crate::server::now_ms(),
        };
        host.show_devtools(event)?;
        if a.close {
            return Ok(Out::Plain(json!({ "tabId": id, "drawer": "closed" })));
        }
        let mut shown = json!({ "tabId": id, "drawer": "open", "view": a.view });
        if let Some(r) = shown_request {
            shown["request"] = r;
            shown["detailTab"] = json!(a.detail.unwrap_or("timing"));
            return Ok(Out::Page(format!("the request shown in tab {id}'s DevTools drawer"), shown));
        }
        Ok(Out::Plain(shown))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(v: Value) -> Map<String, Value> {
        let Value::Object(m) = v else { panic!("not an object") };
        m
    }

    #[test]
    fn a_view_is_required_unless_closing() {
        assert!(show_args(&args(json!({}))).unwrap_err().contains("missing view"));
        assert_eq!(show_args(&args(json!({"view": "console"}))).unwrap(), ShowArgs { close: false, view: Some(DevtoolsView::Console), request: None, detail: None });
        assert_eq!(show_args(&args(json!({"view": "performance"}))).unwrap().view, Some(DevtoolsView::Performance));
        assert!(show_args(&args(json!({"view": "elements"}))).unwrap_err().contains("issues, network, console or performance"));
        assert!(show_args(&args(json!({"view": 3}))).is_err());
        assert_eq!(show_args(&args(json!({"close": true}))).unwrap(), ShowArgs { close: true, view: None, request: None, detail: None });
        assert!(show_args(&args(json!({"close": true, "view": "network"}))).is_err());
        assert!(show_args(&args(json!({"close": "yes"}))).is_err());
    }

    #[test]
    fn a_detail_tab_goes_with_a_request_and_never_means_headers() {
        let a = show_args(&args(json!({"requestId": 4, "detail": "response"}))).unwrap();
        assert_eq!(a.detail, Some("response"));
        assert_eq!(show_args(&args(json!({"requestId": 4, "detail": "preview"}))).unwrap().detail, Some("response"));
        assert_eq!(show_args(&args(json!({"requestId": 4, "detail": "timing"}))).unwrap().detail, Some("timing"));
        assert_eq!(show_args(&args(json!({"requestId": 4}))).unwrap().detail, None);
        assert!(show_args(&args(json!({"requestId": 4, "detail": "headers"}))).unwrap_err().contains("headers"));
        assert!(show_args(&args(json!({"view": "network", "detail": "response"}))).is_err());
        assert!(show_args(&args(json!({"close": true, "detail": "response"}))).is_err());
    }

    #[test]
    fn a_request_means_the_network_view() {
        let a = show_args(&args(json!({"requestId": "r-12"}))).unwrap();
        assert_eq!((a.view, a.request), (Some(DevtoolsView::Network), Some(RequestRef::Id("r-12".into()))));
        let a = show_args(&args(json!({"view": "network", "requestId": 42}))).unwrap();
        assert_eq!(a.request, Some(RequestRef::Seq(42)));
        assert_eq!(show_args(&args(json!({"requestId": "42"}))).unwrap().request, Some(RequestRef::Seq(42)), "a seq copied as text");
        assert!(show_args(&args(json!({"view": "console", "requestId": 4}))).unwrap_err().contains("view: network"));
        assert!(show_args(&args(json!({"requestId": 0}))).is_err());
        assert!(show_args(&args(json!({"requestId": ""}))).is_err());
        assert!(show_args(&args(json!({"requestId": true}))).is_err());
        assert!(show_args(&args(json!({"close": true, "requestId": 4}))).is_err());
    }

    #[test]
    fn the_event_is_camel_case_with_snake_views() {
        let e = DevtoolsShow { tab_id: "p1".into(), close: false, view: Some(DevtoolsView::Performance), request_id: Some("r1".into()), detail_tab: Some("timing"), ts: 1 };
        let v = serde_json::to_value(e).unwrap();
        assert_eq!(v, json!({"tabId": "p1", "close": false, "view": "performance", "requestId": "r1", "detailTab": "timing", "ts": 1}));
        let c = serde_json::to_value(DevtoolsShow { tab_id: "p1".into(), close: true, view: None, request_id: None, detail_tab: None, ts: 2 }).unwrap();
        assert_eq!(c, json!({"tabId": "p1", "close": true, "ts": 2}));
    }
}
