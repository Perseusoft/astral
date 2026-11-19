//! The texts of a guide in several languages: `<test-id>.guide.json`, next to
//! the saved test (`.astral/tests/<test-id>.astral.js`).
//!
//! ```json
//! {"version": 1, "langs": ["en", "pl"],
//!  "title": {"en": "Sign in", "pl": "Logowanie"},
//!  "intro": {"en": "…", "pl": "…"},
//!  "steps": {"Open the sign-in page": {"en": "Open the sign-in page", "pl": "Otwórz stronę logowania"}}}
//! ```
//!
//! One guide-mode test then gives a guide per language, replayed with no
//! model: the run's `lang` picks the captions' language (the label tables in
//! [`crate::guide`]) and, from this file, the title, the intro and the title of
//! each step. A step is keyed by its name as written in the script, so the
//! script itself never changes.
//!
//! Nothing falls back to another language: a requested language with a text
//! missing is an error that lists every missing key, before the run starts.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::guide::Lang;
use crate::saved;
use crate::testrun::Pace;

/// File suffix of the sidecar: `<test-id>.guide.json`.
pub const SUFFIX: &str = ".guide.json";

const MAX_FILE_BYTES: u64 = 256 * 1024;
const MAX_TITLE: usize = 120;
const MAX_INTRO: usize = 4000;
const MAX_STEP: usize = 300;
const MAX_STEPS: usize = 200;
/// A step name as the script writes it (`astral.step` keeps 120 characters).
const MAX_STEP_KEY: usize = 120;
const MAX_NAME: usize = 120;
const MAX_NAMES: usize = 500;

/// The texts of one entry, by language code (`en`, `pl`).
type Texts = BTreeMap<String, String>;

/// A parsed, validated `<test-id>.guide.json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sidecar {
    pub langs: Vec<Lang>,
    title: Texts,
    intro: Option<Texts>,
    steps: BTreeMap<String, Texts>,
    /// Accessible names as the script writes them → their text per language.
    names: BTreeMap<String, Texts>,
    pace: Option<Pace>,
}

/// One language's texts, ready for a run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LangPlan {
    pub lang: Lang,
    pub title: String,
    pub intro: Option<String>,
    /// Step name as written in the script → its title in `lang`.
    pub steps: BTreeMap<String, String>,
    /// Locator names as the script writes them → this language's name.
    pub names: BTreeMap<String, String>,
    pub pace: Option<Pace>,
}

/// `<dir>/<id>.guide.json` for the saved test file `<dir>/<id>.astral.js`.
#[must_use]
pub fn sidecar_path(test_file: &Path) -> Option<PathBuf> {
    let name = test_file.file_name()?.to_str()?;
    let id = name.strip_suffix(".astral.js")?;
    Some(test_file.with_file_name(format!("{id}{SUFFIX}")))
}

/// The languages of a `lang` argument or `--lang` value: one code, a
/// comma-separated list, or a JSON list; each a language the guide supports
/// (`pl`, `pl-PL`), without repeats.
///
/// # Errors
///
/// A code the guide does not support (a typo is never English).
pub fn parse_langs(items: &[&str]) -> Result<Vec<Lang>, String> {
    let mut out = Vec::new();
    for item in items.iter().flat_map(|s| s.split(',')) {
        let code = item.trim();
        if code.is_empty() {
            continue;
        }
        let l = Lang::parse(code).filter(|_| code.len() <= 8).ok_or_else(|| format!("unknown language {:?} (supported: {})", crate::capture::clean_text(code, 16, false), Lang::ALL.map(Lang::code).join(", ")))?;
        if !out.contains(&l) {
            out.push(l);
        }
    }
    Ok(out)
}

/// `lang` of a tool call: a string (`"pl"`, `"en,pl"`) or a list of strings.
///
/// # Errors
///
/// A value that is not text or a list of text, or an unsupported code.
pub fn langs_arg(args: &serde_json::Map<String, Value>) -> Result<Vec<Lang>, String> {
    match args.get("lang") {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::String(s)) => parse_langs(&[s]),
        Some(Value::Array(a)) => {
            let items: Vec<&str> = a.iter().map(|v| v.as_str().ok_or("lang must be a language code or a list of them")).collect::<Result<_, _>>()?;
            parse_langs(&items)
        }
        Some(_) => Err("lang must be a language code (\"pl\") or a list of them ([\"en\", \"pl\"])".into()),
    }
}

