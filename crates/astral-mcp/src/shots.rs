//! Screenshot evidence (#134, #136, #139): a region (`selector` or `clip`),
//! a `scale`, `mask` selectors, and a read-only `DevTools` drawer.
//!
//! What leaves the engine is always covered or capped first:
//!
//! * **Masks.** `mask: [selectors]` and every password field (always, in
//!   every agent screenshot) are painted over with opaque boxes in the page
//!   before the engine takes the picture (`shotBegin` in `js/agent.js`), so
//!   the covered pixels never reach the image. Best effort, not a guarantee:
//!   it covers this document and its open shadow roots, not iframes, canvas
//!   content or a secret the page shows by other means. If the masking step
//!   fails the screenshot fails; it is never taken unmasked.
//! * **The drawer.** `drawer: true` draws a DevTools-style panel over the
//!   page from [`NetRequest`]s of the tab's feed, which `capture.rs` already
//!   redacted (the same data `network_requests` returns). It never has a
//!   Headers tab, and nothing but the fields written in [`drawer_payload`]
//!   goes in. It is a synthetic overlay, not a picture of the user's own
//!   drawer, which lives in another webview with other panels around it.
//! * **Annotations.** `annotate: [...]` draws arrows, circles, boxes, text,
//!   numbered steps and a highlight as inline SVG in the same cover, under the
//!   masks (a password cover stays on top). The input is validated here
//!   ([`Annotation::parse_list`]): a fixed palette, a fixed stroke and font,
//!   text only as cleaned plain text, at most [`MAX_ANNOTATIONS`] shapes.
//! * **Caps.** `scale` is 1 to 3; the output is at most [`MAX_OUTPUT_SIDE_PX`]
//!   pixels a side and [`MAX_IMAGE_BYTES`] bytes. Out-of-range values are an
//!   error, not a silent clamp.
//!
//! Regions are given to the host in the tab's viewport CSS pixels
//! ([`Region`]); the page scrolls to bring a clip into view and is scrolled
//! back afterwards.

use std::fmt::Write as _;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::capture::clean_text;
use crate::feed::NetRequest;
use crate::policy::Settings;
use crate::server::{refresh_capture, Handler, Host, Out, ToolOut, PAGE_CALL_TIMEOUT};
use crate::ui::RequestRef;

/// Largest output side, in pixels, after `scale`.
pub const MAX_OUTPUT_SIDE_PX: f64 = 4096.0;
/// Largest `clip` side as given, in CSS px (the page-height cap of `fullPage`).
pub const MAX_CLIP_SIDE: f64 = 16_384.0;
/// Largest PNG a region, scaled, masked or drawer screenshot may return.
pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
/// Most `mask` selectors, and their longest.
pub const MAX_MASKS: usize = 50;
pub const MAX_SELECTOR_LEN: usize = 500;
/// Requests listed in the drawer, and the characters of a body it shows.
const DRAWER_ROWS: usize = 14;
const DRAWER_BODY_CHARS: usize = 4000;
/// Pause for a paint after the page was changed for the shot.
const PAINT_MS: u64 = 80;

/// A rectangle in CSS px: a `clip` in document coordinates, or the region
/// handed to the host in viewport coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Region {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// The drawer's request detail tab.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DrawerDetail {
    /// The captured body as text.
    Response,
    /// The captured body, pretty-printed when it is JSON.
    Preview,
    Timing,
}

impl DrawerDetail {
    pub(crate) fn parse(s: &str) -> Option<Self> {
        match s {
            "response" => Some(Self::Response),
            "preview" => Some(Self::Preview),
            "timing" => Some(Self::Timing),
            _ => None,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Response => "Response",
            Self::Preview => "Preview",
            Self::Timing => "Timing",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct DrawerOpts {
    pub request: Option<RequestRef>,
    pub detail: DrawerDetail,
}

/// Most shapes one screenshot may carry, and the longest text of one.
pub const MAX_ANNOTATIONS: usize = 20;
pub const MAX_ANNOTATION_TEXT: usize = 120;
/// The colors an annotation may use (the page draws them from this list only).
pub const ANNOTATION_COLORS: [&str; 8] = ["red", "blue", "green", "orange", "yellow", "purple", "black", "white"];
const LOCATOR_KEYS: [&str; 6] = ["role", "name", "text", "css", "nth", "exact"];

/// The shapes of `annotate`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    Arrow,
    Circle,
    Rect,
    Text,
    Step,
    Highlight,
}

impl Shape {
    fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "arrow" => Self::Arrow,
            "circle" => Self::Circle,
            "rect" => Self::Rect,
            "text" => Self::Text,
            "step" => Self::Step,
            "highlight" => Self::Highlight,
            _ => return None,
        })
    }
    fn name(self) -> &'static str {
        match self {
            Self::Arrow => "arrow",
            Self::Circle => "circle",
            Self::Rect => "rect",
            Self::Text => "text",
            Self::Step => "step",
            Self::Highlight => "highlight",
        }
    }
}

/// Where a shape points: an element (a snapshot ref or a locator, resolved in
/// the page at capture time) or a point in document CSS px.
#[derive(Debug, Clone, PartialEq)]
pub enum Spot {
    Ref(String),
    Locator(Map<String, Value>),
    Point { x: f64, y: f64 },
}

impl Spot {
    fn parse(v: &Value) -> Result<Self, String> {
        let Value::Object(o) = v else { return Err("must be an object: {ref}, {role, name}, {css} or {x, y}".into()) };
        if let Some(r) = o.get("ref") {
            let ok = r.as_str().is_some_and(|r| r.len() <= 8 && r.strip_prefix('e').is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b.is_ascii_digit())));
            if !ok || o.len() != 1 {
                return Err("ref must be a snapshot ref such as \"e12\", alone".into());
            }
            return Ok(Self::Ref(r.as_str().unwrap_or_default().to_owned()));
        }
        if o.contains_key("x") || o.contains_key("y") {
            let num = |k: &str| o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite() && (0.0..=100_000.0).contains(n));
            return match (num("x"), num("y")) {
                (Some(x), Some(y)) if o.len() == 2 => Ok(Self::Point { x, y }),
                _ => Err("a point is {x, y}, two numbers from 0 to 100000 (document CSS px)".into()),
            };
        }
        let mut loc = Map::new();
        for (k, val) in o {
            if !LOCATOR_KEYS.contains(&k.as_str()) {
                return Err(format!("unknown key \"{}\" (a locator takes {})", clean_text(k, 30, false), LOCATOR_KEYS.join(", ")));
            }
            let max = if k == "css" { MAX_SELECTOR_LEN } else { 200 };
            let ok = match (k.as_str(), val) {
                ("nth", Value::Number(n)) => n.as_u64().is_some_and(|n| n < 10_000),
                ("exact", Value::Bool(_)) => true,
                ("nth" | "exact", _) => false,
                (_, Value::String(t)) => !t.trim().is_empty() && t.chars().count() <= max,
                _ => false,
            };
            if !ok {
                return Err(format!("locator {k} is not valid"));
            }
            loc.insert(k.clone(), val.clone());
        }
        if !["role", "name", "text", "css"].iter().any(|k| loc.contains_key(*k)) {
            return Err("a locator needs role, name, text or css".into());
        }
        Ok(Self::Locator(loc))
    }

    fn to_json(&self) -> Value {
        match self {
            Self::Ref(r) => json!({ "ref": r }),
            Self::Locator(l) => json!({ "locator": l }),
            Self::Point { x, y } => json!({ "x": x, "y": y }),
        }
    }
}

