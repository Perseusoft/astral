//! The two page scripts and the calling conventions around them.
//!
//! | script | world | installed | role |
//! |---|---|---|---|
//! | [`AGENT_JS`] | isolated `WKContentWorld` [`ISOLATED_WORLD`] | user script (document start, main frame) + prepended to every call | snapshot, refs, click/type/…, HTML for Prism, resource timing; with [`LAYOUT_JS`] appended, the responsive layout probe |
//! | [`CAPTURE_JS`] | the page's own world | user script (document start, main frame) + evaluated once into an already-loaded document | fetch/XHR/console wrapping, drained by Rust |
//!
//! Both start with [`SCRIPT_MARKER`], which is how the host finds and removes
//! exactly these user scripts (and none of wry's/Tauri's) on disable.
//!
//! Every call into the isolated world goes through `callAsyncJavaScript` with
//! its inputs as *arguments*, never spliced into source: [`agent_call_body`]
//! reads `op` and `args` (a JSON string) as local variables. The only values
//! ever spliced into source are the capture key and config in
//! [`capture_source`], both serialised by `serde_json`.

use serde_json::Value;

/// The agent library and, appended, the layout probe ([`LAYOUT_JS`]): one
/// script, so every engine that runs the library runs the probe.
pub const AGENT_JS: &str = concat!(include_str!("../js/agent.js"), "\n", include_str!("../js/layout.js"));
/// The responsive layout probe alone (#39): `globalThis.__astralLayout`,
/// reached through the `layoutCheck` / `layoutMarks` / `layoutClear` ops.
pub const LAYOUT_JS: &str = include_str!("../js/layout.js");
pub const CAPTURE_JS: &str = include_str!("../js/capture.js");
/// The reader extraction (#119): Mozilla's Readability bundled with
/// `apps/desktop/reader/entry.js` (`node apps/desktop/reader/build.mjs`).
/// Never installed: evaluated per call in the isolated world, for the ops in
/// [`READER_OPS`].
pub const READER_JS: &str = include_str!("../js/reader.js");
/// The ops [`READER_JS`] answers; every other op goes to [`AGENT_JS`].
pub const READER_OPS: [&str; 3] = ["readerDetect", "readerExtract", "readerText"];
/// Name of the isolated content world.
pub const ISOLATED_WORLD: &str = "astral-devmcp";
/// Prefix of both scripts' source.
pub const SCRIPT_MARKER: &str = "/*astral-devmcp:";

/// Function body for `callAsyncJavaScript` in the isolated world. Arguments:
/// `op` (string) and `args` (JSON string). Returns a JSON string
/// `{"ok":true,"value":…}` or `{"ok":false,"error":"…"}`.
#[must_use]
pub fn agent_call_body() -> String {
    format!("{AGENT_JS}\nreturn await globalThis.__astralDev.call(op, args);")
}

/// Like [`agent_call_body`], for the reader ops (see [`READER_OPS`]).
#[must_use]
pub fn reader_call_body() -> String {
    format!("{READER_JS}\nreturn globalThis.__astralReader.call(op, args);")
}

/// The call body for an op: the reader's for [`READER_OPS`], else the agent's.
#[must_use]
pub fn call_body_for(op: &str) -> String {
    if READER_OPS.contains(&op) {
        reader_call_body()
    } else {
        agent_call_body()
    }
}

/// How the page-world capture runs in one tab.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureConfig {
    /// Keep request/response bodies of every fetch/XHR (`network_requests`).
    pub bodies: bool,
    /// Keep the network and console logs. `false` on a tab no agent can
    /// reach: only Error Inbox events are kept there.
    pub full: bool,
    /// Report API calls slower than this as `slow` errors.
    pub slow_api_ms: u32,
}

impl CaptureConfig {
    /// The JSON the script's `configure` takes (`enabled` always true).
    #[must_use]
    pub fn configure_json(&self) -> String {
        serde_json::json!({ "enabled": true, "bodies": self.bodies, "full": self.full, "slowApiMs": self.slow_api_ms }).to_string()
    }
}

/// The capture script with its key and config filled in.
#[must_use]
pub fn capture_source(key: &str, cfg: &CaptureConfig) -> String {
    let key = serde_json::to_string(key).unwrap_or_else(|_| "\"__astral_devmcp\"".into());
    let cfg = serde_json::to_string(cfg).unwrap_or_else(|_| "{}".into());
    CAPTURE_JS
        .replacen("const KEY = __ASTRAL_DEVMCP_KEY__;", &format!("const KEY = {key};"), 1)
        .replacen("const CFG = __ASTRAL_DEVMCP_CFG__;", &format!("const CFG = {cfg};"), 1)
}

