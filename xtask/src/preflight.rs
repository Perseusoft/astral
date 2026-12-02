//! `cargo xtask preflight` — what to run before committing or tagging.
//!
//! 1. Every version source agrees (Cargo.toml, tauri.conf.json, prism
//!    snapshots), and CHANGELOG.md has the sections a release needs.
//! 2. The release notes that would go into `latest.json` extract cleanly (no
//!    stray `## ` heading, within the size backstop).
//! 3. The Tauri crates in `Cargo.lock` and the `@tauri-apps/*` packages in
//!    `pnpm-lock.yaml` agree in major.minor (`tauri build` refuses otherwise,
//!    which is how v0.2.0 failed after the tag).
//!    `crates/astral-mcp/whats-new.md` (hand-written) is not older than the
//!    version in the tree.
//! 4. (not with `--checks-only`) gitleaks finds nothing in what is about to be committed (`--staged`) and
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
    /// No secret scan: only the static checks (CI runs gitleaks itself).
    ChecksOnly,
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

    check_release_notes(root)?;
    check_tauri_versions(root)?;
    println!("ok  tauri crates and @tauri-apps packages agree in major.minor");
    check_whats_new(root)?;
    check_toolchain_pin(root)?;
    println!("ok  workflows install the toolchain rust-toolchain.toml pins");

    match scope {
        Scope::ChecksOnly => println!("--  --checks-only: gitleaks skipped"),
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

/// The notes `latest.json` would carry for the version in the tree: that
/// version's CHANGELOG section if it has one (a tagged release), otherwise
/// `[Unreleased]` (work in progress). Validated with
/// [`changelog::validate_notes`]; a missing section is not an error here (the
/// release workflow falls back to the commit subject), but a malformed one is.
///
/// # Errors
///
/// When the section is malformed.
pub fn check_release_notes(root: &Path) -> Result<(), String> {
    let current = bump::current_version(root)?.to_string();
    let log = std::fs::read_to_string(root.join(bump::CHANGELOG))
        .map_err(|e| format!("cannot read {}: {e}", bump::CHANGELOG))?;
    let (label, body) = match changelog::section(&log, &current) {
        Some(body) => (current, body),
        None => ("Unreleased".to_owned(), changelog::section(&log, "Unreleased").unwrap_or_default()),
    };
    changelog::validate_notes(&body).map_err(|e| format!("CHANGELOG [{label}] notes {e}"))?;
    println!("ok  release notes ([{label}], {} characters)", body.chars().count());
    Ok(())
}

/// `crates/astral-mcp/whats-new.md` is hand-written, and `cargo xtask bump`
/// cannot rewrite it. Its first line (`New in X.Y.Z`) must name the version in
/// the tree (a release) or a later one (the next release, written ahead).
/// An older one is a release that forgot to rewrite it.
///
/// # Errors
///
/// When the file is stale or malformed.
pub fn check_whats_new(root: &Path) -> Result<(), String> {
    let current = bump::current_version(root)?;
    let text = std::fs::read_to_string(root.join(bump::WHATS_NEW))
        .map_err(|e| format!("cannot read {}: {e}", bump::WHATS_NEW))?;
    let named = bump::whats_new_version(&text)?;
    whats_new_drift(&current, &named)?;
    println!("ok  {} says `New in {named}` (tree is {current})", bump::WHATS_NEW);
    Ok(())
}

fn whats_new_drift(current: &semver::Version, named: &semver::Version) -> Result<(), String> {
    if named < current {
        return Err(format!(
            "{} says `New in {named}` but the tree is {current}: rewrite it for {current} (what agents gain in this release) before releasing",
            bump::WHATS_NEW
        ));
    }
    Ok(())
}

/// `rust-toolchain.toml` pins the channel, and every workflow installs exactly
/// that version (`toolchain: X` inputs). rustup does not install a missing
/// toolchain on its own, so a drift would make CI fail at the first `cargo`.
///
/// # Errors
///
/// Naming the workflow and line that disagree.
pub fn check_toolchain_pin(root: &Path) -> Result<(), String> {
    let pin = std::fs::read_to_string(root.join("rust-toolchain.toml"))
        .map_err(|e| format!("cannot read rust-toolchain.toml: {e}"))?;
    let dir = root.join(".github/workflows");
    let mut workflows = Vec::new();
    for entry in std::fs::read_dir(&dir).map_err(|e| format!("cannot list .github/workflows: {e}"))?.filter_map(Result::ok) {
        let path = entry.path();
        if path.extension().is_none_or(|x| x != "yml") {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let text = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {name}: {e}"))?;
        workflows.push((name, text));
    }
    toolchain_drift(&pin, &workflows)
}

fn toolchain_drift(pin: &str, workflows: &[(String, String)]) -> Result<(), String> {
    let channel = pin
        .lines()
        .find_map(|l| l.trim().strip_prefix("channel").and_then(|r| r.trim_start().strip_prefix('=')))
        .map(|v| v.trim().trim_matches('"').to_owned())
        .filter(|c| !c.is_empty())
        .ok_or("rust-toolchain.toml has no `channel = \"X.Y.Z\"`")?;
    let mut problems = Vec::new();
    for (name, text) in workflows {
        for (n, line) in text.lines().enumerate() {
            let Some(value) = line.trim().strip_prefix("toolchain:") else { continue };
            let value = value.split('#').next().unwrap_or_default().trim();
            if value != channel {
                problems.push(format!("  {name}:{} installs `{value}`", n + 1));
            }
        }
    }
    if problems.is_empty() {
        return Ok(());
    }
    Err(format!(
        "rust-toolchain.toml pins `{channel}` but these workflow steps install something else:\n{}\n\
         Change them together.",
        problems.join("\n")
    ))
}

/// Compare the major.minor of `tauri` and every `tauri-plugin-*` crate in
/// `Cargo.lock` with the matching `@tauri-apps/api` / `@tauri-apps/plugin-*`
/// package in `pnpm-lock.yaml`. Only pairs present on both sides are compared.
///
/// # Errors
///
/// Listing every mismatch, with the fix.
pub fn check_tauri_versions(root: &Path) -> Result<(), String> {
    let cargo = std::fs::read_to_string(root.join("Cargo.lock")).map_err(|e| format!("cannot read Cargo.lock: {e}"))?;
    let pnpm = std::fs::read_to_string(root.join("pnpm-lock.yaml"))
        .map_err(|e| format!("cannot read pnpm-lock.yaml: {e}"))?;
    tauri_version_mismatches(&cargo, &pnpm)
}

/// `(major, minor)` of a version string such as `2.12.5` or `2.8.4-rc.1`.
fn major_minor(version: &str) -> Option<(u64, u64)> {
    let mut parts = version.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()?;
    Some((major, minor))
}

/// `(crate name, version)` of every `tauri` and `tauri-plugin-*` package in a
/// `Cargo.lock`.
fn tauri_crates(cargo_lock: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut name: Option<&str> = None;
    for line in cargo_lock.lines() {
        if let Some(n) = line.strip_prefix("name = \"").and_then(|r| r.strip_suffix('"')) {
            name = Some(n);
        } else if let (Some(n), Some(v)) = (name, line.strip_prefix("version = \"").and_then(|r| r.strip_suffix('"'))) {
            if n == "tauri" || n.starts_with("tauri-plugin-") {
                out.push((n.to_owned(), v.to_owned()));
            }
            name = None;
        }
    }
    out
}

/// `(npm package, version)` of every `@tauri-apps/api` and
/// `@tauri-apps/plugin-*` entry in the `packages:` section of a pnpm lockfile
/// (two-space indent, `'@scope/name@version':`).
fn tauri_npm_packages(pnpm_lock: &str) -> Vec<(String, String)> {
    pnpm_lock
        .lines()
        .filter_map(|line| {
            let entry = line.strip_prefix("  '")?.strip_suffix("':")?;
            // The version follows the last `@`; the scope's `@` is at index 0.
            let (name, version) = entry.rsplit_once('@')?;
            let keep = name == "@tauri-apps/api" || name.starts_with("@tauri-apps/plugin-");
            // Drop a peer suffix such as `2.7.2(...)` down to the version.
            let version = version.split('(').next().unwrap_or(version);
            keep.then(|| (name.to_owned(), version.to_owned()))
        })
        .collect()
}

fn tauri_version_mismatches(cargo_lock: &str, pnpm_lock: &str) -> Result<(), String> {
    let crates = tauri_crates(cargo_lock);
    let npm = tauri_npm_packages(pnpm_lock);
    let mut problems = Vec::new();
    for (krate, krate_version) in &crates {
        let npm_name = match krate.strip_prefix("tauri-plugin-") {
            Some(plugin) => format!("@tauri-apps/plugin-{plugin}"),
            None => "@tauri-apps/api".to_owned(),
        };
        for (_, npm_version) in npm.iter().filter(|(n, _)| *n == npm_name) {
            let (a, b) = (major_minor(krate_version), major_minor(npm_version));
            if a.is_none() || b.is_none() || a != b {
                problems.push(format!(
                    "  {krate} {krate_version} (Cargo.lock) vs {npm_name} {npm_version} (pnpm-lock.yaml)"
                ));
            }
        }
    }
    if problems.is_empty() {
        return Ok(());
    }
    Err(format!(
        "the Tauri crates and the @tauri-apps npm packages disagree in major.minor; `tauri build` refuses to bundle like this:\n{}\n\
         Upgrade them together (Cargo.toml / `cargo update -p <crate>` and package.json / `pnpm update`), \
         and commit Cargo.lock and pnpm-lock.yaml.",
        problems.join("\n")
    ))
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

    #[test]
    fn the_repository_release_notes_and_tauri_versions_pass() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        check_release_notes(root).unwrap();
        check_tauri_versions(root).unwrap();
        check_toolchain_pin(root).unwrap();
    }

    #[test]
    fn a_stale_whats_new_is_refused_and_current_or_ahead_passes() {
        let v = |s: &str| semver::Version::parse(s).unwrap();
        assert!(whats_new_drift(&v("0.2.12"), &v("0.2.12")).is_ok());
        assert!(whats_new_drift(&v("0.2.11"), &v("0.2.12")).is_ok());
        let err = whats_new_drift(&v("0.2.12"), &v("0.2.11")).unwrap_err();
        assert!(err.contains("New in 0.2.11") && err.contains("0.2.12") && err.contains("rewrite"), "{err}");
    }

    #[test]
    fn the_repository_whats_new_passes() {
        check_whats_new(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()).unwrap();
    }

    #[test]
    fn a_workflow_on_another_toolchain_is_named() {
        let pin = "[toolchain]\nchannel = \"1.99.1\"\n";
        let ok = ("a.yml".to_owned(), "        with:\n          toolchain: 1.99.1\n".to_owned());
        let bad = ("b.yml".to_owned(), "x:\n  toolchain: stable # was\n".to_owned());
        assert!(toolchain_drift(pin, &[ok.clone()]).is_ok());
        let err = toolchain_drift(pin, &[ok, bad]).unwrap_err();
        assert!(err.contains("b.yml:2 installs `stable`") && !err.contains("a.yml"), "{err}");
        assert!(toolchain_drift("[toolchain]\n", &[]).is_err());
    }

    const CARGO_LOCK: &str = "\
[[package]]
name = \"serde\"
version = \"1.0.0\"

[[package]]
name = \"tauri\"
version = \"2.12.5\"
dependencies = [\"x\"]

[[package]]
name = \"tauri-plugin-dialog\"
version = \"2.8.4\"

[[package]]
name = \"tauri-plugin-fs\"
version = \"2.7.1\"
";

    const PNPM_LOCK: &str = "\
importers:
  .:
    dependencies:
      '@tauri-apps/api':
        specifier: ^2
        version: 2.12.4

packages:

  '@tauri-apps/api@2.12.4':
    resolution: {integrity: x}

  '@tauri-apps/cli@2.12.4':
    resolution: {integrity: x}

  '@tauri-apps/plugin-dialog@2.8.4':
    resolution: {integrity: x}
";

    #[test]
    fn matching_major_minor_passes_and_unpaired_crates_are_ignored() {
        // tauri 2.12.5 vs api 2.12.4: the patch differs, which is fine.
        // plugin-fs has no npm side.
        tauri_version_mismatches(CARGO_LOCK, PNPM_LOCK).unwrap();
    }

    #[test]
    fn a_minor_mismatch_names_both_sides() {
        let pnpm = PNPM_LOCK.replace("@tauri-apps/api@2.12.4", "@tauri-apps/api@2.11.0");
        let err = tauri_version_mismatches(CARGO_LOCK, &pnpm).unwrap_err();
        assert!(err.contains("tauri 2.12.5 (Cargo.lock) vs @tauri-apps/api 2.11.0"), "{err}");
        assert!(!err.contains("plugin-dialog"), "{err}");
    }

    #[test]
    fn a_plugin_mismatch_is_caught_too() {
        let pnpm = PNPM_LOCK.replace("plugin-dialog@2.8.4", "plugin-dialog@2.9.0");
        let err = tauri_version_mismatches(CARGO_LOCK, &pnpm).unwrap_err();
        assert!(err.contains("tauri-plugin-dialog 2.8.4"), "{err}");
    }

    #[test]
    fn a_major_mismatch_is_caught() {
        let cargo = CARGO_LOCK.replace("2.12.5", "3.0.0");
        assert!(tauri_version_mismatches(&cargo, PNPM_LOCK).is_err());
    }

    #[test]
    fn major_minor_reads_prereleases() {
        assert_eq!(major_minor("2.8.4-rc.1"), Some((2, 8)));
        assert_eq!(major_minor("2.0.0-beta.3"), Some((2, 0)));
        assert_eq!(major_minor("nonsense"), None);
    }
}
