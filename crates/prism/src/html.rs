//! A parsed page and the handful of questions the readers ask it.

use std::collections::HashMap;

use scraper::{ElementRef, Html, Selector};

use crate::text::{clean, lang_tag};

/// One parsed document. Thin wrapper over `scraper::Html` so the readers share
/// the same selectors and the same text rules.
pub(crate) struct Dom {
    html: Html,
    /// Every `<meta>` with a `property` or `name`, indexed once. The OpenGraph
    /// reader asks for some twenty keys; before this index each key was a
    /// full DOM scan, and on a 1.4 MB page that was 15 ms of the 50 ms total.
    metas: HashMap<String, Vec<String>>,
}

/// A selector written in source; a parse failure here is a programming error.
pub(crate) fn sel(css: &str) -> Selector {
    Selector::parse(css).unwrap_or_else(|e| panic!("invalid selector {css:?}: {e:?}"))
}

impl Dom {
    pub(crate) fn parse(html: &str) -> Self {
        let html = Html::parse_document(html);
        let mut metas: HashMap<String, Vec<String>> = HashMap::new();
        for el in html.select(&sel("meta")) {
            let v = el.value();
            let Some(content) = v.attr("content").and_then(clean) else { continue };
            for key in [v.attr("property"), v.attr("name")].into_iter().flatten() {
                metas.entry(key.trim().to_string()).or_default().push(content.clone());
            }
        }
        Dom { html, metas }
    }

    pub(crate) fn select(&self, css: &str) -> impl Iterator<Item = ElementRef<'_>> {
        let s = sel(css);
        // Collect so the selector can be dropped; element refs borrow the DOM only.
        self.html.select(&s).collect::<Vec<_>>().into_iter()
    }

    /// `content` of the first `<meta>` whose `property` or `name` is `key`,
    /// non-empty. Many pages write OpenGraph with `name=` and Twitter cards
    /// with `property=`; asking for both costs nothing and reads both.
    pub(crate) fn meta(&self, key: &str) -> Option<String> {
        self.metas(key).into_iter().next()
    }

    /// Every non-empty `content` for `key`, in document order (`article:tag`
    /// repeats).
    pub(crate) fn metas(&self, key: &str) -> Vec<String> {
        self.metas.get(key).cloned().unwrap_or_default()
    }

    /// `<title>`, squashed.
    pub(crate) fn title(&self) -> Option<String> {
        self.select("head > title, title")
            .next()
            .and_then(|t| clean(&t.text().collect::<String>()))
    }

    /// `<html lang>`, when shaped like a tag.
    pub(crate) fn lang(&self) -> Option<String> {
        self.select("html")
            .next()
            .and_then(|h| h.value().attr("lang"))
            .and_then(lang_tag)
    }

    /// `<link rel="canonical" href>`, when absolute http(s).
    pub(crate) fn canonical(&self) -> Option<String> {
        self.select("link[rel=\"canonical\"]")
            .next()
            .and_then(|l| l.value().attr("href"))
            .and_then(clean)
            .filter(|h| h.starts_with("https://") || h.starts_with("http://"))
    }

    pub(crate) fn has(&self, css: &str) -> bool {
        self.select(css).next().is_some()
    }
}

/// Squashed text of an element and its descendants.
pub(crate) fn text_of(el: ElementRef<'_>) -> String {
    crate::text::squash(&el.text().collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = r#"<!doctype html><html lang="es_ES"><head>
      <title>  Hola
        mundo </title>
      <meta property="og:title" content="OG Hola">
      <meta name="description" content="  desc ">
      <meta property="article:tag" content="a"><meta property="article:tag" content="b">
      <link rel="canonical" href="https://e.com/x">
    </head><body><main><h1>H</h1><p>p</p></main></body></html>"#;

    #[test]
    fn reads_title_lang_canonical_and_metas() {
        let dom = Dom::parse(PAGE);
        assert_eq!(dom.title().as_deref(), Some("Hola mundo"));
        assert_eq!(dom.lang().as_deref(), Some("es-ES"));
        assert_eq!(dom.canonical().as_deref(), Some("https://e.com/x"));
        assert_eq!(dom.meta("og:title").as_deref(), Some("OG Hola"));
        assert_eq!(dom.meta("description").as_deref(), Some("desc"));
        assert_eq!(dom.metas("article:tag"), vec!["a", "b"]);
        assert_eq!(dom.meta("og:nope"), None);
        assert!(dom.has("main > h1"));
    }

    #[test]
    fn a_relative_canonical_is_not_a_canonical() {
        let dom = Dom::parse(r#"<link rel="canonical" href="/x">"#);
        assert_eq!(dom.canonical(), None);
    }
}
