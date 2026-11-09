//! Collections, protected envs and read-only tests (#36).
//!
//! The contract shared with the app:
//!
//! * `.astral/config.json` gains `collections: {"<id>": {"name": "…", "tests": ["<testId>", …]}}`
//!   and `envs.<name>.protected: bool`;
//! * a test's header gains `readOnly: bool`;
//! * on a protected env only `readOnly` tests run.
//!
//! **Adapter.** The parsing and the rule belong to `astral_mcp` (#36, commit
//! `feat(mcp): collections and protected envs in project config`). Until
//! that lands on this branch, this module reads the same keys straight from
//! the files, behind these few functions, so the runner switches to
//! `astral_mcp`'s functions by changing only this file.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::Value;

/// Largest config read (as `astral_mcp::project`).
const MAX_CONFIG_BYTES: u64 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub tests: Vec<String>,
}

/// The project's raw `config.json` as JSON, `None` without one.
fn raw_config(root: &Path) -> Result<Option<Value>, String> {
    let Some(dir) = astral_mcp::project::astral_dir(root)? else { return Ok(None) };
    let path = dir.join(astral_mcp::project::CONFIG_FILE);
    let Ok(meta) = std::fs::symlink_metadata(&path) else { return Ok(None) };
    if !meta.is_file() || meta.len() > MAX_CONFIG_BYTES {
        return Err(format!("{} is not a regular file under {} KB", path.display(), MAX_CONFIG_BYTES / 1024));
    }
    let text = std::fs::read_to_string(&path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    serde_json::from_str(&text).map(Some).map_err(|e| format!(".astral/config.json is not valid JSON: {e}"))
}

/// Parse `collections` from a config document.
///
/// # Errors
///
/// A malformed `collections` (named by path).
pub fn parse_collections(cfg: &Value) -> Result<BTreeMap<String, Collection>, String> {
    let mut out = BTreeMap::new();
    let Some(c) = cfg.get("collections") else { return Ok(out) };
    let Value::Object(map) = c else { return Err("collections must be an object of {\"<id>\": {\"name\": …, \"tests\": [ids]}}".into()) };
    for (id, v) in map {
        if !astral_mcp::project::valid_name(id) {
            return Err(format!("collections.{id:?}: collection ids are 1-64 letters, digits, . _ -"));
        }
        let name = v.get("name").and_then(Value::as_str).unwrap_or(id).chars().take(120).collect();
        let tests = v.get("tests").and_then(Value::as_array).ok_or_else(|| format!("collections.{id}.tests must be an array of test ids"))?;
        let mut ids = Vec::with_capacity(tests.len());
        for t in tests {
            let t = t.as_str().filter(|t| astral_mcp::saved::valid_id(t)).ok_or_else(|| format!("collections.{id}.tests: {t} is not a test id"))?;
            if !ids.iter().any(|x| x == t) {
                ids.push(t.to_owned());
            }
        }
        out.insert(id.clone(), Collection { id: id.clone(), name, tests: ids });
    }
    Ok(out)
}

/// Is `envs.<name>.protected` true in a config document?
#[must_use]
pub fn parse_env_protected(cfg: &Value, env: &str) -> bool {
    cfg.pointer(&format!("/envs/{}/protected", env.replace('~', "~0").replace('/', "~1"))).and_then(Value::as_bool).unwrap_or(false)
}

/// The project's collections.
///
/// # Errors
///
/// An unreadable config or a malformed `collections`.
pub fn collections(root: &Path) -> Result<BTreeMap<String, Collection>, String> {
    raw_config(root)?.map_or_else(|| Ok(BTreeMap::new()), |c| parse_collections(&c))
}

/// Is the env protected?
///
/// # Errors
///
/// An unreadable config.
pub fn env_protected(root: &Path, env: &str) -> Result<bool, String> {
    Ok(raw_config(root)?.is_some_and(|c| parse_env_protected(&c, env)))
}

/// The test file's `readOnly` header flag.
#[must_use]
pub fn read_only(file_text: &str) -> bool {
    let t = file_text.trim_start_matches('\u{feff}').trim_start();
    let Some(rest) = t.strip_prefix(astral_mcp::saved::HEADER_START) else { return false };
    let Some(end) = rest.find("*/") else { return false };
    serde_json::from_str::<Value>(rest[..end].trim()).ok().and_then(|v| v.get("readOnly").and_then(Value::as_bool)).unwrap_or(false)
}

/// The rule: may this test run on this env?
///
/// # Errors
///
/// Why not, for the report.
pub fn may_run(env: &str, protected: bool, read_only: bool) -> Result<(), String> {
    if protected && !read_only {
        return Err(format!("env {env:?} is protected: only tests marked readOnly run on it (add \"readOnly\": true to the test header if it changes nothing)"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn collections_parse_and_reject_bad_ids() {
        let cfg = json!({ "collections": { "smoke": { "name": "Smoke", "tests": ["login-demo", "home", "login-demo"] }, "auth": { "tests": [] } } });
        let c = parse_collections(&cfg).unwrap();
        assert_eq!(c["smoke"].tests, ["login-demo", "home"]);
        assert_eq!(c["auth"].name, "auth");
        assert!(parse_collections(&json!({ "collections": { "x": { "tests": ["../etc"] } } })).is_err());
        assert!(parse_collections(&json!({ "collections": [] })).is_err());
        assert!(parse_collections(&json!({})).unwrap().is_empty());
    }

    #[test]
    fn protected_envs_and_read_only_tests() {
        let cfg = json!({ "envs": { "prod": { "baseUrl": "https://x.test", "protected": true }, "local": { "baseUrl": "http://127.0.0.1" } } });
        assert!(parse_env_protected(&cfg, "prod"));
        assert!(!parse_env_protected(&cfg, "local"));
        assert!(!parse_env_protected(&cfg, "nope"));
        assert!(read_only("/* astral-test {\"version\":1,\"id\":\"a\",\"readOnly\":true} */\nreturn 1;"));
        assert!(!read_only("/* astral-test {\"version\":1,\"id\":\"a\"} */\nreturn 1;"));
        assert!(!read_only("return 1;"));
        assert!(may_run("prod", true, true).is_ok());
        assert!(may_run("prod", true, false).unwrap_err().contains("readOnly"));
        assert!(may_run("local", false, false).is_ok());
    }

    #[test]
    fn files_on_disk() {
        let d = tempfile::tempdir().unwrap();
        assert!(collections(d.path()).unwrap().is_empty(), "no .astral: no collections");
        std::fs::create_dir_all(d.path().join(".astral")).unwrap();
        std::fs::write(d.path().join(".astral/config.json"), r#"{"envs":{"prod":{"baseUrl":"https://x.test","protected":true}},"collections":{"smoke":{"tests":["a"]}}}"#).unwrap();
        assert_eq!(collections(d.path()).unwrap()["smoke"].tests, ["a"]);
        assert!(env_protected(d.path(), "prod").unwrap());
    }
}
