//! schema.org JSON-LD, read tolerantly and flattened to a list of typed nodes.
//!
//! What the sample of real pages taught this reader:
//! - `@type` is a string *or an array* (El País: `["NewsArticle", "Article",
//!   "ReportageNewsArticle"]`).
//! - one `<script>` may hold an array of nodes (The Guardian: `[NewsArticle,
//!   WebPage]`), or a `@graph` (Yoast-built sites).
//! - the main thing may sit under `mainEntity` (Discourse: `QAPage` →
//!   `Question`).
//! - a property may be split across blocks (Allbirds: `aggregateRating` in a
//!   block of its own, with no `@type`).
//! - Shopify declares `ProductGroup`, not `Product`.

use serde_json::{Map, Value};

use crate::html::Dom;
use crate::text::clean;

/// One JSON-LD node: its schema.org types (short names) and its properties.
#[derive(Debug, Clone)]
pub(crate) struct LdNode {
    pub types: Vec<String>,
    pub props: Map<String, Value>,
}

#[derive(Debug, Default)]
pub(crate) struct JsonLd {
    pub nodes: Vec<LdNode>,
    /// Blocks that were not JSON. Reported as a signal, never fatal.
    pub unparseable: usize,
}

pub(crate) fn read(dom: &Dom) -> JsonLd {
    let mut ld = JsonLd::default();
    for script in dom.select(r#"script[type="application/ld+json"]"#) {
        let raw: String = script.text().collect();
        let raw = raw
            .trim()
            .trim_start_matches("<!--")
            .trim_end_matches("-->")
            .trim_start_matches("//<![CDATA[")
            .trim_end_matches("//]]>")
            .trim();
        if raw.is_empty() {
            continue;
        }
        match serde_json::from_str::<Value>(raw) {
            Ok(v) => flatten(v, &mut ld.nodes, 0),
            Err(_) => ld.unparseable += 1,
        }
    }
    ld
}

fn flatten(v: Value, out: &mut Vec<LdNode>, depth: u8) {
    match v {
        Value::Array(items) => items.into_iter().for_each(|i| flatten(i, out, depth)),
        Value::Object(mut map) => {
            let graph = map.remove("@graph");
            let nested = if depth < 2 {
                map.get("mainEntity").filter(|m| m.is_object()).cloned()
            } else {
                None
            };
            let types = types_of(map.get("@type"));
            if !map.is_empty() {
                out.push(LdNode { types, props: map });
            }
            if let Some(g) = graph {
                flatten(g, out, depth);
            }
            if let Some(n) = nested {
                flatten(n, out, depth + 1);
            }
        }
        _ => {}
    }
}

/// `"NewsArticle"`, `"https://schema.org/Product"`, `["A", "B"]` → short names.
fn types_of(v: Option<&Value>) -> Vec<String> {
    let one = |s: &str| {
        let short = s
            .trim()
            .trim_start_matches("https://schema.org/")
            .trim_start_matches("http://schema.org/")
            .trim_start_matches("schema:");
        (!short.is_empty()).then(|| short.to_string())
    };
    match v {
        Some(Value::String(s)) => one(s).into_iter().collect(),
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_str()).filter_map(one).collect(),
        _ => Vec::new(),
    }
}

/// The UADP families this crate has a mapping table for, in precedence order.
/// A page carrying two of them — a news story with an embedded `VideoObject`,
/// a product page with a `BlogPosting` in its footer — is the first one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Family {
    Article,
    Product,
    Video,
    Post,
}

const ARTICLE: &[&str] = &[
    "Article",
    "NewsArticle",
    "ReportageNewsArticle",
    "AnalysisNewsArticle",
    "BackgroundNewsArticle",
    "OpinionNewsArticle",
    "ReviewNewsArticle",
    "AskPublicNewsArticle",
    "BlogPosting",
    "LiveBlogPosting",
    "TechArticle",
    "ScholarlyArticle",
    "MedicalScholarlyArticle",
    "Report",
    "SatiricalArticle",
    "AdvertiserContentArticle",
];
const PRODUCT: &[&str] = &[
    "Product",
    "ProductGroup",
    "ProductModel",
    "IndividualProduct",
    "SomeProducts",
    "Vehicle",
    "Car",
];
const VIDEO: &[&str] = &["VideoObject", "Clip", "MusicVideoObject"];
const POST: &[&str] = &["SocialMediaPosting", "DiscussionForumPosting"];

