//! `cargo xtask bump X.Y.Z` — every place the app version lives, in one go.
//!
//! What a release bump has to touch, measured from the two hand-made ones
//! (`a876dd1` for 0.1.9, `a053a87` for 0.1.10 — 27 files each):
//!
//! | File | String |
//! |------|--------|
//! | `Cargo.toml` | `version = "X"` under `[workspace.package]` — every crate inherits it |
//! | `apps/desktop/src-tauri/tauri.conf.json` | `"version": "X"` — what the updater compares |
//! | `crates/prism/tests/snapshots/*.json` | `"engine": "prism/X"` — `prism::Mark::ENGINE` is `concat!("prism/", CARGO_PKG_VERSION)` |
//!
//! plus `CHANGELOG.md` (`[Unreleased]` → `[X] - date`) and `Cargo.lock`, whose
//! workspace entries carry the version too. The lockfile is committed: the
//! release workflow builds with `--locked`, so a stale one fails the release.
//!
//! Every new file content is computed first and validated; nothing is written
//! unless all of them succeed.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::Command;

use semver::Version;

use crate::changelog;

pub const WORKSPACE_MANIFEST: &str = "Cargo.toml";
pub const TAURI_CONF: &str = "apps/desktop/src-tauri/tauri.conf.json";
pub const SNAPSHOT_DIR: &str = "crates/prism/tests/snapshots";
pub const CHANGELOG: &str = "CHANGELOG.md";
/// The hand-written "what changed for agents" text the MCP server shows (#167).
/// Its first line is `New in X.Y.Z`; no tool rewrites it.
pub const WHATS_NEW: &str = "crates/astral-mcp/whats-new.md";

/// The version named by the first line of `whats-new.md` (`New in X.Y.Z`).
///
/// # Errors
///
/// When the first line is not `New in <semver>`.
pub fn whats_new_version(text: &str) -> Result<Version, String> {
    let first = text.lines().next().unwrap_or_default().trim();
    let v = first
        .strip_prefix("New in ")
        .ok_or_else(|| format!("{WHATS_NEW} must start with `New in X.Y.Z`, found {first:?}"))?;
    Version::parse(v.trim()).map_err(|e| format!("{WHATS_NEW}: {v:?} is not a semver version: {e}"))
}

/// One file's new content.
#[derive(Debug)]
pub struct Edit {
    /// Relative to the repository root.
    pub path: PathBuf,
    pub after: String,
    /// What changes, for the dry run.
    pub summary: String,
}

#[derive(Debug)]
pub struct Plan {
    pub current: Version,
    pub new: Version,
    pub edits: Vec<Edit>,
    /// Files no tool can rewrite: the human must, before committing.
    pub notices: Vec<String>,
}

fn read(root: &Path, rel: &str) -> Result<String, String> {
    std::fs::read_to_string(root.join(rel)).map_err(|e| format!("cannot read {rel}: {e}"))
}

/// The `version = "..."` line of `[workspace.package]`, as (line index, value).
fn workspace_version_line(manifest: &str) -> Result<(usize, String), String> {
    let mut in_section = false;
    for (i, line) in manifest.lines().enumerate() {
        let t = line.trim();
        if t.starts_with('[') {
            in_section = t == "[workspace.package]";
            continue;
        }
        if !in_section {
            continue;
        }
        if let Some(rest) = t.strip_prefix("version") {
            let value = rest
                .trim_start()
                .strip_prefix('=')
                .map(str::trim)
                .and_then(|v| v.strip_prefix('"'))
                .and_then(|v| v.strip_suffix('"'))
                .ok_or_else(|| format!("unexpected version line in Cargo.toml: {line}"))?;
            return Ok((i, value.to_owned()));
        }
    }
    Err("Cargo.toml has no `version` under [workspace.package]".into())
}

/// The version every crate in the workspace inherits.
///
/// # Errors
///
/// When the manifest has no `[workspace.package] version`, or it is not semver.
pub fn current_version(root: &Path) -> Result<Version, String> {
    let (_, v) = workspace_version_line(&read(root, WORKSPACE_MANIFEST)?)?;
    Version::parse(&v).map_err(|e| format!("Cargo.toml version {v:?} is not semver: {e}"))
}

/// Replace one line, keeping the file's own line endings and trailing newline.
fn replace_line(text: &str, index: usize, new_line: &str) -> String {
    let mut out = String::with_capacity(text.len() + 8);
    for (i, line) in text.split_inclusive('\n').enumerate() {
        if i == index {
            out.push_str(new_line);
            if line.ends_with("\r\n") {
                out.push_str("\r\n");
            } else if line.ends_with('\n') {
                out.push('\n');
            }
        } else {
            out.push_str(line);
        }
    }
    out
}

