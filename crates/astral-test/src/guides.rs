//! `--guide-export`: after the run, every test that produced a guide is
//! written by `astral_mcp::guide_export`, the module behind the `guide_export`
//! MCP tool: as an Azure DevOps Wiki folder, or all of them as one `docx` or
//! one self-contained `html` file.

use std::path::{Path, PathBuf};

use astral_mcp::guide_export::{self, ErrorKind, ExportError, Exported, ExportedDoc, RunInput};
use astral_mcp::testrun::{Report, Status};

use crate::cli::{GuideExportFormat, RunArgs};
use crate::events::{RunError, RunErrorKind};
use crate::Exit;

/// What the export did, for the console.
#[derive(Debug, Default)]
pub struct Outcome {
    pub exported: Option<Exported>,
    /// The `docx` or `html` file, for those formats.
    pub document: Option<ExportedDoc>,
    /// One line per run left out or worth a second look.
    pub notes: Vec<String>,
}

/// Where and how to export, from the command line.
#[derive(Debug, Clone)]
pub struct Options {
    pub format: GuideExportFormat,
    pub dir: PathBuf,
    pub wiki_path: Option<String>,
    /// `docx` and `html`: the document's title.
    pub title: Option<String>,
    pub overwrite: bool,
}

impl Options {
    /// `None` when `--guide-export` was not given.
    #[must_use]
    pub fn from_args(args: &RunArgs, absolute: impl Fn(&Path) -> PathBuf) -> Option<Self> {
        Some(Self {
            format: args.guide_export?,
            dir: absolute(args.guide_export_dir.as_deref()?),
            wiki_path: args.guide_wiki_path.clone(),
            title: args.guide_export_title.clone(),
            overwrite: args.guide_export_overwrite,
        })
    }
}

/// A run folder of the run, with what made it.
#[derive(Debug, Clone)]
pub struct RunDir {
    pub test_id: String,
    pub viewport: Option<String>,
    /// The `--lang` language of the run.
    pub lang: Option<String>,
    pub dir: PathBuf,
}

impl Options {
    /// The same export into `<dir>/<lang>/` (one folder per language when a
    /// run has several).
    #[must_use]
    pub fn in_lang_folder(&self, lang: &str) -> Self {
        Self { dir: self.dir.join(lang), ..self.clone() }
    }
}

/// The runs split by language, in the order each language first ran.
#[must_use]
pub fn by_language(runs: Vec<RunDir>) -> Vec<(Option<String>, Vec<RunDir>)> {
    let mut out: Vec<(Option<String>, Vec<RunDir>)> = Vec::new();
    for r in runs {
        match out.iter_mut().find(|(l, _)| *l == r.lang) {
            Some((_, v)) => v.push(r),
            None => out.push((r.lang.clone(), vec![r])),
        }
    }
    out
}

/// The folders to export, in run order: the first viewport run of each test
/// (a test with several viewports gives guides with the same title). A note
/// for every viewport run left out.
#[must_use]
pub fn first_viewport(runs: Vec<RunDir>) -> (Vec<PathBuf>, Vec<String>) {
    let mut seen: Vec<String> = Vec::new();
    let (mut dirs, mut notes) = (Vec::new(), Vec::new());
    for r in runs {
        if seen.contains(&r.test_id) {
            notes.push(format!(
                "skipped {}: only the first viewport of {} is exported",
                r.dir.display(),
                r.test_id
            ));
        } else {
            seen.push(r.test_id);
            dirs.push(r.dir);
        }
    }
    (dirs, notes)
}

