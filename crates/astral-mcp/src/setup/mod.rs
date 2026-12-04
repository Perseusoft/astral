//! `astral-mcp setup`: register Astral's MCP server with a coding agent.
//!
//! ```text
//! astral-mcp setup --client cursor --global
//! astral-mcp setup --client codex --project . --dry-run
//! astral-mcp setup --client all-detected --print
//! astral-mcp setup --client codex --project . --instructions
//! ```
//!
//! | module | what |
//! |---|---|
//! | [`clients`] | each client's config location, format and source |
//! | [`jsonmerge`] | merging into `mcpServers` / `servers` JSON, order and bytes preserved |
//! | [`tomlmerge`] | merging into Codex's `config.toml`, comments preserved |
//! | [`instructions`] | the managed Astral section of `AGENTS.md` / `GEMINI.md` |
//! | [`registry`] | where Astral installed its files, and refreshing them on a new version (#167) |
//! | [`skills`] | the Astral skill and subagent for Claude Code (`--skills`) |
//! | [`fsops`] | reading, backup, atomic write, the redacted `--dry-run` diff |
//!
//! It only ever writes the path of the `astral-mcp` binary: no tokens, no
//! secrets (the bridge authenticates to Astral with a per-user socket token
//! it reads at run time, see `transport.rs`).

pub mod clients;
pub mod fsops;
pub mod instructions;
pub mod jsonmerge;
pub mod registry;
pub mod skills;
pub mod tomlmerge;

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use clients::{Client, Format, Target};
use jsonmerge::Outcome;

pub const HELP: &str = "astral-mcp setup — add Astral's MCP server to a coding agent's config.

Usage: astral-mcp setup --client <name>[,<name>…] [--project [DIR] | --global] [--print] [--dry-run] [--instructions] [--skills] [--binary PATH]

Clients: claude-code, codex, vscode (VS Code / GitHub Copilot agent mode), cursor, windsurf,
         antigravity, jetbrains (AI Assistant), copilot-jetbrains (GitHub Copilot
         in JetBrains IDEs), gemini-cli, orca, or all-detected.

  --project [DIR]  the project's config (default DIR: the current directory)
  --global         the user's config, for every project (default when the client has one)
  --print          print the snippet and where it goes; write nothing
  --dry-run        show the diff; write nothing
  --instructions   also add the Astral section to the project's AGENTS.md (GEMINI.md for gemini-cli)
  --skills         also install the Astral skill and the astral-tester subagent into .claude/ (Claude Code only)
  --binary PATH    register this astral-mcp instead of the running one
  --list           list the clients and their config files

Existing configs are merged (other servers are kept), a timestamped backup is written
before any change, and re-running is a no-op. Only the binary's path is written.
";

/// Setup errors.
#[derive(Debug, thiserror::Error)]
pub enum SetupError {
    #[error("{0}")]
    Usage(String),
    #[error("{path}: {detail}. Nothing was written; fix the file or add the entry by hand (--print)")]
    Malformed { path: PathBuf, detail: String },
    #[error("{path} exists and is not managed by Astral, so nothing was installed. Move or delete it, then run the command again")]
    Conflict { path: PathBuf },
    #[error("{path}: {source}")]
    Io { path: PathBuf, source: std::io::Error },
}

