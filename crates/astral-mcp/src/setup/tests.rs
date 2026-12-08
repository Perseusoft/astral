//! `setup` end to end, against a fake home and project in temp dirs.

use super::*;
use std::fs;
use std::time::{Duration, UNIX_EPOCH};

struct Fixture {
    _tmp: tempfile::TempDir,
    ctx: Context,
}

impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let cwd = tmp.path().join("proj");
        fs::create_dir_all(&home).unwrap();
        fs::create_dir_all(&cwd).unwrap();
        let binary = tmp.path().join("Astral.app/Contents/MacOS/astral-mcp");
        fs::create_dir_all(binary.parent().unwrap()).unwrap();
        fs::write(&binary, "").unwrap();
        let vars = HashMap::from([("PATH".to_owned(), tmp.path().join("bin").to_string_lossy().into_owned())]);
        let ctx = Context { home, cwd, binary, vars, now: UNIX_EPOCH + Duration::from_secs(1_794_227_696), registry: None };
        Self { _tmp: tmp, ctx }
    }

    fn run(&self, args: &[&str]) -> (bool, String) {
        let args: Vec<String> = args.iter().map(|s| (*s).to_owned()).collect();
        let opts = parse_args(&args).unwrap();
        let mut out = String::new();
        let ok = run(&opts, &self.ctx, &mut out).unwrap();
        (ok, out)
    }

    fn bin(&self) -> String {
        self.ctx.binary.to_string_lossy().into_owned()
    }

}

fn backups(dir: &Path) -> usize {
    fs::read_dir(dir).map_or(0, |r| r.filter_map(Result::ok).filter(|e| e.file_name().to_string_lossy().contains(".astral-backup-")).count())
}

fn json(path: &Path) -> serde_json::Value {
    serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn every_json_client_writes_its_documented_file() {
    let f = Fixture::new();
    let (home, proj) = (&f.ctx.home, &f.ctx.cwd);
    let cases: &[(&str, &str, PathBuf, &str, bool)] = &[
        ("claude-code", "--project", proj.join(".mcp.json"), "mcpServers", true),
        ("vscode", "--project", proj.join(".vscode/mcp.json"), "servers", true),
        ("vscode", "--global", home.join(".copilot/mcp-config.json"), "mcpServers", false),
        ("cursor", "--project", proj.join(".cursor/mcp.json"), "mcpServers", false),
        ("cursor", "--global", home.join(".cursor/mcp.json"), "mcpServers", false),
        ("windsurf", "--global", home.join(".codeium/windsurf/mcp_config.json"), "mcpServers", false),
        ("antigravity", "--project", proj.join(".agents/mcp_config.json"), "mcpServers", false),
        ("antigravity", "--global", home.join(".gemini/config/mcp_config.json"), "mcpServers", false),
        ("gemini-cli", "--project", proj.join(".gemini/settings.json"), "mcpServers", false),
        ("gemini-cli", "--global", home.join(".gemini/settings.json"), "mcpServers", false),
    ];
    for (client, scope, path, key, typed) in cases {
        let (ok, out) = f.run(&["--client", client, scope]);
        assert!(ok, "{client} {scope}: {out}");
        let written = json(path);
        let entry = &written[key]["astral"];
        assert_eq!(entry["command"], f.bin(), "{client} {scope}");
        assert_eq!(entry["args"], serde_json::json!([]));
        assert_eq!(entry.get("type").is_some(), *typed, "{client} {scope}");
        assert!(out.contains("created with the astral server"), "{out}");
    }
}

#[test]
fn codex_toml_global_honours_codex_home_and_project_scope() {
    let mut f = Fixture::new();
    let codex_home = f.ctx.home.join("custom-codex");
    f.ctx.vars.insert("CODEX_HOME".into(), codex_home.to_string_lossy().into_owned());
    fs::create_dir_all(&codex_home).unwrap();
    fs::write(codex_home.join("config.toml"), "model = \"o5\"\n").unwrap();
    let (ok, out) = f.run(&["--client", "codex"]);
    assert!(ok, "{out}");
    let text = fs::read_to_string(codex_home.join("config.toml")).unwrap();
    assert!(text.starts_with("model = \"o5\"\n") && text.contains("[mcp_servers.astral]") && text.contains(&f.bin()), "{text}");
    assert_eq!(backups(&codex_home), 1);

    let (ok, out) = f.run(&["--client", "codex", "--project"]);
    assert!(ok && out.contains("trusted projects"), "{out}");
    assert!(f.ctx.cwd.join(".codex/config.toml").is_file());
}

#[test]
fn rerunning_is_a_no_op_without_new_backups() {
    let f = Fixture::new();
    let path = f.ctx.home.join(".cursor/mcp.json");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "{\"mcpServers\": {\"github\": {\"command\": \"gh\"}}}").unwrap();
    let (ok, out) = f.run(&["--client", "cursor"]);
    assert!(ok && out.contains("backup:"), "{out}");
    assert_eq!(backups(path.parent().unwrap()), 1);
    let after_first = fs::read_to_string(&path).unwrap();
    let (ok, out) = f.run(&["--client", "cursor"]);
    assert!(ok && out.contains("already up to date"), "{out}");
    assert_eq!(fs::read_to_string(&path).unwrap(), after_first);
    assert_eq!(backups(path.parent().unwrap()), 1);
    let v = json(&path);
    assert_eq!(v["mcpServers"]["github"]["command"], "gh");
    // The backup holds the original.
    let b = fs::read_dir(path.parent().unwrap()).unwrap().filter_map(Result::ok).find(|e| e.file_name().to_string_lossy().contains(".astral-backup-20261109T123456Z")).unwrap();
    assert_eq!(fs::read_to_string(b.path()).unwrap(), "{\"mcpServers\": {\"github\": {\"command\": \"gh\"}}}");
}

