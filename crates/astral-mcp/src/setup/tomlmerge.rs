//! Adding Astral to Codex's `config.toml` (`[mcp_servers.<name>]`), keeping
//! the rest of the file — comments and formatting included — as it was.

use toml_edit::{Array, DocumentMut, Item, Table, TableLike};

pub use super::jsonmerge::Outcome;

fn same(t: &dyn TableLike, command: &str, args: &[String]) -> bool {
    let cmd_ok = t.get("command").and_then(Item::as_str) == Some(command);
    let have: Option<Vec<&str>> = match t.get("args") {
        None => Some(Vec::new()),
        Some(i) => i.as_array().map(|a| a.iter().filter_map(|v| v.as_str()).collect()),
    };
    cmd_ok && have.is_some_and(|h| h.len() == args.len() && h.iter().zip(args).all(|(a, b)| *a == b.as_str()))
}

/// Merge `[mcp_servers.<name>]` with `command` and `args` into `existing`.
///
/// # Errors
///
/// Malformed TOML, or `mcp_servers` / the entry not being a table.
pub fn merge(existing: Option<&str>, name: &str, command: &str, args: &[String]) -> Result<Outcome, String> {
    let mut doc: DocumentMut = existing.unwrap_or("").parse().map_err(|e: toml_edit::TomlError| format!("invalid TOML: {}", e.to_string().trim()))?;
    let servers = doc
        .entry("mcp_servers")
        .or_insert_with(|| {
            let mut t = Table::new();
            t.set_implicit(true);
            Item::Table(t)
        })
        .as_table_like_mut()
        .ok_or("mcp_servers is not a table")?;
    let arr = || Array::from_iter(args.iter().map(String::as_str));
    if let Some(item) = servers.get_mut(name) {
        let t = item.as_table_like_mut().ok_or_else(|| format!("mcp_servers.{name} is not a table"))?;
        if same(t, command, args) {
            return Ok(Outcome::Unchanged);
        }
        // Keep the user's other keys (env, enabled, timeouts, …).
        t.insert("command", toml_edit::value(command));
        t.insert("args", toml_edit::value(arr()));
    } else {
        let mut t = Table::new();
        t.insert("command", toml_edit::value(command));
        t.insert("args", toml_edit::value(arr()));
        servers.insert(name, Item::Table(t));
    }
    let mut out = doc.to_string();
    if !out.ends_with('\n') {
        out.push('\n');
    }
    Ok(Outcome::Changed(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CMD: &str = "/opt/astral/astral-mcp";

    fn changed(o: Outcome) -> String {
        match o {
            Outcome::Changed(s) => s,
            Outcome::Unchanged => panic!("expected a change"),
        }
    }

    #[test]
    fn creates_the_table() {
        let out = changed(merge(None, "astral", CMD, &[]).unwrap());
        assert_eq!(out, "[mcp_servers.astral]\ncommand = \"/opt/astral/astral-mcp\"\nargs = []\n");
    }

    #[test]
    fn keeps_comments_and_other_servers() {
        let old = "# my codex config\nmodel = \"o5\"  # pinned\n\n[mcp_servers.context7]\ncommand = \"npx\"\nargs = [\"-y\", \"@upstash/context7-mcp\"]\n\n[mcp_servers.context7.env]\nMY_ENV_VAR = \"x\"\n";
        let out = changed(merge(Some(old), "astral", CMD, &[]).unwrap());
        assert!(out.starts_with(old), "{out}");
        assert!(out.ends_with("[mcp_servers.astral]\ncommand = \"/opt/astral/astral-mcp\"\nargs = []\n"), "{out}");
    }

    #[test]
    fn is_idempotent_and_updates_in_place() {
        let once = changed(merge(None, "astral", CMD, &[]).unwrap());
        assert_eq!(merge(Some(&once), "astral", CMD, &[]).unwrap(), Outcome::Unchanged);
        let old = "[mcp_servers.astral]\ncommand = \"/old/astral-mcp\"\nstartup_timeout_sec = 20\n";
        let out = changed(merge(Some(old), "astral", CMD, &[]).unwrap());
        assert!(out.contains("startup_timeout_sec = 20") && out.contains(CMD) && !out.contains("/old/"), "{out}");
        assert_eq!(merge(Some(&out), "astral", CMD, &[]).unwrap(), Outcome::Unchanged);
        // Inline tables work too.
        let inline = "mcp_servers = { other = { command = \"x\" } }\n";
        let out = changed(merge(Some(inline), "astral", CMD, &[]).unwrap());
        let doc: DocumentMut = out.parse().unwrap();
        assert_eq!(doc["mcp_servers"]["astral"]["command"].as_str(), Some(CMD));
        assert_eq!(doc["mcp_servers"]["other"]["command"].as_str(), Some("x"));
    }

    #[test]
    fn rejects_malformed_files() {
        assert!(merge(Some("[mcp_servers\ncommand ="), "astral", CMD, &[]).unwrap_err().starts_with("invalid TOML"));
        assert!(merge(Some("mcp_servers = 3\n"), "astral", CMD, &[]).unwrap_err().contains("not a table"));
        assert!(merge(Some("[mcp_servers]\nastral = 1\n"), "astral", CMD, &[]).unwrap_err().contains("mcp_servers.astral is not a table"));
    }
}
