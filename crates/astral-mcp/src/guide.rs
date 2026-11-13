//! Guide mode: a test run written up as a user guide (`guide.md`, `guide.html`).
//!
//! `astral.test(name, fn, {record, guide: {lang, title, intro}})` runs the
//! flow like any test, with the action markers captioned in the guide's
//! language, and writes the guide next to `report.html`: a title, the intro,
//! one section per step with a numbered instruction and a screenshot per
//! action, a final result and a link to the recording. Both files are built
//! from the sealed report (secrets already masked), name images by their file
//! name inside the run folder and reference nothing outside it.

use std::fmt::Write as _;

use serde_json::Value;

use crate::capture::clean_text;
use crate::report_html::esc;
use crate::testrun::{GuideInfo, Report, Status, Step};

/// File names of the guide inside the run folder.
pub const GUIDE_MD: &str = "guide.md";
pub const GUIDE_HTML: &str = "guide.html";

const MAX_TITLE: usize = 120;
const MAX_INTRO: usize = 4000;

/// Captions and guide labels are written in one of these.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Lang {
    #[default]
    En,
    Es,
}

impl Lang {
    /// `es`, `es-MX`, `ES_ar` → Spanish; anything else → English.
    #[must_use]
    pub fn from_code(code: &str) -> Self {
        let primary = code
            .trim()
            .split(['-', '_'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        if primary == "es" {
            Self::Es
        } else {
            Self::En
        }
    }

    fn pick<'a>(self, en: &'a str, es: &'a str) -> &'a str {
        match self {
            Self::En => en,
            Self::Es => es,
        }
    }
}

/// The `guide` option of `astral.test`, validated.
///
/// # Errors
///
/// A message for the agent when `guide` is not an object or a field is not text.
pub fn parse_option(v: &Value) -> Result<Option<GuideInfo>, String> {
    let o = match v {
        Value::Null => return Ok(None),
        Value::Object(o) => o,
        _ => {
            return Err("guide must be an object like {lang: 'es', title: '…', intro: '…'}".into())
        }
    };
    let text = |k: &str, max: usize, multiline: bool| -> Result<Option<String>, String> {
        match o.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::String(s)) => {
                Ok(Some(clean_text(s, max, multiline)).filter(|t| !t.trim().is_empty()))
            }
            Some(_) => Err(format!("guide.{k} must be text")),
        }
    };
    let lang: String = text("lang", 16, false)?
        .map(|l| {
            l.chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
                .collect::<String>()
        })
        .filter(|l| !l.is_empty())
        .unwrap_or_else(|| "en".into());
    Ok(Some(GuideInfo {
        md: GUIDE_MD.into(),
        html: GUIDE_HTML.into(),
        lang,
        title: text("title", MAX_TITLE, false)?,
        intro: text("intro", MAX_INTRO, true)?,
    }))
}

/// The instruction for typing into a secret field: never the value.
/// `password` is a password field; anything else secret (one-time code, card)
/// is "the value".
#[must_use]
pub fn secret_caption(lang: Lang, password: bool, name: &str) -> String {
    match (lang, password) {
        (Lang::En, true) => format!("type your password in «{name}»"),
        (Lang::En, false) => format!("type the value in «{name}»"),
        (Lang::Es, true) => format!("escribe tu contraseña en «{name}»"),
        (Lang::Es, false) => format!("escribe el valor en «{name}»"),
    }
}

/// Upper-case the first letter: `click «Save»` → `Click «Save»`.
#[must_use]
pub fn sentence_case(s: &str) -> String {
    let mut c = s.trim().chars();
    c.next()
        .map_or_else(String::new, |f| f.to_uppercase().chain(c).collect())
}

/// One screenshot as the guide names it: a plain file name or a relative path
/// inside the run folder, never absolute and never leaving it.
#[allow(clippy::case_sensitive_file_extension_comparisons)] // Astral writes lowercase names
fn safe_file(f: &str) -> Option<&str> {
    let ok = !f.is_empty()
        && !f.starts_with('/')
        && !f.contains("..")
        && !f.contains('\\')
        && !f.contains(':')
        && f.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '/'));
    (ok && f.ends_with(".png")).then_some(f)
}

