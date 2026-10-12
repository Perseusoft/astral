//! Prism — undifferentiated web content in, typed UADP objects out.
//!
//! A prism takes white light and separates it into a spectrum. This crate
//! takes a page that does not publish UADP and separates it into one UADP
//! object of the type the page can honestly be said to have, marked so that
//! no client can mistake it for something a service published.
//!
//! # The fidelity ladder
//!
//! Most of the web already publishes structured data. For a large share of
//! real pages a faithful UADP object can be derived *deterministically* — no
//! model, no guessing, no cost, and the same bytes give the same object. The
//! rungs, from the most trustworthy signal to the least, and where each one
//! stops being honest:
//!
//! 1. **Declared** ([`Method::Declared`]) — the publisher said what the page
//!    is. schema.org JSON-LD first (hundreds of types, the richest fields),
//!    OpenGraph second (a dozen types, enough for article / video / product).
//!    Honest as far as the publisher is: this crate maps the declaration, it
//!    does not check it. A declaration this crate has no table for (`Recipe`,
//!    `QAPage`, `Event`) is **not** rounded to the nearest type; the object is
//!    the floor with the declared type in `derived.signals`.
//! 2. **Structure** ([`Method::Structure`]) — the page said nothing, but it is
//!    built like an article: `<article>`/`<main>`, an `<h1>`, paragraphs. HTML5
//!    gives an author exactly those elements to say "this is writing", so
//!    reading them is still reading a statement. It yields `uadp:article` and
//!    nothing else: a product or a post cannot be read off shape without
//!    guessing. Nor does this rung score `<div>`s by text density the way a
//!    Readability-style extractor does — that is the line where reading ends
//!    and inference starts.
//! 3. **Model** ([`Method::Model`]) — a model reads the page. The last resort,
//!    and the only rung where a field can be *wrong* rather than *absent*.
//!    Not implemented here; the word exists so the rung has a name in the
//!    vocabulary and no implementation can skip the mark.
//!
//! Below the ladder is the floor, `uadp:web_page`: a URL, a title, a
//! description. Every page is at least that, and no page is made more than
//! that without evidence.
//!
//! # The mark
//!
//! Every object this crate produces carries a `derived` block ([`Mark`]) and
//! cannot be built without one: [`Derived`] has no public constructor and its
//! only serialization writes the mark. See [`mark`] and
//! `docs/UADP_Flexibility.md` §24 for what a client does with it.
//!
//! # Where it runs
//!
//! The same code runs on the user's device (the desktop's `prism_refract`
//! command, the mobile core) and on Astral's gateway (`crates/prism-service`,
//! which also keeps a shared cache of what it derived). The object is the same
//! either way; the mark's `by` word says which it was — see [`By`] — and
//! [`cache`] holds the two rules a shared cache needs: which URLs may become
//! a shared object at all, and what counts as the same request.
//!
//! # What this crate does not do
//!
//! It does not fetch. The caller hands it a [`Capture`] — URL, HTML, and when
//! it was retrieved — because fetching is already solved once, with an SSRF
//! guard and browser-shaped headers, in `uadp_client::browse` (the desktop's
//! `fetch_url` command, the mobile transports and the gateway service all use
//! it) and must not be solved twice.

#![forbid(unsafe_code)]

pub mod cache;
mod declared;
mod html;
mod jsonld;
pub mod mark;
mod opengraph;
mod structure;
mod text;
mod time;
pub mod types;
pub mod video;

use rayon::prelude::*;
use url::Url;

pub use mark::{By, Mark, Method, Signal};
pub use video::{PlayerParams, Provider, ProviderInfo, Sizing, TimeApi, VideoRef};
pub use types::{
    Article, Author, Derived, MediaItem, Money, Payload, Post, Product, Publisher, Seller, Variant,
    WebPage,
};

use crate::declared::{Built, Ctx};

/// Why a [`Capture`] could not be made.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum Error {
    /// The URL is not an absolute `http(s)` URL with a host. Derived objects
    /// carry their source as `derived.from` and `links[canonical]`, both of
    /// which a client turns into a link; neither may hold anything else.
    #[error("not an absolute http(s) URL: {0}")]
    InvalidUrl(String),
}

/// A page as fetched: where from, what came back, and when.
#[derive(Debug, Clone)]
pub struct Capture {
    url: Url,
    html: String,
    retrieved_ts: i64,
}

