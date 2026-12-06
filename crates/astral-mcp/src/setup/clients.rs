//! The MCP clients `astral-mcp setup` knows: where each keeps its MCP
//! config, in which format, and the official page that says so.
//!
//! Every location below was checked against the client's own documentation
//! on [`VERIFIED`] (see `docs/Astral_Integrations.md`). Clients without a
//! stable, documented file get printed instructions instead of a guessed path.

use std::path::PathBuf;

use indexmap::IndexMap;
use serde_json::{json, Value};

use super::{Context, Scope};

/// When the locations below were last checked against the official docs.
pub const VERIFIED: &str = "2026-11-09";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Client {
    ClaudeCode,
    Codex,
    VsCode,
    Cursor,
    Windsurf,
    Antigravity,
    JetBrains,
    CopilotJetBrains,
    GeminiCli,
    Orca,
}

/// A config file's shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    /// JSON with the servers under `key`; `typed` adds `"type": "stdio"`.
    Json { key: &'static str, typed: bool },
    /// Codex's `[mcp_servers.<name>]`.
    Toml,
}

/// Where `setup` would put Astral for a client and scope.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    File { path: PathBuf, format: Format },
    /// No documented file for this scope: what to do instead.
    Print { how: String },
}

impl Client {
    pub const ALL: [Client; 10] = [Self::ClaudeCode, Self::Codex, Self::VsCode, Self::Cursor, Self::Windsurf, Self::Antigravity, Self::JetBrains, Self::CopilotJetBrains, Self::GeminiCli, Self::Orca];

