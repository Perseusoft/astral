//! Adding Astral to a JSON MCP config (`mcpServers` / VS Code's `servers`)
//! without disturbing anything else.
//!
//! The file is parsed into ordered maps of raw values: every key keeps its
//! position and every value that is not ours is written back byte-for-byte.
//! Only Astral's own entry is (re)built; keys the user added to it (`env`,
//! `disabled`, `timeout`, …) are kept.

use indexmap::IndexMap;
use serde::Serialize;
use serde_json::value::RawValue;
use serde_json::Value;

/// What merging would do.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    /// The entry is already there, as wanted: nothing to write.
    Unchanged,
    /// The new file content.
    Changed(String),
}

#[derive(Serialize)]
#[serde(untagged)]
enum Node {
    Map(IndexMap<String, Node>),
    Raw(Box<RawValue>),
    Value(Value),
}

fn parse_value(text: &str) -> Result<Value, String> {
    serde_json::from_str(text).map_err(|e| {
        let hint = if text.contains("//") || text.contains("/*") { " (comments are not supported: add the entry by hand, see --print)" } else { "" };
        format!("invalid JSON at line {}, column {}: {e}{hint}", e.line(), e.column())
    })
}

/// Merge `entry` as `<servers_key>.<name>` into `existing` (the file's text,
/// `None` or blank when it does not exist yet).
///
/// # Errors
///
/// Malformed JSON, a top level that is not an object, or a `servers_key`
/// that is not an object. Nothing is written in those cases.
pub fn merge(existing: Option<&str>, servers_key: &str, name: &str, entry: &IndexMap<String, Value>) -> Result<Outcome, String> {
    let text = existing.map(str::trim).filter(|t| !t.is_empty()).unwrap_or("{}");
    if !parse_value(text)?.is_object() {
        return Err("the top level is not a JSON object".into());
    }
    let mut top: IndexMap<String, Box<RawValue>> = serde_json::from_str(text).map_err(|e| e.to_string())?;
    let mut servers: IndexMap<String, Box<RawValue>> = match top.get(servers_key) {
        None => IndexMap::new(),
        Some(raw) => {
            if !parse_value(raw.get())?.is_object() {
                return Err(format!("{servers_key:?} is not a JSON object"));
            }
            serde_json::from_str(raw.get()).map_err(|e| e.to_string())?
        }
    };

    // Astral's entry: the user's keys stay (in place, verbatim), ours are set.
    let current = servers.get(name).map(|raw| parse_value(raw.get())).transpose()?;
    let mut wanted: IndexMap<String, Node> = match (&current, servers.get(name)) {
        (Some(Value::Object(_)), Some(raw)) => {
            let own: IndexMap<String, Box<RawValue>> = serde_json::from_str(raw.get()).map_err(|e| e.to_string())?;
            own.into_iter().map(|(k, v)| (k, Node::Raw(v))).collect()
        }
        _ => IndexMap::new(),
    };
    for (k, v) in entry {
        wanted.insert(k.clone(), Node::Value(v.clone()));
    }
    if let Some(Value::Object(cur)) = &current {
        if entry.iter().all(|(k, v)| cur.get(k) == Some(v)) {
            return Ok(Outcome::Unchanged);
        }
    }

    let mut new_servers: IndexMap<String, Node> = servers.drain(..).map(|(k, v)| (k, Node::Raw(v))).collect();
    // Replacing keeps the entry's position; a new entry goes last.
    new_servers.insert(name.to_owned(), Node::Map(wanted));
    let mut new_top: IndexMap<String, Node> = top.drain(..).map(|(k, v)| (k, Node::Raw(v))).collect();
    new_top.insert(servers_key.to_owned(), Node::Map(new_servers));
    let mut out = serde_json::to_string_pretty(&Node::Map(new_top)).map_err(|e| e.to_string())?;
    out.push('\n');
    Ok(Outcome::Changed(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry() -> IndexMap<String, Value> {
        IndexMap::from([("command".to_owned(), json!("/opt/astral/astral-mcp")), ("args".to_owned(), json!([]))])
    }

    fn changed(o: Outcome) -> String {
        match o {
            Outcome::Changed(s) => s,
            Outcome::Unchanged => panic!("expected a change"),
        }
    }

    #[test]
    fn creates_a_new_file() {
        let out = changed(merge(None, "mcpServers", "astral", &entry()).unwrap());
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v, json!({"mcpServers": {"astral": {"command": "/opt/astral/astral-mcp", "args": []}}}));
        assert!(out.ends_with("}\n"));
        assert_eq!(changed(merge(Some("  \n"), "servers", "astral", &entry()).unwrap()), changed(merge(None, "servers", "astral", &entry()).unwrap()).replace("mcpServers", "servers"));
    }

    #[test]
    fn keeps_other_servers_and_keys_in_order_and_verbatim() {
        let old = r#"{
  "zeta": 1,
  "mcpServers": {
    "github": {"command": "gh-mcp", "env": {"Z": "1", "A": "2"}},
    "aaa": {"url": "https://example.com/mcp"}
  },
  "alpha": [1, 2]
}"#;
        let out = changed(merge(Some(old), "mcpServers", "astral", &entry()).unwrap());
        // Other values are byte-for-byte, keys keep their order.
        assert!(out.contains(r#""github": {"command": "gh-mcp", "env": {"Z": "1", "A": "2"}}"#), "{out}");
        let (z, m, a) = (out.find("\"zeta\"").unwrap(), out.find("\"mcpServers\"").unwrap(), out.find("\"alpha\"").unwrap());
        assert!(z < m && m < a, "{out}");
        assert!(out.find("\"aaa\"").unwrap() < out.find("\"astral\"").unwrap());
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["mcpServers"]["astral"]["command"], "/opt/astral/astral-mcp");
        assert_eq!(v["alpha"], json!([1, 2]));
    }

    #[test]
    fn is_idempotent_and_keeps_the_users_own_keys() {
        let once = changed(merge(None, "mcpServers", "astral", &entry()).unwrap());
        assert_eq!(merge(Some(&once), "mcpServers", "astral", &entry()).unwrap(), Outcome::Unchanged);

        let customised = r#"{"mcpServers": {"astral": {"command": "/old/astral-mcp", "args": [], "timeout": 600000}}}"#;
        let out = changed(merge(Some(customised), "mcpServers", "astral", &entry()).unwrap());
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["mcpServers"]["astral"], json!({"command": "/opt/astral/astral-mcp", "args": [], "timeout": 600_000}));
        assert!(out.find("\"command\"").unwrap() < out.find("\"timeout\"").unwrap(), "the user's keys keep their place: {out}");
        assert_eq!(merge(Some(&out), "mcpServers", "astral", &entry()).unwrap(), Outcome::Unchanged);
    }

    #[test]
    fn rejects_malformed_files_clearly() {
        let e = merge(Some("{\"mcpServers\": {"), "mcpServers", "astral", &entry()).unwrap_err();
        assert!(e.contains("invalid JSON at line 1"), "{e}");
        let e = merge(Some("{\n  // mine\n  \"servers\": {}\n}"), "servers", "astral", &entry()).unwrap_err();
        assert!(e.contains("comments are not supported"), "{e}");
        assert!(merge(Some("[]"), "mcpServers", "astral", &entry()).unwrap_err().contains("not a JSON object"));
        assert!(merge(Some("{\"mcpServers\": []}"), "mcpServers", "astral", &entry()).unwrap_err().contains("\"mcpServers\" is not a JSON object"));
    }
}
