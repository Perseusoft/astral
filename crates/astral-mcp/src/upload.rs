//! `upload` / `astral.upload`: which local files an agent may put into a
//! page's `<input type=file>`, and reading them.
//!
//! The agent names paths; this module decides whether each one may leave the
//! machine's disk and reads the bytes itself. The page, and the JavaScript
//! world that builds the `FileList`, only ever receive a file name, a MIME
//! type and bytes: never a path and never a handle.
//!
//! What may be read (owner decision, #151): files inside the MCP client's
//! project root (the root `.astral/` is read from, `Handler::upload_roots`)
//! and inside folders the user added explicitly in Astral's settings. Nothing
//! else. For every path, in this order:
//!
//! 1. A path with a `..` component is refused as written, before anything is
//!    resolved.
//! 2. The path is canonicalized (symlinks resolved) and must lie under one of
//!    the allowed roots, which are canonicalized too. A symlink that points
//!    out of the roots therefore fails here. "Does not exist" and "outside the
//!    roots" give the same message, so a path outside is not an oracle for
//!    what exists.
//! 3. No component below the root may start with `.` (`.env`, `.git/`,
//!    `.astral/secrets.local.json`, `.ssh/`), on the canonical path and on the
//!    path as written (a visible symlink to a hidden file is refused; so is a
//!    hidden symlink to a visible one). On Windows the hidden attribute counts too.
//! 4. A project root's `.gitignore` files (the root's and every folder's on
//!    the way down, plus `.git/info/exclude`) are applied with git's rules
//!    (parent folders included, `!` re-inclusion). A user-added folder may be
//!    marked `allow_ignored`; a project root never is.
//! 5. The file is opened by walking from the root's directory handle one
//!    component at a time with `openat(O_NOFOLLOW)` (Unix), like the export
//!    in `evidence_export.rs`, so a folder swapped for a link after steps 2
//!    to 4 is refused instead of followed. On the handle: it must be a regular
//!    file (not a FIFO, device or folder) and within the size caps, and
//!    its bytes are read through that handle.
//!
//! Elsewhere (Windows) there is no `openat`: the path is re-resolved after the
//! open and must be the same, and no component may be a symlink. A window
//! remains there; it is compiled and unit-tested in CI only, never run (#34).
//!
//! Caps: [`MAX_FILE_BYTES`] per file, [`MAX_TOTAL_BYTES`] and [`MAX_FILES`]
//! per call. They are checked on the open handle before any byte is read, and
//! again while reading (a file that grows is cut off, not trusted).

use std::fs::File;
use std::io::Read as _;
use std::path::{Component, Path, PathBuf};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::{Deserialize, Serialize};

/// Largest single file.
pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
/// Most bytes in one call.
pub const MAX_TOTAL_BYTES: u64 = 50 * 1024 * 1024;
/// Most files in one call.
pub const MAX_FILES: usize = 10;
/// Longest path argument, in characters.
const MAX_PATH_CHARS: usize = 1024;
/// A `.gitignore` bigger than this is not read (and then ignores nothing it
/// did not already say: it is the only file here that is read as text).
const MAX_GITIGNORE_BYTES: u64 = 1024 * 1024;

/// The caps of one call. Tests use smaller ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub file_bytes: u64,
    pub total_bytes: u64,
    pub files: usize,
}

impl Limits {
    pub const DEFAULT: Self = Self { file_bytes: MAX_FILE_BYTES, total_bytes: MAX_TOTAL_BYTES, files: MAX_FILES };
}

/// A folder uploads may read from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AllowedRoot {
    pub path: PathBuf,
    /// Files this folder's `.gitignore` matches may be uploaded too. Only a
    /// folder the user added can say so; a project root never does.
    pub allow_ignored: bool,
}

/// A file read for an upload.
#[derive(Debug, PartialEq, Eq)]
pub struct UploadFile {
    /// The file name (never a path).
    pub name: String,
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

/// A folder the user added in Astral for uploads, as saved
/// (`<data_dir>/astral/upload-folders.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadFolder {
    pub path: String,
    /// Allow what the folder's own `.gitignore` matches.
    #[serde(default)]
    pub allow_ignored: bool,
    pub added_at: i64,
}