pub fn bump_workspace_manifest(text: &str, current: &str, new: &str) -> Result<String, String> {
    let (index, value) = workspace_version_line(text)?;
    if value != current {
        return Err(format!("Cargo.toml says {value}, expected {current}"));
    }
    let old_line = text.lines().nth(index).unwrap_or_default();
    let indent = &old_line[..old_line.len() - old_line.trim_start().len()];
    Ok(replace_line(text, index, &format!("{indent}version = \"{new}\"")))
}

/// The app's own `"version"` is the top-level key; anything else in the file
/// with that name (none today) is left alone because only a two-space-indented
/// key is a top-level one in this file's formatting — and the result is
/// re-parsed to prove it.
pub fn bump_tauri_conf(text: &str, current: &str, new: &str) -> Result<String, String> {
    let needle = format!("  \"version\": \"{current}\"");
    let index = text
        .lines()
        .position(|l| l.trim_end_matches(',') == needle)
        .ok_or_else(|| format!("{TAURI_CONF} has no top-level \"version\": \"{current}\" (out of step with Cargo.toml?)"))?;
    let old_line = text.lines().nth(index).unwrap_or_default();
    let comma = if old_line.ends_with(',') { "," } else { "" };
    let out = replace_line(text, index, &format!("  \"version\": \"{new}\"{comma}"));
    let version = top_level_json_string(&out, "version")
        .ok_or_else(|| format!("{TAURI_CONF}: could not read the version back after editing"))?;
    if version != new {
        return Err(format!("{TAURI_CONF}: edited the wrong \"version\" key"));
    }
    Ok(out)
}

/// The value of a top-level string key of a pretty-printed JSON object, without
/// a JSON dependency: the first two-space-indented `"key": "value"` line.
pub fn top_level_json_string(text: &str, key: &str) -> Option<String> {
    let prefix = format!("  \"{key}\": \"");
    text.lines().find_map(|l| {
        let rest = l.strip_prefix(&prefix)?;
        let end = rest.find('"')?;
        Some(rest[..end].to_owned())
    })
}

/// Snapshot files that carry the engine string. Errors on a snapshot pinned to
/// some third version: that is a stale snapshot, and a bump is the wrong moment
/// to paper over it.
pub fn bump_snapshot(name: &str, text: &str, current: &str, new: &str) -> Result<Option<String>, String> {
    let old = format!("\"prism/{current}\"");
    if text.contains(&old) {
        return Ok(Some(text.replace(&old, &format!("\"prism/{new}\""))));
    }
    if let Some(at) = text.find("\"prism/") {
        let tail: String = text[at..].chars().take(24).collect();
        return Err(format!(
            "{SNAPSHOT_DIR}/{name} carries {tail}… instead of prism/{current}; regenerate it before bumping"
        ));
    }
    Ok(None)
}

fn snapshot_files(root: &Path) -> Result<Vec<PathBuf>, String> {
    let dir = root.join(SNAPSHOT_DIR);
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .map_err(|e| format!("cannot list {SNAPSHOT_DIR}: {e}"))?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    Ok(files)
}

/// Compute every edit for `new`, validating as it goes.
///
/// `require_notes` is the "[Unreleased] must not be empty" rule; it is only
/// off for tests that plan against the live repository.
///
/// # Errors
///
/// When `new` is not greater than the current version, the version sources
/// disagree with each other, or the changelog cannot be released.
pub fn plan(root: &Path, new: &Version, date: &str, require_notes: bool) -> Result<Plan, String> {
    let current = current_version(root)?;
    if *new <= current {
        return Err(format!("{new} is not greater than the current version {current}"));
    }
    let (cur, nv) = (current.to_string(), new.to_string());
    let mut edits = Vec::new();

    let manifest = read(root, WORKSPACE_MANIFEST)?;
    edits.push(Edit {
        path: WORKSPACE_MANIFEST.into(),
        after: bump_workspace_manifest(&manifest, &cur, &nv)?,
        summary: format!("[workspace.package] version = \"{cur}\" -> \"{nv}\""),
    });

    let conf = read(root, TAURI_CONF)?;
    edits.push(Edit {
        path: TAURI_CONF.into(),
        after: bump_tauri_conf(&conf, &cur, &nv)?,
        summary: format!("\"version\": \"{cur}\" -> \"{nv}\""),
    });

    for path in snapshot_files(root)? {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
        let text = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {name}: {e}"))?;
        if let Some(after) = bump_snapshot(&name, &text, &cur, &nv)? {
            edits.push(Edit {
                path: Path::new(SNAPSHOT_DIR).join(&name),
                after,
                summary: format!("\"engine\": \"prism/{cur}\" -> \"prism/{nv}\""),
            });
        }
    }

    let log = read(root, CHANGELOG)?;
    let unreleased = changelog::section(&log, "Unreleased")
        .ok_or("CHANGELOG.md has no `## [Unreleased]` section")?;
    if require_notes && !changelog::has_entries(&unreleased) {
        return Err(
            "CHANGELOG.md [Unreleased] is empty. Write what this release changes for users, then bump.".into(),
        );
    }
    edits.push(Edit {
        path: CHANGELOG.into(),
        after: changelog::release(&log, &nv, &cur, date)?,
        summary: format!("[Unreleased] -> [{nv}] - {date}, fresh [Unreleased] above it"),
    });

    let mut notices = Vec::new();
    let wn = read(root, WHATS_NEW)?;
    match whats_new_version(&wn)? {
        v if v == *new => {}
        v => notices.push(format!(
            "{WHATS_NEW} says `New in {v}`: rewrite it by hand for {nv} (what agents gain in this release), \
             or `cargo xtask preflight` will fail the release"
        )),
    }

    Ok(Plan { current, new: new.clone(), edits, notices })
}

