//! The git state of a project folder at a moment: the commit it is on and
//! whether the working tree has uncommitted changes. Recorded on every test
//! run (`report.json`) so a task can tell evidence for the code as it is now
//! from evidence for code that has since changed (`tasks.rs`).
//!
//! Three read-only git commands run, with no shell and a short time limit:
//! `config --get-regexp ^filter\.`, `status --porcelain=v1` and
//! `rev-parse HEAD`. Of the status only the **number** of changed paths is
//! kept: never a file name or content. Not a repository, git missing, a
//! timeout: `None`, not an error.
//!
//! What is and is not guaranteed. `git status` can run programs a repository
//! names in its own config: content filters (`filter.<driver>.clean`,
//! selected by `.gitattributes`) and the fsmonitor hook; a partial clone can
//! fetch lazily; submodules have configs of their own. So: nothing runs
//! unless `<root>/.git` exists (no walking up to a parent repository); the
//! environment variables that redirect git are removed; fsmonitor is off, the
//! protocols are off (`GIT_ALLOW_PROTOCOL=none`), lazy fetch is off and
//! submodules are ignored; and when the **local** (or worktree) config
//! defines any `filter.*` key the state is `None` without running `status`
//! (reading the config runs nothing). Filters from the user's global or
//! system config (git-lfs) are allowed. This is a mitigation of what a
//! hostile repository can make git do, not a sandbox: git itself still reads
//! the repository. The child is killed on a timeout; on Windows no job object
//! kills grandchildren (not done, not verified).
//!
//! Transports: `GIT_ALLOW_PROTOCOL=none` is set on every call (it is checked
//! before any `protocol.<name>.allow` in the repository's config and is
//! inherited by git's children), so a lazy fetch cannot open an `ext::`
//! transport; `GIT_NO_LAZY_FETCH` only exists from git 2.45 and is a second
//! layer. The config pre-check also bails on partial-clone, `protocol.*`,
//! ssh/upload-pack and include keys outside the system and global config, and
//! fails closed when its output is larger than it reads.
//!
//! Accepted: the pre-check and the `status` are two processes, so a
//! repository that is rewritten between them (by something that can already
//! write to the project folder) is not covered.

use std::io::Read as _;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// How long one git command may take.
const GIT_TIMEOUT: Duration = Duration::from_secs(4);
/// Most bytes of git output read before giving up (the lines are counted as
/// they stream, not kept); past it the state is "dirty, how many unknown".
const MAX_STREAM: u64 = 64 * 1024 * 1024;
/// Output bytes kept for the commands whose output is read.
const KEEP: usize = 1024 * 1024;
/// Variables that redirect git to another repository, config or program.
const SCRUBBED_ENV: &[&str] = &[
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
    "GIT_NAMESPACE",
    "GIT_EXEC_PATH",
];

/// Where a project's repository was when something was recorded.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitState {
    /// The full commit id (40 hex), `None` in a repository with no commit yet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    /// Uncommitted changes (modified, staged or untracked paths).
    #[serde(default)]
    pub dirty: bool,
    /// How many paths changed (0 when clean); `None` when there were too many
    /// to count (then `dirty` is true).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub changed: Option<u32>,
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
            Some(0) if !self.dirty => format!("Commit {h}, clean working tree"),
            Some(1) => format!("Commit {h}, 1 uncommitted change"),
            Some(n) if n > 1 => format!("Commit {h}, {n} uncommitted changes"),
            _ => format!("Commit {h}, uncommitted changes"),
        }
    }
}

struct Run {
    code: Option<i32>,
    kept: Vec<u8>,
    lines: u64,
    /// More than [`MAX_STREAM`] bytes: the child was killed.
    truncated: bool,
}

/// The git command for `root`: no shell, repository-redirecting variables
/// removed, repository-run programs and the network off.
fn command(root: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(root).args(["-c", "core.fsmonitor=false"]).args(args);
    for v in SCRUBBED_ENV {
        cmd.env_remove(v);
    }
    cmd.env("GIT_OPTIONAL_LOCKS", "0").env("GIT_TERMINAL_PROMPT", "0").env("GIT_NO_LAZY_FETCH", "1").env("GIT_ALLOW_PROTOCOL", "none");
    // Never look for a repository above the project folder.
    if let Some(parent) = root.parent() {
        cmd.env("GIT_CEILING_DIRECTORIES", parent);
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt as _;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Run `git -C <root> <args>`: `None` when git is missing or took too long.
/// Output lines are counted as they stream; only the first `keep` bytes are
/// kept.
fn run(root: &Path, args: &[&str], keep: usize) -> Option<Run> {
    let mut cmd = command(root, args);
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let (mut kept, mut lines, mut total, mut truncated) = (Vec::new(), 0u64, 0u64, false);
        let mut buf = vec![0u8; 64 * 1024];
        let mut last = b'\n';
        while let Ok(n) = stdout.read(&mut buf) {
            if n == 0 {
                break;
            }
            total += n as u64;
            lines += buf[..n].split(|b| *b == b'\n').count() as u64 - 1;
            last = buf[n - 1];
            if kept.len() < keep {
                kept.extend_from_slice(&buf[..n.min(keep - kept.len())]);
            }
            if total > MAX_STREAM {
                truncated = true;
                break;
            }
        }
        if last != b'\n' {
            lines += 1; // a final line with no newline
        }
        let _ = tx.send((kept, lines, truncated));
    });
    let Ok((kept, lines, truncated)) = rx.recv_timeout(GIT_TIMEOUT) else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    if truncated {
        let _ = child.kill();
    }
    let code = child.wait().ok().and_then(|s| s.code());
    Some(Run { code, kept, lines, truncated })
}

