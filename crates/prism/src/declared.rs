//! The tables: from what a page declares (or is shaped like) to a UADP payload.
//!
//! Every function here returns `None` when a *required* field is missing
//! rather than inventing one — an article with no title anywhere, a post with
//! no text. The caller then emits the floor with the declared type in the
//! signals, which is the honest sentence: "the page said it was X and did not
//! say enough for X".

use serde_json::{Map, Value};
use url::Url;

use crate::html::Dom;
use crate::jsonld::{self, Family, JsonLd, LdNode};
use crate::mark::Signal;
use crate::opengraph::OpenGraph;
use crate::structure::Shape;
use crate::text::{clean, count, lang_tag, name_id, number, read_time_s, squash};
use crate::time::{duration_seconds, unix_seconds};
use crate::types::{
    Article, Author, MediaItem, Money, Payload, Post, Product, Publisher, Seller, Variant, WebPage,
};

/// Caps on repeated fields, so a page cannot make an object arbitrarily large.
const MAX_TAGS: usize = 20;
const MAX_IMAGES: usize = 10;
const MAX_VARIANTS: usize = 50;

/// Everything a table may consult.
pub(crate) struct Ctx<'a> {
    pub dom: &'a Dom,
    pub og: &'a OpenGraph,
    pub shape: &'a Shape,
    pub ld: &'a JsonLd,
    pub url: &'a Url,
    /// Host without a leading `www.`.
    pub domain: String,
}

/// A payload plus the few facts the object envelope needs from it.
pub(crate) struct Built {
    pub payload: Payload,
    /// Publish / release time the page stated, when it stated one.
    pub ts: Option<i64>,
    pub lang: Option<String>,
    pub label: String,
    pub decisive: Signal,
}

impl Ctx<'_> {
    fn lang(&self, declared: Option<&Value>) -> Option<String> {
        jsonld::text(declared)
            .and_then(|l| lang_tag(&l))
            .or_else(|| self.dom.lang())
            .or_else(|| self.og.locale.clone())
    }

    fn publisher(&self, declared: Option<&Value>) -> Publisher {
        let name = jsonld::name_of(declared)
            .or_else(|| self.og.site_name.clone())
            .unwrap_or_else(|| self.domain.clone());
        Publisher {
            id: self.domain.clone(),
            name,
            domain: Some(self.domain.clone()),
        }
    }

    /// The body the structure reader found, when it found a root at all.
    fn structural_body(&self) -> Option<&str> {
        self.shape
            .body
            .as_ref()
            .filter(|b| b.paragraphs > 0)
            .map(|b| b.markdown.as_str())
    }

    fn meta_description(&self) -> Option<String> {
        self.dom
            .meta("description")
            .or_else(|| self.og.description.clone())
    }
}

// ── Rung 1a: schema.org JSON-LD ─────────────────────────────────────────────

pub(crate) fn from_jsonld(node: &LdNode, family: Family, ctx: &Ctx<'_>) -> Option<Built> {
    let decisive = Signal::tagged(
        "json-ld",
        node.types
            .iter()
            .find(|t| jsonld::family(std::slice::from_ref(t)) == Some(family))
            .map(String::as_str)
            .unwrap_or("unknown"),
    );
    let p = &node.props;
    match family {
        Family::Article => article_from_ld(p, ctx, decisive),
        Family::Product => product_from_ld(p, ctx, decisive),
        Family::Video => video_from_ld(p, ctx, decisive),
        Family::Post => post_from_ld(p, ctx, decisive),
    }
}

fn article_from_ld(p: &Map<String, Value>, ctx: &Ctx<'_>, decisive: Signal) -> Option<Built> {
    let title = jsonld::text(p.get("headline"))
        .or_else(|| jsonld::text(p.get("name")))
        .or_else(|| ctx.og.title.clone())
        .or_else(|| ctx.shape.h1.clone())
        .or_else(|| ctx.dom.title())?;
    let body_md = jsonld::text(p.get("articleBody"))
        .map(|b| paragraphs(&b))
        .or_else(|| ctx.structural_body().map(str::to_string));
    let published = jsonld::text(p.get("datePublished"))
        .as_deref()
        .and_then(unix_seconds)
        .or_else(|| ctx.og.published.as_deref().and_then(unix_seconds))
        .or_else(|| ctx.shape.published.as_deref().and_then(unix_seconds));
    let mut tags = jsonld::strings(p.get("keywords"));
    tags.extend(ctx.og.tags.iter().cloned());
    let article = Article {
        title: title.clone(),
        summary: jsonld::text(p.get("description")).or_else(|| ctx.og.description.clone()),
        read_time_s: body_md.as_deref().and_then(read_time_s),
        body_md,
        author: author_of(p.get("author"), false),
        published_ts: published,
        updated_ts: jsonld::text(p.get("dateModified")).as_deref().and_then(unix_seconds),
        section: jsonld::text(p.get("articleSection")).or_else(|| ctx.og.section.clone()),
        tags: dedup(tags, MAX_TAGS),
        image_url: jsonld::url_of(p.get("image"))
            .or_else(|| ctx.og.image.clone())
            .or_else(|| jsonld::url_of(p.get("thumbnailUrl"))),
        source: Some(ctx.publisher(p.get("publisher"))),
    };
    Some(Built {
        ts: published,
        lang: ctx.lang(p.get("inLanguage")),
        label: title,
        payload: Payload::Article(article),
        decisive,
    })
}

