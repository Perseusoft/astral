//! Prism against real pages.
//!
//! `fixtures/*.html.gz` are pages fetched on 2026-10-07 with browser-shaped
//! headers (`fixtures/index.json` records URL, size and what each one is for).
//! None of them was edited. `snapshots/*.json` is what prism produces for each,
//! checked in so a reviewer can read the result without running anything;
//! `PRISM_UPDATE_SNAPSHOTS=1 cargo test -p prism` rewrites them.
//!
//! The retrieval time is pinned so a refraction is reproducible: 1791400000
//! is 2026-10-07T19:06:40Z.

use std::fs;
use std::io::Read;
use std::path::PathBuf;

use prism::{Capture, Derived, Method, Payload, Prism};
use serde_json::Value;

const RETRIEVED_TS: i64 = 1_791_400_000;

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

fn load(name: &str) -> (String, String) {
    let index: Vec<Value> =
        serde_json::from_str(&fs::read_to_string(fixtures_dir().join("index.json")).unwrap()).unwrap();
    let entry = index
        .iter()
        .find(|e| e["name"] == name)
        .unwrap_or_else(|| panic!("{name} not in index.json"));
    let gz = fs::read(fixtures_dir().join(format!("{name}.html.gz"))).unwrap();
    let mut html = String::new();
    flate2::read::GzDecoder::new(&gz[..]).read_to_string(&mut html).unwrap();
    (entry["url"].as_str().unwrap().to_string(), html)
}

fn refract(name: &str) -> Derived {
    let (url, html) = load(name);
    Prism::new().refract(&Capture::new(&url, html, RETRIEVED_TS).unwrap())
}

/// Compare with the checked-in snapshot, or rewrite it on request.
fn snapshot(name: &str, derived: &Derived) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/snapshots/{name}.json"));
    let mut v = derived.to_json();
    // Bodies are long; keep the snapshot readable and the body's size visible.
    for key in ["body_md", "body"] {
        if let Some(Value::String(s)) = v.get(key) {
            let chars = s.chars().count();
            if chars > 600 {
                let head: String = s.chars().take(600).collect();
                v[key] = Value::String(format!("{head}… [{chars} chars]"));
            }
        }
    }
    if let Some(Value::Array(vs)) = v.get("variants") {
        if vs.len() > 3 {
            let shown: Vec<Value> = vs.iter().take(3).cloned().collect();
            let n = vs.len();
            v["variants"] = Value::Array(shown);
            v["variants_total"] = Value::from(n);
        }
    }
    let actual = serde_json::to_string_pretty(&v).unwrap() + "\n";
    if std::env::var_os("PRISM_UPDATE_SNAPSHOTS").is_some() {
        fs::write(&path, &actual).unwrap();
        return;
    }
    let expected = fs::read_to_string(&path).unwrap_or_else(|_| panic!("no snapshot {}; run with PRISM_UPDATE_SNAPSHOTS=1", path.display()));
    assert_eq!(actual, expected, "snapshot drift for {name}");
}

/// The invariants every derived object must hold, whatever the page.
fn assert_marked(d: &Derived, url: &str) {
    let v = d.to_json();
    for key in ["uadp_type", "uadp_version", "id", "ts", "label", "ext", "derived", "links"] {
        assert!(v.get(key).is_some(), "{key} missing");
    }
    assert_eq!(v["derived"]["by"], "client");
    assert_eq!(v["derived"]["from"], url);
    assert!(matches!(v["derived"]["method"].as_str(), Some("declared" | "structure")));
    assert!(v["derived"]["signals"].as_array().is_some_and(|s| !s.is_empty()));
    assert!(v["derived"]["engine"].as_str().unwrap().starts_with("prism/"));
    assert!(v["label"].as_str().unwrap().chars().count() <= 120);
    assert_eq!(v["ext"], serde_json::json!({}));
    fn no_nulls(v: &Value) {
        match v {
            Value::Null => panic!("null in UADP+JSON"),
            Value::Array(a) => a.iter().for_each(no_nulls),
            Value::Object(o) => o.values().for_each(no_nulls),
            _ => {}
        }
    }
    no_nulls(&v);
}