/// One mark on a screenshot, validated (see [`Annotation::parse_list`]).
#[derive(Debug, Clone, PartialEq)]
pub struct Annotation {
    pub shape: Shape,
    /// What the shape is about; an arrow's head.
    pub target: Option<Spot>,
    /// An arrow's tail (default: outside the target, up and to the left).
    pub from: Option<Spot>,
    pub text: Option<String>,
    pub color: &'static str,
    /// The number in a `step` badge.
    pub n: Option<u32>,
}

impl Annotation {
    /// Validate `annotate`. Every error names the index of the annotation.
    ///
    /// # Errors
    ///
    /// Not a list, over [`MAX_ANNOTATIONS`], an unknown shape, key or color, a
    /// missing target or text or number, text that is empty or over
    /// [`MAX_ANNOTATION_TEXT`] characters, or a target that is not an element or point.
    pub fn parse_list(v: &Value) -> Result<Vec<Self>, String> {
        let Value::Array(a) = v else { return Err("annotate must be a list of shapes".into()) };
        if a.len() > MAX_ANNOTATIONS {
            return Err(format!("annotate takes at most {MAX_ANNOTATIONS} shapes"));
        }
        a.iter().enumerate().map(|(i, item)| Self::parse(item).map_err(|e| format!("annotate[{i}]: {e}"))).collect()
    }

    fn parse(v: &Value) -> Result<Self, String> {
        let Value::Object(o) = v else { return Err("must be an object {shape, ...}".into()) };
        for k in o.keys() {
            if !["shape", "target", "at", "from", "to", "text", "color", "n"].contains(&k.as_str()) {
                return Err(format!("unknown key \"{}\"", clean_text(k, 30, false)));
            }
        }
        let shape = o.get("shape").and_then(Value::as_str).ok_or("shape is required: arrow, circle, rect, text, step or highlight")?;
        let shape = Shape::parse(shape).ok_or_else(|| format!("unknown shape \"{}\": use arrow, circle, rect, text, step or highlight", clean_text(shape, 30, false)))?;
        let spot = |key: &str| -> Result<Option<Spot>, String> {
            match o.get(key) {
                None | Some(Value::Null) => Ok(None),
                Some(v) => Spot::parse(v).map(Some).map_err(|e| format!("{key}: {e}")),
            }
        };
        let (target, at, to, from) = (spot("target")?, spot("at")?, spot("to")?, spot("from")?);
        if at.as_ref().is_some_and(|a| !matches!(a, Spot::Point { .. })) {
            return Err("at is a point {x, y}; use target for an element".into());
        }
        if from.is_some() && shape != Shape::Arrow {
            return Err("from is only for arrow".into());
        }
        if to.is_some() && shape != Shape::Arrow {
            return Err("to is only for arrow; use target".into());
        }
        let mut given = [target, at, to].into_iter().flatten();
        let spot = given.next();
        if given.next().is_some() {
            return Err("give one of target, at or to, not several".into());
        }
        let Some(target) = spot else {
            return Err(format!("{} needs a target ({{role, name}}, {{ref}}, {{css}} or a point {{x, y}})", shape.name()));
        };
        let text = match o.get("text") {
            None | Some(Value::Null) => None,
            Some(Value::String(t)) => {
                let t = clean_text(t, MAX_ANNOTATION_TEXT, false);
                let t = t.trim().to_owned();
                if t.is_empty() {
                    return Err("text is empty".into());
                }
                Some(t)
            }
            Some(_) => return Err("text must be a string".into()),
        };
        if shape == Shape::Text && text.is_none() {
            return Err("text needs text".into());
        }
        if matches!(shape, Shape::Step | Shape::Highlight) && text.is_some() {
            return Err(format!("{} takes no text", shape.name()));
        }
        let n = match o.get("n") {
            None | Some(Value::Null) => None,
            Some(v) => Some(v.as_u64().filter(|n| (1..=99).contains(n)).and_then(|n| u32::try_from(n).ok()).ok_or("n must be a whole number from 1 to 99")?),
        };
        if shape == Shape::Step && n.is_none() {
            return Err("step needs n (1 to 99)".into());
        }
        if shape != Shape::Step && n.is_some() {
            return Err("n is only for step".into());
        }
        let color = match o.get("color") {
            None | Some(Value::Null) => "red",
            Some(Value::String(c)) => ANNOTATION_COLORS.iter().copied().find(|k| k == c).ok_or_else(|| format!("unknown color \"{}\": use {}", clean_text(c, 30, false), ANNOTATION_COLORS.join(", ")))?,
            Some(_) => return Err("color must be a name".into()),
        };
        if shape == Shape::Highlight && o.contains_key("color") {
            return Err("highlight takes no color".into());
        }
        Ok(Self { shape, target: Some(target), from, text, color, n })
    }

    /// What `shotBegin` receives.
    #[must_use]
    pub fn to_json(&self) -> Value {
        json!({
            "shape": self.shape.name(),
            "target": self.target.as_ref().map(Spot::to_json),
            "from": self.from.as_ref().map(Spot::to_json),
            "text": self.text,
            "color": self.color,
            "n": self.n,
        })
    }
}

/// The validated arguments of `screenshot`.
#[derive(Debug, Clone, PartialEq)]
pub struct ShotOpts {
    pub full_page: bool,
    pub selector: Option<String>,
    /// In document CSS px.
    pub clip: Option<Region>,
    /// Output pixels per CSS pixel for a region or the viewport. `None`: a
    /// plain viewport or full-page shot at the screen's own density, and 1 for a region.
    pub scale: Option<f64>,
    pub mask: Vec<String>,
    pub drawer: Option<DrawerOpts>,
    /// `devtools: true`: also photograph the user's own `DevTools` drawer.
    pub live_drawer: bool,
    /// Shapes drawn on the page before the picture (`annotate`).
    pub annotate: Vec<Annotation>,
}

impl ShotOpts {
    /// The plain viewport or full-page screenshot (passwords still masked).
    #[must_use]
    pub fn viewport(full_page: bool) -> Self {
        Self { full_page, selector: None, clip: None, scale: None, mask: Vec::new(), drawer: None, live_drawer: false, annotate: Vec::new() }
    }

