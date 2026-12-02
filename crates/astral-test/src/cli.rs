//! The command line.
//!
//! ```text
//! astral-test run [PATH=.] [--env NAME] [--test ID]... [--collection ID]
//!                 [--engine lite|cdp] [--cdp-url ws://…] [--reporter pretty|json|junit]...
//!                 [--out DIR] [--timeout-ms N] [--bail] [--record off|steps|actions|video]
//!                 [--lang en,pl]
//!                 [--guide-export azure-devops-wiki --guide-export-dir DIR
//!                  [--guide-wiki-path PATH] [--guide-export-title TITLE]
//!                  [--guide-export-overwrite]]
//! astral-test list [PATH=.] [--json]
//! astral-test doctor [PATH=.] [--engine lite|cdp] [--cdp-url ws://…] [--probe] [--json]
//! ```
//!
//! Parsing errors exit 2 (as every usage error), `--help`/`--version` 0.

use std::path::PathBuf;

use clap::{Args, Parser, Subcommand, ValueEnum};

use crate::Fatal;

/// Default and bounds of `--timeout-ms` (one test, end to end).
pub const DEFAULT_TIMEOUT_MS: u64 = astral_mcp::savedexec::RUN_TIMEOUT_MS;
pub const MIN_TIMEOUT_MS: u64 = 5_000;
pub const MAX_TIMEOUT_MS: u64 = astral_mcp::savedexec::MAX_RUN_TIMEOUT_MS;
/// Where artifacts go when `--out` is not given (relative to the working
/// directory).
pub const DEFAULT_OUT: &str = "astral-test-results";

#[derive(Debug, Parser)]
#[command(
    name = "astral-test",
    version,
    about = "Run Astral's saved tests (.astral/tests/*.astral.js) headless, for CI and coding agents",
    long_about = "Run Astral's saved tests (.astral/tests/*.astral.js) headless, without the Astral app.\n\n\
Engines: lite (Lightpanda, if installed: no rendering, DOM snapshots instead of screenshots) or cdp \
(a Chrome/Chromium/Edge already installed, launched headless, or any DevTools endpoint with --cdp-url). \
No browser is ever downloaded.\n\n\
Exit codes: 0 all passed, 1 a test failed (or a guide export could not be written), 2 usage or config error (or a refused guide export target), 3 engine error.\n\n\
For agents: --reporter json prints NDJSON events (run_start, test_start, step_start, step_end, test_end, run_end) on stdout; \
a failed test_end carries the step, expected vs actual, the URL, a DOM excerpt and console errors."
)]
pub struct Cli {
    #[command(subcommand)]
    pub command: Command,
}

// Built once from argv; boxing RunArgs would only add noise. PathBuf is larger
// on Windows, which is where clippy flags the size difference.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Subcommand)]
pub enum Command {
    /// Run saved tests.
    Run(RunArgs),
    /// List the project's saved tests.
    List(ListArgs),
    /// Check the project, its config and credentials, and which engines are available.
    Doctor(DoctorArgs),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum EngineKind {
    /// Lightpanda over CDP: fast, no rendering (DOM snapshots, no screenshots).
    Lite,
    /// Chrome / Chromium / Edge over CDP: full fidelity and screenshots.
    Cdp,
}

impl EngineKind {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Lite => "lite",
            Self::Cdp => "cdp",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, ValueEnum)]
pub enum ReporterKind {
    /// Human-readable, colored on a terminal (default).
    Pretty,
    /// NDJSON events on stdout, one per line.
    Json,
    /// junit.xml in --out.
    Junit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum RecordArg {
    Off,
    Steps,
    Actions,
    Video,
}

impl RecordArg {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Steps => "steps",
            Self::Actions => "actions",
            Self::Video => "video",
        }
    }
}