    #[must_use]
    pub fn name(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude-code",
            Self::Codex => "codex",
            Self::VsCode => "vscode",
            Self::Cursor => "cursor",
            Self::Windsurf => "windsurf",
            Self::Antigravity => "antigravity",
            Self::JetBrains => "jetbrains",
            Self::CopilotJetBrains => "copilot-jetbrains",
            Self::GeminiCli => "gemini-cli",
            Self::Orca => "orca",
        }
    }

    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim().to_ascii_lowercase();
        let alias = match s.as_str() {
            "claude" => "claude-code",
            "code" | "vs-code" | "copilot" | "github-copilot" => "vscode",
            "gemini" => "gemini-cli",
            "intellij" | "junie" => "jetbrains",
            "copilot-intellij" | "jetbrains-copilot" | "github-copilot-jetbrains" | "copilot-for-jetbrains" => "copilot-jetbrains",
            other => other,
        };
        Self::ALL.into_iter().find(|c| c.name() == alias)
    }

    /// The official pages the locations come from.
    #[must_use]
    pub fn sources(self) -> &'static [&'static str] {
        match self {
            Self::ClaudeCode => &["https://code.claude.com/docs/en/mcp"],
            Self::Codex => &["https://developers.openai.com/codex/mcp"],
            Self::VsCode => &["https://code.visualstudio.com/docs/agents/reference/mcp-configuration", "https://code.visualstudio.com/docs/agent-customization/mcp-servers"],
            Self::Cursor => &["https://cursor.com/docs/mcp"],
            Self::Windsurf => &["https://docs.devin.ai/cli/reference/configuration/read-config-from", "https://code.visualstudio.com/docs/agents/reference/mcp-configuration"],
            Self::Antigravity => &["https://antigravity.google/docs/mcp"],
            Self::JetBrains => &["https://www.jetbrains.com/help/ai-assistant/mcp.html"],
            Self::CopilotJetBrains => &["https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp/extend-copilot-chat-with-mcp"],
            Self::GeminiCli => &["https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md", "https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md"],
            Self::Orca => &["https://www.onorca.dev/docs/cli/skills"],
        }
    }

    /// Where Astral goes for this scope.
    #[must_use]
    pub fn target(self, scope: &Scope, ctx: &Context) -> Target {
        let home = &ctx.home;
        let json = |key| Format::Json { key, typed: false };
        let file = |path: PathBuf, format| Target::File { path, format };
        match (self, scope) {
            (Self::ClaudeCode, Scope::Project(d)) => file(d.join(".mcp.json"), Format::Json { key: "mcpServers", typed: true }),
            // ~/.claude.json is Claude Code's own state file, rewritten by
            // every running session: use its CLI instead of editing it.
            (Self::ClaudeCode, Scope::Global) => Target::Print {
                how: claude_add_how(&ctx.binary.to_string_lossy(), cfg!(windows)),
            },
            (Self::Codex, Scope::Project(d)) => file(d.join(".codex").join("config.toml"), Format::Toml),
            (Self::Codex, Scope::Global) => file(ctx.var("CODEX_HOME").map_or_else(|| home.join(".codex"), PathBuf::from).join("config.toml"), Format::Toml),
            (Self::VsCode, Scope::Project(d)) => file(d.join(".vscode").join("mcp.json"), Format::Json { key: "servers", typed: true }),
            // VS Code's guided flow writes "Copilot Global" here; the
            // user-profile mcp.json lives in a per-OS, per-profile folder.
            (Self::VsCode, Scope::Global) => file(ctx.var("COPILOT_HOME").map_or_else(|| home.join(".copilot"), PathBuf::from).join("mcp-config.json"), json("mcpServers")),
            (Self::Cursor, Scope::Project(d)) => file(d.join(".cursor").join("mcp.json"), json("mcpServers")),
            (Self::Cursor, Scope::Global) => file(home.join(".cursor").join("mcp.json"), json("mcpServers")),
            (Self::Windsurf, Scope::Project(_)) => Target::Print { how: "Windsurf has no project-level MCP config; use --global.".into() },
            (Self::Windsurf, Scope::Global) => file(home.join(".codeium").join("windsurf").join("mcp_config.json"), json("mcpServers")),
            (Self::Antigravity, Scope::Project(d)) => file(d.join(".agents").join("mcp_config.json"), json("mcpServers")),
            (Self::Antigravity, Scope::Global) => file(home.join(".gemini").join("config").join("mcp_config.json"), json("mcpServers")),
            (Self::GeminiCli, Scope::Project(d)) => file(d.join(".gemini").join("settings.json"), json("mcpServers")),
            (Self::GeminiCli, Scope::Global) => file(home.join(".gemini").join("settings.json"), json("mcpServers")),
            // Copilot for JetBrains keeps one user-level file; it has no project one.
            // The IDE writes its own `<ide>-<version>` SSE entries into it: they stay.
            (Self::CopilotJetBrains, _) => file(copilot_jetbrains_dir(ctx).join("mcp.json"), Format::Json { key: "servers", typed: true }),
            (Self::JetBrains, _) => Target::Print {
                how: format!(
                    "JetBrains AI Assistant keeps MCP servers in the IDE settings, not in a documented file:\n  \
                     Settings | Tools | AI Assistant | Model Context Protocol (MCP) → Add → JSON configuration, paste:\n{}\n  \
                     and pick the server level (global or this project).",
                    indent(&snippet_json("mcpServers", false, &ctx.binary), 4)
                ),
            },
            (Self::Orca, _) => Target::Print {
                how: format!(
                    "Orca runs other agents (Claude Code, Codex, …) and forwards MCP servers registered in\n  \
                     Settings → Integrations → MCP to them. Either register it there with the command\n    {}\n  \
                     or set up the agent you run inside Orca, e.g. astral-mcp setup --client claude-code --project <worktree>.",
                    ctx.binary.display()
                ),
            },
        }
    }

    /// The scope without `--project`/`--global`: global when the client has a
    /// documented global file, else the current directory's project.
    #[must_use]
    pub fn default_scope(self, ctx: &Context) -> Scope {
        match self {
            // Project is the file-backed scope; global is the CLI command.
            Self::ClaudeCode => Scope::Global,
            _ => match self.target(&Scope::Global, ctx) {
                Target::File { .. } => Scope::Global,
                Target::Print { .. } => Scope::Project(ctx.cwd.clone()),
            },
        }
    }

    /// The entry for Astral in this format.
    #[must_use]
    pub fn entry(format: Format, binary: &std::path::Path) -> IndexMap<String, Value> {
        let mut m = IndexMap::new();
        if let Format::Json { typed: true, .. } = format {
            m.insert("type".into(), json!("stdio"));
        }
        m.insert("command".into(), json!(binary.to_string_lossy()));
        m.insert("args".into(), json!([]));
        m
    }

    /// What to tell the user after configuring.
    #[must_use]
    pub fn note(self, scope: &Scope) -> Option<&'static str> {
        match (self, scope) {
            (Self::ClaudeCode, Scope::Project(_)) => Some("Claude Code asks you to approve project servers from .mcp.json the next time you start `claude` there."),
            (Self::Codex, Scope::Project(_)) => Some("Codex only reads .codex/config.toml in trusted projects."),
            (Self::VsCode, Scope::Project(_)) => Some("VS Code: start it from the CodeLens in .vscode/mcp.json or MCP: List Servers."),
            (Self::VsCode, Scope::Global) => Some("This is the Copilot Global file (also read by GitHub Copilot CLI); use --project for .vscode/mcp.json."),
            (Self::Windsurf | Self::Antigravity | Self::Cursor, _) => Some("Reload the MCP servers (or restart the app) to pick it up."),
            (Self::CopilotJetBrains, _) => Some("Restart the JetBrains IDE (or reopen Copilot → MCP Servers) to pick it up; this file is user-level, for every project."),
            (Self::GeminiCli, _) => Some("Check it with /mcp inside gemini."),
            _ => None,
        }
    }

    /// The instructions file `--instructions` writes in the project.
    ///
    /// # Errors
    ///
    /// The client takes its instructions another way: what to do instead.
    pub fn instructions_file(self) -> Result<&'static str, &'static str> {
        match self {
            Self::ClaudeCode => Err("Claude Code: install the astral plugin instead (integrations/claude-code in the Astral repo):\n  /plugin marketplace add <astral repo>/integrations/claude-code\n  /plugin install astral@astral"),
            // Gemini CLI reads GEMINI.md unless context.fileName says otherwise.
            Self::GeminiCli => Ok("GEMINI.md"),
            _ => Ok("AGENTS.md"),
        }
    }

    /// Is the client installed here? A heuristic for `--client all-detected`:
    /// its config folder exists, or its command is on PATH.
    #[must_use]
    pub fn detect(self, ctx: &Context) -> bool {
        let h = &ctx.home;
        let any_dir = |dirs: &[PathBuf]| dirs.iter().any(|d| d.is_dir());
        match self {
            Self::ClaudeCode => any_dir(&[h.join(".claude")]) || ctx.on_path("claude"),
            Self::Codex => any_dir(&[ctx.var("CODEX_HOME").map_or_else(|| h.join(".codex"), PathBuf::from)]) || ctx.on_path("codex"),
            Self::VsCode => any_dir(&[h.join(".vscode"), h.join(".copilot")]) || ctx.on_path("code"),
            Self::Cursor => any_dir(&[h.join(".cursor")]) || ctx.on_path("cursor"),
            Self::Windsurf => any_dir(&[h.join(".codeium").join("windsurf")]) || ctx.on_path("windsurf"),
            Self::Antigravity => any_dir(&[h.join(".gemini").join("antigravity"), h.join(".gemini").join("config")]) || ctx.on_path("antigravity"),
            Self::GeminiCli => h.join(".gemini").join("settings.json").is_file() || ctx.on_path("gemini"),
            Self::CopilotJetBrains => any_dir(&[copilot_jetbrains_dir(ctx)]),
            Self::JetBrains => any_dir(&[h.join("Library/Application Support/JetBrains"), h.join(".config/JetBrains"), h.join("AppData/Roaming/JetBrains")]),
            Self::Orca => any_dir(&[PathBuf::from("/Applications/Orca.app"), h.join("Applications/Orca.app")]) || ctx.on_path("orca"),
        }
    }
}