/// Is this saved test a guide test (does its script pass a `guide` option)?
/// Best effort, from the source text.
#[must_use]
pub fn is_guide_test(source: &str) -> bool {
    static RE: std::sync::OnceLock<Option<regex::Regex>> = std::sync::OnceLock::new();
    // A `guide:` option (or the shorthand `{guide}`) in the options of astral.test.
    let Some(re) = RE.get_or_init(|| regex::Regex::new(r"\bguide\s*:|[{,]\s*guide\s*[,}]").ok()).as_ref() else { return false };
    saved::uses_test(source) && re.is_match(source)
}

/// Does the script give its guide an `intro` of its own? Best effort, from
/// the source text.
#[must_use]
pub fn script_has_intro(source: &str) -> bool {
    static RE: std::sync::OnceLock<Option<regex::Regex>> = std::sync::OnceLock::new();
    let Some(re) = RE.get_or_init(|| regex::Regex::new(r"\bguide\s*:\s*\{[^}]*\bintro\s*:").ok()).as_ref() else { return false };
    re.is_match(source)
}

/// The step names a pre-check may demand: the literal ones of the source, as
/// run time will key them (`clean_text`, 120 characters). A capture that cannot
/// be a real key (an escaped quote, a template) is skipped.
#[must_use]
pub fn script_step_keys(source: &str) -> Vec<String> {
    crate::savedexec::step_names_up_to(source, 5000)
        .into_iter()
        .filter(|n| !n.contains('\\') && !n.contains("${"))
        .map(|n| crate::capture::clean_text(&n, MAX_STEP_KEY, false))
        .filter(|n| !n.trim().is_empty())
        .collect()
}

fn limit(what: &str, s: &str, max: usize) -> Result<String, String> {
    let t = s.trim();
    if t.is_empty() {
        return Err(format!("{what} is empty"));
    }
    if t.chars().count() > max {
        return Err(format!("{what} is longer than {max} characters"));
    }
    if t.chars().any(|c| c.is_control() && !(c == '\n' && max == MAX_INTRO)) {
        return Err(format!("{what} has a control character"));
    }
    Ok(t.to_owned())
}

/// The language of a key, which must be one the guide supports and be written
/// as its lower-case code (`pl`, not `PL` or `pl-PL`).
fn lang_key(what: &str, code: &str) -> Result<Lang, String> {
    Lang::ALL
        .into_iter()
        .find(|l| l.code() == code)
        .ok_or_else(|| format!("{what}: unknown language code {code:?} (supported: {})", Lang::ALL.map(Lang::code).join(", ")))
}

fn texts(what: &str, v: &Value, langs: &[Lang], max: usize) -> Result<Texts, String> {
    let o = v.as_object().ok_or_else(|| format!("{what} must be an object like {{\"en\": \"…\", \"pl\": \"…\"}}"))?;
    let mut out = Texts::new();
    for (code, t) in o {
        let l = lang_key(what, code)?;
        if !langs.contains(&l) {
            return Err(format!("{what}: language {code:?} is not listed in \"langs\""));
        }
        let s = t.as_str().ok_or_else(|| format!("{what}.{code} must be text"))?;
        out.insert(code.clone(), limit(&format!("{what}.{code}"), s, max)?);
    }
    Ok(out)
}

/// Parse and validate a sidecar.
///
/// # Errors
///
/// A message naming the first problem: JSON that is not an object, a wrong
/// type, an unknown field or language code, text that is empty or too long,
/// too many steps.
pub fn parse(raw: &str) -> Result<Sidecar, String> {
    let v: Value = serde_json::from_str(raw).map_err(|e| format!("not valid JSON: {e}"))?;
    let o = v.as_object().ok_or("must be a JSON object")?;
    for k in o.keys() {
        if !matches!(k.as_str(), "version" | "langs" | "title" | "intro" | "steps" | "names" | "pace") {
            return Err(format!("unknown field {k:?} (expected version, langs, title, intro, steps, names, pace)"));
        }
    }
    if o.get("version").and_then(Value::as_u64) != Some(1) {
        return Err("\"version\" must be 1".into());
    }
    let mut langs = Vec::new();
    for c in o.get("langs").and_then(Value::as_array).ok_or("\"langs\" must be a list like [\"en\", \"pl\"]")? {
        let l = lang_key("langs", c.as_str().ok_or("\"langs\" must hold only text")?)?;
        if langs.contains(&l) {
            return Err(format!("\"langs\" lists {} twice", l.code()));
        }
        langs.push(l);
    }
    if langs.is_empty() {
        return Err("\"langs\" must list at least one language".into());
    }
    let title = texts("title", o.get("title").ok_or("\"title\" is required: {\"en\": \"…\", …}")?, &langs, MAX_TITLE)?;
    let intro = match o.get("intro") {
        None | Some(Value::Null) => None,
        Some(v) => Some(texts("intro", v, &langs, MAX_INTRO)?),
    };
    let mut steps = BTreeMap::new();
    if let Some(s) = o.get("steps") {
        let s = s.as_object().ok_or("\"steps\" must be an object keyed by step name")?;
        if s.len() > MAX_STEPS {
            return Err(format!("\"steps\" has more than {MAX_STEPS} entries"));
        }
        for (name, v) in s {
            limit("a step key", name, MAX_STEP_KEY)?;
            // Keyed as run time names the step.
            steps.insert(crate::capture::clean_text(name.trim(), MAX_STEP_KEY, false), texts(&format!("steps[{name:?}]"), v, &langs, MAX_STEP)?);
        }
    }
    let mut names = BTreeMap::new();
    if let Some(n) = o.get("names") {
        let n = n.as_object().ok_or("\"names\" must be an object keyed by the name as the script writes it")?;
        if n.len() > MAX_NAMES {
            return Err(format!("\"names\" has more than {MAX_NAMES} entries"));
        }
        for (name, v) in n {
            limit("a names key", name, MAX_NAME)?;
            names.insert(name.clone(), texts(&format!("names[{name:?}]"), v, &langs, MAX_NAME)?);
        }
    }
    let pace = o.get("pace").filter(|v| !v.is_null()).map(parse_pace).transpose()?;
    Ok(Sidecar { langs, title, intro, steps, names, pace })
}