#[test]
fn malformed_files_are_reported_and_left_alone() {
    let f = Fixture::new();
    let path = f.ctx.cwd.join(".vscode/mcp.json");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let broken = "{\n  // my servers\n  \"servers\": {\n}";
    fs::write(&path, broken).unwrap();
    let toml = f.ctx.home.join(".codex/config.toml");
    fs::create_dir_all(toml.parent().unwrap()).unwrap();
    fs::write(&toml, "[mcp_servers\n").unwrap();

    let (ok, out) = f.run(&["--client", "vscode,codex", "--project"]);
    assert!(!ok);
    // The vscode error does not stop codex (which goes to its project file).
    assert!(out.contains("error:") && out.contains("invalid JSON") && out.contains("Nothing was written"), "{out}");
    assert_eq!(fs::read_to_string(&path).unwrap(), broken);
    assert_eq!(backups(path.parent().unwrap()), 0);
    assert!(f.ctx.cwd.join(".codex/config.toml").is_file(), "{out}");

    let (ok, out) = f.run(&["--client", "codex", "--global"]);
    assert!(!ok && out.contains("invalid TOML"), "{out}");
    assert_eq!(fs::read_to_string(&toml).unwrap(), "[mcp_servers\n");
}

/// The JSON-escaped form of `s` (what a JSON diff prints), without the quotes.
fn json_escaped(s: &str) -> String {
    let q = serde_json::to_string(s).unwrap();
    q[1..q.len() - 1].to_owned()
}

#[test]
fn dry_run_and_print_write_nothing() {
    let f = Fixture::new();
    let path = f.ctx.home.join(".gemini/settings.json");
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, "{\"theme\": \"dark\", \"mcpServers\": {\"x\": {\"command\": \"x\", \"env\": {\"API_KEY\": \"sk-abcdefghijklmnopqrstuvwx\"}}}}\n").unwrap();
    let before = fs::read_to_string(&path).unwrap();

    let (ok, out) = f.run(&["--client", "gemini-cli", "--global", "--dry-run"]);
    assert!(ok, "{out}");
    assert!(out.contains("dry run") && out.contains("+    \"astral\"") && out.contains(&json_escaped(&f.bin())), "{out}");
    assert!(!out.contains("sk-abcdefghijklmnopqrstuvwx"), "{out}");

    let (ok, out) = f.run(&["--client", "gemini-cli", "--project", "--dry-run"]);
    assert!(ok && out.contains("--- /dev/null"), "{out}");

    let (ok, out) = f.run(&["--client", "gemini-cli,codex", "--print"]);
    assert!(ok && out.contains("\"mcpServers\"") && out.contains("[mcp_servers.astral]"), "{out}");

    assert_eq!(fs::read_to_string(&path).unwrap(), before);
    assert_eq!(backups(path.parent().unwrap()), 0);
    assert!(!f.ctx.cwd.join(".gemini").exists() && !f.ctx.home.join(".codex").exists());
}

#[test]
fn print_only_clients_never_touch_files() {
    let f = Fixture::new();
    let (ok, out) = f.run(&["--client", "jetbrains,orca,claude-code"]);
    assert!(ok, "{out}");
    assert!(out.contains("Settings | Tools | AI Assistant | Model Context Protocol (MCP)"), "{out}");
    assert!(out.contains("Settings → Integrations → MCP"), "{out}");
    assert!(out.contains(&format!("claude mcp add --scope user astral -- {}", super::clients::shell_quote(&f.bin()))), "{out}");
    let (ok, out) = f.run(&["--client", "windsurf", "--project"]);
    assert!(ok && out.contains("use --global"), "{out}");
    assert_eq!(fs::read_dir(&f.ctx.home).unwrap().count(), 0);
    assert_eq!(fs::read_dir(&f.ctx.cwd).unwrap().count(), 0);
}