/// The saved list, newest last. Missing or unreadable: empty.
#[must_use]
pub fn load_folders(path: &Path) -> Vec<UploadFolder> {
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

/// Save the list, owner-only.
///
/// # Errors
///
/// I/O.
pub fn save_folders(path: &Path, list: &[UploadFolder]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(list).map_err(|e| e.to_string())?;
    crate::testrun::write_private(path, &json).map_err(|e| format!("could not save the upload folders: {e}"))
}

impl UploadFolder {
    /// The root this entry grants.
    #[must_use]
    pub fn root(&self) -> AllowedRoot {
        AllowedRoot { path: PathBuf::from(&self.path), allow_ignored: self.allow_ignored }
    }
}

/// A root that exists, resolved.
struct Resolved {
    canon: PathBuf,
    /// As it was given, to compare with a path written the same way.
    given: PathBuf,
    allow_ignored: bool,
}

/// Said when no root is usable.
pub const NO_ROOTS: &str = "no folder is allowed for uploads: your MCP client advertised no project root (a folder with .astral/ or a git repository) and the user added no upload folder in Astral → Settings → Developer";

fn resolve_roots(roots: &[AllowedRoot]) -> Vec<Resolved> {
    let mut out: Vec<Resolved> = Vec::new();
    for r in roots {
        let Ok(canon) = std::fs::canonicalize(&r.path) else { continue };
        // The file-system root is never an upload root.
        if !canon.is_dir() || canon.parent().is_none() || out.iter().any(|o| o.canon == canon) {
            continue;
        }
        out.push(Resolved { canon, given: r.path.clone(), allow_ignored: r.allow_ignored });
    }
    out
}

/// Read `requested` (absolute paths, or relative to the first root) for an
/// upload. Nothing is returned unless every path passes every check.
///
/// # Errors
///
/// A message fit for the agent naming the first path that is refused and why.
pub fn load_files(requested: &[String], roots: &[AllowedRoot], limits: Limits) -> Result<Vec<UploadFile>, String> {
    if requested.is_empty() {
        return Err("paths must name at least one file".into());
    }
    if requested.len() > limits.files {
        return Err(format!("at most {} files per upload, got {}", limits.files, requested.len()));
    }
    let roots = resolve_roots(roots);
    if roots.is_empty() {
        return Err(NO_ROOTS.into());
    }
    // Open and judge everything first: no byte is read from any file until
    // every file is known to be allowed and the total is within its cap.
    let mut opened: Vec<(String, File, u64)> = Vec::with_capacity(requested.len());
    let mut total: u64 = 0;
    for req in requested {
        let (name, file, size) = open_one(req, &roots, limits)?;
        total = total.saturating_add(size);
        if total > limits.total_bytes {
            return Err(format!("the files add up to more than {} MB: upload fewer files at a time", limits.total_bytes / 1024 / 1024));
        }
        opened.push((name, file, size));
    }
    let mut out = Vec::with_capacity(opened.len());
    for (name, file, size) in opened {
        let mut bytes = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
        // One byte past the cap: a file that grew since the check is refused.
        file.take(limits.file_bytes + 1).read_to_end(&mut bytes).map_err(|e| format!("could not read {}: {e}", shown(&name)))?;
        if bytes.len() as u64 > limits.file_bytes {
            return Err(format!("{} is larger than {} MB", shown(&name), limits.file_bytes / 1024 / 1024));
        }
        let mime = mime_for(&name);
        out.push(UploadFile { name, mime, bytes });
    }
    Ok(out)
}

/// A path or name as it appears in a message: one line, cut short.
fn shown(s: &str) -> String {
    let t: String = s.chars().filter(|c| !c.is_control()).take(120).collect();
    format!("{t:?}")
}

/// The one message for every "not usable" reason that would otherwise tell
/// whether a path outside the roots exists.
fn outside(req: &str) -> String {
    format!("{} is not a file inside a folder allowed for uploads: it does not exist, or it is outside your project root and the folders the user added", shown(req))
}

/// Judge and open one path. Returns its name, the open handle and its size.
fn open_one(req: &str, roots: &[Resolved], limits: Limits) -> Result<(String, File, u64), String> {
    let refuse = |why: &str| format!("refused {}: {why}", shown(req));
    if req.trim().is_empty() || req.chars().count() > MAX_PATH_CHARS || req.contains('\0') {
        return Err(refuse("not a usable path"));
    }
    let given = Path::new(req);
    if given.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(refuse("a path with .. is never accepted: name the file under its folder"));
    }
    let candidate = if given.is_absolute() { given.to_path_buf() } else { roots[0].canon.join(given) };
    let canon = std::fs::canonicalize(&candidate).map_err(|_| outside(req))?;
    // The most specific root that holds it.
    let root = roots.iter().filter(|r| canon.starts_with(&r.canon)).max_by_key(|r| r.canon.components().count()).ok_or_else(|| outside(req))?;
    let rel: Vec<String> = canon
        .strip_prefix(&root.canon)
        .map_err(|_| outside(req))?
        .components()
        .map(|c| match c {
            Component::Normal(n) => n.to_str().map(str::to_owned).ok_or_else(|| refuse("its path is not valid text")),
            _ => Err(refuse("not a plain path")),
        })
        .collect::<Result<_, _>>()?;
    let Some(last) = rel.last() else { return Err(refuse("that is a folder, not a file")) };
    if rel.iter().any(|c| c.starts_with('.')) || written_hidden(given, &candidate, roots) {
        return Err(refuse("hidden files and folders (a name starting with a dot, such as .env, .git or .astral) are never uploaded"));
    }
    if !root.allow_ignored && gitignored(&root.canon, &rel) {
        return Err(refuse("the project's .gitignore matches it, so it is not for sharing; ask the user to add its folder in Astral → Settings → Developer with ignored files allowed"));
    }
    let name = clean_name(last);
    let file = open_walk(&root.canon, &rel, &canon).map_err(|e| refuse(&format!("could not open it without following a link ({e})")))?;
    let meta = file.metadata().map_err(|e| refuse(&format!("could not read it ({e})")))?;
    if !meta.file_type().is_file() {
        return Err(refuse("not a regular file"));
    }
    if meta.len() > limits.file_bytes {
        return Err(refuse(&format!("it is larger than {} MB", limits.file_bytes / 1024 / 1024)));
    }
    Ok((name, file, meta.len()))
}

