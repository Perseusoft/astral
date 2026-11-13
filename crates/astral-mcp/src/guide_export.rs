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
//! A page is the guide's Markdown (regenerated from the run's sealed
//! `report.json`, so secrets are already masked and manual edits of the run's
//! `guide.md` are not carried over) with every image link rewritten to
//! `/.attachments/<unique>` (absolute from the wiki root, as Azure DevOps
//! expects) and without the recording link, because the recording is not
//! exported. No parent page file is created for a `wiki_path` folder: Azure
//! DevOps shows such a folder as an empty page until someone writes one.
//!
//! Nothing here reads or writes outside the paths above; choosing a safe
//! output root is the caller's job (the `guide_export` tool restricts it to a
//! project or Astral's exports folder).

use std::cell::RefCell;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use crate::testrun::Report;

/// The only export format so far.
pub const AZURE_DEVOPS_WIKI: &str = "azure-devops-wiki";
/// Every value `format` accepts.
pub const FORMATS: &[&str] = &[AZURE_DEVOPS_WIKI];
/// Attachments folder, at the wiki root.
pub const ATTACHMENTS: &str = ".attachments";
/// Page order file of a wiki folder.
pub const ORDER: &str = ".order";

/// Longest encoded page title (Azure DevOps limit for a page file name stem).
const MAX_ENCODED: usize = 235;
const MAX_FOLDERS: usize = 12;
const MAX_ATTACHMENT_NAME: usize = 120;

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
    pub pages: Vec<Page>,
    pub attachments: usize,
    /// Path of the `.order` file relative to the output root, `/`-separated.
    pub order_file: String,
}

