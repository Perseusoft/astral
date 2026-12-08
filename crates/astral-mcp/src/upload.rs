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
//! else.
//!
//! Every root, whatever its source (a client's roots, Settings, the saved
//! `upload-folders.json`), is judged first by [`Places::root_refusal`]: never
//! the home folder or a folder that contains it, never a folder that
//! contains or lies inside Astral's data folder, `ASTRAL_DEV_DIR` or a
//! system application-data area (`~/Library`, `%APPDATA%`, `%LOCALAPPDATA%`,
//! the XDG config, data and cache folders), never the file-system root, and
//! on Windows only a local drive (no UNC, no device path). A file under one of
//! those areas is refused even when a root holds it.
//!
//! For every path, in this order:
//!
//! 1. A path with a `..` component is refused as written, before anything is
//!    resolved.
//! 2. **No file-system access yet.** The path as written (absolute, or
//!    relative to the first root) must start with a root, in the form the root
//!    was given or in its canonical form; on Windows only a local drive
//!    prefix is accepted. A UNC path would make Windows contact a remote SMB
//!    server (and send NTLM credentials) and `/net/<host>` makes macOS mount a
//!    remote share, just by being resolved: nothing outside a root is ever
//!    `stat`ed.
//! 3. No component below the root may start with `.` (`.env`, `.git/`,
//!    `.astral/secrets.local.json`, `.ssh/`), judged on the path as written
//!    (before it is resolved, so a missing file and an existing one get the
//!    same answer) and again on the canonical path (a visible symlink to a
//!    hidden file is refused; so is a hidden symlink to a visible one). On
//!    Windows the hidden attribute counts too.
//! 4. A project root's ignore rules are applied with git's rules, on the
//!    written path and again on the canonical one. The rules come from the
//!    real top of the repository (the nearest folder with `.git`, a folder or
//!    a `gitdir:` file) down to the file: every `.gitignore` on the way, the
//!    repository's `info/exclude` and the global excludes file
//!    (`core.excludesFile` read from the git config files, never by running
//!    git; else `$XDG_CONFIG_HOME/git/ignore`, `~/.config/git/ignore`).
//!    Matching is case-insensitive on macOS and Windows. A `.gitignore` or
//!    `info/exclude` on the way that is unreadable, over [`MAX_GITIGNORE_BYTES`]
//!    or a link refuses the upload (it fails closed). A user-added folder may
//!    be marked `allow_ignored`; a project root never is.
//! 5. The path is canonicalized (symlinks resolved) and must lie under one of
//!    the allowed roots. "Does not exist" and "outside the roots" give the
//!    same message, so a path outside is not an oracle for what exists.
//! 6. The file is opened by walking from the root's directory handle one
//!    component at a time with `openat(O_NOFOLLOW)` (Unix), like the export
//!    in `evidence_export.rs`, so a folder swapped for a link after the checks
//!    is refused instead of followed. On the handle: it must be a regular
//!    file (not a FIFO, device or folder) with exactly one hard link (a hard
//!    link is the same bytes under a name the checks did not judge) and
//!    within the size caps, and its bytes are read through that handle.
//!
//! Elsewhere (Windows) there is no `openat`: no component may be a link, the
//! file is opened with `FILE_FLAG_OPEN_REPARSE_POINT` (a reparse point is
//! refused, not followed) and the path of the opened handle
//! (`GetFinalPathNameByHandleW`) must be the canonical path judged above. It
//! is compiled and unit-tested in CI only, never run (#34).
//!
//! Caps: [`MAX_FILE_BYTES`] per file, [`MAX_TOTAL_BYTES`] and [`MAX_FILES`]
//! per call. They are checked on the open handle before any byte is read, and
//! again while reading (a file that grows is cut off, not trusted).

use std::ffi::{OsStr, OsString};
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
/// A `.gitignore` (or `info/exclude`) bigger than this refuses the upload: it
/// is not read, and it cannot be trusted to say nothing.
const MAX_GITIGNORE_BYTES: u64 = 1024 * 1024;
/// A git config file bigger than this is not read.
const MAX_CONFIG_BYTES: u64 = 1024 * 1024;
/// Names compare without regard to case on these systems (their default file
/// systems do), for roots, hidden names and ignore patterns alike.
const CASE_INSENSITIVE: bool = cfg!(any(target_os = "macos", windows));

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

// ── Names and paths, compared the way the file system does ───────────────────

fn same_name(a: &OsStr, b: &OsStr) -> bool {
    if CASE_INSENSITIVE {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

/// What follows `base` in `p`, component by component (case-insensitively on
/// macOS and Windows), or `None` when `p` is not under `base`. Purely textual.
fn strip_prefix_fs(p: &Path, base: &Path) -> Option<Vec<OsString>> {
    let mut pc = p.components();
    for b in base.components() {
        let a = pc.next()?;
        if !same_name(a.as_os_str(), b.as_os_str()) {
            return None;
        }
    }
    Some(pc.map(|c| c.as_os_str().to_owned()).collect())
}

fn under(p: &Path, base: &Path) -> bool {
    strip_prefix_fs(p, base).is_some()
}

/// On Windows, only a local drive (`C:\`, `\\?\C:\`) may start a path: a UNC
/// share, a device path (`\\.\`) or a bare `\` would reach another machine or
/// a device just by being resolved. Everywhere else every path qualifies.
fn local_path_only(p: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::path::Prefix;
        if let Some(Component::Prefix(pre)) = p.components().next() {
            return matches!(pre.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_));
        }
    }
    let _ = p;
    true
}

/// Where the automounter turns a path into a network access (macOS).
fn automount(p: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        let mut c = p.components();
        if matches!(c.next(), Some(Component::RootDir)) {
            return matches!(c.next(), Some(Component::Normal(n)) if ["net", "home", "Network"].iter().any(|a| same_name(n, OsStr::new(a))));
        }
    }
    let _ = p;
    false
}

// ── The places no root may be ─────────────────────────────────────────────────

/// What the machine looks like to the root checks: the home folder, the
/// folders that must stay out of an upload, and where git config lives. Tests
/// build their own; [`Places::system`] reads the real ones.
#[derive(Debug, Clone, Default)]
pub struct Places {
    /// The user's home folder (canonical).
    pub home: Option<PathBuf>,
    /// Astral's data folder, `ASTRAL_DEV_DIR` and the system application-data
    /// areas. No root may be, contain or lie inside one; no file under one
    /// is read.
    pub keep_out: Vec<PathBuf>,
    /// `$XDG_CONFIG_HOME`, for git's global config and ignore file.
    pub xdg_config_home: Option<PathBuf>,
    /// The system-wide git config file.
    pub system_gitconfig: Option<PathBuf>,
}