#[test]
fn all_detected_only_configures_what_is_installed() {
    let f = Fixture::new();
    fs::create_dir_all(f.ctx.home.join(".cursor")).unwrap();
    let bin = PathBuf::from(f.ctx.var("PATH").unwrap());
    fs::create_dir_all(&bin).unwrap();
    fs::write(bin.join("gemini"), "").unwrap();
    let (ok, out) = f.run(&["--client", "all-detected", "--dry-run"]);
    assert!(ok, "{out}");
    assert!(out.contains("== cursor (global) ==") && out.contains("== gemini-cli (global) =="), "{out}");
    assert!(!out.contains("== codex") && !out.contains("== windsurf"), "{out}");
}

#[test]
fn instructions_go_into_agents_md_once() {
    let f = Fixture::new();
    let agents = f.ctx.cwd.join("AGENTS.md");
    fs::write(&agents, "# Repo rules\n").unwrap();
    let (ok, out) = f.run(&["--client", "codex", "--project", "--instructions"]);
    assert!(ok, "{out}");
    let once = fs::read_to_string(&agents).unwrap();
    assert!(once.starts_with("# Repo rules\n\n<!-- astral:begin -->") && once.contains("test_save"), "{once}");
    let (ok, out) = f.run(&["--client", "codex,cursor,antigravity", "--project", "--instructions"]);
    assert!(ok, "{out}");
    assert_eq!(fs::read_to_string(&agents).unwrap(), once);
    assert_eq!(backups(&f.ctx.cwd), 1);

    let (ok, out) = f.run(&["--client", "gemini-cli,claude-code", "--project", "--instructions"]);
    assert!(ok && out.contains("/plugin install"), "{out}");
    assert!(fs::read_to_string(f.ctx.cwd.join("GEMINI.md")).unwrap().contains("astral:begin"));
}

#[test]
fn arguments() {
    let p = |a: &[&str]| parse_args(&a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>());
    assert!(matches!(p(&[]), Err(SetupError::Usage(_))));
    assert!(matches!(p(&["--client", "emacs"]), Err(SetupError::Usage(_))));
    assert!(matches!(p(&["--client", "codex", "--project", "--global"]), Err(SetupError::Usage(_))));
    assert!(matches!(p(&["--client", "codex", "--bogus"]), Err(SetupError::Usage(_))));
    let o = p(&["--client=codex,cursor,codex", "--project", "web", "--dry-run"]).unwrap();
    assert_eq!(o.clients, Selection::Clients(vec![Client::Codex, Client::Cursor]));
    assert_eq!(o.scope, ScopeArg::Project(Some("web".into())));
    assert!(o.dry_run);
    let o = p(&["--project", "--client", "vscode"]).unwrap();
    assert_eq!(o.scope, ScopeArg::Project(None));
    assert!(p(&["--list"]).unwrap().list);
}

#[test]
fn relative_project_dirs_and_binaries_resolve_against_the_cwd() {
    let f = Fixture::new();
    fs::create_dir_all(f.ctx.cwd.join("web")).unwrap();
    let (ok, out) = f.run(&["--client", "cursor", "--project", "web", "--binary", "bin/astral-mcp"]);
    assert!(ok, "{out}");
    let v = json(&f.ctx.cwd.join("web/.cursor/mcp.json"));
    assert_eq!(v["mcpServers"]["astral"]["command"], f.ctx.cwd.join("bin/astral-mcp").to_string_lossy().as_ref());
    assert!(out.contains("does not exist"), "{out}");
}

#[test]
fn skills_install_into_claude_dir_once_and_other_clients_are_pointed_elsewhere() {
    let f = Fixture::new();
    let skill = f.ctx.home.join(".claude/skills/astral-testing/SKILL.md");
    let agent = f.ctx.home.join(".claude/agents/astral-tester.md");
    let (ok, out) = f.run(&["--client", "claude-code", "--global", "--skills", "--dry-run"]);
    assert!(ok && out.contains("would create"), "{out}");
    assert!(!skill.exists());
    let (ok, out) = f.run(&["--client", "claude-code", "--global", "--skills"]);
    assert!(ok && skill.is_file() && agent.is_file(), "{out}");
    assert!(fs::read_to_string(&skill).unwrap().starts_with("---\n"));
    let (_, again) = f.run(&["--client", "claude-code", "--global", "--skills"]);
    assert_eq!(again.matches("already up to date").count(), 2, "{again}");
    // Project scope goes under <project>/.claude.
    let (ok, _) = f.run(&["--client", "claude-code", "--project", "--skills"]);
    assert!(ok && f.ctx.cwd.join(".claude/agents/astral-tester.md").is_file());
    let (_, out) = f.run(&["--client", "cursor", "--global", "--skills"]);
    assert!(out.contains("Claude Code only") && out.contains("--instructions"), "{out}");
    let (_, out) = f.run(&["--client", "claude-code", "--global", "--skills", "--print"]);
    assert!(out.contains("Write to") && out.contains("name: astral-tester"), "{out}");
}