/// Where `--guide-export` writes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum GuideExportFormat {
    /// An Azure DevOps Wiki (git-backed `<project>.wiki`) folder: pages, `.attachments/`, `.order`.
    #[value(name = "azure-devops-wiki")]
    AzureDevopsWiki,
    /// One Word document with the screenshots embedded (for SharePoint, OneDrive, Teams).
    #[value(name = "docx")]
    Docx,
    /// One self-contained HTML page to copy into Microsoft Loop, Notion or Confluence.
    #[value(name = "html")]
    Html,
}

impl GuideExportFormat {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::AzureDevopsWiki => astral_mcp::guide_export::AZURE_DEVOPS_WIKI,
            Self::Docx => astral_mcp::guide_export::DOCX,
            Self::Html => astral_mcp::guide_export::HTML,
        }
    }
}

#[derive(Debug, Clone, Args)]
#[allow(clippy::struct_excessive_bools)] // one switch per command-line flag
pub struct RunArgs {
    /// The project folder (or any folder inside it): the nearest one holding .astral/.
    #[arg(default_value = ".")]
    pub path: PathBuf,
    /// An env of .astral/config.json (default: each test's own, else defaultEnv).
    #[arg(long, value_name = "NAME")]
    pub env: Option<String>,
    /// Run only this test id (repeatable).
    #[arg(long = "test", value_name = "ID")]
    pub tests: Vec<String>,
    /// Run the tests of this collection of .astral/config.json.
    #[arg(long, value_name = "ID", conflicts_with = "tests")]
    pub collection: Option<String>,
    /// lite (Lightpanda) or cdp (Chrome/Chromium/Edge). Default: lite if installed, else cdp.
    #[arg(long, value_enum)]
    pub engine: Option<EngineKind>,
    /// A DevTools endpoint to use instead of launching a browser: ws://host:port/devtools/browser/… or http://host:port.
    #[arg(long, value_name = "URL")]
    pub cdp_url: Option<String>,
    /// pretty (default), json (NDJSON on stdout) and/or junit (junit.xml in --out). Repeatable.
    #[arg(long = "reporter", value_enum, value_name = "KIND")]
    pub reporters: Vec<ReporterKind>,
    /// Artifacts folder: <out>/<testId>/report.json, report.html, screenshots or DOM snapshots; junit.xml.
    #[arg(long, value_name = "DIR", default_value = DEFAULT_OUT)]
    pub out: PathBuf,
    /// Time limit of each test, end to end.
    #[arg(long, value_name = "MS", default_value_t = DEFAULT_TIMEOUT_MS)]
    pub timeout_ms: u64,
    /// Stop at the first failing test (the rest are reported skipped).
    #[arg(long)]
    pub bail: bool,
    /// Let tests call astral.fetch (requests with the page's session, any method, POST and DELETE included). Off by default: without this flag astral.fetch fails as a tool that is turned off.
    #[arg(long)]
    pub allow_fetch: bool,
    /// Let tests call astral.upload (put files of the project folder into a page's file input: no hidden files, nothing .gitignore matches, 25 MB a file). Off by default: without this flag astral.upload fails as a tool that is turned off.
    #[arg(long)]
    pub allow_upload: bool,
    /// Let tests call astral.streams.send (send a message on a WebSocket the page opened, as if the page sent it; every message is marked initiator agent in the message list and the report). Off by default: without this flag astral.streams.send fails as a tool that is turned off.
    #[arg(long)]
    pub allow_stream_send: bool,
    /// Evidence recorded per test, over each test's own setting.
    #[arg(long, value_enum)]
    pub record: Option<RecordArg>,
    /// Guide language (en, es, pl), repeatable or comma-separated: every test runs once per language with no model, its guide in that language (captions and labels, plus the texts of <test-id>.guide.json next to the test), and the browser's locale set to it when the engine can. With more than one, the artifacts and the guide export go to <dir>/<lang>/. With --record video, a guide run also gets subtitles.vtt, subtitles.srt and, if ffmpeg is on PATH, guide.mp4.
    #[arg(long = "lang", value_name = "CODE", value_delimiter = ',')]
    pub langs: Vec<String>,
    /// After the run, export every test that produced a guide (astral.test with `guide`) in this format; needs --guide-export-dir. Tests without a guide are skipped.
    #[arg(long, value_enum, value_name = "FORMAT", requires = "guide_export_dir")]
    pub guide_export: Option<GuideExportFormat>,
    /// Folder the guide export is written into (the root of the wiki repo checkout, or the folder that gets the one docx or html file). Required with --guide-export.
    #[arg(long, value_name = "DIR", requires = "guide_export")]
    pub guide_export_dir: Option<PathBuf>,
    /// azure-devops-wiki only: parent page titles the pages go under, /-separated, e.g. "Guides/Onboarding" (no parent page file is written).
    #[arg(long, value_name = "PATH", requires = "guide_export")]
    pub guide_wiki_path: Option<String>,
    /// docx and html only: the document's title and file name (default: the guide's title when one test is exported, else "Guides").
    #[arg(long, value_name = "TITLE", requires = "guide_export")]
    pub guide_export_title: Option<String>,
    /// Replace files that already exist in --guide-export-dir (default: refuse and write nothing).
    #[arg(long, requires = "guide_export")]
    pub guide_export_overwrite: bool,
}