    /// Validate `screenshot`'s arguments (the tab is checked by the policy).
    ///
    /// # Errors
    ///
    /// A value out of range or of the wrong type, `selector` with `clip`,
    /// `fullPage` with a region, `scale` or the drawer, or a region whose
    /// scaled size is over [`MAX_OUTPUT_SIDE_PX`].
    pub fn parse(args: &Map<String, Value>) -> Result<Self, String> {
        let full_page = match args.get("fullPage") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            Some(_) => return Err("fullPage must be a boolean".into()),
        };
        let selector = match args.get("selector") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) if !s.trim().is_empty() && s.len() <= MAX_SELECTOR_LEN => Some(s.trim().to_owned()),
            Some(_) => return Err(format!("selector must be a CSS selector of at most {MAX_SELECTOR_LEN} characters")),
        };
        let clip = match args.get("clip") {
            None | Some(Value::Null) => None,
            Some(Value::Object(obj)) => {
                let num = |k: &str| obj.get(k).and_then(Value::as_f64).filter(|v| v.is_finite()).ok_or_else(|| format!("clip.{k} must be a number"));
                let region = Region { x: num("x")?, y: num("y")?, w: num("w")?, h: num("h")? };
                let Region { x, y, w, h } = region;
                if x < 0.0 || y < 0.0 {
                    return Err("clip.x and clip.y are document coordinates in CSS px and cannot be negative".into());
                }
                if !(1.0..=MAX_CLIP_SIDE).contains(&w) || !(1.0..=MAX_CLIP_SIDE).contains(&h) {
                    return Err(format!("clip.w and clip.h must be between 1 and {MAX_CLIP_SIDE} CSS px"));
                }
                Some(region)
            }
            Some(_) => return Err("clip must be an object {x, y, w, h} in CSS px".into()),
        };
        let scale = match args.get("scale") {
            None | Some(Value::Null) => None,
            Some(v) => Some(v.as_f64().filter(|s| (1.0..=3.0).contains(s)).ok_or("scale must be a number from 1 to 3")?),
        };
        let mask = match args.get("mask") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(a)) => {
                if a.len() > MAX_MASKS {
                    return Err(format!("mask takes at most {MAX_MASKS} selectors"));
                }
                a.iter()
                    .map(|v| match v {
                        Value::String(s) if !s.trim().is_empty() && s.len() <= MAX_SELECTOR_LEN => Ok(s.trim().to_owned()),
                        _ => Err(format!("mask must be a list of CSS selectors of at most {MAX_SELECTOR_LEN} characters")),
                    })
                    .collect::<Result<Vec<_>, _>>()?
            }
            Some(_) => return Err("mask must be a list of CSS selectors".into()),
        };
        let annotate = match args.get("annotate") {
            None | Some(Value::Null) => Vec::new(),
            Some(v) => Annotation::parse_list(v)?,
        };
        let live_drawer = match args.get("devtools") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            Some(_) => return Err("devtools must be a boolean".into()),
        };
        let drawer_on = match args.get("drawer") {
            None | Some(Value::Null) => false,
            Some(Value::Bool(b)) => *b,
            Some(_) => return Err("drawer must be a boolean".into()),
        };
        let request = match args.get("requestId") {
            None | Some(Value::Null) => None,
            Some(Value::Number(n)) => Some(RequestRef::Seq(n.as_u64().filter(|n| *n > 0).ok_or("requestId must be a request id or a positive seq")?)),
            Some(Value::String(s)) if !s.trim().is_empty() && s.chars().count() <= 200 => {
                let s = s.trim();
                Some(s.parse::<u64>().ok().filter(|n| *n > 0).map_or_else(|| RequestRef::Id(s.to_owned()), RequestRef::Seq))
            }
            Some(_) => return Err("requestId must be a request id or a positive seq".into()),
        };
        let detail = match args.get("detail") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => Some(DrawerDetail::parse(s).ok_or("detail must be response, preview or timing (headers are never shown)")?),
            Some(_) => return Err("detail must be response, preview or timing".into()),
        };
        if !drawer_on && (request.is_some() || detail.is_some()) {
            return Err("requestId and detail go with drawer: true".into());
        }
        if detail.is_some() && request.is_none() {
            return Err("detail needs the requestId of the request to open".into());
        }
        if selector.is_some() && clip.is_some() {
            return Err("pass selector or clip, not both".into());
        }
        let region = selector.is_some() || clip.is_some();
        if full_page && (region || scale.is_some() || drawer_on) {
            return Err("fullPage cannot be combined with selector, clip, scale or drawer".into());
        }
        if drawer_on && region {
            return Err("the drawer is drawn over the viewport: leave out selector and clip".into());
        }
        if live_drawer && (full_page || region || scale.is_some() || drawer_on) {
            return Err("devtools: true takes the viewport and the drawer as they are: leave out fullPage, selector, clip, scale and drawer (mask is fine)".into());
        }
        if let Some(c) = clip {
            check_output(c.w, c.h, scale.unwrap_or(1.0))?;
        }
        let drawer = drawer_on.then(|| DrawerOpts { request, detail: detail.unwrap_or(DrawerDetail::Response) });
        Ok(Self { full_page, selector, clip, scale, mask, drawer, live_drawer, annotate })
    }
}

/// Refuse an output over [`MAX_OUTPUT_SIDE_PX`] pixels on a side.
///
/// # Errors
///
/// The scaled size, naming the limit.
pub fn check_output(w: f64, h: f64, scale: f64) -> Result<(), String> {
    let (pw, ph) = ((w * scale).ceil(), (h * scale).ceil());
    if pw > MAX_OUTPUT_SIDE_PX || ph > MAX_OUTPUT_SIDE_PX {
        return Err(format!("the image would be {pw}x{ph} px; the limit is {MAX_OUTPUT_SIDE_PX} px a side: use a smaller region or a lower scale"));
    }
    Ok(())
}

fn find<'a>(all: &'a [NetRequest], r: &RequestRef) -> Option<&'a NetRequest> {
    all.iter().find(|q| match r {
        RequestRef::Id(x) => &q.id == x,
        RequestRef::Seq(n) => q.seq == *n,
    })
}

fn is_bad(q: &NetRequest) -> bool {
    q.failed.is_some() || q.status.is_some_and(|s| s >= 400)
}

fn row(q: &NetRequest, selected: bool) -> Value {
    // `ERR`: no response (network error, CORS, cancelled); `-`: the browser did not say (a cross-origin resource).
    let status = q.status.map_or_else(|| if q.pending { "…" } else if q.failed.is_some() { "ERR" } else { "-" }.to_owned(), |s| s.to_string());
    let ms = q.duration_ms.map_or_else(String::new, |d| format!(" {d:.0}ms"));
    json!({ "text": clean_text(&format!("{} {} {} {}{}", q.seq, q.method, q.url, status, ms), 160, false), "selected": selected, "bad": is_bad(q) })
}