struct Expect {
    name: &'static str,
    uadp_type: &'static str,
    method: Method,
    decisive: &'static str,
}

const EXPECTATIONS: &[Expect] = &[
    // ── Rung 1a: JSON-LD ────────────────────────────────────────────────────
    Expect { name: "bbc_news", uadp_type: "uadp:article", method: Method::Declared, decisive: "json-ld:ReportageNewsArticle" },
    Expect { name: "guardian_news", uadp_type: "uadp:article", method: Method::Declared, decisive: "json-ld:NewsArticle" },
    Expect { name: "elpais_news", uadp_type: "uadp:article", method: Method::Declared, decisive: "json-ld:NewsArticle" },
    Expect { name: "wikipedia", uadp_type: "uadp:article", method: Method::Declared, decisive: "json-ld:Article" },
    Expect { name: "allbirds_product", uadp_type: "uadp:product", method: Method::Declared, decisive: "json-ld:ProductGroup" },
    Expect { name: "gymshark_product", uadp_type: "uadp:product", method: Method::Declared, decisive: "json-ld:ProductGroup" },
    Expect { name: "youtube_video", uadp_type: "uadp:media_item", method: Method::Declared, decisive: "json-ld:VideoObject" },
    Expect { name: "mastodon_post", uadp_type: "uadp:post", method: Method::Declared, decisive: "json-ld:SocialMediaPosting" },
    // ── Rung 1b: OpenGraph ──────────────────────────────────────────────────
    Expect { name: "vimeo_video", uadp_type: "uadp:media_item", method: Method::Declared, decisive: "og:video.other" },
    // ── Rung 2: structure ───────────────────────────────────────────────────
    Expect { name: "blog_og_only", uadp_type: "uadp:article", method: Method::Structure, decisive: "html:article" },
    // ── Declared, but a type this crate has no table for → the floor ────────
    Expect { name: "recipe_page", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "json-ld:Recipe" },
    Expect { name: "discourse_topic", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "json-ld:QAPage" },
    // ── Nothing declared, nothing article-shaped → the floor ────────────────
    Expect { name: "rust_blog", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "html:title" },
    Expect { name: "hn_item", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "html:title" },
    Expect { name: "reddit_post", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "html:title" },
    Expect { name: "cern_first_page", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "html:title" },
    Expect { name: "example_com", uadp_type: "uadp:web_page", method: Method::Declared, decisive: "html:title" },
];

#[test]
fn every_fixture_is_covered_and_every_object_is_marked() {
    let index: Vec<Value> =
        serde_json::from_str(&fs::read_to_string(fixtures_dir().join("index.json")).unwrap()).unwrap();
    assert_eq!(index.len(), EXPECTATIONS.len(), "a fixture without an expectation, or the reverse");
    for e in EXPECTATIONS {
        let (url, _) = load(e.name);
        let d = refract(e.name);
        assert_marked(&d, &url);
        assert_eq!(d.uadp_type(), e.uadp_type, "{}", e.name);
        assert_eq!(d.mark().method(), e.method, "{}", e.name);
        assert_eq!(d.mark().signals().next(), Some(e.decisive), "{}", e.name);
        snapshot(e.name, &d);
    }
}