fn product_from_ld(p: &Map<String, Value>, ctx: &Ctx<'_>, decisive: Signal) -> Option<Built> {
    let title = jsonld::text(p.get("name"))?;
    let offer = jsonld::first_object(p.get("offers"));
    let variants: Vec<Variant> = jsonld::objects(p.get("hasVariant"))
        .into_iter()
        .take(MAX_VARIANTS)
        .map(|v| {
            let vo = jsonld::first_object(v.get("offers"));
            Variant {
                name: jsonld::text(v.get("name")),
                sku: jsonld::text(v.get("sku")),
                price: vo.and_then(money_of),
                in_stock: vo.and_then(|o| availability(o.get("availability"))),
            }
        })
        .collect();
    let price = offer
        .and_then(money_of)
        .or_else(|| variants.iter().find_map(|v| v.price.clone()))
        .or_else(|| ctx.og.price.clone());
    let in_stock = offer
        .and_then(|o| availability(o.get("availability")))
        .or_else(|| {
            // A group is in stock when any variant is; out when every variant says out.
            let states: Vec<bool> = variants.iter().filter_map(|v| v.in_stock).collect();
            (!states.is_empty()).then(|| states.iter().any(|s| *s))
        });
    let rating_node = p
        .get("aggregateRating")
        .and_then(Value::as_object)
        .or_else(|| {
            // Allbirds: the rating sits in a block of its own.
            ctx.ld
                .nodes
                .iter()
                .find_map(|n| n.props.get("aggregateRating").and_then(Value::as_object))
        });
    let mut images: Vec<String> = jsonld::urls_of(p.get("image")).into_iter().take(MAX_IMAGES).collect();
    if images.is_empty() {
        images.extend(ctx.og.image.clone());
    }
    let mut tags = jsonld::strings(p.get("keywords"));
    tags.extend(jsonld::text(p.get("category")));
    let label = match &price {
        Some(m) => format!("{title} — {} {}", format_amount(m.value), m.currency),
        None => title.clone(),
    };
    let product = Product {
        title,
        description: jsonld::text(p.get("description")).or_else(|| ctx.og.description.clone()),
        price,
        seller: offer
            .and_then(|o| o.get("seller"))
            .and_then(|s| jsonld::name_of(Some(s)).map(|name| (jsonld::url_of(Some(s)), name)))
            .map(|(url, name)| Seller {
                id: url.unwrap_or_else(|| name_id(&name)),
                name,
            }),
        images,
        rating: rating_node.and_then(|r| r.get("ratingValue")).and_then(number),
        review_count: rating_node
            .and_then(|r| r.get("reviewCount").or_else(|| r.get("ratingCount")))
            .and_then(count),
        in_stock,
        variants,
        tags: dedup(tags, MAX_TAGS),
    };
    Some(Built {
        payload: Payload::Product(product),
        ts: None,
        lang: ctx.lang(p.get("inLanguage")),
        label,
        decisive,
    })
}

