//! The UADP types a prism object can take, and the object itself.
//!
//! Five payloads. Four are canonical registry types that the open web
//! actually declares in volume — `uadp:article`, `uadp:product`,
//! `uadp:media_item`, `uadp:post` — and one is the floor, `uadp:web_page`:
//! the honest statement "this is a page at a URL with a title", made when
//! nothing on the page justifies more. The floor is a type, not an error,
//! because §5 of `UADP_Flexibility.md` promises the user always gets
//! something useful; what it does not promise is a guess.
//!
//! Field names follow `UADP_Schema_Registry.md` and `packages/uadp-core`
//! (`price.value`, `author.display_name`, `body_md`, `read_time_s`). Fields the
//! page did not state are absent, never null (§6.2) and never defaulted — a
//! `review_count: 0` the page did not say would be a fact this crate made up.

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::mark::Mark;
use crate::text::{squash, truncate_chars};

/// Longest `label` (`UADP_Flexibility.md` §17.7 floor: 120 characters).
pub const LABEL_MAX_CHARS: usize = 120;

/// Someone who wrote or made the thing. `author{}` / `creator{}` in the registry.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Author {
    pub id: String,
    pub display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
}

/// `price{value, currency}` — the shape `uadp-core`'s `MoneySchema` reads.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Money {
    pub value: f64,
    pub currency: String,
}

/// Who published an article — `source{}` on `uadp:article`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Publisher {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
}

/// `seller{}` on `uadp:product`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Seller {
    pub id: String,
    pub name: String,
}

/// One entry of `variants[]` on `uadp:product`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Variant {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sku: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub price: Option<Money>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_stock: Option<bool>,
}

/// `uadp:article` — category 05 shape (`published_ts`, `updated_ts`, `section`,
/// `source{}`) plus the category 03 fields the renderer reads.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct Article {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body_md: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<Author>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published_ts: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_ts: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read_time_s: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<Publisher>,
}

/// `uadp:product` — category 04.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct Product {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub price: Option<Money>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seller: Option<Seller>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review_count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_stock: Option<bool>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub variants: Vec<Variant>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

/// `uadp:media_item` — category 09, always `type: "video"` here because a
/// `VideoObject` / `og:type=video.*` is the only media the web declares in a
/// way this crate maps.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct MediaItem {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub creator: Option<Author>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_s: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_ts: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub embed_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rating: Option<f64>,
}

/// `uadp:post` — category 03.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct Post {
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<Author>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub likes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reposts: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replies_count: Option<u64>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_url: Option<String>,
}

/// `uadp:web_page` — the floor. What every page is, when it is nothing more
/// this crate can honestly say.
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
pub struct WebPage {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub site_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_url: Option<String>,
}

/// The typed part of a derived object.
#[derive(Debug, Clone, PartialEq)]
pub enum Payload {
    Article(Article),
    Product(Product),
    MediaItem(MediaItem),
    Post(Post),
    WebPage(WebPage),
}

impl Payload {
    /// The `uadp_type` this payload serializes as.
    pub fn uadp_type(&self) -> &'static str {
        match self {
            Payload::Article(_) => "uadp:article",
            Payload::Product(_) => "uadp:product",
            Payload::MediaItem(_) => "uadp:media_item",
            Payload::Post(_) => "uadp:post",
            Payload::WebPage(_) => "uadp:web_page",
        }
    }

    /// Whether the object was given a type beyond the floor.
    pub fn is_typed(&self) -> bool {
        !matches!(self, Payload::WebPage(_))
    }

    fn fields(&self) -> Map<String, Value> {
        let v = match self {
            Payload::Article(a) => serde_json::to_value(a),
            Payload::Product(p) => serde_json::to_value(p),
            Payload::MediaItem(m) => {
                let mut v = serde_json::to_value(m).unwrap_or_default();
                v["type"] = json!("video");
                Ok(v)
            }
            Payload::Post(p) => serde_json::to_value(p),
            Payload::WebPage(w) => serde_json::to_value(w),
        };
        match v {
            Ok(Value::Object(m)) => m,
            _ => Map::new(),
        }
    }
}

/// A UADP object Astral derived from a page, with the mark that says so.
///
/// Built only by [`crate::Prism::refract`]; every field is private and there is
/// no constructor, so an object without a [`Mark`] cannot exist in this crate's
/// type system, and [`Derived::to_json`] — the only way out — writes the mark
/// unconditionally. The doctest below is the guarantee in compilable form:
///
/// ```compile_fail
/// let _ = prism::Derived {
///     // every field is private; there is nothing to name here
/// };
/// ```
#[derive(Debug, Clone, PartialEq)]
pub struct Derived {
    id: String,
    ts: i64,
    label: String,
    lang: Option<String>,
    canonical: String,
    payload: Payload,
    mark: Mark,
}

