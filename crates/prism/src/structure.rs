//! What the document's own structure says — rung 2 of the ladder.
//!
//! HTML5 gives an author exactly three elements to state "this page is a
//! piece of writing": `<article>` or `<main>` around it, `<h1>` for its title,
//! `<p>` for its paragraphs. This reader reads those and nothing else. It does
//! not score `<div>`s by text density, class names or link ratio the way a
//! Readability-style extractor does; that is where honest reading of a
//! statement ends and guessing at one begins, and a page that made no
//! statement gets the floor.
//!
//! The same walk also produces the body for a rung-1 article whose JSON-LD
//! has no `articleBody` (most news sites), from the same root.

use scraper::ElementRef;

use crate::html::{text_of, Dom};
use crate::text::clean;

/// Fewest paragraphs and characters for the structure rung to call a page an
/// article. Three paragraphs and 500 characters is a short blog post; below
/// it, a `<main>` with an `<h1>` is as likely a landing page or a form.
pub(crate) const MIN_PARAGRAPHS: usize = 3;
pub(crate) const MIN_CHARS: usize = 500;

#[derive(Debug, Clone, Default)]
pub(crate) struct Body {
    pub markdown: String,
    pub paragraphs: usize,
    pub chars: usize,
}

#[derive(Debug, Default)]
pub(crate) struct Shape {
    /// `"article"` or `"main"` — which element the body was read from.
    pub root: Option<&'static str>,
    pub h1: Option<String>,
    pub body: Option<Body>,
    /// `<time datetime>` inside the root, or `itemprop="datePublished"`.
    pub published: Option<String>,
    /// `rel="author"` / `itemprop="author"` inside the root, or `<meta name=author>`.
    pub byline: Option<String>,
    pub has_article: bool,
    pub has_main: bool,
    pub has_h1: bool,
    pub has_time: bool,
}

impl Shape {
    /// The structure rung's one claim: this document is shaped like an article.
    pub(crate) fn is_article_shaped(&self) -> bool {
        self.root.is_some()
            && self.h1.is_some()
            && self
                .body
                .as_ref()
                .is_some_and(|b| b.paragraphs >= MIN_PARAGRAPHS && b.chars >= MIN_CHARS)
    }
}

pub(crate) fn read(dom: &Dom) -> Shape {
    let mut shape = Shape {
        has_article: dom.has("article"),
        has_main: dom.has("main"),
        has_h1: dom.has("h1"),
        has_time: dom.has("time[datetime]"),
        ..Shape::default()
    };

    // The root: the <article> with the most paragraph text, else <main>.
    let mut best: Option<(ElementRef<'_>, Body, &'static str)> = None;
    for (css, name) in [("article", "article"), ("main", "main")] {
        for el in dom.select(css) {
            let body = render(el);
            if body.paragraphs == 0 {
                continue;
            }
            if best.as_ref().is_none_or(|(_, b, _)| body.chars > b.chars) {
                best = Some((el, body, name));
            }
        }
        if best.is_some() {
            break;
        }
    }

    if let Some((root, body, name)) = best {
        shape.root = Some(name);
        shape.h1 = root
            .select(&crate::html::sel("h1"))
            .next()
            .map(text_of)
            .and_then(|t| clean(&t));
        shape.published = root
            .select(&crate::html::sel("time[datetime]"))
            .next()
            .and_then(|t| t.value().attr("datetime"))
            .and_then(clean);
        shape.byline = ["[rel~=\"author\"]", "[itemprop=\"author\"] [itemprop=\"name\"]", "[itemprop=\"author\"]"]
            .iter()
            .find_map(|css| root.select(&crate::html::sel(css)).next())
            .map(text_of)
            .and_then(|t| clean(&t));
        shape.body = Some(body);
    }

    // Document-wide fallbacks that are still statements, not guesses.
    if shape.h1.is_none() {
        shape.h1 = dom.select("h1").next().map(text_of).and_then(|t| clean(&t));
    }
    if shape.published.is_none() {
        shape.published = dom
            .select("meta[itemprop=\"datePublished\"]")
            .next()
            .and_then(|m| m.value().attr("content"))
            .and_then(clean);
    }
    if shape.byline.is_none() {
        shape.byline = dom.meta("author");
    }
    shape
}

/// Elements whose text is never body: code, chrome, controls, media.
const SKIP: &[&str] = &[
    "script", "style", "noscript", "template", "nav", "aside", "footer", "header", "form",
    "button", "input", "select", "textarea", "svg", "iframe", "figure", "table", "dialog",
    "menu", "video", "audio", "canvas", "object", "embed",
];

fn hidden(el: ElementRef<'_>) -> bool {
    let v = el.value();
    v.attr("hidden").is_some()
        || v.attr("aria-hidden") == Some("true")
        || matches!(
            v.attr("role"),
            Some("navigation" | "complementary" | "banner" | "contentinfo" | "search" | "dialog")
        )
}

