//! Release tooling for the Astral workspace. Run `cargo xtask help`.

mod bump;
mod changelog;
mod preflight;

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use semver::Version;

const USAGE: &str = "\
cargo xtask <command>

Commands:
  bump <X.Y.Z> [--check] [--date YYYY-MM-DD]
      Set the app version everywhere it lives (Cargo.toml, tauri.conf.json,
      prism snapshots, Cargo.lock) and move CHANGELOG [Unreleased] under
      [X.Y.Z] - today. Refuses a version that is not newer, and an empty
      [Unreleased]. --check (alias --dry-run) prints the plan and writes nothing.

  release-notes <X.Y.Z> [--changelog PATH]
      Print that version's CHANGELOG section (exit 1 if there is none, or if it
      has a stray `## ` heading or is over the size backstop).

  preflight [--staged | --checks-only | --range <git-range>]
      Check the version sources agree, the release notes extract cleanly, and
      the Tauri crates and @tauri-apps packages agree in major.minor, then run gitleaks on the staged changes
      and on the commits since the last v* tag (or only what is named).
";

fn repo_root() -> PathBuf {
    // xtask/ is one level below the workspace root.
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    manifest.parent().unwrap_or(manifest).to_path_buf()
}

fn parse_version(s: &str) -> Result<Version, String> {
    let s = s.strip_prefix('v').unwrap_or(s);
    Version::parse(s).map_err(|e| format!("{s:?} is not a semver version (X.Y.Z): {e}"))
}

fn cmd_bump(args: &[String]) -> Result<(), String> {
    let mut version = None;
    let mut check = false;
    let mut date = None;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--check" | "--dry-run" => check = true,
            "--date" => date = Some(it.next().ok_or("--date needs a value")?.clone()),
            other if other.starts_with('-') => return Err(format!("unknown flag {other}")),
            other if version.is_none() => version = Some(parse_version(other)?),
            other => return Err(format!("unexpected argument {other}")),
        }
    }
    let version = version.ok_or("usage: cargo xtask bump <X.Y.Z> [--check]")?;
    let date = date.unwrap_or_else(bump::today_utc);
    if !bump::is_iso_date(&date) {
        return Err(format!("--date {date:?} is not YYYY-MM-DD"));
    }

    let root = repo_root();
    let plan = bump::plan(&root, &version, &date, true)?;
    let lockfile = root.join("Cargo.lock").exists();
    print!("{}", bump::describe(&plan, lockfile));
    if check {
        println!("\n--check: nothing written.");
        return Ok(());
    }
    bump::apply(&root, &plan)?;
    println!(
        "\nDone. Review with `git diff`, then:\n  git commit -am \"chore: {v}\"\n  git tag v{v}",
        v = plan.new
    );
    Ok(())
}

fn cmd_release_notes(args: &[String]) -> Result<(), String> {
    let mut version = None;
    let mut path = repo_root().join(bump::CHANGELOG);
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--changelog" => path = PathBuf::from(it.next().ok_or("--changelog needs a value")?),
            other if version.is_none() => version = Some(parse_version(other)?),
            other => return Err(format!("unexpected argument {other}")),
        }
    }
    let version = version.ok_or("usage: cargo xtask release-notes <X.Y.Z>")?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let body = changelog::section(&text, &version.to_string())
        .filter(|b| !b.is_empty())
        .ok_or_else(|| format!("CHANGELOG has no notes for [{version}]"))?;
    // The same judgement the release workflow's preflight job relies on.
    changelog::validate_notes(&body).map_err(|e| format!("CHANGELOG [{version}] notes {e}"))?;
    println!("{body}");
    Ok(())
}

fn cmd_preflight(args: &[String]) -> Result<(), String> {
    let scope = match args {
        [] => preflight::Scope::Default,
        [flag] if flag == "--staged" => preflight::Scope::Staged,
        [flag] if flag == "--checks-only" => preflight::Scope::ChecksOnly,
        [flag, range] if flag == "--range" => preflight::Scope::Range(range.clone()),
        _ => return Err("usage: cargo xtask preflight [--staged | --checks-only | --range <git-range>]".into()),
    };
    preflight::run(&repo_root(), &scope)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some((command, rest)) = args.split_first() else {
        eprint!("{USAGE}");
        return ExitCode::FAILURE;
    };
    let result = match command.as_str() {
        "bump" => cmd_bump(rest),
        "release-notes" => cmd_release_notes(rest),
        "preflight" => cmd_preflight(rest),
        "help" | "--help" | "-h" => {
            print!("{USAGE}");
            Ok(())
        }
        other => Err(format!("unknown command {other:?}\n\n{USAGE}")),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("error: {message}");
            ExitCode::FAILURE
        }
    }
}