/// The dry-run listing.
pub fn describe(plan: &Plan, lockfile: bool) -> String {
    let mut s = format!("Bump {} -> {}\n\n", plan.current, plan.new);
    for edit in &plan.edits {
        let _ = writeln!(s, "  {:<55} {}", edit.path.display(), edit.summary);
    }
    if lockfile {
        let _ = writeln!(s, "  {:<55} cargo update --workspace --offline", "Cargo.lock");
    }
    let _ = writeln!(s, "\n{} tracked file(s) would change.", plan.edits.len());
    for n in &plan.notices {
        let _ = writeln!(s, "\nWARNING: manual edit needed: {n}");
    }
    s
}

/// Write every edit, then refresh `Cargo.lock`.
///
/// # Errors
///
/// When a file cannot be written, or when `Cargo.lock` cannot be refreshed: it
/// is committed and the release builds with `--locked`, so a lockfile that
/// still names the old version would fail the release instead of this command.
pub fn apply(root: &Path, plan: &Plan) -> Result<(), String> {
    for edit in &plan.edits {
        std::fs::write(root.join(&edit.path), &edit.after)
            .map_err(|e| format!("cannot write {}: {e}", edit.path.display()))?;
    }
    if root.join("Cargo.lock").exists() {
        let cargo = std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
        let status = Command::new(cargo)
            .args(["update", "--workspace", "--offline"])
            .current_dir(root)
            .status();
        match status {
            Ok(s) if s.success() => {}
            Ok(s) => {
                return Err(format!(
                    "`cargo update --workspace --offline` exited with {s}; Cargo.lock still names the old version (the release builds with --locked)"
                ))
            }
            Err(e) => return Err(format!("could not run cargo to refresh Cargo.lock: {e}")),
        }
    }
    Ok(())
}

/// Today's date (UTC) as `YYYY-MM-DD`, without a date crate.
pub fn today_utc() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let days = i64::try_from(secs / 86_400).unwrap_or(0);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Howard Hinnant's `civil_from_days`: days since 1970-01-01 → (year, month, day).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    // Both are in range by construction (1..=31, 1..=12).
    (y, u32::try_from(m).unwrap_or(1), u32::try_from(d).unwrap_or(1))
}