/// The `run_end.error` for a failed export and the exit code it asks for. An
/// error already there is kept and the export's is appended to its message.
///
/// A refused target (a file that exists, a symlink, a reserved name) is a
/// usage problem, exit 2; failing to read or write is a run failure, exit 1.
/// Only an existing file earns the `--guide-export-overwrite` hint.
#[must_use]
pub fn run_error(prev: Option<RunError>, e: &ExportError, dir: &Path) -> (RunError, Exit) {
    let message = format!("guide export to {} failed: {}", dir.display(), e.message);
    let hint = (e.kind == ErrorKind::Conflict).then(|| "pass --guide-export-overwrite to replace the existing files, or use another --guide-export-dir; nothing was written".to_owned());
    let code = if e.kind == ErrorKind::Io {
        Exit::Failure
    } else {
        Exit::Usage
    };
    let err = match prev {
        Some(p) => RunError {
            kind: p.kind,
            message: format!("{}; {message}", p.message),
            hint: p.hint.or(hint),
        },
        None => RunError {
            kind: RunErrorKind::Export,
            message,
            hint,
        },
    };
    (err, code)
}

/// Export the runs in `dirs` (their run folders, in run order).
///
/// Runs without a guide are skipped and noted; nothing to export is not an
/// error.
///
/// # Errors
///
/// A run folder whose `report.json` cannot be read, or the export itself (an
/// existing file without `--guide-export-overwrite`, a repeated page title, I/O).
pub fn export(dirs: &[PathBuf], opts: &Options) -> Result<Outcome, ExportError> {
    let mut loaded: Vec<(Report, &PathBuf)> = Vec::new();
    let mut out = Outcome::default();
    for dir in dirs {
        let io = |what: &str, e: &dyn std::fmt::Display| {
            ExportError::new(
                ErrorKind::Io,
                format!(
                    "could not {what} {}: {e}",
                    dir.join("report.json").display()
                ),
            )
        };
        let raw = std::fs::read(dir.join("report.json")).map_err(|e| io("read", &e))?;
        let report: Report = serde_json::from_slice(&raw).map_err(|e| io("parse", &e))?;
        if report.guide.is_none() {
            out.notes.push(format!(
                "skipped {} (no guide: the test does not use astral.test(..., {{guide}}))",
                dir.display()
            ));
            continue;
        }
        if report.status != Status::Passed {
            out.notes.push(format!(
                "{} did not pass: its guide starts with a warning, do not publish it as it is",
                dir.display()
            ));
        }
        loaded.push((report, dir));
    }
    if loaded.is_empty() {
        out.notes
            .push("no run produced a guide: nothing was exported".into());
        return Ok(out);
    }
    let runs: Vec<RunInput<'_>> = loaded
        .iter()
        .map(|(r, d)| RunInput {
            id: &r.id,
            dir: d,
            report: r,
        })
        .collect();
    match opts.format {
        GuideExportFormat::AzureDevopsWiki => {
            out.exported = Some(guide_export::export_azure_devops_wiki(
                &runs,
                opts.wiki_path.as_deref(),
                &opts.dir,
                opts.overwrite,
            )?);
        }
        GuideExportFormat::Docx | GuideExportFormat::Html => {
            // A folder of one's own may hold an index.html or Requirements.docx:
            // only a file this export wrote is ever replaced.
            out.document = Some(guide_export::export_document(
                opts.format.as_str(),
                &runs,
                opts.title.as_deref(),
                &opts.dir,
                opts.overwrite,
            )?);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::testrun::GuideInfo;

    fn run_dir(root: &Path, name: &str, id: &str, guide: Option<&str>) -> PathBuf {
        let d = root.join(name);
        std::fs::create_dir_all(&d).unwrap();
        let mut r = Report::new(id.into(), "Home".into(), 0, "t".into());
        r.status = Status::Passed;
        r.guide = guide.map(|t| GuideInfo {
            md: "guide.md".into(),
            html: "guide.html".into(),
            lang: "en".into(),
            title: Some(t.into()),
            ..GuideInfo::default()
        });
        std::fs::write(d.join("report.json"), serde_json::to_vec(&r).unwrap()).unwrap();
        d
    }

    fn opts(dir: PathBuf, overwrite: bool) -> Options {
        Options {
            format: GuideExportFormat::AzureDevopsWiki,
            dir,
            wiki_path: Some("Guides".into()),
            title: None,
            overwrite,
        }
    }

    #[test]
    fn exports_guide_runs_in_order_and_skips_the_others() {
        let t = tempfile::tempdir().unwrap();
        let dirs = [
            run_dir(t.path(), "b", "20261104-153012-b", Some("Second")),
            run_dir(t.path(), "plain", "20261104-153013-p", None),
            run_dir(t.path(), "a", "20261104-153014-a", Some("First")),
        ];
        let wiki = t.path().join("wiki");
        let o = export(&dirs, &opts(wiki.clone(), false)).unwrap();
        let e = o.exported.unwrap();
        assert_eq!(
            e.pages.iter().map(|p| p.file.as_str()).collect::<Vec<_>>(),
            ["Guides/Second.md", "Guides/First.md"]
        );
        assert!(
            o.notes.len() == 1 && o.notes[0].contains("skipped") && o.notes[0].contains("plain"),
            "{:?}",
            o.notes
        );
        assert_eq!(
            std::fs::read_to_string(wiki.join("Guides/.order")).unwrap(),
            "Second\nFirst\n"
        );
        // A second export without overwrite names the file and fails.
        let err = export(&dirs, &opts(wiki, false)).unwrap_err();
        assert!(
            err.kind == ErrorKind::Conflict
                && err.message.contains("Second.md")
                && err.message.contains("already exists"),
            "{err}"
        );
    }

    #[test]
    fn only_the_first_viewport_of_a_test_is_exported() {
        let r = |t: &str, v: Option<&str>| RunDir {
            test_id: t.into(),
            viewport: v.map(str::to_owned),
            lang: None,
            dir: PathBuf::from(format!("/out/{t}@{}", v.unwrap_or("-"))),
        };
        let (dirs, notes) = first_viewport(vec![
            r("a", Some("mobile")),
            r("a", Some("desktop")),
            r("b", None),
            r("a", Some("tablet")),
        ]);
        assert_eq!(
            dirs,
            [PathBuf::from("/out/a@mobile"), PathBuf::from("/out/b@-")]
        );
        assert_eq!(notes.len(), 2);
        assert!(
            notes[0].contains("a@desktop")
                && notes[0].contains("first viewport")
                && notes[1].contains("a@tablet"),
            "{notes:?}"
        );
    }

    #[test]
    fn runs_are_split_by_language_in_first_seen_order_and_a_language_has_its_own_folder() {
        let r = |t: &str, l: Option<&str>| RunDir { test_id: t.into(), viewport: None, lang: l.map(str::to_owned), dir: PathBuf::from(format!("/out/{}/{t}", l.unwrap_or("-"))) };
        let g = by_language(vec![r("a", Some("en")), r("a", Some("pl")), r("b", Some("en")), r("b", Some("pl"))]);
        assert_eq!(g.iter().map(|(l, v)| (l.as_deref(), v.len())).collect::<Vec<_>>(), [(Some("en"), 2), (Some("pl"), 2)]);
        // The same test in two languages is two exports, not a "repeated viewport".
        let (dirs, notes) = first_viewport(g.into_iter().next().unwrap().1);
        assert_eq!((dirs.len(), notes.len()), (2, 0));
        let o = opts(PathBuf::from("/wiki"), false).in_lang_folder("pl");
        assert_eq!(o.dir, PathBuf::from("/wiki").join("pl"));
        assert!(o.wiki_path.as_deref() == Some("Guides") && !o.overwrite);
        assert_eq!(by_language(vec![r("a", None)]).len(), 1);
    }

    #[test]
    fn export_errors_reach_run_end_and_pick_their_exit_code() {
        let dir = Path::new("/w");
        let e = |kind, m: &str| ExportError::new(kind, m);
        let (err, code) = run_error(None, &e(ErrorKind::Conflict, "/w/A.md already exists"), dir);
        assert_eq!((code, err.kind), (Exit::Usage, RunErrorKind::Export));
        assert!(err
            .hint
            .as_deref()
            .unwrap()
            .contains("--guide-export-overwrite"));
        let (err, code) = run_error(None, &e(ErrorKind::Invalid, "/w/.order is a symlink"), dir);
        assert_eq!(code, Exit::Usage);
        assert!(
            err.hint.is_none(),
            "no overwrite hint for a refusal that overwrite does not fix"
        );
        let (err, code) = run_error(None, &e(ErrorKind::Io, "disk full"), dir);
        assert_eq!(code, Exit::Failure);
        assert!(err.hint.is_none());
        // Another error is kept and the export's is appended.
        let prev = RunError {
            kind: RunErrorKind::Usage,
            message: "junit failed".into(),
            hint: None,
        };
        let (err, _) = run_error(Some(prev), &e(ErrorKind::Io, "disk full"), dir);
        assert!(
            err.message
                .starts_with("junit failed; guide export to /w failed: disk full"),
            "{}",
            err.message
        );
        assert_eq!(err.kind, RunErrorKind::Usage);
    }

    #[test]
    fn no_guides_is_a_note_not_an_error() {
        let t = tempfile::tempdir().unwrap();
        let dirs = [run_dir(t.path(), "plain", "20261104-153013-p", None)];
        let wiki = t.path().join("wiki");
        let o = export(&dirs, &opts(wiki.clone(), false)).unwrap();
        assert!(o.exported.is_none() && o.notes.iter().any(|n| n.contains("nothing was exported")));
        assert!(!wiki.exists());
    }

    #[test]
    fn docx_and_html_write_one_file_for_all_the_guides() {
        let t = tempfile::tempdir().unwrap();
        let dirs = [
            run_dir(t.path(), "b", "20261104-153012-b", Some("Second")),
            run_dir(t.path(), "plain", "20261104-153013-p", None),
            run_dir(t.path(), "a", "20261104-153014-a", Some("First")),
        ];
        for (format, ext) in [(GuideExportFormat::Docx, "docx"), (GuideExportFormat::Html, "html")] {
            let out = t.path().join(ext);
            let o = Options { format, dir: out.clone(), wiki_path: None, title: Some("Both: guides".into()), overwrite: false };
            let got = export(&dirs, &o).unwrap();
            assert!(got.exported.is_none());
            let d = got.document.unwrap();
            assert_eq!((d.file.as_str(), d.pages), (format!("Both%3A-guides.{ext}").as_str(), 2));
            assert_eq!(std::fs::read_dir(&out).unwrap().count(), 1);
            assert!(got.notes.iter().any(|n| n.contains("skipped") && n.contains("plain")));
            // Again without overwrite: the file is named and nothing changes.
            let e = export(&dirs, &o).unwrap_err();
            assert!(e.kind == ErrorKind::Conflict && e.message.contains(&format!(".{ext}")), "{e}");
            let (_, code) = run_error(None, &e, &out);
            assert_eq!(code, Exit::Usage);
            let again = export(&dirs, &Options { overwrite: true, ..o }).unwrap();
            assert_eq!(again.document.unwrap().replaced.len(), 1);
        }
    }

    #[test]
    fn a_file_of_your_own_is_never_replaced_even_with_overwrite() {
        let t = tempfile::tempdir().unwrap();
        let dirs = [run_dir(t.path(), "a", "20261104-153014-a", Some("First"))];
        for (format, ext, own) in [(GuideExportFormat::Docx, "docx", "Requirements"), (GuideExportFormat::Html, "html", "index")] {
            let out = t.path().join(ext);
            std::fs::create_dir_all(&out).unwrap();
            std::fs::write(out.join(format!("{own}.{ext}")), "mine").unwrap();
            let o = Options { format, dir: out.clone(), wiki_path: None, title: Some(own.into()), overwrite: true };
            let e = export(&dirs, &o).unwrap_err();
            assert_eq!(e.kind, ErrorKind::Invalid, "{e}");
            assert!(e.message.contains("not written by guide_export"), "{e}");
            let (err, code) = run_error(None, &e, &out);
            assert_eq!(code, Exit::Usage);
            assert!(err.hint.is_none(), "overwrite would not help, so no hint");
            assert_eq!(std::fs::read_to_string(out.join(format!("{own}.{ext}"))).unwrap(), "mine");
        }
    }
}