/// Text as Markdown shows it literally: `<` and `>` as entities (no raw HTML),
/// markup characters backslash-escaped (`|` and `$` too, for tables and math),
/// a `#` that starts a line or sits right before a digit (a work-item link in
/// Azure DevOps), and a line-start `:`, `-`, `+`, `=` or `<digits>.` (lists,
/// setext headings, emoji and definition syntax).
fn md(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 8);
    for (i, l) in s.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        let l = l.trim_end_matches('\r');
        let body = l.trim_start();
        let lead = &l[..l.len() - body.len()];
        out.push_str(lead);
        let mut chars = body.chars().peekable();
        let first = body.chars().next();
        if matches!(first, Some('#' | ':' | '-' | '+' | '=')) {
            out.push('\\');
        }
        let digits = body.chars().take_while(char::is_ascii_digit).count();
        let mut at = 0;
        while let Some(c) = chars.next() {
            let ordered_dot = matches!(c, '.' | ')') && digits > 0 && at == digits;
            let hash_digit = c == '#' && chars.peek().is_some_and(char::is_ascii_digit);
            match c {
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '\\' | '[' | ']' | '!' | '`' | '*' | '_' | '|' | '$' | '~' => {
                    out.push('\\');
                    out.push(c);
                }
                '#' if hash_digit && at != 0 => {
                    out.push('\\');
                    out.push(c);
                }
                '.' | ')' if ordered_dot => {
                    out.push('\\');
                    out.push(c);
                }
                _ => out.push(c),
            }
            at += 1;
        }
    }
    out
}

/// Do the shots of this run stand in for screenshots (an engine that does not render)?
fn no_screenshots(r: &Report) -> bool {
    let dom = |f: &str| f.ends_with(".dom.txt");
    r.steps.iter().any(|st| st.actions.iter().any(|a| a.shot.as_deref().is_some_and(dom) || a.guide_shot.as_deref().is_some_and(dom)) || st.evidence.screenshots.iter().any(|s| dom(&s.file)))
}

fn no_screenshots_note(lang: Lang) -> &'static str {
    lang.pick("Screenshots are not available: the browser engine of this run does not render pages.", "No hay capturas de pantalla: el motor del navegador de esta ejecución no dibuja páginas.")
}

/// Markdown-safe single line (no line breaks, no leading `#`).
fn line(s: &str) -> String {
    s.replace(['\n', '\r'], " ").trim().to_owned()
}

fn step_title(st: &Step, lang: Lang) -> String {
    let n = line(&st.name);
    if n.is_empty() {
        format!("{} {}", lang.pick("Step", "Paso"), st.index)
    } else {
        n
    }
}

/// The step's final screenshot (`final`, taken at its end), if any.
fn final_shot(st: &Step) -> Option<&str> {
    st.evidence
        .screenshots
        .iter()
        .rev()
        .find(|s| s.auto && s.name != "failure")
        .or_else(|| st.evidence.screenshots.last())
        .map(|s| s.file.as_str())
        .and_then(safe_file)
}

/// What a step shows in the guide: its numbered instructions with their screenshots.
struct Item<'a> {
    text: String,
    shot: Option<&'a str>,
}

fn items(st: &Step) -> Vec<Item<'_>> {
    st.actions
        .iter()
        .filter_map(|a| {
            let cap = a
                .guide_caption
                .as_deref()
                .or(a.caption.as_deref())
                .map(str::trim)
                .filter(|c| !c.is_empty())?;
            Some(Item {
                text: sentence_case(&line(cap)),
                shot: a.guide_shot.as_deref().or(a.shot.as_deref()).and_then(safe_file),
            })
        })
        .collect()
}

