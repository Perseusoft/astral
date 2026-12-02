//! Where Astral installed its agent files, and keeping them current (#167).
//!
//! `astral-mcp setup --skills` / `--instructions` and Settings → Developer
//! record each place they wrote (a `.claude` directory, an `AGENTS.md`) in
//! `agent-files.json` under the app's data directory. When Astral starts on a
//! new version the app walks that list, plus the user-scope `~/.claude`, and
//! refreshes what is still Astral-managed.
//!
//! The rules are the installer's own:
//!
//! * a file is touched only if it carries Astral's marker (the skill and
//!   subagent) or sits between the `astral:begin` / `astral:end` markers (an
//!   `AGENTS.md` section); anything else is the person's and is never read as
//!   ours, written or created;
//! * a missing file is not created (the person never installed it, or removed
//!   it on purpose): only an outdated one is replaced;
//! * every replaced file is backed up first, as `setup` does.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use super::{fsops, instructions, skills, SetupError};

/// The file name under `<data dir>/astral/`.
pub const FILE: &str = "agent-files.json";

/// What the file holds.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Record {
    /// The app version that last refreshed (or found current) these files.
    pub last_version: Option<String>,
    /// `.claude` directories where the skill and subagent were installed.
    pub claude_dirs: Vec<PathBuf>,
    /// `AGENTS.md` / `GEMINI.md` files that got the Astral section.
    pub agents_files: Vec<PathBuf>,
}

/// `<data dir>/astral/agent-files.json`.
#[must_use]
pub fn default_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join(FILE))
}

/// The record at `path`; an absent or unreadable file is an empty record.
#[must_use]
pub fn load(path: &Path) -> Record {
    std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// Write the record (atomically enough: a temp file renamed over it).
///
/// # Errors
///
/// The directory or file cannot be written.
pub fn save(path: &Path, rec: &Record) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(rec).map_err(std::io::Error::other)?)?;
    std::fs::rename(&tmp, path)
}

fn push_unique(list: &mut Vec<PathBuf>, p: &Path) -> bool {
    if list.iter().any(|q| q == p) {
        return false;
    }
    list.push(p.to_owned());
    true
}

impl Record {
    pub fn add_claude_dir(&mut self, dir: &Path) -> bool {
        push_unique(&mut self.claude_dirs, dir)
    }

    pub fn add_agents_file(&mut self, file: &Path) -> bool {
        push_unique(&mut self.agents_files, file)
    }

    /// Every `.claude` directory to look at: the recorded ones and `<home>/.claude`.
    fn all_claude_dirs(&self, home: &Path) -> Vec<PathBuf> {
        let mut dirs = vec![skills::claude_dir(home)];
        for d in &self.claude_dirs {
            push_unique(&mut dirs, d);
        }
        dirs
    }
}

/// Record a `.claude` directory (best effort: a failure to record only means
/// the files are not refreshed automatically).
pub fn record_claude_dir(path: &Path, dir: &Path) {
    let mut rec = load(path);
    if rec.add_claude_dir(dir) {
        let _ = save(path, &rec);
    }
}

/// Record an `AGENTS.md` / `GEMINI.md` file, as [`record_claude_dir`].
pub fn record_agents_file(path: &Path, file: &Path) {
    let mut rec = load(path);
    if rec.add_agents_file(file) {
        let _ = save(path, &rec);
    }
}

/// What kind of file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// The `astral-testing` skill or the `astral-tester` subagent (Claude Code).
    Skills,
    /// The Astral section of an `AGENTS.md` / `GEMINI.md`.
    Instructions,
}

/// One managed file that is not this version's text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Outdated {
    pub path: PathBuf,
    pub kind: Kind,
}

/// An `AGENTS.md` whose Astral section differs from this version's: `Some(true)`
/// outdated, `Some(false)` current, `None` when the file has no (or broken)
/// markers and is not ours to touch.
#[must_use]
pub fn instructions_outdated(text: &str) -> Option<bool> {
    if text.matches(instructions::BEGIN).count() != 1 || text.matches(instructions::END).count() != 1 {
        return None;
    }
    match instructions::merge(Some(text), instructions::SECTION) {
        Ok(instructions::Outcome::Changed(_)) => Some(true),
        Ok(instructions::Outcome::Unchanged) => Some(false),
        Err(_) => None,
    }
}