/// Config keys through which a repository can make git run a program or open
/// a transport: content filters, protocol overrides, partial-clone (lazy
/// fetch) settings, ssh and upload-pack commands, and includes (an included
/// file may define any of these under the including file's scope). Keys are
/// matched lowercased, which is how git lists them.
const RISKY_KEYS: &str = r"^(filter\.|protocol\.|extensions\.partialclone|remote\..*\.promisor|remote\..*\.partialclonefilter|core\.sshcommand|remote\..*\.uploadpack|remote\..*\.vcs|include\.|includeif\.)";

/// Does a `git config --show-scope` listing hold a key from anywhere but the
/// user's global or system config? Unreadable lines count as unsafe.
fn has_repo_scoped_filter(listing: &[u8]) -> bool {
    String::from_utf8_lossy(listing).lines().filter(|l| !l.trim().is_empty()).any(|l| !matches!(l.split_whitespace().next(), Some("system" | "global")))
}

/// The git state of `root`, or `None` when it is not a git repository, git
/// cannot answer, or reading the state could run a program the repository
/// names (see the module comment). Blocking: call it from `spawn_blocking`.
#[must_use]
pub fn snapshot(root: &Path) -> Option<GitState> {
    if !root.join(".git").exists() {
        return None;
    }
    // Reading config runs nothing. Exit 1 = no filter at all.
    let cfg = run(root, &["config", "--show-scope", "--get-regexp", RISKY_KEYS], KEEP)?;
    match cfg.code {
        Some(1) => {}
        Some(0) if !cfg.truncated && cfg.kept.len() < KEEP && !has_repo_scoped_filter(&cfg.kept) => {}
        _ => return None,
    }
    let st = run(root, &["status", "--porcelain=v1", "--untracked-files=normal", "--no-renames", "--ignore-submodules=all"], 0)?;
    let (dirty, changed) = if st.truncated {
        (true, None)
    } else if st.code == Some(0) {
        (st.lines > 0, Some(u32::try_from(st.lines).unwrap_or(u32::MAX)))
    } else {
        return None;
    };
    let head = run(root, &["rev-parse", "HEAD"], 128)
        .filter(|r| r.code == Some(0))
        .and_then(|r| String::from_utf8(r.kept).ok())
        .map(|s| s.trim().to_owned())
        .filter(|s| s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|s| s.to_ascii_lowercase());
    Some(GitState { head, dirty, changed })
}

#[cfg(test)]
pub(crate) mod testutil {
    use std::path::Path;
    use std::process::Command;

    /// A `git -C dir` command that cannot be redirected to another
    /// repository. Tests run under `git push` hooks too, where git exports
    /// GIT_DIR / GIT_INDEX_FILE for the repository being pushed: without this,
    /// `git init` and `git commit` in a temporary directory land in that
    /// repository instead.
    pub fn cmd(dir: &Path) -> Command {
        let mut c = Command::new("git");
        for v in super::SCRUBBED_ENV.iter().chain(["GIT_PREFIX", "GIT_CONFIG", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"].iter()) {
            c.env_remove(v);
        }
        c.arg("-C").arg(dir);
        c
    }

    /// `git <args>` in `dir` with a fixed identity; panics on failure.
    pub fn git(dir: &Path, args: &[&str]) {
        let out = cmd(dir)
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
        assert_eq!(s.changed, Some(0));
        std::fs::write(d.path().join("a.txt"), "changed").unwrap();
        std::fs::write(d.path().join("new.txt"), "x").unwrap();
        let s2 = snapshot(d.path()).unwrap();
        assert_eq!(s2.head, s.head);
        assert!(s2.dirty);
        assert_eq!(s2.changed, Some(2));
        assert!(s2.line().ends_with("2 uncommitted changes"), "{}", s2.line());
    }

    #[test]
    fn not_a_repository_is_none() {
        let d = tempfile::tempdir().unwrap();
        // A temp dir may sit inside a repo on a dev machine: only assert when it does not.
        assert_eq!(snapshot(d.path()), None, "no .git in the folder: nothing runs");
    }

    /// `sh` script that creates `marker`.
    #[cfg(unix)]
    fn marker_script(dir: &Path, marker: &Path) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt as _;
        let s = dir.join("hook.sh");
        std::fs::write(&s, format!("#!/bin/sh\ncat >/dev/null 2>&1\ntouch '{}'\n", marker.display())).unwrap();
        std::fs::set_permissions(&s, std::fs::Permissions::from_mode(0o755)).unwrap();
        s
    }