fn timing_text(q: &NetRequest) -> String {
    let Some(t) = &q.timing else { return "No timing was captured for this request.".into() };
    if t.restricted {
        return format!("Phases withheld by the browser (cross-origin without Timing-Allow-Origin).\ntotal {} ms", q.duration_ms.map_or_else(|| "?".into(), |d| format!("{d:.0}")));
    }
    let mut out = String::new();
    for (name, v) in [("queue", t.queue_ms), ("dns", t.dns_ms), ("connect", t.connect_ms), ("tls", t.tls_ms), ("ttfb", t.ttfb_ms), ("download", t.download_ms)] {
        if let Some(v) = v {
            let _ = writeln!(out, "{name:<9}{v:.1} ms");
        }
    }
    if let Some(d) = q.duration_ms {
        let _ = write!(out, "{:<9}{d:.0} ms", "total");
    }
    out
}

/// The text of the Response or Preview tab: the body `capture.rs` kept,
/// redacted, and run through the text redactor again on its way out.
fn body_text(q: &NetRequest, detail: DrawerDetail) -> String {
    let Some(raw) = q.response_body_preview.as_deref() else { return "No response body was captured for this request.".into() };
    let shown = match (detail, serde_json::from_str::<Value>(raw)) {
        (DrawerDetail::Preview, Ok(v)) => serde_json::to_string_pretty(&v).unwrap_or_else(|_| raw.to_owned()),
        _ => raw.to_owned(),
    };
    clean_text(&crate::redact::redact_text(&shown), DRAWER_BODY_CHARS, true)
}

/// What `shotBegin` draws: the newest requests of the feed and, for a
/// chosen request, one detail tab. Only the fields built here reach the
/// page: method, URL (query secrets already redacted), status, duration and
/// the redacted body or timing. No header, not even a redacted one.
///
/// # Errors
///
/// A `requestId` that is not in the tab's log.
pub fn drawer_payload(tab: &str, all: &[NetRequest], d: &DrawerOpts) -> Result<Value, String> {
    let chosen = match &d.request {
        None => None,
        Some(r) => Some(find(all, r).ok_or_else(|| format!("no such request in tab {tab}'s DevTools log: use network_requests for its seq (or id={{request id}}) first"))?),
    };
    let skip = all.len().saturating_sub(DRAWER_ROWS);
    let mut rows: Vec<Value> = all.iter().skip(skip).map(|q| row(q, chosen.is_some_and(|c| c.id == q.id))).collect();
    // The chosen request stays visible even when it is older than the window.
    if let Some(c) = chosen.filter(|c| all.iter().position(|q| q.id == c.id).is_some_and(|i| i < skip)) {
        rows.remove(0);
        rows.insert(0, row(c, true));
    }
    let detail = chosen.map(|q| {
        let text = match d.detail {
            DrawerDetail::Timing => timing_text(q),
            other => body_text(q, other),
        };
        json!({ "title": clean_text(&format!("{} {} → {}", q.method, q.url, q.status.map_or_else(|| "no response".to_owned(), |s| s.to_string())), 200, false), "tab": d.detail.label(), "text": text })
    });
    Ok(json!({ "rows": rows, "detail": detail }))
}

/// One cover slot lives in each tab (`shotHost` in `js/agent.js`), so a
/// picture is prepared, taken and undone by one caller at a time per tab: the
/// recorder's frames and a script's screenshot would otherwise replace each
/// other's cover (#137). The token `shotBegin` returns is the second guard.
static SHOT_LOCKS: LazyLock<std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = LazyLock::new(Default::default);

/// Wait for this tab's turn to put a cover on the page.
pub(crate) async fn shot_turn(tab: &str) -> tokio::sync::OwnedMutexGuard<()> {
    let lock = {
        let mut map = SHOT_LOCKS.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        // Forget tabs nobody is using or waiting for.
        map.retain(|_, l| Arc::strong_count(l) > 1);
        Arc::clone(map.entry(tab.to_owned()).or_default())
    };
    lock.lock_owned().await
}

/// After a timeout dropped a capture half way: take the tab's turn and remove
/// whatever cover is left, best effort, so no boxes stay on the page (#137).
pub(crate) async fn clear_cover<H: Host>(host: &H, tab: &str) {
    let _turn = shot_turn(tab).await;
    let _ = host.call_isolated(tab, "shotEnd", json!({}).to_string(), PAGE_CALL_TIMEOUT).await;
}

/// A finished screenshot and what was drawn on it.
#[derive(Debug)]
pub(crate) struct ShotDone {
    pub png: Vec<u8>,
    /// Marks actually drawn (a target with no box is not counted).
    pub annotated: usize,
    /// Indexes of annotations whose target lies outside the captured area.
    pub outside: Vec<u64>,
}

impl<H: Host> Handler<H> {
    /// `screenshot`: validate, prepare the page (region, masks, drawer),
    /// capture, always restore the page, then cap the result.
    pub(crate) async fn screenshot_tool(&self, id: &str, settings: &Settings, args: &Map<String, Value>) -> ToolOut {
        let opts = ShotOpts::parse(args)?;
        if opts.live_drawer {
            return self.screenshot_live_drawer(id, settings, &opts).await;
        }
        let done = self.screenshot_with(id, settings, &opts).await?;
        if opts.annotate.is_empty() {
            return Ok(Out::Image(done.png));
        }
        // An annotated shot says how many marks were drawn and which fell outside the image.
        let mut value = json!({ "tabId": id, "taken": true, "bytes": done.png.len(), "annotated": done.annotated });
        if !done.outside.is_empty() {
            value["outsideTheImage"] = json!(done.outside);
        }
        Ok(Out::Images { value, pngs: vec![done.png] })
    }

    /// `screenshot` with `devtools: true`: the page, through the same masked,
    /// fail-closed pipeline as any screenshot, and the user's own `DevTools`
    /// drawer as the app draws it. Two pictures, because they are two
    /// surfaces: the page is the panel's webview and the drawer is the app's.
    ///
    /// The drawer is the app's rendering of the user's feed, which holds
    /// more than the agent may read (history from before the tab was shared,
    /// bodies when the network group is off). So it is photographed only when
    /// [`drawer_gate`] passes before and after the pictures; otherwise the
    /// call is refused and nothing is returned.
    async fn screenshot_live_drawer(&self, id: &str, settings: &Settings, opts: &ShotOpts) -> ToolOut {
        let host = &*self.shared.host;
        // Bring the feed up to date first, so the gate sees what the drawer shows.
        refresh_capture(host, id).await;
        drawer_gate(host, id, settings)?;
        let page_opts = ShotOpts { live_drawer: false, ..opts.clone() };
        let page = self.screenshot_with(id, settings, &page_opts).await?.png;
        let picture = host.screenshot_devtools_drawer(id).await?;
        refresh_capture(host, id).await;
        drawer_gate(host, id, settings)?;
        if !matches!(picture.view.as_str(), "issues" | "network" | "console" | "perf") {
            return Err("the drawer shows a view this build does not capture".into());
        }
        if picture.png.len() > MAX_IMAGE_BYTES || page.len() > MAX_IMAGE_BYTES {
            return Err("the images are over the size limit: use a smaller window or a shorter drawer".into());
        }
        let value = json!({ "tabId": id, "images": ["the page", format!("the DevTools drawer, {} view", picture.view)], "view": picture.view });
        Ok(Out::Images { value, pngs: vec![page, picture.png] })
    }