/// `{"minMs", "perCharMs", "maxMs"}`, each optional (default: [`Pace::default`]).
fn parse_pace(v: &Value) -> Result<Pace, String> {
    let o = v.as_object().ok_or("\"pace\" must be an object like {\"minMs\": 1200, \"perCharMs\": 55, \"maxMs\": 8000}")?;
    let mut p = Pace::default();
    for (k, val) in o {
        let (slot, max) = match k.as_str() {
            "minMs" => (&mut p.min_ms, 10_000),
            "perCharMs" => (&mut p.per_char_ms, 500),
            "maxMs" => (&mut p.max_ms, 30_000),
            other => return Err(format!("pace: unknown field {other:?} (expected minMs, perCharMs, maxMs)")),
        };
        let n = val.as_u64().filter(|n| *n <= max).ok_or_else(|| format!("pace.{k} must be a whole number of milliseconds from 0 to {max}"))?;
        *slot = n;
    }
    if p.min_ms > p.max_ms {
        return Err("pace.minMs is larger than pace.maxMs".into());
    }
    Ok(p)
}

impl Sidecar {
    /// Every text `langs` need and this file lacks, one line each (`pl:
    /// steps["Open the page"] has no text`). `script_steps` are the step names
    /// found in the script's source: each needs an entry.
    #[must_use]
    pub fn missing(&self, langs: &[Lang], script_steps: &[String], script_intro: bool) -> Vec<String> {
        let mut out = Vec::new();
        for &l in langs {
            let c = l.code();
            if !self.langs.contains(&l) {
                out.push(format!("{c}: not listed in \"langs\""));
                continue;
            }
            if !self.title.contains_key(c) {
                out.push(format!("{c}: title.{c} has no text"));
            }
            match &self.intro {
                Some(i) if !i.contains_key(c) => out.push(format!("{c}: intro.{c} has no text")),
                None if script_intro => out.push(format!("{c}: intro.{c} has no text (the script gives the guide an intro of its own)")),
                _ => {}
            }
            let mut names: Vec<&String> = self.steps.keys().chain(script_steps.iter().filter(|s| !self.steps.contains_key(*s))).collect();
            names.sort();
            names.dedup();
            for n in names {
                if !self.steps.get(n).is_some_and(|t| t.contains_key(c)) {
                    out.push(format!("{c}: steps[{n:?}].{c} has no text"));
                }
            }
        }
        out
    }

    /// One language's texts. Call [`Sidecar::missing`] first.
    #[must_use]
    pub fn plan(&self, lang: Lang) -> LangPlan {
        let c = lang.code();
        LangPlan {
            lang,
            title: self.title.get(c).cloned().unwrap_or_default(),
            intro: self.intro.as_ref().and_then(|i| i.get(c).cloned()),
            steps: self.steps.iter().filter_map(|(k, t)| t.get(c).map(|x| (k.clone(), x.clone()))).collect(),
            names: self.names.iter().filter_map(|(k, t)| t.get(c).map(|x| (k.clone(), x.clone()))).collect(),
            pace: self.pace,
        }
    }
}