/// The managed files that are outdated, in the recorded places and `<home>/.claude`.
#[must_use]
pub fn outdated(rec: &Record, home: &Path) -> Vec<Outdated> {
    let mut out = Vec::new();
    for dir in rec.all_claude_dirs(home) {
        for f in skills::status(&dir) {
            if f.state == skills::State::Outdated {
                out.push(Outdated { path: f.path, kind: Kind::Skills });
            }
        }
    }
    for file in &rec.agents_files {
        if let fsops::Probe::Text(t) = fsops::probe(file) {
            if instructions_outdated(&t) == Some(true) {
                out.push(Outdated { path: file.clone(), kind: Kind::Instructions });
            }
        }
    }
    out
}

/// What [`refresh`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Refreshed {
    pub updated: Vec<Outdated>,
    pub backups: Vec<PathBuf>,
    /// `(file, why)` for what could not be written.
    pub failed: Vec<(PathBuf, String)>,
}

/// Replace every outdated managed file with this version's text, backing each
/// up first. Never creates a file, never touches one without the marker.
#[must_use]
pub fn refresh(rec: &Record, home: &Path, now: SystemTime) -> Refreshed {
    let stamp = fsops::timestamp(now);
    let mut out = Refreshed::default();
    for dir in rec.all_claude_dirs(home) {
        let (changes, failed) = skills::refresh(&dir, &stamp);
        for c in changes {
            out.backups.extend(c.backup);
            out.updated.push(Outdated { path: c.path, kind: Kind::Skills });
        }
        out.failed.extend(failed);
    }
    for file in &rec.agents_files {
        match refresh_instructions(file, &stamp, &mut out.backups) {
            Ok(true) => out.updated.push(Outdated { path: file.clone(), kind: Kind::Instructions }),
            Ok(false) => {}
            Err(e) => out.failed.push((file.clone(), e.to_string())),
        }
    }
    out
}