/// The folder of the Copilot plugin's user config: `$XDG_CONFIG_HOME/github-copilot/intellij`
/// (Linux) or `~/.config/github-copilot/intellij` (macOS observed, Linux default).
/// Windows is `%LOCALAPPDATA%\github-copilot\intellij`: NOT verified on Windows.
pub(crate) fn copilot_jetbrains_dir(ctx: &Context) -> PathBuf {
    let base = if cfg!(windows) {
        ctx.var("LOCALAPPDATA").map_or_else(|| ctx.home.join("AppData").join("Local"), PathBuf::from)
    } else if cfg!(target_os = "linux") {
        ctx.var("XDG_CONFIG_HOME").map_or_else(|| ctx.home.join(".config"), PathBuf::from)
    } else {
        ctx.home.join(".config")
    };
    base.join("github-copilot").join("intellij")
}

/// The JSON a user pastes, `{"<key>": {"astral": {…}}}`.
#[must_use]
pub fn snippet_json(key: &str, typed: bool, binary: &std::path::Path) -> String {
    let entry = Client::entry(Format::Json { key: "", typed }, binary);
    match super::jsonmerge::merge(None, key, "astral", &entry) {
        Ok(super::jsonmerge::Outcome::Changed(s)) => s,
        _ => String::new(),
    }
}

/// The TOML a user pastes.
#[must_use]
pub fn snippet_toml(binary: &std::path::Path) -> String {
    match super::tomlmerge::merge(None, "astral", &binary.to_string_lossy(), &[]) {
        Ok(super::tomlmerge::Outcome::Changed(s)) => s,
        _ => String::new(),
    }
}