/// Does the path as the caller wrote it (before symlinks were resolved) pass
/// through a hidden name below a root? A relative path is judged in full; an
/// absolute one from the point where it enters a root.
fn written_hidden(given: &Path, candidate: &Path, roots: &[Resolved]) -> bool {
    let hidden = |p: &Path| p.components().any(|c| matches!(c, Component::Normal(n) if n.to_str().is_some_and(|s| s.starts_with('.'))));
    if given.is_relative() {
        return hidden(given);
    }
    roots.iter().any(|r| [&r.canon, &r.given].iter().any(|root| candidate.strip_prefix(root).is_ok_and(hidden)))
}

/// A file name that is safe to hand to a page: no control characters, no
/// separators, never empty.
fn clean_name(n: &str) -> String {
    let c: String = n.chars().filter(|c| !c.is_control() && !matches!(c, '/' | '\\')).take(200).collect();
    if c.trim().is_empty() {
        "file".to_owned()
    } else {
        c
    }
}

/// The MIME type from the extension. Never from the content, and never a
/// guess that could make a page treat bytes as something active: unknown is
/// `application/octet-stream`.
fn mime_for(name: &str) -> &'static str {
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "pdf" => "application/pdf",
        "txt" | "log" | "md" => "text/plain",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "json" => "application/json",
        "xml" => "application/xml",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

// ── .gitignore ───────────────────────────────────────────────────────────────

/// The patterns of one folder: its `.gitignore`, and for the root also
/// `.git/info/exclude`. Only a regular file (never a link) of a sane size is
/// read; anything else adds no patterns.
fn level_matcher(dir: &Path, root: bool) -> Gitignore {
    let mut b = GitignoreBuilder::new(dir);
    let mut files = vec![dir.join(".gitignore")];
    if root {
        files.push(dir.join(".git").join("info").join("exclude"));
    }
    for f in files {
        if std::fs::symlink_metadata(&f).is_ok_and(|m| m.file_type().is_file() && m.len() <= MAX_GITIGNORE_BYTES) {
            // A line git could not parse is skipped, as git does.
            let _ = b.add(&f);
        }
    }
    b.build().unwrap_or_else(|_| Gitignore::empty())
}