#[derive(Debug, Clone, Args)]
pub struct ListArgs {
    #[arg(default_value = ".")]
    pub path: PathBuf,
    /// One JSON document on stdout instead of a table.
    #[arg(long)]
    pub json: bool,
}

#[derive(Debug, Clone, Args)]
pub struct DoctorArgs {
    #[arg(default_value = ".")]
    pub path: PathBuf,
    #[arg(long, value_enum)]
    pub engine: Option<EngineKind>,
    #[arg(long, value_name = "URL")]
    pub cdp_url: Option<String>,
    /// Also start the engine and check every DevTools capability a replay uses, against a local page.
    #[arg(long)]
    pub probe: bool,
    /// One JSON document on stdout.
    #[arg(long)]
    pub json: bool,
}

/// What `--cdp-url` points at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CdpTarget {
    /// A browser WebSocket endpoint.
    Ws(url::Url),
    /// An HTTP DevTools endpoint: `/json/version` names the WebSocket.
    Http(url::Url),
}

/// Validate `--cdp-url`.
///
/// # Errors
///
/// Not a URL, or not `ws://` / `http://` (TLS endpoints are not supported).
pub fn parse_cdp_url(s: &str) -> Result<CdpTarget, Fatal> {
    let u = url::Url::parse(s.trim()).map_err(|e| Fatal::usage(format!("--cdp-url {s:?} is not a URL: {e}")))?;
    if u.host_str().is_none() {
        return Err(Fatal::usage(format!("--cdp-url {s:?} has no host")));
    }
    match u.scheme() {
        "ws" => Ok(CdpTarget::Ws(u)),
        "http" => Ok(CdpTarget::Http(u)),
        "wss" | "https" => Err(Fatal::usage(format!("--cdp-url {s:?}: TLS endpoints are not supported; use ws:// or http:// (e.g. through an SSH tunnel)"))),
        other => Err(Fatal::usage(format!("--cdp-url {s:?}: scheme {other:?} is not ws or http"))),
    }
}