impl Places {
    /// Nothing known: only the folder rules apply (tests).
    #[must_use]
    pub fn none() -> Self {
        Self::default()
    }

    /// The real places of this machine.
    #[must_use]
    pub fn system() -> Self {
        let canon = |p: PathBuf| std::fs::canonicalize(&p).unwrap_or(p);
        let home = dirs::home_dir().filter(|h| h.is_absolute()).map(canon);
        let mut keep_out: Vec<PathBuf> = Vec::new();
        if let Some(d) = dirs::data_dir() {
            keep_out.push(d.join("astral"));
        }
        if let Some(d) = std::env::var_os("ASTRAL_DEV_DIR").filter(|d| !d.is_empty()).map(PathBuf::from) {
            keep_out.push(d);
        }
        #[cfg(target_os = "macos")]
        if let Some(h) = &home {
            keep_out.push(h.join("Library"));
        }
        for d in [dirs::data_dir(), dirs::data_local_dir(), dirs::config_dir(), dirs::config_local_dir(), dirs::cache_dir()].into_iter().flatten() {
            keep_out.push(d);
        }
        #[cfg(windows)]
        for var in ["APPDATA", "LOCALAPPDATA"] {
            if let Some(d) = std::env::var_os(var).filter(|d| !d.is_empty()) {
                keep_out.push(PathBuf::from(d));
            }
        }
        let keep_out = keep_out.into_iter().filter(|p| p.is_absolute()).map(canon).collect();
        let xdg_config_home = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).filter(|p| p.is_absolute());
        #[cfg(windows)]
        let system_gitconfig = std::env::var_os("PROGRAMDATA").map(|p| PathBuf::from(p).join("Git").join("config"));
        #[cfg(not(windows))]
        let system_gitconfig = Some(PathBuf::from("/etc/gitconfig"));
        Self { home, keep_out, xdg_config_home, system_gitconfig }
    }

    /// Why `canon` (a canonical folder) may not be an upload root, if it may not.
    #[must_use]
    pub fn root_refusal(&self, canon: &Path) -> Option<&'static str> {
        if canon.parent().is_none() {
            return Some("the file-system root cannot be an upload folder");
        }
        if self.home.as_deref().is_some_and(|h| under(h, canon)) {
            return Some("the home folder as a whole, or a folder that contains it, cannot be an upload folder: use the folder that holds the files to attach (for example Pictures/Screenshots)");
        }
        if self.keep_out.iter().any(|k| under(canon, k) || under(k, canon)) {
            return Some("Astral's own data folder, a folder that contains it, or a system application-data folder (Library, AppData, .config, .local/share) cannot be an upload folder");
        }
        None
    }

    /// Is a file under one of the areas no upload may read from?
    fn file_in_keep_out(&self, canon: &Path) -> bool {
        self.keep_out.iter().any(|k| under(canon, k))
    }
}

/// Check a folder the user is about to add in Settings: the same rules every
/// root gets when an upload runs.
///
/// # Errors
///
/// The reason, fit for the user.
pub fn check_folder(canon: &Path) -> Result<(), String> {
    check_folder_in(canon, &Places::system())
}