/// Azure DevOps page file name (without `.md`) for a title.
///
/// Rules, in this order:
/// 1. `/`, `\`, `#` and control characters become `-` (they cannot appear in
///    a page title);
/// 2. leading and trailing whitespace and `.` are trimmed;
/// 3. each remaining character is encoded: space → `-`, `-` → `%2D`,
///    `:` → `%3A`, `<` → `%3C`, `>` → `%3E`, `*` → `%2A`, `?` → `%3F`,
///    `|` → `%7C`, `"` → `%22` (uppercase hex); anything else is kept;
/// 4. when the encoded name is longer than 235 characters, the title is cut
///    (whole characters, then re-trimmed) until the encoded name fits.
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
        if enc.chars().count() <= MAX_ENCODED {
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
    out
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

/// Validate a caller-supplied output folder and return it resolved.
///
/// It must be absolute, hold no `..`, and (after resolving symlinks in the
/// part that already exists) sit inside one of `allowed` (the project roots
/// and Astral's exports folder). A symlink that leads out of them is refused.
///
/// # Errors
///
/// A message naming what is wrong and the allowed roots.
pub fn resolve_out_dir(raw: &str, allowed: &[PathBuf]) -> Result<PathBuf, String> {
    use std::path::Component;
    let p = Path::new(raw.trim());
    if !p.is_absolute() {
        return Err(format!("outDir must be an absolute path, got {raw:?}"));
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("outDir must not contain `..`".into());
    }
    // Canonicalise the deepest ancestor that exists (this follows symlinks), then
    // put the not-yet-created tail back.
    let mut tail: Vec<&std::ffi::OsStr> = Vec::new();
    let mut base = p;
    let canon = loop {
        match std::fs::canonicalize(base) {
            Ok(c) => break c,
            Err(_) => match (base.file_name(), base.parent()) {
                (Some(n), Some(parent)) => {
                    tail.push(n);
                    base = parent;
                }
                _ => return Err(format!("outDir {raw:?} cannot be resolved")),
            },
        }
    };
    let resolved = tail.iter().rev().fold(canon, |acc, n| acc.join(n));
    let ok = allowed
        .iter()
        .any(|a| std::fs::canonicalize(a).is_ok_and(|a| resolved.starts_with(a)));
    if !ok {
        return Err(format!(
            "outDir must be a project root or a folder inside one, or inside Astral's exports folder ({}); {raw:?} is neither (symlinks are followed)",
            if allowed.is_empty() { "no project is known".to_owned() } else { allowed.iter().map(|a| a.display().to_string()).collect::<Vec<_>>().join(", ") }
        ));
    }
    Ok(resolved)
}

struct Planned {
    page: Page,
    page_path: PathBuf,
    name: String,
    markdown: String,
    copies: Vec<(PathBuf, PathBuf)>,
}

/// Export `runs`, in order, as Azure DevOps Wiki pages under `out`.
///
/// Everything is checked first (every run has a guide, titles are unique in
/// the batch, no target exists unless `overwrite`, every screenshot is
/// readable) and only then written, so a refusal leaves `out` untouched.
///
/// # Errors
///
/// A run without a guide, a page title used twice, an existing file without
/// `overwrite`, a missing screenshot, or an I/O error.
pub fn export_azure_devops_wiki(
    runs: &[RunInput<'_>],
    wiki_path: Option<&str>,
    out: &Path,
    overwrite: bool,
) -> Result<Exported, String> {
    if runs.is_empty() {
        return Err("no runs to export".into());
    }
    let folders = wiki_folders(wiki_path)?;
    let mut page_dir = out.to_path_buf();
    let mut rel_dir = String::new();
    for f in &folders {
        page_dir.push(f);
        rel_dir.push_str(f);
        rel_dir.push('/');
    }
    let attach_dir = out.join(ATTACHMENTS);

    let mut planned: Vec<Planned> = Vec::new();
    for run in runs {
        let p = plan_run(run, &page_dir, &rel_dir, &attach_dir)?;
        if let Some(q) = planned
            .iter()
            .find(|q| q.name.eq_ignore_ascii_case(&p.name))
        {
            return Err(format!("runs {} and {} have the same page title {:?}: titles must be unique in a wiki folder (give each guide its own title)", q.page.run_id, run.id, p.page.title));
        }
        planned.push(p);
    }
    check_targets(&planned, overwrite)?;

    let io = |what: &str, path: &Path, e: std::io::Error| format!("{what} {}: {e}", path.display());
    std::fs::create_dir_all(&page_dir).map_err(|e| io("could not create", &page_dir, e))?;
    std::fs::create_dir_all(&attach_dir).map_err(|e| io("could not create", &attach_dir, e))?;
    let mut attachments = 0;
    for p in &planned {
        for (src, dst) in &p.copies {
            std::fs::copy(src, dst).map_err(|e| io("could not copy to", dst, e))?;
            attachments += 1;
        }
        std::fs::write(&p.page_path, p.markdown.as_bytes())
            .map_err(|e| io("could not write", &p.page_path, e))?;
    }
    let names: Vec<&str> = planned.iter().map(|p| p.name.as_str()).collect();
    write_order(&page_dir.join(ORDER), &names)
        .map_err(|e| format!("could not update {}: {e}", page_dir.join(ORDER).display()))?;
    Ok(Exported {
        pages: planned.into_iter().map(|p| p.page).collect(),
        attachments,
        order_file: format!("{rel_dir}{ORDER}"),
    })
}

/// One run's page: its name, rewritten Markdown and the screenshots to copy.
fn plan_run(
    run: &RunInput<'_>,
    page_dir: &Path,
    rel_dir: &str,
    attach_dir: &Path,
) -> Result<Planned, String> {
    if run.report.guide.is_none() {
        return Err(format!("run {} has no guide to export (it was not run in guide mode: astral.test(name, fn, {{guide: {{lang, title, intro}}}}))", run.id));
    }
    let title = crate::guide::title(run.report);
    let name = encode_title(&title)
        .or_else(|| encode_title(&run.report.name))
        .unwrap_or_else(|| "Guide".into());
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
        false,
    );
    let copies = used
        .into_inner()
        .into_iter()
        .map(|f| {
            (
                run.dir.join(&f),
                attach_dir.join(attachment_name(&slug, run.id, &f)),
            )
        })
        .collect();
    Ok(Planned {
        page: Page {
            run_id: run.id.to_owned(),
            title,
            file: format!("{rel_dir}{name}.md"),
        },
        page_path: page_dir.join(format!("{name}.md")),
        name,
        markdown,
        copies,
    })
}

/// Every source exists and, without `overwrite`, no target does.
fn check_targets(planned: &[Planned], overwrite: bool) -> Result<(), String> {
    let taken = |p: &Path| {
        format!(
            "{} already exists (pass overwrite: true to replace it)",
            p.display()
        )
    };
    for p in planned {
        if !overwrite && p.page_path.exists() {
            return Err(taken(&p.page_path));
        }
        for (src, dst) in &p.copies {
            if !src.is_file() {
                return Err(format!(
                    "run {}: the screenshot {} is missing",
                    p.page.run_id,
                    src.display()
                ));
            }
            if !overwrite && dst.exists() {
                return Err(taken(dst));
            }
        }
    }
    Ok(())
}

/// Append the page names missing from `.order`, keeping what is there.
fn write_order(order: &Path, names: &[&str]) -> std::io::Result<()> {
    let existing = match std::fs::read_to_string(order) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(e),
    };
    let mut text = existing.clone();
    let mut known: Vec<&str> = existing.lines().map(|l| l.trim_end_matches('\r')).collect();
    for name in names {
        if !known.contains(name) {
            if !text.is_empty() && !text.ends_with('\n') {
                text.push('\n');
            }
            let _ = writeln!(text, "{name}");
            known.push(name);
        }
    }
    if text == existing {
        return Ok(());
    }
    std::fs::write(order, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrun::{Action, Evidence, GuideInfo, Shot, Status, Step};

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
                if p.is_dir() {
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
            ("Cómo crear una cuenta", "Cómo-crear-una-cuenta"),
        ] {
            assert_eq!(encode_title(title).as_deref(), Some(want), "{title}");
        }
    }

    #[test]
    fn forbidden_characters_and_dots_are_sanitised() {
        // `/`, `\` and `#` become `-`, which is then encoded like any dash.
        assert_eq!(encode_title("a/b\\c#d").as_deref(), Some("a%2Db%2Dc%2Dd"));
        assert_eq!(encode_title("..hidden. ").as_deref(), Some("hidden"));
        assert_eq!(encode_title("v1.2").as_deref(), Some("v1.2"));
        assert_eq!(encode_title(" . "), None);
        let long = "ñ-".repeat(300);
        let enc = encode_title(&long).unwrap();
        assert!(
            enc.chars().count() <= 235 && !enc.ends_with('.'),
            "{}",
            enc.len()
        );
        // Cutting never splits an escape: it only ever removes whole input characters.
        assert!(enc.matches('%').count() * 3 <= enc.len());
        assert!(wiki_folders(Some("..")).is_err());
        assert_eq!(
            wiki_folders(Some(" Guides / On-boarding //")).unwrap(),
            ["Guides", "On%2Dboarding"]
        );
    }

    #[test]
    fn writes_pages_attachments_and_order_with_rewritten_links() {
        let t = tempfile::tempdir().unwrap();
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
        let (d1, d2) = (folder(t.path(), &r1.id), folder(t.path(), &r2.id));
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
        let f = files(&out);
        // Same original file names in two runs never collide.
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
        assert_eq!(
            std::fs::read_to_string(out.join("Guides/Onboarding/.order")).unwrap(),
            "First%3A-guide\nSecond\n"
        );
        assert!(!out.join("Guides.md").exists(), "no parent page file");
        let page =
            std::fs::read_to_string(out.join("Guides/Onboarding/First%3A-guide.md")).unwrap();
        assert!(page.starts_with("# First: guide"), "{page}");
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
    fn order_keeps_existing_lines_and_never_duplicates() {
        let t = tempfile::tempdir().unwrap();
        let r = run("20261104-153012-a", Some("Second"), &[], true);
        let d = folder(t.path(), &r.id);
        let out = t.path().join("w");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(out.join(".order"), "Zed\nSecond\nAlpha").unwrap();
        let runs = [RunInput {
            id: &r.id,
            dir: &d,
            report: &r,
        }];
        export_azure_devops_wiki(&runs, None, &out, false).unwrap();
        assert_eq!(
            std::fs::read_to_string(out.join(".order")).unwrap(),
            "Zed\nSecond\nAlpha"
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
        let (r1, r2) = (
            run(
                "20261104-153012-a",
                Some("One"),
                &["01-step1-click.png"],
                true,
            ),
            run(
                "20261104-153013-b",
                Some("Two"),
                &["01-step1-click.png"],
                true,
            ),
        );
        let (d1, d2) = (folder(t.path(), &r1.id), folder(t.path(), &r2.id));
        let out = t.path().join("wiki");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::write(out.join("Two.md"), "mine").unwrap();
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
        assert!(e.contains("Two.md") && e.contains("overwrite"), "{e}");
        assert_eq!(files(&out), ["Two.md"], "nothing else was written");
        assert_eq!(std::fs::read_to_string(out.join("Two.md")).unwrap(), "mine");
        // A taken attachment is refused too.
        std::fs::remove_file(out.join("Two.md")).unwrap();
        export_azure_devops_wiki(&runs[..1], None, &out, false).unwrap();
        let before = files(&out);
        let e = export_azure_devops_wiki(&runs[..1], None, &out, false).unwrap_err();
        assert!(e.contains("One.md"), "{e}");
        assert_eq!(files(&out), before);
        // With overwrite it replaces.
        export_azure_devops_wiki(&runs[..1], None, &out, true).unwrap();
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
            err.contains("20261104-153099-nog") && err.contains("no guide"),
            "{err}"
        );
        assert!(!out.exists());
        let twin = run("20261104-153013-b", Some("one"), &[], true);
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
        assert!(err.contains("same page title"), "{err}");
        assert!(!out.exists());
        assert!(export_azure_devops_wiki(&[], None, &out, false).is_err());
    }

    #[test]
    fn out_dir_rules() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let proj = root.join("proj");
        std::fs::create_dir_all(proj.join("docs")).unwrap();
        let allowed = [proj.clone()];
        let ok = |p: &Path| resolve_out_dir(&p.to_string_lossy(), &allowed);
        assert_eq!(ok(&proj).unwrap(), proj);
        assert_eq!(
            ok(&proj.join("docs/new/deeper")).unwrap(),
            proj.join("docs/new/deeper")
        );
        assert!(resolve_out_dir("wiki", &allowed)
            .unwrap_err()
            .contains("absolute"));
        assert!(
            resolve_out_dir(&format!("{}/docs/../../x", proj.display()), &allowed)
                .unwrap_err()
                .contains("..")
        );
        assert!(ok(&root.join("elsewhere")).unwrap_err().contains("neither"));
        assert!(
            ok(&root).is_err(),
            "the parent of a project is not the project"
        );
        assert!(
            ok(&root.join("proj-evil")).is_err(),
            "prefix of a sibling name"
        );
        assert!(resolve_out_dir(&proj.to_string_lossy(), &[])
            .unwrap_err()
            .contains("no project is known"));
    }

    #[cfg(unix)]
    #[test]
    fn out_dir_refuses_a_symlink_that_leaves_the_project() {
        let t = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(t.path()).unwrap();
        let (proj, outside) = (root.join("proj"), root.join("outside"));
        std::fs::create_dir_all(&proj).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, proj.join("link")).unwrap();
        std::os::unix::fs::symlink(&proj, root.join("inside")).unwrap();
        let allowed = [proj.clone()];
        assert!(resolve_out_dir(&proj.join("link/wiki").to_string_lossy(), &allowed).is_err());
        assert!(resolve_out_dir(&proj.join("link").to_string_lossy(), &allowed).is_err());
        // A symlink to somewhere inside the project is fine and is resolved.
        assert_eq!(
            resolve_out_dir(&root.join("inside/wiki").to_string_lossy(), &allowed).unwrap(),
            proj.join("wiki")
        );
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
}
