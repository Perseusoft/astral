//! Export guide-mode test runs as the folder layout of an Azure DevOps Wiki
//! (the git-backed "provisioned" wiki, `<project>.wiki`), so a team can commit
//! the result to that repo.
//!
//! Layout written under the output root `<out>`:
//!
//! ```text
//! <out>/<wiki_path folders>/<Page>.md     one page per run
//! <out>/<wiki_path folders>/.order        page order, one name per line
//! <out>/.attachments/<unique>.png         every screenshot the pages use
//! ```
//!
//! A page is the guide's Markdown, regenerated from the run's sealed
//! `report.json` (secrets already masked; manual edits of the run's
//! `guide.md` are not carried over), with:
//!
//! * no `# Title` heading (Azure DevOps shows the page title from the file name);
//! * every image link rewritten to `/.attachments/<unique>` (absolute from the
//!   wiki root, as Azure DevOps expects);
//! * no recording link (the recording is not exported); `guide.mp4` and the
//!   subtitles are attached and linked, except that `guide.mp4` is left out
//!   when a step typed a masked value (as its screenshots are) or when it is
//!   larger than [`MAX_VIDEO_BYTES`];
//! * no screenshots for a step in which a masked value was typed: a picture
//!   taken after typing shows the form with what was typed in it. Only the
//!   steps that typed a masked value are known; a secret typed in an earlier
//!   step can still be visible in a later screenshot.
//!
//! No parent page file is created for a `wiki_path` folder.
//!
//! # `docx` and `html`
//!
//! [`export_document`] writes one file, `<out>/<EncodedTitle>.docx` or
//! `.html`, with every screenshot inside it (see [`crate::guide_office`]); no
//! `.order`, no `.attachments`. The checks and the write are the same as for
//! the wiki: everything is checked before the first write, the target must be
//! missing (or a regular file with `overwrite`), a symlink is refused, the
//! file is written to a temporary name and renamed, and a failure removes what
//! the call created. The file stem is subject to the reserved names. Each file
//! carries a marker (see [`crate::guide_office::GENERATOR`]); with
//! [`ReplaceRule::MarkedOnly`] only a marked file is ever replaced, so a
//! person's own `index.html` next to it is safe even with `overwrite`.
//!
//! # Safety of the writes
//!
//! Every check runs before the first write: guides present, page names unique
//! and allowed, screenshots readable, every target either missing or (with
//! `overwrite`) a regular file, and no symlink anywhere among the folders and
//! targets that are written (dangling ones included). Each file is written to
//! a temporary file in its folder and renamed into place, which replaces a
//! link rather than following it; after the folders exist they are resolved
//! again and must still be inside the output root. If a write fails, the files
//! and folders this call created are removed; a file that `overwrite` had
//! already replaced is not restored. Choosing a safe output root is the
//! caller's job ([`resolve_out_dir`] for the `guide_export` tool).

use std::cell::RefCell;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use unicode_normalization::UnicodeNormalization as _;

use crate::testrun::Report;

/// A wiki folder: pages, `.attachments/`, `.order`.
pub const AZURE_DEVOPS_WIKI: &str = "azure-devops-wiki";
/// One Word document with the screenshots embedded.
pub const DOCX: &str = "docx";
/// One self-contained HTML page to copy into Loop, Notion or Confluence.
pub const HTML: &str = "html";
/// Every value `format` accepts.
pub const FORMATS: &[&str] = &[AZURE_DEVOPS_WIKI, DOCX, HTML];
/// Longest title given for a `docx` or `html` export, in characters.
pub const MAX_DOC_TITLE: usize = 200;
/// One screenshot, and all of a document, in bytes.
const MAX_SHOT_BYTES: u64 = 25 << 20;
/// The guide video the wiki export reads into memory to attach; a larger one is left out.
pub const MAX_VIDEO_BYTES: u64 = 100 << 20;
/// Subtitles are small text.
const MAX_SUBTITLE_BYTES: u64 = 4 << 20;
#[cfg(not(test))]
const MAX_DOC_BYTES: usize = 200 << 20;
/// Small in tests, so the size refusal is cheap to reach.
#[cfg(test)]
const MAX_DOC_BYTES: usize = 1 << 20;
/// Attachments folder, at the wiki root.
pub const ATTACHMENTS: &str = ".attachments";
/// Page order file of a wiki folder.
pub const ORDER: &str = ".order";

/// Longest encoded page title in characters (Azure DevOps limit).
const MAX_ENCODED: usize = 235;
/// ... and in UTF-8 bytes, so the file name (with `.md`) fits a file system.
const MAX_ENCODED_BYTES: usize = 240;
/// Longest path of a file written.
const MAX_PATH_BYTES: usize = 1000;
const MAX_FOLDERS: usize = 12;
const MAX_ATTACHMENT_NAME: usize = 120;

/// Page names (lower case, without `.md`) that tools read as instructions or
/// that mean something in a repository.
const RESERVED_PAGES: &[&str] = &[
    "agent",
    "claude",
    "agents",
    "gemini",
    "readme",
    "security",
    "contributing",
    "changelog",
    "license",
    "copilot-instructions",
];
/// Names Windows cannot create, whatever the extension.
const WINDOWS_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Why an export did not happen.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    /// A file it would create already exists (`overwrite` would replace it).
    Conflict,
    /// The request or the target cannot be exported to: no guide, a bad or
    /// reserved name, a symlink, an unsafe folder.
    Invalid,
    /// Reading or writing failed.
    Io,
}

/// An export error: its kind and a message for the person or agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportError {
    pub kind: ErrorKind,
    pub message: String,
    /// Existing files (relative to the output root) that a failed export had
    /// already replaced and could not restore.
    pub replaced: Vec<String>,
}

impl ExportError {
    #[must_use]
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            replaced: Vec::new(),
        }
    }
}

impl std::fmt::Display for ExportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ExportError {}

impl From<ExportError> for String {
    fn from(e: ExportError) -> Self {
        e.message
    }
}

fn err(kind: ErrorKind, message: impl Into<String>) -> ExportError {
    ExportError::new(kind, message)
}

/// One run to export, in page order.
#[derive(Debug, Clone, Copy)]
pub struct RunInput<'a> {
    pub id: &'a str,
    /// The run folder (where the screenshots are).
    pub dir: &'a Path,
    pub report: &'a Report,
}

/// One page written.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    pub run_id: String,
    /// The page title (the guide's title, else the test's name).
    pub title: String,
    /// Path of the `.md` file relative to the output root, `/`-separated.
    pub file: String,
}

/// What an export wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exported {
    /// The output root, resolved.
    pub dir: PathBuf,
    pub pages: Vec<Page>,
    pub attachments: usize,
    /// Path of the `.order` file relative to the output root, `/`-separated.
    pub order_file: String,
    /// Files that did not exist before, relative to the output root.
    pub created: Vec<String>,
    /// Existing files that `overwrite` (or the `.order` merge) replaced.
    pub replaced: Vec<String>,
}

/// Azure DevOps page file name (without `.md`) for a title.
///
/// Rules, in this order:
/// 1. `/`, `\`, `#` and control characters become `-` (they cannot appear in
///    a page title);
/// 2. leading and trailing whitespace and `.` are trimmed;
/// 3. each remaining character is encoded: space → `-`, `-` → `%2D`,
///    `%` → `%25`, `:` → `%3A`, `<` → `%3C`, `>` → `%3E`, `*` → `%2A`,
///    `?` → `%3F`, `|` → `%7C`, `"` → `%22` (uppercase hex); anything else is
///    kept;
/// 4. a name that Windows reserves (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`,
///    `LPT1`-`LPT9`, any case, with or without an extension) gets a `-`
///    suffix;
/// 5. when the result is longer than 235 characters or 240 UTF-8 bytes, the
///    title is cut (whole characters, then re-trimmed) until it fits.
///
/// Returns `None` when nothing is left (the caller picks a fallback).
#[must_use]
pub fn encode_title(title: &str) -> Option<String> {
    let cleaned: String = title
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | '#') || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let mut chars: Vec<char> = cleaned
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .chars()
        .collect();
    loop {
        let enc = encode_chars(&chars);
        if enc.chars().count() <= MAX_ENCODED && enc.len() <= MAX_ENCODED_BYTES {
            return (!enc.is_empty()).then_some(enc);
        }
        chars.pop();
        while chars.last().is_some_and(|c| c.is_whitespace() || *c == '.') {
            chars.pop();
        }
    }
}