/// [`check_folder`] against `places`.
///
/// # Errors
///
/// The reason, fit for the user.
pub fn check_folder_in(canon: &Path, places: &Places) -> Result<(), String> {
    if !local_path_only(canon) || automount(canon) {
        return Err("only a folder on a local drive can be an upload folder".into());
    }
    places.root_refusal(canon).map_or(Ok(()), |why| Err(why.to_owned()))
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

/// The roots that pass [`Places::root_refusal`], resolved, and the reasons the
/// others did not. A root is judged on its text first: nothing is resolved
/// that is not an absolute path on a local drive.
fn resolve_roots(roots: &[AllowedRoot], places: &Places) -> (Vec<Resolved>, Vec<&'static str>) {
    let mut out: Vec<Resolved> = Vec::new();
    let mut refused: Vec<&'static str> = Vec::new();
    for r in roots {
        if !r.path.is_absolute() || !local_path_only(&r.path) || automount(&r.path) {
            refused.push("a folder that is not an absolute path on a local drive");
            continue;
        }
        let Ok(canon) = std::fs::canonicalize(&r.path) else { continue };
        if !canon.is_dir() {
            continue;
        }
        if let Some(why) = places.root_refusal(&canon) {
            refused.push(why);
            continue;
        }
        if out.iter().any(|o| o.canon == canon) {
            continue;
        }
        out.push(Resolved { canon, given: r.path.clone(), allow_ignored: r.allow_ignored });
    }
    (out, refused)
}

/// Read `requested` (absolute paths, or relative to the first root) for an
/// upload, with the real places of this machine. Nothing is returned unless
/// every path passes every check.
///
/// # Errors
///
/// A message fit for the agent naming the first path that is refused and why.
pub fn load_files(requested: &[String], roots: &[AllowedRoot], limits: Limits) -> Result<Vec<UploadFile>, String> {
    load_files_in(requested, roots, limits, &Places::system())
}

/// [`load_files`] against `places`.
///
/// # Errors
///
/// As [`load_files`].
pub fn load_files_in(requested: &[String], roots: &[AllowedRoot], limits: Limits, places: &Places) -> Result<Vec<UploadFile>, String> {
    if requested.is_empty() {
        return Err("paths must name at least one file".into());
    }
    if requested.len() > limits.files {
        return Err(format!("at most {} files per upload, got {}", limits.files, requested.len()));
    }
    let (roots, refused) = resolve_roots(roots, places);
    if roots.is_empty() {
        return Err(if refused.is_empty() { NO_ROOTS.to_owned() } else { format!("{NO_ROOTS} (refused: {})", refused.join("; ")) });
    }
    // Open and judge everything first: no byte is read from any file until
    // every file is known to be allowed and the total is within its cap.
    let mut opened: Vec<(String, File, u64)> = Vec::with_capacity(requested.len());
    let mut total: u64 = 0;
    for req in requested {
        let (name, file, size) = open_one(req, &roots, limits, places)?;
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

/// The one message for a hidden name, said the same whether the file exists or not.
fn hidden_msg(req: &str) -> String {
    format!("refused {}: hidden files and folders (a name starting with a dot, such as .env, .git or .astral) are never uploaded", shown(req))
}

fn ignored_msg(req: &str) -> String {
    format!("refused {}: the project's .gitignore matches it, so it is not for sharing; ask the user to add its folder in Astral → Settings → Developer with ignored files allowed", shown(req))
}

fn is_hidden(rel: &[String]) -> bool {
    rel.iter().any(|c| c.starts_with('.'))
}

/// The components after a root, as text. A name that is not text is refused.
fn plain(rest: Vec<OsString>) -> Option<Vec<String>> {
    rest.into_iter().map(|n| n.to_str().map(str::to_owned)).collect()
}

/// The most specific root a path written as `candidate` starts with, in its
/// given or canonical form, and what follows it. No file-system access.
fn textual_root<'a>(candidate: &Path, roots: &'a [Resolved]) -> Option<(&'a Resolved, Vec<OsString>)> {
    roots
        .iter()
        .flat_map(|r| [&r.canon, &r.given].into_iter().filter_map(move |form| strip_prefix_fs(candidate, form).map(|rest| (r, form.components().count(), rest))))
        .max_by_key(|(_, depth, _)| *depth)
        .map(|(r, _, rest)| (r, rest))
}

/// Judge and open one path. Returns its name, the open handle and its size.
fn open_one(req: &str, roots: &[Resolved], limits: Limits, places: &Places) -> Result<(String, File, u64), String> {
    let refuse = |why: &str| format!("refused {}: {why}", shown(req));
    if req.trim().is_empty() || req.chars().count() > MAX_PATH_CHARS || req.contains('\0') {
        return Err(refuse("not a usable path"));
    }
    let given = Path::new(req);
    // On Windows a verbatim path (`\\?\C:\...`) is not split at `/` or read for `..`
    // by `components`, so look at the text as well. Unix keeps the check above only
    // (a backslash is an ordinary file name character there).
    let dotdot_in_text = cfg!(windows) && req.split(['/', '\\']).any(|c| c == "..");
    if dotdot_in_text || given.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err(refuse("a path with .. is never accepted: name the file under its folder"));
    }
    // Step 2: text only. Nothing below touches the file system until the path
    // is known to start with a root.
    if !local_path_only(given) {
        return Err(outside(req));
    }
    let candidate = if given.is_absolute() { given.to_path_buf() } else { roots[0].canon.join(given) };
    if !local_path_only(&candidate) {
        return Err(outside(req));
    }
    let (written_root, rest) = textual_root(&candidate, roots).ok_or_else(|| outside(req))?;
    let written = plain(rest).ok_or_else(|| refuse("its path is not valid text"))?;
    if written.is_empty() {
        return Err(refuse("that is a folder, not a file"));
    }
    // Step 3 and 4 on the path as written: the same answer whether the file exists.
    if is_hidden(&written) {
        return Err(hidden_msg(req));
    }
    if !written_root.allow_ignored && gitignored(&written_root.canon, &written, places).map_err(|e| refuse(&e))? {
        return Err(ignored_msg(req));
    }
    #[cfg(windows)]
    no_link_on_the_way(&written_root.canon, &written).map_err(|_| outside(req))?;
    // Step 5: now the file system.
    let canon = std::fs::canonicalize(&candidate).map_err(|_| outside(req))?;
    if places.file_in_keep_out(&canon) {
        return Err(outside(req));
    }
    // The most specific root that holds the canonical path.
    let (root, rest) = roots.iter().filter_map(|r| strip_prefix_fs(&canon, &r.canon).map(|rest| (r, rest))).max_by_key(|(r, _)| r.canon.components().count()).ok_or_else(|| outside(req))?;
    let rel = plain(rest).ok_or_else(|| refuse("its path is not valid text"))?;
    let Some(last) = rel.last() else { return Err(refuse("that is a folder, not a file")) };
    if is_hidden(&rel) {
        return Err(hidden_msg(req));
    }
    if !root.allow_ignored && (rel != written || !std::ptr::eq(root, written_root)) && gitignored(&root.canon, &rel, places).map_err(|e| refuse(&e))? {
        return Err(ignored_msg(req));
    }
    let name = clean_name(last);
    let file = open_walk(&root.canon, &rel, &canon).map_err(|e| refuse(&format!("could not open it without following a link ({e})")))?;
    let meta = file.metadata().map_err(|e| refuse(&format!("could not read it ({e})")))?;
    if !meta.file_type().is_file() {
        return Err(refuse("not a regular file"));
    }
    if link_count(&file, &meta).map_err(|e| refuse(&format!("could not read it ({e})")))? > 1 {
        return Err(refuse("it has more than one hard link, so its name here is not the only one it has: copy it to a new file first"));
    }
    if meta.len() > limits.file_bytes {
        return Err(refuse(&format!("it is larger than {} MB", limits.file_bytes / 1024 / 1024)));
    }
    Ok((name, file, meta.len()))
}

/// How many names the open file has.
#[cfg(unix)]
#[allow(clippy::unnecessary_wraps)] // the same shape as the other platforms'
fn link_count(_: &File, m: &std::fs::Metadata) -> std::io::Result<u64> {
    use std::os::unix::fs::MetadataExt;
    Ok(m.nlink())
}

#[cfg(windows)]
fn link_count(f: &File, _: &std::fs::Metadata) -> std::io::Result<u64> {
    win::info(f).map(|(_, n)| u64::from(n))
}

#[cfg(not(any(unix, windows)))]
fn link_count(_: &File, _: &std::fs::Metadata) -> std::io::Result<u64> {
    Ok(1)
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

/// Read a small file the repository itself provides, never through a link.
/// `Ok(None)`: it is not there. `Err`: it is there and cannot be trusted
/// (a link, not a regular file, over `cap`, unreadable).
fn read_repo_file(path: &Path, cap: u64) -> Result<Option<String>, String> {
    let m = match std::fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("could not read {} ({e})", path.file_name().map_or_else(String::new, |n| n.to_string_lossy().into_owned()))),
    };
    let name = path.file_name().map_or_else(String::new, |n| n.to_string_lossy().into_owned());
    if m.file_type().is_symlink() || !m.file_type().is_file() {
        return Err(format!("a {name} on its way is a link or not a plain file, so what it ignores cannot be known"));
    }
    if m.len() > cap {
        return Err(format!("a {name} on its way is bigger than {} KB, so what it ignores cannot be known", cap / 1024));
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC);
    }
    let f = opts.open(path).map_err(|e| format!("a {name} on its way could not be read ({e}), so what it ignores cannot be known"))?;
    let mut buf = Vec::new();
    f.take(cap + 1).read_to_end(&mut buf).map_err(|e| format!("a {name} on its way could not be read ({e}), so what it ignores cannot be known"))?;
    if buf.len() as u64 > cap {
        return Err(format!("a {name} on its way is bigger than {} KB, so what it ignores cannot be known", cap / 1024));
    }
    Ok(Some(String::from_utf8_lossy(&buf).into_owned()))
}

