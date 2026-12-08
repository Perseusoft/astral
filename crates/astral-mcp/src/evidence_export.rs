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
    export_with(id, run_dir, base, allowed, || {})
}

/// [`export_evidence`] with a hook that runs after every check and before the
/// destination is opened (the window a swapped folder would use); tests use it.
fn export_with(id: &str, run_dir: &Path, base: &Path, allowed: &Path, before_open: impl FnOnce()) -> Result<Exported, String> {
    if !valid_run_id(id) {
        return Err("not a test run id".into());
    }
    let names = evidence_names(run_dir)?;
    let sources = names.into_iter().map(|n| (n.clone(), Source::Path(run_dir.join(n)))).collect();
    let (dest, files, bytes) = place(id, sources, base, allowed, before_open)?;
    Ok(Exported { dir: dest.display().to_string(), report_html: dest.join("report.html").display().to_string(), files, bytes })
}

/// Where the content of one exported file comes from.
enum Source {
    /// A regular file of a run folder (symlinks refused).
    Path(PathBuf),
    /// Content built in memory.
    Bytes(Vec<u8>),
}

/// Write files built in memory (`(name, content)`, plain names) into
/// `<base>/<id>/` with every check of [`export_evidence`]: `id` is a run id,
/// `base` resolves inside `allowed`, no folder or file on the way is followed
/// as a symlink. Returns the folder, the file names and the bytes written.
///
/// # Errors
///
/// The same messages as [`export_evidence`]; a name that is not a plain file
/// name is refused before anything is written.
pub fn export_files(id: &str, files: Vec<(String, Vec<u8>)>, base: &Path, allowed: &Path) -> Result<(PathBuf, Vec<String>, u64), String> {
    export_files_with(id, files, base, allowed, || {})
}

fn export_files_with(id: &str, files: Vec<(String, Vec<u8>)>, base: &Path, allowed: &Path, before_open: impl FnOnce()) -> Result<(PathBuf, Vec<String>, u64), String> {
    if !valid_run_id(id) {
        return Err("not a run id".into());
    }
    if files.is_empty() || files.len() > MAX_FILES || files.iter().any(|(n, d)| !safe_name(n) || d.len() as u64 > MAX_FILE_BYTES) {
        return Err("the export has a file name or size that is not allowed".into());
    }
    place(id, files.into_iter().map(|(n, d)| (n, Source::Bytes(d))).collect(), base, allowed, before_open)
}