/// Replace the Astral section of `file` when it is outdated, pushing the
/// backup's path onto `backups`. `Ok(false)`: nothing to do (current, missing
/// or not ours).
fn refresh_instructions(file: &Path, stamp: &str, backups: &mut Vec<PathBuf>) -> Result<bool, SetupError> {
    // Nothing here follows a symlink or writes into a folder others can write (see `fsops::refresh_file`).
    let fsops::Probe::Text(text) = fsops::probe(file) else { return Ok(false) };
    if instructions_outdated(&text) != Some(true) {
        return Ok(false);
    }
    let Ok(instructions::Outcome::Changed(new)) = instructions::merge(Some(&text), instructions::SECTION) else { return Ok(false) };
    let backup = fsops::backup_path(file, stamp);
    match fsops::refresh_file(file, &text, &new, Some(&backup))? {
        fsops::Refresh::Written(b) => {
            backups.extend(b);
            Ok(true)
        }
        fsops::Refresh::Skipped(why) => Err(SetupError::Usage(why)),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::{Duration, UNIX_EPOCH};

    use super::*;

    const OLD_SECTION: &str = "## Astral (old)\nold text\n";

    fn old_managed(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, format!("---\nname: x\n---\n{}\nold body\n", skills::MARKER)).unwrap();
    }

    fn at() -> SystemTime {
        UNIX_EPOCH + Duration::from_secs(1_794_227_696)
    }

    #[test]
    fn an_old_managed_skill_is_updated_with_a_backup_and_a_missing_one_is_not_created() {
        let home = tempfile::tempdir().unwrap();
        let skill = home.path().join(".claude/skills/astral-testing/SKILL.md");
        old_managed(&skill);
        let agent = home.path().join(".claude/agents/astral-tester.md");
        let rec = Record::default();
        assert_eq!(outdated(&rec, home.path()), vec![Outdated { path: skill.clone(), kind: Kind::Skills }]);
        let r = refresh(&rec, home.path(), at());
        assert_eq!(r.updated.len(), 1, "{r:?}");
        assert_eq!(r.backups.len(), 1);
        assert!(fs::read_to_string(&r.backups[0]).unwrap().contains("old body"));
        assert!(fs::read_to_string(&skill).unwrap().starts_with("---\n") && !fs::read_to_string(&skill).unwrap().contains("old body"));
        assert!(!agent.exists(), "a file the person never installed is not created");
        assert!(outdated(&rec, home.path()).is_empty());
        assert!(refresh(&rec, home.path(), at()).updated.is_empty());
    }

    #[test]
    fn a_file_without_the_marker_is_never_touched() {
        let home = tempfile::tempdir().unwrap();
        let skill = home.path().join(".claude/skills/astral-testing/SKILL.md");
        fs::create_dir_all(skill.parent().unwrap()).unwrap();
        fs::write(&skill, "my own skill\n").unwrap();
        let agents = home.path().join("proj/AGENTS.md");
        fs::create_dir_all(agents.parent().unwrap()).unwrap();
        fs::write(&agents, "# mine, no Astral markers\n").unwrap();
        let rec = Record { agents_files: vec![agents.clone()], ..Record::default() };
        assert!(outdated(&rec, home.path()).is_empty());
        let r = refresh(&rec, home.path(), at());
        assert!(r.updated.is_empty() && r.failed.is_empty());
        assert_eq!(fs::read_to_string(&skill).unwrap(), "my own skill\n");
        assert_eq!(fs::read_to_string(&agents).unwrap(), "# mine, no Astral markers\n");
    }

    #[test]
    fn a_recorded_project_directory_and_agents_md_are_refreshed() {
        let home = tempfile::tempdir().unwrap();
        let proj = home.path().join("proj");
        let skill = proj.join(".claude/skills/astral-testing/SKILL.md");
        old_managed(&skill);
        let agents = proj.join("AGENTS.md");
        let old = format!("# Mine\n\n{}\n{}\n{}", instructions::BEGIN, OLD_SECTION, instructions::END);
        fs::write(&agents, &old).unwrap();
        let rec = Record { claude_dirs: vec![proj.join(".claude")], agents_files: vec![agents.clone()], ..Record::default() };
        assert_eq!(outdated(&rec, home.path()).len(), 2);
        let r = refresh(&rec, home.path(), at());
        assert_eq!(r.updated.len(), 2, "{r:?}");
        let text = fs::read_to_string(&agents).unwrap();
        assert!(text.starts_with("# Mine\n") && !text.contains("old text") && text.contains("astral://whats-new"), "{text}");
        assert!(r.backups.iter().any(|b| fs::read_to_string(b).is_ok_and(|t| t.contains("old text"))));
    }

    #[cfg(unix)]
    #[test]
    fn an_automatic_refresh_skips_a_symlinked_or_shared_file_and_says_so() {
        use std::os::unix::fs::PermissionsExt as _;
        let home = tempfile::tempdir().unwrap();
        let old = format!("# Mine\n\n{}\n{}\n{}", instructions::BEGIN, OLD_SECTION, instructions::END);
        // A symlinked AGENTS.md (swapped in after it was recorded): the target is not written.
        let proj = home.path().join("proj");
        fs::create_dir_all(&proj).unwrap();
        let elsewhere = home.path().join("elsewhere.md");
        fs::write(&elsewhere, &old).unwrap();
        let link = proj.join("AGENTS.md");
        std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
        // A real file in a folder anyone can write (group write alone is trusted in a
        // user-private group, as on most Linux systems, so the test uses world write).
        let shared = home.path().join("shared");
        fs::create_dir_all(&shared).unwrap();
        let agents = shared.join("AGENTS.md");
        fs::write(&agents, &old).unwrap();
        fs::set_permissions(&shared, fs::Permissions::from_mode(0o777)).unwrap();
        // A skill whose file is a symlink to a managed, outdated one.
        let skill_dir = home.path().join(".claude/skills/astral-testing");
        fs::create_dir_all(&skill_dir).unwrap();
        let real_skill = home.path().join("dot-skill.md");
        old_managed(&real_skill);
        let before = fs::read_to_string(&real_skill).unwrap();
        std::os::unix::fs::symlink(&real_skill, skill_dir.join("SKILL.md")).unwrap();

        let rec = Record { agents_files: vec![link.clone(), agents.clone()], ..Record::default() };
        let r = refresh(&rec, home.path(), at());
        assert!(r.updated.is_empty(), "{r:?}");
        assert_eq!(r.failed.len(), 3, "each skip is reported: {r:?}");
        assert_eq!(fs::read_to_string(&elsewhere).unwrap(), old, "a symlink's target is never written");
        assert_eq!(fs::read_to_string(&agents).unwrap(), old, "a folder others can write is never written to");
        assert_eq!(fs::read_to_string(&real_skill).unwrap(), before);
        assert!(r.backups.is_empty());
    }

    #[test]
    fn the_record_round_trips_and_a_bad_file_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("astral").join(FILE);
        assert_eq!(load(&path), Record::default());
        record_claude_dir(&path, Path::new("/p/.claude"));
        record_claude_dir(&path, Path::new("/p/.claude"));
        record_agents_file(&path, Path::new("/p/AGENTS.md"));
        let rec = load(&path);
        assert_eq!((rec.claude_dirs.len(), rec.agents_files.len()), (1, 1));
        fs::write(&path, "{nope").unwrap();
        assert_eq!(load(&path), Record::default());
    }
}
