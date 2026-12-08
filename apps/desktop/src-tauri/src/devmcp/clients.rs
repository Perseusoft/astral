//! One-click setup of MCP clients: add (or remove) an `astral` server entry
//! pointing at the bundled `astral-mcp` bridge.
//!
//! Only ever run by an explicit user click in the main window. Nothing here is
//! called at startup, by the MCP server, or by an agent.
//!
//! ## Contract for the frontend (main window only)
//!
//! ```ts
//! type McpClientId = 'claudeCode' | 'cursor' | 'vscode' | 'windsurf' | 'devinDesktop' | 'claudeDesktop' | 'copilotJetbrains';
//! interface McpClientTarget {
//!   id: McpClientId; name: string;
//!   detected: boolean;            // the client looks installed on this machine
//!   method: 'cli' | 'file';       // how install/uninstall will be done
//!   configPath?: string;          // the file read (and, for 'file', written)
//!   cliPath?: string;             // the `claude` executable, for 'cli'
//!   installed: boolean;           // an `astral` entry exists
//!   installedCommand?: string;    // …and the command it runs
//!   upToDate: boolean;            // installed and pointing at this Astral's bridge
//!   pathDocumented: boolean;      // configPath comes from the client's current docs (false: best-known location)
//!   error?: string;               // e.g. the config file is not valid JSON
//!   skills: 'unsupported' | 'missing' | 'outdated' | 'installed' | 'conflict';
//!                                 // the astral-testing skill + astral-tester subagent (Claude Code only);
//!                                 // 'conflict': a file of the user's own sits at the skill path
//!   skillsPath?: string;          // the ~/.claude directory they go into
//!   skillsConflicts: string[];    // files that exist without the Astral marker (maybe empty);
//!                                 // only the skill file makes `skills` 'conflict'
//! }
//! interface McpClientChange {
//!   target: McpClientId;
//!   action: 'added' | 'updated' | 'removed' | 'unchanged' | 'absent';
//!   method: 'cli' | 'file';
//!   configPath?: string; backupPath?: string;
//!   before?: unknown; after?: unknown;   // the `astral` entry before/after
//!   cliCommand?: string[];               // what was run, for 'cli'
//!   note?: string;                       // e.g. why the CLI was not used
//! }
//! await invoke<McpClientTarget[]>('devmcp_client_targets');
//! await invoke<McpClientChange>('devmcp_client_install', { target });
//! await invoke<McpClientChange>('devmcp_client_uninstall', { target });
//! // User scope (~/.claude); action 'added' | 'updated' | 'unchanged'; configPath is the
//! // ~/.claude directory, backupPath the first replaced file's backup; `note` names files left alone.
//! await invoke<McpClientChange>('devmcp_client_install_skills', { target });
//! ```
//!
//! ## Where each client keeps its servers (checked 2026-11-02)
//!
//! | client | file | key | source |
//! |---|---|---|---|
//! | Claude Code | `~/.claude.json` (user scope); `claude mcp add --scope user` preferred | `mcpServers` | code.claude.com/docs/en/mcp ("User scope") |
//! | Cursor | `~/.cursor/mcp.json` | `mcpServers` (`type: "stdio"` required) | cursor.com/docs/mcp |
//! | VS Code | `<user dir>/mcp.json`: macOS `~/Library/Application Support/Code/User`, Linux `~/.config/Code/User`, Windows `%APPDATA%\Code\User` | `servers` | code.visualstudio.com/docs/copilot/reference/mcp-configuration + docs/configure/settings |
//! | Devin Desktop (formerly Windsurf) | `~/.config/devin/mcp_config.json` (Windows `%APPDATA%\devin\mcp_config.json`) | `mcpServers` | docs.devin.ai/cli/extensibility/mcp/configuration |
//! | Windsurf (pre-Devin builds) | `~/.codeium/windsurf/mcp_config.json` | `mcpServers` | **assumed**: docs.windsurf.com now redirects to Devin's docs |
//! | GitHub Copilot (JetBrains IDEs) | `~/.config/github-copilot/intellij/mcp.json` (Linux `$XDG_CONFIG_HOME`; Windows `%LOCALAPPDATA%\github-copilot\intellij`, unconfirmed) | `servers` (`type: "stdio"`) | docs.github.com/en/copilot/how-tos/provide-context/use-mcp/extend-copilot-chat-with-mcp |
//! | Claude Desktop | macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\…`, Linux `~/.config/Claude/…` | `mcpServers` | modelcontextprotocol.io/docs/develop/connect-local-servers |
//!
//! ## How a file is changed
//!
//! Only the `astral` key under the servers object is touched. Every other
//! value in the file is carried over **byte for byte** (`RawValue`), top-level
//! key order is kept, and the indentation is the file's own. The new file is
//! written next to the old one and renamed over it; the previous contents are
//! first copied to `<file>.astral-backup`. A file that is not valid JSON (VS
//! Code's `mcp.json` may contain comments) is reported, never overwritten.

// Product names (VS Code, Claude Code, WebKit) are prose here.
#![allow(clippy::doc_markdown)]

use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use serde_json::{json, Value};

use astral_mcp::setup::{fsops, skills};

/// The server name Astral registers under.
pub const SERVER_NAME: &str = "astral";
const BACKUP_SUFFIX: &str = ".astral-backup";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClientId {
    ClaudeCode,
    Cursor,
    Vscode,
    Windsurf,
    DevinDesktop,
    ClaudeDesktop,
    CopilotJetbrains,
}

impl ClientId {
    pub const ALL: [Self; 7] = [Self::ClaudeCode, Self::Cursor, Self::Vscode, Self::Windsurf, Self::DevinDesktop, Self::ClaudeDesktop, Self::CopilotJetbrains];