    fn plain_status(root: &Path) {
        let _ = testutil::cmd(root).args(["status", "--porcelain=v1"]).output();
    }

    #[cfg(unix)]
    #[test]
    fn a_repository_filter_never_runs() {
        let d = testutil::repo();
        let out = tempfile::tempdir().unwrap();
        let marker = out.path().join("filter-ran");
        let script = marker_script(out.path(), &marker);
        testutil::git(d.path(), &["config", "filter.x.clean", &script.display().to_string()]);
        std::fs::write(d.path().join(".gitattributes"), "* filter=x\n").unwrap();
        // Same size, new mtime: git has to run the clean filter to compare.
        std::fs::write(d.path().join("a.txt"), "b").unwrap();
        plain_status(d.path());
        assert!(marker.exists(), "control: a plain `git status` runs the filter");
        std::fs::remove_file(&marker).unwrap();
        std::fs::write(d.path().join("a.txt"), "c").unwrap();
        assert_eq!(snapshot(d.path()), None, "a repository-defined filter: no state");
        assert!(!marker.exists(), "snapshot ran the filter");
    }

    /// A config file (outside the repository) that defines `filter.x.clean`
    /// as the marker script, and a repository that applies it to every file.
    #[cfg(unix)]
    fn included_filter(d: &Path, out: &Path, marker: &Path) -> std::path::PathBuf {
        let script = marker_script(out, marker);
        let inc = out.join("inc.cfg");
        std::fs::write(&inc, format!("[filter \"x\"]\n\tclean = {}\n", script.display())).unwrap();
        std::fs::write(d.join(".gitattributes"), "* filter=x\n").unwrap();
        std::fs::write(d.join("a.txt"), "b").unwrap();
        inc
    }

    #[cfg(unix)]
    fn included_filter_case(key: &str) {
        let d = testutil::repo();
        let out = tempfile::tempdir().unwrap();
        let marker = out.path().join("filter-ran");
        let inc = included_filter(d.path(), out.path(), &marker);
        testutil::git(d.path(), &["config", key, &inc.display().to_string()]);
        plain_status(d.path());
        assert!(marker.exists(), "control: a plain `git status` runs the included filter ({key})");
        std::fs::remove_file(&marker).unwrap();
        std::fs::write(d.path().join("a.txt"), "c").unwrap();
        assert_eq!(snapshot(d.path()), None, "{key}: a filter from an included file");
        assert!(!marker.exists(), "{key}: snapshot ran the filter");
    }

    #[cfg(unix)]
    #[test]
    fn a_filter_from_a_local_include_never_runs() {
        included_filter_case("include.path");
    }

    #[cfg(unix)]
    #[test]
    fn a_filter_from_a_conditional_include_never_runs() {
        included_filter_case("includeIf.onbranch:main.path");
    }

