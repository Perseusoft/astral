//! What the bridge answers by itself while Astral is not connected (#159).
//!
//! A bridge that exits when Astral is closed shows up in the agent as a failed
//! MCP server for the whole session. So the bridge is an MCP server in its own
//! right for the few requests that need no browser:
//!
//! * `initialize`, in the shape the app returns (same `serverInfo`, capability
//!   set and instructions, from the same constants);
//! * `ping`;
//! * `tools/list`, from the last list the bridge saw Astral send
//!   (`tools-cache.json` in the dev directory), or, with no cache yet, from the
//!   catalogue compiled into this binary with the default settings;
//! * the list methods of resources and prompts (no resources while there is no
//!   app; the prompts are static text).
//!
//! Everything else needs the app. [`classify`] says which requests are worth
//! opening Astral for (`tools/call`, reading a resource, getting a prompt) and
//! which are only answered with "not reachable" (anything unknown).

use serde_json::{json, Value};

use crate::transport::DevPaths;

/// The protocol versions the app speaks; a client asking for another gets the newest.
const KNOWN_VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];

/// The largest cache file read back.
const MAX_CACHE_BYTES: u64 = 8 * 1024 * 1024;

/// How the bridge treats a request while Astral is not connected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Answered by the bridge.
    Local,
    /// Needs Astral: open it (when Developer mode is on), wait, forward.
    NeedsApp,
    /// Not answerable without Astral and not worth opening it for.
    Unavailable,
}

#[must_use]
pub fn classify(method: &str) -> Kind {
    match method {
        "initialize" | "ping" | "tools/list" | "resources/list" | "resources/templates/list" | "prompts/list" => Kind::Local,
        "tools/call" | "resources/read" | "resources/subscribe" | "resources/unsubscribe" | "prompts/get" | "completion/complete" => Kind::NeedsApp,
        _ => Kind::Unavailable,
    }
}

/// The `result` of `initialize`, answering `requested` (the client's protocol version).
#[must_use]
pub fn initialize_result(requested: Option<&str>) -> Value {
    let version = requested.filter(|v| KNOWN_VERSIONS.contains(v)).unwrap_or(KNOWN_VERSIONS[KNOWN_VERSIONS.len() - 1]);
    json!({
        "protocolVersion": version,
        "capabilities": {
            "tools": { "listChanged": true },
            "resources": { "subscribe": true, "listChanged": true },
            "prompts": {}
        },
        "serverInfo": { "name": "astral", "version": env!("CARGO_PKG_VERSION") },
        "instructions": crate::server::instructions(false)
    })
}

/// Where the last tool list the bridge saw is kept.
#[must_use]
pub fn cache_path(paths: &DevPaths) -> std::path::PathBuf {
    paths.dir.join("tools-cache.json")
}

/// Keep the `result` of a real `tools/list` answer (`line`: the whole JSON-RPC
/// response) for the next time Astral is closed. Anything that is not a list of
/// tools is ignored. Best effort: a failure only means the compiled catalogue is
/// used next time.
pub fn write_tools_cache(paths: &DevPaths, line: &[u8]) {
    let Ok(v) = serde_json::from_slice::<Value>(line) else { return };
    let Some(result) = v.get("result") else { return };
    if !result.get("tools").is_some_and(Value::is_array) {
        return;
    }
    let Ok(data) = serde_json::to_vec(result) else { return };
    let path = cache_path(paths);
    let tmp = path.with_file_name(format!(".tools-cache.{}.tmp", std::process::id()));
    let ok = std::fs::write(&tmp, &data).is_ok() && std::fs::rename(&tmp, &path).is_ok();
    if !ok {
        let _ = std::fs::remove_file(&tmp);
    }
}

/// The `result` of an offline `tools/list`: the cache, else the compiled catalogue.
#[must_use]
pub fn tools_list_result(paths: &DevPaths) -> Value {
    if let Some(cached) = read_cache(paths) {
        return cached;
    }
    let settings = crate::policy::Settings { enabled: true, ..crate::policy::Settings::default() };
    json!({ "tools": serde_json::to_value(crate::server::tools_for(&settings)).unwrap_or_else(|_| json!([])) })
}

fn read_cache(paths: &DevPaths) -> Option<Value> {
    let path = cache_path(paths);
    let meta = std::fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_CACHE_BYTES {
        return None;
    }
    let v: Value = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    v.get("tools").is_some_and(Value::is_array).then_some(v)
}

/// The `result` for a [`Kind::Local`] method other than `initialize`.
#[must_use]
pub fn local_result(method: &str, paths: &DevPaths) -> Value {
    match method {
        "tools/list" => tools_list_result(paths),
        "resources/list" => json!({ "resources": [] }),
        "resources/templates/list" => json!({ "resourceTemplates": [] }),
        "prompts/list" => json!({ "prompts": serde_json::to_value(crate::prompts::list()).unwrap_or_else(|_| json!([])) }),
        _ => json!({}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_are_sorted_by_what_they_need() {
        assert_eq!(classify("initialize"), Kind::Local);
        assert_eq!(classify("tools/list"), Kind::Local);
        assert_eq!(classify("prompts/list"), Kind::Local);
        assert_eq!(classify("tools/call"), Kind::NeedsApp);
        assert_eq!(classify("resources/read"), Kind::NeedsApp);
        assert_eq!(classify("something/else"), Kind::Unavailable);
    }

    #[test]
    fn initialize_echoes_a_known_version_and_falls_back_to_the_newest() {
        assert_eq!(initialize_result(Some("2025-06-18"))["protocolVersion"], "2025-06-18");
        assert_eq!(initialize_result(Some("1999-01-01"))["protocolVersion"], "2025-11-25");
        assert_eq!(initialize_result(None)["serverInfo"]["name"], "astral");
        assert_eq!(initialize_result(None)["capabilities"]["tools"]["listChanged"], true);
    }

    #[test]
    fn the_cache_is_used_when_valid_and_the_compiled_catalogue_otherwise() {
        let dir = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(dir.path());
        let compiled = tools_list_result(&paths);
        assert!(compiled["tools"].as_array().unwrap().iter().any(|t| t["name"] == "list_tabs"), "{compiled}");

        write_tools_cache(&paths, br#"{"jsonrpc":"2.0","id":1,"error":{"code":1,"message":"x"}}"#);
        assert!(!cache_path(&paths).exists(), "an error answer is not cached");
        write_tools_cache(&paths, br#"{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"only_one"}]}}"#);
        assert_eq!(tools_list_result(&paths), json!({"tools":[{"name":"only_one"}]}));

        std::fs::write(cache_path(&paths), b"not json").unwrap();
        assert_eq!(tools_list_result(&paths), compiled, "a damaged cache falls back");
    }
}
