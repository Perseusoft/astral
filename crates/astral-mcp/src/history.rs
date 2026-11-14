//! Run history of saved tests (#36): one line per finished replay, per test
//! and env, kept on this machine only (never in the repo).
//!
//! The file is `<data_dir>/astral/test-history.jsonl` (next to
//! `test-runs/`), JSON lines appended as runs end, 0600. It outlives the run
//! folders (which are pruned to the newest `testRunsKeep`) and is compacted
//! to the newest [`MAX_ENTRIES`] lines once it grows past [`COMPACT_BYTES`].
//! Each line is small and holds no page content: test id, env, project,
//! status, ids and times.

use std::collections::BTreeMap;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

pub const HISTORY_FILE: &str = "test-history.jsonl";
/// Lines kept when the file is compacted.
pub const MAX_ENTRIES: usize = 5000;
/// Compact once the file is larger than this.
pub const COMPACT_BYTES: u64 = 2 * 1024 * 1024;
/// Most entries a query returns.
pub const MAX_LIMIT: usize = 200;

/// Appends and compactions of this process, one at a time.
static LOCK: Mutex<()> = Mutex::new(());

/// One finished replay.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub test_id: String,
    /// The env name it ran against (`url` for a bare base URL), if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    /// The project folder of the test, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_root: Option<String>,
    /// `passed` | `failed` | `stopped`.
    pub status: String,
    /// The replay id (`play-…`).
    pub run_id: String,
    /// The run folder id (`test_run_get`), when a report was written.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_id: Option<String>,
    /// When it started, epoch ms.
    pub at: i64,
    pub duration_ms: u64,
    /// The collection run it was part of.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection_run_id: Option<String>,
    /// The project's commit when it ran (40 hex), if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git_head: Option<String>,
    /// The tree had uncommitted changes when it ran.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub git_dirty: bool,
}

/// `<data_dir>/astral/test-history.jsonl`, from the test runs folder
/// (`<data_dir>/astral/test-runs`).
#[must_use]
pub fn history_path(runs_root: &Path) -> PathBuf {
    runs_root.parent().unwrap_or(runs_root).join(HISTORY_FILE)
}

/// Append one entry (creating the file 0600), compacting when large.
///
/// # Errors
///
/// I/O.
pub fn append(path: &Path, entry: &HistoryEntry) -> std::io::Result<()> {
    let _g = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut line = serde_json::to_vec(entry).map_err(std::io::Error::other)?;
    line.push(b'\n');
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    f.write_all(&line)?;
    f.flush()?;
    drop(f);
    if std::fs::metadata(path).is_ok_and(|m| m.len() > COMPACT_BYTES) {
        compact(path, MAX_ENTRIES)?;
    }
    Ok(())
}

/// Keep only the newest `keep` lines (atomic rewrite).
fn compact(path: &Path, keep: usize) -> std::io::Result<()> {
    let all = read_all(path);
    let start = all.len().saturating_sub(keep);
    let mut out = Vec::new();
    for e in &all[start..] {
        out.extend(serde_json::to_vec(e).map_err(std::io::Error::other)?);
        out.push(b'\n');
    }
    crate::testrun::write_private(path, &out)
}

/// Every readable entry, oldest first. Bad lines are skipped.
#[must_use]
pub fn read_all(path: &Path) -> Vec<HistoryEntry> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    text.lines().filter(|l| !l.trim().is_empty()).filter_map(|l| serde_json::from_str(l).ok()).collect()
}

/// Which entries a query wants.
#[derive(Debug, Clone, Default)]
pub struct Filter<'a> {
    pub test_id: Option<&'a str>,
    pub env: Option<&'a str>,
    /// Only entries of this project (compared as folders); entries without a
    /// project match only when this is `None`.
    pub project_root: Option<&'a Path>,
}

impl Filter<'_> {
    fn matches(&self, e: &HistoryEntry) -> bool {
        self.test_id.is_none_or(|t| e.test_id == t)
            && self.env.is_none_or(|v| e.env.as_deref() == Some(v))
            && self.project_root.is_none_or(|p| e.project_root.as_deref().is_some_and(|r| r == p.to_string_lossy() || crate::project::same_dir(Path::new(r), p)))
    }
}