impl LangPlan {
    /// Put this language into the run's guide option: the language, the title,
    /// the intro and the step titles.
    ///
    /// # Errors
    ///
    /// The script gives the guide an intro of its own and the sidecar has none:
    /// the guide would carry text in another language.
    pub fn apply(&self, g: &mut crate::testrun::GuideInfo) -> Result<(), String> {
        if g.intro.is_some() && self.intro.is_none() {
            return Err(format!("the script gives the guide an intro, but the guide.json has no \"intro\" for {}: add it, or remove the intro from the script", self.lang.code()));
        }
        self.lang.code().clone_into(&mut g.lang);
        g.title = Some(self.title.clone());
        g.intro.clone_from(&self.intro);
        g.step_titles.clone_from(&self.steps);
        g.pace = self.pace;
        Ok(())
    }

    /// The step title for `name`, or the error of a step the file lacks.
    ///
    /// # Errors
    ///
    /// No entry for this step name.
    pub fn check_step(&self, name: &str) -> Result<(), String> {
        if self.steps.contains_key(name) {
            Ok(())
        } else {
            Err(format!("the guide.json has no text for step {name:?} in {}: add steps[{name:?}].{}", self.lang.code(), self.lang.code()))
        }
    }
}

/// Put the language's names into the locators of a tool call: an accessible
/// name (`locator.name`, or the top-level `name` of `verify_element` and
/// `find`) that has an entry is replaced by the translation, for matching and
/// for the caption. A name with no entry stays as written.
pub fn localize_names(names: &BTreeMap<String, String>, tool: &str, args: &mut Value) {
    if names.is_empty() {
        return;
    }
    let swap = |loc: &mut Value| {
        if let Some(t) = loc.get("name").and_then(Value::as_str).and_then(|n| names.get(n)) {
            loc["name"] = Value::String(t.clone());
        }
    };
    if let Some(loc) = args.get_mut("locator").filter(|l| l.is_object()) {
        swap(loc);
    }
    if matches!(tool, "verify_element" | "find") {
        swap(args);
    }
}

/// The sidecar as text: `Ok(None)` when it does not exist. It must be a regular
/// file and not a symlink (on Unix it is opened `O_NOFOLLOW | O_NONBLOCK` and the
/// opened handle is checked with `fstat`, so a FIFO or a swapped-in link cannot
/// hang or redirect the read; elsewhere the path is checked first), and it is
/// never read past [`MAX_FILE_BYTES`] (it may grow after it was looked at).
fn read_sidecar(path: &Path) -> Result<Option<String>, String> {
    use std::io::Read as _;
    #[cfg(unix)]
    let opened = {
        use std::os::unix::fs::OpenOptionsExt as _;
        std::fs::OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK).open(path)
    };
    #[cfg(not(unix))]
    let opened = match std::fs::symlink_metadata(path) {
        Ok(m) if !m.is_file() => return Err("is not a regular file".into()),
        Ok(_) => std::fs::File::open(path),
        Err(e) => Err(e),
    };
    let f = match opened {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        // O_NOFOLLOW on a symlink: ELOOP (a symlink is not accepted).
        Err(e) if std::fs::symlink_metadata(path).is_ok_and(|m| !m.is_file()) => return Err(format!("is not a regular file ({e})")),
        Err(e) => return Err(e.to_string()),
    };
    let meta = f.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("is not a regular file".into());
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err(format!("is larger than {} KiB", MAX_FILE_BYTES / 1024));
    }
    let mut raw = Vec::new();
    f.take(MAX_FILE_BYTES + 1).read_to_end(&mut raw).map_err(|e| e.to_string())?;
    if raw.len() as u64 > MAX_FILE_BYTES {
        return Err(format!("is larger than {} KiB", MAX_FILE_BYTES / 1024));
    }
    String::from_utf8(raw).map(Some).map_err(|_| "is not UTF-8 text".to_owned())
}

