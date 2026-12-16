//! The tools: what each `tools/call` does once `server.rs` has authorized it.
//!
//! Actions that may navigate (click, Enter, a submitting `type`, `select`,
//! `navigate/back/forward/reload/hard_reload`) record what the tab showed before
//! (`nav::Before`) and then settle (`nav::NavWatch`), so their result says
//! `navigated` and, when it did, waits for the new page to load and go quiet.
//!
//! click / type / press_key use native, trusted input when the host has it
//! (`input.rs`), confirm the page actually received it (the `agent.js` input
//! probe, or the field's content) and fall back to synthetic DOM events
//! otherwise; the result says which in `input` ("native" | "synthetic") and
//! why in `inputNote`.
//!
//! Every action result carries `target`, the element's fingerprint (shape in
//! `js/agent.js`, `fingerprint()`), for the test-mode locator cache.

// Product names (WebKit, WebDriver, AppKit) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

use std::fmt::Write as _;
use std::future::Future;
use std::pin::Pin;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::errors::{self, ErrorKind};
use crate::hub::DevHub;
use crate::listing;
use crate::input::{self, NativeInput, NativeReport};
use crate::nav::{self, Before, Landed, NavWatch, Obs, Verdict};
use crate::policy::{self, Settings, TabKind, ToolSpec};
use crate::server::{
    arg_bool, arg_str, arg_u64, capped, json_text, now_ms, refresh_capture, require, Handler, Host, NavAction, Out, SnapState,
    OpenTabRequest, TabInfo, TabProfile, ToolOut, NETWORK_IDLE_MS, PAGE_CALL_TIMEOUT,
};
use crate::snapdiff;
use crate::urls::agent_url;
use url::Url;

/// Tools a `batch` may run. Everything that reads or acts on the batch's one
/// tab; nothing that opens tabs, evaluates code, reads network/console or
/// takes screenshots.
pub const BATCH_TOOLS: &[&str] = &[
    "click", "type", "select", "press_key", "scroll", "wait_for", "navigate", "back", "forward", "reload", "hard_reload", "find",
    "snapshot", "snapshot_diff", "verify_text_visible", "verify_element", "verify_value", "verify_url",
];
pub const MAX_BATCH_STEPS: usize = 30;

/// A `fromEval` value shorter than this is not hunted for in results and
/// reports: replacing one or two characters would mangle every string. The
/// value itself is never in a result in the first place.
pub(crate) const MIN_MASKED_CHARS: usize = 4;

/// Extra checks of a `type` made for a credential (see `type_text_with`).
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct TypeOpts<'a> {
    pub(crate) require_sensitive: bool,
    pub(crate) origin: Option<&'a str>,
    pub(crate) hide_count: bool,
    /// The document a `fromEval` value was computed in: the field must be in
    /// that same document, or nothing is typed.
    pub(crate) doc: Option<&'a str>,
}

/// How the agent asked for input to be delivered.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum InputMode {
    /// Native, falling back to synthetic (the default).
    Auto,
    /// Native or an error.
    Native,
    Synthetic,
}

fn input_mode(args: &Map<String, Value>) -> Result<InputMode, String> {
    match arg_str(args, "input") {
        None | Some("auto") => Ok(InputMode::Auto),
        Some("native") => Ok(InputMode::Native),
        Some("synthetic") => Ok(InputMode::Synthetic),
        Some(o) => Err(format!("input must be auto, native or synthetic, not {:?}", o.chars().take(20).collect::<String>())),
    }
}

fn valid_ref(r: &str) -> Result<&str, String> {
    let ok = r.len() >= 2 && r.len() <= 8 && r.starts_with('e') && r[1..].chars().all(|c| c.is_ascii_digit());
    if ok {
        Ok(r)
    } else {
        Err(format!("not a ref: {:?} (refs look like e12)", r.chars().take(20).collect::<String>()))
    }
}

/// A `{role, name, text, css, nth, exact}` locator, validated before it reaches the page.
pub(crate) fn sanitize_locator(v: &Value) -> Result<Value, String> {
    let o = v.as_object().ok_or("locator must be an object {role, name, text, css, nth, exact}")?;
    let mut out = Map::new();
    for (k, val) in o {
        match k.as_str() {
            "role" => {
                let r = val.as_str().ok_or("locator.role must be a string")?;
                if r.is_empty() || r.len() > 40 || !r.chars().all(|c| c.is_ascii_alphabetic()) {
                    return Err("locator.role must be an ARIA role name such as button, link, textbox".into());
                }
                out.insert("role".into(), json!(r.to_ascii_lowercase()));
            }
            "name" | "text" => {
                let s = val.as_str().ok_or_else(|| format!("locator.{k} must be a string"))?;
                if s.chars().count() > 500 {
                    return Err(format!("locator.{k} is longer than 500 characters"));
                }
                out.insert(k.clone(), json!(s));
            }
            "css" => {
                let s = val.as_str().ok_or("locator.css must be a string")?;
                if s.trim().is_empty() || s.chars().count() > 500 || s.chars().any(char::is_control) {
                    return Err("locator.css must be a CSS selector of 1 to 500 characters, on one line".into());
                }
                out.insert("css".into(), json!(s.trim()));
            }
            "nth" => {
                let n = val.as_u64().filter(|n| *n <= 10_000).ok_or("locator.nth must be an integer from 0")?;
                out.insert("nth".into(), json!(n));
            }
            "exact" => {
                out.insert("exact".into(), json!(val.as_bool().ok_or("locator.exact must be a boolean")?));
            }
            other => return Err(format!("unknown locator key {:?}: use role, name, text, css, nth, exact", other.chars().take(20).collect::<String>())),
        }
    }
    if !out.contains_key("role") && !out.contains_key("name") && !out.contains_key("text") && !out.contains_key("css") {
        return Err("a locator needs at least one of role, name, text, css".into());
    }
    Ok(Value::Object(out))
}

/// `{ref}` or `{locator}` for an op, from the tool's `ref`/`locator` arguments.
pub(crate) fn target(args: &Map<String, Value>, required: bool) -> Result<Map<String, Value>, String> {
    let mut m = Map::new();
    if let Some(r) = arg_str(args, "ref") {
        m.insert("ref".into(), json!(valid_ref(r)?));
    } else if let Some(l) = args.get("locator") {
        m.insert("locator".into(), sanitize_locator(l)?);
    } else if required {
        return Err("pass ref (from snapshot or find) or locator {role, name}".into());
    }
    Ok(m)
}

/// The top-level `role/name/text/css/nth/exact` arguments of `find` and
/// `verify_element`, as a locator object.
fn top_level_locator(args: &Map<String, Value>) -> Result<Value, String> {
    let mut m = Map::new();
    for k in ["role", "name", "text", "css", "nth", "exact"] {
        if let Some(v) = args.get(k) {
            m.insert(k.into(), v.clone());
        }
    }
    sanitize_locator(&Value::Object(m))
}

/// Tie the next page op to the document a cue was drawn in: the page library
/// refuses (`expectDoc`) when a different document answers, so a navigation
/// during the pointer's glide never gets an action.
fn guard_doc(a: &mut Map<String, Value>, doc: Option<String>) {
    if let Some(d) = doc {
        a.insert("expectDoc".into(), json!(d));
    }
}

fn before_of(v: &Value) -> Before {
    Before {
        url: v.get("url").and_then(Value::as_str).unwrap_or_default().to_owned(),
        doc: v.get("doc").and_then(Value::as_str).unwrap_or_default().to_owned(),
    }
}

/// Cap of the article text `read_page` returns (chars). The full length is reported next to it.
const READER_TEXT_CHARS: u32 = 12_000;

fn str_of<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or_default()
}

/// The navigation part of an action result.
fn put_landed(out: &mut Map<String, Value>, l: &Landed) {
    out.insert("navigated".into(), json!(l.navigated));
    if l.navigated {
        out.insert("url".into(), json!(l.url));
        out.insert("newDocument".into(), json!(l.new_document));
        out.insert("settled".into(), json!(l.settled));
        if l.new_document {
            out.insert("note".into(), json!("the tab shows a new document: refs from earlier snapshots are stale"));
        }
    }
}

fn put_native(out: &mut Map<String, Value>, used: Option<NativeReport>, note: Option<String>) {
    out.insert("input".into(), json!(if used.is_some() { "native" } else { "synthetic" }));
    if let Some(r) = used {
        if !r.on_screen {
            out.insert("onScreen".into(), json!(false));
        }
    }
    if let Some(n) = note {
        out.insert("inputNote".into(), json!(n));
    }
}

/// Glob (`*` = any run of characters, whole URL) when the pattern has a `*`,
/// substring otherwise.
#[must_use]
pub fn url_matches(url: &str, pattern: &str) -> bool {
    if !pattern.contains('*') {
        return url.contains(pattern);
    }
    let parts: Vec<&str> = pattern.split('*').collect();
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if !url.starts_with(first) || url.len() < first.len() + last.len() || !url.ends_with(last) {
        return false;
    }
    let mut rest = &url[first.len()..url.len() - last.len()];
    for p in &parts[1..parts.len() - 1] {
        match rest.find(p) {
            Some(i) => rest = &rest[i + p.len()..],
            None => return false,
        }
    }
    true
}

/// Asked before each step of a `batch` (see [`Handler::batch_guarded`]).
/// `Err` is the step's error: the step does not run and the batch stops.
pub(crate) trait StepGuard: Send + Sync {
    fn before_step<'a>(&'a self, tool: &'a str, args: &'a Map<String, Value>) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send + 'a>>;
}

/// A step result that counts as a failure in a `batch`.
#[must_use]
pub fn step_failed(v: &Value) -> bool {
    ["ok", "pass", "met"].iter().any(|k| v.get(*k) == Some(&Value::Bool(false)))
}

/// `1.2 MB`, for the cue's label.
fn human_size(n: u64) -> String {
    const KB: u64 = 1024;
    const MB: u64 = 1024 * 1024;
    if n >= MB {
        format!("{}.{} MB", n / MB, (n % MB) * 10 / MB)
    } else if n >= KB {
        format!("{} KB", n / KB)
    } else {
        format!("{n} B")
    }
}

/// Would an `<input accept>` take this file? A hint for the result's note,
/// never a gate: `.png`, `image/*` and `image/png` entries, as a browser reads them.
fn accept_allows(accept: &str, name: &str, mime: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    accept.split(',').map(|t| t.trim().to_ascii_lowercase()).filter(|t| !t.is_empty()).any(|t| {
        if let Some(ext) = t.strip_prefix('.') {
            lower.ends_with(&format!(".{ext}"))
        } else if let Some(kind) = t.strip_suffix("/*") {
            mime.starts_with(&format!("{kind}/"))
        } else {
            mime == t
        }
    })
}

/// The longest `window` id `open_tab` accepts (an `astral-agentwin-…` label).
const MAX_WINDOW_ID: usize = 96;

/// `open_tab`'s optional `window` and `profile` (#165), checked and joined
/// with who is asking. `window` is `main`, `new` or a window id from
/// `list_tabs`; `profile` can only be `ephemeral`. Anything else is refused
/// here, so a host never sees a value it did not define.
pub(crate) fn open_request(args: &Map<String, Value>, client: Option<String>, project: Option<String>) -> Result<OpenTabRequest, String> {
    let window = match args.get("window") {
        None | Some(Value::Null) => None,
        Some(Value::String(w)) => {
            let w = w.trim();
            let ok = !w.is_empty() && w.len() <= MAX_WINDOW_ID && w.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'));
            if !ok {
                return Err("`window` must be \"main\", \"new\" or a window id from list_tabs".into());
            }
            Some(w.to_owned())
        }
        Some(_) => return Err("`window` must be a string".into()),
    };
    let profile = match args.get("profile") {
        None | Some(Value::Null) => None,
        Some(Value::String(p)) if p == "ephemeral" => Some(TabProfile::Ephemeral),
        Some(_) => return Err("`profile` can only be \"ephemeral\" (a private cookie jar that is gone when the tab closes)".into()),
    };
    Ok(OpenTabRequest { client, project, window, profile, owner: crate::TabClaim::default() })
}