    fn name(self) -> &'static str {
        match self {
            Self::ClaudeCode => "Claude Code",
            Self::Cursor => "Cursor",
            Self::Vscode => "VS Code",
            Self::Windsurf => "Windsurf",
            Self::DevinDesktop => "Devin Desktop",
            Self::ClaudeDesktop => "Claude Desktop",
            Self::CopilotJetbrains => "GitHub Copilot (JetBrains)",
        }
    }

    fn servers_key(self) -> &'static str {
        match self {
            Self::Vscode | Self::CopilotJetbrains => "servers",
            _ => "mcpServers",
        }
    }

    fn path_documented(self) -> bool {
        !matches!(self, Self::Windsurf)
    }

    /// The `astral` entry this client wants. Fields not named here that a
    /// user added to an existing entry (`args`, `env`) are kept on update.
    #[must_use]
    pub fn entry(self, bridge: &str) -> Value {
        match self {
            // What `claude mcp add` itself writes for a stdio server.
            Self::ClaudeCode => json!({ "type": "stdio", "command": bridge, "args": [], "env": {} }),
            Self::Cursor | Self::Vscode | Self::CopilotJetbrains => json!({ "type": "stdio", "command": bridge }),
            Self::Windsurf | Self::DevinDesktop | Self::ClaudeDesktop => json!({ "command": bridge }),
        }
    }
}

/// The directories a client's paths are built from, injectable for tests.
#[derive(Debug, Clone)]
pub struct Dirs {
    pub home: PathBuf,
    /// `dirs::config_dir()`: macOS `~/Library/Application Support`, Linux
    /// `~/.config`, Windows `%APPDATA%`.
    pub config: PathBuf,
}

impl Dirs {
    #[must_use]
    pub fn current() -> Option<Self> {
        Some(Self { home: dirs::home_dir()?, config: dirs::config_dir()? })
    }
}

/// `(config file, directory whose existence means the client is installed)`.
#[must_use]
pub fn locate(id: ClientId, d: &Dirs) -> (PathBuf, PathBuf) {
    match id {
        ClientId::ClaudeCode => (d.home.join(".claude.json"), d.home.join(".claude")),
        ClientId::Cursor => (d.home.join(".cursor").join("mcp.json"), d.home.join(".cursor")),
        ClientId::Vscode => {
            let user = d.config.join("Code").join("User");
            (user.join("mcp.json"), user)
        }
        ClientId::Windsurf => {
            let dir = d.home.join(".codeium").join("windsurf");
            (dir.join("mcp_config.json"), dir)
        }
        ClientId::DevinDesktop => {
            let dir = if cfg!(windows) { d.config.join("devin") } else { d.home.join(".config").join("devin") };
            (dir.join("mcp_config.json"), dir)
        }
        ClientId::CopilotJetbrains => {
            // Linux: dirs::config_dir() already honours XDG_CONFIG_HOME. Windows
            // (%LOCALAPPDATA%) is unconfirmed: not verified on Windows.
            let base = if cfg!(target_os = "linux") {
                d.config.clone()
            } else if cfg!(windows) {
                d.home.join("AppData").join("Local")
            } else {
                d.home.join(".config")
            };
            let dir = base.join("github-copilot").join("intellij");
            (dir.join("mcp.json"), dir)
        }
        ClientId::ClaudeDesktop => {
            let dir = d.config.join("Claude");
            (dir.join("claude_desktop_config.json"), dir)
        }
    }
}

// ── The pure part: planning a change to a config file's text ────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Added,
    Updated,
    Removed,
    Unchanged,
    Absent,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// The new file contents; `None` when nothing needs writing.
    pub text: Option<String>,
    pub action: Action,
    pub before: Option<Value>,
    pub after: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ConfigError {
    #[error("the file is not valid JSON ({0}); it was left untouched — fix or remove it, then try again")]
    InvalidJson(String),
    #[error("the file's top level is not a JSON object; it was left untouched")]
    NotAnObject,
    #[error("`{0}` in the file is not a JSON object; it was left untouched")]
    ServersNotAnObject(String),
}

type Obj = IndexMap<String, Box<RawValue>>;

fn parse_obj(text: &str) -> Result<Obj, ConfigError> {
    let v: Value = serde_json::from_str(text).map_err(|e| ConfigError::InvalidJson(e.to_string()))?;
    if !v.is_object() {
        return Err(ConfigError::NotAnObject);
    }
    serde_json::from_str(text).map_err(|e| ConfigError::InvalidJson(e.to_string()))
}

/// The file's indent unit: the leading whitespace of its first indented line.
fn detect_indent(text: &str) -> String {
    text.lines()
        .skip(1)
        .find_map(|l| {
            let ws: String = l.chars().take_while(|c| *c == ' ' || *c == '\t').collect();
            (!ws.is_empty() && ws.len() < l.len()).then_some(ws)
        })
        .map_or_else(|| "  ".to_owned(), |ws| if ws.starts_with('\t') { "\t".to_owned() } else { ws })
}

