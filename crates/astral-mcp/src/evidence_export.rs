//! `test_run_export`: copy one run's evidence (the screenshots and
//! `report.html`, already redacted when the run was written) to a folder, so
//! an agent can attach them to a ticket with its own connector.
//!
//! The agent never names a path. The destination is `<root>/<run-id>/`, where
//! `<root>` is chosen by Astral (`<project>/.astral/exports`, or Astral's
//! exports folder when no project is known). Everything is checked before a
//! byte is written: the root must resolve (symlinks followed) inside its
//! allowed base, the run id must be a run id (no separators, no `..`), the
//! destination must not be a symlink, and every source and target file must
//! be a regular file. Nothing leaves the machine.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::testrun::valid_run_id;

/// Largest single file copied.
const MAX_FILE_BYTES: u64 = 40 * 1024 * 1024;
/// Most files copied from one run.
const MAX_FILES: usize = 400;

/// What was exported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Exported {
    pub dir: String,
    pub report_html: String,
    pub files: Vec<String>,
    pub bytes: u64,
}

/// A file name that is safe to create under the destination.
fn safe_name(n: &str) -> bool {
    !n.is_empty() && n.len() <= 128 && !n.starts_with('.') && n.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

/// The files of a run folder that make up its evidence: `report.html`,
/// `NN-*.png` screenshots and `NN-*.dom.txt` snapshots, regular files only.
fn evidence_names(run_dir: &Path) -> Result<Vec<String>, String> {
    let rd = std::fs::read_dir(run_dir).map_err(|e| format!("could not read the run folder: {e}"))?;
    let mut names: Vec<String> = rd
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| safe_name(n) && (n == "report.html" || std::path::Path::new(n).extension().is_some_and(|e| e == "png") || n.ends_with(".dom.txt")))
        .collect();
    names.sort();
    names.truncate(MAX_FILES);
    if !names.iter().any(|n| n == "report.html") {
        return Err("the run has no report.html to export".into());
    }
    Ok(names)
}