/// The scope a client is configured in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Scope {
    Project(PathBuf),
    Global,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScopeArg {
    /// Global if the client has a global file, else the current directory.
    Default,
    Project(Option<PathBuf>),
    Global,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Selection {
    Clients(Vec<Client>),
    AllDetected,
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(clippy::struct_excessive_bools)] // independent CLI flags
pub struct Options {
    pub clients: Selection,
    pub scope: ScopeArg,
    pub print: bool,
    pub dry_run: bool,
    pub instructions: bool,
    pub skills: bool,
    pub binary: Option<PathBuf>,
    pub list: bool,
}

/// Everything `setup` reads from the machine, injectable for tests.
#[derive(Debug, Clone)]
pub struct Context {
    pub home: PathBuf,
    pub cwd: PathBuf,
    /// The absolute path of the `astral-mcp` to register.
    pub binary: PathBuf,
    pub vars: HashMap<String, String>,
    pub now: SystemTime,
    /// Where to record what was installed (`registry::default_path()`), so the
    /// app can refresh it on a new version. `None` records nothing (tests).
    pub registry: Option<PathBuf>,
}

impl Context {
    /// This process: `$HOME`, the working directory, its own executable.
    ///
    /// # Errors
    ///
    /// No home directory, or no current directory / executable path.
    pub fn from_process() -> Result<Self, SetupError> {
        let home = dirs::home_dir().ok_or_else(|| SetupError::Usage("cannot find the home directory".into()))?;
        let cwd = std::env::current_dir().map_err(|e| SetupError::Io { path: ".".into(), source: e })?;
        let binary = std::env::current_exe().map_err(|e| SetupError::Io { path: "astral-mcp".into(), source: e })?;
        Ok(Self { home, cwd, binary, vars: std::env::vars().collect(), now: SystemTime::now(), registry: registry::default_path() })
    }

    /// A non-empty environment variable.
    #[must_use]
    pub fn var(&self, k: &str) -> Option<String> {
        self.vars.get(k).filter(|v| !v.trim().is_empty()).cloned()
    }

    /// Is `cmd` an executable file on `PATH`?
    #[must_use]
    pub fn on_path(&self, cmd: &str) -> bool {
        let Some(path) = self.var("PATH") else { return false };
        std::env::split_paths(&path).any(|d| d.join(cmd).is_file() || d.join(format!("{cmd}.exe")).is_file() || d.join(format!("{cmd}.cmd")).is_file())
    }

    fn absolute(&self, p: &Path) -> PathBuf {
        if p.is_absolute() {
            p.to_owned()
        } else {
            self.cwd.join(p)
        }
    }
}

/// Parse the arguments after `setup`.
///
/// # Errors
///
/// Unknown flags or clients, a missing value, `--project` with `--global`.
pub fn parse_args(args: &[String]) -> Result<Options, SetupError> {
    let usage = |m: String| SetupError::Usage(m);
    let mut clients = None;
    let mut scope = ScopeArg::Default;
    let mut o = Options { clients: Selection::Clients(Vec::new()), scope: ScopeArg::Default, print: false, dry_run: false, instructions: false, skills: false, binary: None, list: false };
    let mut it = args.iter().peekable();
    while let Some(a) = it.next() {
        let (flag, inline) = match a.split_once('=') {
            Some((f, v)) if f.starts_with("--") => (f, Some(v.to_owned())),
            _ => (a.as_str(), None),
        };
        match flag {
            "--client" => {
                let v = inline.or_else(|| it.next().cloned()).ok_or_else(|| usage("--client needs a value".into()))?;
                if v == "all-detected" || v == "all" {
                    clients = Some(Selection::AllDetected);
                } else {
                    let mut list = Vec::new();
                    for n in v.split(',').filter(|s| !s.trim().is_empty()) {
                        let c = Client::parse(n).ok_or_else(|| usage(format!("unknown client {n:?} (one of: {}, all-detected)", Client::ALL.map(Client::name).join(", "))))?;
                        if !list.contains(&c) {
                            list.push(c);
                        }
                    }
                    clients = Some(Selection::Clients(list));
                }
            }
            "--project" => {
                if scope == ScopeArg::Global {
                    return Err(usage("use --project or --global, not both".into()));
                }
                let dir = inline.or_else(|| it.next_if(|n| !n.starts_with("--")).cloned());
                scope = ScopeArg::Project(dir.map(PathBuf::from));
            }
            "--global" => {
                if matches!(scope, ScopeArg::Project(_)) {
                    return Err(usage("use --project or --global, not both".into()));
                }
                scope = ScopeArg::Global;
            }
            "--print" => o.print = true,
            "--dry-run" => o.dry_run = true,
            "--instructions" => o.instructions = true,
            "--skills" => o.skills = true,
            "--list" => o.list = true,
            "--binary" => {
                let v = inline.or_else(|| it.next().cloned()).ok_or_else(|| usage("--binary needs a path".into()))?;
                o.binary = Some(PathBuf::from(v));
            }
            other => return Err(usage(format!("unknown argument {other:?}"))),
        }
    }
    o.scope = scope;
    match clients {
        Some(Selection::Clients(l)) if l.is_empty() => return Err(usage("--client needs a value".into())),
        Some(c) => o.clients = c,
        None if o.list => {}
        None => return Err(usage("--client is required".into())),
    }
    Ok(o)
}

fn scope_label(s: &Scope) -> String {
    match s {
        Scope::Project(d) => format!("project {}", d.display()),
        Scope::Global => "global".into(),
    }
}

/// Apply one file change (or show it). Returns the line to report.
fn apply(path: &Path, merged: Result<Outcome, String>, old: Option<&str>, opts: &Options, ctx: &Context, what: &str) -> Result<String, SetupError> {
    let outcome = merged.map_err(|detail| SetupError::Malformed { path: path.to_owned(), detail })?;
    match outcome {
        Outcome::Unchanged => Ok(format!("{}: {what} already up to date; nothing written", path.display())),
        Outcome::Changed(new) if opts.dry_run => Ok(format!("{}: would {} {what} (dry run, nothing written):\n{}", path.display(), if old.is_some() { "update" } else { "create it with" }, fsops::diff(path, old, &new))),
        Outcome::Changed(new) => {
            let backup = fsops::write_with_backup(path, old.is_some(), &new, &fsops::timestamp(ctx.now))?;
            Ok(match backup {
                Some(b) => format!("{}: wrote {what} (backup: {})", path.display(), b.display()),
                None => format!("{}: created with {what}", path.display()),
            })
        }
    }
}

fn configure(client: Client, scope: &Scope, opts: &Options, ctx: &Context, out: &mut String) -> Result<(), SetupError> {
    match client.target(scope, ctx) {
        Target::Print { how } => {
            let _ = writeln!(out, "{how}");
        }
        Target::File { path, format } if opts.print => {
            let snippet = match format {
                Format::Json { key, typed } => clients::snippet_json(key, typed, &ctx.binary),
                Format::Toml => clients::snippet_toml(&ctx.binary),
            };
            let _ = writeln!(out, "Add to {} (merge with what is there):\n{}", path.display(), snippet.trim_end());
        }
        Target::File { path, format } => {
            let old = fsops::read_existing(&path)?;
            let entry = Client::entry(format, &ctx.binary);
            let merged = match format {
                Format::Json { key, .. } => jsonmerge::merge(old.as_deref(), key, "astral", &entry),
                Format::Toml => tomlmerge::merge(old.as_deref(), "astral", &ctx.binary.to_string_lossy(), &[]),
            };
            let line = apply(&path, merged, old.as_deref(), opts, ctx, "the astral server entry")?;
            let _ = writeln!(out, "{line}");
            if let Some(n) = client.note(scope) {
                let _ = writeln!(out, "{n}");
            }
        }
    }
    if opts.instructions {
        // Instructions are per project: the --project dir, else the cwd.
        let dir = match scope {
            Scope::Project(d) => d.clone(),
            Scope::Global => ctx.cwd.clone(),
        };
        match client.instructions_file() {
            Err(how) => {
                let _ = writeln!(out, "{how}");
            }
            Ok(name) => {
                let path = dir.join(name);
                if opts.print {
                    let _ = writeln!(out, "Append to {} (between the markers, so it can be refreshed):\n{}", path.display(), instructions::SECTION.trim_end());
                } else {
                    let old = fsops::read_existing(&path)?;
                    let merged = instructions::merge(old.as_deref(), instructions::SECTION);
                    let line = apply(&path, merged, old.as_deref(), opts, ctx, "the Astral agent instructions")?;
                    let _ = writeln!(out, "{line}");
                    if let (false, Some(reg)) = (opts.dry_run, &ctx.registry) {
                        registry::record_agents_file(reg, &path);
                    }
                }
            }
        }
    }
    if opts.skills {
        if client == Client::ClaudeCode {
            let base = match scope {
                Scope::Project(d) => d.clone(),
                Scope::Global => ctx.home.clone(),
            };
            configure_skills(&skills::claude_dir(&base), opts, ctx, out)?;
        } else {
            let _ = writeln!(out, "Skills and subagents are Claude Code only; {} has none. Use --instructions to add the Astral section to its AGENTS.md instead.", client.name());
        }
    }
    Ok(())
}

fn configure_skills(dir: &Path, opts: &Options, ctx: &Context, out: &mut String) -> Result<(), SetupError> {
    if opts.print {
        let _ = writeln!(out, "{}", skills::print(dir).trim_end());
        return Ok(());
    }
    let changes = skills::install(dir, opts.dry_run, &fsops::timestamp(ctx.now))?;
    if let (false, Some(reg)) = (opts.dry_run, &ctx.registry) {
        registry::record_claude_dir(reg, dir);
    }
    for c in changes {
        let p = c.path.display();
        let line = match (&c.action, &c.backup) {
            (skills::Action::Unchanged, _) => format!("{p}: already up to date; nothing written"),
            (skills::Action::Skipped, _) => format!("{p}: exists and is not managed by Astral; left alone, the skill alone was installed (move or delete it, then re-run)"),
            (_, _) if opts.dry_run => format!("{p}: would {} it (dry run, nothing written):\n{}", if c.old.is_some() { "update" } else { "create" }, fsops::diff(&c.path, c.old.as_deref(), &c.new)),
            (_, Some(b)) => format!("{p}: updated (backup: {})", b.display()),
            (_, None) => format!("{p}: created"),
        };
        let _ = writeln!(out, "{line}");
    }
    Ok(())
}

fn list(ctx: &Context, out: &mut String) {
    for c in Client::ALL {
        let _ = writeln!(out, "{}{}", c.name(), if c.detect(ctx) { "  (detected)" } else { "" });
        for (label, scope) in [("project", Scope::Project(PathBuf::from("<project>"))), ("global ", Scope::Global)] {
            let t = match c.target(&scope, ctx) {
                Target::File { path, .. } => path.display().to_string(),
                Target::Print { .. } => "printed instructions (no documented file)".into(),
            };
            let _ = writeln!(out, "  {label}  {t}");
        }
        let _ = writeln!(out, "  source   {}", c.sources().join(" , "));
    }
    let _ = writeln!(out, "Locations verified against the official docs on {}.", clients::VERIFIED);
}

/// Run `setup` with `opts`, writing the report to `out`. Returns whether every
/// client succeeded (each failure is reported and the others still run).
///
/// # Errors
///
/// Only option errors; per-client failures go to `out`.
pub fn run(opts: &Options, ctx: &Context, out: &mut String) -> Result<bool, SetupError> {
    let mut ctx = ctx.clone();
    if let Some(b) = &opts.binary {
        ctx.binary = ctx.absolute(b);
    }
    if opts.list {
        list(&ctx, out);
        return Ok(true);
    }
    if !ctx.binary.is_absolute() {
        return Err(SetupError::Usage(format!("the astral-mcp path {} is not absolute", ctx.binary.display())));
    }
    let shown = ctx.binary.to_string_lossy().replace('\\', "/");
    if shown.contains("/target/debug/") || shown.contains("/target/release/") {
        let _ = writeln!(out, "warning: registering a cargo build ({}). Use the astral-mcp inside the installed Astral app (or --binary) for a path that survives rebuilds.", ctx.binary.display());
    } else if !ctx.binary.is_file() {
        let _ = writeln!(out, "warning: {} does not exist (yet).", ctx.binary.display());
    }
    let selected: Vec<Client> = match &opts.clients {
        Selection::Clients(l) => l.clone(),
        Selection::AllDetected => {
            let found: Vec<Client> = Client::ALL.into_iter().filter(|c| c.detect(&ctx)).collect();
            if found.is_empty() {
                let _ = writeln!(out, "No supported MCP client detected. Name one with --client (astral-mcp setup --list).");
            }
            found
        }
    };
    let mut ok = true;
    for client in selected {
        let scope = match &opts.scope {
            ScopeArg::Default => client.default_scope(&ctx),
            ScopeArg::Global => Scope::Global,
            ScopeArg::Project(d) => Scope::Project(d.as_deref().map_or_else(|| ctx.cwd.clone(), |d| ctx.absolute(d))),
        };
        let _ = writeln!(out, "== {} ({}) ==", client.name(), scope_label(&scope));
        if let Err(e) = configure(client, &scope, opts, &ctx, out) {
            ok = false;
            let _ = writeln!(out, "error: {e}");
        }
    }
    Ok(ok)
}

/// `astral-mcp setup …` from `main.rs`.
#[must_use]
pub fn main(args: &[String]) -> std::process::ExitCode {
    use std::process::ExitCode;
    if args.iter().any(|a| a == "--help" || a == "-h") {
        print!("{HELP}");
        return ExitCode::SUCCESS;
    }
    let result = parse_args(args).and_then(|opts| {
        let ctx = Context::from_process()?;
        let mut out = String::new();
        let ok = run(&opts, &ctx, &mut out);
        print!("{out}");
        ok
    });
    match result {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(e @ SetupError::Usage(_)) => {
            eprintln!("astral-mcp setup: {e}\n\n{HELP}");
            ExitCode::from(2)
        }
        Err(e) => {
            eprintln!("astral-mcp setup: {e}");
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
mod tests;