/// A value to write: either carried over verbatim or a nested object we rebuild.
enum Frag<'a> {
    Raw(&'a str),
    Owned(String),
    Object(Vec<(String, Frag<'a>)>),
}

fn write_frag(out: &mut String, frag: &Frag<'_>, depth: usize, indent: &str) {
    match frag {
        Frag::Raw(s) => out.push_str(s),
        Frag::Owned(s) => out.push_str(s),
        Frag::Object(entries) if entries.is_empty() => out.push_str("{}"),
        Frag::Object(entries) => {
            out.push_str("{\n");
            for (i, (k, v)) in entries.iter().enumerate() {
                out.push_str(&indent.repeat(depth + 1));
                out.push_str(&serde_json::to_string(k).unwrap_or_else(|_| "\"\"".into()));
                out.push_str(": ");
                write_frag(out, v, depth + 1, indent);
                if i + 1 < entries.len() {
                    out.push(',');
                }
                out.push('\n');
            }
            out.push_str(&indent.repeat(depth));
            out.push('}');
        }
    }
}

/// An entry's keys in the order every client's docs write them
/// (`type`, `command`, `args`, `env`), then the rest. `Value` sorts its keys.
fn conventional_order(value: &Value) -> IndexMap<&str, &Value> {
    const FIRST: [&str; 4] = ["type", "command", "args", "env"];
    let mut out = IndexMap::new();
    if let Some(obj) = value.as_object() {
        for k in FIRST {
            if let Some(v) = obj.get(k) {
                out.insert(k, v);
            }
        }
        for (k, v) in obj {
            out.entry(k.as_str()).or_insert(v);
        }
    }
    out
}

/// `value` pretty-printed in the file's style, ready to sit at `depth`.
fn pretty_at(value: &Value, depth: usize, indent: &str) -> String {
    let mut buf = Vec::new();
    let fmt = serde_json::ser::PrettyFormatter::with_indent(indent.as_bytes());
    let mut ser = serde_json::Serializer::with_formatter(&mut buf, fmt);
    let written = if value.is_object() { conventional_order(value).serialize(&mut ser) } else { value.serialize(&mut ser) };
    if written.is_err() {
        return value.to_string();
    }
    let s = String::from_utf8(buf).unwrap_or_else(|_| value.to_string());
    s.replace('\n', &format!("\n{}", indent.repeat(depth)))
}

fn render(top: &Obj, servers_key: &str, servers: &Obj, replaced: Option<(&str, &str)>, indent: &str, trailing_newline: bool) -> String {
    let server_frags: Vec<(String, Frag<'_>)> = servers
        .iter()
        .map(|(k, v)| match &replaced {
            Some((name, text)) if k == name => (k.clone(), Frag::Owned((*text).to_owned())),
            _ => (k.clone(), Frag::Raw(v.get())),
        })
        .collect();
    let mut top_frags: Vec<(String, Frag<'_>)> = Vec::with_capacity(top.len() + 1);
    let mut placed = false;
    for (k, v) in top {
        if k == servers_key {
            top_frags.push((k.clone(), Frag::Object(Vec::new())));
            placed = true;
        } else {
            top_frags.push((k.clone(), Frag::Raw(v.get())));
        }
    }
    if !placed {
        top_frags.push((servers_key.to_owned(), Frag::Object(Vec::new())));
    }
    if let Some(slot) = top_frags.iter_mut().find(|(k, _)| k == servers_key) {
        slot.1 = Frag::Object(server_frags);
    }
    let mut out = String::new();
    write_frag(&mut out, &Frag::Object(top_frags), 0, indent);
    if trailing_newline {
        out.push('\n');
    }
    out
}

struct Parsed {
    top: Obj,
    servers: Obj,
    indent: String,
    trailing_newline: bool,
}

fn parse(original: Option<&str>, servers_key: &str) -> Result<Parsed, ConfigError> {
    let text = original.unwrap_or("");
    let (top, indent, trailing_newline) = if text.trim().is_empty() {
        (Obj::new(), "  ".to_owned(), true)
    } else {
        (parse_obj(text)?, detect_indent(text), text.ends_with('\n'))
    };
    let servers = match top.get(servers_key) {
        None => Obj::new(),
        Some(raw) => {
            let v: Value = serde_json::from_str(raw.get()).map_err(|e| ConfigError::InvalidJson(e.to_string()))?;
            if !v.is_object() {
                return Err(ConfigError::ServersNotAnObject(servers_key.to_owned()));
            }
            serde_json::from_str(raw.get()).map_err(|e| ConfigError::InvalidJson(e.to_string()))?
        }
    };
    Ok(Parsed { top, servers, indent, trailing_newline })
}

fn entry_value(servers: &Obj) -> Option<Value> {
    servers.get(SERVER_NAME).and_then(|r| serde_json::from_str(r.get()).ok())
}

/// Plan adding/updating the `astral` entry. An existing entry keeps any
/// field `desired` does not name; the ones it names are overwritten.
///
/// # Errors
///
/// The text is not JSON, not an object, or its servers value is not an object.
pub fn plan_install(original: Option<&str>, servers_key: &str, desired: &Value) -> Result<Plan, ConfigError> {
    let mut p = parse(original, servers_key)?;
    let before = entry_value(&p.servers);
    let after = match (&before, desired) {
        (Some(Value::Object(old)), Value::Object(want)) => {
            let mut merged = old.clone();
            for (k, v) in want {
                merged.insert(k.clone(), v.clone());
            }
            Value::Object(merged)
        }
        _ => desired.clone(),
    };
    if before.as_ref() == Some(&after) {
        return Ok(Plan { text: None, action: Action::Unchanged, before, after: Some(after) });
    }
    let action = if before.is_some() { Action::Updated } else { Action::Added };
    let placeholder = RawValue::from_string("null".to_owned()).map_err(|e| ConfigError::InvalidJson(e.to_string()))?;
    if !p.servers.contains_key(SERVER_NAME) {
        p.servers.insert(SERVER_NAME.to_owned(), placeholder);
    }
    let entry_text = pretty_at(&after, 2, &p.indent);
    let text = render(&p.top, servers_key, &p.servers, Some((SERVER_NAME, entry_text.as_str())), &p.indent, p.trailing_newline);
    Ok(Plan { text: Some(text), action, before, after: Some(after) })
}

/// Plan removing the `astral` entry (and nothing else).
///
/// # Errors
///
/// As [`plan_install`].
pub fn plan_uninstall(original: Option<&str>, servers_key: &str) -> Result<Plan, ConfigError> {
    if original.is_none_or(|t| t.trim().is_empty()) {
        return Ok(Plan { text: None, action: Action::Absent, before: None, after: None });
    }
    let mut p = parse(original, servers_key)?;
    let before = entry_value(&p.servers);
    if p.servers.shift_remove(SERVER_NAME).is_none() {
        return Ok(Plan { text: None, action: Action::Absent, before: None, after: None });
    }
    let text = render(&p.top, servers_key, &p.servers, None, &p.indent, p.trailing_newline);
    Ok(Plan { text: Some(text), action: Action::Removed, before, after: None })
}

// ── Files ────────────────────────────────────────────────────────────────────

fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().map(std::ffi::OsStr::to_os_string).unwrap_or_default();
    name.push(BACKUP_SUFFIX);
    path.with_file_name(name)
}

/// Back up `path` (if it exists) and replace it atomically with `text`.
/// Returns the backup's path.
///
/// # Errors
///
/// Any I/O failure; the original is untouched unless the final rename succeeded.
pub fn write_atomically(path: &Path, text: &str) -> Result<Option<PathBuf>, String> {
    use std::io::Write as _;
    let dir = path.parent().ok_or("the config path has no directory")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let backup = if path.exists() {
        let b = backup_path(path);
        std::fs::copy(path, &b).map_err(|e| format!("could not back up {}: {e}", path.display()))?;
        Some(b)
    } else {
        None
    };
    let tmp = path.with_file_name(format!(
        ".{}.astral-tmp-{}",
        path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        std::process::id()
    ));
    let result = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        drop(f);
        if let Ok(meta) = std::fs::metadata(path) {
            std::fs::set_permissions(&tmp, meta.permissions())?;
        }
        std::fs::rename(&tmp, path)
    })();
    if let Err(e) = result {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("could not write {}: {e}", path.display()));
    }
    Ok(backup)
}