#[test]
fn the_fraction_that_reached_each_rung() {
    let mut declared_typed = 0;
    let mut structure_typed = 0;
    let mut floor_declared_unmapped = 0;
    let mut floor_nothing = 0;
    for e in EXPECTATIONS {
        let d = refract(e.name);
        let from_declaration = d.mark().signals().next().unwrap().starts_with("json-ld:");
        match (d.is_typed(), d.mark().method(), from_declaration) {
            (true, Method::Declared, _) => declared_typed += 1,
            (true, Method::Structure, _) => structure_typed += 1,
            (true, Method::Model, _) => unreachable!("this crate never guesses"),
            (false, _, true) => floor_declared_unmapped += 1,
            (false, _, false) => floor_nothing += 1,
        }
    }
    eprintln!(
        "rung 1 (declared, typed): {declared_typed}/{total}; rung 2 (structure, typed): {structure_typed}/{total}; \
         floor after an unmapped declaration: {floor_declared_unmapped}/{total}; floor with nothing to read: {floor_nothing}/{total}",
        total = EXPECTATIONS.len()
    );
    // The argument for the design: most typed objects come from declarations.
    assert!(declared_typed > structure_typed);
    assert_eq!(declared_typed + structure_typed + floor_declared_unmapped + floor_nothing, EXPECTATIONS.len());
}

#[test]
fn bbc_article_fields_are_the_pages_own() {
    let d = refract("bbc_news");
    let Payload::Article(a) = d.payload() else { panic!() };
    assert_eq!(a.title, "The people who think AI might become conscious");
    assert_eq!(a.published_ts, Some(1_748_219_907));
    assert_eq!(a.source.as_ref().unwrap().name, "BBC News");
    assert!(a.body_md.as_ref().is_some_and(|b| b.len() > 2000), "body read from <article>");
    assert!(a.read_time_s.is_some());
    assert_eq!(d.lang(), Some("en-GB"));
    assert!(d.mark().synthesized().is_empty());
}

#[test]
fn elpais_body_comes_from_article_body_and_lang_from_in_language() {
    let d = refract("elpais_news");
    let Payload::Article(a) = d.payload() else { panic!() };
    assert_eq!(d.lang(), Some("es"));
    assert_eq!(a.section.as_deref(), Some("Tecnología"));
    assert_eq!(a.author.as_ref().unwrap().display_name, "Fiona Aquino");
    assert!(a.body_md.as_ref().unwrap().starts_with("Jefes de Estado"));
}

#[test]
fn shopify_product_group_yields_price_stock_rating_and_variants() {
    let d = refract("allbirds_product");
    let Payload::Product(p) = d.payload() else { panic!() };
    assert_eq!(p.title, "Men's Tree Runner");
    assert_eq!(p.price.as_ref().map(|m| (m.value, m.currency.as_str())), Some((100.0, "USD")));
    assert_eq!(p.in_stock, Some(true));
    assert_eq!(p.rating, Some(4.6), "merged from the rating-only block");
    assert_eq!(p.review_count, Some(9951));
    assert_eq!(p.variants.len(), 49);
    assert_eq!(p.images.len(), 4);
    assert_eq!(d.label(), "Men's Tree Runner — 100 USD");
    assert!(d.mark().synthesized().is_empty(), "a product's ts is observation time");
}

#[test]
fn youtube_video_is_a_media_item_with_what_the_page_declared_and_no_more() {
    let d = refract("youtube_video");
    let Payload::MediaItem(m) = d.payload() else { panic!() };
    assert!(m.title.starts_with("Rick Astley"));
    assert_eq!(m.release_ts, Some(1_256_453_853));
    assert!(m.thumbnail_url.as_ref().unwrap().contains("ytimg.com"));
    assert!(m.description.is_some(), "from og:description; the JSON-LD had none");
    assert_eq!(m.duration_s, None, "the served page declares no duration — none is invented");
    assert_eq!(d.to_json()["type"], "video");
}

#[test]
fn mastodon_post_body_is_plain_text_with_counts_and_handle() {
    let d = refract("mastodon_post");
    let Payload::Post(p) = d.payload() else { panic!() };
    assert!(p.body.starts_with("«Vous auriez la même en XXXS?»"));
    assert!(!p.body.contains('<'), "the declared text was HTML");
    let a = p.author.as_ref().unwrap();
    assert_eq!(a.display_name, "Plushtodon");
    assert_eq!(a.handle.as_deref(), Some("plushtodon@social.epfl.ch"));
    assert_eq!(a.id, "https://social.epfl.ch/@plushtodon");
    assert!(p.likes.is_some() || p.reposts.is_some() || p.replies_count.is_some());
    assert_eq!(d.ts(), 1_791_353_174);
}

