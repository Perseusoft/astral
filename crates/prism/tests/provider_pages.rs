//! One page per video provider, refracted — the `embed_url` end of
//! `prism::video`.
//!
//! `real_pages.rs` reads markup off pages fetched whole; this file reads the
//! other signal, the page's own address. The HTML here is therefore the
//! minimum that makes a page a video at all (`og:type` and a title, the way
//! every one of these sites declares it) and the URL is the real thing, taken
//! from the provider's own site on 2026-10-12. Keeping them out of
//! `tests/fixtures/` is deliberate: that directory is whole saved pages and
//! `every_fixture_is_covered_and_every_object_is_marked` expects one
//! expectation per file in it.
//!
//! `snapshots/provider_<slug>.json` is what prism produces for each, checked
//! in so a reviewer can read the result without running anything;
//! `PRISM_UPDATE_SNAPSHOTS=1 cargo test -p prism` rewrites them.

use std::fs;
use std::path::PathBuf;

use prism::{Capture, Derived, Method, Payload, Prism, VideoRef};
use serde_json::Value;

/// Same pinned retrieval time as `real_pages.rs`: 2026-10-07T19:06:40Z.
const RETRIEVED_TS: i64 = 1_791_400_000;

/// A page that declares itself a video and nothing else — which is all these
/// sites declare in common, and all that is needed to reach the rung where a
/// player URL is filled in.
fn video_page(title: &str) -> String {
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8">
        <meta property="og:type" content="video.other">
        <meta property="og:title" content="{title}">
        <title>{title}</title></head><body></body></html>"#
    )
}

fn refract(url: &str, html: &str) -> Derived {
    Prism::new().refract(&Capture::new(url, html, RETRIEVED_TS).unwrap())
}

fn snapshot(name: &str, derived: &Derived) {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/snapshots/{name}.json"));
    let actual = serde_json::to_string_pretty(&derived.to_json()).unwrap() + "\n";
    if std::env::var_os("PRISM_UPDATE_SNAPSHOTS").is_some() {
        fs::write(&path, &actual).unwrap();
        return;
    }
    let expected = fs::read_to_string(&path).unwrap_or_else(|_| {
        panic!("no snapshot {}; run with PRISM_UPDATE_SNAPSHOTS=1", path.display())
    });
    assert_eq!(actual, expected, "snapshot drift for {name}");
}

struct Page {
    slug: &'static str,
    url: &'static str,
    title: &'static str,
    embed_url: &'static str,
}

/// The page URL a user would be on, and the player URL that follows from it.
const PAGES: &[Page] = &[
    Page {
        slug: "youtube",
        url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
        title: "Big Buck Bunny 60fps 4K",
        embed_url: "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
    },
    Page {
        slug: "vimeo",
        url: "https://vimeo.com/76979871",
        title: "The New Vimeo Player",
        embed_url: "https://player.vimeo.com/video/76979871",
    },
    Page {
        slug: "dailymotion",
        url: "https://www.dailymotion.com/video/x8r4af3",
        title: "Ponad 7 mln euro dla dwóch Lokalnych Grup Działania",
        embed_url: "https://geo.dailymotion.com/player/x8lr5.html?video=x8r4af3",
    },
    Page {
        slug: "twitch",
        url: "https://www.twitch.tv/gamesdonequick",
        title: "Games Done Quick",
        embed_url: "https://player.twitch.tv/?channel=gamesdonequick",
    },
    Page {
        slug: "twitch_vod",
        url: "https://www.twitch.tv/videos/2898057450",
        title: "Shady Part of Me Any%",
        embed_url: "https://player.twitch.tv/?video=v2898057450",
    },
    Page {
        slug: "soundcloud",
        url: "https://soundcloud.com/forss/flickermood",
        title: "Flickermood by Forss",
        embed_url: "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fforss%2Fflickermood&visual=true",
    },
    Page {
        slug: "odysee",
        url: "https://odysee.com/@Blender:2/gaussian-splats,-dlss,-outliner,-and:f",
        title: "GAUSSIAN SPLATS, DLSS, Outliner, and more!",
        embed_url: "https://odysee.com/$/embed/gaussian-splats%2C-dlss%2C-outliner%2C-and/f",
    },
    Page {
        slug: "peertube",
        url: "https://framatube.org/w/kkGMgK9ZtnKfYAgnEtQxbv",
        title: "What is PeerTube?",
        embed_url: "https://framatube.org/videos/embed/kkGMgK9ZtnKfYAgnEtQxbv",
    },
];