fn encode_chars(chars: &[char]) -> String {
    let mut out = String::with_capacity(chars.len());
    for &c in chars {
        match c {
            ' ' => out.push('-'),
            '-' => out.push_str("%2D"),
            '%' => out.push_str("%25"),
            ':' => out.push_str("%3A"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            '*' => out.push_str("%2A"),
            '?' => out.push_str("%3F"),
            '|' => out.push_str("%7C"),
            '"' => out.push_str("%22"),
            c => out.push(c),
        }
    }
    let stem = out.split('.').next().unwrap_or("").to_ascii_uppercase();
    if WINDOWS_RESERVED.contains(&stem.as_str()) {
        out.push('-');
    }
    out
}

/// Is a page named like this (encoded, no `.md`) one that tools read as
/// instructions or that a repository keeps for itself?
fn reserved_page(name: &str) -> bool {
    // The encoded name has `-` as `%2D`: compare the title's own dashes.
    let l = name.to_lowercase().replace("%2d", "-");
    // `CLAUDE.local` and `AGENTS.override` are as good as `CLAUDE` and `AGENTS`.
    let stem = l.split('.').next().unwrap_or("");
    RESERVED_PAGES.contains(&l.as_str())
        || RESERVED_PAGES.contains(&stem)
        || l.ends_with(".instructions")
        || l.ends_with(".prompt")
}

/// The folders of a `wiki_path` (`Guides/Onboarding`), each encoded like a
/// page title. Empty segments are skipped.
///
/// # Errors
///
/// A segment with nothing left after sanitising (e.g. `..`), or too many.
pub fn wiki_folders(wiki_path: Option<&str>) -> Result<Vec<String>, String> {
    let Some(p) = wiki_path else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for seg in p.split('/').map(str::trim).filter(|s| !s.is_empty()) {
        out.push(
            encode_title(seg)
                .ok_or_else(|| format!("wikiPath segment {seg:?} is not a valid page title"))?,
        );
    }
    if out.len() > MAX_FOLDERS {
        return Err(format!(
            "wikiPath has {} levels; at most {MAX_FOLDERS}",
            out.len()
        ));
    }
    Ok(out)
}

/// Lowercase ASCII slug, at most 40 characters; `guide` when nothing is left.
fn page_slug(title: &str) -> String {
    let mut out = String::new();
    for c in title.chars() {
        let c = c.to_ascii_lowercase();
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out: String = out.trim_matches('-').chars().take(40).collect();
    let out = out.trim_matches('-').to_owned();
    if out.is_empty() {
        "guide".into()
    } else {
        out
    }
}

/// First 8 hex characters of SHA-256 of the run id: stable across exports.
fn run_hash(run_id: &str) -> String {
    let d = ring::digest::digest(&ring::digest::SHA256, run_id.as_bytes());
    crate::transport::hex(&d.as_ref()[..4])
}

/// `<page-slug>-<hash8>-<original name>`, ASCII only, no spaces.
fn attachment_name(slug: &str, run_id: &str, file: &str) -> String {
    let orig: String = file
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let orig: String = orig
        .chars()
        .rev()
        .take(MAX_ATTACHMENT_NAME)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("{slug}-{}-{orig}", run_hash(run_id))
}

/// `p` resolved: the deepest part that exists is canonicalised (symlinks
/// followed) and the part that does not exist yet is appended.
///
/// # Errors
///
/// A path component that is a symlink that cannot be resolved (dangling or
/// looping): it is not "not created yet", and writing through it would create
/// whatever it points at.
pub fn canonical_with_tail(p: &Path) -> Result<PathBuf, String> {
    let mut tail: Vec<&std::ffi::OsStr> = Vec::new();
    let mut base = p;
    let canon = loop {
        match std::fs::canonicalize(base) {
            Ok(c) => break c,
            Err(_) if std::fs::symlink_metadata(base).is_ok() => {
                return Err(format!("{} cannot be resolved (a dangling or looping symlink); remove it or choose another folder", base.display()));
            }
            Err(_) => match (base.file_name(), base.parent()) {
                (Some(n), Some(parent)) => {
                    tail.push(n);
                    base = parent;
                }
                _ => return Err(format!("{} cannot be resolved", p.display())),
            },
        }
    };
    Ok(tail.iter().rev().fold(canon, |acc, n| acc.join(n)))
}

/// Validate a caller-supplied output folder and return it resolved.
///
/// It must be absolute, hold no `..`, resolve (symlinks followed; a dangling
/// one is an error) to a path inside Astral's `exports` folder or inside a
/// project root, and have no dot-folder (`.git`, `.github`, `.claude`, …)
/// between that root and itself. Inside a project root (not `exports`) it must
/// also be missing, empty, or already a wiki tree (hold `.order` or
/// `.attachments`), so an export cannot land in the middle of a source tree.
///
/// # Errors
///
/// A message naming what is wrong and the allowed roots.
pub fn resolve_out_dir(raw: &str, projects: &[PathBuf], exports: &Path) -> Result<PathBuf, String> {
    resolve_out_dir_for(raw, projects, exports, AZURE_DEVOPS_WIKI)
}

/// [`resolve_out_dir`] for a `format`. Inside a project, a `docx` or `html`
/// export needs the folder to be missing, empty, or to hold only previous
/// exports (`.docx` and `.html` files that `guide_export` wrote, recognised by their marker); the wiki format needs a wiki tree.
///
/// # Errors
///
/// A message naming what is wrong and the allowed roots.
pub fn resolve_out_dir_for(
    raw: &str,
    projects: &[PathBuf],
    exports: &Path,
    format: &str,
) -> Result<PathBuf, String> {
    use std::path::Component;
    let p = Path::new(raw.trim());
    if !p.is_absolute() {
        return Err(format!("outDir must be an absolute path, got {raw:?}"));
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("outDir must not contain `..`".into());
    }
    let resolved = canonical_with_tail(p)?;
    let canon = |a: &Path| std::fs::canonicalize(a).ok();
    let exports_c = canon(exports);
    let (root, in_project) = if let Some(e) = exports_c.filter(|e| resolved.starts_with(e)) {
        (e, false)
    } else {
        let best = projects
            .iter()
            .filter_map(|a| canon(a))
            .filter(|a| resolved.starts_with(a))
            .max_by_key(|a| a.components().count());
        let Some(b) = best else {
            return Err(format!(
                "outDir must be inside a project folder or inside Astral's exports folder ({}); {raw:?} is neither (symlinks are followed)",
                std::iter::once(exports.display().to_string()).chain(projects.iter().map(|a| a.display().to_string())).collect::<Vec<_>>().join(", ")
            ));
        };
        (b, true)
    };
    let below = resolved.strip_prefix(&root).unwrap_or(&resolved);
    if let Some(dot) = below
        .components()
        .find(|c| c.as_os_str().to_string_lossy().starts_with('.'))
    {
        return Err(format!("outDir must not go through a dot-folder ({}): exports never write into .git, .github, .claude and the like", dot.as_os_str().to_string_lossy()));
    }
    if in_project {
        match std::fs::symlink_metadata(&resolved) {
            Err(_) => {}
            Ok(m) if !m.is_dir() => {
                return Err(format!("{} exists and is not a folder", resolved.display()))
            }
            Ok(_) => {
                let empty = std::fs::read_dir(&resolved).is_ok_and(|mut d| d.next().is_none());
                if format != AZURE_DEVOPS_WIKI {
                    if !empty && !only_exports(&resolved) {
                        return Err(format!(
                            "{} is inside a project and is neither empty nor a folder of previous exports (only .docx and .html files that guide_export wrote): use a new or empty folder",
                            resolved.display()
                        ));
                    }
                } else if !empty
                    && !resolved.join(ORDER).exists()
                    && !resolved.join(ATTACHMENTS).exists()
                {
                    return Err(format!(
                        "{} is inside a project and is neither empty nor a wiki folder (no {ORDER} or {ATTACHMENTS} in it): use a new or empty folder, or the checkout of the wiki repo",
                        resolved.display()
                    ));
                }
            }
        }
    }
    Ok(resolved)
}

/// File names a file manager leaves in a folder; they do not count against
/// "only previous exports".
fn is_junk(name: &str) -> bool {
    ["thumbs.db", "desktop.ini", ".ds_store"]
        .iter()
        .any(|j| name.eq_ignore_ascii_case(j))
        || (name.starts_with(".~lock.") && name.ends_with('#'))
}

/// A folder that holds only previous exports: regular `.docx` and `.html`
/// files that carry `guide_export`'s marker (a person's own `index.html` or
/// `Requirements.docx` does not), and file-manager leftovers (`.DS_Store`,
/// `Thumbs.db`, `desktop.ini`, `.~lock.*#`).
fn only_exports(d: &Path) -> bool {
    let Ok(rd) = std::fs::read_dir(d) else {
        return false;
    };
    rd.flatten().all(|e| {
        let p = e.path();
        if !std::fs::symlink_metadata(&p).is_ok_and(|m| m.file_type().is_file()) {
            return false;
        }
        if is_junk(&e.file_name().to_string_lossy()) {
            return true;
        }
        p.extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("docx") || x.eq_ignore_ascii_case("html"))
            && marked_export(&p)
    })
}

struct Planned {
    page: Page,
    page_path: PathBuf,
    name: String,
    markdown: String,
    /// `(destination, bytes)` of each screenshot.
    copies: Vec<(PathBuf, Vec<u8>)>,
}

/// `symlink_metadata`, `None` when nothing is there.
fn lstat(p: &Path) -> Result<Option<std::fs::Metadata>, ExportError> {
    match std::fs::symlink_metadata(p) {
        Ok(m) => Ok(Some(m)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(err(
            ErrorKind::Io,
            format!("could not inspect {}: {e}", p.display()),
        )),
    }
}

/// Export `runs`, in order, as Azure DevOps Wiki pages under `out`.
///
/// See the module docs for what is checked first and how files are written.
///
/// # Errors
///
/// [`ErrorKind::Invalid`]: a run without a guide, a repeated, reserved or
/// unusable page title, a symlink among the targets, an unsafe folder.
/// [`ErrorKind::Conflict`]: a page or attachment exists and `overwrite` is
/// off. [`ErrorKind::Io`]: reading a screenshot or writing failed (what this
/// call had created is removed).
pub fn export_azure_devops_wiki(
    runs: &[RunInput<'_>],
    wiki_path: Option<&str>,
    out: &Path,
    overwrite: bool,
) -> Result<Exported, ExportError> {
    if runs.is_empty() {
        return Err(err(ErrorKind::Invalid, "no runs to export"));
    }
    let folders = wiki_folders(wiki_path).map_err(|e| err(ErrorKind::Invalid, e))?;
    let root = canonical_with_tail(out).map_err(|e| err(ErrorKind::Invalid, e))?;
    let page_dir = folders.iter().fold(root.clone(), |p, f| p.join(f));
    let rel_dir = folders.iter().fold(String::new(), |mut a, f| {
        a.push_str(f);
        a.push('/');
        a
    });
    let attach_dir = root.join(ATTACHMENTS);

    let mut planned: Vec<Planned> = Vec::new();
    for run in runs {
        let p = plan_run(run, &page_dir, &rel_dir, &attach_dir)?;
        let key = |n: &str| n.nfc().collect::<String>().to_lowercase();
        if let Some(q) = planned.iter().find(|q| key(&q.name) == key(&p.name)) {
            return Err(err(
                ErrorKind::Invalid,
                format!("runs {} and {} have the same page title {:?}: titles must be unique in a wiki folder (give each guide its own title)", q.page.run_id, run.id, p.page.title),
            ));
        }
        planned.push(p);
    }
    check_targets(&root, &folders, &attach_dir, &page_dir, &planned, overwrite)?;

    let rel = |p: &Path| {
        p.strip_prefix(&root)
            .unwrap_or(p)
            .to_string_lossy()
            .replace('\\', "/")
    };
    let mut w = Writer {
        root: root.clone(),
        ..Writer::default()
    };
    if let Err(e) = write_all(&mut w, &page_dir, &attach_dir, &planned, overwrite) {
        return Err(failed_write(&mut w, &e, &rel));
    }
    Ok(Exported {
        dir: root.clone(),
        attachments: planned.iter().map(|p| p.copies.len()).sum(),
        order_file: format!("{rel_dir}{ORDER}"),
        created: w.created.iter().map(|p| rel(p)).collect(),
        replaced: w.replaced.iter().map(|p| rel(p)).collect(),
        pages: planned.into_iter().map(|p| p.page).collect(),
    })
}

/// The error of a write that failed: what it says, plus what was removed and
/// what an `overwrite` had already replaced.
fn failed_write(w: &mut Writer, e: &ExportError, rel: &dyn Fn(&Path) -> String) -> ExportError {
    let (removed, kept) = w.rollback();
    let mut message = format!(
        "{}; the {removed} file(s) this export had created were removed",
        e.message
    );
    if kept > 0 {
        let _ = write!(
            message,
            " ({kept} existing file(s) it had already replaced are not restored)"
        );
    }
    ExportError {
        kind: e.kind,
        message,
        replaced: w.replaced.iter().map(|p| rel(p)).collect(),
    }
}

/// What [`export_document`] wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportedDoc {
    /// The output root, resolved.
    pub dir: PathBuf,
    /// File name inside `dir`.
    pub file: String,
    /// Full path of the file.
    pub path: PathBuf,
    /// The document's title (the file name is its encoded form).
    pub title: String,
    /// Guides in the document, one per run.
    pub pages: usize,
    pub steps: usize,
    /// Pictures shown in the document.
    pub images: usize,
    /// Size of the file in bytes.
    pub bytes: usize,
    /// Distinct screenshots in the document (what a docx embeds, one
    /// relationship each).
    pub media: usize,
    pub created: Vec<String>,
    pub replaced: Vec<String>,
}

/// The document title and the file stem: the `title` given, else the single
/// run's guide title, else `Guides`; each falls through to the next when
/// nothing is left of it as a file name.
fn document_names(title: Option<&str>, runs: &[RunInput<'_>]) -> (String, String) {
    let mut candidates: Vec<String> = Vec::new();
    candidates.extend(title.map(clean_title));
    if let [only] = runs {
        candidates.push(clean_title(&crate::guide::title(only.report)));
    }
    candidates
        .into_iter()
        .filter(|t| !t.is_empty())
        .find_map(|t| encode_title(&t).map(|stem| (t, stem)))
        .unwrap_or_else(|| ("Guides".to_owned(), "Guides".to_owned()))
}

/// A document title on one line, at most [`MAX_DOC_TITLE`] characters.
fn clean_title(t: &str) -> String {
    let one: String = t
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    one.trim()
        .chars()
        .take(MAX_DOC_TITLE)
        .collect::<String>()
        .trim()
        .to_owned()
}

fn reserved_message(title: &str, stem: &str, ext: &str) -> String {
    format!("the title {title:?} would create {stem}.{ext}, a file name that tools read as instructions or that a repository keeps for itself; give the document another title")
}

/// Would `title` be accepted as the title of a `docx` or `html` export? Use it
/// to reject a bad `--guide-export-title` before running anything.
///
/// # Errors
///
/// A title with nothing left as a file name, or a reserved name (`README`,
/// `CLAUDE`, …).
pub fn check_document_title(title: &str) -> Result<(), String> {
    let t = clean_title(title);
    let Some(stem) = encode_title(&t) else {
        return Err(format!(
            "{title:?} leaves nothing usable as a file name; give the document a title"
        ));
    };
    if reserved_page(&stem) {
        return Err(reserved_message(&t, &stem, "docx or .html"));
    }
    Ok(())
}

/// Why a screenshot could not be read.
enum ReadFail {
    NotRegular,
    TooLarge,
    Io(std::io::Error),
}

/// Open for reading without following a symlink at the last component (on
/// Unix; `O_NONBLOCK` so a swapped-in FIFO cannot hang the open). Windows has
/// no such flag here: callers `lstat` first.
fn open_nofollow(p: &Path) -> std::io::Result<std::fs::File> {
    let mut o = std::fs::OpenOptions::new();
    o.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        o.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    o.open(p)
}

/// The bytes of a regular file of at most `max` bytes, opened without
/// following a symlink; the handle's own metadata must say "regular file".
fn read_regular(p: &Path, max: u64) -> Result<Vec<u8>, ReadFail> {
    use std::io::Read as _;
    let f = match open_nofollow(p) {
        Ok(f) => f,
        Err(e) => {
            return Err(if lstat(p).ok().flatten().is_some_and(|m| !m.is_file()) {
                ReadFail::NotRegular
            } else {
                ReadFail::Io(e)
            })
        }
    };
    let m = f.metadata().map_err(ReadFail::Io)?;
    if !m.is_file() {
        return Err(ReadFail::NotRegular);
    }
    if m.len() > max {
        return Err(ReadFail::TooLarge);
    }
    let mut buf = Vec::with_capacity(usize::try_from(m.len()).unwrap_or(0));
    f.take(max.saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(ReadFail::Io)?;
    if buf.len() as u64 > max {
        return Err(ReadFail::TooLarge);
    }
    Ok(buf)
}

/// Was this file written by `guide_export`? Bounded reads, no symlink followed.
fn marked_export(p: &Path) -> bool {
    use std::io::Read as _;
    let Ok(mut f) = open_nofollow(p) else {
        return false;
    };
    let Ok(m) = f.metadata() else { return false };
    if !m.is_file() {
        return false;
    }
    match p
        .extension()
        .map(|x| x.to_string_lossy().to_ascii_lowercase())
        .as_deref()
    {
        Some("html") => {
            let mut head = Vec::new();
            f.by_ref().take(4096).read_to_end(&mut head).is_ok()
                && crate::guide_office::is_marked_html(&head)
        }
        Some("docx") => crate::guide_office::is_marked_docx(&mut f, m.len()),
        _ => false,
    }
}

/// The screenshots a guide shows, read and checked (a regular file, a PNG).
///
/// `total` is the running size of the document so far, across runs: each
/// screenshot's size (from the file system, before reading it) counts once
/// for a docx and, for an html page, once per appearance plus a third for
/// base64. Over [`MAX_DOC_BYTES`] it refuses before reading more.
fn load_images(
    run: &RunInput<'_>,
    doc: &crate::guide::Doc,
    inline: bool,
    total: &mut u64,
) -> Result<std::collections::BTreeMap<String, crate::guide_office::Image>, ExportError> {
    let mut files: Vec<&str> = Vec::new();
    for st in &doc.steps {
        files.extend(st.items.iter().filter_map(|i| i.shot.as_deref()));
        files.extend(st.fallback_shot.as_deref());
    }
    files.extend(doc.result_shot.as_deref());
    let mut images = std::collections::BTreeMap::new();
    for f in &files {
        if images.contains_key(*f) {
            continue;
        }
        let appearances = files.iter().filter(|x| *x == f).count() as u64;
        let src = run.dir.join(f);
        let not_regular = || {
            err(
                ErrorKind::Invalid,
                format!(
                    "run {}: the screenshot {} is missing or not a regular file",
                    run.id,
                    src.display()
                ),
            )
        };
        let meta = lstat(&src)?.filter(|m| m.file_type().is_file());
        let Some(meta) = meta else {
            return Err(not_regular());
        };
        let weight = if inline {
            (meta.len() / 3 * 4 + 4).saturating_mul(appearances)
        } else {
            meta.len()
        };
        *total = total.saturating_add(weight);
        if *total > MAX_DOC_BYTES as u64 {
            return Err(err(
                ErrorKind::Invalid,
                format!(
                    "the screenshots would make the document over {} MiB: export fewer runs",
                    MAX_DOC_BYTES >> 20
                ),
            ));
        }
        let bytes = match read_regular(&src, MAX_SHOT_BYTES) {
            Ok(b) => b,
            Err(ReadFail::NotRegular) => return Err(not_regular()),
            Err(ReadFail::TooLarge) => {
                return Err(err(
                    ErrorKind::Invalid,
                    format!(
                        "run {}: the screenshot {} is larger than {} MiB",
                        run.id,
                        src.display(),
                        MAX_SHOT_BYTES >> 20
                    ),
                ))
            }
            Err(ReadFail::Io(e)) => {
                return Err(err(
                    ErrorKind::Io,
                    format!("run {}: could not read {}: {e}", run.id, src.display()),
                ))
            }
        };
        let Some((width, height)) = crate::guide_office::png_size(&bytes) else {
            return Err(err(
                ErrorKind::Invalid,
                format!("run {}: {} is not a PNG image", run.id, src.display()),
            ));
        };
        images.insert(
            (*f).to_owned(),
            crate::guide_office::Image {
                bytes,
                width,
                height,
            },
        );
    }
    Ok(images)
}

/// Which existing `docx` or `html` file an export may replace (with `overwrite`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReplaceRule {
    /// Any regular file (Astral's own exports folder).
    AnyFile,
    /// Only a file `guide_export` wrote (recognised by its marker): a project
    /// folder may hold a person's own `index.html` or `Requirements.docx`.
    MarkedOnly,
}

/// The write half of [`export_document_with`]: the folder, then the file.
fn write_document(
    w: &mut Writer,
    root: &Path,
    path: &Path,
    bytes: &[u8],
    overwrite: bool,
) -> Result<(), ExportError> {
    w.ensure_dir(root)?;
    w.write(path, bytes, overwrite)
}

/// Export `runs`, in order, as one `docx` or `html` file under `out`.
///
/// `title` names the document (and its file); see the module docs.
///
/// # Errors
///
/// [`ErrorKind::Invalid`]: `format` is not `docx` or `html`, a run without a
/// guide, a reserved file name, a screenshot that is missing or not a PNG, a
/// symlink at the target, a document over the size cap. [`ErrorKind::Conflict`]:
/// the file exists and `overwrite` is off. [`ErrorKind::Io`]: reading or
/// writing failed (what this call had created is removed).
pub fn export_document(
    format: &str,
    runs: &[RunInput<'_>],
    title: Option<&str>,
    out: &Path,
    overwrite: bool,
) -> Result<ExportedDoc, ExportError> {
    export_document_with(format, runs, title, out, overwrite, ReplaceRule::MarkedOnly)
}

/// [`export_document`] with the rule for which existing file `overwrite` may
/// replace. A file the rule refuses is an [`ErrorKind::Invalid`] error even
/// with `overwrite`.
///
/// # Errors
///
/// As [`export_document`].
pub fn export_document_with(
    format: &str,
    runs: &[RunInput<'_>],
    title: Option<&str>,
    out: &Path,
    overwrite: bool,
    rule: ReplaceRule,
) -> Result<ExportedDoc, ExportError> {
    if format != DOCX && format != HTML {
        return Err(err(
            ErrorKind::Invalid,
            format!("{format:?} is not a single-document format (docx or html)"),
        ));
    }
    if runs.is_empty() {
        return Err(err(ErrorKind::Invalid, "no runs to export"));
    }
    let root = canonical_with_tail(out).map_err(|e| err(ErrorKind::Invalid, e))?;
    let (title, stem) = document_names(title, runs);
    if reserved_page(&stem) {
        return Err(err(
            ErrorKind::Invalid,
            reserved_message(&title, &stem, format),
        ));
    }
    let mut doc_runs = Vec::new();
    let mut total = 0u64;
    for run in runs {
        if run.report.guide.is_none() {
            return Err(err(
                ErrorKind::Invalid,
                format!("run {} has no guide to export (it was not run in guide mode: astral.test(name, fn, {{guide: {{lang, title, intro}}}}))", run.id),
            ));
        }
        let doc = crate::guide::doc(run.report);
        let images = load_images(run, &doc, format == HTML, &mut total)?;
        doc_runs.push(crate::guide_office::DocRun { doc, images });
    }
    let (steps, images) = crate::guide_office::counts(&doc_runs);
    let media = crate::guide_office::distinct(&doc_runs);
    let bytes = if format == DOCX {
        crate::guide_office::docx(&title, &mut doc_runs)
            .map_err(|e| err(ErrorKind::Invalid, e))?
            .0
    } else {
        crate::guide_office::html(&title, &doc_runs).into_bytes()
    };
    if bytes.len() > MAX_DOC_BYTES {
        return Err(err(
            ErrorKind::Invalid,
            format!(
                "the document would be {} MiB, over the {} MiB limit: export fewer runs",
                bytes.len() >> 20,
                MAX_DOC_BYTES >> 20
            ),
        ));
    }
    let file = format!("{stem}.{format}");
    let path = root.join(&file);
    if path.as_os_str().len() > MAX_PATH_BYTES {
        return Err(err(
            ErrorKind::Invalid,
            format!("the path {} is too long", path.display()),
        ));
    }
    check_folder(&root)?;
    if rule == ReplaceRule::MarkedOnly
        && lstat(&path)?.is_some_and(|m| m.file_type().is_file())
        && !marked_export(&path)
    {
        return Err(err(
            ErrorKind::Invalid,
            format!("{} exists and was not written by guide_export, so it is never replaced (not even with overwrite); give the document another title or choose another folder", path.display()),
        ));
    }
    check_file_target(&path, overwrite)?;

    let rel = |p: &Path| {
        p.strip_prefix(&root)
            .unwrap_or(p)
            .to_string_lossy()
            .replace('\\', "/")
    };
    let mut w = Writer {
        root: root.clone(),
        ..Writer::default()
    };
    if let Err(e) = write_document(&mut w, &root, &path, &bytes, overwrite) {
        return Err(failed_write(&mut w, &e, &rel));
    }
    Ok(ExportedDoc {
        dir: root.clone(),
        file,
        path,
        title,
        pages: runs.len(),
        steps,
        images,
        bytes: bytes.len(),
        media,
        created: w.created.iter().map(|p| rel(p)).collect(),
        replaced: w.replaced.iter().map(|p| rel(p)).collect(),
    })
}

/// One run's page: its name, rewritten Markdown and the screenshots to copy
/// (read now, so a missing one is found before anything is written).
#[allow(clippy::too_many_lines)] // checks, then one page and its files
fn plan_run(
    run: &RunInput<'_>,
    page_dir: &Path,
    rel_dir: &str,
    attach_dir: &Path,
) -> Result<Planned, ExportError> {
    if run.report.guide.is_none() {
        return Err(err(
            ErrorKind::Invalid,
            format!("run {} has no guide to export (it was not run in guide mode: astral.test(name, fn, {{guide: {{lang, title, intro}}}}))", run.id),
        ));
    }
    let title = crate::guide::title(run.report);
    let name = encode_title(&title)
        .or_else(|| encode_title(&run.report.name))
        .unwrap_or_else(|| "Guide".into());
    if reserved_page(&name) {
        return Err(err(
            ErrorKind::Invalid,
            format!("run {}: the page title {title:?} would create {name}.md, a file name that tools read as instructions or that a repository keeps for itself; give the guide another title", run.id),
        ));
    }
    let slug = page_slug(&title);
    let used: RefCell<Vec<String>> = RefCell::new(Vec::new());
    // A video too large to read into memory is left out (its subtitles stay).
    let oversize = lstat(&run.dir.join(crate::guide::GUIDE_MP4))?.is_some_and(|m| m.len() > MAX_VIDEO_BYTES);
    let trimmed;
    let report = if oversize && run.report.guide.as_ref().and_then(|g| g.media.as_ref()).is_some() {
        let mut r = run.report.clone();
        if let Some(m) = r.guide.as_mut().and_then(|g| g.media.as_mut()) {
            m.video = None;
        }
        trimmed = r;
        &trimmed
    } else {
        run.report
    };
    let markdown = crate::guide::markdown_with(
        report,
        &|f| {
            let mut u = used.borrow_mut();
            if !u.iter().any(|x| x == f) {
                u.push(f.to_owned());
            }
            format!("/{ATTACHMENTS}/{}", attachment_name(&slug, run.id, f))
        },
        crate::guide::MdOpts {
            recording: false,
            media: true,
            title: false,
            secret_shots: false,
        },
    );
    let mut copies = Vec::new();
    for f in used.into_inner() {
        let src = run.dir.join(&f);
        let meta = lstat(&src)?;
        if !meta.is_some_and(|m| m.file_type().is_file()) {
            return Err(err(
                ErrorKind::Invalid,
                format!(
                    "run {}: the file {} is missing or not a regular file",
                    run.id,
                    src.display()
                ),
            ));
        }
        let cap = match f.as_str() {
            crate::guide::GUIDE_MP4 => MAX_VIDEO_BYTES,
            crate::guide::SUBTITLES_VTT | crate::guide::SUBTITLES_SRT => MAX_SUBTITLE_BYTES,
            _ => u64::MAX,
        };
        let bytes = match read_regular(&src, cap) {
            Ok(b) => b,
            Err(ReadFail::Io(e)) => {
                return Err(err(
                    ErrorKind::Io,
                    format!("run {}: could not read {}: {e}", run.id, src.display()),
                ))
            }
            Err(_) => {
                return Err(err(
                    ErrorKind::Invalid,
                    format!(
                        "run {}: the file {} is missing or not a regular file",
                        run.id,
                        src.display()
                    ),
                ))
            }
        };
        copies.push((attach_dir.join(attachment_name(&slug, run.id, &f)), bytes));
    }
    let page_path = page_dir.join(format!("{name}.md"));
    for p in copies
        .iter()
        .map(|(d, _)| d)
        .chain(std::iter::once(&page_path))
    {
        if p.as_os_str().len() > MAX_PATH_BYTES {
            return Err(err(
                ErrorKind::Invalid,
                format!("run {}: the path {} is too long", run.id, p.display()),
            ));
        }
    }
    Ok(Planned {
        page: Page {
            run_id: run.id.to_owned(),
            title,
            file: format!("{rel_dir}{name}.md"),
        },
        page_path,
        name,
        markdown,
        copies,
    })
}

/// An existing `wikiPath` folder is fine when it is empty, holds `.order` or
/// `.attachments`, or holds only folders and `.md` pages (a parent page folder
/// such as `Guides/`, which has no `.order` of its own when it only has a
/// sub folder).
fn wiki_like(d: &Path) -> bool {
    if d.join(ORDER).exists() || d.join(ATTACHMENTS).exists() {
        return true;
    }
    let Ok(rd) = std::fs::read_dir(d) else {
        return false;
    };
    rd.flatten().all(|e| {
        let p = e.path();
        p.is_dir() || p.extension().is_some_and(|x| x.eq_ignore_ascii_case("md"))
    })
}

/// A folder that exists must be a real folder, not a link or a file.
fn check_folder(d: &Path) -> Result<(), ExportError> {
    if let Some(m) = lstat(d)? {
        if m.file_type().is_symlink() {
            return Err(err(
                ErrorKind::Invalid,
                format!(
                    "{} is a symlink: an export never writes through links",
                    d.display()
                ),
            ));
        }
        if !m.is_dir() {
            return Err(err(
                ErrorKind::Invalid,
                format!("{} exists and is not a folder", d.display()),
            ));
        }
    }
    Ok(())
}

/// A file to write: missing, or (when `replaceable`) a regular file. A link is
/// refused whatever it points at.
fn check_file_target(p: &Path, replaceable: bool) -> Result<(), ExportError> {
    let Some(m) = lstat(p)? else { return Ok(()) };
    if m.file_type().is_symlink() {
        return Err(err(
            ErrorKind::Invalid,
            format!(
                "{} is a symlink: an export never writes through links",
                p.display()
            ),
        ));
    }
    if !m.is_file() {
        return Err(err(
            ErrorKind::Invalid,
            format!("{} exists and is not a regular file", p.display()),
        ));
    }
    if replaceable {
        Ok(())
    } else {
        Err(err(
            ErrorKind::Conflict,
            format!(
                "{} already exists (pass overwrite: true to replace it)",
                p.display()
            ),
        ))
    }
}

/// Everything that can refuse the export, before anything is written.
fn check_targets(
    root: &Path,
    folders: &[String],
    attach_dir: &Path,
    page_dir: &Path,
    planned: &[Planned],
    overwrite: bool,
) -> Result<(), ExportError> {
    // Folders: each one that exists must be a real folder, not a link.
    let mut dirs = vec![root.to_path_buf()];
    dirs.extend(folders.iter().scan(root.to_path_buf(), |p, f| {
        p.push(f);
        Some(p.clone())
    }));
    // A wikiPath folder that exists must be a wiki folder (or empty), like the
    // output root: an export must not write pages into a source folder.
    for d in dirs.iter().skip(1) {
        if let Ok(Some(m)) = lstat(d) {
            if m.is_dir() && !m.file_type().is_symlink() && !wiki_like(d) {
                return Err(err(
                        ErrorKind::Invalid,
                        format!("{} exists and is neither empty nor a wiki folder (no {ORDER} or {ATTACHMENTS}, and not only .md pages and folders): choose another wikiPath", d.display()),
                    ));
            }
        }
    }
    dirs.push(attach_dir.to_path_buf());
    for d in &dirs {
        check_folder(d)?;
    }
    for p in planned {
        check_file_target(&p.page_path, overwrite)?;
        for (dst, _) in &p.copies {
            check_file_target(dst, overwrite)?;
        }
    }
    // `.order` is merged, not refused.
    check_file_target(&page_dir.join(ORDER), true)
}

/// What a write did, so a failure can undo it.
#[derive(Default)]
struct Writer {
    root: PathBuf,
    created: Vec<PathBuf>,
    replaced: Vec<PathBuf>,
    dirs: Vec<PathBuf>,
    seq: u32,
}

impl Writer {
    /// Create `dir` and its missing parents one at a time (remembering them),
    /// then require that it resolves inside the output root.
    fn ensure_dir(&mut self, dir: &Path) -> Result<(), ExportError> {
        let mut missing = Vec::new();
        let mut p = dir;
        while lstat(p)?.is_none() {
            missing.push(p.to_path_buf());
            match p.parent() {
                Some(parent) => p = parent,
                None => break,
            }
        }
        for m in missing.into_iter().rev() {
            std::fs::create_dir(&m).map_err(|e| {
                err(
                    ErrorKind::Io,
                    format!("could not create {}: {e}", m.display()),
                )
            })?;
            self.dirs.push(m);
        }
        // `self.root` is the already resolved output root.
        let Ok(canon) = std::fs::canonicalize(dir) else {
            return Err(err(
                ErrorKind::Io,
                format!("could not resolve {}", dir.display()),
            ));
        };
        if !canon.starts_with(&self.root) {
            return Err(err(
                ErrorKind::Invalid,
                format!("{} resolves outside the output folder", dir.display()),
            ));
        }
        Ok(())
    }

    /// Write `bytes` to a temporary file next to `path`, then rename it into
    /// place. An existing `path` is replaced only with `overwrite` and only if
    /// it is a regular file; a link there is refused, never followed.
    fn write(&mut self, path: &Path, bytes: &[u8], overwrite: bool) -> Result<(), ExportError> {
        use std::io::Write as _;
        let dir = path.parent().unwrap_or_else(|| Path::new("."));
        self.seq += 1;
        let tmp = dir.join(format!(
            ".astral-export-{}-{}.tmp",
            std::process::id(),
            self.seq
        ));
        let io = |what: &str, p: &Path, e: std::io::Error| {
            err(ErrorKind::Io, format!("{what} {}: {e}", p.display()))
        };
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| io("could not create", &tmp, e))?;
        let wrote = f.write_all(bytes).and_then(|()| f.flush());
        drop(f);
        let result = wrote
            .map_err(|e| io("could not write", &tmp, e))
            .and_then(|()| {
                let existing = lstat(path)?;
                if let Some(m) = &existing {
                    if !(overwrite && m.file_type().is_file()) {
                        return Err(err(
                            ErrorKind::Conflict,
                            format!(
                                "{} appeared while exporting and was not replaced",
                                path.display()
                            ),
                        ));
                    }
                }
                std::fs::rename(&tmp, path).map_err(|e| io("could not write", path, e))?;
                if existing.is_some() {
                    self.replaced.push(path.to_path_buf());
                } else {
                    self.created.push(path.to_path_buf());
                }
                Ok(())
            });
        if result.is_err() {
            let _ = std::fs::remove_file(&tmp);
        }
        result
    }

    /// Remove what this call created; returns (files removed, replaced files kept).
    fn rollback(&mut self) -> (usize, usize) {
        let removed = self
            .created
            .drain(..)
            .filter(|p| std::fs::remove_file(p).is_ok())
            .count();
        for d in self.dirs.drain(..).rev() {
            let _ = std::fs::remove_dir(&d);
        }
        (removed, self.replaced.len())
    }
}

fn write_all(
    w: &mut Writer,
    page_dir: &Path,
    attach_dir: &Path,
    planned: &[Planned],
    overwrite: bool,
) -> Result<(), ExportError> {
    w.ensure_dir(page_dir)?;
    w.ensure_dir(attach_dir)?;
    for p in planned {
        for (dst, bytes) in &p.copies {
            w.write(dst, bytes, overwrite)?;
        }
        w.write(&p.page_path, p.markdown.as_bytes(), overwrite)?;
    }
    let names: Vec<&str> = planned.iter().map(|p| p.name.as_str()).collect();
    let order = page_dir.join(ORDER);
    let existing = match std::fs::read_to_string(&order) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => {
            return Err(err(
                ErrorKind::Io,
                format!("could not read {}: {e}", order.display()),
            ))
        }
    };
    let text = merged_order(&existing, &names);
    if text != existing {
        // `.order` is merged, so replacing the regular file that is there is the point.
        w.write(&order, text.as_bytes(), true)?;
    }
    Ok(())
}

/// `.order` with the page names missing from it appended, existing lines and
/// their order kept, line endings normalised to `\n`.
fn merged_order(existing: &str, names: &[&str]) -> String {
    let mut lines: Vec<&str> = existing.lines().collect();
    for n in names {
        if !lines.contains(n) {
            lines.push(n);
        }
    }
    let mut text = lines.join("\n");
    if !text.is_empty() {
        text.push('\n');
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrun::{Action, Evidence, GuideInfo, Shot, Status, Step, MASK};

    fn run(id: &str, title: Option<&str>, shots: &[&str], guide: bool) -> Report {
        let mut r = Report::new(id.into(), "Create account".into(), 0, "t".into());
        if guide {
            r.guide = Some(GuideInfo {
                md: "guide.md".into(),
                html: "guide.html".into(),
                lang: "en".into(),
                title: title.map(str::to_owned),
                intro: None,
                ..GuideInfo::default()
            });
        }
        let actions = shots
            .iter()
            .map(|s| Action {
                tool: "click".into(),
                target: None,
                detail: None,
                ok: true,
                error: None,
                ms: 1,
                ts: 0,
                caption: Some("click \"Go\"".into()),
                point: None,
                shot: Some((*s).to_owned()),
                navigated: false,
                guide_shot: None,
                guide_caption: None,
            })
            .collect();
        r.steps.push(Step {
            index: 1,
            name: "Go".into(),
            status: Status::Passed,
            started_at: 0,
            ended_at: 0,
            duration_ms: 0,
            error: None,
            failed_assertion: None,
            assertions: vec![],
            actions,
            evidence: Evidence {
                screenshots: vec![Shot {
                    file: "02-step1.png".into(),
                    name: "final".into(),
                    auto: true,
                    bytes: 1,
                    ts: 0,
                    annotated: false,
                }],
                ..Evidence::default()
            },
        });
        r
    }

    /// A run folder holding the screenshots a report names.
    fn folder(root: &Path, id: &str) -> PathBuf {
        let d = root.join("runs").join(id);
        std::fs::create_dir_all(&d).unwrap();
        for f in ["01-step1-click.png", "02-step1.png"] {
            std::fs::write(d.join(f), format!("png of {id}")).unwrap();
        }
        d
    }

    fn files(dir: &Path) -> Vec<String> {
        fn walk(d: &Path, base: &Path, out: &mut Vec<String>) {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() && !p.is_symlink() {
                    walk(&p, base, out);
                } else {
                    out.push(
                        p.strip_prefix(base)
                            .unwrap()
                            .to_string_lossy()
                            .replace('\\', "/"),
                    );
                }
            }
        }
        let mut v = Vec::new();
        if dir.exists() {
            walk(dir, dir, &mut v);
        }
        v.sort();
        v
    }

    /// Two guide runs sharing screenshot names.
    fn two(t: &Path) -> (Report, Report, PathBuf, PathBuf) {
        let (r1, r2) = (
            run(
                "20261104-153012-a",
                Some("First: guide"),
                &["01-step1-click.png"],
                true,
            ),
            run(
                "20261104-153013-b",
                Some("Second"),
                &["01-step1-click.png"],
                true,
            ),
        );
        let (d1, d2) = (folder(t, &r1.id), folder(t, &r2.id));
        (r1, r2, d1, d2)
    }

    #[test]
    fn encoding_table() {
        for (title, want) in [
            ("How to sign in", "How-to-sign-in"),
            ("Sign-in guide", "Sign%2Din-guide"),
            ("Step 1: Sign in", "Step-1%3A-Sign-in"),
            ("a<b>c", "a%3Cb%3Ec"),
            ("what*?", "what%2A%3F"),
            ("a|b", "a%7Cb"),
            ("say \"hi\"", "say-%22hi%22"),
            ("100% sure", "100%25-sure"),
            ("Cómo crear una cuenta", "Cómo-crear-una-cuenta"),
        ] {
            assert_eq!(encode_title(title).as_deref(), Some(want), "{title}");
        }
    }

    #[test]
    fn windows_reserved_names_get_a_suffix() {
        for (title, want) in [
            ("con", "con-"),
            ("NUL", "NUL-"),
            ("Com1", "Com1-"),
            ("lpt9", "lpt9-"),
            ("aux.txt", "aux.txt-"),
            ("CONSOLE", "CONSOLE"),
            ("COM10", "COM10"),
            ("COM", "COM"),
        ] {
            assert_eq!(encode_title(title).as_deref(), Some(want), "{title}");
        }
    }

    #[test]
    fn forbidden_characters_dots_and_length_are_sanitised() {
        assert_eq!(encode_title("a/b\\c#d").as_deref(), Some("a%2Db%2Dc%2Dd"));
        assert_eq!(encode_title("..hidden. ").as_deref(), Some("hidden"));
        assert_eq!(encode_title("v1.2").as_deref(), Some("v1.2"));
        assert_eq!(encode_title(" . "), None);
        let long = "ñ-".repeat(300);
        let enc = encode_title(&long).unwrap();
        assert!(
            enc.chars().count() <= 235 && enc.len() <= 240 && !enc.ends_with('.'),
            "{} chars {} bytes",
            enc.chars().count(),
            enc.len()
        );
        let wide = "漢".repeat(200);
        assert!(encode_title(&wide).unwrap().len() <= 240);
        assert!(wiki_folders(Some("..")).is_err());
        assert_eq!(
            wiki_folders(Some(" Guides / On-boarding //")).unwrap(),
            ["Guides", "On%2Dboarding"]
        );
    }

    #[test]
    fn reserved_page_names_are_refused() {
        let t = tempfile::tempdir().unwrap();
        for title in [
            "CLAUDE.local",
            "AGENTS.override",
            "AGENT",
            "Readme.en",
            "copilot-instructions.x",
            "readme",
            "CLAUDE",
            "Agents",
            "gemini",
            "Security",
            "CONTRIBUTING",
            "Changelog",
            "License",
            "copilot-instructions",
            "Style.instructions",
            "fix.PROMPT",
        ] {
            let r = run("20261104-153012-a", Some(title), &[], true);
            let d = folder(t.path(), &r.id);
            let out = t.path().join("w");
            let e = export_azure_devops_wiki(
                &[RunInput {
                    id: &r.id,
                    dir: &d,
                    report: &r,
                }],
                None,
                &out,
                false,
            )
            .unwrap_err();
            assert_eq!(e.kind, ErrorKind::Invalid, "{title}: {e}");
            assert!(!out.exists(), "{title}");
        }
        // A name that merely contains a reserved word is fine.
        let r = run("20261104-153012-a", Some("Read me"), &[], true);
        let d = folder(t.path(), &r.id);
        export_azure_devops_wiki(
            &[RunInput {
                id: &r.id,
                dir: &d,
                report: &r,
            }],
            None,
            &t.path().join("ok"),
            false,
        )
        .unwrap();
    }

    #[test]
    fn writes_pages_attachments_and_order_with_rewritten_links() {
        let t = tempfile::tempdir().unwrap();
        let (r1, r2, d1, d2) = two(t.path());
        let out = t.path().join("wiki");
        let runs = [
            RunInput {
                id: &r1.id,
                dir: &d1,
                report: &r1,
            },
            RunInput {
                id: &r2.id,
                dir: &d2,
                report: &r2,
            },
        ];
        let got = export_azure_devops_wiki(&runs, Some("Guides/Onboarding"), &out, false).unwrap();
        assert_eq!(got.attachments, 4);
        assert_eq!(got.pages[0].file, "Guides/Onboarding/First%3A-guide.md");
        assert_eq!(got.pages[0].title, "First: guide");
        assert_eq!(got.order_file, "Guides/Onboarding/.order");
        assert!(
            got.replaced.is_empty() && got.created.len() == 7,
            "{:?}",
            got.created
        );
        let f = files(&out);
        let atts: Vec<_> = f
            .iter()
            .filter(|x| x.starts_with(".attachments/"))
            .collect();
        assert_eq!(atts.len(), 4, "{f:?}");
        assert!(atts.iter().all(|a| a.is_ascii() && !a.contains(' ')));
        assert!(
            atts.iter()
                .any(|a| a.starts_with(".attachments/first-guide-"))
                && atts.iter().any(|a| a.starts_with(".attachments/second-"))
        );
        assert!(!f.iter().any(|x| x.contains(".tmp")), "{f:?}");
        assert_eq!(
            std::fs::read_to_string(out.join("Guides/Onboarding/.order")).unwrap(),
            "First%3A-guide\nSecond\n"
        );
        assert!(!out.join("Guides.md").exists(), "no parent page file");
        let page =
            std::fs::read_to_string(out.join("Guides/Onboarding/First%3A-guide.md")).unwrap();
        assert!(!page.starts_with("# "), "no H1: {page}");
        let mut links = 0;
        for part in page.split("](").skip(1) {
            let link = part.split(')').next().unwrap();
            assert!(link.starts_with("/.attachments/"), "{link}");
            assert!(out.join(link.trim_start_matches('/')).is_file(), "{link}");
            links += 1;
        }
        assert_eq!(links, 2, "{page}");
        assert!(!page.contains("recording"));
    }

    #[test]
    fn a_wiki_page_carries_the_video_and_subtitles_as_attachments_and_a_document_only_a_mention() {
        let t = tempfile::tempdir().unwrap();
        let mut r = run("20261104-153012-a", Some("Logowanie"), &["01-step1-click.png"], true);
        r.guide.as_mut().unwrap().lang = "pl".into();
        r.guide.as_mut().unwrap().media = Some(crate::testrun::GuideMedia { video: Some("guide.mp4".into()), vtt: "subtitles.vtt".into(), srt: "subtitles.srt".into(), warnings: vec![] });
        let d = folder(t.path(), &r.id);
        for (f, body) in [("guide.mp4", "mp4"), ("subtitles.vtt", "WEBVTT"), ("subtitles.srt", "1")] {
            std::fs::write(d.join(f), body).unwrap();
        }
        let runs = [RunInput { id: &r.id, dir: &d, report: &r }];
        let out = t.path().join("wiki");
        let got = export_azure_devops_wiki(&runs, None, &out, false).unwrap();
        assert_eq!(got.attachments, 5, "2 pictures + mp4 + vtt + srt");
        let page = std::fs::read_to_string(out.join("Logowanie.md")).unwrap();
        for want in ["[Obejrzyj film](/.attachments/", "[Napisy (WebVTT)](/.attachments/", "[Napisy (SRT)](/.attachments/"] {
            assert!(page.contains(want), "{want}: {page}");
        }
        for part in page.split("](").skip(1) {
            let link = part.split(')').next().unwrap();
            assert!(out.join(link.trim_start_matches('/')).is_file(), "{link}");
        }
        // docx and html are single self-contained files: they mention, not link.
        let d = png_folder(&t.path().join("png"), &r.id);
        let runs = [RunInput { id: &r.id, dir: &d, report: &r }];
        let html = t.path().join("html");
        let doc = export_document("html", &runs, None, &html, false).unwrap();
        let page = std::fs::read_to_string(html.join(&doc.file)).unwrap();
        assert!(page.contains("Nagrano film z tego przewodnika wraz z napisami: guide.mp4, subtitles.vtt, subtitles.srt"), "{page}");
        assert!(!page.contains("href=\"guide.mp4\"") && files(&html).len() == 1);
    }

    #[test]
    fn the_wiki_leaves_the_video_out_when_a_secret_was_typed_or_it_is_too_big() {
        let t = tempfile::tempdir().unwrap();
        let mk = |id: &str, secret: bool| {
            let mut r = run(id, Some("Logowanie"), &["01-step1-click.png"], true);
            r.guide.as_mut().unwrap().lang = "pl".into();
            r.guide.as_mut().unwrap().media = Some(crate::testrun::GuideMedia { video: Some("guide.mp4".into()), vtt: "subtitles.vtt".into(), srt: "subtitles.srt".into(), warnings: vec![] });
            if secret {
                r.steps[0].actions[0].detail = Some(MASK.into());
            }
            let d = folder(t.path(), &r.id);
            for (f, body) in [("guide.mp4", "mp4"), ("subtitles.vtt", "WEBVTT"), ("subtitles.srt", "1")] {
                std::fs::write(d.join(f), body).unwrap();
            }
            (r, d)
        };
        let (r, d) = mk("20261104-153012-s", true);
        let out = t.path().join("wiki");
        export_azure_devops_wiki(&[RunInput { id: &r.id, dir: &d, report: &r }], None, &out, false).unwrap();
        let f = files(&out);
        let page = std::fs::read_to_string(out.join("Logowanie.md")).unwrap();
        assert!(!page.contains("Obejrzyj film") && !f.iter().any(|x| x.ends_with("guide.mp4")), "{f:?} {page}");
        assert!(page.contains("Napisy (WebVTT)") && f.iter().any(|x| x.ends_with("subtitles.vtt")), "{f:?}");
        // The local run folder keeps its own link.
        assert!(crate::guide::markdown(&r).contains("(guide.mp4)"));
        // A credential filled outside any step: the run says so, the video stays out.
        let (mut r, d) = mk("20261104-153014-out", false);
        r.secret_typed = true;
        let out = t.path().join("wiki3");
        export_azure_devops_wiki(&[RunInput { id: &r.id, dir: &d, report: &r }], None, &out, false).unwrap();
        assert!(!files(&out).iter().any(|x| x.ends_with("guide.mp4")) && files(&out).iter().any(|x| x.ends_with("subtitles.vtt")));
        // No secret, but a video over the cap (a sparse file): left out, never read.
        let (r, d) = mk("20261104-153013-big", false);
        std::fs::OpenOptions::new().write(true).open(d.join("guide.mp4")).unwrap().set_len(MAX_VIDEO_BYTES + 1).unwrap();
        let out = t.path().join("wiki2");
        export_azure_devops_wiki(&[RunInput { id: &r.id, dir: &d, report: &r }], None, &out, false).unwrap();
        let page = std::fs::read_to_string(out.join("Logowanie.md")).unwrap();
        assert!(!page.contains("Obejrzyj film") && page.contains("Napisy (SRT)") && !files(&out).iter().any(|x| x.ends_with("guide.mp4")), "{page}");
    }

    #[test]
    fn a_step_that_typed_a_secret_shows_no_pictures() {
        let t = tempfile::tempdir().unwrap();
        let mut r = run(
            "20261104-153012-a",
            Some("Sign in"),
            &["01-step1-click.png"],
            true,
        );
        r.steps[0].actions[0].detail = Some(MASK.into());
        r.steps[0].actions[0].guide_shot = Some("01-step1-click.png".into());
        let d = folder(t.path(), &r.id);
        let got = export_azure_devops_wiki(
            &[RunInput {
                id: &r.id,
                dir: &d,
                report: &r,
            }],
            None,
            &t.path().join("w"),
            false,
        )
        .unwrap();
        assert_eq!(got.attachments, 0, "{got:?}");
        let page = std::fs::read_to_string(t.path().join("w").join(&got.pages[0].file)).unwrap();
        assert!(
            !page.contains(".attachments") && !page.contains("!["),
            "{page}"
        );
        assert!(page.contains("Click"), "instructions stay: {page}");
        assert!(!files(&t.path().join("w"))
            .iter()
            .any(|f| f.contains(".png")));
    }

    #[test]
    fn order_keeps_existing_lines_never_duplicates_and_uses_lf() {
        let t = tempfile::tempdir().unwrap();
        let r = run("20261104-153012-a", Some("Second"), &[], true);
        let d = folder(t.path(), &r.id);
        let out = t.path().join("w");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(out.join(".order"), "Zed\r\nSecond\r\nAlpha").unwrap();
        let runs = [RunInput {
            id: &r.id,
            dir: &d,
            report: &r,
        }];
        export_azure_devops_wiki(&runs, None, &out, false).unwrap();
        assert_eq!(
            std::fs::read_to_string(out.join(".order")).unwrap(),
            "Zed\nSecond\nAlpha\n"
        );
        let r2 = run("20261104-153013-b", Some("Third"), &[], true);
        let runs = [
            RunInput {
                id: &r.id,
                dir: &d,
                report: &r,
            },
            RunInput {
                id: &r2.id,
                dir: &d,
                report: &r2,
            },
        ];
        export_azure_devops_wiki(&runs, None, &out, true).unwrap();
        assert_eq!(
            std::fs::read_to_string(out.join(".order")).unwrap(),
            "Zed\nSecond\nAlpha\nThird\n"
        );
    }

    #[test]
    fn refuses_to_overwrite_and_writes_nothing() {
        let t = tempfile::tempdir().unwrap();
        let (r1, r2, d1, d2) = two(t.path());
        let out = t.path().join("wiki");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(out.join("Second.md"), "mine").unwrap();
        let runs = [
            RunInput {
                id: &r1.id,
                dir: &d1,
                report: &r1,
            },
            RunInput {
                id: &r2.id,
                dir: &d2,
                report: &r2,
            },
        ];
        let e = export_azure_devops_wiki(&runs, None, &out, false).unwrap_err();
        assert_eq!(e.kind, ErrorKind::Conflict);
        assert!(
            e.message.contains("Second.md") && e.message.contains("overwrite"),
            "{e}"
        );
        assert_eq!(files(&out), ["Second.md"], "nothing else was written");
        std::fs::remove_file(out.join("Second.md")).unwrap();
        export_azure_devops_wiki(&runs[..1], None, &out, false).unwrap();
        let before = files(&out);
        let e = export_azure_devops_wiki(&runs[..1], None, &out, false).unwrap_err();
        assert!(e.message.contains("First%3A-guide.md"), "{e}");
        assert_eq!(files(&out), before);
        let got = export_azure_devops_wiki(&runs[..1], None, &out, true).unwrap();
        assert_eq!(got.replaced.len(), 3, "{:?}", got.replaced);
    }

    #[test]
    fn a_run_without_a_guide_or_with_a_duplicate_title_is_refused() {
        let t = tempfile::tempdir().unwrap();
        let (with, without) = (
            run("20261104-153012-a", Some("One"), &[], true),
            run("20261104-153099-nog", None, &[], false),
        );
        let dir = folder(t.path(), &with.id);
        let out = t.path().join("w");
        let err = export_azure_devops_wiki(
            &[
                RunInput {
                    id: &with.id,
                    dir: &dir,
                    report: &with,
                },
                RunInput {
                    id: &without.id,
                    dir: &dir,
                    report: &without,
                },
            ],
            None,
            &out,
            false,
        )
        .unwrap_err();
        assert!(
            err.message.contains("20261104-153099-nog") && err.message.contains("no guide"),
            "{err}"
        );
        assert!(!out.exists());
        let twin = run("20261104-153013-b", Some("ONE"), &[], true);
        let err = export_azure_devops_wiki(
            &[
                RunInput {
                    id: &with.id,
                    dir: &dir,
                    report: &with,
                },
                RunInput {
                    id: &twin.id,
                    dir: &dir,
                    report: &twin,
                },
            ],
            None,
            &out,
            false,
        )
        .unwrap_err();
        assert!(err.message.contains("same page title"), "{err}");
        let (a, b) = (
            run("20261104-153014-c", Some("Ünï"), &[], true),
            run("20261104-153015-d", Some("ÜNÏ"), &[], true),
        );
        let err = export_azure_devops_wiki(
            &[
                RunInput {
                    id: &a.id,
                    dir: &dir,
                    report: &a,
                },
                RunInput {
                    id: &b.id,
                    dir: &dir,
                    report: &b,
                },
            ],
            None,
            &out,
            false,
        )
        .unwrap_err();
        assert!(
            err.message.contains("same page title"),
            "Unicode case folding: {err}"
        );
        assert!(!out.exists());
        assert!(export_azure_devops_wiki(&[], None, &out, false).is_err());
    }

    #[test]
    fn duplicate_titles_are_compared_in_nfc() {
        let t = tempfile::tempdir().unwrap();
        let (a, b) = (
            run("20261104-153014-c", Some("Cafe\u{301}"), &[], true),
            run("20261104-153015-d", Some("Caf\u{e9}"), &[], true),
        );
        let dir = folder(t.path(), &a.id);
        let out = t.path().join("w");
        let e = export_azure_devops_wiki(
            &[
                RunInput {
                    id: &a.id,
                    dir: &dir,
                    report: &a,
                },
                RunInput {
                    id: &b.id,
                    dir: &dir,
                    report: &b,
                },
            ],
            None,
            &out,
            false,
        )
        .unwrap_err();
        assert!(e.message.contains("same page title"), "{e}");
        assert!(!out.exists());
    }

    #[test]
    fn a_file_that_appears_after_the_check_is_not_replaced_without_overwrite() {
        let tmp = tempfile::tempdir().unwrap();
        let rr = run(
            "20261104-153012-a",
            Some("One"),
            &["01-step1-click.png"],
            true,
        );
        let dd = folder(tmp.path(), &rr.id);
        let root = std::fs::canonicalize(tmp.path()).unwrap().join("w");
        std::fs::create_dir_all(&root).unwrap();
        let root = std::fs::canonicalize(&root).unwrap();
        let input = RunInput {
            id: &rr.id,
            dir: &dd,
            report: &rr,
        };
        let attach = root.join(ATTACHMENTS);
        let planned = vec![plan_run(&input, &root, "", &attach).unwrap()];
        // The page shows up between the check and the write.
        std::fs::write(root.join("One.md"), "theirs").unwrap();
        let mut wr = Writer {
            root: root.clone(),
            ..Writer::default()
        };
        let e = write_all(&mut wr, &root, &attach, &planned, false).unwrap_err();
        assert_eq!(e.kind, ErrorKind::Conflict);
        assert_eq!(
            std::fs::read_to_string(root.join("One.md")).unwrap(),
            "theirs"
        );
        let (removed, kept) = wr.rollback();
        assert_eq!(
            (removed, kept),
            (2, 0),
            "only what this call created is removed"
        );
        assert_eq!(
            std::fs::read_to_string(root.join("One.md")).unwrap(),
            "theirs"
        );
        assert!(!attach.exists());
    }

    #[test]
    fn an_existing_wiki_path_folder_must_be_empty_or_a_wiki_folder() {
        let t = tempfile::tempdir().unwrap();
        let r = run("20261104-153012-a", Some("One"), &[], true);
        let d = folder(t.path(), &r.id);
        let out = t.path().join("w");
        std::fs::create_dir_all(out.join("src")).unwrap();
        std::fs::write(out.join("src/main.rs"), "fn main() {}").unwrap();
        std::fs::create_dir_all(out.join("Guides")).unwrap();
        std::fs::write(out.join("Guides/.order"), "Old\n").unwrap();
        std::fs::create_dir_all(out.join("Empty")).unwrap();
        std::fs::create_dir_all(out.join("Parent/Child")).unwrap();
        let input = [RunInput {
            id: &r.id,
            dir: &d,
            report: &r,
        }];
        let e = export_azure_devops_wiki(&input, Some("src"), &out, true).unwrap_err();
        assert!(e.message.contains("neither empty nor a wiki folder"), "{e}");
        assert!(!out.join("src/One.md").exists());
        export_azure_devops_wiki(&input, Some("Guides"), &out, true).unwrap();
        export_azure_devops_wiki(&input, Some("Empty"), &out, true).unwrap();
        export_azure_devops_wiki(&input, Some("Parent/Child"), &out, true).unwrap();
        export_azure_devops_wiki(&input, Some("Brand/New"), &out, true).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_export_reports_the_files_it_had_replaced() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        let r = run(
            "20261104-153012-a",
            Some("One"),
            &["01-step1-click.png"],
            true,
        );
        let d = folder(t.path(), &r.id);
        let out = t.path().join("wiki");
        std::fs::create_dir_all(out.join("Guides")).unwrap();
        std::fs::write(out.join("Guides/.order"), "Old\n").unwrap();
        std::fs::create_dir_all(out.join(".attachments")).unwrap();
        let att = attachment_name(&page_slug("One"), &r.id, "01-step1-click.png");
        std::fs::write(out.join(".attachments").join(&att), "old").unwrap();
        std::fs::set_permissions(out.join("Guides"), std::fs::Permissions::from_mode(0o555))
            .unwrap();
        if std::fs::write(out.join("Guides/probe"), "x").is_ok() {
            return; // root: permissions do not stop it
        }
        let e = export_azure_devops_wiki(
            &[RunInput {
                id: &r.id,
                dir: &d,
                report: &r,
            }],
            Some("Guides"),
            &out,
            true,
        )
        .unwrap_err();
        std::fs::set_permissions(out.join("Guides"), std::fs::Permissions::from_mode(0o755))
            .unwrap();
        assert_eq!(e.kind, ErrorKind::Io);
        assert!(
            e.replaced.iter().any(|p| p.ends_with(&att)),
            "{:?}",
            e.replaced
        );
        assert!(e.message.contains("not restored"), "{e}");
    }

    #[test]
    fn the_title_falls_back_to_the_test_name() {
        let t = tempfile::tempdir().unwrap();
        let r = run("20261104-153012-a", None, &[], true);
        let d = folder(t.path(), &r.id);
        let got = export_azure_devops_wiki(
            &[RunInput {
                id: &r.id,
                dir: &d,
                report: &r,
            }],
            None,
            &t.path().join("w"),
            false,
        )
        .unwrap();
        assert_eq!(got.pages[0].title, "Create account");
        assert_eq!(got.pages[0].file, "Create-account.md");
    }

    #[test]
    fn rollback_removes_what_was_created_and_keeps_the_rest() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let mut w = Writer {
            root: root.clone(),
            ..Writer::default()
        };
        std::fs::write(root.join("mine.md"), "old").unwrap();
        w.ensure_dir(&root.join("a/b")).unwrap();
        w.write(&root.join("a/b/x.md"), b"x", false).unwrap();
        w.write(&root.join("mine.md"), b"new", true).unwrap();
        assert!(
            w.write(&root.join("mine.md"), b"again", false).is_err(),
            "never replaces without overwrite"
        );
        let (removed, kept) = w.rollback();
        assert_eq!((removed, kept), (1, 1));
        assert_eq!(files(&root), ["mine.md"]);
        assert_eq!(
            std::fs::read_to_string(root.join("mine.md")).unwrap(),
            "new",
            "a replaced file is not restored"
        );
        assert!(!root.join("a").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_write_removes_the_folders_it_created() {
        use std::os::unix::fs::PermissionsExt;
        let t = tempfile::tempdir().unwrap();
        let (r1, _r2, d1, _d2) = two(t.path());
        let out = t.path().join("wiki");
        std::fs::create_dir_all(out.join(".attachments")).unwrap();
        std::fs::set_permissions(
            out.join(".attachments"),
            std::fs::Permissions::from_mode(0o555),
        )
        .unwrap();
        if std::fs::write(out.join(".attachments/probe"), "x").is_ok() {
            return; // running as root: permissions do not stop it
        }
        let e = export_azure_devops_wiki(
            &[RunInput {
                id: &r1.id,
                dir: &d1,
                report: &r1,
            }],
            Some("Guides"),
            &out,
            false,
        )
        .unwrap_err();
        std::fs::set_permissions(
            out.join(".attachments"),
            std::fs::Permissions::from_mode(0o755),
        )
        .unwrap();
        assert_eq!(e.kind, ErrorKind::Io);
        assert!(e.message.contains("were removed"), "{e}");
        assert_eq!(files(&out), Vec::<String>::new());
        assert!(
            !out.join("Guides").exists(),
            "the page folder it created is gone"
        );
    }

    #[test]
    fn out_dir_rules() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let proj = root.join("proj");
        let exports = root.join("exports");
        std::fs::create_dir_all(proj.join("docs")).unwrap();
        std::fs::create_dir_all(proj.join("wiki/.attachments")).unwrap();
        std::fs::create_dir_all(proj.join("empty")).unwrap();
        std::fs::create_dir_all(&exports).unwrap();
        let projects = [proj.clone()];
        let ok = |p: &Path| resolve_out_dir(&p.to_string_lossy(), &projects, &exports);
        assert!(ok(&proj.join("new/deeper")).is_ok(), "missing is fine");
        assert!(ok(&proj.join("empty")).is_ok());
        assert!(ok(&proj.join("wiki")).is_ok(), "an existing wiki tree");
        assert!(ok(&proj.join("docs")).is_ok(), "empty docs");
        std::fs::write(proj.join("docs/a.md"), "x").unwrap();
        assert!(ok(&proj.join("docs"))
            .unwrap_err()
            .contains("neither empty nor a wiki"));
        assert!(
            ok(&proj).unwrap_err().contains("neither empty nor a wiki"),
            "the project root has other things in it"
        );
        assert!(ok(&exports.join("whatever")).is_ok());
        assert!(ok(&exports).is_ok());
        assert!(resolve_out_dir("wiki", &projects, &exports)
            .unwrap_err()
            .contains("absolute"));
        assert!(resolve_out_dir(
            &format!("{}/docs/../../x", proj.display()),
            &projects,
            &exports
        )
        .unwrap_err()
        .contains(".."));
        assert!(ok(&root.join("elsewhere")).unwrap_err().contains("neither"));
        assert!(ok(&root).is_err());
        assert!(
            ok(&root.join("proj-evil")).is_err(),
            "prefix of a sibling name"
        );
        for dot in [
            ".git",
            ".github",
            ".claude",
            ".cursor",
            ".vscode",
            "docs/.hidden",
        ] {
            assert!(
                ok(&proj.join(dot).join("wiki"))
                    .unwrap_err()
                    .contains("dot-folder"),
                "{dot}"
            );
        }
        assert!(ok(&exports.join(".hidden"))
            .unwrap_err()
            .contains("dot-folder"));
        assert!(resolve_out_dir(&proj.to_string_lossy(), &[], &exports)
            .unwrap_err()
            .contains("neither"));
    }

    #[cfg(unix)]
    #[test]
    fn out_dir_refuses_symlinks_that_leave_or_dangle() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let (proj, outside, exports) = (
            root.join("proj"),
            root.join("outside"),
            root.join("exports"),
        );
        for d in [&proj, &outside, &exports] {
            std::fs::create_dir_all(d).unwrap();
        }
        std::os::unix::fs::symlink(&outside, proj.join("link")).unwrap();
        std::os::unix::fs::symlink(root.join("nowhere"), proj.join("dangling")).unwrap();
        std::os::unix::fs::symlink(&proj, root.join("inside")).unwrap();
        let projects = [proj.clone()];
        let res = |p: &Path| resolve_out_dir(&p.to_string_lossy(), &projects, &exports);
        assert!(res(&proj.join("link/wiki")).is_err() && res(&proj.join("link")).is_err());
        let e = res(&proj.join("dangling")).unwrap_err();
        assert!(e.contains("dangling"), "{e}");
        let e = res(&proj.join("dangling/wiki")).unwrap_err();
        assert!(
            e.contains("dangling"),
            "a dangling link is not a folder that does not exist yet: {e}"
        );
        assert_eq!(res(&root.join("inside/wiki")).unwrap(), proj.join("wiki"));
    }

    /// Plant something with `plant(out, outside)`, then check an export is
    /// refused and nothing was written in the output folder or outside it.
    #[cfg(unix)]
    fn refused(plant: impl Fn(&Path, &Path), wiki_path: Option<&str>, expect: &str) {
        let t = tempfile::tempdir().unwrap();
        let (r1, _r2, d1, _d2) = two(t.path());
        let out = t.path().join("wiki");
        let outside = t.path().join("outside");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("victim.txt"), "keep me").unwrap();
        plant(&out, &outside);
        let (before_out, before_outside) = (files(&out), files(&outside));
        let e = export_azure_devops_wiki(
            &[RunInput {
                id: &r1.id,
                dir: &d1,
                report: &r1,
            }],
            wiki_path,
            &out,
            true,
        )
        .unwrap_err();
        assert!(e.message.contains(expect), "{e}");
        assert_eq!(
            files(&out),
            before_out,
            "nothing written in the output folder"
        );
        assert_eq!(files(&outside), before_outside, "nothing written outside");
        assert_eq!(
            std::fs::read_to_string(outside.join("victim.txt")).unwrap(),
            "keep me"
        );
    }

    /// The attachment file name the first run of `two` gets.
    #[cfg(unix)]
    fn first_attachment() -> String {
        attachment_name(
            &page_slug("First: guide"),
            "20261104-153012-a",
            "01-step1-click.png",
        )
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_page_folder_is_refused() {
        use std::os::unix::fs::symlink;
        refused(
            |out, outside| symlink(outside, out.join("Guides")).unwrap(),
            Some("Guides"),
            "symlink",
        );
        refused(
            |out, outside| symlink(outside, out.join("Guides")).unwrap(),
            Some("Guides/Deeper"),
            "symlink",
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_attachments_folder_is_refused() {
        use std::os::unix::fs::symlink;
        refused(
            |out, outside| symlink(outside, out.join(".attachments")).unwrap(),
            None,
            "symlink",
        );
        refused(
            |out, outside| symlink(outside.join("nowhere"), out.join(".attachments")).unwrap(),
            None,
            "symlink",
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_order_file_is_refused_and_its_target_untouched() {
        use std::os::unix::fs::symlink;
        refused(
            |out, outside| symlink(outside.join("victim.txt"), out.join(".order")).unwrap(),
            None,
            ".order",
        );
        refused(
            |out, outside| symlink(outside.join("nowhere.txt"), out.join(".order")).unwrap(),
            None,
            "symlink",
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_dangling_symlink_as_page_or_attachment_name_is_refused() {
        use std::os::unix::fs::symlink;
        refused(
            |out, outside| symlink(outside.join("planted"), out.join("First%3A-guide.md")).unwrap(),
            None,
            "symlink",
        );
        refused(
            |out, outside| {
                std::fs::create_dir_all(out.join(".attachments")).unwrap();
                symlink(
                    outside.join("planted"),
                    out.join(".attachments").join(first_attachment()),
                )
                .unwrap();
            },
            None,
            "symlink",
        );
        // And the page name, case and all, in a sub folder.
        refused(
            |out, outside| {
                std::fs::create_dir_all(out.join("Guides")).unwrap();
                std::fs::write(out.join("Guides/.order"), "Old\n").unwrap();
                symlink(
                    outside.join("planted"),
                    out.join("Guides/First%3A-guide.md"),
                )
                .unwrap();
            },
            Some("Guides"),
            "symlink",
        );
    }

    // ── docx and html ───────────────────────────────────────────────────────

    use crate::guide_office::tests::{png, unzip};

    /// A run folder whose screenshots are real PNG headers.
    fn png_folder(root: &Path, id: &str) -> PathBuf {
        let d = root.join("runs").join(id);
        std::fs::create_dir_all(&d).unwrap();
        for (i, f) in ["01-step1-click.png", "02-step1.png"].iter().enumerate() {
            std::fs::write(d.join(f), png(640, 480, u8::try_from(i).unwrap())).unwrap();
        }
        d
    }

    /// Two guide runs with PNG screenshots.
    fn two_png(t: &Path) -> (Report, Report, PathBuf, PathBuf) {
        let (r1, r2, ..) = two(t);
        let (d1, d2) = (png_folder(t, &r1.id), png_folder(t, &r2.id));
        (r1, r2, d1, d2)
    }

    fn inputs<'a>(rs: Vec<(&'a Report, &'a Path)>) -> Vec<RunInput<'a>> {
        rs.into_iter()
            .map(|(r, d)| RunInput {
                id: &r.id,
                dir: d,
                report: r,
            })
            .collect()
    }

    #[test]
    fn a_docx_is_one_file_named_by_the_title_with_no_wiki_extras() {
        let t = tempfile::tempdir().unwrap();
        let (r1, r2, d1, d2) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path()), (&r2, d2.as_path())]);
        let out = t.path().join("o");
        let got = export_document(DOCX, &runs, Some("Onboarding: <start>"), &out, false).unwrap();
        assert_eq!(got.file, "Onboarding%3A-%3Cstart%3E.docx");
        assert_eq!(
            files(&out),
            [got.file.clone()],
            "no .order, no .attachments"
        );
        assert_eq!(got.created, [got.file.clone()]);
        assert!(got.replaced.is_empty());
        assert_eq!((got.pages, got.steps), (2, 2));
        // Per run: one step with one action shot, plus the result picture: 2 each.
        assert_eq!(got.images, 4);
        assert_eq!(got.media, 4, "two distinct screenshots per run");
        assert_eq!(got.title, "Onboarding: <start>");
        let bytes = std::fs::read(&got.path).unwrap();
        assert_eq!(bytes.len(), got.bytes);
        let parts = unzip(&bytes);
        let xml = String::from_utf8(
            parts
                .iter()
                .find(|(n, _)| n == "word/document.xml")
                .unwrap()
                .1
                .clone(),
        )
        .unwrap();
        assert!(xml.contains("First: guide") && xml.contains("Second"));
        assert_eq!(xml.matches("w:br w:type=\"page\"").count(), 1);
    }

    #[test]
    fn an_html_is_one_file_with_the_pictures_inside() {
        let t = tempfile::tempdir().unwrap();
        let (r1, r2, d1, d2) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path()), (&r2, d2.as_path())]);
        let out = t.path().join("o");
        let got = export_document(HTML, &runs, None, &out, false).unwrap();
        assert_eq!(got.file, "Guides.html", "two runs and no title");
        assert_eq!(got.media, 4);
        assert_eq!(files(&out), ["Guides.html"]);
        let h = std::fs::read_to_string(&got.path).unwrap();
        assert_eq!(h.matches("data:image/png;base64,").count(), got.images);
        assert_eq!(h.matches("<script").count(), 1);
        assert!(h.contains("First: guide") && h.contains("Second"));
    }

    #[test]
    fn the_title_falls_back_to_the_single_run_then_to_guides() {
        let t = tempfile::tempdir().unwrap();
        let (r1, r2, d1, d2) = two_png(t.path());
        let one = inputs(vec![(&r1, d1.as_path())]);
        let both = inputs(vec![(&r1, d1.as_path()), (&r2, d2.as_path())]);
        for (n, (runs, title, want)) in [
            (&one, None, "First%3A-guide.docx"),
            (&one, Some("  Mine  "), "Mine.docx"),
            (&one, Some("..."), "First%3A-guide.docx"),
            (&one, Some(" \n "), "First%3A-guide.docx"),
            (&both, None, "Guides.docx"),
            (&both, Some("///"), "%2D%2D%2D.docx"),
        ]
        .into_iter()
        .enumerate()
        {
            let out = t.path().join(format!("o-{n}"));
            let got = export_document(DOCX, runs, title, &out, false).unwrap();
            assert_eq!(got.file, want, "{title:?}");
        }
        let long = "x".repeat(500);
        let got = export_document(HTML, &both, Some(&long), &t.path().join("long"), false).unwrap();
        assert_eq!(got.title.chars().count(), MAX_DOC_TITLE);
    }

    #[test]
    fn reserved_names_apply_to_the_file_stem_in_both_formats() {
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        for fmt in [DOCX, HTML] {
            for title in [
                "README",
                "claude",
                "AGENTS.override",
                "CLAUDE.local",
                "Gemini",
                "copilot-instructions",
                "x.instructions",
                "Security",
            ] {
                let out = t.path().join(format!("{fmt}-{title}"));
                let e = export_document(fmt, &runs, Some(title), &out, false).unwrap_err();
                assert_eq!(e.kind, ErrorKind::Invalid, "{fmt} {title}");
                assert!(e.message.contains("instructions"), "{}", e.message);
                assert!(!out.exists(), "nothing written for {title}");
            }
        }
        // Windows-reserved stems get a suffix instead.
        let got = export_document(DOCX, &runs, Some("con"), &t.path().join("c"), false).unwrap();
        assert_eq!(got.file, "con-.docx");
    }

    #[test]
    fn an_existing_document_is_refused_unless_overwrite_and_stays_untouched() {
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        let out = t.path().join("o");
        std::fs::create_dir_all(&out).unwrap();
        for fmt in [DOCX, HTML] {
            let target = out.join(format!("First%3A-guide.{fmt}"));
            std::fs::write(&target, "mine").unwrap();
            let e = export_document_with(fmt, &runs, None, &out, false, ReplaceRule::AnyFile)
                .unwrap_err();
            assert_eq!(e.kind, ErrorKind::Conflict, "{fmt}");
            assert!(
                e.message.contains("already exists") && e.message.contains(&format!(".{fmt}")),
                "{}",
                e.message
            );
            assert_eq!(std::fs::read_to_string(&target).unwrap(), "mine");
            let got =
                export_document_with(fmt, &runs, None, &out, true, ReplaceRule::AnyFile).unwrap();
            assert_eq!(
                (got.created.len(), got.replaced.clone()),
                (0, vec![got.file.clone()])
            );
            assert_ne!(std::fs::read(&target).unwrap(), b"mine");
        }
        // No temporary file is left behind.
        assert!(
            !files(&out).iter().any(|f| f.contains(".tmp")),
            "{:?}",
            files(&out)
        );
    }

    #[test]
    fn a_screenshot_that_is_missing_or_not_a_png_refuses_before_writing() {
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        let out = t.path().join("o");
        std::fs::write(d1.join("02-step1.png"), "png of x").unwrap();
        let e = export_document(DOCX, &runs, None, &out, false).unwrap_err();
        assert!(
            e.kind == ErrorKind::Invalid && e.message.contains("not a PNG"),
            "{e}"
        );
        std::fs::remove_file(d1.join("02-step1.png")).unwrap();
        let e = export_document(HTML, &runs, None, &out, false).unwrap_err();
        assert!(e.message.contains("missing"), "{e}");
        assert!(!out.exists());
    }

    #[test]
    fn a_run_without_a_guide_and_a_wiki_format_are_refused() {
        let t = tempfile::tempdir().unwrap();
        let plain = run("20261104-153012-p", None, &["01-step1-click.png"], false);
        let d = png_folder(t.path(), &plain.id);
        let out = t.path().join("o");
        let e = export_document(
            DOCX,
            &inputs(vec![(&plain, d.as_path())]),
            None,
            &out,
            false,
        )
        .unwrap_err();
        assert!(e.message.contains("has no guide"), "{e}");
        let (r1, _, d1, _) = two_png(t.path());
        let e = export_document(
            AZURE_DEVOPS_WIKI,
            &inputs(vec![(&r1, d1.as_path())]),
            None,
            &out,
            false,
        )
        .unwrap_err();
        assert!(e.message.contains("not a single-document format"), "{e}");
        assert!(export_document(HTML, &[], None, &out, false).is_err());
        assert!(!out.exists());
    }

    #[test]
    fn a_step_that_typed_a_secret_has_no_pictures_in_a_document() {
        let t = tempfile::tempdir().unwrap();
        let mut r = run(
            "20261104-153012-a",
            Some("Sign in"),
            &["01-step1-click.png"],
            true,
        );
        r.steps[0].actions[0].detail = Some(MASK.into());
        let d = png_folder(t.path(), &r.id);
        let got = export_document(
            HTML,
            &inputs(vec![(&r, d.as_path())]),
            None,
            &t.path().join("o"),
            false,
        )
        .unwrap();
        assert_eq!(got.images, 0, "{got:?}");
        let h = std::fs::read_to_string(&got.path).unwrap();
        assert!(!h.contains("data:image") && h.contains("Click"));
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_at_the_document_or_the_folder_is_refused() {
        use std::os::unix::fs::symlink;
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        let victim = t.path().join("victim.txt");
        std::fs::write(&victim, "keep").unwrap();
        for fmt in [DOCX, HTML] {
            let out = t.path().join(format!("o-{fmt}"));
            std::fs::create_dir_all(&out).unwrap();
            symlink(&victim, out.join(format!("First%3A-guide.{fmt}"))).unwrap();
            let e = export_document(fmt, &runs, None, &out, true).unwrap_err();
            assert!(
                e.kind == ErrorKind::Invalid && e.message.contains("symlink"),
                "{e}"
            );
            // A link to nowhere too.
            let out2 = t.path().join(format!("o2-{fmt}"));
            std::fs::create_dir_all(&out2).unwrap();
            symlink(
                t.path().join("nowhere"),
                out2.join(format!("First%3A-guide.{fmt}")),
            )
            .unwrap();
            assert!(export_document(fmt, &runs, None, &out2, true).is_err());
        }
        assert_eq!(std::fs::read_to_string(&victim).unwrap(), "keep");
        assert!(!t.path().join("nowhere").exists());
    }

    #[test]
    fn out_dir_rule_for_documents_inside_a_project() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let (proj, exports) = (root.join("proj"), root.join("exports"));
        for d in [
            "empty",
            "prev",
            "other",
            "wiki/.attachments",
            "withdir/sub",
            "dotted",
        ] {
            std::fs::create_dir_all(proj.join(d)).unwrap();
        }
        std::fs::create_dir_all(&exports).unwrap();
        // Previous exports are the real thing, marker included.
        let (r1, r2, d1, d2) = two_png(&root);
        for (fmt, run) in [(DOCX, (&r1, &d1)), (HTML, (&r2, &d2))] {
            export_document(
                fmt,
                &inputs(vec![(run.0, run.1.as_path())]),
                None,
                &proj.join("prev"),
                false,
            )
            .unwrap();
        }
        std::fs::write(proj.join("prev/.DS_Store"), "x").unwrap();
        std::fs::write(proj.join("prev/Thumbs.db"), "x").unwrap();
        std::fs::write(proj.join("prev/DESKTOP.INI"), "x").unwrap();
        std::fs::write(proj.join("prev/.~lock.First%3A-guide.docx#"), "x").unwrap();
        std::fs::write(proj.join("other/readme.md"), "x").unwrap();
        std::fs::write(proj.join("withdir/a.docx"), "x").unwrap();
        std::fs::write(proj.join("dotted/.env"), "x").unwrap();
        std::fs::write(proj.join("dotted/a.docx"), "x").unwrap();
        // Other dotfiles, a person's own documents and an unmarked .html are refused.
        std::fs::create_dir_all(proj.join("envs")).unwrap();
        std::fs::write(proj.join("envs/.env"), "x").unwrap();
        std::fs::create_dir_all(proj.join("own")).unwrap();
        std::fs::write(proj.join("own/index.html"), "<html></html>").unwrap();
        std::fs::create_dir_all(proj.join("mixed")).unwrap();
        std::fs::copy(
            proj.join("prev/First%3A-guide.docx"),
            proj.join("mixed/ours.docx"),
        )
        .unwrap();
        std::fs::write(proj.join("mixed/Requirements.docx"), "PK not ours").unwrap();
        let projects = [proj.clone()];
        for fmt in [DOCX, HTML] {
            let ok = |p: &Path| resolve_out_dir_for(&p.to_string_lossy(), &projects, &exports, fmt);
            assert!(ok(&proj.join("new/deeper")).is_ok(), "missing");
            assert!(ok(&proj.join("empty")).is_ok());
            assert!(
                ok(&proj.join("prev")).is_ok(),
                "only previous exports, and file-manager leftovers"
            );
            for bad in [
                "other", "withdir", "dotted", "wiki", "envs", "own", "mixed", "",
            ] {
                let p = if bad.is_empty() {
                    proj.clone()
                } else {
                    proj.join(bad)
                };
                assert!(
                    ok(&p).unwrap_err().contains("previous exports"),
                    "{fmt} {bad}"
                );
            }
            assert!(
                ok(&exports.join("anything")).is_ok(),
                "the exports folder has no rule"
            );
            assert!(ok(&proj.join(".git/x")).unwrap_err().contains("dot-folder"));
        }
        // The wiki rule is unchanged: a folder of exports is not a wiki folder.
        assert!(
            resolve_out_dir(&proj.join("prev").to_string_lossy(), &projects, &exports).is_err()
        );
    }

    #[test]
    fn in_a_project_only_a_marked_export_is_replaced_even_with_overwrite() {
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        let out = t.path().join("proj");
        std::fs::create_dir_all(&out).unwrap();
        for (fmt, own) in [(DOCX, "Requirements"), (HTML, "index")] {
            let own_file = out.join(format!("{own}.{fmt}"));
            std::fs::write(&own_file, "a person's own file").unwrap();
            for overwrite in [false, true] {
                let e = export_document(fmt, &runs, Some(own), &out, overwrite).unwrap_err();
                assert!(
                    e.kind == ErrorKind::Invalid
                        && e.message.contains("not written by guide_export"),
                    "{overwrite}: {e}"
                );
            }
            assert_eq!(
                std::fs::read_to_string(&own_file).unwrap(),
                "a person's own file"
            );
            // The same name in Astral's own folder follows the old rule: overwrite replaces it.
            let got = export_document_with(fmt, &runs, Some(own), &out, true, ReplaceRule::AnyFile)
                .unwrap();
            assert_eq!(got.replaced, [format!("{own}.{fmt}")]);
            // ... and now it is marked, so a project export may replace it.
            let again = export_document(fmt, &runs, Some(own), &out, true).unwrap();
            assert_eq!(again.replaced, [format!("{own}.{fmt}")]);
            // Without overwrite, a marked file is the usual conflict.
            let e = export_document(fmt, &runs, Some(own), &out, false).unwrap_err();
            assert_eq!(e.kind, ErrorKind::Conflict);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_named_like_the_document_is_not_followed_for_its_marker() {
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        let out = t.path().join("proj");
        std::fs::create_dir_all(&out).unwrap();
        let first = export_document(HTML, &runs, Some("Real"), &out, false).unwrap();
        std::os::unix::fs::symlink(&first.path, out.join("Link.html")).unwrap();
        assert!(
            !marked_export(&out.join("Link.html")),
            "a link to a marked export is not a marked file"
        );
        assert!(
            !only_exports(&out),
            "and a link in the folder means it is not a folder of exports"
        );
        let e = export_document(HTML, &runs, Some("Link"), &out, true).unwrap_err();
        assert!(e.message.contains("symlink"), "{e}");
    }

    #[test]
    fn the_size_cap_refuses_before_reading_more_screenshots() {
        let t = tempfile::tempdir().unwrap();
        let (r1, r2, d1, d2) = two_png(t.path());
        // Each screenshot is a valid PNG header followed by a hole of 600 KiB.
        for d in [&d1, &d2] {
            for f in ["01-step1-click.png", "02-step1.png"] {
                let mut b = png(640, 480, 0);
                b.resize(600 << 10, 0);
                std::fs::write(d.join(f), b).unwrap();
            }
        }
        let out = t.path().join("o");
        let runs = inputs(vec![(&r1, d1.as_path()), (&r2, d2.as_path())]);
        // docx: 2 x 600 KiB > 1 MiB inside the first run already.
        let e = export_document(DOCX, &runs, None, &out, false).unwrap_err();
        assert!(
            e.kind == ErrorKind::Invalid && e.message.contains("over 1 MiB"),
            "{e}"
        );
        assert!(!out.exists());
        // The refusal comes from the file sizes, before the bytes are read: an
        // unreadable screenshot would otherwise fail with an I/O error first.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let unreadable = d1.join("02-step1.png");
            std::fs::set_permissions(&unreadable, std::fs::Permissions::from_mode(0o000)).unwrap();
            let e = export_document(HTML, &runs, None, &out, false).unwrap_err();
            std::fs::set_permissions(&unreadable, std::fs::Permissions::from_mode(0o644)).unwrap();
            assert!(
                e.kind == ErrorKind::Invalid && e.message.contains("over 1 MiB"),
                "{e}"
            );
        }
        // html counts base64 (a third more) and every appearance: one screenshot is 800 KiB, two cross 1 MiB.
        let small = t.path().join("small");
        std::fs::create_dir_all(&small).unwrap();
        let one = [(&r1, d1.as_path())];
        let ok = export_document(HTML, &inputs(one.to_vec()), None, &small, false);
        assert!(
            ok.is_err(),
            "two screenshots of 800 KiB (base64) are over the cap"
        );
    }

    #[test]
    fn a_document_title_is_checked_up_front() {
        assert!(check_document_title("Onboarding: <start>").is_ok());
        assert!(
            check_document_title("x".repeat(500).as_str()).is_ok(),
            "long titles are cut"
        );
        for bad in [
            "README",
            "claude",
            "AGENTS.override",
            "copilot-instructions",
            "",
            "  ",
            "...",
            "\u{7}",
        ] {
            assert!(check_document_title(bad).is_err(), "{bad:?}");
        }
        assert!(check_document_title("README")
            .unwrap_err()
            .contains("instructions"));
    }

    #[test]
    fn a_failed_document_write_removes_the_folder_and_file_it_created() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap().join("a/b");
        let mut w = Writer {
            root: root.clone(),
            ..Writer::default()
        };
        // The first half succeeds and creates the folders ...
        w.ensure_dir(&root).unwrap();
        assert!(root.is_dir());
        // ... the second fails: a folder sits where the file goes (appeared after the check).
        let target = root.join("Doc.docx");
        std::fs::create_dir(&target).unwrap();
        let e = w.write(&target, b"bytes", true).unwrap_err();
        assert_eq!(e.kind, ErrorKind::Conflict, "{e}");
        std::fs::remove_dir(&target).unwrap();
        // A file this call had written before the failure is removed too.
        w.write(&root.join("Earlier.docx"), b"x", false).unwrap();
        let rel = |p: &Path| p.display().to_string();
        let failed = failed_write(&mut w, &e, &rel);
        assert!(
            failed
                .message
                .contains("1 file(s) this export had created were removed"),
            "{}",
            failed.message
        );
        assert!(
            !root.exists() && !root.parent().unwrap().exists(),
            "the folders it created are gone"
        );
        assert!(files(t.path()).is_empty());
    }

    #[test]
    fn a_failed_document_write_removes_the_folder_it_created() {
        let t = tempfile::tempdir().unwrap();
        let (r1, _, d1, _) = two_png(t.path());
        let runs = inputs(vec![(&r1, d1.as_path())]);
        // The output root is a file: writing cannot succeed, and nothing is left.
        let blocker = t.path().join("blocker");
        std::fs::write(&blocker, "x").unwrap();
        let e = export_document(DOCX, &runs, None, &blocker.join("out"), false).unwrap_err();
        assert!(matches!(e.kind, ErrorKind::Invalid | ErrorKind::Io), "{e}");
        assert_eq!(std::fs::read_to_string(&blocker).unwrap(), "x");
    }

    #[cfg(unix)]
    #[test]
    fn a_screenshot_that_is_a_symlink_is_not_followed() {
        let t = tempfile::tempdir().unwrap();
        let real = t.path().join("real.png");
        std::fs::write(&real, png(1, 1, 0)).unwrap();
        let link = t.path().join("link.png");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(read_regular(&real, 1 << 20).is_ok());
        assert!(matches!(
            read_regular(&link, 1 << 20),
            Err(ReadFail::NotRegular)
        ));
        assert!(matches!(read_regular(&real, 10), Err(ReadFail::TooLarge)));
        assert!(matches!(
            read_regular(t.path(), 10),
            Err(ReadFail::NotRegular) | Err(ReadFail::Io(_))
        ));
        // Through the exporters: wiki and document alike refuse it.
        let (r1, _, d1, _) = two_png(t.path());
        std::fs::remove_file(d1.join("01-step1-click.png")).unwrap();
        std::os::unix::fs::symlink(&real, d1.join("01-step1-click.png")).unwrap();
        let e = export_document(
            HTML,
            &inputs(vec![(&r1, d1.as_path())]),
            None,
            &t.path().join("o"),
            false,
        )
        .unwrap_err();
        assert!(e.message.contains("not a regular file"), "{e}");
        let e = export_azure_devops_wiki(
            &inputs(vec![(&r1, d1.as_path())]),
            None,
            &t.path().join("w"),
            false,
        )
        .unwrap_err();
        assert!(e.message.contains("not a regular file"), "{e}");
    }
}