/// The newest `limit` (1..=[`MAX_LIMIT`]) entries matching `filter`, newest first.
#[must_use]
pub fn query(path: &Path, filter: &Filter<'_>, limit: usize) -> Vec<HistoryEntry> {
    let mut v: Vec<HistoryEntry> = read_all(path).into_iter().filter(|e| filter.matches(e)).collect();
    v.sort_by_key(|e| std::cmp::Reverse(e.at));
    v.truncate(limit.clamp(1, MAX_LIMIT));
    v
}

/// The newest `per_test` entries of every test matching `filter` (its
/// `test_id` ignored), newest first, by test id: the panel's dots.
#[must_use]
pub fn recent_by_test(path: &Path, filter: &Filter<'_>, per_test: usize) -> BTreeMap<String, Vec<HistoryEntry>> {
    let f = Filter { test_id: None, ..filter.clone() };
    let mut all: Vec<HistoryEntry> = read_all(path).into_iter().filter(|e| f.matches(e)).collect();
    all.sort_by_key(|e| std::cmp::Reverse(e.at));
    let per = per_test.clamp(1, 50);
    let mut out: BTreeMap<String, Vec<HistoryEntry>> = BTreeMap::new();
    for e in all {
        let v = out.entry(e.test_id.clone()).or_default();
        if v.len() < per {
            v.push(e);
        }
    }
    out
}

/// `status at env runId` — one line of `test_history`.
#[must_use]
pub fn line(e: &HistoryEntry) -> String {
    format!(
        "{} {} env {} {}ms {}{}",
        crate::testrun::utc_string(e.at),
        e.status,
        e.env.as_deref().unwrap_or("-"),
        e.duration_ms,
        e.report_id.as_deref().unwrap_or(&e.run_id),
        e.collection_run_id.as_deref().map(|c| format!(" (collection {c})")).unwrap_or_default()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(test: &str, env: &str, status: &str, at: i64) -> HistoryEntry {
        HistoryEntry {
            test_id: test.into(),
            env: Some(env.into()),
            project_root: Some("/repo".into()),
            status: status.into(),
            run_id: format!("play-{at}"),
            report_id: None,
            at,
            duration_ms: 10,
            collection_run_id: None,
            git_head: None,
            git_dirty: false,
        }
    }

    #[test]
    fn entries_are_appended_and_queried_per_test_and_env() {
        let dir = tempfile::tempdir().unwrap();
        let p = history_path(&dir.path().join("test-runs"));
        assert_eq!(p, dir.path().join(HISTORY_FILE));
        assert!(query(&p, &Filter::default(), 10).is_empty(), "no file yet");
        append(&p, &entry("login", "local", "passed", 1)).unwrap();
        append(&p, &entry("login", "prod", "failed", 2)).unwrap();
        append(&p, &entry("login", "local", "failed", 3)).unwrap();
        append(&p, &entry("home", "local", "passed", 4)).unwrap();
        std::fs::OpenOptions::new().append(true).open(&p).unwrap().write_all(b"not json\n").unwrap();
        let login = query(&p, &Filter { test_id: Some("login"), ..Filter::default() }, 10);
        assert_eq!(login.iter().map(|e| e.at).collect::<Vec<_>>(), [3, 2, 1], "newest first, bad lines skipped");
        let local = query(&p, &Filter { test_id: Some("login"), env: Some("local"), ..Filter::default() }, 1);
        assert_eq!((local.len(), local[0].status.as_str()), (1, "failed"));
        let other = query(&p, &Filter { project_root: Some(Path::new("/elsewhere")), ..Filter::default() }, 10);
        assert!(other.is_empty());
        let by = recent_by_test(&p, &Filter { env: Some("local"), ..Filter::default() }, 1);
        assert_eq!(by.keys().collect::<Vec<_>>(), ["home", "login"]);
        assert_eq!(by["login"][0].at, 3);
        assert!(line(&login[0]).contains("failed env local"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn compaction_keeps_the_newest() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join(HISTORY_FILE);
        for i in 0..20 {
            append(&p, &entry("t", "local", "passed", i)).unwrap();
        }
        compact(&p, 5).unwrap();
        let all = read_all(&p);
        assert_eq!(all.iter().map(|e| e.at).collect::<Vec<_>>(), [15, 16, 17, 18, 19]);
    }
}
