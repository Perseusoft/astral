//! OpenGraph and the `article:` / `video:` / `product:` vocabularies that ride
//! with it. Coarser than JSON-LD — `og:type` has a dozen words where
//! schema.org has hundreds — but it is still the publisher speaking.

use crate::html::Dom;
use crate::text::{clean, lang_tag};
use crate::time::duration_seconds;
use crate::types::Money;

#[derive(Debug, Default, Clone)]
pub(crate) struct OpenGraph {
    /// `og:type`, lower-cased: `article`, `website`, `product`, `video.other`…
    pub kind: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    pub site_name: Option<String>,
    pub image: Option<String>,
    pub locale: Option<String>,
    pub published: Option<String>,
    pub modified: Option<String>,
    pub author: Option<String>,
    pub section: Option<String>,
    pub tags: Vec<String>,
    pub video_url: Option<String>,
    pub video_duration_s: Option<u64>,
    pub price: Option<Money>,
}

pub(crate) fn read(dom: &Dom) -> OpenGraph {
    let first = |keys: &[&str]| keys.iter().find_map(|k| dom.meta(k));
    let price = first(&["product:price:amount", "og:price:amount"])
        .and_then(|a| a.replace(',', "").parse::<f64>().ok())
        .zip(first(&["product:price:currency", "og:price:currency"]))
        .map(|(value, currency)| Money {
            value,
            currency: currency.to_ascii_uppercase(),
        });
    OpenGraph {
        kind: dom.meta("og:type").map(|k| k.to_ascii_lowercase()),
        title: dom.meta("og:title"),
        description: dom.meta("og:description"),
        url: dom
            .meta("og:url")
            .filter(|u| u.starts_with("http://") || u.starts_with("https://")),
        site_name: dom.meta("og:site_name"),
        image: first(&["og:image", "og:image:secure_url", "og:image:url"]),
        locale: dom.meta("og:locale").and_then(|l| lang_tag(&l)),
        published: first(&["article:published_time", "og:article:published_time"]),
        modified: first(&["article:modified_time", "og:updated_time"]),
        author: first(&["article:author", "og:article:author"]).and_then(|a| clean(&a)),
        section: first(&["article:section", "og:article:section"]),
        // One tag per meta, or one meta with the list comma-joined (The Guardian).
        tags: dom
            .metas("article:tag")
            .iter()
            .flat_map(|t| t.split(','))
            .filter_map(clean)
            .collect(),
        video_url: first(&["og:video:secure_url", "og:video:url", "og:video"]),
        video_duration_s: first(&["og:video:duration", "video:duration"]).and_then(|d| {
            d.parse::<u64>().ok().or_else(|| duration_seconds(&d))
        }),
        price,
    }
}

impl OpenGraph {
    pub(crate) fn is_article(&self) -> bool {
        self.kind.as_deref() == Some("article")
    }
    pub(crate) fn is_video(&self) -> bool {
        self.kind
            .as_deref()
            .is_some_and(|k| k == "video" || k.starts_with("video."))
    }
    pub(crate) fn is_product(&self) -> bool {
        self.kind
            .as_deref()
            .is_some_and(|k| k == "product" || k.starts_with("product."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_vocabularies_that_ride_with_og() {
        let dom = Dom::parse(
            r#"<head>
            <meta property="og:type" content="Article">
            <meta property="og:title" content="T">
            <meta property="og:site_name" content="S">
            <meta property="og:locale" content="en_GB">
            <meta property="article:published_time" content="2026-10-07T15:40:51.000Z">
            <meta property="article:tag" content="x"><meta property="article:tag" content="y, z">
            <meta property="product:price:amount" content="1,299.00">
            <meta property="product:price:currency" content="usd">
            <meta property="og:video:url" content="https://v/x.mp4">
            <meta property="og:video:duration" content="213">
            </head>"#,
        );
        let og = read(&dom);
        assert!(og.is_article());
        assert_eq!(og.title.as_deref(), Some("T"));
        assert_eq!(og.locale.as_deref(), Some("en-GB"));
        assert_eq!(og.tags, vec!["x", "y", "z"]);
        assert_eq!(og.price.as_ref().unwrap().value, 1299.0);
        assert_eq!(og.price.as_ref().unwrap().currency, "USD");
        assert_eq!(og.video_duration_s, Some(213));
        assert_eq!(og.video_url.as_deref(), Some("https://v/x.mp4"));
    }

    #[test]
    fn a_price_needs_a_currency() {
        let dom = Dom::parse(r#"<meta property="product:price:amount" content="10">"#);
        assert!(read(&dom).price.is_none());
    }

    #[test]
    fn video_kinds() {
        let dom = Dom::parse(r#"<meta property="og:type" content="video.other">"#);
        assert!(read(&dom).is_video());
        assert!(!read(&dom).is_article());
    }
}