/// Read, validate and check the sidecar of a saved test for `langs`, before
/// any run. `Ok(None)` for a test that is not a guide test and has no sidecar.
///
/// # Errors
///
/// Every problem, one line each: no sidecar for a guide test, an invalid file,
/// or every missing text.
pub fn load(test_file: &Path, source: &str, langs: &[Lang]) -> Result<Option<Sidecar>, Vec<String>> {
    let Some(path) = sidecar_path(test_file) else { return Ok(None) };
    let shown = path.file_name().map_or_else(|| path.display().to_string(), |n| n.to_string_lossy().into_owned());
    let raw = match read_sidecar(&path) {
        Ok(Some(raw)) => raw,
        Ok(None) if is_guide_test(source) => {
            return Err(vec![format!("{shown} not found: a guide in {} needs the texts of each language in that file next to the test", langs.iter().map(|l| l.code()).collect::<Vec<_>>().join(", "))]);
        }
        Ok(None) => return Ok(None),
        Err(e) => return Err(vec![format!("{shown} {e}")]),
    };
    let sc = parse(&raw).map_err(|e| vec![format!("{shown}: {e}")])?;
    let missing = sc.missing(langs, &script_step_keys(source), script_has_intro(source));
    if missing.is_empty() {
        Ok(Some(sc))
    } else {
        Err(missing.into_iter().map(|m| format!("{shown}: {m}")).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const OK: &str = r#"{"version":1,"langs":["en","pl"],
        "title":{"en":"Sign in","pl":"Logowanie"},
        "intro":{"en":"How to sign in.","pl":"Jak się zalogować."},
        "steps":{"Open the page":{"en":"Open the page","pl":"Otwórz stronę"},"Submit":{"en":"Submit","pl":"Wyślij"}}}"#;

    fn err(raw: &str) -> String {
        parse(raw).unwrap_err()
    }

    #[test]
    fn a_valid_sidecar_gives_each_language_its_texts() {
        let s = parse(OK).unwrap();
        let pl = s.plan(Lang::Pl);
        assert_eq!((pl.title.as_str(), pl.intro.as_deref()), ("Logowanie", Some("Jak się zalogować.")));
        assert_eq!(pl.steps["Submit"], "Wyślij");
        assert_eq!(s.plan(Lang::En).steps["Open the page"], "Open the page");
        assert!(s.missing(&[Lang::En, Lang::Pl], &["Open the page".into()], false).is_empty());
    }

    #[test]
    fn unknown_language_codes_are_rejected() {
        assert!(err(r#"{"version":1,"langs":["en","xx"],"title":{"en":"A"}}"#).contains("unknown language code \"xx\""));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A","fr":"B"}}"#).contains("unknown language code \"fr\""));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A","pl":"B"}}"#).contains("not listed in \"langs\""));
        assert!(err(r#"{"version":1,"langs":["PL"],"title":{"pl":"A"}}"#).contains("unknown language code \"PL\""));
        assert!(err(r#"{"version":1,"langs":["en","en"],"title":{"en":"A"}}"#).contains("twice"));
    }

    #[test]
    fn types_fields_and_sizes_are_strict() {
        assert!(err("[]").contains("JSON object"));
        assert!(err(r#"{"version":2,"langs":["en"],"title":{"en":"A"}}"#).contains("version"));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A"},"extra":1}"#).contains("unknown field \"extra\""));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":3}}"#).contains("must be text"));
        assert!(err(r#"{"version":1,"langs":["en"],"title":"A"}"#).contains("must be an object"));
        assert!(err(r#"{"version":1,"langs":[],"title":{}}"#).contains("at least one"));
        assert!(err(r#"{"version":1,"langs":["en"]}"#).contains("\"title\" is required"));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"  "}}"#).contains("is empty"));
        let long = "x".repeat(MAX_TITLE + 1);
        assert!(err(&format!(r#"{{"version":1,"langs":["en"],"title":{{"en":"{long}"}}}}"#)).contains("longer than 120"));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A"},"steps":{"S":{"en":"a\u0007b"}}}"#).contains("control character"));
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A"},"steps":[]}"#).contains("object keyed by step name"));
        let many: String = (0..=MAX_STEPS).map(|i| format!("\"s{i}\":{{\"en\":\"x\"}}")).collect::<Vec<_>>().join(",");
        assert!(err(&format!(r#"{{"version":1,"langs":["en"],"title":{{"en":"A"}},"steps":{{{many}}}}}"#)).contains("more than 200"));
        // An intro may have line breaks; a title may not.
        assert!(parse(r#"{"version":1,"langs":["en"],"title":{"en":"A"},"intro":{"en":"a\n\nb"}}"#).is_ok());
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A\nB"}}"#).contains("control character"));
    }

    #[test]
    fn every_missing_key_is_listed_and_nothing_falls_back() {
        let raw = r#"{"version":1,"langs":["en","pl"],
            "title":{"en":"Sign in"},
            "intro":{"en":"x"},
            "steps":{"Open the page":{"en":"Open"},"Submit":{"pl":"Wyślij"}}}"#;
        let s = parse(raw).unwrap();
        let miss = s.missing(&[Lang::Pl], &["Open the page".into(), "Not in the file".into()], false);
        assert_eq!(
            miss,
            [
                "pl: title.pl has no text",
                "pl: intro.pl has no text",
                "pl: steps[\"Not in the file\"].pl has no text",
                "pl: steps[\"Open the page\"].pl has no text",
            ]
        );
        let both = s.missing(&[Lang::En, Lang::Pl], &[], false);
        assert!(both.contains(&"en: steps[\"Submit\"].en has no text".to_owned()) && both.len() == 4, "{both:?}");
        // A language the file does not list at all.
        let en_only = parse(r#"{"version":1,"langs":["en"],"title":{"en":"A"}}"#).unwrap();
        assert_eq!(en_only.missing(&[Lang::Pl], &[], false), ["pl: not listed in \"langs\""]);
    }

    #[test]
    fn lang_values_are_codes_lists_or_comma_separated_and_a_typo_is_an_error() {
        assert_eq!(parse_langs(&["en,pl"]).unwrap(), [Lang::En, Lang::Pl]);
        assert_eq!(parse_langs(&["pl-PL", "en", "PL"]).unwrap(), [Lang::Pl, Lang::En]);
        assert!(parse_langs(&["en,xx"]).unwrap_err().contains("unknown language \"xx\""));
        assert!(parse_langs(&["english"]).is_err());
        let args = |v: Value| serde_json::json!({ "lang": v }).as_object().cloned().unwrap();
        assert_eq!(langs_arg(&args(serde_json::json!(["en", "pl"]))).unwrap(), [Lang::En, Lang::Pl]);
        assert_eq!(langs_arg(&args(serde_json::json!("pl"))).unwrap(), [Lang::Pl]);
        assert!(langs_arg(&args(serde_json::json!(3))).is_err() && langs_arg(&args(serde_json::json!([1]))).is_err());
        assert!(langs_arg(&serde_json::Map::new()).unwrap().is_empty());
    }

    #[test]
    fn pace_and_names_are_strictly_validated() {
        let base = |extra: &str| format!(r#"{{"version":1,"langs":["en","pl"],"title":{{"en":"A","pl":"B"}},{extra}}}"#);
        let ok = parse(&base(r#""pace":{"minMs":500,"perCharMs":40,"maxMs":6000},"names":{"Sign in":{"pl":"Zaloguj"}}"#)).unwrap();
        assert_eq!(ok.plan(Lang::Pl).pace, Some(Pace { min_ms: 500, per_char_ms: 40, max_ms: 6000 }));
        assert_eq!(ok.plan(Lang::Pl).names["Sign in"], "Zaloguj");
        assert!(ok.plan(Lang::En).names.is_empty(), "a name with no entry for the language stays as written");
        assert!(ok.missing(&[Lang::En, Lang::Pl], &[], false).is_empty(), "names are never required");
        assert_eq!(parse(&base(r#""pace":{"maxMs":3000}"#)).unwrap().plan(Lang::En).pace, Some(Pace { min_ms: 1200, per_char_ms: 55, max_ms: 3000 }));
        for (extra, want) in [
            (r#""pace":3"#, "\"pace\" must be an object"),
            (r#""pace":{"slow":1}"#, "unknown field \"slow\""),
            (r#""pace":{"minMs":"1"}"#, "pace.minMs must be a whole number"),
            (r#""pace":{"perCharMs":-1}"#, "pace.perCharMs"),
            (r#""pace":{"maxMs":999999}"#, "pace.maxMs"),
            (r#""pace":{"minMs":5000,"maxMs":1000}"#, "larger than"),
            (r#""names":{"Sign in":{"xx":"Z"}}"#, "unknown language code \"xx\""),
            (r#""names":{"Sign in":{"pl":""}}"#, "is empty"),
            (r#""names":{"Sign in":{"pl":3}}"#, "must be text"),
            (r#""names":{"":{"pl":"Z"}}"#, "is empty"),
            (r#""names":[]"#, "must be an object"),
        ] {
            assert!(err(&base(extra)).contains(want), "{extra}: {}", err(&base(extra)));
        }
        assert!(err(r#"{"version":1,"langs":["en"],"title":{"en":"A"},"names":{"S":{"pl":"Z"}}}"#).contains("not listed in \"langs\""));
    }

    #[test]
    fn localize_translates_accessible_names_and_leaves_the_rest() {
        let names: BTreeMap<String, String> = [("Sign in".to_owned(), "Zaloguj".to_owned())].into();
        let mut a = serde_json::json!({"locator": {"role": "button", "name": "Sign in", "exact": true}});
        localize_names(&names, "click", &mut a);
        assert_eq!(a["locator"]["name"], "Zaloguj");
        let mut b = serde_json::json!({"locator": {"role": "button", "name": "Cancel"}});
        localize_names(&names, "click", &mut b);
        assert_eq!(b["locator"]["name"], "Cancel", "no entry: as written");
        let mut c = serde_json::json!({"role": "button", "name": "Sign in"});
        localize_names(&names, "verify_element", &mut c);
        assert_eq!(c["name"], "Zaloguj");
        let mut d = serde_json::json!({"role": "button", "name": "Sign in"});
        localize_names(&names, "type", &mut d);
        assert_eq!(d["name"], "Sign in", "only locators are touched");
        let mut e = serde_json::json!({"text": "Sign in"});
        localize_names(&names, "verify_element", &mut e);
        assert_eq!(e["text"], "Sign in");
        let mut f = serde_json::json!({"ref": "e1"});
        localize_names(&names, "click", &mut f);
        localize_names(&BTreeMap::new(), "click", &mut a);
    }

    #[test]
    fn only_a_guide_option_makes_a_guide_test() {
        for yes in ["await astral.test('x', fn, {record: 'video', guide: {lang: 'en'}})", "await astral.test('x', fn, {guide})", "await astral.test('x', fn, {record: 'actions', guide, tabId: 't'})", "await astral.test('x', fn, {\n  guide : { title: 'T' } })"] {
            assert!(is_guide_test(yes), "{yes}");
        }
        for no in ["await astral.test('Guide to checkout', fn, {record: 'steps'})", "await astral.test('x', fn); // see the user guide", "const guideline = 1; await astral.test('x', fn)", "await astral.click({locator: {name: 'Guide'}}); await astral.test('x', fn)", "await astral.step('Read the guide', fn)"] {
            assert!(!is_guide_test(no), "{no}");
        }
    }

    #[test]
    fn a_script_intro_is_listed_with_the_other_missing_keys() {
        let script = "await astral.test('x', fn, {guide: {lang: 'en', title: 'T', intro: 'Hello'}});";
        assert!(script_has_intro(script) && !script_has_intro("await astral.test('x', fn, {guide: {lang: 'en'}});"));
        let d = tempfile::tempdir().unwrap();
        let test = d.path().join("t.astral.js");
        std::fs::write(&test, "x").unwrap();
        std::fs::write(d.path().join("t.guide.json"), r#"{"version":1,"langs":["en","pl"],"title":{"en":"A","pl":"B"}}"#).unwrap();
        let e = load(&test, script, &[Lang::Pl]).unwrap_err();
        assert_eq!(e.len(), 1, "{e:?}");
        assert!(e[0].contains("intro.pl has no text (the script gives the guide an intro of its own)"), "{e:?}");
        assert!(load(&test, &script.replace(", intro: 'Hello'", ""), &[Lang::Pl]).is_ok());
    }

    #[test]
    fn step_keys_are_normalised_like_run_time_and_unusable_captures_are_not_demanded() {
        let src = r#"
          await astral.step('It\'s here', f);
          await astral.step("Open  ", f);
          await astral.step(`Total ${n}`, f);
          await astral.step('Plain', f);"#;
        let keys = script_step_keys(src);
        assert!(keys.contains(&"Plain".to_owned()) && keys.contains(&"Open  ".to_owned()));
        assert!(!keys.iter().any(|k| k.contains('\\') || k.contains("${")), "{keys:?}");
        // A sidecar key is cleaned the same way run time cleans the name.
        let s = parse(r#"{"version":1,"langs":["en"],"title":{"en":"A"},"steps":{"Plain":{"en":"p"},"Open  ":{"en":"o"}}}"#).unwrap();
        assert_eq!(s.plan(Lang::En).steps.len(), 2);
        // Steps beyond the first 100 are checked too.
        let many: String = (0..150).map(|i| format!("await astral.step('S{i}', f);")).collect();
        assert_eq!(script_step_keys(&many).len(), 150);
        // A step name longer than run time keeps is keyed by its truncated form.
        let long = "x".repeat(120);
        assert_eq!(script_step_keys(&format!("await astral.step('{long}', f);"))[0], long);
    }

    #[test]
    fn a_sidecar_must_be_a_small_regular_file() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("t.guide.json");
        assert_eq!(read_sidecar(&p), Ok(None));
        std::fs::write(&p, vec![b' '; (MAX_FILE_BYTES + 10) as usize]).unwrap();
        assert!(read_sidecar(&p).unwrap_err().contains("larger than 256 KiB"));
        std::fs::write(&p, "{}").unwrap();
        assert_eq!(read_sidecar(&p).unwrap().as_deref(), Some("{}"));
        std::fs::write(&p, [0xff, 0xfe]).unwrap();
        assert!(read_sidecar(&p).unwrap_err().contains("not UTF-8"));
    }

    #[cfg(unix)]
    #[test]
    fn a_fifo_or_a_symlink_as_the_sidecar_is_refused_promptly() {
        let d = tempfile::tempdir().unwrap();
        let test = d.path().join("t.astral.js");
        std::fs::write(&test, "x").unwrap();
        let side = d.path().join("t.guide.json");
        let c = std::ffi::CString::new(side.to_str().unwrap()).unwrap();
        // SAFETY: mkfifo only reads the NUL-terminated path.
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        let (tx, rx) = std::sync::mpsc::channel();
        let (t2, s2) = (test.clone(), "await astral.test('x', f, {guide: {}});");
        std::thread::spawn(move || {
            let _ = tx.send(load(&t2, s2, &[Lang::Pl]));
        });
        let got = rx.recv_timeout(std::time::Duration::from_secs(5)).expect("a FIFO must not hang the read");
        assert!(got.unwrap_err()[0].contains("is not a regular file"), "FIFO");
        // A symlink, even to a good file.
        std::fs::remove_file(&side).unwrap();
        let real = d.path().join("real.json");
        std::fs::write(&real, r#"{"version":1,"langs":["pl"],"title":{"pl":"A"}}"#).unwrap();
        std::os::unix::fs::symlink(&real, &side).unwrap();
        let e = load(&test, "await astral.test('x', f, {guide: {}});", &[Lang::Pl]).unwrap_err();
        assert!(e[0].contains("is not a regular file"), "{e:?}");
    }

    #[test]
    fn the_sidecar_sits_next_to_the_test() {
        let p = sidecar_path(Path::new("/p/.astral/tests/login-flow.astral.js")).unwrap();
        assert_eq!(p, Path::new("/p/.astral/tests/login-flow.guide.json"));
        assert!(sidecar_path(Path::new("/p/notes.txt")).is_none());
    }

    const SCRIPT: &str = "await astral.test('Sign in', async () => { await astral.step('Open the page', async () => {}); await astral.step(\"Submit\", async () => {}); }, {guide: {lang: 'en'}});";

    #[test]
    fn load_checks_the_file_against_the_script_before_a_run() {
        let d = tempfile::tempdir().unwrap();
        let test = d.path().join("signin.astral.js");
        std::fs::write(&test, "x").unwrap();
        // No file: an error for a guide test, nothing for another.
        let e = load(&test, SCRIPT, &[Lang::En, Lang::Pl]).unwrap_err();
        assert!(e[0].contains("signin.guide.json not found") && e[0].contains("en, pl"), "{e:?}");
        assert!(load(&test, "await astral.test('x', async () => {});", &[Lang::Pl]).unwrap().is_none());
        // Missing keys: all of them, one line each.
        std::fs::write(d.path().join("signin.guide.json"), r#"{"version":1,"langs":["en","pl"],"title":{"en":"A","pl":"B"},"steps":{"Open the page":{"en":"a","pl":"b"}}}"#).unwrap();
        let e = load(&test, SCRIPT, &[Lang::En, Lang::Pl]).unwrap_err();
        assert_eq!(e.len(), 2, "{e:?}");
        assert!(e.iter().all(|l| l.starts_with("signin.guide.json: ")) && e[0].contains("steps[\"Submit\"].en") && e[1].contains("steps[\"Submit\"].pl"), "{e:?}");
        // Complete.
        std::fs::write(d.path().join("signin.guide.json"), r#"{"version":1,"langs":["en","pl"],"title":{"en":"A","pl":"B"},"steps":{"Open the page":{"en":"a","pl":"b"},"Submit":{"en":"c","pl":"d"}}}"#).unwrap();
        assert!(load(&test, SCRIPT, &[Lang::En, Lang::Pl]).unwrap().is_some());
        // Not valid.
        std::fs::write(d.path().join("signin.guide.json"), "{").unwrap();
        assert!(load(&test, SCRIPT, &[Lang::En]).unwrap_err()[0].contains("not valid JSON"));
    }

    #[test]
    fn a_plan_applies_to_the_guide_option_and_refuses_a_script_intro_it_cannot_translate() {
        let s = parse(r#"{"version":1,"langs":["en","pl"],"title":{"en":"A","pl":"B"},"steps":{"S":{"en":"a","pl":"b"}}}"#).unwrap();
        let mut g = crate::testrun::GuideInfo { lang: "en".into(), title: Some("Script title".into()), ..Default::default() };
        s.plan(Lang::Pl).apply(&mut g).unwrap();
        assert_eq!((g.lang.as_str(), g.title.as_deref(), g.step_titles["S"].as_str()), ("pl", Some("B"), "b"));
        g.intro = Some("English intro".into());
        assert!(s.plan(Lang::Pl).apply(&mut g).unwrap_err().contains("no \"intro\""));
        assert!(s.plan(Lang::Pl).check_step("S").is_ok());
        assert!(s.plan(Lang::Pl).check_step("Other").unwrap_err().contains("steps[\"Other\"].pl"));
    }
}