#[test]
fn vimeo_without_json_ld_is_typed_from_opengraph_alone() {
    let d = refract("vimeo_video");
    let Payload::MediaItem(m) = d.payload() else { panic!() };
    assert_eq!(m.title, "The Mountain");
    assert!(m.thumbnail_url.is_some());
    assert_eq!(m.release_ts, None);
    // The page declared neither a release date nor a player URL. The date is
    // retrieval time and says so; the player URL comes from the page's own
    // address through `prism::video`, and says so too.
    assert_eq!(
        m.embed_url.as_deref(),
        Some("https://player.vimeo.com/video/22439234"),
        "resolved from the URL, not from the markup"
    );
    assert_eq!(
        d.mark().synthesized(),
        &["$.embed_url", "$.ts"],
        "both fields were filled without the publisher's word, and both are flagged"
    );
    assert!(d.mark().signals().any(|s| s == "url:vimeo"));
}

/// The declared `embedUrl` wins: when the publisher stated where the player
/// is, prism does not substitute its own form of the same thing.
#[test]
fn a_declared_embed_url_is_left_alone() {
    let d = refract("youtube_video");
    let Payload::MediaItem(m) = d.payload() else { panic!() };
    assert_eq!(
        m.embed_url.as_deref(),
        Some("https://www.youtube.com/embed/dQw4w9WgXcQ"),
        "the page's own words, not the nocookie form prism would have built"
    );
    assert!(d.mark().synthesized().is_empty());
    assert!(d.mark().signals().any(|s| s == "url:youtube"));
}

#[test]
fn a_blog_with_no_declarations_is_an_article_by_structure_only() {
    let d = refract("blog_og_only");
    let Payload::Article(a) = d.payload() else { panic!() };
    assert_eq!(a.title, "A Complete Guide to useEffect");
    assert!(a.body_md.as_ref().unwrap().contains("useEffect"));
    assert!(a.read_time_s.unwrap() > 600, "a long read");
    assert_eq!(d.mark().method(), Method::Structure);
}

#[test]
fn the_floor_says_what_it_is_and_what_it_saw() {
    // A Rust blog post with no <main>/<article>/<h1> and og:type=website: a real
    // article prism will not call one, because nothing on the page says so.
    let d = refract("rust_blog");
    let Payload::WebPage(w) = d.payload() else { panic!() };
    assert_eq!(w.title.as_deref(), Some("Demoting i686 Windows targets to std-only | Rust Blog"));
    assert!(d.mark().signals().any(|s| s == "og:website"));

    // Reddit served a bot wall; a client that typed this as a post would be lying.
    let d = refract("reddit_post");
    assert_eq!(d.label(), "Reddit - Prove your humanity");

    // Discourse declared QAPage; the signals carry the declaration prism had no table for.
    let d = refract("discourse_topic");
    let sigs: Vec<&str> = d.mark().signals().collect();
    assert_eq!(sigs[0], "json-ld:QAPage");
    assert!(sigs.contains(&"json-ld:Question"));

    // The recipe declared both Recipe and og:article; the finer declaration decided.
    let d = refract("recipe_page");
    assert_eq!(d.mark().signals().next(), Some("json-ld:Recipe"));
    assert!(d.mark().signals().any(|s| s == "og:article"));
}

#[test]
fn refract_all_matches_refract_one_by_one() {
    let caps: Vec<Capture> = EXPECTATIONS
        .iter()
        .map(|e| {
            let (url, html) = load(e.name);
            Capture::new(&url, html, RETRIEVED_TS).unwrap()
        })
        .collect();
    let parallel = Prism::new().refract_all(&caps);
    for (cap, d) in caps.iter().zip(&parallel) {
        assert_eq!(d.to_json(), Prism::new().refract(cap).to_json());
    }
}
