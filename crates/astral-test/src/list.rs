//! `astral-test list [--json]`: the project's saved tests, envs and
//! collections.

use serde_json::{json, Value};

use crate::cli::ListArgs;
use crate::events::SCHEMA_VERSION;
use crate::project::{self, Project};
use crate::{Exit, Fatal};

/// The listing as one JSON document.
#[must_use]
pub fn to_json(p: &Project) -> Value {
    let envs: Vec<Value> = p
        .config
        .envs
        .values()
        .map(|e| json!({ "name": e.name, "baseUrl": e.base_url.as_str(), "protected": crate::contract::env_protected(&p.root, &e.name).unwrap_or(false) }))
        .collect();
    let tests: Vec<Value> = p
        .tests
        .iter()
        .map(|t| {
            let m = &t.test.meta;
            let cols: Vec<&str> = p.collections.values().filter(|c| c.tests.iter().any(|x| x == &m.id)).map(|c| c.id.as_str()).collect();
            json!({
                "id": m.id,
                "name": m.name,
                "ticket": m.ticket,
                "env": m.env,
                "credentials": m.credentials,
                "readOnly": t.read_only,
                "record": m.record,
                "file": t.test.path.display().to_string(),
                "steps": astral_mcp::savedexec::step_names(&t.test.source),
                "collections": cols,
                "warnings": p.credential_warnings(t),
            })
        })
        .collect();
    json!({
        "schemaVersion": SCHEMA_VERSION,
        "project": { "root": p.root.display().to_string(), "name": p.name },
        "defaultEnv": p.config.default_env,
        "envs": envs,
        "collections": p.collections.values().collect::<Vec<_>>(),
        "tests": tests,
        "invalid": p.invalid.iter().map(|(f, e)| json!({ "file": f.display().to_string(), "error": e })).collect::<Vec<_>>(),
        "configWarnings": p.config.warnings,
    })
}

/// The listing as text.
#[must_use]
pub fn to_text(p: &Project) -> String {
    use std::fmt::Write as _;
    let mut s = format!("{} ({})\n", p.name, p.root.display());
    if !p.config.envs.is_empty() {
        let envs: Vec<String> = p
            .config
            .envs
            .values()
            .map(|e| {
                let def = if p.config.default_env.as_deref() == Some(e.name.as_str()) { ", default" } else { "" };
                let prot = if crate::contract::env_protected(&p.root, &e.name).unwrap_or(false) { ", protected" } else { "" };
                format!("{} {}{def}{prot}", e.name, e.base_url)
            })
            .collect();
        let _ = writeln!(s, "envs: {}", envs.join(" · "));
    }
    for c in p.collections.values() {
        let _ = writeln!(s, "collection {}: {}", c.id, c.tests.join(", "));
    }
    let w = p.tests.iter().map(|t| t.id().len()).max().unwrap_or(0);
    for t in &p.tests {
        let m = &t.test.meta;
        let mut tags = Vec::new();
        if t.read_only {
            tags.push("readOnly".to_owned());
        }
        if let Some(e) = &m.env {
            tags.push(format!("env {e}"));
        }
        if let Some(k) = &m.ticket {
            tags.push(k.clone());
        }
        let _ = writeln!(s, "  {:<w$}  {}{}", t.id(), m.name, if tags.is_empty() { String::new() } else { format!("  [{}]", tags.join(", ")) });
    }
    for (f, e) in &p.invalid {
        let _ = writeln!(s, "  invalid {}: {e}", f.display());
    }
    let _ = write!(s, "{} test{}", p.tests.len(), if p.tests.len() == 1 { "" } else { "s" });
    s
}

/// Run `list`.
///
/// # Errors
///
/// No project or a broken config (exit 2).
pub fn list(args: &ListArgs) -> Result<Exit, Fatal> {
    let root = project::find_root(&args.path)?;
    let p = project::load(&root)?;
    if args.json {
        println!("{}", to_json(&p));
    } else {
        println!("{}", to_text(&p));
    }
    Ok(Exit::Pass)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_listing() {
        let dir = tempfile::tempdir().unwrap();
        let tests = dir.path().join(".astral/tests");
        std::fs::create_dir_all(&tests).unwrap();
        std::fs::write(dir.path().join(".astral/config.json"), r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"}},"collections":{"smoke":{"tests":["home"]}}}"#).unwrap();
        std::fs::write(tests.join("home.astral.js"), "/* astral-test {\"version\":1,\"id\":\"home\",\"name\":\"Home\",\"createdAt\":1,\"readOnly\":true} */\nawait astral.step('Open', async () => {});\n").unwrap();
        std::fs::write(tests.join("Bad.astral.js"), "x").unwrap();
        let p = project::load(dir.path()).unwrap();
        let v = to_json(&p);
        assert_eq!(v["schemaVersion"], SCHEMA_VERSION);
        assert_eq!(v["tests"][0]["id"], "home");
        assert_eq!(v["tests"][0]["readOnly"], true);
        assert_eq!(v["tests"][0]["steps"][0], "Open");
        assert_eq!(v["tests"][0]["collections"][0], "smoke");
        assert_eq!(v["envs"][0]["name"], "local");
        assert_eq!(v["invalid"].as_array().unwrap().len(), 1);
        let t = to_text(&p);
        assert!(t.contains("home  Home  [readOnly]") && t.ends_with("1 test"), "{t}");
    }
}