/// A withheld provider has no page here because it has no route: the Mini TV
/// does not offer it and prism derives no player URL for it. See
/// `prism::video`'s `WITHHELD` for the measurement that withheld it.
#[test]
fn a_withheld_provider_gets_no_player_url_from_its_own_page() {
    let d = refract(
        "https://archive.org/details/BigBuckBunny_124",
        &video_page("Big Buck Bunny"),
    );
    assert_eq!(d.uadp_type(), "uadp:media_item", "it is still a declared video");
    let Payload::MediaItem(m) = d.payload() else { panic!() };
    assert_eq!(m.embed_url, None, "no row, no embed_url");
    assert!(d.mark().signals().all(|s| s != "url:archive"));
}

#[test]
fn every_provider_in_the_table_has_a_page_here() {
    let covered: Vec<&str> = PAGES.iter().map(|p| p.slug).collect();
    for p in prism::video::PROVIDERS {
        assert!(
            covered.contains(&p.slug),
            "{} is in the registry with no page to prove it resolves",
            p.slug
        );
    }
    assert_eq!(covered.len(), prism::video::PROVIDERS.len());
}

#[test]
fn a_video_page_gets_its_players_url_from_its_own_address() {
    for page in PAGES {
        let d = refract(page.url, &video_page(page.title));
        assert_eq!(d.uadp_type(), "uadp:media_item", "{}", page.url);
        assert_eq!(d.mark().method(), Method::Declared, "{}: no model, no guess", page.url);
        let Payload::MediaItem(m) = d.payload() else { panic!("{}", page.url) };
        assert_eq!(m.embed_url.as_deref(), Some(page.embed_url), "{}", page.url);
        // The publisher said nothing about a player, and the object says so.
        assert!(
            d.mark().synthesized().contains(&"$.embed_url"),
            "{}: an unflagged embed_url would read as the publisher's word",
            page.url
        );
        assert_eq!(
            d.mark().signals().find(|s| s.starts_with("url:")),
            Some(format!("url:{}", page.slug).as_str()),
            "{}",
            page.url
        );
        // The same reference, reached from the URL alone.
        assert_eq!(
            VideoRef::from_page_url(page.url).map(|r| r.provider().slug),
            Some(page.slug),
            "{}",
            page.url
        );
        snapshot(&format!("provider_{}", page.slug), &d);
    }
}

/// A page that declares nothing is still the floor. Being on a provider's
/// host is not a declaration that the page is a video — a channel page, a
/// playlist, a 404 on the same host would all pass that test — so the URL
/// table never promotes a type, it only fills a field on a type the page
/// already claimed.
#[test]
fn the_url_table_never_promotes_a_page_to_a_video() {
    for page in PAGES {
        let d = refract(page.url, "<title>Something</title>");
        assert_eq!(d.uadp_type(), "uadp:web_page", "{}", page.url);
        let json = d.to_json();
        assert!(json.get("embed_url").is_none(), "{}", page.url);
        assert!(json["derived"].get("synthesized").is_none(), "{}", page.url);
        // The signal is still there: the address did name a provider, and
        // saying so is what lets a reader see the type was not promoted.
        assert!(
            d.mark().signals().any(|s| s == format!("url:{}", page.slug)),
            "{}",
            page.url
        );
    }
}

/// Nothing in the table fires for a page that is not on a provider.
#[test]
fn an_ordinary_video_page_gets_no_player_url() {
    let d = refract("https://news.example/clip", &video_page("A clip"));
    assert_eq!(d.uadp_type(), "uadp:media_item");
    let Payload::MediaItem(m) = d.payload() else { panic!() };
    assert_eq!(m.embed_url, None, "no table row, no field invented");
    assert_eq!(d.mark().synthesized(), &["$.ts"]);
    assert!(d.mark().signals().all(|s| !s.starts_with("url:")));
}

/// Every snapshot still holds the base contract and the mark — the same
/// invariants `real_pages.rs` asserts, applied to these objects too.
#[test]
fn every_object_is_marked_and_holds_the_base_contract() {
    for page in PAGES {
        let d = refract(page.url, &video_page(page.title));
        let v = d.to_json();
        for key in ["uadp_type", "uadp_version", "id", "ts", "label", "ext", "derived", "links"] {
            assert!(v.get(key).is_some(), "{key} missing for {}", page.url);
        }
        assert_eq!(v["derived"]["by"], "client");
        assert_eq!(v["derived"]["from"], page.url);
        assert_eq!(v["type"], "video");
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
}