/// Export run `id` (folder `run_dir`) into `<base>/<id>/`.
///
/// `base` is the exports folder Astral chose; `allowed` is the folder it must
/// resolve inside (the project root, or Astral's data folder). `base` is
/// created if missing.
///
/// # Errors
///
/// A message when the id is not a run id, `base` leaves `allowed` (a symlink
/// pointing outside), the destination or a file in it is a symlink, or a
/// file cannot be read or written. Nothing is written when a check fails.
pub fn export_evidence(id: &str, run_dir: &Path, base: &Path, allowed: &Path) -> Result<Exported, String> {
    if !valid_run_id(id) {
        return Err("not a test run id".into());
    }
    let allowed_c = std::fs::canonicalize(allowed).map_err(|e| format!("could not resolve {}: {e}", allowed.display()))?;
    // `base` may not exist yet: resolve the part that does and keep the rest.
    let base_c = crate::guide_export::canonical_with_tail(base)?;
    if !base_c.starts_with(&allowed_c) {
        return Err(format!("the exports folder {} resolves outside {} (a symlink?): refusing to write there", base.display(), allowed.display()));
    }
    let names = evidence_names(run_dir)?;
    // Check every source before creating anything.
    let mut sources: Vec<(String, PathBuf, u64)> = Vec::new();
    for n in &names {
        let p = run_dir.join(n);
        let m = std::fs::symlink_metadata(&p).map_err(|e| format!("could not read {n}: {e}"))?;
        if !m.file_type().is_file() {
            return Err(format!("{n} is not a regular file"));
        }
        if m.len() > MAX_FILE_BYTES {
            return Err(format!("{n} is larger than {} MB", MAX_FILE_BYTES / 1024 / 1024));
        }
        sources.push((n.clone(), p, m.len()));
    }
    std::fs::create_dir_all(&base_c).map_err(|e| format!("could not create {}: {e}", base_c.display()))?;
    // Re-resolve after creating: a symlink swapped in meanwhile must not win.
    let base_c = std::fs::canonicalize(&base_c).map_err(|e| e.to_string())?;
    if !base_c.starts_with(&allowed_c) {
        return Err("the exports folder moved outside its root".into());
    }
    let dest = base_c.join(id);
    match std::fs::symlink_metadata(&dest) {
        Err(_) => std::fs::create_dir(&dest).map_err(|e| format!("could not create {}: {e}", dest.display()))?,
        Ok(m) if m.file_type().is_dir() => {}
        Ok(_) => return Err(format!("{} exists and is not a folder", dest.display())),
    }
    let mut bytes = 0;
    for (name, src, _) in &sources {
        let target = dest.join(name);
        match std::fs::symlink_metadata(&target) {
            Err(_) => {}
            Ok(m) if m.file_type().is_file() || m.file_type().is_symlink() => std::fs::remove_file(&target).map_err(|e| format!("could not replace {name}: {e}"))?,
            Ok(_) => return Err(format!("{name} already exists in the export folder and is a folder")),
        }
        let data = std::fs::read(src).map_err(|e| format!("could not read {name}: {e}"))?;
        crate::testrun::write_private(&target, &data).map_err(|e| format!("could not write {name}: {e}"))?;
        bytes += data.len() as u64;
    }
    Ok(Exported {
        dir: dest.display().to_string(),
        report_html: dest.join("report.html").display().to_string(),
        files: sources.into_iter().map(|s| s.0).collect(),
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "20261104-153012-login";

    fn run(root: &Path) -> PathBuf {
        let d = root.join("runs").join(ID);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("report.html"), "<html>r</html>").unwrap();
        std::fs::write(d.join("01-step1.png"), [1u8, 2, 3]).unwrap();
        std::fs::write(d.join("report.json"), "{}").unwrap();
        std::fs::write(d.join("guide.mp4"), "v").unwrap();
        d
    }

    #[test]
    fn copies_the_report_and_screenshots_only() {
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        let proj = t.path().join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        let out = export_evidence(ID, &d, &proj.join(".astral/exports"), &proj).unwrap();
        assert!(out.dir.ends_with(&format!(".astral/exports/{ID}")), "{out:?}");
        assert_eq!(out.files, ["01-step1.png", "report.html"]);
        assert_eq!(std::fs::read(Path::new(&out.dir).join("01-step1.png")).unwrap(), [1, 2, 3]);
        assert!(!Path::new(&out.dir).join("report.json").exists());
        // Again: files are replaced, not an error.
        export_evidence(ID, &d, &proj.join(".astral/exports"), &proj).unwrap();
    }

    #[test]
    fn refuses_an_id_that_is_not_a_run_id() {
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        for bad in ["..", "../x", "/etc", "20261104-153012-../../x", ""] {
            assert!(export_evidence(bad, &d, &t.path().join("e"), t.path()).is_err(), "{bad}");
        }
        assert!(!t.path().join("e").exists());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_root_that_escapes_through_a_symlink() {
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        let proj = t.path().join("proj");
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::create_dir_all(&proj).unwrap();
        std::os::unix::fs::symlink(&outside, proj.join(".astral")).unwrap();
        let e = export_evidence(ID, &d, &proj.join(".astral/exports"), &proj).unwrap_err();
        assert!(e.contains("outside"), "{e}");
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none(), "nothing written outside");
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_symlinked_destination_and_symlinked_targets() {
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        let proj = t.path().join("proj");
        let base = proj.join(".astral/exports");
        std::fs::create_dir_all(&base).unwrap();
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, base.join(ID)).unwrap();
        assert!(export_evidence(ID, &d, &base, &proj).is_err());
        std::fs::remove_file(base.join(ID)).unwrap();
        std::fs::create_dir_all(base.join(ID)).unwrap();
        std::os::unix::fs::symlink(outside.join("victim"), base.join(ID).join("report.html")).unwrap();
        // A symlink at a target is replaced as a link (never followed).
        export_evidence(ID, &d, &base, &proj).unwrap();
        assert!(!outside.join("victim").exists(), "the link was not followed");
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_source_is_never_read() {
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        std::fs::write(t.path().join("secret.txt"), "s").unwrap();
        std::os::unix::fs::symlink(t.path().join("secret.txt"), d.join("02-leak.png")).unwrap();
        let proj = t.path().join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        let out = export_evidence(ID, &d, &proj.join("e"), &proj).unwrap();
        assert!(!out.files.iter().any(|f| f == "02-leak.png"), "{out:?}");
    }
}
