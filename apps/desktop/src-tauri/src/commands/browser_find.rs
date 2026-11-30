//! Find in page for browser panels (#156).
//!
//! No native find API is used: `js/find.js` runs in the tab's isolated world
//! (through `devmcp::engine::call_js`, which needs no Developer mode), builds
//! Ranges over the visible text and paints them with the CSS Custom Highlight
//! API. The same script and the same three commands serve WKWebView, WebView2
//! and WebKitGTK. Main window only, addressed by tab id like
//! `browser_tab_set_zoom`.
//!
//! The engines run each call body in a fresh scope, so the script keeps no
//! state between calls. Rust remembers, per tab, the last query, its options
//! and the current index; `go` sends them back and the script re-finds and
//! repaints (so it also follows a page that changed).

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::browser::{label_for, MAIN_WINDOW};
use crate::devmcp::engine::{self, World};

const FIND_JS: &str = include_str!("js/find.js");
const TIMEOUT: Duration = Duration::from_secs(5);
/// Longest query accepted, in characters.
const MAX_QUERY_CHARS: usize = 200;
/// Matches returned to the UI (the script already stops at this many).
const MAX_MATCHES: usize = 500;
/// Largest script answer read back, in bytes.
const MAX_RESULT_BYTES: usize = 1 << 20;

/// `{ matchCase, wholeWord }`. Both default to false.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FindOptions {
    pub match_case: bool,
    pub whole_word: bool,
}

/// About 40 characters of context on each side, whitespace collapsed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FindSnippet {
    pub before: String,
    #[serde(rename = "match")]
    pub r#match: String,
    pub after: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FindMatch {
    pub index: u32,
    pub snippet: FindSnippet,
    /// Vertical position as a 0..1 fraction of the document's height.
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FindResult {
    /// Matches found (the script stops counting at 10 000).
    pub count: u32,
    /// Index of the current match, -1 when there is none.
    pub current: i32,
    pub matches: Vec<FindMatch>,
    /// More matches exist than `matches` carries.
    pub truncated: bool,
    /// False when the page has no Custom Highlight API and the current match
    /// is shown as a selection instead.
    pub highlight: bool,
}

impl FindResult {
    fn empty() -> Self {
        Self { count: 0, current: -1, matches: Vec::new(), truncated: false, highlight: true }
    }
}

/// `{ count, current, y }` after a move.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FindMove {
    /// Matches on the page now (it may have changed since `browser_find`).
    pub count: u32,
    /// The match now current, -1 when there are none.
    pub current: i32,
    /// Its 0..1 vertical position.
    pub y: f64,
}

/// What `go` needs to re-find: the last non-empty search of the tab.
struct Last {
    query: String,
    options: FindOptions,
    current: i32,
}

static LAST: Mutex<Option<HashMap<String, Last>>> = Mutex::new(None);

fn with_last<R>(f: impl FnOnce(&mut HashMap<String, Last>) -> R) -> R {
    let mut g = LAST.lock().unwrap_or_else(PoisonError::into_inner);
    f(g.get_or_insert_with(HashMap::new))
}