impl RunArgs {
    /// Checks clap cannot express.
    ///
    /// # Errors
    ///
    /// A usage error (exit 2).
    pub fn validate(&self) -> Result<(), Fatal> {
        if !(MIN_TIMEOUT_MS..=MAX_TIMEOUT_MS).contains(&self.timeout_ms) {
            return Err(Fatal::usage(format!("--timeout-ms must be between {MIN_TIMEOUT_MS} and {MAX_TIMEOUT_MS}")));
        }
        if let Some(u) = &self.cdp_url {
            parse_cdp_url(u)?;
            if self.engine == Some(EngineKind::Lite) {
                return Err(Fatal::usage("--cdp-url drives an existing browser: it goes with --engine cdp, not lite"));
            }
        }
        if let Some(p) = &self.guide_wiki_path {
            astral_mcp::guide_export::wiki_folders(Some(p)).map_err(|e| Fatal::usage(format!("--guide-wiki-path: {e}")))?;
        }
        if let (Some(GuideExportFormat::Docx | GuideExportFormat::Html), Some(t)) = (self.guide_export, &self.guide_export_title) {
            astral_mcp::guide_export::check_document_title(t).map_err(|e| Fatal::usage(format!("--guide-export-title: {e}")))?;
        }
        match self.guide_export {
            Some(GuideExportFormat::AzureDevopsWiki) if self.guide_export_title.is_some() => {
                return Err(Fatal::usage("--guide-export-title goes with --guide-export docx or html (a wiki page is named by its guide's title)"));
            }
            Some(GuideExportFormat::Docx | GuideExportFormat::Html) if self.guide_wiki_path.is_some() => {
                return Err(Fatal::usage("--guide-wiki-path goes with --guide-export azure-devops-wiki, not docx or html"));
            }
            _ => {}
        }
        self.languages()?;
        for t in &self.tests {
            if !astral_mcp::saved::valid_id(t) {
                return Err(Fatal::usage(format!("--test {t:?} is not a test id (lower-case letters, digits and -; see astral-test list)")));
            }
        }
        Ok(())
    }

    /// The `--lang` languages, in order and without repeats; empty when none was given.
    ///
    /// # Errors
    ///
    /// A code the guide does not support (exit 2): a typo is never English.
    pub fn languages(&self) -> Result<Vec<astral_mcp::guide::Lang>, Fatal> {
        let items: Vec<&str> = self.langs.iter().map(String::as_str).collect();
        astral_mcp::guide_i18n::parse_langs(&items).map_err(|e| Fatal::usage(format!("--lang: {e}")))
    }

    /// The reporters asked for, without duplicates; `pretty` when none.
    #[must_use]
    pub fn reporters(&self) -> Vec<ReporterKind> {
        let mut out: Vec<ReporterKind> = Vec::new();
        for r in &self.reporters {
            if !out.contains(r) {
                out.push(*r);
            }
        }
        if out.is_empty() {
            out.push(ReporterKind::Pretty);
        }
        out
    }
}