impl Capture {
    /// `retrieved_ts` is Unix seconds, stated by the caller. Prism has no
    /// clock, so refracting the same capture twice gives the same object.
    pub fn new(url: &str, html: impl Into<String>, retrieved_ts: i64) -> Result<Self, Error> {
        let parsed = Url::parse(url).map_err(|_| Error::InvalidUrl(url.to_string()))?;
        let ok = matches!(parsed.scheme(), "http" | "https") && parsed.host_str().is_some();
        if !ok {
            return Err(Error::InvalidUrl(url.to_string()));
        }
        Ok(Capture {
            url: parsed,
            html: html.into(),
            retrieved_ts,
        })
    }

    pub fn url(&self) -> &str {
        self.url.as_str()
    }

    pub fn html(&self) -> &str {
        &self.html
    }

    pub fn retrieved_ts(&self) -> i64 {
        self.retrieved_ts
    }
}

/// The transformer.
///
/// Its one piece of configuration is who it is: the [`By`] word every mark it
/// writes will carry. The code path is identical on a device and on a server;
/// only the word differs, and it is fixed when the prism is built so no call
/// site can forget it.
#[derive(Debug, Default, Clone, Copy)]
pub struct Prism {
    by: By,
}

impl Prism {
    /// A prism on the user's device: marks say `by: "client"`.
    pub fn new() -> Self {
        Prism { by: By::Client }
    }

    /// A prism on a server operated for the client: marks say `by: "gateway"`.
    /// See `UADP_Flexibility.md` §24.8 for what a reader may and may not assume
    /// about such an object.
    pub fn gateway() -> Self {
        Prism { by: By::Gateway }
    }

    /// The word this prism writes.
    pub fn by(&self) -> By {
        self.by
    }

    /// One page → one marked object. Never fails: when nothing on the page
    /// justifies a type, the result is the floor, `uadp:web_page`, and
    /// [`Derived::is_typed`] says so.
    pub fn refract(&self, capture: &Capture) -> Derived {
        let dom = html::Dom::parse(&capture.html);
        let og = opengraph::read(&dom);
        let shape = structure::read(&dom);
        let ld = jsonld::read(&dom);
        let ctx = Ctx {
            dom: &dom,
            og: &og,
            shape: &shape,
            ld: &ld,
            url: &capture.url,
            domain: domain_of(&capture.url),
        };
        let found = found_signals(&ld, &og, &shape, &dom, &capture.url);

        // Rung 1a — a schema.org entity this crate has a table for.
        if let Some((node, family)) = jsonld::main_entity(&ld, capture.url.as_str()) {
            return match declared::from_jsonld(node, family, &ctx) {
                Some(built) => finish(self.by, capture, &ctx, built, Method::Declared, found),
                // Declared, but missing what the type requires: say what was
                // declared, claim nothing more.
                None => {
                    let decisive = Signal::tagged("json-ld", node.types.first().map_or("unknown", String::as_str));
                    let built = declared::floor(&ctx, decisive);
                    finish(self.by, capture, &ctx, built, Method::Declared, found)
                }
            };
        }
        // A content declaration with no table (`Recipe`, `QAPage`…) ends the
        // search: OpenGraph's coarser word for the same page would be a
        // downgrade dressed as a type.
        if let Some(node) = ld.nodes.iter().find(|n| jsonld::declares_content(n)) {
            let decisive = Signal::tagged("json-ld", node.types.first().map_or("unknown", String::as_str));
            let built = declared::floor(&ctx, decisive);
            return finish(self.by, capture, &ctx, built, Method::Declared, found);
        }
        // Rung 1b — OpenGraph.
        if let Some(built) = declared::from_opengraph(&ctx) {
            return finish(self.by, capture, &ctx, built, Method::Declared, found);
        }
        // Rung 2 — the document is built like an article.
        if let Some(built) = declared::from_structure(&ctx) {
            return finish(self.by, capture, &ctx, built, Method::Structure, found);
        }
        // The floor.
        let decisive = Signal::tagged("html", "title");
        let built = declared::floor(&ctx, decisive);
        finish(self.by, capture, &ctx, built, Method::Declared, found)
    }

    /// Many pages → their objects, in input order, refracted in parallel.
    ///
    /// Parsing one page is single-threaded and takes microseconds to tens of
    /// milliseconds; a thread pool buys nothing for one page and everything
    /// for a feed, a search result set, or a crawl of a site section. See
    /// `examples/bench.rs` for the measurement.
    pub fn refract_all(&self, captures: &[Capture]) -> Vec<Derived> {
        captures.par_iter().map(|c| self.refract(c)).collect()
    }
}