/// Does git ignore `root/rel…`? The rules of git: every folder on the way
/// has a say (the deepest `.gitignore` first), and a file in an ignored folder
/// is ignored whatever a later `!` says about the file itself.
fn gitignored(root: &Path, rel: &[String]) -> bool {
    let mut levels: Vec<Gitignore> = Vec::with_capacity(rel.len());
    let mut dir = root.to_path_buf();
    for (i, part) in rel.iter().enumerate() {
        levels.push(level_matcher(&dir, i == 0));
        dir.push(part);
    }
    let mut p = root.to_path_buf();
    for (i, part) in rel.iter().enumerate() {
        p.push(part);
        let is_dir = i + 1 < rel.len();
        for gi in levels[..=i].iter().rev() {
            let m = gi.matched(&p, is_dir);
            if m.is_ignore() {
                return true;
            }
            if m.is_whitelist() {
                break;
            }
        }
    }
    false
}

// ── Opening without following links ──────────────────────────────────────────

/// Open `root/rel…` by walking from the root's handle, one component at a
/// time, never following a link.
#[cfg(unix)]
fn open_walk(root: &Path, rel: &[String], _canon: &Path) -> std::io::Result<File> {
    use std::ffi::CString;
    use std::io;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::OpenOptionsExt;

    let mut dir = std::fs::OpenOptions::new().read(true).custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC).open(root)?;
    for (i, part) in rel.iter().enumerate() {
        let last = i + 1 == rel.len();
        let name = CString::new(part.as_str()).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
        // The last component is opened non-blocking so that a FIFO swapped in
        // after the checks cannot hang the call; it is refused after the open
        // when it is not a regular file.
        let flags = if last { libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC } else { libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC };
        // SAFETY: `dir` is an open descriptor for the whole call; `name` is
        // NUL-terminated and outlives it; the flags are plain open(2) flags.
        let raw = unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), flags) };
        if raw < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `raw` is a fresh descriptor that nothing else owns.
        let f = unsafe { File::from_raw_fd(raw) };
        if last {
            return Ok(f);
        }
        dir = f;
    }
    Err(io::Error::from(io::ErrorKind::InvalidInput))
}

/// No `openat` here: refuse a link at any component, open, and check that the
/// path still resolves to the file that was judged.
#[cfg(not(unix))]
fn open_walk(root: &Path, rel: &[String], canon: &Path) -> std::io::Result<File> {
    use std::io;
    let mut p = root.to_path_buf();
    for part in rel {
        p.push(part);
        let m = std::fs::symlink_metadata(&p)?;
        if m.file_type().is_symlink() || hidden_attribute(&m) {
            return Err(io::Error::other("a link or a hidden item on the way"));
        }
    }
    let f = File::open(&p)?;
    if std::fs::canonicalize(&p)? != canon {
        return Err(io::Error::other("the path changed while it was being opened"));
    }
    Ok(f)
}

#[cfg(windows)]
fn hidden_attribute(m: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    m.file_attributes() & 0x2 != 0
}