    /// The pipeline behind the `screenshot` tool and `astral.screenshot` in
    /// a test run.
    pub(crate) async fn screenshot_with(&self, id: &str, settings: &Settings, opts: &ShotOpts) -> Result<ShotDone, String> {
        if opts.live_drawer {
            return Err("devtools: true is available in the screenshot tool only, not inside a script or a test run".into());
        }
        let host = &*self.shared.host;
        let drawer = match &opts.drawer {
            None => None,
            Some(d) => {
                if !settings.groups.network {
                    return Err("drawer: true shows captured network requests, which needs the network tool group (the user turned it off)".into());
                }
                refresh_capture(host, id).await;
                let (all, _) = host.hub().feed.network(id, 0, None);
                let navs = host.hub().feed.navigations(id, 0);
                let all = current_page_requests(all, navs.last().map(|n| (n.nav_id, n.url.as_str())));
                Some(drawer_payload(id, &all, d)?)
            }
        };
        let _turn = shot_turn(id).await;
        crate::server::hide_cue(host, id).await;
        let begin = json!({
            "selector": opts.selector,
            "clip": opts.clip.map(|c| json!({ "x": c.x, "y": c.y, "w": c.w, "h": c.h })),
            "viewport": opts.scale.is_some(),
            "masks": opts.mask,
            "drawer": drawer,
            "fullPage": opts.full_page,
            "annotate": opts.annotate.iter().map(Annotation::to_json).collect::<Vec<_>>(),
        });
        // Fail closed: a page that cannot be masked is not photographed.
        let prepared = match self.page(id, "shotBegin", begin, PAGE_CALL_TIMEOUT).await {
            Ok(p) => p,
            Err(e) => {
                let _ = self.page(id, "shotEnd", json!({}), PAGE_CALL_TIMEOUT).await;
                return Err(format!("could not prepare the screenshot (masking and region): {e}"));
            }
        };
        let taken = self.capture_prepared(id, opts, &prepared).await;
        // Undo whatever happened above, even on an error; the answer says whether
        // the covers were still in place when the picture was taken.
        let end = self.page(id, "shotEnd", json!({ "scroll": prepared.get("scroll"), "token": prepared.get("token") }), PAGE_CALL_TIMEOUT).await;
        let png = taken?;
        cover_intact(&end)?;
        annotations_stable(&end)?;
        let special = opts.selector.is_some() || opts.clip.is_some() || opts.scale.is_some() || opts.drawer.is_some() || !opts.mask.is_empty() || !opts.annotate.is_empty();
        if special && png.len() > MAX_IMAGE_BYTES {
            return Err(format!("the image is {} bytes, over the {} byte limit: use a smaller region or a lower scale", png.len(), MAX_IMAGE_BYTES));
        }
        let annotated = prepared.get("annotated").and_then(Value::as_u64).map_or(0, |n| usize::try_from(n).unwrap_or(0));
        let outside = prepared.get("outside").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_u64).collect()).unwrap_or_default();
        Ok(ShotDone { png, annotated, outside })
    }

    async fn capture_prepared(&self, id: &str, opts: &ShotOpts, prepared: &Value) -> Result<Vec<u8>, String> {
        let host = &*self.shared.host;
        if prepared.get("changed").and_then(Value::as_bool).unwrap_or(false) {
            tokio::time::sleep(Duration::from_millis(PAINT_MS)).await;
        }
        let Some(r) = prepared.get("region").filter(|r| r.is_object()) else {
            return host.screenshot(id, opts.full_page).await;
        };
        let n = |k: &str| r.get(k).and_then(Value::as_f64).filter(|v| v.is_finite()).ok_or_else(|| "the page returned no region".to_owned());
        let region = Region { x: n("x")?, y: n("y")?, w: n("w")?, h: n("h")? };
        if region.w < 1.0 || region.h < 1.0 {
            return Err("the region has no size".into());
        }
        let scale = opts.scale.unwrap_or(1.0);
        check_output(region.w, region.h, scale)?;
        host.screenshot_region(id, region, scale).await
    }
}

/// May the user's own `DevTools` drawer for `tab` be photographed for an agent?
///
/// The drawer is not drawn from the agent's log but from the user's feed, so
/// "same redaction as the screenshot" is not enough: the feed also holds what
/// the agent could not read. Every one of these must hold, else the answer is
/// an error and no picture:
///
/// * the network, console and read groups are on (the drawer's views show
///   what those tools return, and the user can switch view at any moment);
/// * the tab keeps bodies for the agent (the feed keeps body previews
///   regardless, and the Response tab shows them);
/// * the agent's log of the tab began before everything the feed holds, so
///   nothing in the drawer predates the agent's access ([`DevHub::reach_floor`]).
///
/// The feed's own contents are already redacted by `capture.rs` like the
/// agent's.
///
/// # Errors
///
/// Which rule failed, and what to do about it.
pub(crate) fn drawer_gate<H: Host>(host: &H, tab: &str, settings: &Settings) -> Result<(), String> {
    if !(settings.groups.network && settings.groups.console && settings.groups.read) {
        return Err("devtools: true needs the read, network and console tool groups: the drawer shows what those tools return (the user turned one off)".into());
    }
    if !host.capture_bodies(tab) {
        return Err("devtools: true is refused: this tab's capture does not keep bodies for agents, but the user's drawer shows them".into());
    }
    let floor = host.hub().reach_floor(tab);
    let feed = &host.hub().feed;
    let mut seqs: Vec<u64> = feed.network(tab, 0, None).0.iter().map(|r| r.seq).collect();
    seqs.extend(feed.console(tab, 0, None).0.iter().map(|c| c.seq));
    seqs.extend(feed.navigations(tab, 0).iter().map(|n| n.seq));
    seqs.extend(feed.perf(tab, 0).0.iter().map(|p| p.seq));
    history_after_reach(floor, seqs)
}

/// The pure part of [`drawer_gate`]: every feed item must be numbered after
/// the agent's log began (`floor`). No floor, no access.
pub(crate) fn history_after_reach(floor: Option<u64>, feed_seqs: impl IntoIterator<Item = u64>) -> Result<(), String> {
    let Some(floor) = floor else {
        return Err("devtools: true is refused: no agent may read this tab's capture yet".into());
    };
    if feed_seqs.into_iter().any(|s| s <= floor) {
        return Err("devtools: true is refused: the user's DevTools drawer holds history from before this tab was shared with AI. Reload after the user clears the drawer's history, or open the page with open_tab".into());
    }
    Ok(())
}

