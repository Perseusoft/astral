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
//! * no recording link (the recording is not exported);
//! * no screenshots for a step in which a masked value was typed: a picture
//!   taken after typing shows the form with what was typed in it. Only the
//!   steps that typed a masked value are known; a secret typed in an earlier
//!   step can still be visible in a later screenshot.
//!
//! No parent page file is created for a `wiki_path` folder.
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

/// The only export format so far.
pub const AZURE_DEVOPS_WIKI: &str = "azure-devops-wiki";
/// Every value `format` accepts.
pub const FORMATS: &[&str] = &[AZURE_DEVOPS_WIKI];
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
                if !empty && !resolved.join(ORDER).exists() && !resolved.join(ATTACHMENTS).exists()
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
        return Err(ExportError {
            kind: e.kind,
            message,
            replaced: w.replaced.iter().map(|p| rel(p)).collect(),
        });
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

/// One run's page: its name, rewritten Markdown and the screenshots to copy
/// (read now, so a missing one is found before anything is written).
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
    let markdown = crate::guide::markdown_with(
        run.report,
        &|f| {
            let mut u = used.borrow_mut();
            if !u.iter().any(|x| x == f) {
                u.push(f.to_owned());
            }
            format!("/{ATTACHMENTS}/{}", attachment_name(&slug, run.id, f))
        },
        crate::guide::MdOpts {
            recording: false,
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
                    "run {}: the screenshot {} is missing or not a regular file",
                    run.id,
                    src.display()
                ),
            ));
        }
        let bytes = std::fs::read(&src).map_err(|e| {
            err(
                ErrorKind::Io,
                format!("run {}: could not read {}: {e}", run.id, src.display()),
            )
        })?;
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
            if m.is_dir() && !m.file_type().is_symlink() {
                if !wiki_like(d) {
                    return Err(err(
                        ErrorKind::Invalid,
                        format!("{} exists and is neither empty nor a wiki folder (no {ORDER} or {ATTACHMENTS}, and not only .md pages and folders): choose another wikiPath", d.display()),
                    ));
                }
            }
        }
    }
    dirs.push(attach_dir.to_path_buf());
    for d in &dirs {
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
    }
    let taken = |p: &Path| {
        err(
            ErrorKind::Conflict,
            format!(
                "{} already exists (pass overwrite: true to replace it)",
                p.display()
            ),
        )
    };
    let file_target = |p: &Path, replaceable: bool| -> Result<(), ExportError> {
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
            Err(taken(p))
        }
    };
    for p in planned {
        file_target(&p.page_path, overwrite)?;
        for (dst, _) in &p.copies {
            file_target(dst, overwrite)?;
        }
    }
    // `.order` is merged, not refused.
    file_target(&page_dir.join(ORDER), true)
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
}