fn video_from_ld(p: &Map<String, Value>, ctx: &Ctx<'_>, decisive: Signal) -> Option<Built> {
    let title = jsonld::text(p.get("name")).or_else(|| ctx.og.title.clone())?;
    let release = jsonld::text(p.get("uploadDate"))
        .or_else(|| jsonld::text(p.get("datePublished")))
        .as_deref()
        .and_then(unix_seconds);
    let item = MediaItem {
        title: title.clone(),
        description: jsonld::text(p.get("description")).or_else(|| ctx.og.description.clone()),
        creator: author_of(p.get("author"), false),
        duration_s: jsonld::text(p.get("duration"))
            .as_deref()
            .and_then(duration_seconds)
            .or(ctx.og.video_duration_s),
        thumbnail_url: jsonld::url_of(p.get("thumbnailUrl")).or_else(|| ctx.og.image.clone()),
        release_ts: release,
        embed_url: jsonld::url_of(p.get("embedUrl")).or_else(|| ctx.og.video_url.clone()),
        rating: p
            .get("aggregateRating")
            .and_then(Value::as_object)
            .and_then(|r| r.get("ratingValue"))
            .and_then(number),
    };
    Some(Built {
        payload: Payload::MediaItem(item),
        ts: release,
        lang: ctx.lang(p.get("inLanguage")),
        label: title,
        decisive,
    })
}

fn post_from_ld(p: &Map<String, Value>, ctx: &Ctx<'_>, decisive: Signal) -> Option<Built> {
    let body = jsonld::text(p.get("text"))
        .or_else(|| jsonld::text(p.get("articleBody")))
        .or_else(|| jsonld::text(p.get("headline")))
        .map(|t| fragment_text(&t))
        .filter(|t| !t.is_empty())?;
    let published = jsonld::text(p.get("datePublished"))
        .as_deref()
        .and_then(unix_seconds);
    let (mut likes, mut reposts, mut replies) = (None, None, None);
    for stat in jsonld::objects(p.get("interactionStatistic")) {
        let kind = match stat.get("interactionType") {
            Some(Value::String(s)) => s.clone(),
            Some(Value::Object(o)) => jsonld::text(o.get("@type")).unwrap_or_default(),
            _ => String::new(),
        };
        let n = stat.get("userInteractionCount").and_then(count);
        if kind.ends_with("LikeAction") {
            likes = n;
        } else if kind.ends_with("ShareAction") {
            reposts = n;
        } else if kind.ends_with("CommentAction") || kind.ends_with("ReplyAction") {
            replies = n;
        }
    }
    let post = Post {
        body: body.clone(),
        author: author_of(p.get("author"), true),
        likes,
        reposts,
        replies_count: replies.or_else(|| p.get("commentCount").and_then(count)),
        tags: dedup(jsonld::strings(p.get("keywords")), MAX_TAGS),
        image_url: jsonld::url_of(p.get("image")).or_else(|| ctx.og.image.clone()),
    };
    Some(Built {
        payload: Payload::Post(post),
        ts: published,
        lang: ctx.lang(p.get("inLanguage")),
        label: body,
        decisive,
    })
}

// ── Rung 1b: OpenGraph ──────────────────────────────────────────────────────

pub(crate) fn from_opengraph(ctx: &Ctx<'_>) -> Option<Built> {
    let og = ctx.og;
    let decisive = Signal::tagged("og", og.kind.as_deref().unwrap_or("unknown"));
    if og.is_article() {
        let title = og
            .title
            .clone()
            .or_else(|| ctx.shape.h1.clone())
            .or_else(|| ctx.dom.title())?;
        let published = og
            .published
            .as_deref()
            .and_then(unix_seconds)
            .or_else(|| ctx.shape.published.as_deref().and_then(unix_seconds));
        // `article:author` is usually a profile URL; a name has to come from the
        // page itself, or there is no author rather than a URL dressed as one.
        let author_name = ctx
            .shape
            .byline
            .clone()
            .or_else(|| og.author.clone().filter(|a| !a.contains("://")));
        let author = author_name.map(|name| Author {
            id: og
                .author
                .clone()
                .filter(|a| a.contains("://"))
                .unwrap_or_else(|| name_id(&name)),
            display_name: name,
            handle: None,
            avatar_url: None,
        });
        let body_md = ctx.structural_body().map(str::to_string);
        let article = Article {
            title: title.clone(),
            summary: og.description.clone(),
            read_time_s: body_md.as_deref().and_then(read_time_s),
            body_md,
            author,
            published_ts: published,
            updated_ts: og.modified.as_deref().and_then(unix_seconds),
            section: og.section.clone(),
            tags: dedup(og.tags.clone(), MAX_TAGS),
            image_url: og.image.clone(),
            source: Some(ctx.publisher(None)),
        };
        return Some(Built {
            payload: Payload::Article(article),
            ts: published,
            lang: ctx.lang(None),
            label: title,
            decisive,
        });
    }
    if og.is_video() {
        let title = og.title.clone()?;
        let item = MediaItem {
            title: title.clone(),
            description: og.description.clone(),
            creator: None,
            duration_s: og.video_duration_s,
            thumbnail_url: og.image.clone(),
            release_ts: None,
            embed_url: og.video_url.clone(),
            rating: None,
        };
        return Some(Built {
            payload: Payload::MediaItem(item),
            ts: None,
            lang: ctx.lang(None),
            label: title,
            decisive,
        });
    }
    if og.is_product() {
        let title = og.title.clone()?;
        let in_stock = ctx.dom.meta("product:availability").and_then(|a| {
            let a = a.to_ascii_lowercase().replace([' ', '_'], "");
            match a.as_str() {
                "instock" | "available" | "preorder" | "backorder" => Some(true),
                "oos" | "outofstock" | "soldout" | "discontinued" => Some(false),
                _ => None,
            }
        });
        let label = match &og.price {
            Some(m) => format!("{title} — {} {}", format_amount(m.value), m.currency),
            None => title.clone(),
        };
        let product = Product {
            title,
            description: og.description.clone(),
            price: og.price.clone(),
            seller: None,
            images: og.image.clone().into_iter().collect(),
            rating: None,
            review_count: None,
            in_stock,
            variants: Vec::new(),
            tags: Vec::new(),
        };
        return Some(Built {
            payload: Payload::Product(product),
            ts: None,
            lang: ctx.lang(None),
            label,
            decisive,
        });
    }
    None
}