/// `step N failed` text, or `None` when the run completed.
fn warning(r: &Report, lang: Lang) -> Option<String> {
    if r.status != Status::Failed {
        return None;
    }
    Some(match r.steps.iter().find(|s| s.status == Status::Failed) {
        Some(f) => match lang {
            Lang::En => format!("This walkthrough did not complete: step {} failed. Do not publish this guide as it is.", f.index),
            Lang::Es => format!("Este recorrido no se completó: falló el paso {}. No publiques esta guía tal como está.", f.index),
        },
        None => lang.pick("This walkthrough did not complete: the test failed. Do not publish this guide as it is.", "Este recorrido no se completó: la prueba falló. No publiques esta guía tal como está.").to_owned(),
    })
}

fn recording(r: &Report) -> Option<&str> {
    let v = r.video.as_ref()?;
    v.mp4
        .as_deref()
        .or(v.file.as_deref())
        .filter(|f| matches!(*f, "recording.mp4" | "recording.png"))
}

/// The title and intro as stored, with the test's name as the title fallback.
fn head(r: &Report) -> (String, Option<&str>) {
    let g = r.guide.as_ref();
    let title = g
        .and_then(|g| g.title.as_deref())
        .map_or_else(|| line(&r.name), line);
    (title, g.and_then(|g| g.intro.as_deref()))
}

fn lang_of(r: &Report) -> Lang {
    Lang::from_code(r.guide.as_ref().map_or("en", |g| g.lang.as_str()))
}

/// The page title: the guide's title, else the test's name, on one line.
#[must_use]
pub fn title(r: &Report) -> String {
    head(r).0
}

/// The guide as Markdown, with images named by their file name in the run folder.
#[must_use]
pub fn markdown(r: &Report) -> String {
    markdown_with(r, &|f| f.to_owned(), MdOpts::FULL)
}

/// What [`markdown_with`] leaves in.
#[derive(Debug, Clone, Copy)]
pub struct MdOpts {
    /// The link to the recording.
    pub recording: bool,
    /// The `# Title` heading (a wiki shows the page title itself).
    pub title: bool,
    /// The screenshots of a step in which a secret was typed. Off, such a step
    /// keeps its instructions but shows no picture: the screenshots taken
    /// after typing show the form with what was typed in it.
    pub secret_shots: bool,
}

impl MdOpts {
    /// The guide as written next to the report.
    pub const FULL: Self = Self {
        recording: true,
        title: true,
        secret_shots: true,
    };
}

/// A masked value was typed in this step (the report marks it with [`MASK`]).
fn typed_secret(st: &Step) -> bool {
    st.actions
        .iter()
        .any(|a| a.detail.as_deref() == Some(crate::testrun::MASK))
}

/// The guide as Markdown for a place other than the run folder: `image` maps
/// each screenshot's file name to the link written for it.
#[must_use]
pub fn markdown_with(r: &Report, image: &dyn Fn(&str) -> String, opts: MdOpts) -> String {
    let lang = lang_of(r);
    let (title, intro) = head(r);
    let mut m = if opts.title {
        format!("# {}\n\n", md(&title))
    } else {
        String::new()
    };
    if let Some(w) = warning(r, lang) {
        let _ = write!(m, "> **{}** {w}\n\n", lang.pick("Warning.", "Aviso."));
    }
    if let Some(i) = intro {
        let _ = write!(m, "{}\n\n", md(i.trim()));
    }
    if no_screenshots(r) {
        let _ = write!(m, "> {}\n\n", no_screenshots_note(lang));
    }
    let mut last_shot = None;
    for st in &r.steps {
        let _ = write!(m, "## {}. {}\n\n", st.index, md(&step_title(st, lang)));
        let mut its = items(st);
        let hide = !opts.secret_shots && typed_secret(st);
        if hide {
            for i in &mut its {
                i.shot = None;
            }
        }
        for (i, it) in its.iter().enumerate() {
            let _ = write!(m, "{}. {}\n\n", i + 1, md(&it.text));
            if let Some(f) = it.shot {
                let _ = write!(
                    m,
                    "   ![{}]({})\n\n",
                    lang.pick("Screenshot", "Captura de pantalla"),
                    image(f)
                );
            }
        }
        let fin = final_shot(st).filter(|_| !hide);
        if its.iter().all(|i| i.shot.is_none()) {
            if let Some(f) = fin {
                let _ = write!(
                    m,
                    "![{}]({})\n\n",
                    lang.pick("Screenshot", "Captura de pantalla"),
                    image(f)
                );
            }
        }
        if st.status == Status::Failed {
            let _ = write!(
                m,
                "> **{}**\n\n",
                lang.pick("This step failed.", "Este paso falló.")
            );
        }
        last_shot = if hide { None } else { fin.or(last_shot) };
    }
    let _ = write!(m, "## {}\n\n", lang.pick("Result", "Resultado"));
    match last_shot {
        Some(f) => {
            let _ = write!(
                m,
                "![{}]({})\n\n",
                lang.pick("Final result", "Resultado final"),
                image(f)
            );
        }
        None => {
            let _ = write!(
                m,
                "{}\n\n",
                lang.pick(
                    "No final screenshot was recorded.",
                    "No se guardó ninguna captura final."
                )
            );
        }
    }
    if let Some(f) = opts.recording.then(|| self::recording(r)).flatten() {
        let _ = writeln!(
            m,
            "[{}]({f})",
            lang.pick("Watch the recording", "Ver la grabación")
        );
    }
    m
}

