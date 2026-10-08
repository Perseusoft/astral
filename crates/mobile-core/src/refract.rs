//! Prism across the boundary, and the mark that cannot be lost in translation.
//!
//! # The problem the shape of this module solves
//!
//! `prism::Derived` has no public constructor. Every field is private, the only
//! way to get one is [`prism::Prism::refract`], and the only way out is
//! `to_json`, which writes the `derived` block unconditionally. That is not
//! fastidiousness: a transformation must never be able to pass as a
//! publication, so there must be no value in the program that is a UADP object
//! Astral derived and does not say so.
//!
//! A UniFFI **record** would destroy that in one line. Records are plain data:
//! Swift gets a memberwise `init`, Kotlin gets a `data class` with a public
//! constructor and `copy()`. A `RefractedPage` record would mean Swift could
//! build one from nothing, Kotlin could `copy(derived = null)`, and either could
//! take the payload fields and leave the mark behind. The invariant would hold
//! in Rust and evaporate 3 µs later.
//!
//! So [`RefractedObject`] is a UniFFI **object** — an opaque handle. UniFFI
//! gives a foreign class a constructor only when one is declared
//! `#[uniffi::constructor]`, and none is. Swift gets
//! `public class RefractedObject` with methods and **no `init`**; Kotlin gets
//! the same with a private pointer. The handle can only have come from
//! [`refract`], and [`RefractedObject::json`] is the only way to see the
//! object's fields — so reading the fields and reading the mark are the same
//! operation, and cannot be separated by anyone on either side.
//!
//! [`ProvenanceMark`] *is* a record, deliberately. It is a read-only view for a
//! UI that wants to show "derived from example.com, from the publisher's own
//! schema.org data". Being able to construct one buys an attacker nothing:
//! there is no function anywhere that accepts a `ProvenanceMark`, so a forged
//! one has nowhere to go. The asymmetry is the design — the mark is readable as
//! data and the object is not writable as data.

use std::sync::Arc;

use prism::{Capture, Method, Prism};

use crate::error::CoreError;

/// Largest HTML body this core will refract. Matches
/// [`crate::transport::MAX_RESPONSE_BYTES`] so a page that got through the
/// fetch is never refused here.
pub const MAX_HTML_BYTES: usize = 5 * 1024 * 1024;

/// Which rung of prism's fidelity ladder an object stands on.
///
/// Carried across as an enum rather than a string so a platform `switch` is
/// exhaustive: the whole point of the ladder is that a UI should present a
/// `Structure` object with less confidence than a `Declared` one, and that
/// decision should fail to compile when a fourth rung is added.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum DerivationMethod {
    /// The publisher declared it — schema.org JSON-LD or OpenGraph. The mapping
    /// is a fixed table; the same bytes give the same object.
    Declared,
    /// The document's own structure said it: an `<article>` or `<main>` with an
    /// `<h1>` and enough paragraphs. Only ever yields `uadp:article`.
    Structure,
    /// A model read the page. The only rung where a field can be *wrong* rather
    /// than *absent*. Nothing produces it today; the case exists so no future
    /// implementation can skip the mark by having nowhere to write it.
    Model,
}

impl From<Method> for DerivationMethod {
    fn from(method: Method) -> Self {
        match method {
            Method::Declared => DerivationMethod::Declared,
            Method::Structure => DerivationMethod::Structure,
            Method::Model => DerivationMethod::Model,
        }
    }
}

/// A readable view of the `derived` block.
///
/// `by` is not a field. It is always `"client"` — this code runs on the user's
/// device — and a value that is always the same is better expressed by the
/// block existing at all than by a field somebody could one day read as
/// variable. It is present in [`RefractedObject::json`], which is what travels.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ProvenanceMark {
    /// The URL the object was derived from.
    pub from: String,
    pub method: DerivationMethod,
    /// Plain name and version of what did the deriving — `prism/0.1.7`. Never a
    /// URL.
    pub engine: String,
    /// What was read off the page that bore on the decision, decisive signal
    /// first: `json-ld:NewsArticle`, `og:article`, `html:article`. Bounded
    /// tokens, never values from the page.
    pub signals: Vec<String>,
    /// Unix seconds at which the page was retrieved.
    pub retrieved_ts: i64,
    /// JSON paths of base-contract fields that hold a filler rather than a
    /// fact — `$.ts` when an article declared no date. A UI must not present
    /// one of these as something the page said.
    pub synthesized: Vec<String>,
}

/// A UADP object Astral derived from a page, as an opaque handle.
///
/// No constructor crosses the boundary. See the module docs for why that is the
/// whole design and not an oversight.
/// `Debug` prints the type and the mark, never the payload — a derived object
/// can hold the text of a page, and a log line is not where that belongs.
#[derive(uniffi::Object)]
pub struct RefractedObject {
    inner: prism::Derived,
}