fn read_optional(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(Some(t)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("could not read {}: {e}", path.display())),
    }
}

// ── The `claude` CLI ─────────────────────────────────────────────────────────

/// The `claude` executable, if installed. A GUI app on macOS inherits a bare
/// `PATH`, so the usual install locations are searched as well.
fn find_claude_cli(home: &Path) -> Option<PathBuf> {
    let exe = if cfg!(windows) { "claude.exe" } else { "claude" };
    let mut candidates: Vec<PathBuf> =
        std::env::var_os("PATH").map(|p| std::env::split_paths(&p).map(|d| d.join(exe)).collect()).unwrap_or_default();
    for extra in [".claude/local", ".local/bin", ".npm-global/bin", ".bun/bin", ".volta/bin"] {
        candidates.push(home.join(extra).join(exe));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin").join(exe));
    candidates.push(PathBuf::from("/usr/local/bin").join(exe));
    candidates.into_iter().find(|p| p.is_file())
}

async fn run_claude(cli: &Path, args: &[String]) -> Result<String, String> {
    let mut path = vec![cli.parent().map(Path::to_path_buf).unwrap_or_default()];
    if let Some(p) = std::env::var_os("PATH") {
        path.extend(std::env::split_paths(&p));
    }
    path.push(PathBuf::from("/opt/homebrew/bin"));
    path.push(PathBuf::from("/usr/local/bin"));
    let joined = std::env::join_paths(path).map_err(|e| e.to_string())?;
    let child = tokio::process::Command::new(cli)
        .args(args)
        .env("PATH", joined)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(std::time::Duration::from_secs(30), child)
        .await
        .map_err(|_| "`claude` did not finish within 30 s".to_owned())?
        .map_err(|e| format!("could not run `claude`: {e}"))?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)).trim().to_owned();
    if out.status.success() {
        Ok(text)
    } else {
        Err(format!("`claude {}` failed: {}", args.join(" "), text.chars().take(400).collect::<String>()))
    }
}

// ── Targets, install, uninstall ──────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Method {
    Cli,
    File,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // independent facts the settings UI shows
pub struct ClientTarget {
    pub id: ClientId,
    pub name: &'static str,
    pub detected: bool,
    pub method: Method,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cli_path: Option<String>,
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed_command: Option<String>,
    pub up_to_date: bool,
    pub path_documented: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub skills: SkillsState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skills_path: Option<String>,
    /// Absolute paths of the skill/subagent files that exist without the
    /// Astral marker (always present, possibly empty). Only the skill file
    /// makes `skills` a `conflict`; a subagent file alone is listed here.
    pub skills_conflicts: Vec<String>,
}

/// Whether Astral's skill and subagent are installed for a client.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SkillsState {
    /// The client has no skills (only Claude Code does).
    Unsupported,
    Missing,
    Outdated,
    Installed,
    /// A file that is not Astral's sits at the skill path.
    Conflict,
}

