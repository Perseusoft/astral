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
//! managed file is ever replaced, and a backup is written first, under
//! `<.claude>/.astral-backups/<relative path>.<UTC stamp>` (the 3 newest per
//! file are kept). Anything at a path that does not carry the marker belongs
//! to the user (a plain file, a dangling symlink, a FIFO, an unreadable file):
//! it is a conflict and is left alone.
//!
//! A conflict on the skill file blocks the whole install (the subagent
//! preloads the skill and must not sit on top of someone else's). A conflict
//! on the subagent file alone installs the skill and leaves the subagent.

use std::path::{Path, PathBuf};

use super::{fsops, SetupError};

const SKILL: &str = include_str!("../../../../integrations/claude-code/skills/astral-testing/SKILL.md");
const AGENT: &str = include_str!("../../../../integrations/claude-code/agents/astral-tester.md");

/// The stable start of [`MARKER`]: detection matches this, so rewording the
/// rest of the sentence never orphans files installed by an older version.
pub const MARKER_PREFIX: &str = "<!-- Managed by `astral-mcp setup --skills`";

/// The line that marks a file as installed by Astral.
pub const MARKER: &str = "<!-- Managed by `astral-mcp setup --skills` (Astral): edits are replaced on the next run. Copy the file under another name to customise it. -->";

/// Directory under `.claude` that holds the backups.
pub const BACKUPS: &str = ".astral-backups";

/// Backups kept per file.
const KEEP_BACKUPS: usize = 3;

/// `(path under the .claude directory, embedded source)`.
const FILES: [(&str, &str); 2] = [("skills/astral-testing/SKILL.md", SKILL), ("agents/astral-tester.md", AGENT)];

/// `rel` (written with `/`) under `claude_dir`, one component at a time, so the
/// path shown to the user has one separator style on every OS.
fn file_path(claude_dir: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(claude_dir.to_path_buf(), |p, part| p.join(part))
}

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

fn is_managed(text: &str) -> bool {
    text.lines().any(|l| l.starts_with(MARKER_PREFIX))
}

fn state_of(existing: &fsops::Probe, wanted: &str) -> State {
    match existing {
        fsops::Probe::Missing => State::Missing,
        fsops::Probe::Text(t) if t == wanted => State::Installed,
        fsops::Probe::Text(t) if is_managed(t) => State::Outdated,
        _ => State::Conflict,
    }
}

/// One file's path and state.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileState {
    pub path: PathBuf,
    pub state: State,
}

/// Each file's state under `claude_dir`. Anything that is not a readable
/// regular file with text (and not ours) counts as a conflict.
#[must_use]
pub fn status(claude_dir: &Path) -> Vec<FileState> {
    FILES
        .iter()
        .map(|(rel, src)| {
            let path = file_path(claude_dir, rel);
            let state = state_of(&fsops::probe(&path), &managed(src));
            FileState { path, state }
        })
        .collect()
}

/// The paths that exist without the Astral marker.
#[must_use]
pub fn conflicts(files: &[FileState]) -> Vec<PathBuf> {
    files.iter().filter(|f| f.state == State::Conflict).map(|f| f.path.clone()).collect()
}