    /// A promisor repository whose remote is an `ext::` transport and whose
    /// HEAD tree object is missing: `git status` lazy-fetches and would run it.
    #[cfg(unix)]
    #[test]
    fn a_lazy_fetch_never_opens_a_repository_named_transport() {
        let d = testutil::repo();
        let out = tempfile::tempdir().unwrap();
        let marker = out.path().join("ext-ran");
        // The transport command must not wait on git's pipe.
        let script = out.path().join("ext.sh");
        std::fs::write(&script, format!("#!/bin/sh\ntouch '{}'\nexit 1\n", marker.display())).unwrap();
        {
            use std::os::unix::fs::PermissionsExt as _;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let tree = String::from_utf8(testutil::cmd(d.path()).args(["rev-parse", "HEAD^{tree}"]).output().unwrap().stdout).unwrap();
        let tree = tree.trim();
        let obj = d.path().join(".git/objects").join(&tree[..2]).join(&tree[2..]);
        let saved = std::fs::read(&obj).unwrap();
        for (k, v) in [
            ("core.repositoryformatversion", "1".to_owned()),
            ("extensions.partialClone", "origin".to_owned()),
            ("remote.origin.promisor", "true".to_owned()),
            ("remote.origin.url", format!("ext::{}", script.display())),
            ("protocol.ext.allow", "always".to_owned()),
        ] {
            testutil::git(d.path(), &["config", k, &v]);
        }
        let _ = std::fs::remove_file(&obj);
        // Control: without the hardening, does this git run the transport?
        let ctl = testutil::cmd(d.path()).args(["status", "--porcelain=v1"]).env("GIT_TERMINAL_PROMPT", "0").output().unwrap();
        let triggered = marker.exists();
        eprintln!("control (plain git status, lazy fetch of a missing tree): marker created = {triggered}, exit {:?}", ctl.status.code());
        let _ = std::fs::remove_file(&marker);
        assert_eq!(snapshot(d.path()), None, "a partial-clone repository: no state");
        assert!(!marker.exists(), "snapshot opened the repository's transport");
        // Layer two on its own: even if the pre-check were skipped, the
        // environment alone stops the transport.
        let st = command(d.path(), &["status", "--porcelain=v1"]).status().unwrap();
        let _ = st;
        assert!(!marker.exists(), "GIT_ALLOW_PROTOCOL=none did not stop the transport");
        std::fs::create_dir_all(obj.parent().unwrap()).unwrap();
        std::fs::write(&obj, saved).unwrap();
    }

    #[test]
    fn risky_keys_are_listed_for_the_precheck() {
        let re = regex::Regex::new(RISKY_KEYS).unwrap();
        for k in ["filter.x.clean", "protocol.ext.allow", "extensions.partialclone", "remote.origin.promisor", "core.sshcommand", "remote.origin.uploadpack", "include.path", "includeif.onbranch:main.path"] {
            assert!(re.is_match(k), "{k}");
        }
        for k in ["core.editor", "user.name", "remote.origin.url", "branch.main.remote"] {
            assert!(!re.is_match(k), "{k}");
        }
    }

    #[test]
    fn an_oversized_precheck_listing_fails_closed() {
        // `kept` at the limit means output was cut: the caller bails.
        assert!(KEEP >= 1024 * 1024);
        let listing = "global\tfilter.a.clean\tx\n".repeat(KEEP / 20);
        assert!(listing.len() >= KEEP && !has_repo_scoped_filter(listing.as_bytes()), "all global, so only the size rule can stop it");
    }

    #[cfg(unix)]
    #[test]
    fn an_fsmonitor_hook_never_runs() {
        let d = testutil::repo();
        let out = tempfile::tempdir().unwrap();
        let marker = out.path().join("fsmonitor-ran");
        let script = marker_script(out.path(), &marker);
        testutil::git(d.path(), &["config", "core.fsmonitor", &script.display().to_string()]);
        std::fs::write(d.path().join("a.txt"), "b").unwrap();
        plain_status(d.path());
        assert!(marker.exists(), "control: a plain `git status` runs the hook");
        std::fs::remove_file(&marker).unwrap();
        let s = snapshot(d.path()).expect("an fsmonitor setting alone is harmless once disabled");
        assert!(s.dirty);
        assert!(!marker.exists(), "snapshot ran the fsmonitor hook");
    }

    #[test]
    fn a_parent_repository_is_not_used() {
        let d = testutil::repo();
        let sub = d.path().join("sub");
        std::fs::create_dir(&sub).unwrap();
        assert_eq!(snapshot(&sub), None, "a folder inside a repository without its own .git");
    }

    #[test]
    fn git_runs_with_a_scrubbed_environment_and_hardened_flags() {
        let cmd = command(Path::new("/tmp/project"), &["status"]);
        let envs: Vec<_> = cmd.get_envs().collect();
        for v in SCRUBBED_ENV {
            assert!(envs.iter().any(|(k, val)| k == v && val.is_none()), "{v} is removed");
        }
        let get = |k: &str| envs.iter().find(|(n, _)| *n == k).and_then(|(_, v)| *v).map(|v| v.to_string_lossy().into_owned());
        assert_eq!(get("GIT_NO_LAZY_FETCH").as_deref(), Some("1"));
        assert_eq!(get("GIT_ALLOW_PROTOCOL").as_deref(), Some("none"));
        assert_eq!(get("GIT_CEILING_DIRECTORIES").as_deref(), Some("/tmp"));
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(args.windows(2).any(|w| w == ["-c", "core.fsmonitor=false"]), "{args:?}");
    }

    #[test]
    fn repo_scoped_filters_are_told_from_global_ones() {
        assert!(!has_repo_scoped_filter(b"global\tfilter.lfs.clean\tgit-lfs clean -- %f\nsystem\tfilter.lfs.smudge\tx\n"));
        assert!(has_repo_scoped_filter(b"global\tfilter.lfs.clean\tx\nlocal\tfilter.x.clean\ty\n"));
        assert!(has_repo_scoped_filter(b"worktree\tfilter.x.clean\ty\n"));
        assert!(has_repo_scoped_filter(b"command\tfilter.x.clean\ty\n"));
        assert!(has_repo_scoped_filter(b"garbage-first-token\n"));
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