/// The requests the drawer may draw: only those of the document on screen
/// (`nav_id`) and only to the page's own origin. A request of an earlier page
/// or to another site (a payment provider, an analytics host) is not in a
/// picture of this one, and with no navigation known there is nothing to draw.
#[must_use]
pub(crate) fn current_page_requests(all: Vec<NetRequest>, current: Option<(u64, &str)>) -> Vec<NetRequest> {
    let Some((nav_id, url)) = current else { return Vec::new() };
    let Some(origin) = url::Url::parse(url).ok().map(|u| u.origin()).filter(url::Origin::is_tuple) else { return Vec::new() };
    all.into_iter().filter(|q| q.nav_id == nav_id && url::Url::parse(&q.url).is_ok_and(|u| u.origin() == origin)).collect()
}

/// Was the mask overlay still in place when the picture was taken? `shotEnd`
/// answers `intact: true` only when the cover was in the document, shown, and
/// held every box it was given. Anything else (the page removed or hid it, it
/// navigated, the call failed) means the image may show what it should not.
///
/// # Errors
///
/// The picture must be discarded.
pub(crate) fn cover_intact(end: &Result<Value, String>) -> Result<(), String> {
    match end {
        Ok(v) if v.get("intact").and_then(Value::as_bool) == Some(true) => Ok(()),
        Ok(_) => Err("the screenshot was discarded: the page removed or hid Astral's mask overlay (or changed document) while it was taken".into()),
        Err(e) => Err(format!("the screenshot was discarded: the mask overlay could not be verified ({})", clean_text(e, 200, false))),
    }
}

/// Did an annotated element move or resize between drawing the marks and the
/// picture? Then a mark points at the wrong place and the picture is discarded.
/// `shotEnd` says so with `annotationsMoved: true`.
///
/// # Errors
///
/// The picture must be discarded.
pub(crate) fn annotations_stable(end: &Result<Value, String>) -> Result<(), String> {
    match end {
        Ok(v) if v.get("annotationsMoved").and_then(Value::as_bool) == Some(true) => {
            Err("the screenshot was discarded: the page moved an annotated element while it was taken (an animation or a layout change); try again once the page is still".into())
        }
        _ => Ok(()),
    }
}

/// A screenshot of `tab` with every password and sensitive field covered
/// (nothing else asked for), for the callers that have no [`Handler`]: the
/// recorded frames of a test run and the layout check's picture. Fails closed:
/// a page that cannot be masked, or whose overlay was disturbed, gives no
/// image at all, never an unmasked one.
///
/// # Errors
///
/// The page could not be prepared or the overlay was not intact.
pub(crate) async fn masked_screenshot<H: Host>(host: &H, tab: &str, full_page: bool) -> Result<Vec<u8>, String> {
    let _turn = shot_turn(tab).await;
    crate::server::hide_cue(host, tab).await;
    let call = |op: &'static str, args: Value| async move {
        let raw = host.call_isolated(tab, op, args.to_string(), PAGE_CALL_TIMEOUT).await?;
        crate::scripts::parse_op_result(&raw)
    };
    let prepared = match call("shotBegin", json!({ "masks": [], "viewport": false, "drawer": null })).await {
        Ok(p) => p,
        Err(e) => {
            let _ = call("shotEnd", json!({})).await;
            return Err(format!("could not prepare the screenshot (masking): {e}"));
        }
    };
    if prepared.get("changed").and_then(Value::as_bool).unwrap_or(false) {
        tokio::time::sleep(Duration::from_millis(PAINT_MS)).await;
    }
    let taken = host.screenshot(tab, full_page).await;
    let end = call("shotEnd", json!({ "scroll": prepared.get("scroll"), "token": prepared.get("token") })).await;
    let png = taken?;
    cover_intact(&end)?;
    Ok(png)
}