fn indent(s: &str, n: usize) -> String {
    let pad = " ".repeat(n);
    s.lines().map(|l| format!("{pad}{l}")).collect::<Vec<_>>().join("\n")
}

/// The text that tells the user how to register Astral with the Claude CLI.
/// On Windows a path with `%`, `$` or a backtick cannot be quoted safely for
/// both cmd (which expands `%VAR%`) and PowerShell (`$name`, backtick) inside
/// double quotes, so it is printed as is with a note instead of a line that
/// would silently change the path.
pub(crate) fn claude_add_how(binary: &str, windows: bool) -> String {
    let head = "Run (user scope, every project):\n  claude mcp add --scope user astral -- ";
    if windows && binary.contains(['%', '$', '`']) {
        format!("{head}{binary}\n  The path contains %, $ or a backtick, which cmd and PowerShell expand even inside quotes: quote it yourself for your shell.")
    } else {
        format!("{head}{}", if windows { quote_windows(binary) } else { quote_posix(binary) })
    }
}

/// Quote a path for the shell the user pastes the line into: POSIX quoting
/// everywhere except Windows, where `cmd` and PowerShell both take double
/// quotes (POSIX single quotes only work in PowerShell). Not verified on Windows.
#[must_use]
pub fn shell_quote(s: &str) -> String {
    if cfg!(windows) { quote_windows(s) } else { quote_posix(s) }
}

/// Quote for a POSIX shell when needed.
#[must_use]
pub(crate) fn quote_posix(s: &str) -> String {
    if !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"/._-+:@".contains(&b)) {
        s.to_owned()
    } else {
        format!("'{}'", s.replace('\'', r"'\''"))
    }
}

/// Quote for `cmd` / PowerShell: bare when only safe characters (a backslash
/// and a drive colon are safe), else in double quotes. A Windows path cannot
/// contain `"`, so no escaping is needed for paths.
#[must_use]
pub(crate) fn quote_windows(s: &str) -> String {
    if !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"/\\._-+:@~".contains(&b)) {
        s.to_owned()
    } else {
        format!("\"{s}\"")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_round_trip_and_aliases_resolve() {
        for c in Client::ALL {
            assert_eq!(Client::parse(c.name()), Some(c));
            assert!(!c.sources().is_empty() && c.sources().iter().all(|s| s.starts_with("https://")));
        }
        assert_eq!(Client::parse("Copilot"), Some(Client::VsCode));
        assert_eq!(Client::parse("copilot-intellij"), Some(Client::CopilotJetBrains));
        assert_eq!(Client::parse("jetbrains-copilot"), Some(Client::CopilotJetBrains));
        assert_eq!(Client::parse("gemini"), Some(Client::GeminiCli));
        assert_eq!(Client::parse("nope"), None);
    }

    #[test]
    fn quoting() {
        assert_eq!(quote_posix("/Applications/Astral.app/Contents/MacOS/astral-mcp"), "/Applications/Astral.app/Contents/MacOS/astral-mcp");
        assert_eq!(quote_posix("/Users/a b/astral-mcp"), "'/Users/a b/astral-mcp'");
        assert_eq!(quote_posix("it's"), r"'it'\''s'");
    }

    #[test]
    fn posix_quoting_is_platform_independent() {
        assert_eq!(quote_posix(r"C:\Users\a\astral-mcp.exe"), r"'C:\Users\a\astral-mcp.exe'");
        assert_eq!(quote_posix(""), "''");
    }

    #[test]
    fn a_windows_path_the_shell_would_expand_is_not_quoted_for_it() {
        let how = claude_add_how(r"C:\Users\100%\astral-mcp.exe", true);
        assert!(how.contains("-- C:\\Users\\100%\\astral-mcp.exe\n") && how.contains("quote it yourself"), "{how}");
        assert!(claude_add_how(r"C:\Program Files\a\astral-mcp.exe", true).contains(r#"-- "C:\Program Files\a\astral-mcp.exe""#));
        assert!(claude_add_how("/opt/100%/astral-mcp", false).contains("-- '/opt/100%/astral-mcp'"));
    }

    #[test]
    fn windows_quoting_is_platform_independent() {
        assert_eq!(quote_windows(r"C:\Users\RUNNER~1\astral-mcp.exe"), r"C:\Users\RUNNER~1\astral-mcp.exe");
        assert_eq!(quote_windows(r"C:\Program Files\Astral\astral-mcp.exe"), r#""C:\Program Files\Astral\astral-mcp.exe""#);
        assert_eq!(quote_windows(""), "\"\"");
    }
}