/// A file of the user's own (git config, the global excludes file): read
/// through links (dotfiles are often links), capped, and skipped when it
/// cannot be read.
fn read_user_file(path: &Path, cap: u64) -> Option<String> {
    let f = File::open(path).ok()?;
    if !f.metadata().ok()?.is_file() {
        return None;
    }
    let mut buf = Vec::new();
    f.take(cap + 1).read_to_end(&mut buf).ok()?;
    (buf.len() as u64 <= cap).then(|| String::from_utf8_lossy(&buf).into_owned())
}

fn matcher(base: &Path, texts: &[String]) -> Gitignore {
    let mut b = GitignoreBuilder::new(base);
    // Before any pattern: the setting applies only to patterns added after it.
    let _ = b.case_insensitive(CASE_INSENSITIVE);
    for t in texts {
        for line in t.lines() {
            // A line git could not parse is skipped, as git does.
            let _ = b.add_line(None, line);
        }
    }
    b.build().unwrap_or_else(|_| Gitignore::empty())
}

/// Where a repository is: its top folder and the git directories that hold
/// its `info/exclude` and config.
struct Repo {
    top: PathBuf,
    gitdirs: Vec<PathBuf>,
}

/// The nearest folder at or above `start` that has `.git`. `.git` may be a
/// folder, or a file `gitdir: <path>` (a worktree or a submodule), whose
/// `commondir` also holds `info/exclude`. A `.git` at `start` that is neither,
/// or a `gitdir:` that cannot be followed, refuses the upload; above `start`
/// anything unreadable is skipped.
fn find_repo(start: &Path) -> Result<Option<Repo>, String> {
    for dir in start.ancestors() {
        let g = dir.join(".git");
        let strict = dir == start;
        let m = match std::fs::symlink_metadata(&g) {
            Ok(m) => m,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound || !strict => continue,
            Err(_) => return Err("its .git could not be read, so what the repository ignores cannot be known".into()),
        };
        let found = if m.file_type().is_dir() {
            Some(vec![g])
        } else if m.file_type().is_file() {
            gitdirs_of_file(dir, &g)
        } else {
            None
        };
        match found {
            Some(gitdirs) => return Ok(Some(Repo { top: dir.to_path_buf(), gitdirs })),
            None if strict => return Err("its .git is a link or a file git's `gitdir:` does not describe, so what the repository ignores cannot be known".into()),
            None => {}
        }
    }
    Ok(None)
}

/// The git directory a `.git` file names, and its common directory when it
/// has one (a linked worktree keeps `info/exclude` and `config` there).
fn gitdirs_of_file(dir: &Path, file: &Path) -> Option<Vec<PathBuf>> {
    let text = read_repo_file(file, 4096).ok()??;
    let target = text.lines().next()?.strip_prefix("gitdir:")?.trim();
    let resolve = |base: &Path, t: &str| {
        let p = Path::new(t);
        let p = if p.is_absolute() { p.to_path_buf() } else { base.join(p) };
        local_path_only(&p).then_some(p)
    };
    let gitdir = resolve(dir, target)?;
    let mut out = vec![gitdir.clone()];
    if let Some(Some(c)) = read_repo_file(&gitdir.join("commondir"), 4096).ok().map(|o| o.and_then(|t| resolve(&gitdir, t.lines().next().unwrap_or("").trim()))) {
        out.push(c);
    }
    Some(out)
}