/// `YYYY-MM-DD`, checked for shape and plausible ranges.
pub fn is_iso_date(s: &str) -> bool {
    let parts: Vec<&str> = s.split('-').collect();
    matches!(parts.as_slice(), [y, m, d]
        if y.len() == 4 && m.len() == 2 && d.len() == 2
        && y.parse::<u32>().is_ok()
        && m.parse::<u32>().is_ok_and(|m| (1..=12).contains(&m))
        && d.parse::<u32>().is_ok_and(|d| (1..=31).contains(&d)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
    }

    #[test]
    fn the_workspace_version_line_is_found_only_under_workspace_package() {
        let toml = "[package]\nversion = \"9.9.9\"\n\n[workspace.package]\nversion = \"0.1.10\"\nedition = \"2021\"\n";
        let out = bump_workspace_manifest(toml, "0.1.10", "0.1.11").unwrap();
        assert_eq!(out, "[package]\nversion = \"9.9.9\"\n\n[workspace.package]\nversion = \"0.1.11\"\nedition = \"2021\"\n");
        assert!(bump_workspace_manifest(toml, "0.1.9", "0.1.11").is_err());
    }

    #[test]
    fn the_tauri_conf_top_level_version_is_rewritten_and_nothing_else() {
        let conf = "{\n  \"productName\": \"Astral\",\n  \"version\": \"0.1.10\",\n  \"plugins\": {\n    \"x\": { \"version\": \"0.1.10\" }\n  }\n}\n";
        let out = bump_tauri_conf(conf, "0.1.10", "0.1.11").unwrap();
        assert!(out.contains("  \"version\": \"0.1.11\",\n"));
        assert!(out.contains("{ \"version\": \"0.1.10\" }"));
        assert!(bump_tauri_conf(conf, "0.1.9", "0.1.11").is_err());
    }

    #[test]
    fn a_snapshot_on_the_current_engine_is_bumped_and_a_stale_one_refused() {
        let ok = "{\n  \"derived\": {\n    \"engine\": \"prism/0.1.10\"\n  }\n}\n";
        assert_eq!(
            bump_snapshot("a.json", ok, "0.1.10", "0.1.11").unwrap().unwrap(),
            "{\n  \"derived\": {\n    \"engine\": \"prism/0.1.11\"\n  }\n}\n"
        );
        assert!(bump_snapshot("b.json", "{}", "0.1.10", "0.1.11").unwrap().is_none());
        assert!(bump_snapshot("c.json", "\"engine\": \"prism/0.1.8\"", "0.1.10", "0.1.11").is_err());
        // 0.1.1 must not match inside 0.1.10.
        assert!(bump_snapshot("d.json", ok, "0.1.1", "0.1.2").is_err());
    }

    #[test]
    fn dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(20_760), (2026, 11, 3));
        assert_eq!(civil_from_days(19_782), (2024, 2, 29));
        assert!(is_iso_date("2026-11-03"));
        assert!(!is_iso_date("2026-13-03"));
        assert!(!is_iso_date("26-11-03"));
        assert!(is_iso_date(&today_utc()));
    }

    /// The plan against the real repository touches exactly what the two
    /// hand-made bumps touched (Cargo.toml, tauri.conf.json, every prism
    /// snapshot) plus CHANGELOG.md — and every version source agrees today.
    #[test]
    fn the_live_plan_covers_every_version_source() {
        let root = repo_root();
        let current = current_version(&root).unwrap();
        let next = Version::new(current.major, current.minor, current.patch + 1);
        let plan = plan(&root, &next, "2026-01-01", false).unwrap();

        let snapshots = snapshot_files(&root).unwrap().len();
        assert!(snapshots >= 25, "expected the prism snapshots, found {snapshots}");
        let paths: Vec<String> = plan.edits.iter().map(|e| e.path.display().to_string()).collect();
        assert_eq!(plan.edits.len(), 3 + snapshots, "{paths:#?}");
        assert!(paths.contains(&WORKSPACE_MANIFEST.to_owned()));
        assert!(paths.contains(&TAURI_CONF.to_owned()));
        assert!(paths.contains(&CHANGELOG.to_owned()));

        // Nothing else in the files changes: each edit differs from the
        // original by exactly the version (and, for the changelog, its headings).
        for edit in &plan.edits {
            if edit.path == Path::new(CHANGELOG) {
                continue;
            }
            let before = std::fs::read_to_string(root.join(&edit.path)).unwrap();
            let changed = before.lines().zip(edit.after.lines()).filter(|(a, b)| a != b).count();
            assert_eq!(changed, 1, "{} should change exactly one line", edit.path.display());
            assert_eq!(before.lines().count(), edit.after.lines().count());
        }
    }

    #[test]
    fn whats_new_first_line_is_parsed_and_malformed_ones_are_refused() {
        assert_eq!(whats_new_version("New in 0.2.12\n- x").unwrap(), Version::new(0, 2, 12));
        assert!(whats_new_version("What is new in 0.2.12").is_err());
        assert!(whats_new_version("New in soon").is_err());
        assert!(whats_new_version("").is_err());
    }

    #[test]
    fn a_bump_to_another_version_lists_whats_new_as_a_manual_rewrite() {
        let root = repo_root();
        let wn = whats_new_version(&std::fs::read_to_string(root.join(WHATS_NEW)).unwrap()).unwrap();
        let far = Version::new(wn.major, wn.minor + 5, 0);
        let p = plan(&root, &far, "2026-01-01", false).unwrap();
        assert!(p.notices.iter().any(|n| n.contains(WHATS_NEW) && n.contains("rewrite")), "{:?}", p.notices);
        assert!(describe(&p, false).contains("WARNING: manual edit needed"));
    }

    #[test]
    fn a_version_that_is_not_newer_is_refused() {
        let root = repo_root();
        let current = current_version(&root).unwrap();
        assert!(plan(&root, &current, "2026-01-01", false).is_err());
    }
}