fn domain_of(url: &Url) -> String {
    url.host_str()
        .unwrap_or_default()
        .trim_start_matches("www.")
        .to_ascii_lowercase()
}

/// Everything read off the page that bears on the decision, as tokens.
fn found_signals(
    ld: &jsonld::JsonLd,
    og: &opengraph::OpenGraph,
    shape: &structure::Shape,
    dom: &html::Dom,
    url: &Url,
) -> Vec<Signal> {
    let mut out: Vec<Signal> = Vec::new();
    let mut push = |s: Signal| {
        if !out.contains(&s) && out.len() < 24 {
            out.push(s);
        }
    };
    for node in &ld.nodes {
        for t in &node.types {
            push(Signal::tagged("json-ld", t));
        }
    }
    if ld.unparseable > 0 {
        push(Signal::tagged("json-ld", "unparseable"));
    }
    if let Some(kind) = &og.kind {
        push(Signal::tagged("og", kind));
    }
    if og.price.is_some() {
        push(Signal::tagged("og", "price"));
    }
    if og.video_url.is_some() {
        push(Signal::tagged("og", "video"));
    }
    for (present, name) in [
        (shape.has_article, "article"),
        (shape.has_main, "main"),
        (shape.has_h1, "h1"),
        (shape.has_time, "time"),
        (dom.lang().is_some(), "lang"),
    ] {
        if present {
            push(Signal::tagged("html", name));
        }
    }
    if dom.meta("description").is_some() {
        push(Signal::tagged("meta", "description"));
    }
    if dom.meta("author").is_some() {
        push(Signal::tagged("meta", "author"));
    }
    if dom.canonical().is_some() {
        push(Signal::tagged("link", "canonical"));
    }
    // The page's address is not the page, but it bears on the decision as much
    // as a meta tag does: `vimeo.com/22439234` is a video whatever the markup
    // says. The token is the provider's slug, so a reader can see which row of
    // `video::PROVIDERS` matched.
    if let Some(reference) = video::VideoRef::from_page_url(url.as_str()) {
        push(Signal::tagged("url", reference.provider().slug));
    }
    out
}

