//! `--guide-export`: after the run, every test that produced a guide is
//! written as an Azure DevOps Wiki folder by `astral_mcp::guide_export`, the
//! module behind the `guide_export` MCP tool.

use std::path::{Path, PathBuf};

use astral_mcp::guide_export::{self, Exported, RunInput};
use astral_mcp::testrun::{Report, Status};

use crate::cli::{GuideExportFormat, RunArgs};

/// What the export did, for the console.
#[derive(Debug, Default)]
pub struct Outcome {
    pub exported: Option<Exported>,
    /// One line per run left out or worth a second look.
    pub notes: Vec<String>,
}

/// Where and how to export, from the command line.
#[derive(Debug, Clone)]
pub struct Options {
    pub format: GuideExportFormat,
    pub dir: PathBuf,
    pub wiki_path: Option<String>,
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
            overwrite: args.guide_export_overwrite,
        })
    }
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
pub fn export(dirs: &[PathBuf], opts: &Options) -> Result<Outcome, String> {
    let mut loaded: Vec<(Report, &PathBuf)> = Vec::new();
    let mut out = Outcome::default();
    for dir in dirs {
        let raw = std::fs::read(dir.join("report.json"))
            .map_err(|e| format!("could not read {}: {e}", dir.join("report.json").display()))?;
        let report: Report = serde_json::from_slice(&raw)
            .map_err(|e| format!("could not parse {}: {e}", dir.join("report.json").display()))?;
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
    out.exported = Some(match opts.format {
        GuideExportFormat::AzureDevopsWiki => guide_export::export_azure_devops_wiki(
            &runs,
            opts.wiki_path.as_deref(),
            &opts.dir,
            opts.overwrite,
        )?,
    });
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
            intro: None,
        });
        std::fs::write(d.join("report.json"), serde_json::to_vec(&r).unwrap()).unwrap();
        d
    }

    fn opts(dir: PathBuf, overwrite: bool) -> Options {
        Options {
            format: GuideExportFormat::AzureDevopsWiki,
            dir,
            wiki_path: Some("Guides".into()),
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
            err.contains("Second.md") && err.contains("already exists"),
            "{err}"
        );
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
}