/// Types that describe the page's scaffolding rather than its content. A page
/// declaring only these has declared nothing about what it *is*, and the next
/// rung may be consulted. Anything else — `Recipe`, `QAPage`, `Event`,
/// `JobPosting` — is a content declaration this crate has no table for, and
/// the honest answer is the floor, not the nearest type OpenGraph suggests.
const SCAFFOLDING: &[&str] = &[
    "WebSite",
    "WebPage",
    "ItemPage",
    "CollectionPage",
    "SearchResultsPage",
    "BreadcrumbList",
    "ListItem",
    "ItemList",
    "SiteNavigationElement",
    "WPHeader",
    "WPFooter",
    "WPSideBar",
    "WPAdBlock",
    "Organization",
    "NewsMediaOrganization",
    "Corporation",
    "Brand",
    "Person",
    "ImageObject",
    "SearchAction",
    "ReadAction",
    "EntryPoint",
    "Offer",
    "AggregateOffer",
    "AggregateRating",
    "Rating",
    "PostalAddress",
    "ContactPoint",
    "Thing",
];

pub(crate) fn family(types: &[String]) -> Option<Family> {
    let has = |table: &[&str]| types.iter().any(|t| table.contains(&t.as_str()));
    if has(ARTICLE) {
        Some(Family::Article)
    } else if has(PRODUCT) {
        Some(Family::Product)
    } else if has(VIDEO) {
        Some(Family::Video)
    } else if has(POST) {
        Some(Family::Post)
    } else {
        None
    }
}

/// Whether a node says something about the page's content that this crate
/// cannot map — the "declared, unmapped" case.
pub(crate) fn declares_content(node: &LdNode) -> bool {
    node.types
        .iter()
        .any(|t| !SCAFFOLDING.contains(&t.as_str()))
        && family(&node.types).is_none()
}

/// The node the page is about, among those with a mapping table.
///
/// With several candidates, the one whose `url` / `@id` / `mainEntityOfPage`
/// is this page wins; otherwise family precedence; otherwise document order.
pub(crate) fn main_entity<'a>(ld: &'a JsonLd, page_url: &str) -> Option<(&'a LdNode, Family)> {
    let page = normalise_url(page_url);
    let mut candidates: Vec<(&LdNode, Family, usize)> = ld
        .nodes
        .iter()
        .enumerate()
        .filter_map(|(i, n)| family(&n.types).map(|f| (n, f, i)))
        .collect();
    if candidates.is_empty() {
        return None;
    }
    if let Some(hit) = candidates.iter().find(|(n, _, _)| {
        ["url", "@id", "mainEntityOfPage"]
            .iter()
            .filter_map(|k| url_of(n.props.get(*k)))
            .any(|u| normalise_url(&u) == page)
    }) {
        return Some((hit.0, hit.1));
    }
    candidates.sort_by_key(|(_, f, i)| (*f, *i));
    candidates.first().map(|(n, f, _)| (*n, *f))
}

fn normalise_url(u: &str) -> String {
    let u = u.split('#').next().unwrap_or(u);
    u.trim().trim_end_matches('/').to_ascii_lowercase()
}

// ── Value readers: the shapes schema.org properties actually arrive in ───────

/// A string property, or the first string of an array.
pub(crate) fn text(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => clean(s),
        Value::Array(a) => a.iter().find_map(|x| text(Some(x))),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// A URL-valued property: a string, or an object's `url` / `@id` /
/// `contentUrl`, or the first of an array.
pub(crate) fn url_of(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => clean(s).filter(|s| s.contains("://")),
        Value::Object(o) => ["url", "contentUrl", "@id"]
            .iter()
            .find_map(|k| url_of(o.get(*k))),
        Value::Array(a) => a.iter().find_map(|x| url_of(Some(x))),
        _ => None,
    }
}

/// Every URL in a property (`image` is often an array, or an `ImageObject`).
pub(crate) fn urls_of(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::Array(a)) => a.iter().filter_map(|x| url_of(Some(x))).collect(),
        other => url_of(other).into_iter().collect(),
    }
}

/// A `name`-bearing property: a string, an object's `name`, or the first of
/// an array.
pub(crate) fn name_of(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::String(s) => clean(s),
        Value::Object(o) => text(o.get("name")),
        Value::Array(a) => a.iter().find_map(|x| name_of(Some(x))),
        _ => None,
    }
}