/// Did the raw arguments ask for the JSON reporter? Used to report a
/// command line that does not parse as a `run_end` event too.
#[must_use]
pub fn wants_json(args: &[String]) -> bool {
    args.windows(2).any(|w| w[0] == "--reporter" && w[1] == "json") || args.iter().any(|a| a == "--reporter=json")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Cli, clap::Error> {
        Cli::try_parse_from(std::iter::once("astral-test").chain(args.iter().copied()))
    }

    fn run(args: &[&str]) -> RunArgs {
        match parse(args).unwrap().command {
            Command::Run(r) => r,
            other => panic!("not run: {other:?}"),
        }
    }

    #[test]
    fn allow_fetch_is_off_unless_the_flag_is_given() {
        assert!(!run(&["run"]).allow_fetch);
        assert!(run(&["run", "--allow-fetch"]).allow_fetch);
    }

    #[test]
    fn allow_stream_send_is_off_unless_the_flag_is_given() {
        assert!(!run(&["run"]).allow_stream_send);
        let on = run(&["run", "--allow-stream-send"]);
        assert!(on.allow_stream_send && !on.allow_upload && !on.allow_fetch, "the switches are independent");
    }

    #[test]
    fn allow_upload_is_off_unless_the_flag_is_given() {
        assert!(!run(&["run"]).allow_upload);
        assert!(run(&["run", "--allow-upload"]).allow_upload);
        assert!(!run(&["run", "--allow-upload"]).allow_fetch, "the two switches are independent");
    }

    #[test]
    fn lang_is_repeatable_or_comma_separated_and_a_typo_is_a_usage_error() {
        assert!(run(&["run"]).languages().unwrap().is_empty());
        let l = |a: &[&str]| run(a).languages().map(|v| v.iter().map(|l| l.code()).collect::<Vec<_>>());
        assert_eq!(l(&["run", "--lang", "en,pl"]).unwrap(), ["en", "pl"]);
        assert_eq!(l(&["run", "--lang", "pl", "--lang", "en", "--lang", "PL"]).unwrap(), ["pl", "en"]);
        let e = run(&["run", "--lang", "en,xx"]).validate().unwrap_err();
        assert_eq!(e.exit, crate::Exit::Usage);
        assert!(e.message.contains("--lang") && e.message.contains("unknown language \"xx\""), "{}", e.message);
    }

    #[test]
    fn run_defaults() {
        let r = run(&["run"]);
        assert_eq!(r.path, PathBuf::from("."));
        assert_eq!(r.out, PathBuf::from(DEFAULT_OUT));
        assert_eq!(r.timeout_ms, DEFAULT_TIMEOUT_MS);
        assert!(r.tests.is_empty() && r.collection.is_none() && r.engine.is_none() && !r.bail);
        assert_eq!(r.reporters(), [ReporterKind::Pretty]);
        r.validate().unwrap();
    }

    #[test]
    fn run_with_everything() {
        let r = run(&[
            "run", "tools/devlab", "--env", "local", "--test", "login-demo", "--test", "signup", "--engine", "cdp", "--cdp-url", "ws://127.0.0.1:9222/devtools/browser/x",
            "--reporter", "json", "--reporter", "junit", "--reporter", "json", "--out", "/tmp/o", "--timeout-ms", "30000", "--bail", "--record", "off",
        ]);
        assert_eq!(r.tests, ["login-demo", "signup"]);
        assert_eq!(r.engine, Some(EngineKind::Cdp));
        assert_eq!(r.reporters(), [ReporterKind::Json, ReporterKind::Junit], "duplicates dropped, order kept");
        assert_eq!(r.record, Some(RecordArg::Off));
        assert!(r.bail);
        r.validate().unwrap();
    }

    #[test]
    fn guide_export_flags() {
        let r = run(&["run"]);
        assert!(r.guide_export.is_none() && r.guide_export_dir.is_none() && !r.guide_export_overwrite);
        let r = run(&["run", "--guide-export", "azure-devops-wiki", "--guide-export-dir", "/tmp/wiki", "--guide-wiki-path", "Guides/Onboarding", "--guide-export-overwrite"]);
        assert_eq!(r.guide_export, Some(GuideExportFormat::AzureDevopsWiki));
        assert_eq!(r.guide_export_dir, Some(PathBuf::from("/tmp/wiki")));
        assert_eq!(r.guide_wiki_path.as_deref(), Some("Guides/Onboarding"));
        assert!(r.guide_export_overwrite);
        r.validate().unwrap();
        // The dir is required with the format, and the other flags need the format.
        for bad in [
            &["run", "--guide-export", "azure-devops-wiki"][..],
            &["run", "--guide-export-dir", "x"],
            &["run", "--guide-wiki-path", "G"],
            &["run", "--guide-export-overwrite"],
            &["run", "--guide-export", "pdf", "--guide-export-dir", "x"],
            &["run", "--guide-export-title", "T"],
        ] {
            assert_eq!(parse(bad).unwrap_err().exit_code(), 2, "{bad:?}");
        }
        assert!(run(&["run", "--guide-export", "azure-devops-wiki", "--guide-export-dir", "x", "--guide-wiki-path", ".."]).validate().unwrap_err().message.contains("--guide-wiki-path"));
    }

    #[test]
    fn guide_export_office_formats() {
        let r = run(&["run", "--guide-export", "docx", "--guide-export-dir", "/tmp/out", "--guide-export-title", "Onboarding"]);
        assert_eq!(r.guide_export, Some(GuideExportFormat::Docx));
        assert_eq!(r.guide_export_title.as_deref(), Some("Onboarding"));
        r.validate().unwrap();
        let r = run(&["run", "--guide-export", "html", "--guide-export-dir", "/tmp/out"]);
        assert_eq!(r.guide_export, Some(GuideExportFormat::Html));
        assert!(r.guide_export_title.is_none());
        r.validate().unwrap();
        assert_eq!((GuideExportFormat::Docx.as_str(), GuideExportFormat::Html.as_str()), ("docx", "html"));
        // A flag of the other family is a usage error, not silently ignored.
        for args in [
            &["run", "--guide-export", "docx", "--guide-export-dir", "x", "--guide-wiki-path", "G"][..],
            &["run", "--guide-export", "html", "--guide-export-dir", "x", "--guide-wiki-path", "G"],
        ] {
            assert!(run(args).validate().unwrap_err().message.contains("azure-devops-wiki"), "{args:?}");
        }
        // A title that cannot be a file name fails before any test runs.
        for t in ["README", "CLAUDE.local", "..."] {
            let e = run(&["run", "--guide-export", "docx", "--guide-export-dir", "x", "--guide-export-title", t]).validate().unwrap_err();
            assert!(e.message.contains("--guide-export-title"), "{t}: {}", e.message);
        }
        let e = run(&["run", "--guide-export", "azure-devops-wiki", "--guide-export-dir", "x", "--guide-export-title", "T"]).validate().unwrap_err();
        assert!(e.message.contains("docx or html"), "{}", e.message);
    }

    #[test]
    fn usage_errors_exit_2() {
        for bad in [
            &["run", "--engine", "chrome"][..],
            &["run", "--reporter", "tap"],
            &["run", "--test", "a", "--collection", "smoke"],
            &["run", "--timeout-ms", "soon"],
            &["frobnicate"],
        ] {
            let e = parse(bad).unwrap_err();
            assert_eq!(e.exit_code(), 2, "{bad:?}");
        }
        assert_eq!(parse(&["--help"]).unwrap_err().exit_code(), 0);
        assert_eq!(parse(&["--version"]).unwrap_err().exit_code(), 0);
    }

    #[test]
    fn validation_after_parsing() {
        assert_eq!(run(&["run", "--timeout-ms", "10"]).validate().unwrap_err().exit, crate::Exit::Usage);
        assert!(run(&["run", "--engine", "lite", "--cdp-url", "ws://127.0.0.1:9222"]).validate().unwrap_err().message.contains("--engine cdp"));
        assert!(run(&["run", "--test", "../etc"]).validate().is_err());
        assert!(run(&["run", "--cdp-url", "wss://cloud.example/x"]).validate().unwrap_err().message.contains("TLS"));
    }

    #[test]
    fn cdp_urls() {
        assert!(matches!(parse_cdp_url("ws://127.0.0.1:9222/devtools/browser/abc").unwrap(), CdpTarget::Ws(_)));
        assert!(matches!(parse_cdp_url("http://localhost:9222").unwrap(), CdpTarget::Http(_)));
        assert!(parse_cdp_url("9222").is_err());
        assert!(parse_cdp_url("ftp://x").is_err());
    }

    #[test]
    fn list_and_doctor() {
        assert!(matches!(parse(&["list", "--json"]).unwrap().command, Command::List(ListArgs { json: true, .. })));
        assert!(matches!(parse(&["doctor", "x", "--engine", "lite"]).unwrap().command, Command::Doctor(DoctorArgs { engine: Some(EngineKind::Lite), .. })));
    }

    #[test]
    fn json_is_spotted_in_raw_args() {
        let v = |a: &[&str]| a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert!(wants_json(&v(&["run", "--reporter", "json", "--bogus"])));
        assert!(wants_json(&v(&["run", "--reporter=json"])));
        assert!(!wants_json(&v(&["run", "--reporter", "pretty"])));
    }
}
