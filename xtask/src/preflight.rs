//! `cargo xtask preflight` — what to run before committing or tagging.
//!
//! 1. Every version source agrees (Cargo.toml, tauri.conf.json, prism
//!    snapshots), and CHANGELOG.md has the sections a release needs.
//! 2. gitleaks finds nothing in what is about to be committed (`--staged`) and
//!    in the commits since the last tag — the same range the release workflow
//!    scans. Whole history is deliberately not scanned: it holds old,
//!    known-fake findings that `.gitleaks.toml` / `.gitleaksignore` document.

use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;

use crate::{bump, changelog};

/// What to scan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Scope {
    /// Staged changes plus commits since the last tag.
    Default,
    /// Staged changes only (pre-commit).
    Staged,
    /// A `git log` range, e.g. `v0.1.10..HEAD`.
    Range(String),
}

/// # Errors
///
/// On any inconsistency or finding, with a message saying what to do.
pub fn run(root: &Path, scope: &Scope) -> Result<(), String> {
    check_versions(root)?;
    println!("ok  version sources agree");

    match scope {
        Scope::Staged => gitleaks_staged(root)?,
        Scope::Range(range) => gitleaks_range(root, range)?,
        Scope::Default => {
            gitleaks_staged(root)?;
            match last_tag(root) {
                Some(tag) => gitleaks_range(root, &format!("{tag}..HEAD"))?,
                None => println!("--  no v* tag found; skipping the commit-range scan"),
            }
        }
    }
    Ok(())
}

/// Cargo.toml, tauri.conf.json and every prism snapshot carry one version, and
/// CHANGELOG.md has an `[Unreleased]` heading.
///
/// # Errors
///
/// Naming the first file that disagrees.
pub fn check_versions(root: &Path) -> Result<(), String> {
    let current = bump::current_version(root)?.to_string();
    let conf = std::fs::read_to_string(root.join(bump::TAURI_CONF))
        .map_err(|e| format!("cannot read {}: {e}", bump::TAURI_CONF))?;
    let conf_version = bump::top_level_json_string(&conf, "version")
        .ok_or_else(|| format!("{} has no top-level version", bump::TAURI_CONF))?;
    if conf_version != current {
        return Err(format!(
            "{} says {conf_version} but Cargo.toml says {current}; run `cargo xtask bump` instead of editing by hand",
            bump::TAURI_CONF
        ));
    }
    let dir = root.join(bump::SNAPSHOT_DIR);
    let entries = std::fs::read_dir(&dir).map_err(|e| format!("cannot list {}: {e}", bump::SNAPSHOT_DIR))?;
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if path.extension().is_none_or(|x| x != "json") {
            continue;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
        let text = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {name}: {e}"))?;
        // A same-version "bump" is the check: it errors on a third version.
        bump::bump_snapshot(&name, &text, &current, &current)?;
    }
    let log = std::fs::read_to_string(root.join(bump::CHANGELOG))
        .map_err(|e| format!("cannot read {}: {e}", bump::CHANGELOG))?;
    if changelog::section(&log, "Unreleased").is_none() {
        return Err("CHANGELOG.md has no `## [Unreleased]` section".into());
    }
    Ok(())
}

fn last_tag(root: &Path) -> Option<String> {
    let out = Command::new("git")
        .args(["describe", "--tags", "--abbrev=0", "--match", "v*", "HEAD"])
        .current_dir(root)
        .output()
        .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
        .filter(|t| !t.is_empty())
}

fn gitleaks(root: &Path, args: &[&str], what: &str) -> Result<(), String> {
    let config = root.join(".gitleaks.toml");
    let mut cmd = Command::new("gitleaks");
    cmd.arg("git")
        .args(["--no-banner", "--redact", "--verbose", "--exit-code", "1"])
        .arg("--config")
        .arg(&config)
        .args(args)
        .arg(root)
        .current_dir(root);
    match cmd.status() {
        Ok(s) if s.success() => {
            println!("ok  gitleaks: no secrets in {what}");
            Ok(())
        }
        Ok(_) => Err(format!(
            "gitleaks found a possible secret in {what}. Remove it (and rotate it if it was real). \
             A known false positive goes in .gitleaks.toml or .gitleaksignore, with a reason."
        )),
        Err(e) if e.kind() == ErrorKind::NotFound => Err(
            "gitleaks is not installed.\n  macOS:  brew install gitleaks\n  other:  https://github.com/gitleaks/gitleaks#installing"
                .into(),
        ),
        Err(e) => Err(format!("could not run gitleaks: {e}")),
    }
}

fn gitleaks_staged(root: &Path) -> Result<(), String> {
    gitleaks(root, &["--staged"], "the staged changes")
}

fn gitleaks_range(root: &Path, range: &str) -> Result<(), String> {
    gitleaks(root, &[&format!("--log-opts={range}")], &format!("commits {range}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_repository_version_sources_agree() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        check_versions(root).unwrap();
    }
}