/// Markdown for the block-level content under `root`.
pub(crate) fn render(root: ElementRef<'_>) -> Body {
    let mut body = Body::default();
    walk(root, &mut body);
    body.markdown = body.markdown.trim_end().to_string();
    body
}

fn walk(el: ElementRef<'_>, body: &mut Body) {
    for child in el.children() {
        let Some(ce) = ElementRef::wrap(child) else { continue };
        let tag = ce.value().name();
        if SKIP.contains(&tag) || hidden(ce) {
            continue;
        }
        match tag {
            "h1" => {}
            "h2" | "h3" | "h4" | "h5" | "h6" => {
                if let Some(t) = clean(&text_of(ce)) {
                    let level = tag.as_bytes()[1] - b'0';
                    body.markdown.push_str(&"#".repeat(level as usize));
                    body.markdown.push(' ');
                    body.markdown.push_str(&t);
                    body.markdown.push_str("\n\n");
                }
            }
            "p" => {
                if let Some(t) = clean(&text_of(ce)) {
                    body.paragraphs += 1;
                    body.chars += t.chars().count();
                    body.markdown.push_str(&t);
                    body.markdown.push_str("\n\n");
                }
            }
            "ul" | "ol" => {
                let before = body.markdown.len();
                walk(ce, body);
                if body.markdown.len() > before {
                    body.markdown.push('\n');
                }
            }
            "li" => {
                if let Some(t) = clean(&text_of(ce)) {
                    body.markdown.push_str("- ");
                    body.markdown.push_str(&t);
                    body.markdown.push('\n');
                }
            }
            "blockquote" => {
                if let Some(t) = clean(&text_of(ce)) {
                    body.markdown.push_str("> ");
                    body.markdown.push_str(&t);
                    body.markdown.push_str("\n\n");
                }
            }
            "pre" => {
                let code: String = ce.text().collect();
                let code = code.trim_matches('\n');
                if !code.trim().is_empty() {
                    body.markdown.push_str("```\n");
                    body.markdown.push_str(code);
                    body.markdown.push_str("\n```\n\n");
                }
            }
            "hr" => body.markdown.push_str("---\n\n"),
            _ => walk(ce, body),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn long(n: usize) -> String {
        "palabra ".repeat(n)
    }

    #[test]
    fn an_article_with_a_heading_and_paragraphs_is_article_shaped() {
        let html = format!(
            r#"<main><article><header><h1>Title</h1><a rel="author">Ada</a>
              <time datetime="2026-01-02T03:04:05Z">Jan</time></header>
              <p>{p}</p><p>{p}</p><p>{p}</p><nav><p>skip me</p></nav>
              <ul><li>one</li><li>two</li></ul><pre>code()</pre></article></main>"#,
            p = long(40)
        );
        let s = read(&Dom::parse(&html));
        assert!(s.is_article_shaped());
        assert_eq!(s.root, Some("article"));
        assert_eq!(s.h1.as_deref(), Some("Title"));
        assert_eq!(s.byline.as_deref(), Some("Ada"));
        assert_eq!(s.published.as_deref(), Some("2026-01-02T03:04:05Z"));
        let b = s.body.unwrap();
        assert_eq!(b.paragraphs, 3);
        assert!(!b.markdown.contains("skip me"));
        assert!(b.markdown.contains("- one\n- two\n"));
        assert!(b.markdown.contains("```\ncode()\n```"));
    }

    #[test]
    fn a_main_with_too_little_text_is_not_an_article() {
        let s = read(&Dom::parse("<main><h1>Welcome</h1><p>Hi.</p><p>Bye.</p></main>"));
        assert!(!s.is_article_shaped());
        assert_eq!(s.root, Some("main"), "the body is still read; only the claim is withheld");
    }

    #[test]
    fn paragraphs_outside_any_root_are_never_a_body() {
        let html = format!("<body><h1>T</h1><p>{p}</p><p>{p}</p><p>{p}</p></body>", p = long(50));
        let s = read(&Dom::parse(&html));
        assert!(s.body.is_none());
        assert!(!s.is_article_shaped());
        assert_eq!(s.h1.as_deref(), Some("T"));
    }

    #[test]
    fn the_largest_article_wins_over_cards() {
        let html = format!(
            "<article><p>card</p></article><article><h1>Real</h1><p>{p}</p><p>{p}</p><p>{p}</p></article>",
            p = long(40)
        );
        let s = read(&Dom::parse(&html));
        assert_eq!(s.h1.as_deref(), Some("Real"));
        assert_eq!(s.body.unwrap().paragraphs, 3);
    }

    #[test]
    fn hidden_regions_are_skipped() {
        let s = read(&Dom::parse(
            r#"<main><h1>T</h1><div hidden><p>no</p></div><div role="navigation"><p>no</p></div><p>yes</p></main>"#,
        ));
        assert_eq!(s.body.unwrap().markdown, "yes");
    }
}