/// The state of the whole set. A conflict on the skill file (the first one)
/// wins. Otherwise the state comes from the files that are not conflicting
/// (a conflicting subagent is left out: it is listed, not blocking): all
/// current is `Installed`; nothing there is `Missing`; anything in between
/// (a partial or stale set) is `Outdated`, since re-running completes it.
#[must_use]
pub fn overall(files: &[FileState]) -> State {
    if files.first().is_some_and(|f| f.state == State::Conflict) {
        return State::Conflict;
    }
    let rest: Vec<State> = files.iter().map(|f| f.state).filter(|s| *s != State::Conflict).collect();
    if rest.iter().all(|s| *s == State::Installed) {
        State::Installed
    } else if rest.iter().all(|s| *s == State::Missing) {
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

/// Where the backup of `path` goes: `<.claude>/.astral-backups/<rel>.<stamp>`
/// (`-N` appended if taken).
fn backup_to(claude_dir: &Path, path: &Path, stamp: &str) -> PathBuf {
    let rel = path.strip_prefix(claude_dir).unwrap_or(path);
    let name = rel.file_name().map_or_else(|| "file".into(), |n| n.to_string_lossy().into_owned());
    let dir = claude_dir.join(BACKUPS).join(rel.parent().unwrap_or_else(|| Path::new("")));
    let first = dir.join(format!("{name}.{stamp}"));
    if !first.exists() {
        return first;
    }
    (1..10_000).map(|n| dir.join(format!("{name}.{stamp}-{n}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Delete all but the `KEEP_BACKUPS` newest backups of `path` (names sort by
/// their UTC stamp). Best effort: a failure to prune is not an error.
fn prune(claude_dir: &Path, path: &Path) {
    let rel = path.strip_prefix(claude_dir).unwrap_or(path);
    let Some(name) = rel.file_name().map(|n| n.to_string_lossy().into_owned()) else { return };
    let dir = claude_dir.join(BACKUPS).join(rel.parent().unwrap_or_else(|| Path::new("")));
    let prefix = format!("{name}.");
    let Ok(rd) = std::fs::read_dir(&dir) else { return };
    let mut all: Vec<PathBuf> = rd.filter_map(Result::ok).filter(|e| e.file_name().to_string_lossy().starts_with(&prefix)).map(|e| e.path()).collect();
    all.sort();
    let excess = all.len().saturating_sub(KEEP_BACKUPS);
    for old in all.into_iter().take(excess) {
        let _ = std::fs::remove_file(old);
    }
}

/// Install (or refresh) the files under `claude_dir`. With `dry_run` nothing
/// is written and `backup` stays `None`.
///
/// # Errors
///
/// [`SetupError::Conflict`] when the skill file is not Astral's (nothing is
/// written, the subagent included); a file that cannot be written, in which
/// case the files done before it stay done.
pub fn install(claude_dir: &Path, dry_run: bool, stamp: &str) -> Result<Vec<Change>, SetupError> {
    // Probe everything first so a blocking conflict leaves the disk untouched.
    let probed: Vec<_> = FILES.iter().map(|(rel, src)| (file_path(claude_dir, rel), managed(src), fsops::probe(&file_path(claude_dir, rel)))).collect();
    if let Some((path, new, p)) = probed.first() {
        if state_of(p, new) == State::Conflict {
            return Err(SetupError::Conflict { path: path.clone() });
        }
    }
    let mut out = Vec::new();
    for (path, new, p) in probed {
        let old = if let fsops::Probe::Text(t) = &p { Some(t.clone()) } else { None };
        let (action, backup) = match state_of(&p, &new) {
            State::Installed => (Action::Unchanged, None),
            State::Conflict => (Action::Skipped, None),
            s @ (State::Missing | State::Outdated) => {
                let backup = if dry_run {
                    None
                } else {
                    let b = fsops::write_public(&path, old.is_some(), &new, Some(&backup_to(claude_dir, &path, stamp)))?;
                    if b.is_some() {
                        prune(claude_dir, &path);
                    }
                    b
                };
                (if s == State::Missing { Action::Created } else { Action::Updated }, backup)
            }
        };
        out.push(Change { path, action, backup, old, new });
    }
    Ok(out)
}

/// Replace the files that are Astral-managed and outdated, and nothing else:
/// a missing file is not created and a file without the marker is left alone
/// (#167: the app refreshes on a new version what the person once installed).
/// Each file gets a backup first. Returns what was updated and `(file, why)`
/// for what could not be written.
#[must_use]
pub fn refresh(claude_dir: &Path, stamp: &str) -> (Vec<Change>, Vec<(PathBuf, String)>) {
    let (mut done, mut failed) = (Vec::new(), Vec::new());
    for (rel, src) in FILES {
        let path = file_path(claude_dir, rel);
        let new = managed(src);
        let p = fsops::probe(&path);
        if state_of(&p, &new) != State::Outdated {
            continue;
        }
        let old = if let fsops::Probe::Text(t) = &p { Some(t.clone()) } else { None };
        // Not `write_public`: this runs unattended and must not follow a symlink or write where others can.
        let current = old.clone().unwrap_or_default();
        match fsops::refresh_file(&path, &current, &new, Some(&backup_to(claude_dir, &path, stamp))) {
            Ok(fsops::Refresh::Written(backup)) => {
                if backup.is_some() {
                    prune(claude_dir, &path);
                }
                done.push(Change { path, action: Action::Updated, backup, old, new });
            }
            Ok(fsops::Refresh::Skipped(why)) => failed.push((path, why)),
            Err(e) => failed.push((path, e.to_string())),
        }
    }
    (done, failed)
}

/// Remove the Astral-managed files (a backup is kept under
/// `.astral-backups`); anything that is not Astral-managed is left alone.
/// Returns the paths removed.
///
/// # Errors
///
/// A file that cannot be copied or removed.
pub fn uninstall(claude_dir: &Path, stamp: &str) -> Result<Vec<PathBuf>, SetupError> {
    let mut removed = Vec::new();
    for (rel, _) in FILES {
        let path = file_path(claude_dir, rel);
        let fsops::Probe::Text(text) = fsops::probe(&path) else { continue };
        if !is_managed(&text) {
            continue;
        }
        let io = |p: &Path| {
            let p = p.to_owned();
            move |e| SetupError::Io { path: p, source: e }
        };
        let backup = backup_to(claude_dir, &path, stamp);
        if let Some(bd) = backup.parent() {
            std::fs::create_dir_all(bd).map_err(io(bd))?;
        }
        std::fs::copy(&path, &backup).map_err(io(&backup))?;
        std::fs::remove_file(&path).map_err(io(&path))?;
        prune(claude_dir, &path);
        removed.push(path);
    }
    Ok(removed)
}

/// The text for `--print`: each file's destination and content.
#[must_use]
pub fn print(claude_dir: &Path) -> String {
    FILES.iter().map(|(rel, src)| format!("Write to {}:\n{}", file_path(claude_dir, rel).display(), managed(src))).collect::<Vec<_>>().join("\n")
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
        walk(&d.join(BACKUPS)).len()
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
    fn a_conflicting_skill_blocks_the_whole_install() {
        let (_t, d) = dir();
        let skill = d.join("skills/astral-testing/SKILL.md");
        fs::create_dir_all(skill.parent().unwrap()).unwrap();
        fs::write(&skill, "mine\n").unwrap();
        let st = status(&d);
        assert_eq!(overall(&st), State::Conflict);
        assert_eq!(conflicts(&st), vec![skill.clone()]);
        let e = install(&d, false, "S").unwrap_err();
        assert!(matches!(e, SetupError::Conflict { .. }) && e.to_string().contains("SKILL.md"), "{e}");
        assert_eq!(fs::read_to_string(&skill).unwrap(), "mine\n");
        assert!(!d.join("agents/astral-tester.md").exists(), "the agent must not be installed");
        assert_eq!(backups(&d), 0);
        assert!(uninstall(&d, "S").unwrap().is_empty() && skill.is_file());
    }

    #[test]
    fn a_conflicting_agent_alone_installs_the_skill() {
        let (_t, d) = dir();
        let agent = d.join("agents/astral-tester.md");
        fs::create_dir_all(agent.parent().unwrap()).unwrap();
        fs::write(&agent, "---\nname: astral-tester\n---\nmine\n").unwrap();
        let st = status(&d);
        assert_eq!(overall(&st), State::Missing);
        assert_eq!(conflicts(&st), vec![agent.clone()]);
        let r = install(&d, false, "S").unwrap();
        assert_eq!(r[0].action, Action::Created);
        assert_eq!(r[1].action, Action::Skipped);
        assert_eq!(fs::read_to_string(&agent).unwrap(), "---\nname: astral-tester\n---\nmine\n");
        let st = status(&d);
        assert_eq!(overall(&st), State::Installed);
        assert_eq!(conflicts(&st), vec![agent.clone()]);
        assert_eq!(backups(&d), 0);
        assert_eq!(uninstall(&d, "S").unwrap().len(), 1);
        assert!(agent.is_file());
    }

    #[cfg(unix)]
    #[test]
    fn dangling_symlinks_and_fifos_are_conflicts_and_nothing_is_written() {
        let (_t, d) = dir();
        let skill = d.join("skills/astral-testing/SKILL.md");
        fs::create_dir_all(skill.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(d.join("nowhere"), &skill).unwrap();
        assert_eq!(overall(&status(&d)), State::Conflict);
        assert!(install(&d, false, "S").is_err());
        assert!(fs::symlink_metadata(&skill).unwrap().file_type().is_symlink());
        assert!(!d.join("nowhere").exists() && !d.join("agents").exists());
        // The agent as a FIFO: reported, never opened, the skill still installs.
        fs::remove_file(&skill).unwrap();
        let agent = d.join("agents/astral-tester.md");
        fs::create_dir_all(agent.parent().unwrap()).unwrap();
        let ok = std::process::Command::new("mkfifo").arg(&agent).status().is_ok_and(|s| s.success());
        assert!(ok);
        assert_eq!(conflicts(&status(&d)), vec![agent.clone()]);
        let r = install(&d, false, "S").unwrap();
        assert_eq!((r[0].action.clone(), r[1].action.clone()), (Action::Created, Action::Skipped));
        // Non-UTF-8 text is a conflict too.
        fs::write(&skill, [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(overall(&status(&d)), State::Conflict);
    }

    #[test]
    fn backups_go_to_the_backups_folder_and_keep_the_newest_three() {
        let (_t, d) = dir();
        install(&d, false, "S0").unwrap();
        let skill = d.join("skills/astral-testing/SKILL.md");
        for n in 1..=5 {
            fs::write(&skill, format!("---\nname: x\n---\n{MARKER}\nold {n}\n")).unwrap();
            let r = install(&d, false, &format!("2026010{n}T000000Z")).unwrap();
            let b = r[0].backup.clone().unwrap();
            assert!(b.starts_with(d.join(BACKUPS)), "{}", b.display());
        }
        let left = walk(&d.join(BACKUPS));
        assert_eq!(left.len(), 3, "{left:?}");
        let names: Vec<String> = left.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert!(names.iter().all(|n| n.starts_with("SKILL.md.")) && !names.iter().any(|n| n.contains("20260101") || n.contains("20260102")), "{names:?}");
        // Nothing accumulates beside the files.
        assert_eq!(fs::read_dir(skill.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn the_marker_is_detected_by_its_stable_prefix() {
        let (_t, d) = dir();
        install(&d, false, "S").unwrap();
        let skill = d.join("skills/astral-testing/SKILL.md");
        fs::write(&skill, format!("---\nname: x\n---\n{MARKER_PREFIX} (Astral): an older wording. -->\nold\n")).unwrap();
        assert_eq!(overall(&status(&d)), State::Outdated);
        assert_eq!(install(&d, false, "S").unwrap()[0].action, Action::Updated);
        assert!(MARKER.starts_with(MARKER_PREFIX));
    }

    #[cfg(unix)]
    #[test]
    fn new_files_are_world_readable() {
        use std::os::unix::fs::PermissionsExt as _;
        let (_t, d) = dir();
        install(&d, false, "S").unwrap();
        let mode = fs::metadata(d.join("agents/astral-tester.md")).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode & 0o644, 0o644, "{mode:o}");
    }

    #[test]
    fn dry_run_writes_nothing() {
        let (_t, d) = dir();
        let r = install(&d, true, "S").unwrap();
        assert!(r.iter().all(|c| c.action == Action::Created && c.backup.is_none()));
        assert!(!d.exists());
    }
}
