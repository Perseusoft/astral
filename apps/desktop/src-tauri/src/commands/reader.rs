//! Reader view (#119): Mozilla's Readability run on a copy of a browser tab's
//! page, in Developer mode's isolated content world (never the page's own
//! world, so the page cannot tamper with the extraction or see it).
//!
//! It shares that world (`ISOLATED_WORLD`) with the Developer-mode agent
//! library: both are ours, neither is visible to the page, and the reader
//! script keeps its own `globalThis.__astralReader`.
//!
//! The script is evaluated per call (`astral_mcp::scripts::READER_JS`); nothing
//! is installed in the tab, and Developer mode need not be on. What comes back
//! is page-derived and untrusted: the frontend sanitises `html` before drawing
//! it. The agent reaches the same extraction through `read_page`.

use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::browser::{label_for, MAIN_WINDOW};
use crate::devmcp::engine;

/// Largest text the panel's reader asks for, in chars.
const PANEL_TEXT_CHARS: u32 = 200_000;
/// Largest reply taken from the page, in bytes (text + html + fields).
const MAX_REPLY_BYTES: usize = 2_000_000;
const DETECT_TIMEOUT: Duration = Duration::from_secs(3);
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(10);

/// `detect` or `extract` to the script's op and timeout.
fn op_for(mode: &str) -> Result<(&'static str, Duration), String> {
    match mode {
        "detect" => Ok(("readerDetect", DETECT_TIMEOUT)),
        "extract" => Ok(("readerExtract", EXTRACT_TIMEOUT)),
        other => Err(format!("unknown reader mode {:?}", other.chars().take(20).collect::<String>())),
    }
}

/// Unwrap the script's reply: its value, or the page-side error.
fn unwrap_reply(raw: &str) -> Result<Value, String> {
    if raw.len() > MAX_REPLY_BYTES {
        return Err("the page is too large for the reader".into());
    }
    astral_mcp::scripts::parse_op_result(raw)
}

/// Is this browser tab an article (`mode` "detect": `{ readerable }`), or its
/// extraction (`mode` "extract": `{ article: {title, byline, siteName, lang,
/// excerpt, text, html, length, truncated, url} | null }`). Main window only.
///
/// # Errors
///
/// An unknown mode or tab, a caller that is not the main window, a page that
/// does not answer in time, or a platform without a webview engine.
#[tauri::command]
pub async fn browser_tab_reader(caller: tauri::Webview, app: AppHandle, tab_id: String, mode: String) -> Result<Value, String> {
    // Tab webviews are children of the main window, so the window label alone
    // would let a page's own webview through; check the calling webview.
    if caller.label() != MAIN_WINDOW {
        return Err("browser_tab_reader is only available to the main window".into());
    }
    run(&app, &tab_id, &mode).await
}

/// The command's work, without the caller check (the e2e example drives it).
///
/// # Errors
///
/// See [`browser_tab_reader`].
pub async fn run(app: &AppHandle, tab_id: &str, mode: &str) -> Result<Value, String> {
    let (op, timeout) = op_for(mode)?;
    let webview = app.get_webview(&label_for(tab_id)).ok_or_else(|| format!("Tab {tab_id} not found"))?;
    let args = json!({ "maxChars": PANEL_TEXT_CHARS }).to_string();
    let raw = engine::call_js(&webview, engine::World::Isolated, astral_mcp::scripts::call_body_for(op), vec![("op", op.to_owned()), ("args", args)], timeout)
        .await?
        .ok_or_else(|| "the page returned nothing".to_owned())?;
    unwrap_reply(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_map_to_reader_ops_and_nothing_else() {
        assert_eq!(op_for("detect").unwrap().0, "readerDetect");
        assert_eq!(op_for("extract").unwrap().0, "readerExtract");
        for op in ["detect", "extract"] {
            assert!(astral_mcp::scripts::READER_OPS.contains(&op_for(op).unwrap().0));
        }
        assert!(op_for("snapshot").is_err());
        assert!(op_for("readerText").is_err(), "the panel cannot reach arbitrary agent ops");
    }

    #[test]
    fn replies_are_unwrapped_and_bounded() {
        assert_eq!(unwrap_reply(r#"{"ok":true,"value":{"readerable":true}}"#).unwrap()["readerable"], true);
        assert!(unwrap_reply(r#"{"ok":false,"error":"boom"}"#).unwrap_err().contains("boom"));
        assert!(unwrap_reply("not json").is_err());
        assert!(unwrap_reply(&" ".repeat(MAX_REPLY_BYTES + 1)).is_err());
    }
}