/// `core.excludesFile` of one git config text.
fn excludes_file_of(config: &str) -> Option<String> {
    let mut in_core = false;
    let mut found = None;
    for raw in config.lines() {
        let line = raw.trim();
        if let Some(h) = line.strip_prefix('[') {
            // `[core]`, not `[core "sub"]`.
            in_core = h.split(']').next().is_some_and(|name| name.trim().eq_ignore_ascii_case("core"));
            continue;
        }
        if !in_core {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        if !k.trim().eq_ignore_ascii_case("excludesfile") {
            continue;
        }
        let v = v.trim();
        let v = match v.strip_prefix('"') {
            Some(q) => q.split('"').next().unwrap_or("").to_owned(),
            None => v.split(['#', ';']).next().unwrap_or("").trim().to_owned(),
        };
        if !v.is_empty() {
            found = Some(v);
        }
    }
    found
}

/// The global excludes file: `core.excludesFile` from the system, global and
/// repository git config files (the last one that sets it wins; `include`d
/// files are not followed), else git's default. Never runs git.
fn global_excludes(repo: Option<&Repo>, places: &Places) -> Option<PathBuf> {
    let home = places.home.as_deref();
    let xdg = places.xdg_config_home.clone().or_else(|| home.map(|h| h.join(".config")));
    let mut configs: Vec<PathBuf> = Vec::new();
    configs.extend(places.system_gitconfig.clone());
    configs.extend(xdg.as_ref().map(|x| x.join("git").join("config")));
    configs.extend(home.map(|h| h.join(".gitconfig")));
    configs.extend(repo.into_iter().flat_map(|r| r.gitdirs.iter().map(|g| g.join("config"))));
    let mut set: Option<String> = None;
    for c in configs {
        if let Some(v) = read_user_file(&c, MAX_CONFIG_BYTES).and_then(|t| excludes_file_of(&t)) {
            set = Some(v);
        }
    }
    match set {
        Some(v) => match v.strip_prefix("~/") {
            Some(rest) => home.map(|h| h.join(rest)),
            None => Some(PathBuf::from(&v)).filter(|p| p.is_absolute() && local_path_only(p)),
        },
        None => xdg.map(|x| x.join("git").join("ignore")),
    }
}

/// Does git ignore `root/rel…`? The rules of git, from the top of the
/// repository the root is in (the root itself when there is none) down to the
/// file: every folder on the way has a say (the deepest `.gitignore` first,
/// then `info/exclude`, then the global excludes file), and a file in an
/// ignored folder is ignored whatever a later `!` says about the file itself.
/// The folders from the top down to the root are not themselves judged: the
/// user chose the root.
///
/// # Errors
///
/// A `.gitignore` or `info/exclude` on the way cannot be trusted (unreadable,
/// too big, a link), or `.git` cannot be followed.
fn gitignored(root: &Path, rel: &[String], places: &Places) -> Result<bool, String> {
    let repo = find_repo(root)?;
    let top = repo.as_ref().map_or(root, |r| r.top.as_path());
    let mut full: Vec<OsString> = root.strip_prefix(top).map(|p| p.components().map(|c| c.as_os_str().to_owned()).collect()).unwrap_or_default();
    let above = full.len();
    full.extend(rel.iter().map(OsString::from));
    // The `.gitignore` of every folder from the top down to the file's folder.
    let mut levels: Vec<Gitignore> = Vec::with_capacity(full.len());
    let mut dir = top.to_path_buf();
    for part in &full {
        let text = read_repo_file(&dir.join(".gitignore"), MAX_GITIGNORE_BYTES)?;
        levels.push(matcher(&dir, &text.into_iter().collect::<Vec<_>>()));
        dir.push(part);
    }
    let mut info_texts = Vec::new();
    for g in repo.iter().flat_map(|r| r.gitdirs.iter()) {
        info_texts.extend(read_repo_file(&g.join("info").join("exclude"), MAX_GITIGNORE_BYTES)?);
    }
    let info = matcher(top, &info_texts);
    let global = matcher(top, &global_excludes(repo.as_ref(), places).and_then(|p| read_user_file(&p, MAX_GITIGNORE_BYTES)).into_iter().collect::<Vec<_>>());
    let mut p = top.to_path_buf();
    for (i, part) in full.iter().enumerate() {
        p.push(part);
        if i < above {
            continue;
        }
        let is_dir = i + 1 < full.len();
        for gi in levels[..=i].iter().rev().chain([&info, &global]) {
            let m = gi.matched(&p, is_dir);
            if m.is_ignore() {
                return Ok(true);
            }
            if m.is_whitelist() {
                break;
            }
        }
    }
    Ok(false)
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

/// Before anything is resolved (Windows): a link on the way could lead to a
/// remote share, and links are refused here anyway.
#[cfg(windows)]
fn no_link_on_the_way(root: &Path, rel: &[String]) -> std::io::Result<()> {
    let mut p = root.to_path_buf();
    for part in rel {
        p.push(part);
        match std::fs::symlink_metadata(&p) {
            Ok(m) if m.file_type().is_symlink() => return Err(std::io::Error::other("a link on the way")),
            _ => {}
        }
    }
    Ok(())
}

/// No `openat` here: refuse a link at any component, open the file without
/// following a reparse point, and check that the opened handle is the file that
/// was judged.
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
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_OPEN_REPARSE_POINT: a reparse point is opened as itself,
        // not followed, and refused below.
        let f = std::fs::OpenOptions::new().read(true).custom_flags(0x0020_0000).open(&p)?;
        let (attrs, _) = win::info(&f)?;
        if attrs & 0x400 != 0 {
            return Err(io::Error::other("a reparse point"));
        }
        let opened = win::final_path(&f)?;
        if opened.to_lowercase() != canon.to_string_lossy().to_lowercase() {
            return Err(io::Error::other("the opened file is not the file that was checked"));
        }
        Ok(f)
    }
    #[cfg(not(windows))]
    {
        let f = File::open(&p)?;
        if std::fs::canonicalize(&p)? != canon {
            return Err(io::Error::other("the path changed while it was being opened"));
        }
        Ok(f)
    }
}

/// What the handle itself says (Windows).
#[cfg(windows)]
mod win {
    use std::fs::File;
    use std::os::windows::io::AsRawHandle;