/// One numbered instruction of a step and its screenshot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocItem {
    pub text: String,
    /// Screenshot file name inside the run folder.
    pub shot: Option<String>,
}

/// One step of a [`Doc`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocStep {
    /// `N. Step name`.
    pub heading: String,
    pub items: Vec<DocItem>,
    /// The step's final screenshot, when no instruction has one.
    pub fallback_shot: Option<String>,
    /// The "This step failed." line, when the step failed.
    pub failed: Option<String>,
}

/// A guide as structure, for the formats that are not Markdown (`docx`, a
/// self-contained HTML page). Built from the sealed report like the Markdown:
/// secrets are masked, and a step in which a masked value was typed has no
/// screenshots.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Doc {
    /// `en` or `es`.
    pub lang: &'static str,
    pub title: String,
    /// The "did not complete, do not publish" text of a failed run.
    pub warning: Option<(String, String)>,
    /// Intro paragraphs (blank-line separated in the source).
    pub intro: Vec<String>,
    pub note: Option<String>,
    pub steps: Vec<DocStep>,
    pub screenshot_alt: &'static str,
    pub result_heading: &'static str,
    pub result_alt: &'static str,
    /// The final screenshot, else `result_text` is shown.
    pub result_shot: Option<String>,
    pub result_text: &'static str,
}

/// The guide of `r` as a [`Doc`].
#[must_use]
pub fn doc(r: &Report) -> Doc {
    let lang = lang_of(r);
    let (title, intro) = head(r);
    let mut steps = Vec::new();
    let mut last_shot: Option<&str> = None;
    for st in &r.steps {
        let hide = typed_secret(st);
        let mut its = items(st);
        if hide {
            for i in &mut its {
                i.shot = None;
            }
        }
        let fin = final_shot(st).filter(|_| !hide);
        let fallback_shot = if its.iter().all(|i| i.shot.is_none()) {
            fin.map(str::to_owned)
        } else {
            None
        };
        steps.push(DocStep {
            heading: format!("{}. {}", st.index, step_title(st, lang)),
            items: its
                .into_iter()
                .map(|i| DocItem {
                    text: i.text,
                    shot: i.shot.map(str::to_owned),
                })
                .collect(),
            fallback_shot,
            failed: (st.status == Status::Failed)
                .then(|| lang.pick("This step failed.", "Este paso falló.").to_owned()),
        });
        last_shot = if hide { None } else { fin.or(last_shot) };
    }
    Doc {
        lang: if lang == Lang::Es { "es" } else { "en" },
        title,
        warning: warning(r, lang).map(|w| (lang.pick("Warning.", "Aviso.").to_owned(), w)),
        intro: intro
            .map(|i| {
                i.replace("\r\n", "\n")
                    .replace('\r', "\n")
                    .trim()
                    .split("\n\n")
                    .map(|p| p.trim().to_owned())
                    .filter(|p| !p.is_empty())
                    .collect()
            })
            .unwrap_or_default(),
        note: no_screenshots(r).then(|| no_screenshots_note(lang).to_owned()),
        steps,
        screenshot_alt: lang.pick("Screenshot", "Captura de pantalla"),
        result_heading: lang.pick("Result", "Resultado"),
        result_alt: lang.pick("Final result", "Resultado final"),
        result_shot: last_shot.map(str::to_owned),
        result_text: lang.pick(
            "No final screenshot was recorded.",
            "No se guardó ninguna captura final.",
        ),
    }
}