/// [`masked_screenshot`] with a time limit. When the limit fires the capture
/// is dropped half way, so the cover is removed before this returns.
///
/// # Errors
///
/// The picture failed or took longer than `limit`.
pub(crate) async fn masked_screenshot_within<H: Host>(host: &H, tab: &str, full_page: bool, limit: Duration) -> Result<Vec<u8>, String> {
    if let Ok(r) = tokio::time::timeout(limit, masked_screenshot(host, tab, full_page)).await {
        return r;
    }
    clear_cover(host, tab).await;
    Err("the screenshot timed out".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn one_cover_at_a_time_per_tab() {
        let first = shot_turn("tab-lock-test").await;
        // Another tab does not wait.
        drop(shot_turn("tab-lock-test-other").await);
        // The same tab waits until the first turn ends.
        let waiting = tokio::time::timeout(Duration::from_millis(50), shot_turn("tab-lock-test")).await;
        assert!(waiting.is_err(), "the second caller must wait");
        drop(first);
        assert!(tokio::time::timeout(Duration::from_millis(500), shot_turn("tab-lock-test")).await.is_ok());
    }
    fn ann(v: Value) -> Result<Vec<Annotation>, String> {
        Annotation::parse_list(&v)
    }

    #[test]
    fn annotate_parses_every_shape_and_defaults_to_red() {
        let list = ann(json!([
            { "shape": "arrow", "to": { "role": "button", "name": "Create account" }, "text": "Click here" },
            { "shape": "circle", "target": { "css": "#avatar" } },
            { "shape": "rect", "target": { "ref": "e12" }, "color": "blue" },
            { "shape": "text", "at": { "x": 40, "y": 80 }, "text": "Step 2" },
            { "shape": "step", "target": { "role": "textbox", "name": "Email", "nth": 1 }, "n": 1 },
            { "shape": "highlight", "target": { "css": "form" } },
            { "shape": "arrow", "from": { "x": 1, "y": 2 }, "to": { "x": 30, "y": 40 } }
        ]))
        .unwrap();
        assert_eq!(list.len(), 7);
        assert_eq!(list[0].color, "red");
        assert_eq!(list[2].color, "blue");
        assert_eq!(list[2].target, Some(Spot::Ref("e12".into())));
        assert_eq!(list[3].target, Some(Spot::Point { x: 40.0, y: 80.0 }));
        assert_eq!(list[4].n, Some(1));
        assert_eq!(list[6].from, Some(Spot::Point { x: 1.0, y: 2.0 }));
        let j = list[0].to_json();
        assert_eq!(j["shape"], "arrow");
        assert_eq!(j["target"]["locator"]["name"], "Create account");
    }

    #[test]
    fn annotate_errors_name_the_index() {
        let e = ann(json!([{ "shape": "circle", "target": { "css": "a" } }, { "shape": "star", "target": { "css": "a" } }])).unwrap_err();
        assert!(e.starts_with("annotate[1]:") && e.contains("unknown shape"), "{e}");
        let e = ann(json!([{ "shape": "rect" }])).unwrap_err();
        assert!(e.contains("annotate[0]") && e.contains("needs a target"), "{e}");
        assert!(ann(json!([{ "shape": "step", "target": { "css": "a" } }])).unwrap_err().contains("needs n"));
        assert!(ann(json!([{ "shape": "text", "at": { "x": 1, "y": 1 } }])).unwrap_err().contains("needs text"));
        assert!(ann(json!([{ "shape": "rect", "target": { "css": "a" }, "color": "#f00" }])).unwrap_err().contains("unknown color"));
        assert!(ann(json!([{ "shape": "rect", "target": { "css": "a" }, "style": "x" }])).unwrap_err().contains("unknown key"));
        assert!(ann(json!([{ "shape": "rect", "target": { "css": "a" }, "n": 2 }])).unwrap_err().contains("only for step"));
        assert!(ann(json!([{ "shape": "rect", "target": { "css": "a" }, "from": { "x": 1, "y": 1 } }])).unwrap_err().contains("only for arrow"));
        assert!(ann(json!([{ "shape": "rect", "target": { "css": "a" }, "at": { "x": 1, "y": 1 } }])).unwrap_err().contains("not several"));
        assert!(ann(json!([{ "shape": "step", "target": { "css": "a" }, "n": 100 }])).unwrap_err().contains("1 to 99"));
        assert!(ann(json!({})).unwrap_err().contains("list"));
    }

    #[test]
    fn annotate_targets_are_checked() {
        for bad in [json!({ "ref": "12" }), json!({ "ref": "e1", "css": "a" }), json!({ "x": 1 }), json!({ "x": -1, "y": 2 }), json!({ "x": 1, "y": 2, "css": "a" }), json!({ "nth": 1 }), json!({ "css": "a", "html": "<b>" }), json!({ "css": "" }), json!({ "css": "a", "nth": -1 }), json!("a")] {
            assert!(ann(json!([{ "shape": "circle", "target": bad.clone() }])).is_err(), "{bad}");
        }
        assert!(ann(json!([{ "shape": "circle", "at": { "css": "a" } }])).unwrap_err().contains("at is a point"));
    }

    #[test]
    fn annotate_text_is_cleaned_and_capped_and_the_count_is_capped() {
        let long = "x".repeat(300);
        let list = ann(json!([{ "shape": "text", "at": { "x": 1, "y": 1 }, "text": format!("a\u{202e}b\u{7}{long}") }])).unwrap();
        let t = list[0].text.clone().unwrap();
        assert!(t.starts_with("abx") && !t.contains('\u{202e}') && !t.contains('\u{7}'));
        assert_eq!(t.chars().count(), MAX_ANNOTATION_TEXT + 1, "capped, plus the ellipsis");
        assert!(ann(json!([{ "shape": "text", "at": { "x": 1, "y": 1 }, "text": " \u{202e} " }])).unwrap_err().contains("text is empty"));
        let many: Vec<Value> = (0..=MAX_ANNOTATIONS).map(|_| json!({ "shape": "circle", "target": { "css": "a" } })).collect();
        assert!(ann(Value::Array(many.clone())).unwrap_err().contains("at most 20"));
        assert_eq!(ann(Value::Array(many[..MAX_ANNOTATIONS].to_vec())).unwrap().len(), 20);
    }

    #[test]
    fn annotate_goes_through_shot_opts_and_composes_with_regions() {
        let o = ShotOpts::parse(&args(json!({ "fullPage": true, "annotate": [{ "shape": "circle", "target": { "css": "a" } }] }))).unwrap();
        assert_eq!(o.annotate.len(), 1);
        let o = ShotOpts::parse(&args(json!({ "selector": "#card", "scale": 2, "mask": ["#x"], "annotate": [{ "shape": "highlight", "target": { "css": "a" } }] }))).unwrap();
        assert_eq!(o.annotate.len(), 1);
        assert!(ShotOpts::viewport(false).annotate.is_empty());
        assert!(ShotOpts::parse(&args(json!({ "annotate": [{ "shape": "nope" }] }))).unwrap_err().contains("annotate[0]"));
    }

    #[test]
    fn a_moved_annotation_discards_the_picture() {
        assert!(annotations_stable(&Ok(json!({ "intact": true, "annotationsMoved": false }))).is_ok());
        assert!(annotations_stable(&Ok(json!({ "intact": true }))).is_ok());
        assert!(annotations_stable(&Ok(json!({ "annotationsMoved": true }))).unwrap_err().contains("moved an annotated element"));
    }

    use crate::feed::RequestKind;

    fn args(v: Value) -> Map<String, Value> {
        let Value::Object(m) = v else { panic!("not an object") };
        m
    }

    fn req(seq: u64, status: u16, body: Option<&str>) -> NetRequest {
        NetRequest {
            seq,
            id: format!("r{seq}"),
            nav_id: 1,
            method: "POST".into(),
            url: "http://x.test/api/pay?token=%5Bredacted%5D".into(),
            status: Some(status),
            status_text: None,
            kind: RequestKind::Fetch,
            start_ts: 0,
            duration_ms: Some(120.0),
            size_bytes: None,
            pending: false,
            failed: None,
            request_headers: vec![("authorization".into(), "Bearer [redacted]".into()), ("x-trace".into(), "TRACE-HEADER".into())],
            response_headers: vec![("set-cookie".into(), "SESSION-HEADER".into())],
            request_body_preview: Some("REQUEST-BODY".into()),
            response_body_preview: body.map(str::to_owned),
            server_timing: None,
            timing: None,
            action: None,
            initiator: None,
            error_group_id: None,
        }
    }

    #[test]
    fn the_drawer_lists_only_the_current_document_and_its_own_origin() {
        let mut same = req(1, 200, None);
        same.nav_id = 3;
        same.url = "https://app.test/api/a".into();
        let mut older = req(2, 200, None);
        older.nav_id = 2;
        older.url = "https://app.test/api/b".into();
        let mut other_site = req(3, 200, None);
        other_site.nav_id = 3;
        other_site.url = "https://pay.example/charge".into();
        let mut other_port = req(4, 200, None);
        other_port.nav_id = 3;
        other_port.url = "https://app.test:8443/x".into();
        let mut junk = req(5, 200, None);
        junk.nav_id = 3;
        junk.url = "not a url".into();
        let all = vec![same.clone(), older, other_site, other_port, junk];
        let kept = current_page_requests(all.clone(), Some((3, "https://app.test/page")));
        assert_eq!(kept.iter().map(|q| q.seq).collect::<Vec<_>>(), [1]);
        assert!(current_page_requests(all.clone(), None).is_empty());
        assert!(current_page_requests(all, Some((3, "about:blank"))).is_empty());
    }

    #[test]
    fn only_an_intact_cover_keeps_the_picture() {
        assert!(cover_intact(&Ok(json!({"cleared": true, "intact": true}))).is_ok());
        for bad in [Ok(json!({"cleared": true})), Ok(json!({"intact": false})), Ok(json!({"intact": "true"})), Err("timeout".to_owned())] {
            assert!(cover_intact(&bad).unwrap_err().contains("discarded"), "{bad:?}");
        }
    }

    #[test]
    fn the_live_drawer_is_refused_for_history_the_agent_could_not_read() {
        assert!(history_after_reach(Some(10), [11, 12]).is_ok());
        assert!(history_after_reach(Some(10), []).is_ok());
        assert!(history_after_reach(Some(10), [11, 10]).unwrap_err().contains("before this tab was shared"));
        assert!(history_after_reach(Some(10), [3]).is_err());
        assert!(history_after_reach(None, []).unwrap_err().contains("no agent may read"));
    }

    #[test]
    fn devtools_true_takes_the_viewport_and_masks_only() {
        let o = ShotOpts::parse(&args(json!({"devtools": true, "mask": ["#a"]}))).unwrap();
        assert!(o.live_drawer && o.mask == ["#a"]);
        assert!(!ShotOpts::parse(&args(json!({}))).unwrap().live_drawer);
        for bad in [json!({"devtools": true, "fullPage": true}), json!({"devtools": true, "scale": 2}), json!({"devtools": true, "selector": "a"}), json!({"devtools": true, "drawer": true}), json!({"devtools": "yes"})] {
            assert!(ShotOpts::parse(&args(bad)).is_err());
        }
    }

    #[test]
    fn plain_arguments_are_a_viewport_shot() {
        assert_eq!(ShotOpts::parse(&args(json!({}))).unwrap(), ShotOpts::viewport(false));
        assert!(ShotOpts::parse(&args(json!({"fullPage": true}))).unwrap().full_page);
    }

    #[test]
    fn region_and_scale_are_range_checked() {
        let ok = ShotOpts::parse(&args(json!({"clip": {"x": 10, "y": 20, "w": 300, "h": 200}, "scale": 2.5}))).unwrap();
        assert_eq!((ok.clip, ok.scale), (Some(Region { x: 10.0, y: 20.0, w: 300.0, h: 200.0 }), Some(2.5)));
        for bad in [json!({"scale": 0.5}), json!({"scale": 3.5}), json!({"scale": "2"}), json!({"clip": {"x": 0, "y": 0, "w": 0, "h": 5}}), json!({"clip": {"x": -1, "y": 0, "w": 5, "h": 5}}), json!({"clip": {"x": 0, "y": 0, "w": 5}}), json!({"clip": {"x": 0, "y": 0, "w": 20000, "h": 5}}), json!({"clip": 5})] {
            assert!(ShotOpts::parse(&args(bad.clone())).is_err(), "{bad}");
        }
        let big = ShotOpts::parse(&args(json!({"clip": {"x": 0, "y": 0, "w": 2000, "h": 100}, "scale": 3}))).unwrap_err();
        assert!(big.contains("4096"), "{big}");
        assert!(ShotOpts::parse(&args(json!({"clip": {"x": 0, "y": 0, "w": 1365, "h": 100}, "scale": 3}))).is_ok());
    }

    #[test]
    fn combinations_that_make_no_sense_are_refused() {
        let clip = json!({"x": 0, "y": 0, "w": 5, "h": 5});
        for bad in [
            json!({"selector": "#a", "clip": clip}),
            json!({"fullPage": true, "selector": "#a"}),
            json!({"fullPage": true, "scale": 2}),
            json!({"fullPage": true, "drawer": true}),
            json!({"drawer": true, "selector": "#a"}),
            json!({"requestId": 3}),
            json!({"drawer": true, "detail": "response"}),
            json!({"drawer": true, "requestId": 3, "detail": "headers"}),
        ] {
            assert!(ShotOpts::parse(&args(bad.clone())).is_err(), "{bad}");
        }
    }

    #[test]
    fn masks_are_bounded_selectors() {
        let m = ShotOpts::parse(&args(json!({"mask": [" #email ", ".card"]}))).unwrap().mask;
        assert_eq!(m, vec!["#email", ".card"]);
        assert!(ShotOpts::parse(&args(json!({"mask": [""]}))).is_err());
        assert!(ShotOpts::parse(&args(json!({"mask": "#a"}))).is_err());
        assert!(ShotOpts::parse(&args(json!({"mask": vec!["a"; 51]}))).is_err());
        assert!(ShotOpts::parse(&args(json!({"mask": ["a".repeat(501)]}))).is_err());
    }

    #[test]
    fn the_drawer_defaults_to_the_response_tab_and_a_seq_as_text_works() {
        let d = ShotOpts::parse(&args(json!({"drawer": true, "requestId": "42"}))).unwrap().drawer.unwrap();
        assert_eq!((d.request, d.detail), (Some(RequestRef::Seq(42)), DrawerDetail::Response));
        let p = ShotOpts::parse(&args(json!({"drawer": true, "requestId": "r-9", "detail": "preview"}))).unwrap().drawer.unwrap();
        assert_eq!((p.request, p.detail), (Some(RequestRef::Id("r-9".into())), DrawerDetail::Preview));
    }

    #[test]
    fn the_drawer_payload_carries_no_header_and_only_redacted_data() {
        let all = vec![req(1, 200, Some(r#"{"ok":true}"#)), req(2, 500, Some(r#"{"error":"boom","api_key":"LEAK-ME"}"#))];
        let p = drawer_payload("t", &all, &DrawerOpts { request: Some(RequestRef::Seq(2)), detail: DrawerDetail::Preview }).unwrap();
        let s = p.to_string();
        for forbidden in ["TRACE-HEADER", "SESSION-HEADER", "authorization", "set-cookie", "REQUEST-BODY", "Bearer", "LEAK-ME"] {
            assert!(!s.contains(forbidden), "{forbidden} in {s}");
        }
        assert!(s.contains("boom") && s.contains("[redacted]"), "{s}");
        assert_eq!(p["detail"]["tab"], "Preview");
        assert_eq!(p["rows"].as_array().unwrap().len(), 2);
        assert_eq!(p["rows"][1]["selected"], true);
        assert_eq!(p["rows"][1]["bad"], true);
        let t = drawer_payload("t", &all, &DrawerOpts { request: Some(RequestRef::Id("r1".into())), detail: DrawerDetail::Timing }).unwrap();
        assert_eq!(t["detail"]["tab"], "Timing");
        assert!(t["detail"]["text"].as_str().unwrap().contains("No timing"));
    }

    #[test]
    fn the_drawer_refuses_an_unknown_request_and_keeps_an_old_chosen_one_listed() {
        assert!(drawer_payload("t", &[req(1, 200, None)], &DrawerOpts { request: Some(RequestRef::Seq(9)), detail: DrawerDetail::Response }).unwrap_err().contains("no such request"));
        let all: Vec<NetRequest> = (1..=30).map(|n| req(n, 200, Some("x"))).collect();
        let p = drawer_payload("t", &all, &DrawerOpts { request: Some(RequestRef::Seq(2)), detail: DrawerDetail::Response }).unwrap();
        let rows = p["rows"].as_array().unwrap();
        assert_eq!(rows.len(), DRAWER_ROWS);
        assert_eq!(rows[0]["selected"], true);
        let none = drawer_payload("t", &[], &DrawerOpts { request: None, detail: DrawerDetail::Response }).unwrap();
        assert!(none["detail"].is_null() && none["rows"].as_array().unwrap().is_empty());
    }

    #[test]
    fn an_output_over_the_side_cap_is_refused() {
        assert!(check_output(4096.0, 10.0, 1.0).is_ok());
        assert!(check_output(1366.0, 10.0, 3.0).is_err());
    }
}
