//! `--skills`: the Astral skill and subagent for Claude Code.
//!
//! Two files, shipped in the repo under `integrations/claude-code/` and
//! embedded here so the binary installs them without a checkout:
//!
//! | file | where (under the `.claude` directory) |
//! |---|---|
//! | `skills/astral-testing/SKILL.md` | the `astral-testing` skill |
//! | `agents/astral-tester.md` | the `astral-tester` subagent |
//!
//! The `.claude` directory is `~/.claude` (user scope) or `<project>/.claude`.
//!
//! A file is *Astral-managed* when it carries [`MARKER`], a comment line right
//! after the frontmatter (so the frontmatter still starts at line 1). Only a
//! managed file is ever replaced, and a backup is written first. A file at the
//! same path that does not carry the marker belongs to the user: it is
//! reported as a conflict and left alone.

use std::path::{Path, PathBuf};

use super::{fsops, SetupError};

const SKILL: &str = include_str!("../../../../integrations/claude-code/skills/astral-testing/SKILL.md");
const AGENT: &str = include_str!("../../../../integrations/claude-code/agents/astral-tester.md");

/// The line that marks a file as installed by Astral.
pub const MARKER: &str = "<!-- Managed by `astral-mcp setup --skills` (Astral): edits are replaced on the next run. Copy the file under another name to customise it. -->";

/// `(path under the .claude directory, embedded source)`.
const FILES: [(&str, &str); 2] = [("skills/astral-testing/SKILL.md", SKILL), ("agents/astral-tester.md", AGENT)];

/// Where one scope keeps Claude Code's files.
#[must_use]
pub fn claude_dir(base: &Path) -> PathBuf {
    base.join(".claude")
}

/// The source with [`MARKER`] inserted after the closing `---` of the
/// frontmatter. A source without frontmatter gets the marker first.
#[must_use]
pub fn managed(source: &str) -> String {
    let mut out = String::with_capacity(source.len() + MARKER.len() + 2);
    let mut lines = source.split_inclusive('\n');
    let mut inserted = false;
    if let Some(first) = lines.next() {
        out.push_str(first);
        if first.trim_end() == "---" {
            for l in lines.by_ref() {
                out.push_str(l);
                if l.trim_end() == "---" {
                    if !l.ends_with('\n') {
                        out.push('\n');
                    }
                    out.push_str(MARKER);
                    out.push('\n');
                    inserted = true;
                    break;
                }
            }
        }
        if inserted {
            out.extend(lines);
        } else {
            // No frontmatter: marker on top, original text after it.
            out = format!("{MARKER}\n{source}");
        }
    }
    out
}

/// What is at one path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    /// Nothing there (or only some of the files, for the set).
    Missing,
    /// Astral-managed, but not this version's text.
    Outdated,
    /// Astral-managed and current.
    Installed,
    /// A file that is not Astral-managed sits at the path.
    Conflict,
}

fn state_of(existing: Option<&str>, wanted: &str) -> State {
    match existing {
        None => State::Missing,
        Some(t) if t == wanted => State::Installed,
        Some(t) if t.contains(MARKER) => State::Outdated,
        Some(_) => State::Conflict,
    }
}

/// One file's path and state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileState {
    pub path: PathBuf,
    pub state: State,
}

/// Each file's state under `claude_dir`. An unreadable file counts as a
/// conflict (it is not ours to touch).
#[must_use]
pub fn status(claude_dir: &Path) -> Vec<FileState> {
    FILES
        .iter()
        .map(|(rel, src)| {
            let path = claude_dir.join(rel);
            let state = fsops::read_existing(&path).map_or(State::Conflict, |t| state_of(t.as_deref(), &managed(src)));
            FileState { path, state }
        })
        .collect()
}

/// The state of the whole set: a conflict wins; all current is `Installed`;
/// nothing there is `Missing`; anything in between (a partial or stale set)
/// is `Outdated`, since re-running completes it.
#[must_use]
pub fn overall(files: &[FileState]) -> State {
    if files.iter().any(|f| f.state == State::Conflict) {
        State::Conflict
    } else if files.iter().all(|f| f.state == State::Installed) {
        State::Installed
    } else if files.iter().all(|f| f.state == State::Missing) {
        State::Missing
    } else {
        State::Outdated
    }
}

/// What `install` did, or would do, to one file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    Created,
    Updated,
    Unchanged,
    /// Not Astral-managed: left alone.
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub path: PathBuf,
    pub action: Action,
    /// The backup of the replaced file (never in a dry run).
    pub backup: Option<PathBuf>,
    /// The file's text before and after, for a dry-run diff.
    pub old: Option<String>,
    pub new: String,
}

/// Install (or refresh) the files under `claude_dir`. With `dry_run` nothing
/// is written and `backup` stays `None`.
///
/// # Errors
///
/// A file that cannot be read or written; files done before it stay done.
pub fn install(claude_dir: &Path, dry_run: bool, stamp: &str) -> Result<Vec<Change>, SetupError> {
    let mut out = Vec::new();
    for (rel, src) in FILES {
        let path = claude_dir.join(rel);
        let new = managed(src);
        let old = fsops::read_existing(&path)?;
        let (action, backup) = match state_of(old.as_deref(), &new) {
            State::Installed => (Action::Unchanged, None),
            State::Conflict => (Action::Skipped, None),
            s @ (State::Missing | State::Outdated) => {
                let backup = if dry_run { None } else { fsops::write_with_backup(&path, old.is_some(), &new, stamp)? };
                (if s == State::Missing { Action::Created } else { Action::Updated }, backup)
            }
        };
        out.push(Change { path, action, backup, old, new });
    }
    Ok(out)
}