#[cfg(all(not(unix), not(windows)))]
fn hidden_attribute(_: &std::fs::Metadata) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(p: &Path) -> String {
        p.display().to_string()
    }

    /// A project with `a.png`, `docs/b.txt`, and the things that must never go.
    fn project() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap().join("proj");
        std::fs::create_dir_all(root.join("docs")).unwrap();
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        std::fs::create_dir_all(root.join(".git/info")).unwrap();
        std::fs::write(root.join("a.png"), [1u8, 2, 3]).unwrap();
        std::fs::write(root.join("docs/b.txt"), "hello").unwrap();
        std::fs::write(root.join(".env"), "TOKEN=x").unwrap();
        std::fs::write(root.join(".astral/secrets.local.json"), "{}").unwrap();
        std::fs::write(root.join(".gitignore"), "build/\n*.secret\n.astral/\n!keep.secret\n").unwrap();
        (t, root)
    }

    fn root(p: &Path) -> Vec<AllowedRoot> {
        vec![AllowedRoot { path: p.to_path_buf(), allow_ignored: false }]
    }

    fn err(paths: &[&str], roots: &[AllowedRoot]) -> String {
        load_files(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), roots, Limits::DEFAULT).unwrap_err()
    }

    fn ok(paths: &[&str], roots: &[AllowedRoot]) -> Vec<UploadFile> {
        load_files(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), roots, Limits::DEFAULT).unwrap()
    }

    #[test]
    fn reads_files_by_relative_and_absolute_path() {
        let (_t, p) = project();
        let r = root(&p);
        let f = ok(&["a.png", &s(&p.join("docs/b.txt"))], &r);
        assert_eq!(f[0], UploadFile { name: "a.png".into(), mime: "image/png", bytes: vec![1, 2, 3] });
        assert_eq!((f[1].name.as_str(), f[1].mime, f[1].bytes.as_slice()), ("b.txt", "text/plain", &b"hello"[..]));
    }

    #[test]
    fn a_path_with_dot_dot_is_refused_as_written() {
        let (t, p) = project();
        std::fs::write(t.path().join("outside.txt"), "x").unwrap();
        let r = root(&p);
        for bad in ["../outside.txt", "docs/../a.png", &format!("{}/docs/../a.png", p.display())] {
            let e = err(&[bad], &r);
            assert!(e.contains("..") && e.starts_with("refused"), "{bad}: {e}");
        }
    }

    #[test]
    fn a_file_outside_every_root_is_refused_and_looks_like_a_missing_one() {
        let (t, p) = project();
        let other = t.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(other.join("x.txt"), "x").unwrap();
        let r = root(&p);
        let outside_exists = err(&[&s(&other.join("x.txt"))], &r);
        let outside_missing = err(&[&s(&other.join("nope.txt"))], &r);
        // Same wording but for the path itself: no oracle for what exists outside.
        assert_eq!(outside_exists.replace("x.txt", "F"), outside_missing.replace("nope.txt", "F"));
        assert!(outside_exists.contains("not a file inside a folder allowed for uploads"), "{outside_exists}");
        assert!(err(&["/etc/hosts"], &r).contains("allowed for uploads"));
        // A folder is not a file either.
        assert!(err(&["docs"], &r).contains("not a regular file"));
    }

    #[test]
    fn hidden_files_and_folders_are_refused() {
        let (_t, p) = project();
        let r = root(&p);
        for hidden in [".env", ".astral/secrets.local.json", ".git/info", &s(&p.join(".env"))] {
            let e = err(&[hidden], &r);
            assert!(e.contains("hidden"), "{hidden}: {e}");
        }
        // The root itself may be a hidden folder: only what is below it counts.
        let t = tempfile::tempdir().unwrap();
        let hidden_root = std::fs::canonicalize(t.path()).unwrap().join(".work");
        std::fs::create_dir_all(&hidden_root).unwrap();
        std::fs::write(hidden_root.join("ok.txt"), "x").unwrap();
        assert_eq!(ok(&["ok.txt"], &root(&hidden_root))[0].name, "ok.txt");
    }

    #[test]
    fn gitignored_files_are_refused_with_gits_rules() {
        let (_t, p) = project();
        std::fs::create_dir_all(p.join("build/sub")).unwrap();
        std::fs::write(p.join("build/out.png"), "o").unwrap();
        std::fs::write(p.join("build/sub/deep.png"), "o").unwrap();
        std::fs::write(p.join("notes.secret"), "s").unwrap();
        std::fs::write(p.join("keep.secret"), "k").unwrap();
        std::fs::write(p.join("docs/.gitignore"), "*.tmp\n!/b.txt\n").unwrap();
        std::fs::write(p.join("docs/x.tmp"), "t").unwrap();
        let r = root(&p);
        for ignored in ["build/out.png", "build/sub/deep.png", "notes.secret", "docs/x.tmp"] {
            let e = err(&[ignored], &r);
            assert!(e.contains(".gitignore"), "{ignored}: {e}");
        }
        // `!keep.secret` re-includes it; a nested rule can re-include too.
        assert_eq!(ok(&["keep.secret", "docs/b.txt"], &r).len(), 2);
    }

    #[test]
    fn a_user_folder_may_allow_ignored_files_but_never_hidden_ones() {
        let (_t, p) = project();
        std::fs::write(p.join("notes.secret"), "s").unwrap();
        let allow = vec![AllowedRoot { path: p.clone(), allow_ignored: true }];
        assert_eq!(ok(&["notes.secret"], &allow)[0].bytes, b"s");
        assert!(err(&[".env"], &allow).contains("hidden"));
    }

    #[test]
    fn size_and_count_caps() {
        let (_t, p) = project();
        std::fs::write(p.join("big.bin"), vec![0u8; 600]).unwrap();
        std::fs::write(p.join("mid.bin"), vec![0u8; 400]).unwrap();
        let r = root(&p);
        let lim = Limits { file_bytes: 500, total_bytes: 800, files: 2 };
        let go = |paths: &[&str]| load_files(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), &r, lim);
        assert!(go(&["big.bin"]).unwrap_err().contains("larger than"));
        assert!(go(&["mid.bin", "mid.bin", "mid.bin"]).unwrap_err().contains("at most 2 files"));
        // Exactly the cap passes; one byte more does not (see the next test).
        assert_eq!(go(&["mid.bin", "mid.bin"]).unwrap().len(), 2);
    }

    #[test]
    fn the_total_cap_is_checked_before_anything_is_read() {
        let (_t, p) = project();
        std::fs::write(p.join("one.bin"), vec![0u8; 400]).unwrap();
        std::fs::write(p.join("two.bin"), vec![0u8; 400]).unwrap();
        let r = root(&p);
        let lim = Limits { file_bytes: 500, total_bytes: 700, files: 5 };
        let e = load_files(&["one.bin".into(), "two.bin".into()], &r, lim).unwrap_err();
        assert!(e.contains("add up to more than"), "{e}");
        assert_eq!(load_files(&["one.bin".into()], &r, lim).unwrap()[0].bytes.len(), 400);
        // The defaults are the documented ones.
        assert_eq!((MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_FILES), (25 << 20, 50 << 20, 10));
    }

    #[test]
    fn no_paths_no_roots_and_junk_paths() {
        let (_t, p) = project();
        let r = root(&p);
        assert!(load_files(&[], &r, Limits::DEFAULT).is_err());
        assert_eq!(load_files(&["a.png".into()], &[], Limits::DEFAULT).unwrap_err(), NO_ROOTS);
        assert_eq!(load_files(&["a.png".into()], &root(&p.join("missing")), Limits::DEFAULT).unwrap_err(), NO_ROOTS);
        assert!(err(&[""], &r).contains("not a usable path"));
        assert!(err(&["a\0.png"], &r).contains("not a usable path"));
        assert!(err(&[&"x".repeat(2000)], &r).contains("not a usable path"));
        // The file-system root is never a root.
        assert_eq!(load_files(&["etc/hosts".into()], &root(Path::new("/")), Limits::DEFAULT).unwrap_err(), NO_ROOTS);
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_that_leaves_the_roots_is_refused() {
        let (t, p) = project();
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), "s").unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), p.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(&outside, p.join("dirlink")).unwrap();
        let r = root(&p);
        for via in ["link.txt", "dirlink/secret.txt", &s(&p.join("dirlink/secret.txt"))] {
            let e = err(&[via], &r);
            assert!(e.contains("allowed for uploads"), "{via}: {e}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_inside_the_root_is_judged_by_where_it_ends() {
        let (_t, p) = project();
        // Visible name, hidden target.
        std::os::unix::fs::symlink(p.join(".env"), p.join("innocent.txt")).unwrap();
        // Hidden name, visible target.
        std::os::unix::fs::symlink(p.join("a.png"), p.join(".pic")).unwrap();
        // Visible name, visible target: fine.
        std::os::unix::fs::symlink(p.join("docs/b.txt"), p.join("alias.txt")).unwrap();
        // Visible name, gitignored target.
        std::fs::write(p.join("n.secret"), "s").unwrap();
        std::os::unix::fs::symlink(p.join("n.secret"), p.join("fine.txt")).unwrap();
        let r = root(&p);
        assert!(err(&["innocent.txt"], &r).contains("hidden"));
        assert!(err(&[".pic"], &r).contains("hidden"));
        assert!(err(&["fine.txt"], &r).contains(".gitignore"));
        let f = ok(&["alias.txt"], &r);
        assert_eq!((f[0].name.as_str(), f[0].bytes.as_slice()), ("b.txt", &b"hello"[..]));
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_root_resolves_and_a_path_through_it_works() {
        let (t, p) = project();
        let alias = t.path().join("alias-root");
        std::os::unix::fs::symlink(&p, &alias).unwrap();
        let r = root(&alias);
        assert_eq!(ok(&["a.png"], &r)[0].bytes, [1, 2, 3]);
        assert_eq!(ok(&[&s(&alias.join("a.png"))], &r)[0].name, "a.png");
        assert!(err(&[&s(&alias.join(".env"))], &r).contains("hidden"));
    }

    #[cfg(unix)]
    #[test]
    fn non_regular_files_are_refused() {
        let (_t, p) = project();
        let fifo = std::ffi::CString::new(s(&p.join("pipe"))).unwrap();
        // SAFETY: `fifo` is a NUL-terminated path that outlives the call.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        let r = root(&p);
        let e = err(&["pipe"], &r);
        assert!(e.contains("not a regular file"), "{e}");
    }

    #[cfg(unix)]
    #[test]
    fn the_walk_does_not_follow_a_folder_swapped_for_a_link() {
        let (t, p) = project();
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("b.txt"), "stolen").unwrap();
        // `docs` was judged as a folder; before the open it becomes a link out.
        let docs = p.join("docs");
        std::fs::rename(&docs, p.join("docs-moved")).unwrap();
        std::os::unix::fs::symlink(&outside, &docs).unwrap();
        let canon = p.join("docs/b.txt");
        let e = open_walk(&p, &["docs".into(), "b.txt".into()], &canon).unwrap_err();
        assert!(e.raw_os_error().is_some(), "{e}");
        // Same for the file itself.
        let moved = p.join("docs-moved");
        std::fs::remove_file(&docs).unwrap();
        std::fs::rename(&moved, &docs).unwrap();
        std::fs::remove_file(docs.join("b.txt")).unwrap();
        std::os::unix::fs::symlink(outside.join("b.txt"), docs.join("b.txt")).unwrap();
        assert!(open_walk(&p, &["docs".into(), "b.txt".into()], &canon).is_err());
    }

    #[test]
    fn the_most_specific_root_wins_and_names_carry_no_path() {
        let (_t, p) = project();
        let sub = p.join("docs");
        let roots = vec![AllowedRoot { path: p.clone(), allow_ignored: false }, AllowedRoot { path: sub.clone(), allow_ignored: true }];
        let f = ok(&[&s(&sub.join("b.txt"))], &roots);
        assert_eq!(f[0].name, "b.txt");
        assert!(!f[0].name.contains('/'));
        assert_eq!(clean_name("a\u{7}b/c\\d.png"), "abcd.png");
        assert_eq!(clean_name("\n"), "file");
    }

    #[test]
    fn mime_types_come_from_the_extension() {
        assert_eq!(mime_for("x.PNG"), "image/png");
        assert_eq!(mime_for("x.pdf"), "application/pdf");
        assert_eq!(mime_for("noext"), "application/octet-stream");
        assert_eq!(mime_for("x.exe"), "application/octet-stream");
    }

    #[test]
    fn the_folder_list_round_trips_and_a_bad_file_is_empty() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("upload-folders.json");
        assert!(load_folders(&f).is_empty());
        let list = vec![UploadFolder { path: "/x".into(), allow_ignored: true, added_at: 5 }];
        save_folders(&f, &list).unwrap();
        assert_eq!(load_folders(&f), list);
        assert!(std::fs::read_to_string(&f).unwrap().contains("allowIgnored"));
        std::fs::write(&f, "{not json").unwrap();
        assert!(load_folders(&f).is_empty());
        // `allowIgnored` is optional in an older or hand-written file.
        std::fs::write(&f, r#"[{"path":"/y","addedAt":1}]"#).unwrap();
        assert!(!load_folders(&f)[0].allow_ignored);
    }
}