/// `keywords` and friends: a comma-separated string or an array of strings.
pub(crate) fn strings(v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::String(s)) => s.split(',').filter_map(clean).collect(),
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| match x {
                Value::String(s) => clean(s),
                Value::Object(o) => text(o.get("name")),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// The first object of a property that may be an object or an array of them.
pub(crate) fn first_object(v: Option<&Value>) -> Option<&Map<String, Value>> {
    match v? {
        Value::Object(o) => Some(o),
        Value::Array(a) => a.iter().find_map(|x| x.as_object()),
        _ => None,
    }
}

/// Every object of a property that may be an object or an array of them.
pub(crate) fn objects(v: Option<&Value>) -> Vec<&Map<String, Value>> {
    match v {
        Some(Value::Object(o)) => vec![o],
        Some(Value::Array(a)) => a.iter().filter_map(|x| x.as_object()).collect(),
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn dom(blocks: &[&str]) -> Dom {
        let scripts: String = blocks
            .iter()
            .map(|b| format!(r#"<script type="application/ld+json">{b}</script>"#))
            .collect();
        Dom::parse(&format!("<html><head>{scripts}</head><body></body></html>"))
    }

    #[test]
    fn type_arrays_graphs_and_main_entities_are_flattened() {
        let ld = read(&dom(&[
            r#"{"@type":["NewsArticle","Article"],"headline":"h"}"#,
            r#"{"@graph":[{"@type":"WebSite"},{"@type":"https://schema.org/Person","name":"p"}]}"#,
            r#"{"@type":"QAPage","mainEntity":{"@type":"Question","name":"q"}}"#,
            r#"not json"#,
        ]));
        let types: Vec<Vec<String>> = ld.nodes.iter().map(|n| n.types.clone()).collect();
        assert_eq!(
            types,
            vec![
                vec!["NewsArticle", "Article"],
                vec!["WebSite"],
                vec!["Person"],
                vec!["QAPage"],
                vec!["Question"],
            ]
        );
        assert_eq!(ld.unparseable, 1);
    }

    #[test]
    fn the_main_entity_prefers_the_page_itself_then_family_order() {
        let ld = read(&dom(&[
            r#"{"@type":"VideoObject","name":"embedded","url":"https://e.com/v"}"#,
            r#"{"@type":"NewsArticle","headline":"story","mainEntityOfPage":"https://e.com/story/"}"#,
        ]));
        let (node, fam) = main_entity(&ld, "https://E.com/story#top").unwrap();
        assert_eq!(fam, Family::Article);
        assert_eq!(node.props["headline"], "story");

        // No URL match: article still beats video by precedence, regardless of order.
        let (node, _) = main_entity(&ld, "https://e.com/other").unwrap();
        assert_eq!(node.props["headline"], "story");
    }

    #[test]
    fn scaffolding_is_not_a_content_declaration_but_a_recipe_is() {
        let ld = read(&dom(&[
            r#"{"@type":"WebSite"}"#,
            r#"{"@type":"BreadcrumbList"}"#,
            r#"{"@type":"Recipe","name":"bread"}"#,
        ]));
        let content: Vec<bool> = ld.nodes.iter().map(declares_content).collect();
        assert_eq!(content, vec![false, false, true]);
        assert!(main_entity(&ld, "https://e.com/").is_none());
    }

    #[test]
    fn value_readers_accept_the_shapes_pages_use() {
        let v = json!({
            "image": ["https://a/1.jpg", {"@type":"ImageObject","url":"https://a/2.jpg"}],
            "author": [{"@type":"Person","name":"Ada"}],
            "keywords": "a, b ,c",
            "price": "100.00",
            "thumb": {"url":"https://t/x.png"}
        });
        let o = v.as_object().unwrap();
        assert_eq!(urls_of(o.get("image")), vec!["https://a/1.jpg", "https://a/2.jpg"]);
        assert_eq!(name_of(o.get("author")).as_deref(), Some("Ada"));
        assert_eq!(strings(o.get("keywords")), vec!["a", "b", "c"]);
        assert_eq!(text(o.get("price")).as_deref(), Some("100.00"));
        assert_eq!(url_of(o.get("thumb")).as_deref(), Some("https://t/x.png"));
        assert_eq!(url_of(o.get("keywords")), None, "a bare word is not a URL");
    }
}