// ── Rung 2: document structure ──────────────────────────────────────────────

pub(crate) fn from_structure(ctx: &Ctx<'_>) -> Option<Built> {
    if !ctx.shape.is_article_shaped() {
        return None;
    }
    let title = ctx.shape.h1.clone()?;
    let body = ctx.shape.body.as_ref()?;
    let published = ctx.shape.published.as_deref().and_then(unix_seconds);
    let article = Article {
        title: title.clone(),
        summary: ctx.meta_description(),
        body_md: Some(body.markdown.clone()),
        author: ctx.shape.byline.clone().map(|name| Author {
            id: name_id(&name),
            display_name: name,
            handle: None,
            avatar_url: None,
        }),
        published_ts: published,
        updated_ts: None,
        section: None,
        tags: Vec::new(),
        read_time_s: read_time_s(&body.markdown),
        image_url: ctx.og.image.clone(),
        source: Some(ctx.publisher(None)),
    };
    Some(Built {
        payload: Payload::Article(article),
        ts: published,
        lang: ctx.lang(None),
        label: title,
        decisive: Signal::tagged("html", ctx.shape.root.unwrap_or("unknown")),
    })
}

// ── The floor ───────────────────────────────────────────────────────────────

pub(crate) fn floor(ctx: &Ctx<'_>, decisive: Signal) -> Built {
    let title = ctx
        .og
        .title
        .clone()
        .or_else(|| ctx.dom.title())
        .or_else(|| ctx.shape.h1.clone());
    let page = WebPage {
        url: ctx.url.to_string(),
        title: title.clone(),
        description: ctx.meta_description(),
        site_name: ctx.og.site_name.clone(),
        domain: Some(ctx.domain.clone()),
        image_url: ctx.og.image.clone(),
    };
    Built {
        payload: Payload::WebPage(page),
        ts: None,
        lang: ctx.lang(None),
        label: title.unwrap_or_else(|| ctx.domain.clone()),
        decisive,
    }
}

// ── Shared pieces ───────────────────────────────────────────────────────────

fn author_of(v: Option<&Value>, want_handle: bool) -> Option<Author> {
    match v? {
        Value::String(s) => clean(s).map(|name| Author {
            id: name_id(&name),
            display_name: name,
            handle: None,
            avatar_url: None,
        }),
        Value::Object(o) => {
            let name = jsonld::text(o.get("name"))?;
            Some(Author {
                id: jsonld::url_of(o.get("url"))
                    .or_else(|| jsonld::url_of(o.get("@id")))
                    .unwrap_or_else(|| name_id(&name)),
                display_name: name,
                handle: want_handle
                    .then(|| {
                        jsonld::text(o.get("alternateName"))
                            .or_else(|| jsonld::text(o.get("identifier")))
                    })
                    .flatten(),
                avatar_url: jsonld::url_of(o.get("image")),
            })
        }
        Value::Array(a) => a.iter().find_map(|x| author_of(Some(x), want_handle)),
        _ => None,
    }
}

