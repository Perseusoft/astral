//! The normalized shape a UADP answer takes, independent of who fetched it.
//!
//! Split out of [`crate::client`] so that it survives `--no-default-features`.
//! A response is the protocol's output, not the transport's: the desktop builds
//! one from reqwest, `crates/mobile-core` builds one from bytes URLSession or
//! OkHttp handed back, and both must agree on what the fields mean — especially
//! which of them a *service* is allowed to set.

use crate::language::LanguageOutcome;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A normalized UADP response returned by both native and scraping paths.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UadpResponse {
    /// The UADP type of the response items (e.g., "uadp:post", "uadp:transaction").
    pub uadp_type: String,
    /// The response data items.
    pub items: Vec<Value>,
    /// Pagination cursor for the next page, if any.
    pub next_cursor: Option<String>,
    /// The language of this response's content, as stated in the body
    /// (`UADP_Flexibility.md` §19.5).
    ///
    /// The in-body twin of `Content-Language`: the JSON travels further than
    /// the HTTP response it arrived in — to the model, to the chat history, to
    /// a saved layout, to TTS — and in all of those places the header is gone
    /// while the question "which language is this in?" still has to be
    /// answerable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
    /// The `Content-Language` header the service answered with, verbatim.
    ///
    /// Header-derived and therefore `skip_deserializing`: a response *body*
    /// must never be able to state its own `Content-Language`, or a service
    /// could claim a language it did not serve and defeat the whole point of
    /// negotiating.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub content_language: Option<String>,
    /// What the service did with the language we asked for.
    ///
    /// Also header-derived. Left at [`LanguageOutcome::NotNegotiated`] — and
    /// omitted from the serialized form — when no preference was set, so a
    /// caller that does not negotiate sees exactly the response it saw before.
    #[serde(
        default,
        skip_deserializing,
        skip_serializing_if = "LanguageOutcome::is_not_negotiated"
    )]
    pub language: LanguageOutcome,
}

impl UadpResponse {
    /// The language the service says this content is in, or `None` when it said
    /// nothing we understand.
    ///
    /// `Content-Language` is preferred over the body's `lang`. The header is
    /// written by whatever actually served the bytes (for a static site, the
    /// nginx rule that picked the file — §19.10); a body field is part of the
    /// payload and survives being copied from the translated file to the
    /// untranslated one. The inheritance chain of §19.5 resolves *absence*, so
    /// the body still answers when no header arrives; on outright disagreement
    /// both values stay on the response for the caller to inspect.
    #[must_use]
    pub fn served_language(&self) -> Option<&str> {
        self.content_language.as_deref().or(self.lang.as_deref())
    }
}