#[allow(clippy::too_many_lines)] // checks, the two platform paths, the copy
fn place(id: &str, sources: Vec<(String, Source)>, base: &Path, allowed: &Path, before_open: impl FnOnce()) -> Result<(PathBuf, Vec<String>, u64), String> {
    let allowed_c = std::fs::canonicalize(allowed).map_err(|e| format!("could not resolve {}: {e}", allowed.display()))?;
    // `base` may not exist yet: resolve the part that does and keep the rest.
    let base_c = crate::guide_export::canonical_with_tail(base)?;
    if !base_c.starts_with(&allowed_c) {
        return Err(format!("the exports folder {} resolves outside {} (a symlink?): refusing to write there", base.display(), allowed.display()));
    }
    // Check every source before creating anything.
    for (n, src) in &sources {
        if let Source::Path(p) = src {
            let m = std::fs::symlink_metadata(p).map_err(|e| format!("could not read {n}: {e}"))?;
            if !m.file_type().is_file() {
                return Err(format!("{n} is not a regular file"));
            }
            if m.len() > MAX_FILE_BYTES {
                return Err(format!("{n} is larger than {} MB", MAX_FILE_BYTES / 1024 / 1024));
            }
        }
    }
    let dest = base_c.join(id);
    // On Unix nothing below the allowed root is opened by path: the walk goes
    // from the root one component at a time with `openat(O_DIRECTORY |
    // O_NOFOLLOW)`, creating missing folders with `mkdirat`, so a folder swapped
    // for a link after the check above is refused instead of followed, and every
    // file is then made relative to the final handle. Elsewhere the path is
    // re-checked before each file (a window remains; see docs/Astral_Developer.md).
    #[cfg(unix)]
    let dir = {
        let rel: Vec<String> = dest
            .strip_prefix(&allowed_c)
            .map_err(|_| "the exports folder moved outside its root".to_owned())?
            .components()
            .map(|c| match c {
                std::path::Component::Normal(n) => n.to_str().map(str::to_owned).ok_or_else(|| "the exports path is not valid text".to_owned()),
                _ => Err("the exports path is not a plain relative path".to_owned()),
            })
            .collect::<Result<_, _>>()?;
        before_open();
        let mut d = dirfd::Dir::open_nofollow(&allowed_c).map_err(|e| format!("could not open {}: {e}", allowed_c.display()))?;
        for part in &rel {
            d = d.descend_creating(part).map_err(|e| format!("could not open {part} under {} as a folder (a symlink?): {e}", allowed_c.display()))?;
        }
        d
    };
    #[cfg(not(unix))]
    {
        before_open();
        std::fs::create_dir_all(&base_c).map_err(|e| format!("could not create {}: {e}", base_c.display()))?;
        // Re-resolve after creating: a symlink swapped in meanwhile must not win.
        let again = std::fs::canonicalize(&base_c).map_err(|e| e.to_string())?;
        if !again.starts_with(&allowed_c) {
            return Err("the exports folder moved outside its root".into());
        }
        match std::fs::symlink_metadata(&dest) {
            Err(_) => std::fs::create_dir(&dest).map_err(|e| format!("could not create {}: {e}", dest.display()))?,
            Ok(m) if m.file_type().is_dir() => {}
            Ok(_) => return Err(format!("{} exists and is not a folder", dest.display())),
        }
    }
    let mut bytes = 0;
    for (name, src) in &sources {
        let data = match src {
            Source::Path(p) => std::fs::read(p).map_err(|e| format!("could not read {name}: {e}"))?,
            Source::Bytes(b) => b.clone(),
        };
        #[cfg(unix)]
        dir.replace_file(name, &data).map_err(|e| format!("could not write {name}: {e}"))?;
        #[cfg(not(unix))]
        {
            let target = dest.join(name);
            match std::fs::symlink_metadata(&dest) {
                Ok(m) if m.file_type().is_dir() => {}
                _ => return Err(format!("{} changed while it was being written", dest.display())),
            }
            match std::fs::symlink_metadata(&target) {
                Err(_) => {}
                Ok(m) if m.file_type().is_file() || m.file_type().is_symlink() => std::fs::remove_file(&target).map_err(|e| format!("could not replace {name}: {e}"))?,
                Ok(_) => return Err(format!("{name} already exists in the export folder and is a folder")),
            }
            crate::testrun::write_private(&target, &data).map_err(|e| format!("could not write {name}: {e}"))?;
        }
        bytes += data.len() as u64;
    }
    Ok((dest, sources.into_iter().map(|s| s.0).collect(), bytes))
}

/// Files made relative to an open directory handle (Unix).
#[cfg(unix)]
mod dirfd {
    use std::ffi::CString;
    use std::fs::{File, OpenOptions};
    use std::io::{self, Write as _};
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::OpenOptionsExt;
    use std::path::Path;

    pub struct Dir(File);