#[uniffi::export]
impl RefractedObject {
    /// The UADP type the page could honestly be said to have. `uadp:web_page`
    /// is the floor and is a type, not an error.
    pub fn uadp_type(&self) -> String {
        self.inner.uadp_type().to_string()
    }

    /// `false` when the honest answer was the floor.
    pub fn is_typed(&self) -> bool {
        self.inner.is_typed()
    }

    pub fn id(&self) -> String {
        self.inner.id().to_string()
    }

    pub fn ts(&self) -> i64 {
        self.inner.ts()
    }

    /// One line, at most 120 characters. Safe to put in a list row.
    pub fn label(&self) -> String {
        self.inner.label().to_string()
    }

    pub fn lang(&self) -> Option<String> {
        self.inner.lang().map(str::to_string)
    }

    /// Where this object came from and how. Read-only.
    pub fn mark(&self) -> ProvenanceMark {
        let mark = self.inner.mark();
        ProvenanceMark {
            from: mark.from().to_string(),
            method: mark.method().into(),
            engine: prism::Mark::ENGINE.to_string(),
            signals: mark.signals().map(str::to_string).collect(),
            retrieved_ts: mark.retrieved_ts(),
            synthesized: mark.synthesized().iter().map(|s| (*s).to_string()).collect(),
        }
    }

    /// The UADP+JSON object, as a string for the platform's own decoder.
    ///
    /// The **only** way to see this object's fields, and it always carries
    /// `derived`. There is deliberately no `fields()`, no `payload()` and no
    /// per-type accessor: every one of those would be a way to hold the content
    /// without the provenance, which is exactly the state `prism` was built to
    /// make unrepresentable.
    ///
    /// A string rather than a decoded structure because the 52 canonical UADP
    /// types are not worth mirroring as 52 UniFFI records that would then have
    /// to be kept in step with `packages/uadp-core`; both platforms have a JSON
    /// decoder and `uadp-core`'s schemas are the shared definition.
    pub fn json(&self) -> String {
        self.inner.to_json().to_string()
    }
}

impl RefractedObject {
    pub(crate) fn new(inner: prism::Derived) -> Arc<Self> {
        Arc::new(RefractedObject { inner })
    }
}

impl std::fmt::Debug for RefractedObject {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RefractedObject")
            .field("uadp_type", &self.inner.uadp_type())
            .field("from", &self.inner.mark().from())
            .field("method", &self.inner.mark().method().as_str())
            .finish_non_exhaustive()
    }
}

/// Derive a marked UADP object from HTML the app already has.
///
/// For the case where the page arrived some other way — a `WKWebView` the user
/// was already looking at, a share-sheet payload, a cached body. When the core
/// did the fetching, use [`crate::AstralCore::read_page`], which knows when it
/// fetched.
///
/// `retrieved_ts` is Unix seconds, stated by the caller. Prism has no clock, so
/// refracting the same capture twice gives the same object — and the caller is
/// the only thing that knows when those bytes were actually obtained.
///
/// **Synchronous, and CPU-bound.** Parsing a multi-megabyte page is tens of
/// milliseconds. Call it off the main thread: `Task.detached` or
/// `withContext(Dispatchers.Default)`. It is not exposed as `async` because
/// pretending CPU work is I/O would hide which thread it runs on, and the
/// platform's own scheduler — with its priorities and its cancellation — is
/// better at placing it than a thread pool smuggled inside a library.
///
/// # Errors
///
/// [`CoreError::InvalidInput`] for a URL that is not absolute `http(s)`,
/// [`CoreError::Refused`] for HTML over [`MAX_HTML_BYTES`].
#[uniffi::export]
#[allow(
    clippy::needless_pass_by_value,
    reason = "UniFFI lifts foreign strings into owned `String`s; there is no \
              borrow on the other side of the boundary to take instead"
)]
pub fn refract(
    url: String,
    html: String,
    retrieved_ts: i64,
) -> Result<Arc<RefractedObject>, CoreError> {
    refract_str(&url, &html, retrieved_ts)
}

pub(crate) fn refract_str(
    url: &str,
    html: &str,
    retrieved_ts: i64,
) -> Result<Arc<RefractedObject>, CoreError> {
    if html.len() > MAX_HTML_BYTES {
        return Err(CoreError::refused(format!(
            "page too large to refract: over {} MB",
            MAX_HTML_BYTES / 1024 / 1024
        )));
    }
    let capture = Capture::new(url, html, retrieved_ts)
        .map_err(|e| CoreError::invalid(e.to_string()))?;
    Ok(RefractedObject::new(Prism::new().refract(&capture)))
}

#[cfg(test)]
#[path = "refract_tests.rs"]
mod tests;