    use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION};

    /// `(attributes, number of links)` of an open file.
    pub fn info(f: &File) -> std::io::Result<(u32, u32)> {
        // SAFETY: an all-zero BY_HANDLE_FILE_INFORMATION is a valid value (plain integers).
        let mut i: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        // SAFETY: the handle is open for the whole call (`f` is borrowed) and `i` is a valid out pointer.
        let ok = unsafe { GetFileInformationByHandle(f.as_raw_handle().cast(), std::ptr::addr_of_mut!(i)) };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok((i.dwFileAttributes, i.nNumberOfLinks))
    }

    /// The path the open handle really refers to (`\\?\C:\...`).
    pub fn final_path(f: &File) -> std::io::Result<String> {
        let mut buf = vec![0u16; 1024];
        loop {
            // SAFETY: the handle is open for the whole call; `buf` is a valid
            // writable buffer of the length passed.
            let n = unsafe { GetFinalPathNameByHandleW(f.as_raw_handle().cast(), buf.as_mut_ptr(), u32::try_from(buf.len()).unwrap_or(u32::MAX), 0) } as usize;
            if n == 0 {
                return Err(std::io::Error::last_os_error());
            }
            if n < buf.len() {
                return Ok(String::from_utf16_lossy(&buf[..n]));
            }
            // Too small: `n` is the size needed, with the terminator.
            buf.resize(n + 1, 0);
        }
    }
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

    /// `load_files` against no known places: only the folder rules apply.
    fn lf(requested: &[String], roots: &[AllowedRoot], limits: Limits) -> Result<Vec<UploadFile>, String> {
        load_files_in(requested, roots, limits, &Places::none())
    }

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
        lf(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), roots, Limits::DEFAULT).unwrap_err()
    }

    fn ok(paths: &[&str], roots: &[AllowedRoot]) -> Vec<UploadFile> {
        lf(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), roots, Limits::DEFAULT).unwrap()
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
        let e = err(&["docs"], &r);
        // Windows cannot open a directory as a file, so it is refused one step earlier.
        assert!(e.starts_with("refused") && (e.contains("not a regular file") || (cfg!(windows) && e.contains("could not open"))), "{e}");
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
        let go = |paths: &[&str]| lf(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), &r, lim);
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
        let e = lf(&["one.bin".into(), "two.bin".into()], &r, lim).unwrap_err();
        assert!(e.contains("add up to more than"), "{e}");
        assert_eq!(lf(&["one.bin".into()], &r, lim).unwrap()[0].bytes.len(), 400);
        // The defaults are the documented ones.
        assert_eq!((MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_FILES), (25 << 20, 50 << 20, 10));
    }

    #[test]
    fn no_paths_no_roots_and_junk_paths() {
        let (_t, p) = project();
        let r = root(&p);
        assert!(lf(&[], &r, Limits::DEFAULT).is_err());
        assert_eq!(lf(&["a.png".into()], &[], Limits::DEFAULT).unwrap_err(), NO_ROOTS);
        assert_eq!(lf(&["a.png".into()], &root(&p.join("missing")), Limits::DEFAULT).unwrap_err(), NO_ROOTS);
        assert!(err(&[""], &r).contains("not a usable path"));
        assert!(err(&["a\0.png"], &r).contains("not a usable path"));
        assert!(err(&[&"x".repeat(2000)], &r).contains("not a usable path"));
        // The file-system root is never a root.
        assert!(lf(&["etc/hosts".into()], &root(Path::new("/")), Limits::DEFAULT).unwrap_err().starts_with(NO_ROOTS));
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

    // ── The security audit of #151 ───────────────────────────────────────────

    fn write(p: &Path, text: &str) {
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }

    fn canon_tmp() -> (tempfile::TempDir, PathBuf) {
        let t = tempfile::tempdir().unwrap();
        let base = std::fs::canonicalize(t.path()).unwrap();
        (t, base)
    }

    fn lf_in(paths: &[&str], roots: &[AllowedRoot], places: &Places) -> Result<Vec<UploadFile>, String> {
        load_files_in(&paths.iter().map(|p| (*p).to_owned()).collect::<Vec<_>>(), roots, Limits::DEFAULT, places)
    }

    #[test]
    fn a_home_folder_root_or_one_that_contains_it_is_refused_from_any_source() {
        let (_t, base) = canon_tmp();
        let home = base.join("users/me");
        write(&home.join("Pictures/a.png"), "x");
        write(&home.join("secret.txt"), "x");
        let places = Places { home: Some(home.clone()), ..Places::none() };
        // The home folder itself, and its parent (it contains the home folder).
        for bad in [home.clone(), base.join("users"), base.clone()] {
            let e = lf_in(&["secret.txt"], &root(&bad), &places).unwrap_err();
            assert!(e.starts_with(NO_ROOTS) && e.contains("home folder"), "{}: {e}", bad.display());
        }
        // A folder inside it is fine, and one bad root among good ones only drops that root.
        let both = vec![AllowedRoot { path: home.clone(), allow_ignored: true }, AllowedRoot { path: home.join("Pictures"), allow_ignored: false }];
        assert_eq!(lf_in(&["a.png"], &both, &places).unwrap()[0].name, "a.png");
        assert!(lf_in(&[&s(&home.join("secret.txt"))], &both, &places).unwrap_err().contains("allowed for uploads"));
        // The check Settings runs is the same one.
        assert!(check_folder_in(&home, &places).unwrap_err().contains("home folder"));
        assert!(check_folder_in(&home.join("Pictures"), &places).is_ok());
        // The real home folder of this machine.
        if let Some(h) = dirs::home_dir().and_then(|h| std::fs::canonicalize(h).ok()) {
            assert!(check_folder(&h).unwrap_err().contains("home folder"));
        }
    }

    #[test]
    fn astrals_data_and_the_system_app_data_areas_are_never_a_root_nor_read_below_one() {
        let (_t, base) = canon_tmp();
        let (home, lib, data) = (base.join("home"), base.join("home/Library"), base.join("home/data/astral"));
        for d in [&lib, &data] {
            std::fs::create_dir_all(d).unwrap();
        }
        write(&lib.join("Preferences/x.plist"), "p");
        write(&data.join("upload-folders.json"), "[]");
        write(&home.join("proj/ok.txt"), "ok");
        let places = Places { home: Some(home.clone()), keep_out: vec![lib.clone(), data.clone()], ..Places::none() };
        for bad in [lib.clone(), lib.join("Preferences"), data.clone(), data.join("test-runs"), home.join("data")] {
            std::fs::create_dir_all(&bad).unwrap();
            assert!(check_folder_in(&bad, &places).is_err(), "{}", bad.display());
            assert!(lf_in(&["x"], &root(&bad), &places).is_err(), "{}", bad.display());
        }
        // Below an allowed root, a link into one of those areas is not followed to its bytes.
        let r = root(&home.join("proj"));
        assert_eq!(lf_in(&["ok.txt"], &r, &places).unwrap().len(), 1);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(lib.join("Preferences/x.plist"), home.join("proj/pref.txt")).unwrap();
            assert!(lf_in(&["pref.txt"], &r, &places).unwrap_err().contains("allowed for uploads"));
        }
    }

    #[test]
    fn a_root_is_judged_on_its_text_before_anything_is_resolved() {
        // Not absolute: refused, never resolved against the current folder.
        let e = lf(&["a".into()], &root(Path::new("relative/dir")), Limits::DEFAULT).unwrap_err();
        assert!(e.starts_with(NO_ROOTS) && e.contains("local drive"), "{e}");
        #[cfg(target_os = "macos")]
        for net in ["/net/nonexistent.invalid/share", "/Network/Servers/x", "/home/user"] {
            let e = lf(&["a".into()], &root(Path::new(net)), Limits::DEFAULT).unwrap_err();
            assert!(e.contains("local drive"), "{net}: {e}");
        }
        assert!(check_folder_in(Path::new("/"), &Places::none()).is_err());
    }

    #[test]
    fn the_textual_check_comes_before_any_file_system_access() {
        let (t, p) = project();
        let r = root(&p);
        // A path that starts at a mount that does not exist, or a share: refused by its text.
        for far in ["/net/nonexistent.invalid/share/x.png", "/Volumes/nonexistent-volume/x.png", "//nonexistent-host/share/x.png"] {
            let e = err(&[far], &r);
            assert_eq!(e, outside(far), "{far}");
        }
        // The proof by behaviour: a link OUTSIDE the root that resolves into it is
        // not a way in, because the path as written does not start with a root,
        // while the same file through the root's own name works.
        #[cfg(unix)]
        {
            let alias = t.path().join("alias-to-proj");
            std::os::unix::fs::symlink(&p, &alias).unwrap();
            let e = err(&[&s(&alias.join("a.png"))], &r);
            assert_eq!(e, outside(&s(&alias.join("a.png"))));
            assert_eq!(ok(&[&s(&p.join("a.png"))], &r).len(), 1);
        }
        let _ = t;
    }

    #[test]
    fn root_matching_is_textual_and_follows_the_file_systems_case_rules() {
        let a = Path::new("/Work/Proj/a.png");
        assert_eq!(strip_prefix_fs(a, Path::new("/Work/Proj")).map(|v| v.len()), Some(1));
        assert!(strip_prefix_fs(a, Path::new("/Work/Pro")).is_none(), "whole components only");
        assert!(strip_prefix_fs(a, Path::new("/Work/Other")).is_none());
        assert_eq!(strip_prefix_fs(a, Path::new("/work/proj")).is_some(), CASE_INSENSITIVE);
    }

    #[cfg(windows)]
    #[test]
    fn only_a_local_drive_may_start_a_path_on_windows() {
        for ok in [r"C:\work\a.png", r"\\?\C:\work\a.png", "relative.png"] {
            assert!(local_path_only(Path::new(ok)), "{ok}");
        }
        for bad in [r"\\server\share\a.png", r"\\?\UNC\server\share\a.png", r"\\.\pipe\x", r"\\?\GLOBALROOT\Device\x"] {
            assert!(!local_path_only(Path::new(bad)), "{bad}");
        }
    }

    #[test]
    fn a_hidden_name_gets_one_answer_whether_the_file_exists_or_not() {
        let (_t, p) = project();
        let r = root(&p);
        // `.env` exists; the others do not. Same message but for the path itself.
        let exists = err(&[".env"], &r);
        for missing in [".nope", ".git/nothing", "docs/.nothing", ".astral/missing.json"] {
            let e = err(&[missing], &r);
            assert_eq!(e.replace(&shown(missing), "P"), exists.replace(&shown(".env"), "P"), "{missing}");
        }
        // Gitignored the same way: an existing ignored file and a missing one.
        std::fs::create_dir_all(p.join("build")).unwrap();
        std::fs::write(p.join("build/out.png"), "o").unwrap();
        let a = err(&["build/out.png"], &r);
        let b = err(&["build/missing.png"], &r);
        assert_eq!(a.replace("out.png", "F"), b.replace("missing.png", "F"));
        assert!(a.contains(".gitignore"));
        // And the absolute form.
        let (pe, pm) = (s(&p.join(".env")), s(&p.join(".missing")));
        let c = err(&[&pe], &r);
        let d = err(&[&pm], &r);
        assert_eq!(c.replace(&shown(&pe), "P"), d.replace(&shown(&pm), "P"));
    }

    #[cfg(unix)]
    #[test]
    fn a_file_with_another_hard_link_is_refused() {
        let (_t, p) = project();
        std::fs::hard_link(p.join("a.png"), p.join("twin.png")).unwrap();
        let r = root(&p);
        for name in ["a.png", "twin.png"] {
            assert!(err(&[name], &r).contains("hard link"), "{name}");
        }
        // The same file with one name is fine, even for a user folder.
        std::fs::remove_file(p.join("twin.png")).unwrap();
        assert_eq!(ok(&["a.png"], &r).len(), 1);
        std::fs::hard_link(p.join("a.png"), p.join("again.png")).unwrap();
        let allow = vec![AllowedRoot { path: p.clone(), allow_ignored: true }];
        assert!(err(&["again.png"], &allow).contains("hard link"));
    }

    #[test]
    fn the_gitignore_of_a_parent_repo_applies_down_to_the_file() {
        let (_t, base) = canon_tmp();
        // The repository is two folders above the root.
        let repo = base.join("repo");
        let proj = repo.join("apps/web");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        write(&repo.join(".gitignore"), "*.log\n/apps/web/dist/\nsecrets/\n");
        write(&repo.join("apps/.gitignore"), "*.tmp\n");
        for f in ["run.log", "dist/app.png", "secrets/key.txt", "x.tmp", "fine.png", "docs/deep.log"] {
            write(&proj.join(f), "x");
        }
        let r = root(&proj);
        for ignored in ["run.log", "dist/app.png", "secrets/key.txt", "x.tmp", "docs/deep.log"] {
            assert!(err(&[ignored], &r).contains(".gitignore"), "{ignored}");
        }
        assert_eq!(ok(&["fine.png"], &r).len(), 1);
        // A folder the user added may allow ignored files.
        assert_eq!(ok(&["run.log"], &[AllowedRoot { path: proj.clone(), allow_ignored: true }]).len(), 1);
        // The root is the user's choice: an ignored root folder does not ignore its content.
        write(&repo.join(".gitignore"), "web/\n/apps/web/\n");
        assert_eq!(ok(&["fine.png"], &r).len(), 1);
    }

    #[test]
    fn info_exclude_and_a_gitdir_file_for_worktrees_and_submodules() {
        let (_t, base) = canon_tmp();
        // A linked worktree: `.git` is a file; info/exclude lives in the common dir.
        let main = base.join("main/.git");
        write(&main.join("info/exclude"), "*.local\n");
        write(&main.join("worktrees/wt/commondir"), "../..\n");
        let wt = base.join("wt");
        write(&wt.join(".git"), &format!("gitdir: {}\n", main.join("worktrees/wt").display()));
        write(&wt.join("a.png"), "x");
        write(&wt.join("notes.local"), "x");
        let r = root(&wt);
        assert!(err(&["notes.local"], &r).contains(".gitignore"));
        assert_eq!(ok(&["a.png"], &r).len(), 1);
        // A submodule: a relative gitdir.
        let sup = base.join("super");
        write(&sup.join(".git/modules/sub/info/exclude"), "*.mine\n");
        write(&sup.join("sub/.git"), "gitdir: ../.git/modules/sub\n");
        write(&sup.join("sub/b.png"), "x");
        write(&sup.join("sub/x.mine"), "x");
        let r = root(&sup.join("sub"));
        assert!(err(&["x.mine"], &r).contains(".gitignore"));
        assert_eq!(ok(&["b.png"], &r).len(), 1);
        // A `.git` file that says nothing usable refuses, rather than ignoring nothing.
        write(&sup.join("bad/.git"), "not a gitdir line\n");
        write(&sup.join("bad/c.png"), "x");
        assert!(err(&["c.png"], &root(&sup.join("bad"))).contains(".git"));
    }

    #[test]
    fn the_global_excludes_file_is_read_from_the_git_config_files_without_running_git() {
        let (_t, base) = canon_tmp();
        let home = base.join("home");
        let proj = base.join("proj");
        write(&proj.join("a.png"), "x");
        write(&proj.join("b.bak"), "x");
        write(&proj.join("c.swp"), "x");
        std::fs::create_dir_all(proj.join(".git")).unwrap();
        let r = root(&proj);
        let places = Places { home: Some(home.clone()), ..Places::none() };
        // No config: git's default, ~/.config/git/ignore.
        write(&home.join(".config/git/ignore"), "*.bak\n");
        assert!(lf_in(&["b.bak"], &r, &places).unwrap_err().contains(".gitignore"));
        assert_eq!(lf_in(&["a.png", "c.swp"], &r, &places).unwrap().len(), 2);
        // `core.excludesFile` in ~/.gitconfig replaces the default (with ~/ and a comment).
        write(&home.join(".gitconfig"), "[user]\n\tname = x\n[core]\n\tExcludesFile = ~/my-ignore # mine\n");
        write(&home.join("my-ignore"), "*.swp\n");
        assert!(lf_in(&["c.swp"], &r, &places).unwrap_err().contains(".gitignore"));
        assert_eq!(lf_in(&["b.bak"], &r, &places).unwrap().len(), 1, "the default file is not read once the config names another");
        // The repository's own config wins over the user's.
        write(&proj.join(".git/config"), &format!("[core]\n\texcludesfile = \"{}\"\n", home.join("repo-ignore").display()));
        write(&home.join("repo-ignore"), "*.png\n");
        assert!(lf_in(&["a.png"], &r, &places).unwrap_err().contains(".gitignore"));
        // $XDG_CONFIG_HOME moves the default.
        let places = Places { home: Some(home.clone()), xdg_config_home: Some(base.join("xdg")), ..Places::none() };
        std::fs::remove_file(proj.join(".git/config")).unwrap();
        std::fs::remove_file(home.join(".gitconfig")).unwrap();
        write(&base.join("xdg/git/ignore"), "*.swp\n");
        assert!(lf_in(&["c.swp"], &r, &places).unwrap_err().contains(".gitignore"));
        assert_eq!(lf_in(&["b.bak"], &r, &places).unwrap().len(), 1);
        // A project .gitignore `!` line beats the global file, as in git.
        write(&proj.join(".gitignore"), "!c.swp\n");
        assert_eq!(lf_in(&["c.swp"], &r, &places).unwrap().len(), 1);
    }

    #[test]
    fn the_config_parser_reads_only_core_excludesfile() {
        assert_eq!(excludes_file_of("[core]\n excludesfile = /a/b\n"), Some("/a/b".into()));
        assert_eq!(excludes_file_of("[CORE]\nExcludesFile=\"/a b/c\" ; x\n"), Some("/a b/c".into()));
        assert_eq!(excludes_file_of("[core \"x\"]\nexcludesfile = /no\n[other]\nexcludesfile = /no\n"), None);
        assert_eq!(excludes_file_of("[core]\nexcludesfile = /one\n[core]\nexcludesfile = /two\n"), Some("/two".into()));
    }

    #[test]
    fn a_gitignore_that_cannot_be_trusted_refuses_the_upload() {
        let (_t, p) = project();
        let r = root(&p);
        // Over the size cap.
        std::fs::write(p.join("docs/.gitignore"), vec![b'#'; usize::try_from(MAX_GITIGNORE_BYTES).unwrap() + 1]).unwrap();
        let e = err(&["docs/b.txt"], &r);
        assert!(e.starts_with("refused") && e.contains("bigger than"), "{e}");
        // A link.
        std::fs::remove_file(p.join("docs/.gitignore")).unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(p.join("a.png"), p.join("docs/.gitignore")).unwrap();
            assert!(err(&["docs/b.txt"], &r).contains("link"), "{}", err(&["docs/b.txt"], &r));
            std::fs::remove_file(p.join("docs/.gitignore")).unwrap();
            // Unreadable (skipped when the tests run as a user who can read anything).
            write(&p.join("docs/.gitignore"), "*.zzz\n");
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(p.join("docs/.gitignore"), std::fs::Permissions::from_mode(0o000)).unwrap();
            if File::open(p.join("docs/.gitignore")).is_err() {
                assert!(err(&["docs/b.txt"], &r).contains("could not be read"));
            }
            std::fs::set_permissions(p.join("docs/.gitignore"), std::fs::Permissions::from_mode(0o644)).unwrap();
        }
        // A directory where the file should be (already gone where the link cases did not run).
        let _ = std::fs::remove_file(p.join("docs/.gitignore"));
        std::fs::create_dir(p.join("docs/.gitignore")).unwrap();
        assert!(err(&["docs/b.txt"], &r).contains("not a plain file"));
        std::fs::remove_dir(p.join("docs/.gitignore")).unwrap();
        // A user folder that allows ignored files does not consult the rules at all.
        std::fs::write(p.join("docs/.gitignore"), vec![b'#'; usize::try_from(MAX_GITIGNORE_BYTES).unwrap() + 1]).unwrap();
        assert_eq!(ok(&["docs/b.txt"], &[AllowedRoot { path: p.clone(), allow_ignored: true }]).len(), 1);
        // Back to a normal file: fine again.
        std::fs::write(p.join("docs/.gitignore"), "*.zzz\n").unwrap();
        assert_eq!(ok(&["docs/b.txt"], &r).len(), 1);
    }

    #[test]
    fn ignore_patterns_match_case_insensitively_on_macos_and_windows() {
        let (_t, p) = project();
        write(&p.join("Notes.SECRET"), "s");
        write(&p.join("Build/Out.png"), "o");
        write(&p.join(".gitignore"), "*.secret\nbuild/\n");
        let r = root(&p);
        let case_blind = CASE_INSENSITIVE;
        assert_eq!(lf(&["Notes.SECRET".into()], &r, Limits::DEFAULT).is_err(), case_blind);
        assert_eq!(lf(&["Build/Out.png".into()], &r, Limits::DEFAULT).is_err(), case_blind);
        write(&p.join("lower.secret"), "s");
        assert!(err(&["lower.secret"], &r).contains(".gitignore"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_path_written_in_another_case_still_belongs_to_its_root_on_macos() {
        let (_t, p) = project();
        let upper = PathBuf::from(p.display().to_string().to_uppercase()).join("a.png");
        // Only on a case-insensitive volume (the default); skip on a case-sensitive one.
        if std::fs::metadata(&upper).is_ok() {
            assert_eq!(ok(&[&s(&upper)], &root(&p))[0].name, "a.png");
        }
    }
}