/// Page-world body that drains the capture. Argument: `key`. Returns the drain
/// JSON string, or `null` when the capture is not installed in this document.
pub const CAPTURE_DRAIN_BODY: &str =
    "const d = Object.getOwnPropertyDescriptor(window, key); return (d && d.value && typeof d.value.drain === 'function') ? d.value.drain() : null;";

/// Page-world body that makes an `astral.fetch` request through the capture's
/// own `fetch` wrapper, so it is logged like any request (#138). Arguments:
/// `key`, `req` (the JSON of [`crate::pagefetch::FetchReq::page_json`]). Returns
/// the result JSON string, or throws (the page-side check refused, or the
/// capture is not installed in this document).
pub const CAPTURE_FETCH_BODY: &str =
    "const d = Object.getOwnPropertyDescriptor(window, key); if (!(d && d.value && typeof d.value.fetch === 'function')) throw new Error('the capture is not installed in this page'); return await d.value.fetch(req);";

/// Page-world body that asks the capture about its streams (#161): `WebSockets`,
/// `EventSources` and streamed fetch bodies. Arguments: `key`, `req` (the JSON
/// `{op: list|messages|send, …}` of `streams.rs`). Returns the result JSON
/// string, or throws (the capture is not installed in this document, or the
/// page-side check refused).
pub const CAPTURE_STREAMS_BODY: &str =
    "const d = Object.getOwnPropertyDescriptor(window, key); if (!(d && d.value && typeof d.value.streams === 'function')) throw new Error('the capture is not installed in this page'); return d.value.streams(req);";

/// Page-world body that reconfigures (or disables) an installed capture.
/// Arguments: `key`, `cfg` (JSON string `{"enabled":bool,"bodies":bool,"full":bool,"slowApiMs":number}`).
pub const CAPTURE_CONFIGURE_BODY: &str =
    "const d = Object.getOwnPropertyDescriptor(window, key); if (d && d.value && typeof d.value.configure === 'function') { d.value.configure(JSON.parse(cfg)); return true; } return false;";

/// Unwrap an isolated-world call result.
///
/// # Errors
///
/// The page-side error message, or a description of a malformed result.
pub fn parse_op_result(raw: &str) -> Result<Value, String> {
    let v: Value = serde_json::from_str(raw).map_err(|_| "the page returned a malformed result".to_owned())?;
    match v.get("ok").and_then(Value::as_bool) {
        Some(true) => Ok(v.get("value").cloned().unwrap_or(Value::Null)),
        Some(false) => Err(crate::capture::clean_text(v.get("error").and_then(Value::as_str).unwrap_or("failed"), 500, false)),
        None => Err("the page returned a malformed result".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CFG: CaptureConfig = CaptureConfig { bodies: false, full: true, slow_api_ms: 1500 };

    #[test]
    fn both_scripts_carry_the_marker() {
        assert!(AGENT_JS.starts_with(SCRIPT_MARKER));
        assert!(AGENT_JS.ends_with(LAYOUT_JS) && AGENT_JS.contains("layoutCheck:"), "the layout probe ships inside the agent library");
        assert!(capture_source("k", &CFG).starts_with(SCRIPT_MARKER));
    }

    #[test]
    fn reader_ops_get_the_reader_script_and_the_rest_the_agent() {
        assert!(call_body_for("readerText").contains("__astralReader.call(op, args)"));
        assert!(call_body_for("readerText").len() < AGENT_JS.len(), "the reader body does not carry the agent library");
        assert_eq!(call_body_for("snapshot"), agent_call_body());
        assert!(READER_JS.contains("__astralReader"));
        // The licence ships inside the binary with the code it covers.
        assert!(READER_JS.starts_with("/*!") && READER_JS.contains("Copyright (c) 2010 Arc90 Inc") && READER_JS.contains("Apache License") && READER_JS.contains("END OF TERMS AND CONDITIONS"));
    }

    #[test]
    fn capture_placeholders_are_filled_with_json_literals() {
        let s = capture_source("k\"; alert(1); \"", &CaptureConfig { bodies: true, ..CFG });
        assert!(!s.contains("__ASTRAL_DEVMCP_KEY__") && !s.contains("__ASTRAL_DEVMCP_CFG__"));
        assert!(s.contains(r#"const KEY = "k\"; alert(1); \"";"#));
        assert!(s.contains(r#"const CFG = {"bodies":true,"full":true,"slowApiMs":1500};"#));
        assert!(CFG.configure_json().contains(r#""enabled":true"#));
    }

    #[test]
    fn op_results() {
        assert_eq!(parse_op_result(r#"{"ok":true,"value":{"a":1}}"#).unwrap()["a"], 1);
        assert_eq!(parse_op_result(r#"{"ok":false,"error":"stale ref e3"}"#).unwrap_err(), "stale ref e3");
        assert!(parse_op_result("nope").is_err());
        assert!(parse_op_result("{}").is_err());
    }
}