fn money_of(offer: &Map<String, Value>) -> Option<Money> {
    let value = offer
        .get("price")
        .or_else(|| offer.get("lowPrice"))
        .and_then(number)
        .or_else(|| {
            offer
                .get("priceSpecification")
                .and_then(Value::as_object)
                .and_then(|ps| ps.get("price"))
                .and_then(number)
        })?;
    let currency = jsonld::text(offer.get("priceCurrency")).or_else(|| {
        offer
            .get("priceSpecification")
            .and_then(Value::as_object)
            .and_then(|ps| jsonld::text(ps.get("priceCurrency")))
    })?;
    Some(Money {
        value,
        currency: currency.to_ascii_uppercase(),
    })
}

/// `https://schema.org/InStock` and friends → a boolean, or `None` for a word
/// this table does not have.
fn availability(v: Option<&Value>) -> Option<bool> {
    let word = jsonld::text(v)?;
    let word = word.rsplit('/').next().unwrap_or(&word);
    match word {
        "InStock" | "InStoreOnly" | "OnlineOnly" | "PreOrder" | "PreSale" | "BackOrder"
        | "LimitedAvailability" => Some(true),
        "OutOfStock" | "SoldOut" | "Discontinued" => Some(false),
        _ => None,
    }
}

fn dedup(items: Vec<String>, max: usize) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    items
        .into_iter()
        .filter(|t| seen.insert(t.to_lowercase()))
        .take(max)
        .collect()
}

fn format_amount(v: f64) -> String {
    if v.fract() == 0.0 {
        format!("{v:.0}")
    } else {
        format!("{v:.2}")
    }
}

/// `articleBody` arrives as one string with newlines where the paragraphs were.
fn paragraphs(body: &str) -> String {
    let parts: Vec<String> = body.split('\n').filter_map(clean).collect();
    if parts.is_empty() {
        squash(body)
    } else {
        parts.join("\n\n")
    }
}

/// A `text` property that is HTML (Mastodon) → paragraphs of plain text.
fn fragment_text(raw: &str) -> String {
    if !raw.contains('<') {
        return paragraphs(raw);
    }
    let frag = scraper::Html::parse_fragment(raw);
    let ps: Vec<String> = frag
        .select(&crate::html::sel("p"))
        .filter_map(|p| clean(&p.text().collect::<String>()))
        .collect();
    if ps.is_empty() {
        squash(&frag.root_element().text().collect::<String>())
    } else {
        ps.join("\n\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn availability_words() {
        assert_eq!(availability(Some(&json!("https://schema.org/InStock"))), Some(true));
        assert_eq!(availability(Some(&json!("http://schema.org/OutOfStock"))), Some(false));
        assert_eq!(availability(Some(&json!("SoldOut"))), Some(false));
        assert_eq!(availability(Some(&json!("Maybe"))), None);
        assert_eq!(availability(None), None);
    }

    #[test]
    fn money_from_offer_and_aggregate_offer() {
        let o = json!({"price":"100.00","priceCurrency":"usd"});
        let m = money_of(o.as_object().unwrap()).unwrap();
        assert_eq!((m.value, m.currency.as_str()), (100.0, "USD"));
        let a = json!({"@type":"AggregateOffer","lowPrice":9.5,"highPrice":20,"priceCurrency":"EUR"});
        assert_eq!(money_of(a.as_object().unwrap()).unwrap().value, 9.5);
        let no_cur = json!({"price": 3});
        assert!(money_of(no_cur.as_object().unwrap()).is_none());
    }

    #[test]
    fn authors_in_every_shape() {
        let a = author_of(Some(&json!("Ada")), false).unwrap();
        assert_eq!((a.id.as_str(), a.display_name.as_str()), ("name:ada", "Ada"));
        let b = author_of(
            Some(&json!([{"@type":"Person","name":"Plushtodon","alternateName":"plushtodon@social.epfl.ch","url":"https://social.epfl.ch/@plushtodon"}])),
            true,
        )
        .unwrap();
        assert_eq!(b.id, "https://social.epfl.ch/@plushtodon");
        assert_eq!(b.handle.as_deref(), Some("plushtodon@social.epfl.ch"));
        assert!(author_of(Some(&json!({"@type":"Person"})), false).is_none());
    }

    #[test]
    fn html_text_becomes_paragraphs() {
        assert_eq!(fragment_text("<p>a &amp; b</p><p>c</p>"), "a & b\n\nc");
        assert_eq!(fragment_text("plain\n\ntext"), "plain\n\ntext");
        assert_eq!(fragment_text("<b>bold</b> only"), "bold only");
    }

    #[test]
    fn labels_format_money_plainly() {
        assert_eq!(format_amount(100.0), "100");
        assert_eq!(format_amount(45.5), "45.50");
    }
}