    fn cname(n: &str) -> io::Result<CString> {
        CString::new(n).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))
    }

    impl Dir {
        /// Open `path` as a directory; a symlink at its last component is an error.
        pub fn open_nofollow(path: &Path) -> io::Result<Self> {
            OpenOptions::new().read(true).custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC).open(path).map(Self)
        }

        /// Open the folder `name` of this one (a plain name), creating it when
        /// missing; a symlink there is an error, never followed.
        pub fn descend_creating(&self, name: &str) -> io::Result<Self> {
            let fd = self.0.as_raw_fd();
            let n = cname(name)?;
            // SAFETY: `fd` is the descriptor of `self.0`, open for the life of `&self`;
            // `n` is NUL-terminated and outlives both calls.
            if unsafe { libc::mkdirat(fd, n.as_ptr(), 0o700) } != 0 {
                let e = io::Error::last_os_error();
                if e.kind() != io::ErrorKind::AlreadyExists {
                    return Err(e);
                }
            }
            let raw = unsafe { libc::openat(fd, n.as_ptr(), libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC) };
            if raw < 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: `raw` is a fresh descriptor nothing else owns.
            Ok(Self(unsafe { File::from_raw_fd(raw) }))
        }

        /// Create or replace the regular file `name` (a plain file name) in
        /// this directory: an existing file or link at that name is unlinked
        /// (never followed), the content goes to `<name>.tmp` created
        /// exclusively and is renamed into place.
        pub fn replace_file(&self, name: &str, data: &[u8]) -> io::Result<()> {
            let fd = self.0.as_raw_fd();
            let (target, tmp) = (cname(name)?, cname(&format!("{name}.tmp"))?);
            // SAFETY (all calls below): `fd` is the descriptor of `self.0`, open for
            // the life of `&self`; every `CString` is NUL-terminated and outlives
            // the call; `st` is a valid, writable `stat`.
            let mut st: libc::stat = unsafe { std::mem::zeroed() };
            if unsafe { libc::fstatat(fd, target.as_ptr(), &raw mut st, libc::AT_SYMLINK_NOFOLLOW) } == 0 {
                if st.st_mode & libc::S_IFMT == libc::S_IFDIR {
                    return Err(io::Error::other(format!("{name} already exists in the export folder and is a folder")));
                }
                if unsafe { libc::unlinkat(fd, target.as_ptr(), 0) } != 0 {
                    return Err(io::Error::last_os_error());
                }
            }
            // A stale temp file of an earlier failed export, never followed.
            unsafe { libc::unlinkat(fd, tmp.as_ptr(), 0) };
            let raw = unsafe { libc::openat(fd, tmp.as_ptr(), libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC, 0o600 as libc::c_uint) };
            if raw < 0 {
                return Err(io::Error::last_os_error());
            }
            // SAFETY: `raw` is a fresh descriptor nothing else owns.
            let mut f = unsafe { File::from_raw_fd(raw) };
            let written = f.write_all(data).and_then(|()| f.flush());
            drop(f);
            if let Err(e) = written {
                unsafe { libc::unlinkat(fd, tmp.as_ptr(), 0) };
                return Err(e);
            }
            if unsafe { libc::renameat(fd, tmp.as_ptr(), fd, target.as_ptr()) } != 0 {
                let e = io::Error::last_os_error();
                unsafe { libc::unlinkat(fd, tmp.as_ptr(), 0) };
                return Err(e);
            }
            Ok(())
        }
    }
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
        assert!(Path::new(&out.dir).ends_with(format!(".astral/exports/{ID}")), "{out:?}");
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
    fn a_folder_swapped_for_a_link_after_the_check_is_not_followed() {
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        let proj = t.path().join("proj");
        let outside = t.path().join("outside");
        std::fs::create_dir_all(proj.join(".astral/exports")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        // `.astral/exports` becomes a link to a folder outside, after canonicalize.
        let e = export_with(ID, &d, &proj.join(".astral/exports"), &proj, || {
            std::fs::remove_dir(proj.join(".astral/exports")).unwrap();
            std::os::unix::fs::symlink(&outside, proj.join(".astral/exports")).unwrap();
        })
        .unwrap_err();
        assert!(e.contains("symlink"), "{e}");
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none(), "nothing written outside");
        // Same for `.astral` itself, when the exports folder does not exist yet.
        std::fs::remove_file(proj.join(".astral/exports")).unwrap();
        std::fs::remove_dir(proj.join(".astral")).unwrap();
        let e = export_with(ID, &d, &proj.join(".astral/exports"), &proj, || {
            std::os::unix::fs::symlink(&outside, proj.join(".astral")).unwrap();
        })
        .unwrap_err();
        assert!(e.contains("symlink"), "{e}");
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none(), "nothing written outside");
    }

    #[cfg(unix)]
    #[test]
    fn missing_folders_are_created_privately_under_the_root() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        let d = run(t.path());
        let proj = t.path().join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        let out = export_evidence(ID, &d, &proj.join("a/b"), &proj).unwrap();
        assert_eq!(std::fs::metadata(proj.join("a/b").join(ID)).unwrap().permissions().mode() & 0o777, 0o700, "{out:?}");
    }

    #[cfg(unix)]
    #[test]
    fn replace_file_writes_relative_to_the_opened_folder_even_if_the_path_is_swapped() {
        let t = tempfile::tempdir().unwrap();
        let (dest, moved, outside) = (t.path().join("dest"), t.path().join("moved"), t.path().join("outside"));
        std::fs::create_dir_all(&dest).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let dir = dirfd::Dir::open_nofollow(&dest).unwrap();
        // The folder is swapped for a link after it was opened.
        std::fs::rename(&dest, &moved).unwrap();
        std::os::unix::fs::symlink(&outside, &dest).unwrap();
        dir.replace_file("report.html", b"x").unwrap();
        assert_eq!(std::fs::read(moved.join("report.html")).unwrap(), b"x");
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none(), "nothing went through the link");
        assert!(dirfd::Dir::open_nofollow(&dest).is_err(), "a link is not opened as the folder");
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