impl From<astral_mcp::setup::skills::State> for SkillsState {
    fn from(s: astral_mcp::setup::skills::State) -> Self {
        use astral_mcp::setup::skills::State;
        match s {
            State::Missing => Self::Missing,
            State::Outdated => Self::Outdated,
            State::Installed => Self::Installed,
            State::Conflict => Self::Conflict,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientChange {
    pub target: ClientId,
    pub action: Action,
    pub method: Method,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub after: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cli_command: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// What a client's config says about `astral` right now.
fn inspect(id: ClientId, d: &Dirs, bridge: Option<&str>) -> ClientTarget {
    let (file, marker) = locate(id, d);
    let cli = (id == ClientId::ClaudeCode).then(|| find_claude_cli(&d.home)).flatten();
    let detected = marker.is_dir() || file.is_file() || cli.is_some();
    let mut t = ClientTarget {
        id,
        name: id.name(),
        detected,
        method: if cli.is_some() { Method::Cli } else { Method::File },
        config_path: Some(file.display().to_string()),
        cli_path: cli.map(|p| p.display().to_string()),
        installed: false,
        installed_command: None,
        up_to_date: false,
        path_documented: id.path_documented(),
        error: None,
        skills: SkillsState::Unsupported,
        skills_path: None,
        skills_conflicts: Vec::new(),
    };
    if id == ClientId::ClaudeCode {
        let dir = skills::claude_dir(&d.home);
        let files = skills::status(&dir);
        t.skills = skills::overall(&files).into();
        t.skills_conflicts = skills::conflicts(&files).iter().map(|p| p.display().to_string()).collect();
        t.skills_path = Some(dir.display().to_string());
    }
    match read_optional(&file).and_then(|o| parse(o.as_deref(), id.servers_key()).map_err(|e| e.to_string())) {
        Ok(p) => {
            if let Some(entry) = entry_value(&p.servers) {
                t.installed = true;
                t.installed_command = entry.get("command").and_then(Value::as_str).map(str::to_owned);
                t.up_to_date = bridge.is_some() && t.installed_command.as_deref() == bridge;
            }
        }
        Err(e) => t.error = Some(e),
    }
    t
}

fn file_change(id: ClientId, file: &Path, plan: Plan, note: Option<String>) -> Result<ClientChange, String> {
    let backup = match &plan.text {
        Some(text) => write_atomically(file, text)?,
        None => None,
    };
    Ok(ClientChange {
        target: id,
        action: plan.action,
        method: Method::File,
        config_path: Some(file.display().to_string()),
        backup_path: backup.map(|b| b.display().to_string()),
        before: plan.before,
        after: plan.after,
        cli_command: None,
        note,
    })
}

/// Install (`install == true`) or remove the `astral` entry for one client.
///
/// # Errors
///
/// No bridge to point at (install), the client not detected, a config file
/// that is not valid JSON, or the write failing.
pub async fn change(id: ClientId, d: &Dirs, bridge: Option<&str>, install: bool) -> Result<ClientChange, String> {
    let target = inspect(id, d, bridge);
    if !target.detected {
        return Err(format!("{} does not appear to be installed on this machine", id.name()));
    }
    if let Some(e) = &target.error {
        return Err(format!("{}: {e}", target.config_path.as_deref().unwrap_or("config")));
    }
    let bridge = if install {
        Some(bridge.ok_or("the astral-mcp bridge was not found next to Astral, so there is nothing to point the client at")?)
    } else {
        None
    };
    let (file, _) = locate(id, d);

    let mut note = None;
    if let (Some(cli), ClientId::ClaudeCode) = (&target.cli_path, id) {
        let cli = PathBuf::from(cli);
        let before = read_optional(&file)?.and_then(|t| parse(Some(&t), id.servers_key()).ok()).and_then(|p| entry_value(&p.servers));
        let (action, runs): (Action, Vec<Vec<String>>) = match (install, &before, bridge) {
            (true, _, _) if target.up_to_date => (Action::Unchanged, vec![]),
            (true, Some(_), Some(b)) => (Action::Updated, vec![remove_args(), add_args(b)]),
            (true, None, Some(b)) => (Action::Added, vec![add_args(b)]),
            (false, Some(_), _) => (Action::Removed, vec![remove_args()]),
            _ => (Action::Absent, vec![]),
        };
        let mut failed = None;
        for args in &runs {
            if let Err(e) = run_claude(&cli, args).await {
                failed = Some(e);
                break;
            }
        }
        match failed {
            None => {
                let after = read_optional(&file)?.and_then(|t| parse(Some(&t), id.servers_key()).ok()).and_then(|p| entry_value(&p.servers));
                return Ok(ClientChange {
                    target: id,
                    action,
                    method: Method::Cli,
                    config_path: Some(file.display().to_string()),
                    backup_path: None,
                    before,
                    after,
                    cli_command: runs.last().map(|a| std::iter::once(cli.display().to_string()).chain(a.iter().cloned()).collect()),
                    note: None,
                });
            }
            Some(e) => {
                tracing::warn!(error = %e, "devmcp: the claude CLI failed; editing ~/.claude.json instead");
                note = Some(format!("{e} — edited the file instead"));
            }
        }
    }

    let original = read_optional(&file)?;
    let plan = match bridge {
        Some(b) => plan_install(original.as_deref(), id.servers_key(), &id.entry(b)),
        None => plan_uninstall(original.as_deref(), id.servers_key()),
    }
    .map_err(|e| format!("{}: {e}", file.display()))?;
    file_change(id, &file, plan, note)
}

/// Install or refresh the Astral skill and subagent in Claude Code's user
/// scope (`<home>/.claude`). Files that are not Astral's are left alone.
///
/// # Errors
///
/// A client without skills, a write failure, or the skill file being the
/// user's own (then nothing is installed, the subagent included). A subagent
/// file that is the user's own is left alone and named in `note`.
pub fn install_skills(id: ClientId, d: &Dirs, stamp: &str) -> Result<ClientChange, String> {
    use astral_mcp::setup::skills::Action as A;
    if id != ClientId::ClaudeCode {
        return Err(format!("{} has no skills; only Claude Code does", id.name()));
    }
    let dir = skills::claude_dir(&d.home);
    let changes = skills::install(&dir, false, stamp).map_err(|e| e.to_string())?;
    // A conflict on the skill file is an Err above; here only the subagent can be skipped.
    let skipped: Vec<String> = changes.iter().filter(|c| c.action == A::Skipped).map(|c| c.path.display().to_string()).collect();
    let created = changes.iter().any(|c| c.action == A::Created);
    let updated = changes.iter().any(|c| c.action == A::Updated);
    Ok(ClientChange {
        target: id,
        action: if updated {
            Action::Updated
        } else if created {
            Action::Added
        } else {
            Action::Unchanged
        },
        method: Method::File,
        config_path: Some(dir.display().to_string()),
        backup_path: changes.iter().find_map(|c| c.backup.as_ref()).map(|b| b.display().to_string()),
        before: None,
        after: None,
        cli_command: None,
        note: (!skipped.is_empty()).then(|| format!("Left alone, not managed by Astral: {}", skipped.join(", "))),
    })
}

fn add_args(bridge: &str) -> Vec<String> {
    ["mcp", "add", "--scope", "user", SERVER_NAME, "--", bridge].iter().map(|s| (*s).to_owned()).collect()
}

fn remove_args() -> Vec<String> {
    ["mcp", "remove", "--scope", "user", SERVER_NAME].iter().map(|s| (*s).to_owned()).collect()
}

/// Every supported client and its current state.
#[must_use]
pub fn targets(d: &Dirs, bridge: Option<&str>) -> Vec<ClientTarget> {
    ClientId::ALL.iter().map(|id| inspect(*id, d, bridge)).collect()
}

// ── Commands (main window only) ──────────────────────────────────────────────

fn dirs_or_err() -> Result<Dirs, String> {
    Dirs::current().ok_or_else(|| "cannot find the home directory".to_owned())
}

fn bridge_string() -> Result<Option<String>, String> {
    let resolved = super::resolve_bridge();
    if let Some(w) = &resolved.warning {
        if resolved.blocking {
            return Err(w.clone());
        }
    }
    Ok(resolved.path.map(|p| p.display().to_string()))
}

/// Which MCP clients are on this machine, where their configs are, and
/// whether Astral is in them.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
#[allow(clippy::unused_async)] // async so Tauri runs the file reads off the main thread
pub async fn devmcp_client_targets(webview: tauri::Webview) -> Result<Vec<ClientTarget>, String> {
    super::main_only(&webview)?;
    let d = dirs_or_err()?;
    let bridge = super::resolve_bridge().path.map(|p| p.display().to_string());
    Ok(targets(&d, bridge.as_deref()))
}

/// Add Astral to one client's MCP config (user button only).
///
/// # Errors
///
/// See [`change`].
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn devmcp_client_install(webview: tauri::Webview, target: ClientId) -> Result<ClientChange, String> {
    super::main_only(&webview)?;
    let d = dirs_or_err()?;
    let bridge = bridge_string()?;
    let out = change(target, &d, bridge.as_deref(), true).await;
    tracing::info!(client = ?target, result = ?out.as_ref().map(|c| c.action), "devmcp: client install");
    out
}

/// Install the Astral skill and subagent into Claude Code's user scope
/// (`~/.claude`; user button only).
///
/// # Errors
///
/// See [`install_skills`].
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
#[allow(clippy::unused_async)] // async so Tauri runs the file writes off the main thread
pub async fn devmcp_client_install_skills(webview: tauri::Webview, target: ClientId) -> Result<ClientChange, String> {
    super::main_only(&webview)?;
    let d = dirs_or_err()?;
    let out = install_skills(target, &d, &fsops::timestamp(std::time::SystemTime::now()));
    tracing::info!(client = ?target, result = ?out.as_ref().map(|c| c.action), "devmcp: client skills install");
    out
}

/// Remove Astral from one client's MCP config (user button only).
///
/// # Errors
///
/// See [`change`].
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn devmcp_client_uninstall(webview: tauri::Webview, target: ClientId) -> Result<ClientChange, String> {
    super::main_only(&webview)?;
    let d = dirs_or_err()?;
    let out = change(target, &d, None, false).await;
    tracing::info!(client = ?target, result = ?out.as_ref().map(|c| c.action), "devmcp: client uninstall");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const BRIDGE: &str = "/Applications/Astral.app/Contents/MacOS/astral-mcp";

    fn entry() -> Value {
        ClientId::Cursor.entry(BRIDGE)
    }

    #[test]
    fn a_missing_or_empty_file_gets_a_fresh_object() {
        for original in [None, Some(""), Some("  \n")] {
            let plan = plan_install(original, "mcpServers", &entry()).unwrap();
            assert_eq!(plan.action, Action::Added);
            let text = plan.text.unwrap();
            let v: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(v, json!({ "mcpServers": { "astral": { "type": "stdio", "command": BRIDGE } } }));
            assert!(text.ends_with("}\n"));
            assert_eq!(text, "{\n  \"mcpServers\": {\n    \"astral\": {\n      \"type\": \"stdio\",\n      \"command\": \"/Applications/Astral.app/Contents/MacOS/astral-mcp\"\n    }\n  }\n}\n");
        }
    }

    const EXISTING: &str = r#"{
    "theme": "dark",
    "mcpServers": {
        "github": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"],   "env": {"TOKEN": "x"}},
        "other": {
            "url": "https://mcp.example.com/mcp"
        }
    },
    "numbers": [1,2,   3],
    "zeta": {"keep":   "spacing"}
}"#;

    #[test]
    fn other_servers_and_keys_are_kept_byte_for_byte_and_in_order() {
        let plan = plan_install(Some(EXISTING), "mcpServers", &entry()).unwrap();
        assert_eq!(plan.action, Action::Added);
        let text = plan.text.unwrap();
        // Verbatim survivors, including their odd spacing.
        assert!(text.contains(r#""github": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"],   "env": {"TOKEN": "x"}}"#), "{text}");
        assert!(text.contains("\"other\": {\n            \"url\": \"https://mcp.example.com/mcp\"\n        }"), "{text}");
        assert!(text.contains(r#""numbers": [1,2,   3]"#));
        assert!(text.contains(r#""zeta": {"keep":   "spacing"}"#));
        // Key order kept; the new entry appended last; the file's 4-space indent used.
        let order: Vec<usize> = ["\"theme\"", "\"mcpServers\"", "\"numbers\"", "\"zeta\""].iter().map(|k| text.find(k).unwrap()).collect();
        assert!(order.windows(2).all(|w| w[0] < w[1]), "{text}");
        assert!(text.find("\"other\"").unwrap() < text.find("\"astral\"").unwrap());
        assert!(text.contains("\n        \"astral\": {\n            \"type\": \"stdio\","), "{text}");
        assert!(!text.ends_with('\n'), "no trailing newline was there, none is added");
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["mcpServers"]["astral"]["command"], BRIDGE);
        assert_eq!(v["mcpServers"]["github"]["env"]["TOKEN"], "x");
        assert_eq!(v["theme"], "dark");
    }

    #[test]
    fn installing_twice_is_unchanged_and_writes_nothing() {
        let first = plan_install(Some(EXISTING), "mcpServers", &entry()).unwrap().text.unwrap();
        let second = plan_install(Some(&first), "mcpServers", &entry()).unwrap();
        assert_eq!(second.action, Action::Unchanged);
        assert_eq!(second.text, None);
    }

    #[test]
    fn a_stale_path_is_updated_keeping_the_users_extra_fields() {
        let stale = r#"{"mcpServers":{"astral":{"command":"/old/astral-mcp","args":["--dir","/tmp/x"]},"b":{"command":"b"}}}"#;
        let plan = plan_install(Some(stale), "mcpServers", &entry()).unwrap();
        assert_eq!(plan.action, Action::Updated);
        assert_eq!(plan.before, Some(json!({"command": "/old/astral-mcp", "args": ["--dir", "/tmp/x"]})));
        let v: Value = serde_json::from_str(&plan.text.unwrap()).unwrap();
        assert_eq!(v["mcpServers"]["astral"], json!({"command": BRIDGE, "args": ["--dir", "/tmp/x"], "type": "stdio"}));
        assert_eq!(v["mcpServers"]["b"], json!({"command": "b"}));
        let keys: Vec<&String> = v["mcpServers"].as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 2);
    }

    #[test]
    fn invalid_files_are_refused_not_overwritten() {
        for bad in ["{not json", "// comment\n{}", "{\"servers\": {},}", "[1,2]", "\"str\"", "{\"mcpServers\": [1]}", "{\"mcpServers\": null}"] {
            assert!(plan_install(Some(bad), "mcpServers", &entry()).is_err(), "{bad} must be refused");
        }
        assert_eq!(plan_install(Some("[]"), "mcpServers", &entry()), Err(ConfigError::NotAnObject));
        assert_eq!(
            plan_install(Some(r#"{"mcpServers": "x"}"#), "mcpServers", &entry()),
            Err(ConfigError::ServersNotAnObject("mcpServers".into()))
        );
    }

    #[test]
    fn uninstall_removes_only_astral() {
        let installed = plan_install(Some(EXISTING), "mcpServers", &entry()).unwrap().text.unwrap();
        let plan = plan_uninstall(Some(&installed), "mcpServers").unwrap();
        assert_eq!(plan.action, Action::Removed);
        assert_eq!(plan.before.unwrap()["command"], BRIDGE);
        let text = plan.text.unwrap();
        let v: Value = serde_json::from_str(&text).unwrap();
        let orig: Value = serde_json::from_str(EXISTING).unwrap();
        assert_eq!(v, orig, "uninstall restores the original document");
        assert!(text.contains(r#""numbers": [1,2,   3]"#));
        // The last server removed leaves an empty object, not a missing key.
        let only = r#"{"mcpServers": {"astral": {"command": "x"}}}"#;
        let v: Value = serde_json::from_str(&plan_uninstall(Some(only), "mcpServers").unwrap().text.unwrap()).unwrap();
        assert_eq!(v, json!({"mcpServers": {}}));
    }

    #[test]
    fn uninstall_of_nothing_is_absent() {
        assert_eq!(plan_uninstall(None, "mcpServers").unwrap().action, Action::Absent);
        assert_eq!(plan_uninstall(Some(EXISTING), "mcpServers").unwrap().action, Action::Absent);
        assert_eq!(plan_uninstall(Some(EXISTING), "mcpServers").unwrap().text, None);
        assert!(plan_uninstall(Some("{oops"), "mcpServers").is_err());
    }

    #[test]
    fn vscode_uses_the_servers_key_and_keeps_inputs() {
        let original = "{\n\t\"inputs\": [],\n\t\"servers\": {}\n}\n";
        let plan = plan_install(Some(original), ClientId::Vscode.servers_key(), &ClientId::Vscode.entry(BRIDGE)).unwrap();
        let text = plan.text.unwrap();
        assert!(text.starts_with("{\n\t\"inputs\": [],\n\t\"servers\": {\n\t\t\"astral\": {\n\t\t\t\"type\": \"stdio\""), "{text}");
        assert!(text.ends_with("}\n"));
    }

    #[test]
    fn entries_match_each_clients_documented_shape() {
        assert_eq!(ClientId::ClaudeCode.entry("/b"), json!({"type": "stdio", "command": "/b", "args": [], "env": {}}));
        assert_eq!(ClientId::Cursor.entry("/b"), json!({"type": "stdio", "command": "/b"}));
        assert_eq!(ClientId::Vscode.entry("/b"), json!({"type": "stdio", "command": "/b"}));
        assert_eq!(ClientId::ClaudeDesktop.entry("/b"), json!({"command": "/b"}));
        assert_eq!(serde_json::to_value(ClientId::ALL).unwrap(), json!(["claudeCode", "cursor", "vscode", "windsurf", "devinDesktop", "claudeDesktop", "copilotJetbrains"]));
    }

    fn scratch(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("astral-clients-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn writes_are_atomic_and_back_up_the_original() {
        let d = scratch("write");
        let f = d.join("mcp.json");
        assert_eq!(write_atomically(&f, "{}\n").unwrap(), None, "no original, no backup");
        std::fs::write(&f, "{\"a\": 1}").unwrap();
        let backup = write_atomically(&f, "{\"b\": 2}").unwrap().unwrap();
        assert_eq!(backup, d.join("mcp.json.astral-backup"));
        assert_eq!(std::fs::read_to_string(&backup).unwrap(), "{\"a\": 1}");
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "{\"b\": 2}");
        let leftovers: Vec<_> = std::fs::read_dir(&d).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains("astral-tmp")).collect();
        assert!(leftovers.is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[tokio::test]
    async fn end_to_end_on_fixture_dirs() {
        let root = scratch("e2e");
        let d = Dirs { home: root.join("home"), config: root.join("config") };
        std::fs::create_dir_all(d.home.join(".cursor")).unwrap();
        std::fs::write(d.home.join(".cursor/mcp.json"), EXISTING).unwrap();
        std::fs::create_dir_all(d.config.join("Claude")).unwrap();

        let t = targets(&d, Some(BRIDGE));
        let cursor = t.iter().find(|t| t.id == ClientId::Cursor).unwrap();
        assert!(cursor.detected && !cursor.installed && cursor.method == Method::File);
        assert!(!t.iter().find(|t| t.id == ClientId::Windsurf).unwrap().detected);

        let c = change(ClientId::Cursor, &d, Some(BRIDGE), true).await.unwrap();
        assert_eq!(c.action, Action::Added);
        assert_eq!(std::fs::read_to_string(c.backup_path.unwrap()).unwrap(), EXISTING);
        let t = targets(&d, Some(BRIDGE));
        assert!(t.iter().find(|t| t.id == ClientId::Cursor).unwrap().up_to_date);
        assert!(!targets(&d, Some("/elsewhere/astral-mcp")).iter().find(|t| t.id == ClientId::Cursor).unwrap().up_to_date, "a moved app is stale");

        // Claude Desktop: dir exists, file does not — created.
        let c = change(ClientId::ClaudeDesktop, &d, Some(BRIDGE), true).await.unwrap();
        assert_eq!(c.action, Action::Added);
        assert!(c.backup_path.is_none());

        // An undetected client is refused; an invalid file is reported and untouched.
        assert!(change(ClientId::Windsurf, &d, Some(BRIDGE), true).await.is_err());
        std::fs::create_dir_all(d.config.join("Code/User")).unwrap();
        std::fs::write(d.config.join("Code/User/mcp.json"), "{ // jsonc\n}").unwrap();
        let err = change(ClientId::Vscode, &d, Some(BRIDGE), true).await.unwrap_err();
        assert!(err.contains("not valid JSON"), "{err}");
        assert_eq!(std::fs::read_to_string(d.config.join("Code/User/mcp.json")).unwrap(), "{ // jsonc\n}");
        assert!(targets(&d, Some(BRIDGE)).iter().find(|t| t.id == ClientId::Vscode).unwrap().error.is_some());

        // Install without a bridge is refused; uninstall restores the original.
        assert!(change(ClientId::Cursor, &d, None, true).await.is_err());
        let c = change(ClientId::Cursor, &d, None, false).await.unwrap();
        assert_eq!(c.action, Action::Removed);
        let back: Value = serde_json::from_str(&std::fs::read_to_string(d.home.join(".cursor/mcp.json")).unwrap()).unwrap();
        assert_eq!(back, serde_json::from_str::<Value>(EXISTING).unwrap());
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn skills_install_once_and_report_their_state() {
        let tmp = tempfile::tempdir().unwrap();
        let d = Dirs { home: tmp.path().join("home"), config: tmp.path().join("cfg") };
        let state = |d: &Dirs| targets(d, None).into_iter().find(|t| t.id == ClientId::ClaudeCode).unwrap();
        assert_eq!(state(&d).skills, SkillsState::Missing);
        assert!(targets(&d, None).iter().filter(|t| t.id != ClientId::ClaudeCode).all(|t| t.skills == SkillsState::Unsupported && t.skills_path.is_none()));
        assert_eq!(install_skills(ClientId::ClaudeCode, &d, "S").unwrap().action, Action::Added);
        assert_eq!(state(&d).skills, SkillsState::Installed);
        assert_eq!(install_skills(ClientId::ClaudeCode, &d, "S").unwrap().action, Action::Unchanged);
        assert!(install_skills(ClientId::Cursor, &d, "S").is_err());
        assert!(state(&d).skills_conflicts.is_empty());
        // A user's own subagent: the skill state is unaffected, the path is listed,
        // and an install still succeeds with a note.
        // Joined one component at a time, as the product reports it (#34).
        let agent = d.home.join(".claude").join("agents").join("astral-tester.md");
        let skill = d.home.join(".claude").join("skills").join("astral-testing").join("SKILL.md");
        std::fs::write(&agent, "mine").unwrap();
        assert_eq!(state(&d).skills, SkillsState::Installed);
        assert_eq!(state(&d).skills_conflicts, vec![agent.display().to_string()]);
        std::fs::write(&skill, format!("---\nname: x\n---\n{}\nold\n", skills::MARKER)).unwrap();
        assert_eq!(state(&d).skills, SkillsState::Outdated);
        let c = install_skills(ClientId::ClaudeCode, &d, "S").unwrap();
        assert_eq!(c.action, Action::Updated);
        assert!(c.backup_path.as_deref().is_some_and(|b| b.contains(".astral-backups")) && c.note.is_some());
        assert_eq!(std::fs::read_to_string(&agent).unwrap(), "mine");
        // A user's own skill: conflict, nothing installed, an Err naming the path.
        std::fs::remove_file(&agent).unwrap();
        std::fs::write(&skill, "mine").unwrap();
        let t = state(&d);
        assert_eq!(t.skills, SkillsState::Conflict);
        assert_eq!(t.skills_conflicts, vec![skill.display().to_string()]);
        let e = install_skills(ClientId::ClaudeCode, &d, "S").unwrap_err();
        assert!(e.contains("SKILL.md"), "{e}");
        assert!(!agent.exists());
        assert_eq!(std::fs::read_to_string(&skill).unwrap(), "mine");
        let json = serde_json::to_value(state(&d)).unwrap();
        assert_eq!(json["skills"], "conflict");
        assert_eq!(json["skillsConflicts"], serde_json::json!([skill.display().to_string()]));
        let other = serde_json::to_value(targets(&d, None).into_iter().find(|t| t.id == ClientId::Cursor).unwrap()).unwrap();
        assert_eq!(other["skillsConflicts"], serde_json::json!([]));
    }
}