/// Remove the Astral-managed files (a backup is kept next to each); files
/// that are not Astral-managed are left alone. Returns the paths removed.
///
/// # Errors
///
/// A file that cannot be read, copied or removed.
pub fn uninstall(claude_dir: &Path, stamp: &str) -> Result<Vec<PathBuf>, SetupError> {
    let mut removed = Vec::new();
    for (rel, _) in FILES {
        let path = claude_dir.join(rel);
        let Some(text) = fsops::read_existing(&path)? else { continue };
        if !text.contains(MARKER) {
            continue;
        }
        let io = |p: &Path| {
            let p = p.to_owned();
            move |e| SetupError::Io { path: p, source: e }
        };
        let backup = fsops::backup_path(&path, stamp);
        std::fs::copy(&path, &backup).map_err(io(&backup))?;
        std::fs::remove_file(&path).map_err(io(&path))?;
        removed.push(path);
    }
    Ok(removed)
}

/// The text for `--print`: each file's destination and content.
#[must_use]
pub fn print(claude_dir: &Path) -> String {
    FILES.iter().map(|(rel, src)| format!("Write to {}:\n{}", claude_dir.join(rel).display(), managed(src))).collect::<Vec<_>>().join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn dir() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let d = claude_dir(t.path());
        (t, d)
    }

    fn backups(d: &Path) -> usize {
        walk(d).iter().filter(|p| p.to_string_lossy().contains(".astral-backup-")).count()
    }

    fn walk(d: &Path) -> Vec<PathBuf> {
        let mut v = Vec::new();
        if let Ok(r) = fs::read_dir(d) {
            for e in r.filter_map(Result::ok) {
                let p = e.path();
                if p.is_dir() {
                    v.extend(walk(&p));
                } else {
                    v.push(p);
                }
            }
        }
        v
    }

    #[test]
    fn the_marker_keeps_the_frontmatter_first() {
        for (_, src) in FILES {
            let m = managed(src);
            assert!(m.starts_with("---\n"), "{m}");
            let close = m[4..].find("\n---\n").unwrap() + 4;
            assert!(m[close + 5..].starts_with(MARKER), "marker must follow the frontmatter");
            assert_eq!(m.matches(MARKER).count(), 1);
            assert!(!src.contains(MARKER));
        }
    }

    #[test]
    fn fresh_install_then_rerun_is_a_no_op() {
        let (_t, d) = dir();
        assert_eq!(overall(&status(&d)), State::Missing);
        let first = install(&d, false, "S").unwrap();
        assert!(first.iter().all(|c| c.action == Action::Created && c.backup.is_none()));
        assert!(d.join("skills/astral-testing/SKILL.md").is_file() && d.join("agents/astral-tester.md").is_file());
        assert_eq!(overall(&status(&d)), State::Installed);
        let second = install(&d, false, "S").unwrap();
        assert!(second.iter().all(|c| c.action == Action::Unchanged));
        assert_eq!(backups(&d), 0);
    }

    #[test]
    fn an_outdated_file_is_updated_with_a_backup() {
        let (_t, d) = dir();
        install(&d, false, "S").unwrap();
        let skill = d.join("skills/astral-testing/SKILL.md");
        fs::write(&skill, format!("---\nname: astral-testing\n---\n{MARKER}\nold body\n")).unwrap();
        assert_eq!(overall(&status(&d)), State::Outdated);
        let r = install(&d, false, "S").unwrap();
        assert_eq!(r[0].action, Action::Updated);
        assert_eq!(r[1].action, Action::Unchanged);
        let b = r[0].backup.clone().unwrap();
        assert!(fs::read_to_string(b).unwrap().contains("old body"));
        assert_eq!(fs::read_to_string(&skill).unwrap(), managed(SKILL));
        assert_eq!(overall(&status(&d)), State::Installed);
    }

    #[test]
    fn a_user_owned_file_is_left_alone() {
        let (_t, d) = dir();
        let agent = d.join("agents/astral-tester.md");
        fs::create_dir_all(agent.parent().unwrap()).unwrap();
        fs::write(&agent, "---\nname: astral-tester\n---\nmine\n").unwrap();
        assert_eq!(overall(&status(&d)), State::Conflict);
        let r = install(&d, false, "S").unwrap();
        assert_eq!(r[0].action, Action::Created);
        assert_eq!(r[1].action, Action::Skipped);
        assert_eq!(fs::read_to_string(&agent).unwrap(), "---\nname: astral-tester\n---\nmine\n");
        assert_eq!(backups(&d), 0);
        // Uninstall does not touch it either.
        assert_eq!(uninstall(&d, "S").unwrap().len(), 1);
        assert!(agent.is_file());
    }

    #[test]
    fn dry_run_writes_nothing() {
        let (_t, d) = dir();
        let r = install(&d, true, "S").unwrap();
        assert!(r.iter().all(|c| c.action == Action::Created && c.backup.is_none()));
        assert!(!d.exists());
    }
}