const STYLE: &str = "body{font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#1c1f24;background:#fff;margin:0}\
main{max-width:820px;margin:0 auto;padding:32px 20px 64px}h1{font-size:2rem;margin:0 0 .5em}h2{font-size:1.35rem;margin:2em 0 .6em;padding-top:.6em;border-top:1px solid #e3e6ea}\
ol{padding-left:1.4em}li{margin:1em 0}img{display:block;max-width:100%;margin:.7em 0 0;border:1px solid #d9dde2;border-radius:8px}\
.warn{background:#fff4e5;border:1px solid #f0b35a;border-left-width:6px;border-radius:8px;padding:12px 16px;margin:0 0 1.5em}\
.failed{color:#b3261e;font-weight:600}.intro{white-space:pre-wrap}a{color:#1a56db}";

/// The guide as a self-contained HTML page: inline CSS, images by relative file name.
#[must_use]
pub fn html(r: &Report) -> String {
    let lang = lang_of(r);
    let (title, intro) = head(r);
    let code = if lang == Lang::Es { "es" } else { "en" };
    let shot_alt = lang.pick("Screenshot", "Captura de pantalla");
    let mut h = format!(
        "<!doctype html><html lang=\"{code}\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'\">\
<title>{}</title><style>{STYLE}</style></head><body><main><h1>{}</h1>",
        esc(&title),
        esc(&title)
    );
    if let Some(w) = warning(r, lang) {
        let _ = write!(
            h,
            "<div class=\"warn\" role=\"alert\"><b>{}</b> {}</div>",
            lang.pick("Warning.", "Aviso."),
            esc(&w)
        );
    }
    if let Some(i) = intro {
        let _ = write!(h, "<p class=\"intro\">{}</p>", esc(i.trim()));
    }
    if no_screenshots(r) {
        let _ = write!(h, "<p class=\"warn\">{}</p>", esc(no_screenshots_note(lang)));
    }
    let mut last_shot = None;
    for st in &r.steps {
        let _ = write!(
            h,
            "<section><h2>{}. {}</h2>",
            st.index,
            esc(&step_title(st, lang))
        );
        let its = items(st);
        if !its.is_empty() {
            h.push_str("<ol>");
            for it in &its {
                let _ = write!(h, "<li>{}", esc(&it.text));
                if let Some(f) = it.shot {
                    let _ = write!(
                        h,
                        "<img src=\"{}\" alt=\"{shot_alt}\" loading=\"lazy\">",
                        esc(f)
                    );
                }
                h.push_str("</li>");
            }
            h.push_str("</ol>");
        }
        let fin = final_shot(st);
        if its.iter().all(|i| i.shot.is_none()) {
            if let Some(f) = fin {
                let _ = write!(
                    h,
                    "<img src=\"{}\" alt=\"{shot_alt}\" loading=\"lazy\">",
                    esc(f)
                );
            }
        }
        if st.status == Status::Failed {
            let _ = write!(
                h,
                "<p class=\"failed\">{}</p>",
                lang.pick("This step failed.", "Este paso falló.")
            );
        }
        h.push_str("</section>");
        last_shot = fin.or(last_shot);
    }
    let _ = write!(h, "<section><h2>{}</h2>", lang.pick("Result", "Resultado"));
    match last_shot {
        Some(f) => {
            let _ = write!(
                h,
                "<img src=\"{}\" alt=\"{}\">",
                esc(f),
                lang.pick("Final result", "Resultado final")
            );
        }
        None => {
            let _ = write!(
                h,
                "<p>{}</p>",
                lang.pick(
                    "No final screenshot was recorded.",
                    "No se guardó ninguna captura final."
                )
            );
        }
    }
    if let Some(f) = recording(r) {
        let _ = write!(
            h,
            "<p><a href=\"{}\">{}</a></p>",
            esc(f),
            lang.pick("Watch the recording", "Ver la grabación")
        );
    }
    h.push_str("</section></main></body></html>");
    h
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrun::{Action, Evidence, Shot, Video, MASK};

    fn action(caption: &str, shot: Option<&str>) -> Action {
        Action {
            tool: "click".into(),
            target: None,
            detail: None,
            ok: true,
            error: None,
            ms: 1,
            ts: 0,
            caption: Some(caption.into()),
            point: None,
            shot: shot.map(str::to_owned),
            navigated: false,
            guide_shot: None,
            guide_caption: None,
        }
    }

    fn step(index: usize, name: &str, status: Status, actions: Vec<Action>, fin: &str) -> Step {
        Step {
            index,
            name: name.into(),
            status,
            started_at: 0,
            ended_at: 0,
            duration_ms: 0,
            error: None,
            failed_assertion: None,
            assertions: vec![],
            actions,
            evidence: Evidence {
                screenshots: vec![Shot {
                    file: fin.into(),
                    name: "final".into(),
                    auto: true,
                    bytes: 1,
                    ts: 0,
                }],
                ..Evidence::default()
            },
        }
    }

    fn run(lang: &str, status: Status) -> Report {
        let mut r = Report::new(
            "20261104-153012-demo".into(),
            "Create account".into(),
            0,
            "run1".into(),
        );
        r.guide = Some(GuideInfo {
            md: GUIDE_MD.into(),
            html: GUIDE_HTML.into(),
            lang: lang.into(),
            title: Some("Cómo crear una cuenta".into()),
            intro: Some("Esta guía muestra el alta.".into()),
        });
        r.steps = vec![
            step(
                1,
                "Abrir la página",
                Status::Passed,
                vec![action(
                    "ve a http://127.0.0.1:4557/signup",
                    Some("01-step1-navigate.png"),
                )],
                "01-step1-final.png",
            ),
            step(
                2,
                "Rellenar el formulario",
                status,
                vec![
                    action(
                        "escribe «ana@example.com» en «Email»",
                        Some("02-step2-type.png"),
                    ),
                    action(
                        &format!("escribe «{MASK}» en «Password»"),
                        Some("03-step2-type.png"),
                    ),
                ],
                "04-step2-final.png",
            ),
        ];
        r.status = status;
        r
    }

    #[test]
    fn spanish_guide_structure() {
        let md = markdown(&run("es", Status::Passed));
        assert!(md.starts_with("# Cómo crear una cuenta\n"), "{md}");
        assert!(md.contains("Esta guía muestra el alta."));
        assert!(
            md.contains("## 1. Abrir la página") && md.contains("## 2. Rellenar el formulario")
        );
        assert!(
            md.contains("1. Ve a http://127.0.0.1:4557/signup")
                && md.contains("![Captura de pantalla](01-step1-navigate.png)")
        );
        assert!(md.contains("2. Escribe «••••••» en «Password»"));
        assert!(
            md.contains("## Resultado") && md.contains("![Resultado final](04-step2-final.png)")
        );
        assert!(!md.contains("Aviso."));
    }

    #[test]
    fn guide_shot_and_secret_wording_win_in_the_guide() {
        let mut r = run("es", Status::Passed);
        r.steps[1].actions[1].guide_caption = Some(secret_caption(Lang::Es, true, "Password"));
        r.steps[0].actions[0].guide_shot = Some("01-step1-click-before.png".into());
        let md = markdown(&r);
        assert!(md.contains("2. Escribe tu contraseña en «Password»") && !md.contains("••••••"), "{md}");
        assert!(md.contains("(01-step1-click-before.png)") && !md.contains("(01-step1-navigate.png)"), "{md}");
        assert_eq!(secret_caption(Lang::En, true, "Password"), "type your password in «Password»");
        assert_eq!(secret_caption(Lang::En, false, "Code"), "type the value in «Code»");
        assert_eq!(secret_caption(Lang::Es, false, "Código"), "escribe el valor en «Código»");
    }

    #[test]
    fn markdown_is_literal_and_html_is_not_injectable() {
        let mut r = run("en", Status::Passed);
        let evil = "<img src=x onerror=alert(1)> ![](http://evil.test/p.png) `x` *y* _z_ [a](b)";
        r.name = evil.into();
        r.guide.as_mut().unwrap().title = Some(evil.into());
        r.guide.as_mut().unwrap().intro = Some(format!("# {evil}\n{evil}"));
        r.steps[0].name = evil.into();
        r.steps[0].actions[0].caption = Some(format!("click «{evil}»"));
        let md = markdown(&r);
        assert!(!md.contains("<img") && !md.contains("![](") && !md.contains("[a](b)") && !md.contains("onerror=alert(1)>"), "{md}");
        assert!(md.contains("&lt;img src=x onerror=alert(1)&gt;") && md.contains("\\!\\[\\](http://evil.test/p.png)"), "{md}");
        assert!(md.contains("\\# &lt;img"), "{md}");
        let h = html(&r);
        assert!(!h.contains("<img src=x"), "{h}");
    }

    #[test]
    fn only_png_shots_and_a_note_when_nothing_renders() {
        let mut r = run("es", Status::Passed);
        r.steps[0].actions[0].shot = Some("01-step1-navigate.dom.txt".into());
        r.steps[0].evidence.screenshots[0].file = "02-step1-final.dom.txt".into();
        let md = markdown(&r);
        assert!(!md.contains(".dom.txt") && md.contains("No hay capturas de pantalla"), "{md}");
        assert!(html(&r).contains("No hay capturas de pantalla") && !html(&r).contains(".dom.txt"));
    }

    #[test]
    fn english_fallback_labels() {
        let md = markdown(&run("fr", Status::Passed));
        assert!(md.contains("## Result") && md.contains("![Screenshot]("));
    }

    #[test]
    fn only_relative_paths_and_no_external_urls() {
        let mut r = run("en", Status::Passed);
        r.steps[0].actions[0].shot = Some("/Users/me/secret.png".into());
        r.steps[1].actions[0].shot = Some("../x.png".into());
        r.video = Some(Video {
            mp4: Some("recording.mp4".into()),
            ..Video::default()
        });
        for out in [markdown(&r), html(&r)] {
            assert!(
                !out.contains("/Users/me") && !out.contains("../x.png"),
                "{out}"
            );
            assert!(
                !out.contains("src=\"http") && !out.contains("](http"),
                "{out}"
            );
            assert!(out.contains("recording.mp4"));
        }
        let h = html(&r);
        assert!(h.contains("<style>") && !h.contains("<link") && !h.contains("<script"));
    }

    #[test]
    fn markdown_with_maps_image_links_and_can_drop_the_recording() {
        let mut r = run("en", Status::Passed);
        r.video = Some(Video {
            mp4: Some("recording.mp4".into()),
            ..Video::default()
        });
        let md = markdown_with(&r, &|f| format!("/.attachments/x-{f}"), MdOpts { recording: false, title: false, secret_shots: true });
        assert!(md.contains("](/.attachments/x-") && !md.contains("recording.mp4"), "{md}");
        assert!(!md.starts_with("# "), "no title heading when asked: {md}");
        assert!(markdown_with(&r, &|f| f.to_owned(), MdOpts::FULL).contains("(recording.mp4)"));
    }

    #[test]
    fn secret_steps_can_drop_their_pictures() {
        let mut r = run("en", Status::Passed);
        let shots = |m: &str| m.matches("![").count();
        let all = markdown(&r);
        assert!(shots(&all) >= 2, "{all}");
        r.steps[0].actions[0].detail = Some(MASK.into());
        let hidden = markdown_with(&r, &|f| f.to_owned(), MdOpts { recording: true, title: true, secret_shots: false });
        let step1 = hidden.split("## 2.").next().unwrap();
        assert_eq!(shots(step1), 0, "step 1 typed a secret: {step1}");
        assert!(shots(&hidden) < shots(&all), "other steps keep theirs: {hidden}");
        assert_eq!(shots(&markdown(&r)), shots(&all), "guide.md next to the report is unchanged");
    }

    #[test]
    fn md_escapes_table_math_workitem_and_line_start_syntax() {
        for (input, want) in [
            ("a | b", "a \\| b"),
            ("costs $5 and $6", "costs \\$5 and \\$6"),
            ("see #123 now", "see \\#123 now"),
            ("#123", "\\#123"),
            ("a # b", "a # b"),
            (":smile: x", "\\:smile: x"),
            ("- item", "\\- item"),
            ("+ item", "\\+ item"),
            ("=== x", "\\=== x"),
            ("1. first", "1\\. first"),
            ("12. first", "12\\. first"),
            ("1) first", "1\\) first"),
            ("a ~~b~~ c", "a \\~\\~b\\~\\~ c"),
            ("see (1) there", "see (1) there"),
            ("version 1.2", "version 1.2"),
            ("line\n2. two", "line\n2\\. two"),
            ("end: ok - fine", "end: ok - fine"),
        ] {
            assert_eq!(md(input), want, "{input}");
        }
    }

    #[test]
    fn a_failed_run_carries_a_warning_marker() {
        assert!(markdown(&run("en", Status::Failed)).contains("did not complete"));
    }

    #[test]
    fn a_failed_run_carries_a_warning() {
        let md = markdown(&run("es", Status::Failed));
        assert!(
            md.contains("> **Aviso.** Este recorrido no se completó: falló el paso 2."),
            "{md}"
        );
        let mut r = run("en", Status::Failed);
        r.steps[1].status = Status::Failed;
        let md = markdown(&r);
        assert!(
            md.contains("This walkthrough did not complete: step 2 failed."),
            "{md}"
        );
        assert!(html(&r).contains("class=\"warn\""));
    }

    #[test]
    fn html_escapes_text() {
        let mut r = run("en", Status::Passed);
        r.guide.as_mut().unwrap().title = Some("<script>alert(1)</script>".into());
        assert!(!html(&r).contains("<script>alert"));
    }

    #[test]
    fn secrets_are_scrubbed_from_both_files() {
        let mut r = run("es", Status::Passed);
        r.steps[1].actions[1].caption = Some("escribe «hunter2hunter2» en «Password»".into());
        let sealed = r.sealed(&["hunter2hunter2".into()]);
        assert!(
            !markdown(&sealed).contains("hunter2hunter2")
                && !html(&sealed).contains("hunter2hunter2")
        );
        assert!(markdown(&sealed).contains(MASK));
    }

    #[test]
    fn option_parsing() {
        let g = parse_option(&serde_json::json!({"lang": "es-MX", "title": "T", "intro": "I"}))
            .unwrap()
            .unwrap();
        assert_eq!(
            (g.lang.as_str(), g.title.as_deref(), g.intro.as_deref()),
            ("es-MX", Some("T"), Some("I"))
        );
        assert_eq!(
            parse_option(&serde_json::json!({})).unwrap().unwrap().lang,
            "en"
        );
        assert!(parse_option(&serde_json::json!("es")).is_err());
        assert!(parse_option(&serde_json::json!({"lang": 3})).is_err());
        assert!(parse_option(&Value::Null).unwrap().is_none());
        assert_eq!(Lang::from_code("ES_ar"), Lang::Es);
        assert_eq!(Lang::from_code("fr"), Lang::En);
    }
}