fn ms(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

impl<H: Host> Handler<H> {
    /// Who is calling `open_tab` (client name, project folder) plus its arguments.
    async fn open_request(&self, args: &Map<String, Value>) -> Result<OpenTabRequest, String> {
        let client = self.shared.client_name(self.session);
        let project = self.shared.session_roots(self.session).await.first().and_then(|r| r.file_name()).map(|n| n.to_string_lossy().into_owned());
        let mut req = open_request(args, client, project)?;
        // The host claims the new tab itself, before it is reachable by anyone else.
        let shared = std::sync::Arc::clone(&self.shared);
        let session = self.session;
        req.owner = crate::TabClaim::new(self.shared.caller_key(session), Some(std::sync::Arc::new(move |tab_id: &str| shared.claim_tab(session, tab_id))));
        Ok(req)
    }

    /// Run an authorized tool. Boxed because `batch` runs tools.
    #[allow(clippy::too_many_lines)] // one arm per tool reads better than thirty functions
    pub(crate) fn run<'a>(
        &'a self,
        spec: &'static ToolSpec,
        id: &'a str,
        tab: Option<&'a TabInfo>,
        tabs: &'a [TabInfo],
        settings: &'a Settings,
        args: &'a Map<String, Value>,
    ) -> Pin<Box<dyn Future<Output = ToolOut> + Send + 'a>> {
        Box::pin(async move {
            let host = &*self.shared.host;
            // Another agent's tab (#165): every path to a tool (call, batch step, script) passes here.
            if spec.needs_tab {
                self.shared.guard_tab(self.session, spec.name, id)?;
            }
            match spec.name {
                "list_tabs" => {
                    let wanted = arg_str(args, "url").map(str::trim).filter(|u| !u.is_empty());
                    self.shared.owners.retain_open(&tabs.iter().map(|t| t.id.as_str()).collect());
                    let me = self.shared.caller_key(self.session);
                    // A tab another agent opened and the person did not share: listed, but not its URL or title.
                    let hidden = |t: &TabInfo| self.shared.owners.get(&t.id).is_some_and(|o| Some(&o.key) != me.as_ref() && self.shared.guard_tab(self.session, "snapshot", &t.id).is_err());
                    let visible: Vec<&TabInfo> = tabs
                        .iter()
                        .filter(|t| policy::tab_reachable(settings, t.kind, t.shared, t.user_private()))
                        // The url filter looks at shared tabs only.
                        .filter(|t| wanted.is_none_or(|u| t.shared && !hidden(t) && listing::url_matches(&t.url, u)))
                        .collect();
                    let mut trailer = String::new();
                    if visible.iter().any(|t| t.shared) {
                        host.hub().clear_closed_shared();
                    } else {
                        let closed = host.hub().closed_shared();
                        if wanted.is_some() {
                            trailer.push_str("No shared tab matches. ");
                        } else if visible.is_empty() {
                            trailer.push_str("No tabs are shared with you. ");
                        }
                        if !closed.is_empty() {
                            let _ = write!(trailer, "A tab that was shared ({}) has been closed; a new tab is never shared automatically. ", closed.join(", "));
                        }
                        // Only when sharing is what is missing: not for a list of unshared
                        // tabs the scope lets the agent use anyway.
                        if visible.is_empty() || wanted.is_some() || !closed.is_empty() {
                            trailer.push_str("Ask the user to share a tab with AI in Astral, or open one with open_tab.");
                        }
                    }
                    for t in visible.iter().filter(|t| t.shared) {
                        if let Some(n) = crate::server::popup_notice(&t.id, &host.hub().take_popups(&t.id)) {
                            let _ = write!(trailer, "{}{}", if trailer.is_empty() { "" } else { " " }, n);
                        }
                        if let Some(h) = listing::origin_of(&t.url).and_then(|o| host.hub().session_hint(&t.id, &o)) {
                            let _ = write!(trailer, "{}{} [{}]", if trailer.is_empty() { "" } else { " " }, h, t.id);
                        }
                    }
                    let listed: Vec<Value> = visible
                        .iter()
                        .map(|t| {
                            let mut v = serde_json::to_value(t).unwrap_or_default();
                            let owner = self.shared.owners.get(&t.id);
                            v["mine"] = json!(owner.as_ref().is_some_and(|o| Some(&o.key) == me.as_ref()));
                            if let Some(o) = owner.filter(|o| Some(&o.key) != me.as_ref()) {
                                v["owner"] = json!(o.name.as_deref().unwrap_or("another agent"));
                                if hidden(t) {
                                    v["url"] = json!("");
                                    v["title"] = json!("");
                                }
                            }
                            v
                        })
                        .collect();
                    Ok(Out::PageText {
                        what: "the list of Astral tabs (titles and URLs are page-controlled)".into(),
                        body: json_text(&json!({ "tabs": listed })),
                        trailer,
                    })
                }
                "snapshot" => self.snapshot(id, args).await,
                "snapshot_diff" => self.snapshot_diff(id).await,
                "find" => {
                    let mut a = top_level_locator(args)?.as_object().cloned().unwrap_or_default();
                    a.insert("limit".into(), json!(arg_u64(args, "limit").unwrap_or(20).clamp(1, 50)));
                    let v = self.page(id, "find", Value::Object(a), PAGE_CALL_TIMEOUT).await?;
                    Ok(Out::Page(format!("the elements of tab {id} matching a locator"), v))
                }
                "read_page" => self.read_page(id, tab).await,
                "devtools_show" => self.devtools_show(id, tab, settings, args).await,
                "open_tab" => {
                    let url = agent_url(require(args, "url")?)?;
                    let req = self.open_request(args).await?;
                    let new_id = host.open_tab_with(url, req).await?;
                    self.shared.claim_tab(self.session, &new_id);
                    let loaded = self.wait_loaded(&new_id, Duration::from_secs(10)).await;
                    let window = host.list_tabs().await.into_iter().find(|t| t.id == new_id).map_or_else(|| "main".to_owned(), |t| t.window);
                    Ok(Out::Plain(json!({
                        "tabId": new_id,
                        "window": window,
                        "loaded": loaded,
                        "note": "The tab is shared with you. snapshot it next."
                    })))
                }
                "activate_tab" => {
                    if tab.is_some_and(|t| t.kind == TabKind::Streaming) {
                        return Err("activate_tab is not available on streaming tabs".into());
                    }
                    if !tab.is_some_and(|t| t.shared) {
                        return Err(format!("tab {id} is not shared with AI: activate_tab only brings shared tabs forward"));
                    }
                    host.activate_tab(id).await?;
                    Ok(Out::Plain(json!({ "tabId": id, "requested": true, "note": "list_tabs shows active: true once the panel is in front." })))
                }
                "close_tab" => self.close_tab(id, tab, tabs, settings, args).await,
                "navigate" => {
                    if tab.is_some_and(|t| t.kind == TabKind::Streaming) {
                        return Err("navigate is not available on streaming tabs: their URL is owned by Astral".into());
                    }
                    let url = agent_url(require(args, "url")?)?;
                    self.navigate(id, tab, NavAction::Url(url), args).await
                }
                "back" => self.navigate(id, tab, NavAction::Back, args).await,
                "forward" => self.navigate(id, tab, NavAction::Forward, args).await,
                "reload" => self.navigate(id, tab, NavAction::Reload, args).await,
                "hard_reload" => self.navigate(id, tab, NavAction::HardReload, args).await,
                "click" => self.click(id, args).await,
                "type" => self.type_text(id, args, settings).await,
                "page_fetch" => self.page_fetch(id, tab, args).await,
                "upload" => self.upload(id, args).await,
                "streams_list" => self.streams_list(id).await,
                "stream_messages" => self.stream_messages(id, args).await,
                "stream_wait" => self.stream_wait(id, args).await,
                "stream_send" => self.stream_send(id, tab, args).await,
                "select" => {
                    let mut a = target(args, true)?;
                    let values: Vec<String> = args
                        .get("values")
                        .and_then(Value::as_array)
                        .map(|a| a.iter().filter_map(Value::as_str).take(100).map(str::to_owned).collect())
                        .unwrap_or_default();
                    if values.is_empty() {
                        return Err("`values` must be a non-empty array of strings".into());
                    }
                    let doc = self.cue(id, "select", Value::Object(a.clone())).await;
                    guard_doc(&mut a, doc);
                    a.insert("values".into(), json!(values));
                    let v = self.page(id, "select", Value::Object(a), PAGE_CALL_TIMEOUT).await?;
                    let before = before_of(&v);
                    self.remember(id, &before);
                    let landed = self.settle(id, before, nav::SELECT_SETTLE_MS, nav::SETTLE_TIMEOUT_MS, nav::SETTLE_QUIET_MS).await;
                    let mut out = Map::new();
                    for k in ["selected", "ref", "fingerprint"] {
                        if let Some(x) = v.get(k) {
                            out.insert(if k == "fingerprint" { "target".into() } else { k.into() }, x.clone());
                        }
                    }
                    put_landed(&mut out, &landed);
                    Ok(Out::Page(format!("the result of select in tab {id}"), Value::Object(out)))
                }
                "press_key" => self.press_key(id, args).await,
                "scroll" => {
                    let mut a = target(args, false)?;
                    let num = |k: &str| args.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).map(|n| n.clamp(-100_000.0, 100_000.0));
                    a.insert("dx".into(), json!(num("dx")));
                    a.insert("dy".into(), json!(num("dy")));
                    a.insert("to".into(), json!(arg_str(args, "to")));
                    let mut v = self.page(id, "scroll", Value::Object(a), PAGE_CALL_TIMEOUT).await?;
                    if let Some(o) = v.as_object_mut() {
                        o.remove("doc");
                        if let Some(fp) = o.remove("fingerprint").filter(|f| !f.is_null()) {
                            o.insert("target".into(), fp);
                        }
                    }
                    Ok(Out::Page(format!("the result of scroll in tab {id}"), v))
                }
                "wait_for" => self.wait_for(id, args).await,
                "verify_text_visible" => {
                    let text = require(args, "text")?;
                    if text.chars().count() > 2000 {
                        return Err("text longer than 2000 characters".into());
                    }
                    let t = verify_timeout(args);
                    let v = self
                        .page(id, "verifyText", json!({ "text": text, "exact": arg_bool(args, "exact"), "timeoutMs": t }), Duration::from_millis(t + 3000))
                        .await?;
                    Ok(Out::Page(format!("a check of tab {id}"), v))
                }
                "verify_element" => {
                    let mut a = if let Some(r) = arg_str(args, "ref") {
                        let mut m = Map::new();
                        m.insert("ref".into(), json!(valid_ref(r)?));
                        m
                    } else {
                        top_level_locator(args)?.as_object().cloned().unwrap_or_default()
                    };
                    if let Some(s) = arg_str(args, "state") {
                        a.insert("state".into(), json!(s));
                    }
                    let t = verify_timeout(args);
                    a.insert("timeoutMs".into(), json!(t));
                    let v = self.page(id, "verifyElement", Value::Object(a), Duration::from_millis(t + 3000)).await?;
                    Ok(Out::Page(format!("a check of tab {id}"), v))
                }
                "verify_value" => {
                    let mut a = target(args, true)?;
                    let value = args.get("value").and_then(Value::as_str).ok_or("missing string argument `value`")?;
                    a.insert("value".into(), json!(value));
                    a.insert("exact".into(), json!(args.get("exact").and_then(Value::as_bool).unwrap_or(true)));
                    let t = verify_timeout(args);
                    a.insert("timeoutMs".into(), json!(t));
                    let v = self.page(id, "verifyValue", Value::Object(a), Duration::from_millis(t + 3000)).await?;
                    Ok(Out::Page(format!("a check of tab {id}"), v))
                }
                "verify_url" => self.verify_url(id, tab, args).await,
                "batch" => self.batch(id, tab, tabs, settings, args).await,
                "run_script" => self.run_script(args).await,
                "test_runs_list" => self.test_runs_list(args).await,
                "services_list" => self.services_list(args).await,
                "request_list" => self.request_list(args).await,
                "request_run" => self.request_run_tool(args).await,
                "request_save" => self.request_save(args).await,
                "request_get" => self.request_get(args).await,
                "request_scenario" => self.request_scenario(args).await,
                "request_history" => self.request_history(args).await,
                "request_evidence" => self.request_evidence(args).await,
                "request_collections" => self.request_collections(args).await,
                "request_collection_run" => self.request_collection_run(args).await,
                "request_openapi_import" => self.request_openapi_import(args).await,
                "request_folder" => self.request_folder(args).await,
                "request_move" => self.request_move(args).await,
                "request_delete" => self.request_delete(args).await,
                "request_collection_save" => self.request_collection_save(args).await,
                "request_collection_delete" => self.request_collection_delete(args).await,
                "request_env" => self.request_env(args).await,
                "test_run_get" => self.test_run_get(args, settings).await,
                "guide_export" => self.guide_export_tool(args).await,
                "test_run_export" => self.test_run_export_tool(args).await,
                "test_save" => self.test_save(args).await,
                "test_list" => self.test_list(args).await,
                "test_get" => self.test_get(args).await,
                "test_run" => self.test_run_tool(args).await,
                "test_delete" => self.test_delete(args).await,
                "test_open_in_astral" => self.test_open_in_astral(args).await,
                "astral_project_info" => self.astral_project_info(args).await,
                "layout_check" => self.layout_check_tool(id, args, settings).await,
                "collections_list" => self.collections_list(args).await,
                "collection_run" => self.collection_run_tool(args).await,
                "test_history" => self.test_history_tool(args).await,
                "task_create" => self.task_create(args).await,
                "task_list" => self.task_list(args).await,
                "task_get" => self.task_get(args).await,
                "task_update" => self.task_update(args).await,
                "task_delete" => self.task_delete(args).await,
                "network_requests" => {
                    refresh_capture(host, id).await;
                    let (q, detail, include_bodies) = listing::network_query(args)?;
                    let (mut entries, next) = host.hub().network(id, &q);
                    if !include_bodies {
                        for e in &mut entries {
                            e.request_body = None;
                            e.response_body = None;
                        }
                    }
                    let origin = tab.and_then(|t| listing::origin_of(&t.url));
                    let objects: Vec<Value> = entries.iter().map(|e| listing::net_object(e, &detail)).collect();
                    let body = if entries.is_empty() {
                        "(no matching requests)".to_owned()
                    } else if detail == listing::Detail::Compact {
                        entries.iter().map(|e| listing::net_line(e, origin.as_deref())).collect::<Vec<_>>().join("\n")
                    } else {
                        objects.iter().map(crate::server::json_compact).collect::<Vec<_>>().join("\n")
                    };
                    let mut trailer = format!("{} shown · nextSince={next} (pass since={next} for only newer entries).", entries.len());
                    if let Some(h) = origin.as_deref().and_then(|o| host.hub().session_hint(id, o)) {
                        trailer.push(' ');
                        trailer.push_str(&h);
                    }
                    if detail == listing::Detail::Compact && !entries.is_empty() {
                        trailer.push_str(" Lines: seq METHOD path status duration size initiator (- = unknown; ERR = no response). verbose=true or fields=[requestHeaders,responseHeaders,timing,…] for detail.");
                    } else if !entries.is_empty() {
                        trailer.push_str(" Times in ms. timing.detailed=false: a cross-origin resource without Timing-Allow-Origin. Credentials in headers, URLs and bodies are redacted.");
                    }
                    Ok(Out::Lines {
                        what: format!("network activity of tab {id}"),
                        body,
                        trailer,
                        data: json!({ "entries": objects, "nextSince": next }),
                    })
                }
                "network_stats" => {
                    refresh_capture(host, id).await;
                    let stats = host.hub().stats(id);
                    let trailer = tab.and_then(|t| listing::origin_of(&t.url)).and_then(|o| host.hub().session_hint(id, &o)).unwrap_or_default();
                    Ok(Out::PageText { what: format!("per-endpoint network latency of tab {id}"), body: json_text(&stats), trailer })
                }
                "page_performance" => {
                    refresh_capture(host, id).await;
                    let history = usize::try_from(arg_u64(args, "history").unwrap_or(crate::perf::DEFAULT_HISTORY as u64)).unwrap_or(0).min(crate::perf::MAX_HISTORY_ARG);
                    let records = host.hub().perf(id);
                    let (body, trailer, data) =
                        crate::perf::page_performance(id, &records, |u, n| host.hub().perf_history(u, n), arg_u64(args, "navId"), arg_str(args, "url"), history)?;
                    Ok(Out::Lines { what: format!("page performance of tab {id}"), body, trailer, data })
                }
                "console_messages" => {
                    refresh_capture(host, id).await;
                    let (q, verbose) = listing::console_query(args)?;
                    let (entries, next) = host.hub().console(id, &q);
                    let objects: Vec<Value> = entries.iter().map(|c| listing::console_object(c, verbose)).collect();
                    let body = if entries.is_empty() {
                        "(no matching console messages)".to_owned()
                    } else if verbose {
                        objects.iter().map(crate::server::json_compact).collect::<Vec<_>>().join("\n")
                    } else {
                        entries.iter().map(listing::console_line).collect::<Vec<_>>().join("\n")
                    };
                    let mut trailer = format!("{} shown · nextSince={next}.", entries.len());
                    if !verbose && !entries.is_empty() {
                        trailer.push_str(" Lines: seq level[/kind] first line of the text @source:line:col. verbose=true for full text and stacks.");
                    }
                    Ok(Out::Lines { what: format!("console output of tab {id}"), body, trailer, data: json!({ "messages": objects, "nextSince": next }) })
                }
                "errors" => {
                    refresh_capture(host, id).await;
                    let kinds = match args.get("kinds") {
                        None | Some(Value::Null) => None,
                        Some(v) => {
                            let arr = v.as_array().ok_or("kinds must be an array of kind names")?;
                            let mut out = Vec::new();
                            for k in arr {
                                let name = k.as_str().unwrap_or_default();
                                out.push(ErrorKind::parse(name).ok_or_else(|| {
                                    format!("unknown kind {:?}: use console, exception, rejection, http, network, slow, resource", name.chars().take(20).collect::<String>())
                                })?);
                            }
                            Some(out)
                        }
                    };
                    let since = arg_u64(args, "sinceSeq").unwrap_or(0);
                    let (body, trailer) = errors_parts(host.hub(), id, settings, since, kinds.as_deref());
                    let data = errors_data(host.hub(), id, settings, since, kinds.as_deref());
                    Ok(Out::Lines { what: format!("the Error Inbox of tab {id} (messages, URLs and labels are page-controlled)"), body, trailer, data })
                }
                "error_detail" => {
                    let gid = require(args, "id")?;
                    if gid.len() != 16 || !gid.bytes().all(|b| b.is_ascii_hexdigit()) {
                        return Err("not an error group id: ids are 16 hex digits, as errors lists them".into());
                    }
                    refresh_capture(host, id).await;
                    let Some((group, samples)) = host.hub().errors.detail(id, gid) else {
                        return Err(format!("no error group {gid} in tab {id} (it may have been cleared or evicted): call errors again"));
                    };
                    if !group.kind.allowed(&settings.groups) {
                        return Err(format!("{} errors need the {} tool group, which the user turned off", group.kind.as_str(), if group.kind.group() == policy::ToolGroup::Console { "console" } else { "network" }));
                    }
                    Ok(Out::Page(format!("an Error Inbox group of tab {id}"), json!({ "group": group, "samples": samples })))
                }
                "screenshot" => self.screenshot_tool(id, settings, args).await,
                "evaluate" => {
                    let expr = require(args, "expression")?;
                    if expr.len() > 100_000 {
                        return Err("expression longer than 100000 bytes".into());
                    }
                    let v = self.page(id, "evaluate", json!({ "expression": expr }), PAGE_CALL_TIMEOUT).await?;
                    let result = v.get("result").cloned().unwrap_or(Value::Null);
                    Ok(Out::PageText { what: format!("the value of an expression evaluated in tab {id}"), body: json_text(&result), trailer: String::new() })
                }
                other => Err(format!("{other} is not implemented")),
            }
        })
    }

    // ── Reading ─────────────────────────────────────────────────────────────

    async fn snapshot(&self, id: &str, args: &Map<String, Value>) -> ToolOut {
        let mut a = Map::new();
        if let Some(r) = arg_str(args, "ref") {
            a.insert("ref".into(), json!(valid_ref(r)?));
        }
        let compact = args.get("compact").and_then(Value::as_bool).unwrap_or(true);
        let interactive = arg_bool(args, "interactive");
        a.insert("compact".into(), json!(compact));
        a.insert("interactive".into(), json!(interactive));
        if let Some(d) = arg_u64(args, "depth") {
            a.insert("depth".into(), json!(d.clamp(1, 100)));
        }
        if let Some(m) = arg_u64(args, "maxChars") {
            a.insert("maxChars".into(), json!(m.clamp(1000, 200_000)));
        }
        let js_args = Value::Object(a);
        let v = self.page(id, "snapshot", js_args.clone(), PAGE_CALL_TIMEOUT).await?;
        let tree = str_of(&v, "tree").to_owned();
        if arg_str(args, "ref").is_none() {
            self.snaps_lock().insert(id.to_owned(), SnapState { doc: str_of(&v, "doc").to_owned(), tree: tree.clone(), args: js_args });
        }
        Ok(Out::PageText { what: format!("an accessibility snapshot of tab {id}"), body: tree, trailer: snapshot_meta(&v, compact, interactive) })
    }

    fn snaps_lock(&self) -> std::sync::MutexGuard<'_, std::collections::HashMap<String, SnapState>> {
        self.snaps.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    async fn snapshot_diff(&self, id: &str) -> ToolOut {
        let prev = self.snaps_lock().get(id).cloned();
        let Some(prev) = prev else {
            let mut out = self.snapshot(id, &Map::new()).await?;
            if let Out::PageText { trailer, .. } = &mut out {
                trailer.push_str("\nNo earlier snapshot of this tab in this session, so this is a full one; the next snapshot_diff will be a diff.");
            }
            return Ok(out);
        };
        let v = self.page(id, "snapshot", prev.args.clone(), PAGE_CALL_TIMEOUT).await?;
        let tree = str_of(&v, "tree").to_owned();
        let doc = str_of(&v, "doc").to_owned();
        self.snaps_lock().insert(id.to_owned(), SnapState { doc: doc.clone(), tree: tree.clone(), args: prev.args.clone() });
        let compact = prev.args.get("compact").and_then(Value::as_bool).unwrap_or(true);
        let interactive = prev.args.get("interactive").and_then(Value::as_bool).unwrap_or(false);
        if !doc.is_empty() && !prev.doc.is_empty() && doc != prev.doc {
            return Ok(Out::PageText {
                what: format!("an accessibility snapshot of tab {id}"),
                body: tree,
                trailer: format!(
                    "{}\nThe tab shows a new document since your last snapshot (it navigated or reloaded): this is a full snapshot and earlier refs are stale.",
                    snapshot_meta(&v, compact, interactive)
                ),
            });
        }
        let d = snapdiff::diff(&prev.tree, &tree);
        let mut trailer = String::new();
        if v.get("truncated").and_then(Value::as_bool) == Some(true) {
            trailer = "The snapshot behind this diff was truncated: changes past the cut are not seen.".into();
        }
        Ok(Out::PageText { what: format!("the changes in tab {id} since your last snapshot of it"), body: d.render(200), trailer })
    }

    async fn read_page(&self, id: &str, tab: Option<&TabInfo>) -> ToolOut {
        let v = self.page(id, "html", json!({}), PAGE_CALL_TIMEOUT).await?;
        let html = str_of(&v, "html").to_owned();
        // The URL WebKit reports, not the one the page claims.
        let url = tab.map(|t| t.url.clone()).unwrap_or_default();
        let (derived, typed) = tokio::task::spawn_blocking(move || {
            let capture = prism::Capture::new(&url, &html, now_ms() / 1000).map_err(|e| e.to_string())?;
            let d = prism::Prism::new().refract(&capture);
            Ok::<(Value, bool), String>((d.to_json(), d.is_typed()))
        })
        .await
        .map_err(|e| format!("read_page failed: {e}"))??;
        // The article Mozilla's Readability finds (clean title, byline and
        // text, capped), run in the isolated world on a copy of the page. The
        // page without an article, or a host that cannot run it, just lacks it.
        let article = self
            .page(id, "readerText", json!({ "maxChars": READER_TEXT_CHARS }), PAGE_CALL_TIMEOUT)
            .await
            .ok()
            .and_then(|v| v.get("article").cloned())
            .filter(|a| !a.is_null());
        // The page's readable text, outline and links, whether or not Prism
        // typed the page (#147): a typed object is often only metadata (JSON-LD,
        // OpenGraph), while what an agent reading a link aggregator or a web
        // app needs is the text. When the text is empty, `emptyBecause` says why.
        let readable = self.page(id, "readable", json!({}), PAGE_CALL_TIMEOUT).await.unwrap_or_else(|e| json!({ "error": e }));
        if typed {
            // The typed shape is kept (`uadp_type`, `id`, … stay at the top
            // level); the article and the readable text are more fields on the object.
            let mut derived = derived;
            let has_article = article.is_some();
            if let Some(obj) = derived.as_object_mut() {
                if let Some(a) = article {
                    obj.insert("article".into(), a);
                }
                obj.insert("readable".into(), readable);
            }
            let what = format!(
                "the structured content of tab {id}, derived by Prism, with the page's {}readable text, headings and links in `readable`",
                if has_article { "article text in `article`, its " } else { "" }
            );
            return Ok(Out::PageText { what, body: json_text(&derived), trailer: String::new() });
        }
        let mut body = json!({ "prism": derived, "readable": readable });
        if let Some(a) = article {
            body["article"] = a;
        }
        Ok(Out::PageText {
            what: format!("the content of tab {id}: Prism's structured object first, then the page's article text (when it has one), readable text, headings and links"),
            body: json_text(&body),
            trailer: String::new(),
        })
    }

    // ── Navigation detection ────────────────────────────────────────────────

    fn remember(&self, tab: &str, before: &Before) {
        self.shared.last_before.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(tab.to_owned(), before.clone());
    }

    /// One look at the tab for `NavWatch`.
    async fn observe(&self, tab: &str, refresh: bool, t0: Instant) -> Obs {
        let host = &*self.shared.host;
        let ps = host.page_state(tab).await.ok();
        let info = self.page(tab, "info", json!({}), Duration::from_millis(1500)).await.ok();
        if refresh {
            refresh_capture(host, tab).await;
        }
        let (inflight, quiet_ms) = host.hub().idle_state(tab, now_ms());
        let s = |k: &str| info.as_ref().and_then(|v| v.get(k)).and_then(Value::as_str).map(str::to_owned);
        Obs {
            elapsed_ms: ms(t0.elapsed()),
            loading: ps.as_ref().map(|p| p.loading),
            url: s("url").or_else(|| ps.map(|p| p.url)),
            doc: s("doc"),
            ready_state: s("readyState"),
            inflight,
            quiet_ms,
        }
    }

    /// A short look, after a key that is not known to navigate, at whether the
    /// tab is loading or already shows another document or URL (a change of the
    /// `#fragment` alone does not count). It costs 120 ms and one page call.
    /// It runs after every such key, arrows, Tab and Escape included: a page can
    /// bind any key to a navigation (a slideshow's arrows, a `g` shortcut), so
    /// no key is skipped.
    async fn key_started_navigation(&self, id: &str, before: &Before) -> bool {
        tokio::time::sleep(Duration::from_millis(120)).await;
        if self.shared.host.page_state(id).await.is_ok_and(|p| p.loading) {
            return true;
        }
        match self.page(id, "info", json!({}), Duration::from_millis(1500)).await {
            Ok(v) => {
                let now = before_of(&v);
                // A change of the #fragment alone is the page scrolling or routing
                // inside itself, not a navigation worth a full settle.
                let page_of = |u: &str| u.split('#').next().unwrap_or_default().to_owned();
                now.doc != before.doc || (!before.url.is_empty() && page_of(&now.url) != page_of(&before.url))
            }
            // The document is being replaced.
            Err(_) => true,
        }
    }

    /// Watch for a navigation the last action may have started; see `nav.rs`.
    pub(crate) async fn settle(&self, tab: &str, before: Before, start_ms: u64, timeout_ms: u64, quiet_ms: i64) -> Landed {
        let mut w = NavWatch::new(before, start_ms, timeout_ms, quiet_ms);
        let t0 = Instant::now();
        loop {
            let o = self.observe(tab, w.started(), t0).await;
            if let Verdict::Done(l) = w.observe(&o) {
                return l;
            }
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
    }

    /// `close_tab`: only the agent's own tabs, unless the user turned on Manage
    /// tabs; never the last browser tab; never over a half-filled form.
    async fn close_tab(&self, id: &str, tab: Option<&TabInfo>, tabs: &[TabInfo], settings: &Settings, args: &Map<String, Value>) -> ToolOut {
        let host = &*self.shared.host;
        let Some(tab) = tab else { return Err(format!("tab {id} does not exist or is not shared with AI")) };
        if tab.kind == TabKind::Streaming {
            return Err("close_tab is not available on streaming tabs".into());
        }
        if !host.opened_by_agent(id) && !settings.groups.tabs_manage {
            return Err(format!(
                "tab {id} was opened by the user. Closing it needs the Manage tabs group, which is off (Astral → Settings → Developer). Tabs you open with open_tab can be closed."
            ));
        }
        if tabs.iter().filter(|t| t.kind == TabKind::Browser).count() <= 1 {
            return Err("this is the last open tab: Astral never closes it".into());
        }
        if !arg_bool(args, "force") {
            // A page that cannot answer is not a reason to refuse.
            if let Ok(v) = self.page(id, "dirtyForms", json!({}), Duration::from_secs(3)).await {
                let dirty = v.get("dirty").and_then(Value::as_u64).unwrap_or(0);
                if dirty > 0 {
                    return Err(format!("tab {id} has {dirty} form field(s) with text that was typed and not sent. Nothing was closed; call close_tab again with force: true to close it anyway."));
                }
            }
        }
        host.close_tab(id).await?;
        Ok(Out::Plain(json!({ "tabId": id, "closed": true })))
    }

    /// After `open_tab`: until WebKit is done loading (None when the host cannot tell).
    pub(crate) async fn wait_loaded(&self, tab: &str, timeout: Duration) -> Option<bool> {
        let t0 = Instant::now();
        loop {
            let ps = self.shared.host.page_state(tab).await.ok()?;
            // A view created a moment ago may not have started its load yet.
            if !ps.loading && !ps.url.is_empty() && ps.url != "about:blank" {
                let ready = self.page(tab, "info", json!({}), Duration::from_millis(1500)).await.ok();
                if ready.as_ref().is_some_and(|v| str_of(v, "readyState") == "complete") {
                    return Some(true);
                }
            }
            if t0.elapsed() >= timeout {
                return Some(false);
            }
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    }

    async fn navigate(&self, id: &str, tab: Option<&TabInfo>, action: NavAction, args: &Map<String, Value>) -> ToolOut {
        let before = match self.page(id, "info", json!({}), Duration::from_millis(1500)).await {
            Ok(v) => before_of(&v),
            Err(_) => Before { url: tab.map(|t| t.url.clone()).unwrap_or_default(), doc: String::new() },
        };
        self.remember(id, &before);
        self.shared.host.navigate(id, action).await?;
        let timeout = arg_u64(args, "timeoutMs").unwrap_or(nav::SETTLE_TIMEOUT_MS).clamp(500, 30_000);
        let landed = self.settle(id, before, nav::NAVIGATE_START_MS, timeout, NETWORK_IDLE_MS).await;
        let mut out = Map::new();
        put_landed(&mut out, &landed);
        out.insert("waitedMs".into(), json!(landed.waited_ms));
        if !landed.navigated {
            out.insert("note".into(), json!("no navigation was seen within the wait: there may be nowhere to go (back/forward), or the page refused"));
        }
        Ok(Out::Page(format!("where tab {id} landed"), Value::Object(out)))
    }

    async fn wait_for(&self, tab: &str, args: &Map<String, Value>) -> ToolOut {
        let timeout_ms = arg_u64(args, "timeoutMs").unwrap_or(5000).clamp(50, 30_000);
        if arg_bool(args, "navigation") {
            // Waits for the tab to show something other than what it showed
            // before the last action — met at once if that action already
            // navigated.
            let last = self.shared.last_before.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(tab).cloned();
            let before = match last {
                Some(b) => b,
                None => self.page(tab, "info", json!({}), Duration::from_millis(1500)).await.map(|v| before_of(&v)).unwrap_or_default(),
            };
            let l = self.settle(tab, before, timeout_ms, timeout_ms, NETWORK_IDLE_MS).await;
            let mut out = Map::new();
            out.insert("met".into(), json!(l.navigated));
            put_landed(&mut out, &l);
            out.insert("waitedMs".into(), json!(l.waited_ms));
            return Ok(Out::Page(format!("where tab {tab} landed"), Value::Object(out)));
        }
        if arg_bool(args, "networkIdle") {
            // Idle means: WebKit is not loading, the document is complete, no
            // fetch/XHR is in flight and nothing was fetched for 500 ms. The
            // loading flag is what keeps this from answering about a page that
            // is about to be replaced.
            let t0 = Instant::now();
            loop {
                let o = self.observe(tab, true, t0).await;
                let loading = o.loading.unwrap_or(false);
                let complete = o.ready_state.as_deref().is_none_or(|r| r == "complete");
                if !loading && complete && o.inflight == 0 && o.quiet_ms >= NETWORK_IDLE_MS {
                    return Ok(Out::Plain(json!({ "met": true, "waitedMs": o.elapsed_ms })));
                }
                if o.elapsed_ms >= timeout_ms {
                    return Ok(Out::Plain(json!({ "met": false, "waitedMs": o.elapsed_ms, "inflight": o.inflight, "loading": loading, "readyState": o.ready_state })));
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
        }
        if arg_str(args, "text").is_none() && arg_str(args, "ref").is_none() {
            return Err("wait_for needs text, ref, networkIdle or navigation".into());
        }
        if let Some(r) = arg_str(args, "ref") {
            valid_ref(r)?;
        }
        let v = self
            .page(
                tab,
                "waitFor",
                json!({ "text": arg_str(args, "text"), "ref": arg_str(args, "ref"), "gone": arg_bool(args, "gone"), "timeoutMs": timeout_ms }),
                Duration::from_millis(timeout_ms + 3000),
            )
            .await?;
        Ok(Out::Plain(json!({ "met": v.get("met"), "waitedMs": v.get("waitedMs") })))
    }

    // ── Acting ──────────────────────────────────────────────────────────────

    /// Did the page see the native pointer events? Navigation counts as yes.
    async fn confirm_pointer(&self, id: &str, before: &Before) -> bool {
        self.confirm(id, before, "trustedMouseDown").await
    }

    async fn confirm(&self, id: &str, before: &Before, field: &str) -> bool {
        for _ in 0..8 {
            match self.page(id, "probe", json!({}), Duration::from_millis(1500)).await {
                Ok(v) => {
                    if str_of(&v, "doc") != before.doc || v.get("armed") == Some(&Value::Bool(false)) || v.get(field) == Some(&Value::Bool(true)) {
                        return true;
                    }
                }
                // The document is being replaced: something happened.
                Err(_) => return true,
            }
            if self.shared.host.page_state(id).await.is_ok_and(|p| p.loading) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
        false
    }

    /// Action cues (#112): show the agent's pointer, ripple or typing ring on
    /// the target and wait for the pointer to arrive. Does nothing unless the
    /// host shows cues (never the headless runner), and nothing at all, not
    /// even a wait, when the page drew no cue (a test-run marker already did,
    /// the target has no box). Best effort: a failed cue never fails the
    /// action. `target` is a ref or a locator; it never carries text.
    ///
    /// Returns the id of the document the cue was drawn in. The page ops that
    /// follow carry it as `expectDoc` (`guard_doc`): if the page navigated
    /// during the glide they refuse, and nothing is sent to the new page.
    async fn cue(&self, id: &str, kind: &str, target: Value) -> Option<String> {
        let cfg = self.shared.host.action_cues()?;
        let mut a = target.as_object().cloned().unwrap_or_default();
        a.insert("kind".into(), json!(kind));
        a.insert("moveMs".into(), json!(cfg.move_ms));
        let (drawn, doc) = match tokio::time::timeout(Duration::from_millis(1500), self.page(id, "cue", Value::Object(a), Duration::from_millis(1500))).await {
            Ok(Ok(v)) => (v.get("drawn").and_then(Value::as_bool) == Some(true), v.get("doc").and_then(Value::as_str).filter(|d| !d.is_empty()).map(str::to_owned)),
            _ => (false, None),
        };
        if drawn && cfg.move_ms > 0 {
            let t0 = Instant::now();
            tokio::time::sleep(Duration::from_millis(u64::from(cfg.move_ms))).await;
            let waited = u64::try_from(t0.elapsed().as_millis()).unwrap_or(u64::MAX);
            let _ = crate::server::CUE_WAITED.try_with(|c| c.set(c.get().saturating_add(waited)));
        }
        doc.filter(|_| drawn)
    }

    async fn click(&self, id: &str, args: &Map<String, Value>) -> ToolOut {
        let target_args = target(args, true)?;
        let count: u8 = if arg_bool(args, "doubleClick") { 2 } else { 1 };
        let mode = input_mode(args)?;
        // Before `point`: the pointer's glide must not sit between the
        // coordinates and the click they are for.
        let doc = self.cue(id, "click", Value::Object(target_args.clone())).await;
        let mut target_args = target_args;
        guard_doc(&mut target_args, doc);
        let pt = self.page(id, "point", Value::Object(target_args), PAGE_CALL_TIMEOUT).await?;
        let rf = str_of(&pt, "ref").to_owned();
        let fp = pt.get("fingerprint").cloned().unwrap_or(Value::Null);
        let obscured = pt.get("obscuredBy").filter(|o| !o.is_null()).cloned();
        let mut out = Map::new();
        if let Some(cover) = &obscured {
            if !arg_bool(args, "force") {
                out.insert("ok".into(), json!(false));
                out.insert("clicked".into(), json!(false));
                out.insert("ref".into(), json!(rf));
                out.insert("target".into(), fp);
                out.insert("obscuredBy".into(), cover.clone());
                out.insert("error".into(), json!("another element covers the target at every point tried: dismiss or act on obscuredBy (it has a ref), scroll, or pass force=true to click the target anyway"));
                return Ok(Out::Page(format!("the result of click in tab {id}"), Value::Object(out)));
            }
            out.insert("obscuredBy".into(), cover.clone());
        }
        let before = before_of(&pt);
        self.remember(id, &before);
        let x = pt.get("x").and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or(0.0);
        let y = pt.get("y").and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or(0.0);
        let mut note = None;
        let mut used = None;
        if mode != InputMode::Synthetic && obscured.is_none() {
            match self.shared.host.native_input(id, NativeInput::Click { x, y, count }).await {
                Ok(rep) => {
                    if self.confirm_pointer(id, &before).await {
                        used = Some(rep);
                    } else if mode == InputMode::Native {
                        return Err("the native click was sent but the page saw no trusted mousedown".into());
                    } else {
                        note = Some("the page saw no native mousedown (a listener may have swallowed it); sent a synthetic click".to_owned());
                    }
                }
                Err(e) if mode == InputMode::Native => return Err(e),
                Err(e) => note = Some(e),
            }
        } else if obscured.is_some() {
            note = Some("force=true: a synthetic click goes to the target even though something covers it".to_owned());
        }
        if used.is_none() {
            self.page(id, "click", json!({ "ref": rf, "clickCount": count }), PAGE_CALL_TIMEOUT).await?;
        }
        let landed = self.settle(id, before, nav::ACTION_SETTLE_MS, nav::SETTLE_TIMEOUT_MS, nav::SETTLE_QUIET_MS).await;
        out.insert("clicked".into(), json!(true));
        out.insert("ref".into(), json!(rf));
        out.insert("target".into(), fp);
        put_native(&mut out, used, note);
        put_landed(&mut out, &landed);
        Ok(Out::Page(format!("the result of click in tab {id}"), Value::Object(out)))
    }

    /// Poll `checkField` until the field holds what was typed (or time runs out).
    async fn await_field(&self, id: &str, chars: usize) -> Option<Value> {
        let budget = Duration::from_millis((800 + 3 * chars as u64).min(15_000));
        let t0 = Instant::now();
        let mut last = None;
        loop {
            if let Ok(v) = self.page(id, "checkField", json!({}), Duration::from_millis(1500)).await {
                if v.get("matches") == Some(&Value::Bool(true)) {
                    return Some(v);
                }
                last = Some(v);
            }
            if t0.elapsed() >= budget {
                return last;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn type_text(&self, id: &str, args: &Map<String, Value>, settings: &Settings) -> ToolOut {
        if args.contains_key("fromEval") {
            return self.type_from_eval(id, args, settings).await.0;
        }
        if !args.contains_key("text") {
            return Err("pass text, or fromEval to type a value computed in the page".into());
        }
        self.type_text_with(id, args, settings, TypeOpts::default()).await
    }

    /// `type({fromEval})` (#139): evaluate the expression in this tab, on the
    /// page the field is on, and type its value, which only this process ever
    /// holds: it is not in the result, the error, the audit line or the
    /// report. Returns the value too, so a test run can mask it wherever it
    /// turns up (a credential typed by name is handled the same way).
    ///
    /// Same tab and same origin by construction: the expression runs in the
    /// tab that is typed into, checked against the engine's URL before it runs
    /// (the page checks it again, in the same task) and again right before the
    /// keys; the field must be in the document the expression ran in. The
    /// expression is arbitrary code, so it needs the `evaluate` group, which
    /// the user leaves off by default.
    pub(crate) async fn type_from_eval(&self, id: &str, args: &Map<String, Value>, settings: &Settings) -> (ToolOut, Option<String>) {
        let mut value = None;
        let out = self.type_from_eval_inner(id, args, settings, &mut value).await;
        let out = match (out, value.as_deref()) {
            (Err(e), Some(v)) if v.chars().count() >= MIN_MASKED_CHARS => Err(e.replace(v, crate::testrun::MASK)),
            (Ok(Out::Page(w, mut j)), Some(v)) if v.chars().count() >= MIN_MASKED_CHARS => {
                crate::testexec::mask_value(&mut j, v);
                Ok(Out::Page(w, j))
            }
            (o, _) => o,
        };
        (out, value)
    }

    async fn type_from_eval_inner(&self, id: &str, args: &Map<String, Value>, settings: &Settings, value: &mut Option<String>) -> ToolOut {
        let expr = require(args, "fromEval")?;
        if args.contains_key("text") {
            return Err("pass either text or fromEval, not both".into());
        }
        if expr.trim().is_empty() || expr.len() > 10_000 {
            return Err("fromEval must be an expression of 1 to 10000 bytes".into());
        }
        if !settings.groups.evaluate {
            return Err("fromEval runs code in the page, so it needs the evaluate tool group, which the user turned off (Astral → Settings → Developer)".into());
        }
        let url = self.tab_url_now(id).await?;
        let url = Url::parse(&url).ok().filter(|u| u.origin().is_tuple() && matches!(u.scheme(), "http" | "https")).ok_or("refused: fromEval needs a tab on an http(s) page")?;
        let (want, want_js) = (crate::project::origin_of(&url), url.origin().ascii_serialization());
        let v = self.page(id, "evalValue", json!({ "expression": expr, "expectOrigin": want_js }), PAGE_CALL_TIMEOUT).await?;
        let text = v.get("value").and_then(Value::as_str).ok_or("the expression gave no value")?.to_owned();
        *value = Some(text.clone());
        let doc = v.get("doc").and_then(Value::as_str).unwrap_or_default().to_owned();
        if v.get("origin").and_then(Value::as_str) != Some(want_js.as_str()) || doc.is_empty() {
            return Err(format!("refused: the expression did not run on {want}"));
        }
        let mut a = args.clone();
        a.remove("fromEval");
        a.insert("text".into(), json!(text));
        let opts = TypeOpts { require_sensitive: false, origin: Some(&want), hide_count: true, doc: Some(&doc) };
        self.type_text_with(id, &a, settings, opts).await
    }

    /// The tab's address as the engine says it, else as the tab list does.
    pub(crate) async fn tab_url_now(&self, id: &str) -> Result<String, String> {
        let host = &*self.shared.host;
        if let Ok(p) = host.page_state(id).await {
            return Ok(p.url);
        }
        host.list_tabs().await.into_iter().find(|t| t.id == id).map(|t| t.url).ok_or_else(|| "the tab's address cannot be read".to_owned())
    }

    /// `page_fetch` / `astral.fetch` (#138). All the rules are in
    /// `pagefetch.rs`; this is the order: plan (refuses anything off-origin
    /// before sending), cue, read the origin once more, send from the page.
    async fn page_fetch(&self, id: &str, _tab: Option<&TabInfo>, args: &Map<String, Value>) -> ToolOut {
        // One read of the tab's address, one plan: the plan that is checked is the plan that is sent.
        let req = crate::pagefetch::plan(args, &self.tab_url_now(id).await?)?;
        self.fetch_protected(&req).await?;
        let (method, path) = req.cue_parts();
        let _ = self.cue(id, "fetch", json!({ "method": method, "path": path })).await;
        // Right before the request, as every acting call does: the engine's
        // URL, not the page's claim. The page checks it again when it sends.
        let now = self.tab_url_now(id).await.ok().and_then(|u| Url::parse(&u).ok()).map(|u| u.origin().ascii_serialization());
        if now.as_deref() != Some(req.origin.as_str()) {
            return Err(format!("refused: the tab left {} before the request was sent", req.origin));
        }
        let raw = self.shared.host.page_fetch(id, req.page_json(), Duration::from_secs(30)).await.map_err(|e| crate::capture::clean_text(&e, 500, false))?;
        let v = crate::pagefetch::finish(&raw, &req)?;
        Ok(Out::Page(format!("the response to {} {} from tab {id}", req.method, req.shown_url()), v))
    }

    /// `upload` / `astral.upload` (#151). The order matters:
    /// 1. the arguments, and the tab: an http(s) page that is not on a
    ///    protected env (checked on every project this session knows, failing
    ///    closed);
    /// 2. the page says what the target is (a file input, whether it takes
    ///    several files), so nothing is read from disk for a wrong target;
    /// 3. Rust reads the files (`upload.rs`: allowed folders only, every
    ///    check) in one blocking step, before any byte reaches the page;
    /// 4. the cue names the files in the tab, the tab's origin is read once
    ///    more, and the bytes go to the page in chunks, to attach in one go.
    ///
    /// The page gets names, MIME types and bytes, never a path.
    #[allow(clippy::too_many_lines)] // one flow: check, find, read, show, send, settle
    async fn upload(&self, id: &str, args: &Map<String, Value>) -> ToolOut {
        let paths: Vec<String> = match args.get("paths") {
            Some(Value::Array(a)) if !a.is_empty() && a.len() <= crate::upload::MAX_FILES => {
                a.iter().map(|v| v.as_str().map(str::to_owned).ok_or("paths must be an array of strings")).collect::<Result<_, _>>()?
            }
            Some(Value::Array(a)) if !a.is_empty() => return Err(format!("at most {} files per upload, got {}", crate::upload::MAX_FILES, a.len())),
            _ => return Err("pass paths: a non-empty array of file paths (absolute, or relative to the project root)".into()),
        };
        let want = target(args, true)?;
        let url = self.tab_url_now(id).await?;
        let origin = Url::parse(&url).ok().filter(|u| u.origin().is_tuple() && matches!(u.scheme(), "http" | "https")).map(|u| u.origin().ascii_serialization()).ok_or("refused: upload needs a tab on an http(s) page")?;
        self.upload_protected(&url, &origin).await?;
        let probe = self.page(id, "uploadTarget", Value::Object(want), PAGE_CALL_TIMEOUT).await?;
        if paths.len() > 1 && probe.get("multiple").and_then(Value::as_bool) != Some(true) {
            return Err("the file input takes one file (it has no multiple attribute): pass one path".into());
        }
        let roots = self.upload_roots().await;
        let files = tokio::task::spawn_blocking(move || crate::upload::load_files(&paths, &roots, crate::upload::Limits::DEFAULT)).await.map_err(|e| e.to_string())??;
        let total: u64 = files.iter().map(|f| f.bytes.len() as u64).sum();
        let shown: Vec<Value> = files.iter().map(|f| json!({ "name": f.name, "size": f.bytes.len(), "type": f.mime })).collect();
        let rf = str_of(&probe, "ref").to_owned();
        let label = crate::capture::clean_text(&files.iter().map(|f| format!("{} ({})", f.name, human_size(f.bytes.len() as u64))).collect::<Vec<_>>().join(", "), 100, false);
        let cue_doc = self.cue(id, "upload", json!({ "ref": rf, "label": label })).await;
        // Same document as the probe, or nothing is sent.
        let doc = cue_doc.or_else(|| probe.get("doc").and_then(Value::as_str).map(str::to_owned));
        // WebKit's URL, not the page's claim, right before the bytes go out.
        let now = self.tab_url_now(id).await.ok().and_then(|u| Url::parse(&u).ok()).map(|u| u.origin().ascii_serialization());
        if now.as_deref() != Some(origin.as_str()) {
            return Err(format!("refused: the tab left {origin} before the files were sent"));
        }
        // The durable record and the app-side notice, before a byte leaves and
        // whatever the cue setting is (the page cue above is a courtesy).
        self.record_upload(id, &origin, &files);
        let before = before_of(&probe);
        self.remember(id, &before);
        let token = {
            use ring::rand::SecureRandom as _;
            let mut b = [0u8; 12];
            let _ = ring::rand::SystemRandom::new().fill(&mut b);
            crate::transport::hex(&b)
        };
        let sent = self.upload_send(id, &token, &rf, doc.as_deref(), &files).await;
        if sent.is_err() {
            let _ = self.page(id, "uploadAbort", json!({ "token": token }), Duration::from_millis(1500)).await;
        }
        let v = sent?;
        let landed = self.settle(id, before, nav::SELECT_SETTLE_MS, nav::SETTLE_TIMEOUT_MS, nav::SETTLE_QUIET_MS).await;
        let mut out = Map::new();
        out.insert("uploaded".into(), Value::Array(shown));
        out.insert("bytes".into(), json!(total));
        if let Some(x) = v.get("ref") {
            out.insert("ref".into(), x.clone());
        }
        if let Some(fp) = v.get("fingerprint") {
            out.insert("target".into(), fp.clone());
        }
        // The page's own count is the check that it took them.
        out.insert("pageHolds".into(), json!(v.get("attached").and_then(Value::as_array).map_or(0, Vec::len)));
        let accept = str_of(&probe, "accept");
        if !accept.is_empty() {
            out.insert("accept".into(), json!(accept));
            let bad: Vec<&str> = files.iter().filter(|f| !accept_allows(accept, &f.name, f.mime)).map(|f| f.name.as_str()).collect();
            if !bad.is_empty() {
                out.insert("acceptNote".into(), json!(format!("the input's accept is {accept:?}; the page may reject: {}", bad.join(", "))));
            }
        }
        if let Some(via) = probe.get("via").filter(|v| !v.is_null()) {
            out.insert("foundVia".into(), via.clone());
        }
        out.insert("next".into(), json!("the files are attached to the input and the page was told (input, change); click the page's own button to send the form"));
        put_landed(&mut out, &landed);
        Ok(Out::Page(format!("the result of upload in tab {id}"), Value::Object(out)))
    }

    /// Stage, send and attach: `uploadBegin`, `uploadChunk`s, `uploadApply`.
    async fn upload_send(&self, id: &str, token: &str, rf: &str, doc: Option<&str>, files: &[crate::upload::UploadFile]) -> Result<Value, String> {
        use base64::Engine as _;
        /// Raw bytes per call (about 4 MB once encoded).
        const CHUNK: usize = 3 * 1024 * 1024;
        let t = Duration::from_secs(20);
        let guard = |mut a: Map<String, Value>| {
            guard_doc(&mut a, doc.map(str::to_owned));
            Value::Object(a)
        };
        let decl: Vec<Value> = files.iter().map(|f| json!({ "name": f.name, "type": f.mime, "size": f.bytes.len() })).collect();
        let begin = json!({ "token": token, "ref": rf, "files": decl });
        self.page(id, "uploadBegin", guard(begin.as_object().cloned().unwrap_or_default()), t).await?;
        for (i, f) in files.iter().enumerate() {
            for piece in f.bytes.chunks(CHUNK) {
                let data = base64::engine::general_purpose::STANDARD.encode(piece);
                self.page(id, "uploadChunk", guard(json!({ "token": token, "i": i, "data": data }).as_object().cloned().unwrap_or_default()), t).await?;
            }
        }
        self.page(id, "uploadApply", guard(json!({ "token": token }).as_object().cloned().unwrap_or_default()), t).await
    }

    /// The folders `upload` may read from for this session: its client's
    /// project roots (the roots `.astral/` is read from), then the folders
    /// the host says the user allowed. The app's own replays (session 0) get
    /// only the root of the project the replayed test belongs to (no root
    /// when it has none): they never see another client's roots. Every root
    /// is judged again by `upload.rs` (home, Astral's data, system app-data).
    async fn upload_roots(&self) -> Vec<crate::upload::AllowedRoot> {
        let roots = if self.session == 0 {
            self.replay_root.lock().unwrap_or_else(std::sync::PoisonError::into_inner).iter().cloned().collect()
        } else {
            self.shared.session_roots(self.session).await
        };
        let mut v: Vec<crate::upload::AllowedRoot> = roots.into_iter().map(|path| crate::upload::AllowedRoot { path, allow_ignored: false }).collect();
        v.extend(self.shared.host.upload_folders());
        v
    }

    /// `upload` on a protected env is refused, whatever the group says: it
    /// puts files from this machine into a production page. Every project the
    /// app knows is consulted ([`Self::every_known_project`]), not only this
    /// session's, and the rule fails closed: a config that cannot be read could be hiding a
    /// protected env.
    async fn upload_protected(&self, url: &str, origin: &str) -> Result<(), String> {
        let (protected, unreadable) = self.protected_env(url).await;
        if protected {
            return Err(format!("refused: {origin} is a protected env in a project's .astral/config.json, and upload never puts files from this computer into a protected env's pages"));
        }
        if unreadable {
            return Err("refused: the .astral/config.json of a project this session knows could not be read, so a protected env cannot be ruled out; upload is refused until it is fixed".into());
        }
        Ok(())
    }

    /// `(protected, unreadable)` for a URL across every project the app knows:
    /// whether one of them marks that origin's env protected, and whether a
    /// config could not be read (so protection cannot be ruled out). A failed
    /// check counts as both.
    pub(crate) async fn protected_env(&self, url: &str) -> (bool, bool) {
        let projects = self.every_known_project().await;
        let url = url.to_owned();
        tokio::task::spawn_blocking(move || {
            let mut protected = false;
            let mut unreadable = false;
            for root in &projects {
                match crate::project::load_config(root) {
                    Ok(Some(cfg)) => protected |= crate::savedexec::url_is_protected(&cfg, &url),
                    Ok(None) => {}
                    Err(_) => unreadable = true,
                }
            }
            (protected, unreadable)
        })
        .await
        .unwrap_or((true, true))
    }

    /// The protected-env rule for the direct tool (#138): when the tab's origin
    /// is protected in the config of any project this session knows (client
    /// roots, folders the user added), only GET or HEAD without a body goes
    /// out. It fails closed: when the `.astral/config.json` of a known project
    /// cannot be read or parsed, protection cannot be ruled out, so anything
    /// but GET or HEAD is refused. A project with no config file protects
    /// nothing.
    async fn fetch_protected(&self, req: &crate::pagefetch::FetchReq) -> Result<(), String> {
        if req.is_read() && req.body.is_none() {
            return Ok(());
        }
        let origin = req.origin.clone();
        let projects = self.projects().await;
        let (protected, unreadable) = tokio::task::spawn_blocking(move || {
            let mut protected = false;
            let mut unreadable = false;
            for (root, _) in &projects {
                match crate::project::load_config(root) {
                    Ok(Some(cfg)) => protected |= crate::savedexec::url_is_protected(&cfg, &origin),
                    Ok(None) => {}
                    Err(_) => unreadable = true,
                }
            }
            (protected, unreadable)
        })
        .await
        .unwrap_or((true, true));
        if protected {
            return crate::pagefetch::check_protected(req);
        }
        if unreadable {
            return Err("refused: the .astral/config.json of a project this session knows could not be read, so a protected env cannot be ruled out; astral.fetch and page_fetch only send GET or HEAD until it is fixed".into());
        }
        Ok(())
    }

    /// `type`, with the checks a credential fill adds (`testexec.rs`): the
    /// focused field must be sensitive, the tab must still be on `origin`
    /// right before the keys go out, and the result does not say how many
    /// characters were typed.
    #[allow(clippy::too_many_lines)] // one flow: focus, type natively or not, verify, submit, settle
    pub(crate) async fn type_text_with(&self, id: &str, args: &Map<String, Value>, settings: &Settings, opts: TypeOpts<'_>) -> ToolOut {
        // No ref or locator: type into the element that has focus (#143).
        let mut a = target(args, false)?;
        let text = require(args, "text")?;
        let chars = text.chars().count();
        if chars > 100_000 {
            return Err("text longer than 100000 characters".into());
        }
        let submit = arg_bool(args, "submit");
        let append = arg_bool(args, "append");
        let mode = input_mode(args)?;
        // From the user's settings, never from the agent's arguments.
        let allow_password = settings.groups.password_fields;
        // The cue goes first, before the field is focused and checked: nothing
        // may sit between those checks and the keystrokes (a page could move
        // focus or navigate during the wait). The ring only: what is typed is
        // never shown, and a sensitive field gets nothing more than any other.
        let doc = self.cue(id, if a.is_empty() { "key" } else { "type" }, Value::Object(a.clone())).await;
        guard_doc(&mut a, doc);
        a.insert("text".into(), json!(text));
        a.insert("append".into(), json!(append));
        a.insert("allowPassword".into(), json!(allow_password));
        let f = self.page(id, "focusField", Value::Object(a), PAGE_CALL_TIMEOUT).await?;
        if let Some(doc) = opts.doc {
            if f.get("doc").and_then(Value::as_str) != Some(doc) {
                return Err("refused: the page changed between computing the value and typing it (a new document): nothing was typed".into());
            }
        }
        if opts.require_sensitive && f.get("sensitive").and_then(Value::as_bool) != Some(true) {
            return Err("refused: a secret is only typed into a password, one-time-code or other sensitive field (one the page can never read back to you); this field is not one".into());
        }
        if let Some(want) = opts.origin {
            // WebKit's URL, not the page's claim, right before the keys go out.
            let now = self.shared.host.page_state(id).await.ok().and_then(|p| Url::parse(&p.url).ok()).map(|u| crate::project::origin_of(&u));
            if now.as_deref() != Some(want) {
                return Err(format!("refused: the tab left {want} before the credential was typed"));
            }
        }
        let r = str_of(&f, "ref").to_owned();
        let before = before_of(&f);
        self.remember(id, &before);
        let multiline = f.get("multiline").and_then(Value::as_bool).unwrap_or(false);
        let mut out = Map::new();
        let mut note = None;
        let mut used: Option<NativeReport> = None;
        if mode != InputMode::Synthetic {
            match input::text_strokes(text, multiline) {
                Err(e) if mode == InputMode::Native => return Err(e),
                Err(e) => note = Some(e),
                Ok(mut strokes) => {
                    if strokes.is_empty() && !append {
                        // Typing "" replaces the selected content with nothing.
                        strokes.push(input::backspace());
                    }
                    if strokes.is_empty() {
                        used = Some(NativeReport::default());
                    } else {
                        match self.shared.host.native_input(id, NativeInput::Keys(strokes)).await {
                            Ok(rep) => {
                                let check = self.await_field(id, chars).await;
                                let matches = check.as_ref().and_then(|v| v.get("matches")).and_then(Value::as_bool);
                                let changed = check.as_ref().and_then(|v| v.get("changed")).and_then(Value::as_bool);
                                match (matches, changed) {
                                    (Some(true), _) => used = Some(rep),
                                    (Some(false), Some(true)) => {
                                        used = Some(rep);
                                        out.insert("valueMatches".into(), json!(false));
                                        note = Some("the field holds something other than the text typed (an input mask, maxlength, or the page rewrote it)".into());
                                    }
                                    _ if mode == InputMode::Native => return Err("native typing did not reach the field".into()),
                                    _ => note = Some("native typing did not reach the field; typed synthetically".into()),
                                }
                            }
                            Err(e) if mode == InputMode::Native => return Err(e),
                            Err(e) => note = Some(e),
                        }
                    }
                }
            }
        }
        let mut submitted = Value::Null;
        if used.is_none() {
            let v = self
                .page(id, "type", json!({ "ref": r, "text": text, "append": append, "submit": submit, "allowPassword": allow_password }), PAGE_CALL_TIMEOUT)
                .await?;
            submitted = v.get("submitted").cloned().unwrap_or(Value::Null);
        } else if submit {
            if self.shared.host.native_input(id, NativeInput::Keys(vec![input::enter()])).await.is_ok() {
                submitted = json!("enter");
            } else {
                let v = self.page(id, "pressKey", json!({ "key": "Enter", "ref": r }), PAGE_CALL_TIMEOUT).await?;
                submitted = v.get("effect").cloned().unwrap_or(json!("enter"));
            }
        }
        out.insert("typed".into(), if opts.hide_count { json!(true) } else { json!(chars) });
        if f.get("sensitive").and_then(Value::as_bool) == Some(true) {
            // A password/one-time-code/card field: test reports mask what was typed.
            out.insert("sensitive".into(), json!(true));
        }
        out.insert("ref".into(), json!(r));
        out.insert("target".into(), f.get("fingerprint").cloned().unwrap_or(Value::Null));
        put_native(&mut out, used, note);
        if submit {
            out.insert("submitted".into(), submitted);
            let landed = self.settle(id, before, nav::ACTION_SETTLE_MS, nav::SETTLE_TIMEOUT_MS, nav::SETTLE_QUIET_MS).await;
            put_landed(&mut out, &landed);
        }
        Ok(Out::Page(format!("the result of type in tab {id}"), Value::Object(out)))
    }

    async fn press_key(&self, id: &str, args: &Map<String, Value>) -> ToolOut {
        let key = require(args, "key")?;
        let combo = input::parse_combo(key)?;
        let mode = input_mode(args)?;
        let mut a = target(args, false)?;
        let doc = self.cue(id, "key", Value::Object(a.clone())).await;
        guard_doc(&mut a, doc);
        let f = self.page(id, "focusTarget", Value::Object(a), PAGE_CALL_TIMEOUT).await?;
        let r = f.get("ref").and_then(Value::as_str).map(str::to_owned);
        let before = before_of(&f);
        self.remember(id, &before);
        let mut note = None;
        let mut used = None;
        // #146: with no text field focused, Backspace and Alt/Cmd+Arrow are the
        // browser's back/forward. A native one would take the tab off the page:
        // `auto` sends it to the page's own handlers instead, `native` refuses.
        // When focus is inside a frame or shadow root Astral cannot look into,
        // the state is unknown and the native key goes through, with a note.
        let editable = f.get("editable").and_then(Value::as_bool).unwrap_or(false);
        let unknown = f.get("focusUnknown").and_then(Value::as_bool).unwrap_or(false);
        let mut mode = mode;
        if combo.leaves_page_unfocused() && !combo.stroke.modifiers.command && mode != InputMode::Synthetic && !editable {
            if unknown {
                note = Some(format!(
                    "focus is inside a frame or shadow root Astral cannot inspect, so it could not tell whether a text field has it; {key} was sent natively and takes the tab back in its history if none does"
                ));
            } else {
                let on = f.get("activeTag").and_then(Value::as_str).map_or_else(|| "nothing".to_owned(), |t| format!("a <{}>", crate::capture::clean_text(t, 20, false)));
                if mode == InputMode::Native {
                    return Err(format!(
                        "refused: {key} would take the tab back in its history because no editable element has focus (focus is on {on}). Pass a ref or locator of the field, or click it first; input=auto sends the key to the page only"
                    ));
                }
                note = Some(format!(
                    "no editable element has focus (focus is on {on}), so {key} was sent to the page only, as a synthetic event: a native one would take the tab back in its history. Pass input=native to refuse instead"
                ));
                mode = InputMode::Synthetic;
            }
        }
        if combo.stroke.modifiers.command {
            if mode == InputMode::Native {
                return Err("Cmd combinations are never sent as native input".into());
            }
            note = Some("Cmd combinations are sent as synthetic events, so they cannot paste the user's clipboard or reach Astral's own shortcuts".to_owned());
        } else if mode != InputMode::Synthetic {
            match self.shared.host.native_input(id, NativeInput::Keys(vec![combo.stroke.clone()])).await {
                Ok(rep) => {
                    if self.confirm(id, &before, "trustedKeyDown").await {
                        used = Some(rep);
                    } else if mode == InputMode::Native {
                        return Err("the native key was sent but the page saw no trusted keydown".into());
                    } else {
                        let n = "the page saw no native keydown; sent a synthetic one";
                        note = Some(note.take().map_or_else(|| n.to_owned(), |prev| format!("{prev}. {n}")));
                    }
                }
                Err(e) if mode == InputMode::Native => return Err(e),
                Err(e) => note = Some(e),
            }
        }
        let mut out = Map::new();
        out.insert("pressed".into(), json!(key));
        if used.is_none() {
            let v = self.page(id, "pressKey", json!({ "key": key, "ref": r }), PAGE_CALL_TIMEOUT).await?;
            if let Some(e) = v.get("effect").filter(|e| !e.is_null()) {
                out.insert("effect".into(), e.clone());
            }
        }
        if let Some(r) = &r {
            out.insert("ref".into(), json!(r));
            out.insert("target".into(), f.get("fingerprint").cloned().unwrap_or(Value::Null));
        }
        put_native(&mut out, used, note);
        if combo.may_navigate() || combo.leaves_page_unfocused() {
            let landed = self.settle(id, before, nav::ACTION_SETTLE_MS, nav::SETTLE_TIMEOUT_MS, nav::SETTLE_QUIET_MS).await;
            put_landed(&mut out, &landed);
        } else if self.key_started_navigation(id, &before).await {
            // Any other key can navigate too (a page shortcut, a focused link).
            let landed = self.settle(id, before, nav::ACTION_SETTLE_MS, nav::SETTLE_TIMEOUT_MS, nav::SETTLE_QUIET_MS).await;
            put_landed(&mut out, &landed);
        }
        Ok(Out::Page(format!("the result of press_key in tab {id}"), Value::Object(out)))
    }

    // ── Checking ────────────────────────────────────────────────────────────

    async fn verify_url(&self, id: &str, tab: Option<&TabInfo>, args: &Map<String, Value>) -> ToolOut {
        let pattern = require(args, "pattern")?;
        if pattern.is_empty() || pattern.chars().count() > 2000 {
            return Err("pattern must be 1 to 2000 characters".into());
        }
        let timeout = Duration::from_millis(verify_timeout(args));
        let t0 = Instant::now();
        loop {
            let url = if let Ok(p) = self.shared.host.page_state(id).await {
                p.url
            } else {
                let tabs = self.shared.host.list_tabs().await;
                tabs.iter().find(|t| t.id == id).map(|t| t.url.clone()).or_else(|| tab.map(|t| t.url.clone())).unwrap_or_default()
            };
            let pass = url_matches(&url, pattern);
            if pass || t0.elapsed() >= timeout {
                let how = if pattern.contains('*') { "matches the pattern" } else { "contains the text" };
                let evidence = format!("the tab is at {url}{}", if pass { format!(", which {how}") } else { String::new() });
                return Ok(Out::Page(format!("a check of tab {id}"), json!({ "pass": pass, "evidence": capped(&evidence) })));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    async fn batch(&self, id: &str, tab: Option<&TabInfo>, tabs: &[TabInfo], settings: &Settings, args: &Map<String, Value>) -> ToolOut {
        self.batch_guarded(id, tab, tabs, settings, args, None).await
    }

    /// [`Self::batch`] with an optional [`StepGuard`] asked before each step
    /// (in-process callers re-check their origin scope and confirm form
    /// submissions there). A guard refusal is the step's error and stops the
    /// batch, as any step failure does.
    pub(crate) async fn batch_guarded(&self, id: &str, tab: Option<&TabInfo>, tabs: &[TabInfo], settings: &Settings, args: &Map<String, Value>, guard: Option<&dyn StepGuard>) -> ToolOut {
        let steps = args.get("steps").and_then(Value::as_array).ok_or("`steps` must be an array of {tool, args}")?;
        if steps.is_empty() || steps.len() > MAX_BATCH_STEPS {
            return Err(format!("a batch has 1 to {MAX_BATCH_STEPS} steps"));
        }
        let facts = tab.map(|t| policy::TabFacts { kind: t.kind, shared: t.shared, private: t.user_private() });
        let mut results = Vec::with_capacity(steps.len());
        let mut stopped_at = None;
        for (i, step) in steps.iter().enumerate() {
            let tool = step.get("tool").and_then(Value::as_str).unwrap_or_default();
            let mut step_args = step.get("args").and_then(Value::as_object).cloned().unwrap_or_default();
            // Every step runs on the batch's tab, whatever it says.
            step_args.insert("tabId".into(), json!(id));
            let outcome = if tool == "type" && step_args.contains_key("fromEval") {
                // The value is computed and typed in one flow that does not fit a batch's per-step guard.
                Err("fromEval cannot run in a batch: call type with fromEval on its own (or from run_script)".to_owned())
            } else if BATCH_TOOLS.contains(&tool) {
                match policy::authorize(settings, tool, Some(id), facts) {
                    Ok(spec) => {
                        let allowed = match guard {
                            Some(g) => g.before_step(tool, &step_args).await,
                            None => Ok(()),
                        };
                        match allowed {
                            Ok(()) => self.run(spec, id, tab, tabs, settings, &step_args).await.map(Out::into_step),
                            Err(e) => Err(e),
                        }
                    }
                    Err(e) => Err(e.to_string()),
                }
            } else {
                Err(format!("{:?} cannot run in a batch: use one of {}", tool.chars().take(40).collect::<String>(), BATCH_TOOLS.join(", ")))
            };
            self.record(&format!("batch:{}", tool.chars().take(40).collect::<String>()), Some(id.to_owned()), outcome.as_ref().err().map(String::as_str));
            match outcome {
                Ok(v) => {
                    let failed = step_failed(&v);
                    results.push(json!({ "step": i, "tool": tool, "ok": !failed, "result": v }));
                    if failed {
                        stopped_at = Some(i);
                        break;
                    }
                }
                Err(e) => {
                    results.push(json!({ "step": i, "tool": tool, "ok": false, "error": e }));
                    stopped_at = Some(i);
                    break;
                }
            }
        }
        let completed = results.len() - usize::from(stopped_at.is_some());
        Ok(Out::Page(
            format!("the results of a batch of {} steps in tab {id}", steps.len()),
            json!({ "ok": stopped_at.is_none(), "completed": completed, "steps": steps.len(), "stoppedAt": stopped_at, "results": results }),
        ))
    }
}

fn verify_timeout(args: &Map<String, Value>) -> u64 {
    arg_u64(args, "timeoutMs").unwrap_or(0).min(30_000)
}

fn snapshot_meta(v: &Value, compact: bool, interactive: bool) -> String {
    let n = |k: &str| v.get(k).and_then(Value::as_u64).unwrap_or(0);
    let mut s = format!(
        "refs: {} shown ({} new) · truncated: {} · cross-origin iframes (opaque): {} · mode: {}",
        n("refs"),
        n("newRefs"),
        v.get("truncated").and_then(Value::as_bool).unwrap_or(false),
        n("opaqueIframes"),
        match (interactive, compact) {
            (true, _) => "interactive",
            (false, true) => "compact",
            (false, false) => "full",
        }
    );
    if v.get("truncated").and_then(Value::as_bool) == Some(true) {
        if let Some(c) = v.get("cutInside").and_then(Value::as_str) {
            let _ = write!(s, " · cut inside {}", untrusted_ref(c));
        }
    }
    s
}

/// The `errors` tool / resource answer: (compact lines, our own trailer).
/// Only kinds the settings allow are listed; the trailer says what was hidden.
pub(crate) fn errors_parts(hub: &DevHub, tab: &str, settings: &Settings, since: u64, kinds: Option<&[ErrorKind]>) -> (String, String) {
    let list = hub.errors.list(tab, since);
    let mut hidden = 0usize;
    let mut lines = Vec::new();
    for g in &list.groups {
        if !g.kind.allowed(&settings.groups) {
            hidden += 1;
            continue;
        }
        if kinds.is_some_and(|k| !k.contains(&g.kind)) {
            continue;
        }
        lines.push(errors::compact_line(g));
    }
    let body = if lines.is_empty() {
        if since > 0 { "(no new or recurring errors since that cursor)".to_owned() } else { "(no errors captured in this tab)".to_owned() }
    } else {
        lines.join("\n")
    };
    let mut trailer = format!("nextSeq={} (pass sinceSeq={} to get only groups that are new or recurred after this). Most recently changed first. error_detail(id) has the stack, request and a redacted response preview.", list.next_seq, list.next_seq);
    if hidden > 0 {
        let _ = write!(trailer, " {hidden} group(s) hidden: their kind needs a tool group (console or network) the user turned off.");
    }
    (body, trailer)
}

/// The `errors` answer as data, for `run_script`: one object per visible group.
pub(crate) fn errors_data(hub: &DevHub, tab: &str, settings: &Settings, since: u64, kinds: Option<&[ErrorKind]>) -> Value {
    let list = hub.errors.list(tab, since);
    let mut hidden = 0usize;
    let mut groups = Vec::new();
    for g in &list.groups {
        if !g.kind.allowed(&settings.groups) {
            hidden += 1;
            continue;
        }
        if kinds.is_some_and(|k| !k.contains(&g.kind)) {
            continue;
        }
        let mut o = Map::new();
        o.insert("id".into(), json!(g.id));
        o.insert("kind".into(), json!(g.kind.as_str()));
        o.insert("count".into(), json!(g.count));
        o.insert("message".into(), json!(g.message.lines().next().unwrap_or_default().chars().take(300).collect::<String>()));
        if let Some(a) = &g.action {
            o.insert("action".into(), json!({ "kind": a.kind, "label": a.label, "role": a.role }));
        }
        if let Some(src) = &g.source {
            let at = match &src.resolved {
                Some(r) => format!("{}:{}:{}", r.file, r.line, r.col),
                None => format!("{}:{}:{}", src.url, src.line, src.col),
            };
            o.insert("at".into(), json!(at));
        }
        if let Some(r) = &g.request {
            o.insert("request".into(), json!({ "method": r.method, "url": r.url, "status": r.status, "durationMs": r.duration_ms }));
        }
        groups.push(Value::Object(o));
    }
    json!({ "groups": groups, "nextSeq": list.next_seq, "hidden": hidden })
}

/// The same answer as one text, for the `astral://tabs/<tab>/errors` resource.
pub(crate) fn errors_text(hub: &DevHub, tab: &str, settings: &Settings, since: u64, kinds: Option<&[ErrorKind]>) -> String {
    let (body, trailer) = errors_parts(hub, tab, settings, since, kinds);
    format!("{}\n{trailer}", crate::untrusted::wrap(&format!("the Error Inbox of tab {tab} (messages, URLs and labels are page-controlled)"), &capped(&body)))
}

/// A ref as printed outside the untrusted block: only `e` + digits survive.
fn untrusted_ref(r: &str) -> String {
    valid_ref(r).map(str::to_owned).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_patterns() {
        assert!(url_matches("https://news.ycombinator.com/item?id=1", "item?id="));
        assert!(!url_matches("https://a/", "b"));
        assert!(url_matches("https://a.example/x/y?q=1", "https://*.example/*"));
        assert!(url_matches("https://a.example/x/y", "*/x/*"));
        assert!(!url_matches("https://a.example/x", "https://*.org/*"));
        assert!(url_matches("https://a/b", "*"));
        assert!(url_matches("https://a/b", "https://a/b*"));
        assert!(!url_matches("https://a/", "https://a/*b"));
    }

    #[test]
    fn locators_are_validated() {
        assert_eq!(sanitize_locator(&json!({"role": "Button", "name": "Save"})).unwrap(), json!({"role": "button", "name": "Save"}));
        assert!(sanitize_locator(&json!({"nth": 1})).is_err(), "needs role, name or text");
        assert!(sanitize_locator(&json!({"role": "button\"]"})).is_err());
        // A CSS selector is a locator on its own, or narrows a role (#144).
        assert_eq!(sanitize_locator(&json!({"css": " [data-x=\"1\"] > div "})).unwrap(), json!({"css": "[data-x=\"1\"] > div"}));
        assert_eq!(sanitize_locator(&json!({"role": "textbox", "css": ".ed", "nth": 1})).unwrap(), json!({"role": "textbox", "css": ".ed", "nth": 1}));
        assert!(sanitize_locator(&json!({"nth": 1, "exact": true})).is_err(), "nth alone is not a locator");
        assert!(sanitize_locator(&json!({"css": ""})).is_err());
        assert!(sanitize_locator(&json!({"css": "a\nb"})).is_err());
        assert!(sanitize_locator(&json!({"css": "x".repeat(501)})).is_err());
        assert!(sanitize_locator(&json!({"css": 5})).is_err());
        assert!(sanitize_locator(&json!({"role": "button", "xpath": "//a"})).is_err());
        assert!(sanitize_locator(&json!({"text": "x".repeat(501)})).is_err());
        assert!(sanitize_locator(&json!("button")).is_err());
        let full = sanitize_locator(&json!({"role": "link", "name": "More", "nth": 2, "exact": true})).unwrap();
        assert_eq!(full["nth"], 2);
    }

    #[test]
    fn targets_take_a_ref_or_a_locator() {
        let m = |v: Value| v.as_object().cloned().unwrap();
        assert_eq!(target(&m(json!({"ref": "e12"})), true).unwrap()["ref"], "e12");
        assert!(target(&m(json!({"ref": "12"})), true).is_err());
        assert!(target(&m(json!({"ref": "e1x"})), true).is_err());
        assert!(target(&m(json!({"locator": {"role": "button", "name": "Go"}})), true).unwrap().contains_key("locator"));
        assert!(target(&m(json!({})), true).is_err());
        assert!(target(&m(json!({})), false).unwrap().is_empty());
    }

    #[test]
    fn input_modes() {
        let m = |v: Value| v.as_object().cloned().unwrap();
        assert_eq!(input_mode(&m(json!({}))).unwrap(), InputMode::Auto);
        assert_eq!(input_mode(&m(json!({"input": "synthetic"}))).unwrap(), InputMode::Synthetic);
        assert_eq!(input_mode(&m(json!({"input": "native"}))).unwrap(), InputMode::Native);
        assert!(input_mode(&m(json!({"input": "telepathy"}))).is_err());
    }

    #[test]
    fn batch_failure_rule() {
        assert!(step_failed(&json!({"pass": false, "evidence": "x"})));
        assert!(step_failed(&json!({"met": false})));
        assert!(step_failed(&json!({"ok": false, "clicked": false})));
        assert!(!step_failed(&json!({"pass": true})));
        assert!(!step_failed(&json!({"clicked": true, "navigated": false})));
        assert!(!step_failed(&json!({"text": "- button"})));
    }

    #[test]
    fn landed_fields() {
        let mut m = Map::new();
        put_landed(&mut m, &Landed { navigated: false, url: "https://a/".into(), new_document: false, settled: true, waited_ms: 400 });
        assert_eq!(Value::Object(m.clone()), json!({"navigated": false}));
        m.clear();
        put_landed(&mut m, &Landed { navigated: true, url: "https://b/".into(), new_document: true, settled: true, waited_ms: 900 });
        assert_eq!(m["url"], "https://b/");
        assert!(m["note"].as_str().unwrap().contains("stale"));
    }

    #[test]
    fn batch_tools_exist_and_exclude_the_dangerous_ones() {
        for t in BATCH_TOOLS {
            assert!(policy::spec(t).is_some(), "{t}");
        }
        for t in ["batch", "evaluate", "open_tab", "screenshot", "network_requests", "console_messages", "list_tabs", "errors", "error_detail"] {
            assert!(!BATCH_TOOLS.contains(&t), "{t}");
        }
    }
}