fn finish(by: By, capture: &Capture, ctx: &Ctx<'_>, built: Built, method: Method, found: Vec<Signal>) -> Derived {
    let Built {
        mut payload,
        ts,
        lang,
        label,
        decisive,
    } = built;
    let mut signals = vec![decisive.clone()];
    signals.extend(found.into_iter().filter(|s| *s != decisive));
    let mut mark = Mark::new(by, capture.url.as_str(), method, signals, capture.retrieved_ts);

    // A video page that did not state where its player lives, on a host whose
    // URL shape names a provider (`video::PROVIDERS`): the player URL follows
    // from the page's own address through a fixed table, so it is read, not
    // guessed, and the rung does not change. It is still not the publisher's
    // word, so it is flagged — the field exists because the Mini TV needs a
    // frame to open, and a client that wants only what the page said can tell
    // the difference. Pages that declared an `embedUrl` or an `og:video:url`
    // keep theirs untouched.
    if let Payload::MediaItem(item) = &mut payload {
        if item.embed_url.is_none() {
            if let Some(reference) = video::VideoRef::from_page_url(capture.url.as_str()) {
                item.embed_url = Some(reference.embed_url());
                mark = mark.with_synthesized("$.embed_url");
            }
        }
    }

    // `ts` means "published" on an article, a post or a media item; when the
    // page stated no date the base contract still needs one, and the retrieval
    // time stands in — flagged, so nobody reads it as a publication date. On a
    // product or a page `ts` means "as observed", and retrieval time is the fact.
    let ts = match ts {
        Some(t) => t,
        None => {
            if matches!(payload, Payload::Article(_) | Payload::Post(_) | Payload::MediaItem(_)) {
                mark = mark.with_synthesized("$.ts");
            }
            capture.retrieved_ts
        }
    };

    // The object's id is the page's canonical URL when it declares one on
    // the same host, else the URL it was fetched from, fragment dropped.
    let mut fetched = capture.url.clone();
    fetched.set_fragment(None);
    let canonical = ctx
        .dom
        .canonical()
        .or_else(|| ctx.og.url.clone())
        .filter(|c| Url::parse(c).ok().and_then(|u| u.host_str().map(str::to_string)) == capture.url.host_str().map(str::to_string))
        .unwrap_or_else(|| fetched.to_string());

    Derived::new(canonical, ts, label, lang, payload, mark)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const TS: i64 = 1_791_400_000;

    fn refract(url: &str, html: &str) -> Derived {
        Prism::new().refract(&Capture::new(url, html, TS).unwrap())
    }

    fn no_nulls(v: &Value) {
        match v {
            Value::Null => panic!("null in UADP+JSON"),
            Value::Array(a) => a.iter().for_each(no_nulls),
            Value::Object(o) => o.values().for_each(no_nulls),
            _ => {}
        }
    }

    #[test]
    fn a_capture_needs_an_absolute_http_url() {
        assert!(Capture::new("https://e.com/x", "", TS).is_ok());
        assert_eq!(
            Capture::new("file:///etc/passwd", "", TS).unwrap_err(),
            Error::InvalidUrl("file:///etc/passwd".into())
        );
        assert!(Capture::new("/relative", "", TS).is_err());
        assert!(Capture::new("javascript:alert(1)", "", TS).is_err());
    }

    #[test]
    fn an_empty_page_is_the_floor_and_still_marked() {
        let d = refract("https://www.example.com/", "");
        assert_eq!(d.uadp_type(), "uadp:web_page");
        assert!(!d.is_typed());
        assert_eq!(d.label(), "example.com");
        let v = d.to_json();
        assert_eq!(v["derived"]["by"], "client");
        assert_eq!(v["derived"]["from"], "https://www.example.com/");
        assert_eq!(v["derived"]["method"], "declared");
        assert_eq!(v["ts"], TS);
        assert!(v["derived"].get("synthesized").is_none(), "a page's ts is its observation time");
        no_nulls(&v);
    }

    #[test]
    fn a_declared_article_without_a_date_flags_its_ts() {
        let d = refract(
            "https://news.example/story",
            r#"<script type="application/ld+json">{"@type":"NewsArticle","headline":"H"}</script>"#,
        );
        assert_eq!(d.uadp_type(), "uadp:article");
        assert_eq!(d.mark().method(), Method::Declared);
        assert_eq!(d.mark().synthesized(), &["$.ts"]);
        assert_eq!(d.ts(), TS);
        assert_eq!(d.mark().signals().next(), Some("json-ld:NewsArticle"));
    }

    #[test]
    fn an_unmapped_declaration_is_the_floor_not_the_nearest_type() {
        let d = refract(
            "https://food.example/r",
            r#"<meta property="og:type" content="article"><title>Bread</title>
               <script type="application/ld+json">{"@type":"Recipe","name":"Bread"}</script>"#,
        );
        assert_eq!(d.uadp_type(), "uadp:web_page", "og:article must not win over json-ld:Recipe");
        assert_eq!(d.mark().signals().next(), Some("json-ld:Recipe"));
        assert!(d.mark().signals().any(|s| s == "og:article"));
    }

    #[test]
    fn a_declared_post_without_text_is_the_floor() {
        let d = refract(
            "https://social.example/1",
            r#"<title>x</title><script type="application/ld+json">{"@type":"SocialMediaPosting","author":{"name":"a"}}</script>"#,
        );
        assert_eq!(d.uadp_type(), "uadp:web_page");
        assert_eq!(d.mark().signals().next(), Some("json-ld:SocialMediaPosting"));
    }

    #[test]
    fn structure_is_consulted_only_when_nothing_was_declared() {
        let p = "palabra ".repeat(40);
        let html = format!("<main><article><h1>T</h1><p>{p}</p><p>{p}</p><p>{p}</p></article></main>");
        let d = refract("https://blog.example/post", &html);
        assert_eq!(d.uadp_type(), "uadp:article");
        assert_eq!(d.mark().method(), Method::Structure);
        assert_eq!(d.mark().signals().next(), Some("html:article"));

        // The same body under og:type=website is still structure, not declared.
        let d = refract(
            "https://blog.example/post",
            &format!(r#"<meta property="og:type" content="website">{html}"#),
        );
        assert_eq!(d.mark().method(), Method::Structure);

        // Paragraphs with no <article>/<main> make no statement.
        let d = refract("https://blog.example/post", &format!("<h1>T</h1><p>{p}</p><p>{p}</p><p>{p}</p>"));
        assert_eq!(d.uadp_type(), "uadp:web_page");
    }

    #[test]
    fn the_id_is_the_canonical_url_only_on_the_same_host() {
        let d = refract(
            "https://e.com/a?utm=1#frag",
            r#"<link rel="canonical" href="https://e.com/a">"#,
        );
        assert_eq!(d.id(), "https://e.com/a");
        let d = refract(
            "https://e.com/a#frag",
            r#"<link rel="canonical" href="https://other.example/a">"#,
        );
        assert_eq!(d.id(), "https://e.com/a", "a foreign canonical is not this page's id");
    }

    /// Same bytes, same object, different word: the only thing a gateway
    /// prism changes is who it says ran it.
    #[test]
    fn a_gateway_prism_writes_gateway_and_changes_nothing_else() {
        let cap = Capture::new(
            "https://news.example/story",
            r#"<script type="application/ld+json">{"@type":"NewsArticle","headline":"H","datePublished":"2026-01-01"}</script>"#,
            TS,
        )
        .unwrap();
        let mut on_device = Prism::new().refract(&cap).to_json();
        let on_server = Prism::gateway().refract(&cap).to_json();
        assert_eq!(on_device["derived"]["by"], "client");
        assert_eq!(on_server["derived"]["by"], "gateway");
        on_device["derived"]["by"] = json!("gateway");
        assert_eq!(on_device, on_server);
    }

    #[test]
    fn refract_all_keeps_input_order() {
        let caps: Vec<Capture> = (0..50)
            .map(|i| Capture::new(&format!("https://e.com/{i}"), format!("<title>{i}</title>"), TS).unwrap())
            .collect();
        let out = Prism::new().refract_all(&caps);
        assert_eq!(out.len(), 50);
        for (i, d) in out.iter().enumerate() {
            assert_eq!(d.label(), i.to_string());
        }
    }
}

/// Where the time goes inside one refraction — run on demand:
///
///     cargo test -p prism --release -- --ignored phase_timing --nocapture
///
/// Bounds what intra-document parallelism could save: the three readers are
/// independent and could run under `rayon::join`, but only the part of the
/// total they account for is on the table, and only `max(a, b, c)` of it
/// could be hidden.
#[cfg(test)]
mod phase_timing {
    use std::io::Read;
    use std::time::{Duration, Instant};

    #[test]
    #[ignore]
    fn phase_timing() {
        let dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
        let index: Vec<serde_json::Value> =
            serde_json::from_str(&std::fs::read_to_string(dir.join("index.json")).unwrap()).unwrap();
        let mut totals = [Duration::ZERO; 4];
        eprintln!("{:<22} {:>7} {:>9} {:>9} {:>9} {:>9}", "page", "KB", "parse", "og", "structure", "json-ld");
        for e in &index {
            let name = e["name"].as_str().unwrap();
            let gz = std::fs::read(dir.join(format!("{name}.html.gz"))).unwrap();
            let mut html = String::new();
            flate2::read::GzDecoder::new(&gz[..]).read_to_string(&mut html).unwrap();
            let mut best = [Duration::MAX; 4];
            for _ in 0..5 {
                let t = Instant::now();
                let dom = crate::html::Dom::parse(&html);
                let p = t.elapsed();
                let t = Instant::now();
                std::hint::black_box(crate::opengraph::read(&dom));
                let o = t.elapsed();
                let t = Instant::now();
                std::hint::black_box(crate::structure::read(&dom));
                let s = t.elapsed();
                let t = Instant::now();
                std::hint::black_box(crate::jsonld::read(&dom));
                let j = t.elapsed();
                for (b, d) in best.iter_mut().zip([p, o, s, j]) {
                    *b = (*b).min(d);
                }
            }
            for (tot, b) in totals.iter_mut().zip(best) {
                *tot += b;
            }
            let ms = |d: Duration| d.as_secs_f64() * 1e3;
            eprintln!(
                "{:<22} {:>7} {:>8.2}ms {:>8.2}ms {:>8.2}ms {:>8.2}ms",
                name,
                html.len() / 1024,
                ms(best[0]),
                ms(best[1]),
                ms(best[2]),
                ms(best[3])
            );
        }
        let ms = |d: Duration| d.as_secs_f64() * 1e3;
        let readers = totals[1] + totals[2] + totals[3];
        let widest = totals[1].max(totals[2]).max(totals[3]);
        eprintln!(
            "\ntotals over 17 pages: parse {:.1}ms, readers {:.1}ms (og {:.1} + structure {:.1} + json-ld {:.1}); \
             a perfect intra-document join could save at most {:.1}ms of {:.1}ms = {:.0}%",
            ms(totals[0]),
            ms(readers),
            ms(totals[1]),
            ms(totals[2]),
            ms(totals[3]),
            ms(readers - widest),
            ms(totals[0] + readers),
            100.0 * (readers - widest).as_secs_f64() / (totals[0] + readers).as_secs_f64()
        );
    }
}