/// Drop a closed tab's find state.
pub fn forget(tab_id: &str) {
    with_last(|m| m.remove(tab_id));
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum FindStep {
    Next,
    Prev,
}

/// A match index, or `"next"` / `"prev"` (both wrap around).
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum FindTarget {
    Index(u32),
    Step(FindStep),
}

fn check_caller(caller: &tauri::Webview, name: &str, tab_id: &str) -> Result<(), String> {
    // Tab webviews are children of the main window: check the webview label.
    // The chrome of a tab's own window (#165) may also search that tab.
    if caller.label() == MAIN_WINDOW || crate::tabwin::caller_hosts(caller.label(), tab_id) {
        Ok(())
    } else {
        Err(format!("{name} is only available to the main window"))
    }
}

/// Run one find op in the tab and return the script's JSON answer.
async fn run(app: &AppHandle, tab_id: &str, op: &str, arg: String) -> Result<String, String> {
    let webview = app.get_webview(&label_for(tab_id)).ok_or_else(|| format!("Tab {tab_id} not found"))?;
    let body = format!("{FIND_JS}\nreturn globalThis.__astralFind.run(op, arg);");
    let out = engine::call_js(&webview, World::Isolated, body, vec![("op", op.to_owned()), ("arg", arg)], TIMEOUT).await?;
    let out = out.ok_or("find: the page returned nothing")?;
    if out.len() > MAX_RESULT_BYTES {
        return Err("find: the result is too large".into());
    }
    Ok(out)
}

fn clean_query(query: &str) -> String {
    query.chars().take(MAX_QUERY_CHARS).collect()
}

fn parse_result(json: &str) -> Result<FindResult, String> {
    let mut r: FindResult = serde_json::from_str(json).map_err(|e| format!("find: unreadable result: {e}"))?;
    if r.matches.len() > MAX_MATCHES {
        r.matches.truncate(MAX_MATCHES);
        r.truncated = true;
    }
    r.matches.iter_mut().for_each(|m| m.y = if m.y.is_finite() { m.y.clamp(0.0, 1.0) } else { 0.0 });
    Ok(r)
}

fn parse_move(json: &str) -> Result<FindMove, String> {
    let mut m: FindMove = serde_json::from_str(json).map_err(|e| format!("find: unreadable result: {e}"))?;
    m.y = if m.y.is_finite() { m.y.clamp(0.0, 1.0) } else { 0.0 };
    Ok(m)
}

/// Find `query` in the tab and highlight every match. An empty query clears.
///
/// # Errors
///
/// An unknown tab, a page that did not answer in time, or a platform without
/// a page engine.
pub async fn find(app: &AppHandle, tab_id: &str, query: &str, options: FindOptions) -> Result<FindResult, String> {
    let query = clean_query(query);
    if query.is_empty() {
        forget(tab_id);
        run(app, tab_id, "clear", String::new()).await?;
        return Ok(FindResult::empty());
    }
    let arg = serde_json::json!({ "query": query, "matchCase": options.match_case, "wholeWord": options.whole_word }).to_string();
    let r = parse_result(&run(app, tab_id, "find", arg).await?)?;
    with_last(|m| m.insert(tab_id.to_owned(), Last { query, options, current: r.current }));
    Ok(r)
}

/// Move to a match (centred in the page) and mark it current.
///
/// # Errors
///
/// As [`find`].
pub async fn go(app: &AppHandle, tab_id: &str, target: FindTarget) -> Result<FindMove, String> {
    let Some((query, options, from)) = with_last(|m| m.get(tab_id).map(|l| (l.query.clone(), l.options, l.current))) else {
        return Ok(FindMove { count: 0, current: -1, y: 0.0 });
    };
    let to = match target {
        FindTarget::Index(i) => serde_json::json!(i),
        FindTarget::Step(FindStep::Next) => serde_json::json!("next"),
        FindTarget::Step(FindStep::Prev) => serde_json::json!("prev"),
    };
    let arg = serde_json::json!({ "query": query, "matchCase": options.match_case, "wholeWord": options.whole_word, "from": from, "to": to }).to_string();
    let m = parse_move(&run(app, tab_id, "go", arg).await?)?;
    with_last(|map| {
        if let Some(l) = map.get_mut(tab_id) {
            l.current = m.current;
        }
    });
    Ok(m)
}

/// Remove the highlights (and the fallback selection) from the tab.
///
/// # Errors
///
/// As [`find`].
pub async fn clear(app: &AppHandle, tab_id: &str) -> Result<(), String> {
    forget(tab_id);
    run(app, tab_id, "clear", String::new()).await.map(|_| ())
}

/// IPC: [`find`]. Main window only.
///
/// # Errors
///
/// A caller that is not the main window, or as [`find`].
#[tauri::command]
pub async fn browser_find(
    caller: tauri::Webview,
    app: AppHandle,
    tab_id: String,
    query: String,
    options: Option<FindOptions>,
) -> Result<FindResult, String> {
    check_caller(&caller, "browser_find", &tab_id)?;
    find(&app, &tab_id, &query, options.unwrap_or_default()).await
}

/// IPC: [`go`]. Main window only.
///
/// # Errors
///
/// A caller that is not the main window, or as [`find`].
#[tauri::command]
pub async fn browser_find_go(caller: tauri::Webview, app: AppHandle, tab_id: String, target: FindTarget) -> Result<FindMove, String> {
    check_caller(&caller, "browser_find_go", &tab_id)?;
    go(&app, &tab_id, target).await
}

/// IPC: [`clear`]. Main window only.
///
/// # Errors
///
/// A caller that is not the main window, or as [`find`].
#[tauri::command]
pub async fn browser_find_clear(caller: tauri::Webview, app: AppHandle, tab_id: String) -> Result<(), String> {
    check_caller(&caller, "browser_find_clear", &tab_id)?;
    clear(&app, &tab_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_answer_round_trips_with_camel_case_keys() {
        let json = r#"{"count":2,"current":0,"truncated":false,"highlight":true,"matches":[
            {"index":0,"y":0.25,"snippet":{"before":"a ","match":"b","after":" c"}},
            {"index":1,"y":7,"snippet":{"before":"","match":"b","after":""}}]}"#;
        let r = parse_result(json).unwrap();
        assert_eq!(r.count, 2);
        assert_eq!(r.matches[0].snippet.r#match, "b");
        assert!((r.matches[1].y - 1.0).abs() < f64::EPSILON, "y is clamped to 0..1");
        let back = serde_json::to_value(&r).unwrap();
        assert_eq!(back["matches"][0]["snippet"]["match"], "b");
        assert_eq!(back["truncated"], false);
    }

    #[test]
    fn more_than_the_cap_is_cut_and_flagged() {
        let m = r#"{"index":0,"y":0,"snippet":{"before":"","match":"x","after":""}}"#;
        let many = vec![m; MAX_MATCHES + 5].join(",");
        let json = format!(r#"{{"count":505,"current":0,"truncated":false,"highlight":true,"matches":[{many}]}}"#);
        let r = parse_result(&json).unwrap();
        assert_eq!(r.matches.len(), MAX_MATCHES);
        assert!(r.truncated);
    }

    #[test]
    fn garbage_is_an_error_not_a_panic() {
        assert!(parse_result("not json").is_err());
        assert!(parse_move("{}").is_err());
        assert!(parse_move("[1]").is_err());
    }

    #[test]
    fn the_move_answer_parses_and_clamps_y() {
        let m = parse_move(r#"{"count":9,"current":3,"y":4.5,"highlight":true}"#).unwrap();
        assert_eq!((m.count, m.current), (9, 3));
        assert!((m.y - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn find_state_is_per_tab_and_forgotten() {
        with_last(|m| m.insert("t-a".into(), Last { query: "q".into(), options: FindOptions::default(), current: 2 }));
        assert_eq!(with_last(|m| m.get("t-a").map(|l| l.current)), Some(2));
        forget("t-a");
        assert!(with_last(|m| m.get("t-a").is_none()));
    }

    #[test]
    fn a_target_is_an_index_or_next_or_prev() {
        assert_eq!(serde_json::from_str::<FindTarget>("4").unwrap(), FindTarget::Index(4));
        assert_eq!(serde_json::from_str::<FindTarget>(r#""next""#).unwrap(), FindTarget::Step(FindStep::Next));
        assert_eq!(serde_json::from_str::<FindTarget>(r#""prev""#).unwrap(), FindTarget::Step(FindStep::Prev));
        assert!(serde_json::from_str::<FindTarget>(r#""sideways""#).is_err());
        assert!(serde_json::from_str::<FindTarget>("-1").is_err());
    }

    #[test]
    fn options_default_to_false_and_read_camel_case() {
        let o: FindOptions = serde_json::from_str("{}").unwrap();
        assert!(!o.match_case && !o.whole_word);
        let o: FindOptions = serde_json::from_str(r#"{"matchCase":true,"wholeWord":true}"#).unwrap();
        assert!(o.match_case && o.whole_word);
    }

    #[test]
    fn a_long_query_is_cut() {
        assert_eq!(clean_query(&"a".repeat(500)).chars().count(), MAX_QUERY_CHARS);
    }
}
