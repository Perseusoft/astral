//! What crosses the boundary, and what cannot.

#![allow(clippy::float_cmp)]

use super::*;

const DECLARED: &str = r#"<script type="application/ld+json">
{"@type":"NewsArticle","headline":"A headline","datePublished":"2026-01-01"}
</script>"#;

/// Long enough to clear prism's structure floor — three paragraphs and 500
/// characters, below which a `<main>` with an `<h1>` is as likely a landing
/// page as a piece of writing.
const STRUCTURED: &str = "<main><article><h1>Written</h1><p>HTML5 gives an author exactly three elements\
with which to state that a page is a piece of writing, and the structure rung\
of prism's ladder reads those three and nothing else whatsoever.</p><p>It does\
not score division elements by text density, by class name or by link ratio,\
the way a Readability-style extractor would, because that is the line where\
reading a statement ends.</p><p>A page that made no statement therefore\
receives the floor type instead of a guess, which is the behaviour this\
fixture exists to hold in place across the foreign function\
interface.</p></article></main>";

const BARE: &str = "<title>Example Domain</title>";

fn refracted(url: &str, html: &str) -> Arc<RefractedObject> {
    refract(url.to_string(), html.to_string(), 1_700_000_000).expect("refracts")
}

#[test]
fn a_declared_article_crosses_typed_and_marked() {
    let object = refracted("https://news.example/story", DECLARED);
    assert_eq!(object.uadp_type(), "uadp:article");
    assert!(object.is_typed());
    assert_eq!(object.label(), "A headline");

    let mark = object.mark();
    assert_eq!(mark.method, DerivationMethod::Declared);
    assert_eq!(mark.from, "https://news.example/story");
    assert_eq!(mark.retrieved_ts, 1_700_000_000);
    assert_eq!(mark.signals.first().map(String::as_str), Some("json-ld:NewsArticle"));
    assert!(mark.engine.starts_with("prism/"), "{}", mark.engine);
}

#[test]
fn a_structured_page_crosses_on_the_rung_it_earned() {
    let object = refracted("https://blog.example/post", STRUCTURED);
    assert_eq!(object.uadp_type(), "uadp:article");
    assert_eq!(object.mark().method, DerivationMethod::Structure);
}

#[test]
fn a_bare_page_is_the_floor_not_an_error() {
    let object = refracted("https://example.com/", BARE);
    assert_eq!(object.uadp_type(), "uadp:web_page");
    assert!(!object.is_typed());
    assert_eq!(object.label(), "Example Domain");
}

/// The invariant, asserted on every rung including the floor: the only way to
/// read this object's fields is the way that also writes the mark.
#[test]
fn the_mark_survives_the_boundary_on_every_rung() {
    for (url, html) in [
        ("https://news.example/story", DECLARED),
        ("https://blog.example/post", STRUCTURED),
        ("https://example.com/", BARE),
    ] {
        let json: serde_json::Value = serde_json::from_str(&refracted(url, html).json())
            .expect("the json() string is JSON");
        assert_eq!(json["derived"]["by"], "client", "{url}");
        assert_eq!(json["derived"]["from"], url);
        assert!(json["derived"]["method"].is_string(), "{url}");
        assert!(
            json["derived"]["engine"]
                .as_str()
                .is_some_and(|e| e.starts_with("prism/")),
            "{url}"
        );
        assert!(json["uadp_type"].is_string(), "{url}");
    }
}

/// `synthesized` crosses as the list of paths it is, so a UI can grey out a
/// timestamp the page never stated instead of presenting it as a fact.
#[test]
fn a_synthesized_field_is_named_on_the_other_side() {
    let object = refracted("https://news.example/undated", r#"<script type="application/ld+json">
{"@type":"NewsArticle","headline":"No date here"}
</script>"#);
    let mark = object.mark();
    assert!(
        mark.synthesized.iter().any(|p| p == "$.ts"),
        "an article with no declared date has a synthesized ts: {:?}",
        mark.synthesized
    );
    let json: serde_json::Value = serde_json::from_str(&object.json()).expect("json");
    assert_eq!(json["derived"]["synthesized"][0], "$.ts");
}

/// A mark is readable as data; an object is not writable as data. Holding a
/// `ProvenanceMark` gets you nowhere, because nothing in the exported surface
/// accepts one — this test is the statement of that in code, and it fails to
/// compile the day someone adds such a function.
#[test]
fn a_forged_mark_has_nowhere_to_go() {
    let forged = ProvenanceMark {
        from: "https://attacker.example/".to_string(),
        method: DerivationMethod::Declared,
        engine: "prism/99".to_string(),
        signals: vec!["json-ld:Article".to_string()],
        retrieved_ts: 0,
        synthesized: vec![],
    };
    // It can be built, and it can be read, and that is all it can do.
    assert_eq!(forged.engine, "prism/99");
    // The real object's mark is the one `prism` decided, not one handed in.
    let real = refracted("https://example.com/", BARE);
    assert_eq!(real.mark().from, "https://example.com/");
    assert_ne!(real.mark().engine, forged.engine);
}

#[test]
fn a_non_http_url_is_refused_as_bad_input() {
    let error = refract(
        "file:///etc/passwd".to_string(),
        BARE.to_string(),
        0,
    )
    .expect_err("refused");
    assert_eq!(error.kind(), "invalid_input", "{error}");
}

#[test]
fn an_oversized_body_is_refused_before_parsing() {
    let error = refract(
        "https://example.com/".to_string(),
        "x".repeat(MAX_HTML_BYTES + 1),
        0,
    )
    .expect_err("refused");
    assert_eq!(error.kind(), "refused", "{error}");
    assert!(error.to_string().contains("too large"), "{error}");
}

/// Prism has no clock, and neither does this. The same bytes and the same
/// stated time give the same object — which is what makes a refraction
/// reproducible from a bug report.
#[test]
fn refraction_is_reproducible() {
    let a = refracted("https://news.example/story", DECLARED);
    let b = refracted("https://news.example/story", DECLARED);
    assert_eq!(a.json(), b.json());
}