#[test]
fn skills_conflicts_follow_the_rules_in_the_cli() {
    let f = Fixture::new();
    let skill = f.ctx.home.join(".claude/skills/astral-testing/SKILL.md");
    let agent = f.ctx.home.join(".claude/agents/astral-tester.md");
    fs::create_dir_all(agent.parent().unwrap()).unwrap();
    fs::write(&agent, "mine").unwrap();
    let (ok, out) = f.run(&["--client", "claude-code", "--global", "--skills"]);
    assert!(ok && skill.is_file() && out.contains("left alone"), "{out}");
    assert_eq!(fs::read_to_string(&agent).unwrap(), "mine");
    fs::remove_file(&skill).unwrap();
    fs::remove_file(&agent).unwrap();
    fs::write(&skill, "mine").unwrap();
    let (ok, out) = f.run(&["--client", "claude-code", "--global", "--skills"]);
    assert!(!ok && out.contains("SKILL.md") && out.contains("not managed by Astral"), "{out}");
    assert!(!agent.exists());
}

#[test]
fn copilot_jetbrains_keeps_the_ides_own_sse_entry_and_is_idempotent() {
    let f = Fixture::new();
    let dir = super::clients::copilot_jetbrains_dir(&f.ctx);
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("mcp.json");
    let ide = serde_json::json!({"type": "sse", "url": "http://127.0.0.1:64402/sse", "x-metadata": {"ide": "datagrip", "version": "2026.2"}});
    fs::write(&path, serde_json::to_string_pretty(&serde_json::json!({"servers": {"datagrip-2026.2": ide}})).unwrap()).unwrap();

    let (ok, out) = f.run(&["--client", "copilot-jetbrains"]);
    assert!(ok, "{out}");
    let v = json(&path);
    assert_eq!(v["servers"]["datagrip-2026.2"], ide);
    assert_eq!(v["servers"]["astral"]["type"], "stdio");
    assert_eq!(v["servers"]["astral"]["command"], f.bin());
    assert_eq!(v["servers"].as_object().unwrap().len(), 2);

    let before = fs::read_to_string(&path).unwrap();
    let n = backups(&dir);
    let (ok, out) = f.run(&["--client", "copilot-intellij"]);
    assert!(ok, "{out}");
    assert_eq!(fs::read_to_string(&path).unwrap(), before);
    assert_eq!(backups(&dir), n);
}

#[test]
fn copilot_jetbrains_creates_the_file_dry_run_writes_nothing_and_is_detected() {
    let f = Fixture::new();
    let (ok, out) = f.run(&["--client", "copilot-jetbrains", "--dry-run"]);
    assert!(ok && out.contains("github-copilot") && out.contains("mcp.json") && out.contains("astral"), "{out}");
    assert_eq!(fs::read_dir(&f.ctx.home).unwrap().count(), 0);

    assert!(!Client::CopilotJetBrains.detect(&f.ctx));
    fs::create_dir_all(super::clients::copilot_jetbrains_dir(&f.ctx)).unwrap();
    assert!(Client::CopilotJetBrains.detect(&f.ctx));
    let (ok, out) = f.run(&["--client", "copilot-jetbrains"]);
    assert!(ok, "{out}");
    assert_eq!(json(&super::clients::copilot_jetbrains_dir(&f.ctx).join("mcp.json"))["servers"]["astral"]["command"], f.bin());
}

/// Pins the documented location outside Windows: the test context injects its
/// variables, so the real environment is not read.
#[cfg(not(windows))]
#[test]
fn copilot_jetbrains_lives_under_dot_config_without_xdg_config_home() {
    let f = Fixture::new();
    assert!(!f.ctx.vars.contains_key("XDG_CONFIG_HOME"));
    assert_eq!(super::clients::copilot_jetbrains_dir(&f.ctx), f.ctx.home.join(".config/github-copilot/intellij"));
}

#[cfg(target_os = "linux")]
#[test]
fn copilot_jetbrains_honours_xdg_config_home() {
    let mut f = Fixture::new();
    let xdg = f.ctx.home.join("xdg");
    f.ctx.vars.insert("XDG_CONFIG_HOME".into(), xdg.to_string_lossy().into_owned());
    let (ok, out) = f.run(&["--client", "copilot-jetbrains"]);
    assert!(ok, "{out}");
    assert!(xdg.join("github-copilot/intellij/mcp.json").is_file());
}
