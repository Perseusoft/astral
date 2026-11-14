//! The git state of a project folder at a moment: the commit it is on and
//! whether the working tree has uncommitted changes. Recorded on every test
//! run (`report.json`) so a task can tell evidence for the code as it is now
//! from evidence for code that has since changed (`tasks.rs`).
//!
//! Only two read-only git commands run, with no shell and a short time
//! limit: `rev-parse HEAD` and `status --porcelain=v1`. Of the status only
//! the **number** of changed paths is kept: never a file name or content.
//! Not a repository, git missing, a timeout: `None`, not an error.

use std::io::Read as _;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// How long one git command may take.
const GIT_TIMEOUT: Duration = Duration::from_secs(4);
/// Most bytes of git output read (a huge `status` is only counted).
const MAX_OUTPUT: u64 = 8 * 1024 * 1024;

/// Where a project's repository was when something was recorded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitState {
    /// The full commit id (40 hex), `None` in a repository with no commit yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    /// Uncommitted changes (modified, staged or untracked paths).
    #[serde(default)]
    pub dirty: bool,
    /// How many paths changed (0 when clean).
    #[serde(default)]
    pub changed: u32,
}

impl GitState {
    /// The first 7 characters of the commit id.
    #[must_use]
    pub fn short_head(&self) -> Option<&str> {
        self.head.as_deref().map(|h| h.get(..7).unwrap_or(h))
    }

    /// One line for a person: `Commit abc1234, 2 uncommitted changes`.
    #[must_use]
    pub fn line(&self) -> String {
        let Some(h) = self.short_head() else { return "Commit unknown".into() };
        match self.changed {
            0 if !self.dirty => format!("Commit {h}, clean working tree"),
            0 => format!("Commit {h}, uncommitted changes"),
            1 => format!("Commit {h}, 1 uncommitted change"),
            n => format!("Commit {h}, {n} uncommitted changes"),
        }
    }
}

/// Run `git -C <root> <args>` and return its stdout, or `None` when git
/// failed, is missing or took too long.
fn git(root: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let mut cmd = Command::new("git");
    // `core.fsmonitor=false`: never run a hook program named by the
    // repository's own config. No optional locks: do not touch the index.
    cmd.arg("-C").arg(root).args(["-c", "core.fsmonitor=false"]).args(args);
    cmd.env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0");
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.take(MAX_OUTPUT).read_to_end(&mut buf);
        let _ = tx.send(buf);
    });
    if let Ok(buf) = rx.recv_timeout(GIT_TIMEOUT) {
        child.wait().is_ok_and(|s| s.success()).then_some(buf)
    } else {
        let _ = child.kill();
        let _ = child.wait();
        None
    }
}

/// The git state of `root`, or `None` when it is not a git repository (or
/// git cannot answer). Blocking: call it from `spawn_blocking`.
#[must_use]
pub fn snapshot(root: &Path) -> Option<GitState> {
    // The status first: it fails outside a repository, `rev-parse` also fails
    // in a repository with no commit, which is still a state worth recording.
    let status = git(root, &["status", "--porcelain=v1", "--untracked-files=normal"])?;
    let changed = u32::try_from(status.split(|b| *b == b'\n').filter(|l| !l.is_empty()).count()).unwrap_or(u32::MAX);
    let head = git(root, &["rev-parse", "HEAD"])
        .and_then(|o| String::from_utf8(o).ok())
        .map(|s| s.trim().to_owned())
        .filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|s| s.to_ascii_lowercase());
    Some(GitState { head, dirty: changed > 0, changed })
}

#[cfg(test)]
pub(crate) mod testutil {
    use std::path::Path;
    use std::process::Command;

    /// `git <args>` in `dir` with a fixed identity; panics on failure.
    pub fn git(dir: &Path, args: &[&str]) {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"])
            .args(args)
            .output()
            .expect("git runs");
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    /// A repository with one commit.
    pub fn repo() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        git(d.path(), &["init", "-q"]);
        std::fs::write(d.path().join("a.txt"), "a").unwrap();
        git(d.path(), &["add", "."]);
        git(d.path(), &["commit", "-q", "-m", "one"]);
        d
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_then_dirty_repository() {
        let d = testutil::repo();
        let s = snapshot(d.path()).expect("a repository");
        assert_eq!(s.head.as_deref().map(str::len), Some(40));
        assert!(!s.dirty);
        assert_eq!(s.changed, 0);
        std::fs::write(d.path().join("a.txt"), "changed").unwrap();
        std::fs::write(d.path().join("new.txt"), "x").unwrap();
        let s2 = snapshot(d.path()).unwrap();
        assert_eq!(s2.head, s.head);
        assert!(s2.dirty);
        assert_eq!(s2.changed, 2);
        assert!(s2.line().ends_with("2 uncommitted changes"), "{}", s2.line());
    }

    #[test]
    fn not_a_repository_is_none() {
        let d = tempfile::tempdir().unwrap();
        // A temp dir may sit inside a repo on a dev machine: only assert when it does not.
        if git(d.path(), &["rev-parse", "--git-dir"]).is_none() {
            assert_eq!(snapshot(d.path()), None);
        }
    }

    #[test]
    fn a_repository_without_commits_has_no_head() {
        let d = tempfile::tempdir().unwrap();
        testutil::git(d.path(), &["init", "-q"]);
        let s = snapshot(d.path()).unwrap();
        assert_eq!(s.head, None);
        assert_eq!(s.line(), "Commit unknown");
    }
}