impl Derived {
    pub(crate) fn new(
        canonical: String,
        ts: i64,
        label: String,
        lang: Option<String>,
        payload: Payload,
        mark: Mark,
    ) -> Self {
        Derived {
            id: canonical.clone(),
            ts,
            // One line: a post's body has paragraphs, a label never does.
            label: truncate_chars(&squash(&label), LABEL_MAX_CHARS),
            lang,
            canonical,
            payload,
            mark,
        }
    }

    pub fn uadp_type(&self) -> &'static str {
        self.payload.uadp_type()
    }

    /// `false` when the honest answer was the floor, `uadp:web_page`.
    pub fn is_typed(&self) -> bool {
        self.payload.is_typed()
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn ts(&self) -> i64 {
        self.ts
    }

    pub fn label(&self) -> &str {
        &self.label
    }

    pub fn lang(&self) -> Option<&str> {
        self.lang.as_deref()
    }

    pub fn payload(&self) -> &Payload {
        &self.payload
    }

    pub fn mark(&self) -> &Mark {
        &self.mark
    }

    /// The UADP+JSON object. Base contract first — `uadp_type`, `uadp_version`,
    /// `id`, `ts`, `label`, `ext` — then the type's fields, then `lang` and
    /// `links` when there is something to say, then `derived`, always.
    pub fn to_json(&self) -> Value {
        let mut m = Map::new();
        m.insert("uadp_type".into(), json!(self.uadp_type()));
        m.insert("uadp_version".into(), json!("1.0"));
        m.insert("id".into(), json!(self.id));
        m.insert("ts".into(), json!(self.ts));
        m.insert("label".into(), json!(self.label));
        m.insert("ext".into(), json!({}));
        if let Some(lang) = &self.lang {
            m.insert("lang".into(), json!(lang));
        }
        for (k, v) in self.payload.fields() {
            m.insert(k, v);
        }
        m.insert(
            "links".into(),
            json!([{ "rel": "canonical", "href": self.canonical }]),
        );
        m.insert("derived".into(), self.mark.to_json());
        Value::Object(m)
    }
}

impl Serialize for Derived {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.to_json().serialize(serializer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mark::{By, Method, Signal};

    fn sample() -> Derived {
        Derived::new(
            "https://example.com/p".into(),
            1_700_000_000,
            "x".repeat(300),
            Some("en".into()),
            Payload::Article(Article {
                title: "T".into(),
                ..Default::default()
            }),
            Mark::new(
                By::Client,
                "https://example.com/p",
                Method::Declared,
                vec![Signal::new("json-ld:Article").unwrap()],
                1_700_000_001,
            ),
        )
    }

    #[test]
    fn serialization_always_carries_the_mark_and_the_base_contract() {
        let v = sample().to_json();
        for key in ["uadp_type", "uadp_version", "id", "ts", "label", "ext", "derived"] {
            assert!(v.get(key).is_some(), "missing base/mark key {key}");
        }
        assert_eq!(v["derived"]["by"], "client");
        assert_eq!(v["links"][0]["rel"], "canonical");
        assert_eq!(v["ext"], json!({}));
        // `Serialize` is the same bytes as `to_json`, so no path can lose the mark.
        assert_eq!(serde_json::to_value(sample()).unwrap(), v);
    }

    #[test]
    fn the_label_respects_the_floor() {
        assert_eq!(sample().label().chars().count(), LABEL_MAX_CHARS);
    }

    #[test]
    fn absent_fields_are_omitted_not_null() {
        let v = sample().to_json();
        fn no_nulls(v: &Value) {
            match v {
                Value::Null => panic!("null in UADP+JSON (§6.2)"),
                Value::Array(a) => a.iter().for_each(no_nulls),
                Value::Object(o) => o.values().for_each(no_nulls),
                _ => {}
            }
        }
        no_nulls(&v);
        assert!(v.get("summary").is_none());
        assert!(v.get("tags").is_none());
    }

    #[test]
    fn a_media_item_states_its_kind() {
        let d = Derived::new(
            "https://v.example/1".into(),
            1,
            "v".into(),
            None,
            Payload::MediaItem(MediaItem {
                title: "v".into(),
                ..Default::default()
            }),
            Mark::new(By::Client, "https://v.example/1", Method::Declared, vec![], 1),
        );
        assert_eq!(d.to_json()["type"], "video");
        assert_eq!(d.uadp_type(), "uadp:media_item");
    }
}
