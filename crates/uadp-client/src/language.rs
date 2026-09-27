//! Content-language negotiation for UADP requests (`UADP_Flexibility.md` §19).
//!
//! Negotiation is HTTP's own: the client sends `Accept-Language`, the service
//! answers with `Content-Language` and `Vary: Accept-Language`. Nothing here
//! invents a query parameter, and nothing here guesses the language of a piece
//! of text — a service declares what it serves, a client asks, and the answer
//! travels back labelled.
//!
//! This module is the Rust twin of `packages/uadp-core/src/language.ts`. It
//! implements the two halves a Rust caller needs:
//!
//! 1. [`LanguagePreference`] → a well-formed `Accept-Language` value, the
//!    user's language first at `q=1` (a static site reads only the first tag;
//!    nginx does not weigh `q`), followed by the fallback chain.
//! 2. [`classify`] → the three-way answer the caller must be able to tell
//!    apart: the requested language arrived, a *declared* fallback arrived, or
//!    the service never claimed to serve that language at all.
//!
//! The guiding rule of §19: *a reply in English inside a Spanish interface is
//! not a bug; a reply in English that the interface presents as Spanish is.*
//! So every path here either knows which language it is holding or says that
//! it does not.

use std::fmt;

use serde::{Deserialize, Deserializer, Serialize};

/// Most tags this client puts in one `Accept-Language` header.
///
/// `LANGUAGE_FLOOR.accept_language_entries_max` (§19.9). A client MAY be
/// stricter; it MUST NOT be looser.
pub const ACCEPT_LANGUAGE_ENTRIES_MAX: usize = 4;

/// Most languages a manifest may declare in `languages.content` (§19.9).
pub const CONTENT_LANGUAGES_MAX: usize = 32;

/// Longest tag we will even look at. `zh-Hant-TW` is 10 bytes; 16 leaves room
/// for the subset without letting a caller hand us an essay to parse.
const MAX_TAG_LEN: usize = 16;

/// Errors from parsing a language preference.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LanguageError {
    /// The preference held no usable tag at all.
    #[error("language preference is empty")]
    Empty,

    /// The tag is not in the BCP 47 subset UADP allows.
    #[error("not a BCP 47 tag like es, es-419, pt-BR or zh-Hant-TW: {0:?}")]
    MalformedTag(String),
}

/// A validated BCP 47 tag in the subset UADP allows: `language[-Script][-REGION]`.
///
/// `es`, `es-419`, `pt-BR`, `zh-Hant-TW`. No extensions, no private use, no
/// wildcard — `*` is a request, never a declaration, and this client never
/// sends one (§19.2).
///
/// The only way to build one is [`LangTag::parse`], which rebuilds the tag from
/// subtags it has checked character by character. That is what makes a header
/// assembled from these values safe: a `LangTag` cannot contain a separator, a
/// space, a control character, CR or LF, so no preference value — however it
/// reached us — can smuggle a second header line into a request.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct LangTag(String);

impl LangTag {
    /// Parse and canonicalise a language tag.
    ///
    /// Case is canonicalised rather than rejected (`ES-mx` → `es-MX`): RFC 5646
    /// defines tags as case-insensitive, and the preference reaching us comes
    /// from a UI store or an OS locale, which are careless about case but not
    /// malicious in it. `_` is accepted as a separator for the same reason and
    /// always emitted as `-`. Structure, on the other hand, is not negotiable:
    /// anything that is not `language[-Script][-REGION]` is refused.
    ///
    /// # Errors
    ///
    /// [`LanguageError::MalformedTag`] when the input is empty, too long, or
    /// not shaped like a tag in the subset.
    pub fn parse(raw: &str) -> Result<Self, LanguageError> {
        let trimmed = raw.trim();
        let malformed = || LanguageError::MalformedTag(raw.to_string());
        if trimmed.is_empty() || trimmed.len() > MAX_TAG_LEN {
            return Err(malformed());
        }

        let mut parts = trimmed.split(['-', '_']);
        let language = parts.next().ok_or_else(malformed)?;
        if !(2..=3).contains(&language.len()) || !language.bytes().all(|b| b.is_ascii_alphabetic())
        {
            return Err(malformed());
        }
        let mut canonical = language.to_ascii_lowercase();

        let mut script_seen = false;
        let mut region_seen = false;
        for part in parts {
            if part.len() == 4 && part.bytes().all(|b| b.is_ascii_alphabetic()) {
                // Script must precede region and appear at most once.
                if script_seen || region_seen {
                    return Err(malformed());
                }
                script_seen = true;
                canonical.push('-');
                canonical.push(part.as_bytes()[0].to_ascii_uppercase() as char);
                canonical.push_str(&part[1..].to_ascii_lowercase());
            } else if is_region_subtag(part) {
                if region_seen {
                    return Err(malformed());
                }
                region_seen = true;
                canonical.push('-');
                canonical.push_str(&part.to_ascii_uppercase());
            } else {
                // Extensions, private use, variants, `*`, empty subtags.
                return Err(malformed());
            }
        }

        Ok(Self(canonical))
    }

    /// The canonical tag.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The primary language subtag: `es-419` → `es`.
    #[must_use]
    pub fn primary(&self) -> &str {
        self.0.split('-').next().unwrap_or(&self.0)
    }

    /// The same tag with its last subtag dropped: `zh-Hant-TW` → `zh-Hant` →
    /// `zh` → `None`. This is the fallback chain a client walks so that a
    /// service holding only the broader tag can still match.
    #[must_use]
    pub fn parent(&self) -> Option<Self> {
        let cut = self.0.rfind('-')?;
        Some(Self(self.0[..cut].to_string()))
    }

    /// RFC 4647 basic filtering, with `self` as the *range* and `tag` as an
    /// available tag: equal, or `tag` extends `self` at a subtag boundary.
    ///
    /// `es` covers `es` and `es-MX`; `es-MX` does not cover `es`. That
    /// asymmetry is the whole reason [`LanguagePreference::request_chain`]
    /// exists.
    #[must_use]
    pub fn covers(&self, tag: &Self) -> bool {
        let (range, other) = (self.0.as_str(), tag.0.as_str());
        if range.eq_ignore_ascii_case(other) {
            return true;
        }
        other.len() > range.len()
            && other.as_bytes()[range.len()] == b'-'
            && other[..range.len()].eq_ignore_ascii_case(range)
    }
}

fn is_region_subtag(part: &str) -> bool {
    match part.len() {
        2 => part.bytes().all(|b| b.is_ascii_alphabetic()),
        3 => part.bytes().all(|b| b.is_ascii_digit()),
        _ => false,
    }
}

impl fmt::Display for LangTag {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl AsRef<str> for LangTag {
    fn as_ref(&self) -> &str {
        &self.0
    }
}

impl std::str::FromStr for LangTag {
    type Err = LanguageError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Self::parse(s)
    }
}

impl<'de> Deserialize<'de> for LangTag {
    /// Validates on the way in, so a manifest cannot put an unparsable tag into
    /// a typed field. A `languages` block with one bad tag is discarded whole
    /// (§19.11) rather than half-trusted.
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Self::parse(&raw).map_err(serde::de::Error::custom)
    }
}

/// The user's content-language preference, ordered, most wanted first.
///
/// Built from the language the user chose (`apps/desktop/src/store/language.ts`
/// on the desktop). Secondary tags are only ever the ones the user actually
/// declared: sending `en;q=0.5` on behalf of a Spanish speaker who never asked
/// for English biases every answer they get (§19.2 MAY).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LanguagePreference {
    tags: Vec<LangTag>,
}

impl LanguagePreference {
    /// A preference for a single language.
    ///
    /// # Errors
    ///
    /// [`LanguageError::MalformedTag`] if the tag is not in the subset.
    pub fn new(preferred: &str) -> Result<Self, LanguageError> {
        Ok(Self {
            tags: vec![LangTag::parse(preferred)?],
        })
    }

    /// A preference over several languages, most wanted first. Duplicates are
    /// dropped; the list is capped at [`ACCEPT_LANGUAGE_ENTRIES_MAX`].
    ///
    /// # Errors
    ///
    /// [`LanguageError::MalformedTag`] for the first tag outside the subset —
    /// a preference is user configuration, and silently dropping part of it
    /// would leave the user with content in a language they never asked for and
    /// no way to see why. [`LanguageError::Empty`] if no tag was given.
    pub fn from_tags<I, S>(tags: I) -> Result<Self, LanguageError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut parsed: Vec<LangTag> = Vec::new();
        for raw in tags {
            let tag = LangTag::parse(raw.as_ref())?;
            if !parsed.contains(&tag) {
                parsed.push(tag);
            }
            if parsed.len() == ACCEPT_LANGUAGE_ENTRIES_MAX {
                break;
            }
        }
        if parsed.is_empty() {
            return Err(LanguageError::Empty);
        }
        Ok(Self { tags: parsed })
    }

    /// The language the user actually asked for — the one at `q=1`.
    #[must_use]
    pub fn primary(&self) -> &LangTag {
        // `from_tags` and `new` both refuse to build an empty preference.
        &self.tags[0]
    }

    /// The declared preference, in order.
    #[must_use]
    pub fn tags(&self) -> &[LangTag] {
        &self.tags
    }

    /// Every tag this client will name in `Accept-Language`, in order of
    /// descending quality.
    ///
    /// For each preferred tag, in order:
    ///
    /// 1. the tag itself;
    /// 2. when `declared` is known, the variants of it the service says it has
    ///    — basic filtering does not match `es` requested against `es-ES`
    ///    available (§19.3), so a client that wants content from a service
    ///    holding only a regional variant has to name that variant;
    /// 3. its broader ancestors (`zh-Hant-TW` → `zh-Hant` → `zh`), for the
    ///    opposite case: a regional request against a service that only has the
    ///    plain language.
    ///
    /// Capped at [`ACCEPT_LANGUAGE_ENTRIES_MAX`]. Never contains `*`.
    #[must_use]
    pub fn request_chain(&self, declared: Option<&[LangTag]>) -> Vec<LangTag> {
        let mut chain: Vec<LangTag> = Vec::new();
        let push = |chain: &mut Vec<LangTag>, tag: LangTag| {
            if chain.len() < ACCEPT_LANGUAGE_ENTRIES_MAX && !chain.contains(&tag) {
                chain.push(tag);
            }
        };

        for tag in &self.tags {
            push(&mut chain, tag.clone());
            if let Some(declared) = declared {
                for variant in declared.iter().filter(|d| *d != tag && tag.covers(d)) {
                    push(&mut chain, variant.clone());
                }
            }
            let mut ancestor = tag.parent();
            while let Some(current) = ancestor {
                ancestor = current.parent();
                push(&mut chain, current);
            }
        }

        chain
    }

    /// The `Accept-Language` value to send, e.g. `es-ES, es;q=0.9, en;q=0.8`.
    ///
    /// The user's language is always first at `q=1`, with no `q` written out:
    /// a static site reads the first tag and nothing else (§19.10), so position
    /// carries the meaning that `q` only documents.
    #[must_use]
    pub fn header_value(&self, declared: Option<&[LangTag]>) -> String {
        format_accept_language(&self.request_chain(declared))
    }

    /// Whether a served language is one of the things we asked for.
    ///
    /// Basic filtering against every range in the request chain — so a service
    /// answering `es` to a `pt-BR, pt` request does not count, while one
    /// answering `es-MX` to an `es` request does.
    #[must_use]
    pub fn accepts(&self, served: &LangTag, declared: Option<&[LangTag]>) -> bool {
        self.request_chain(declared)
            .iter()
            .any(|range| range.covers(served))
    }
}

/// Render a chain as an `Accept-Language` value: first tag at `q=1` (implicit),
/// each following tag one tenth lower.
#[must_use]
pub fn format_accept_language(chain: &[LangTag]) -> String {
    let mut out = String::new();
    for (index, tag) in chain.iter().take(ACCEPT_LANGUAGE_ENTRIES_MAX).enumerate() {
        if index > 0 {
            out.push_str(", ");
        }
        out.push_str(tag.as_str());
        if index > 0 {
            // The cap keeps `index` below 10, so the tenths digit is exact and
            // no float formatting is involved.
            out.push_str(";q=0.");
            out.push_str(&(10 - index).to_string());
        }
    }
    out
}

/// The language a `Content-Language` header claims, or `None` when it claims
/// nothing we understand.
///
/// `Content-Language` is legally a list. UADP serves one language per response
/// (§19.5: the object is the unit of translation, and a response is not a
/// mixture), so only the first tag is meaningful; a header we cannot parse is
/// treated as no answer rather than as an answer we invent a meaning for.
#[must_use]
pub fn parse_content_language(header: &str) -> Option<LangTag> {
    let first = header.split(',').next()?.split(';').next()?;
    LangTag::parse(first).ok()
}

/// What the service did with the language we asked for.
///
/// The point of this type is that a caller cannot accidentally present content
/// as being in the requested language: every variant either names the language
/// that actually arrived or admits that nothing named it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum LanguageOutcome {
    /// No preference was set, so nothing was negotiated and no header was sent.
    /// This is the pre-negotiation behaviour, unchanged.
    #[default]
    NotNegotiated,

    /// The service served the language we asked for (exactly, or a variant our
    /// request covered).
    AsRequested {
        /// The language that arrived.
        served: LangTag,
    },

    /// The service served a different language, and its manifest declares it:
    /// a deliberate fallback (typically `languages.default`), not a fault.
    /// Content must be labelled to the user (§19.11).
    Fallback {
        /// What we asked for.
        requested: LangTag,
        /// What arrived instead.
        served: LangTag,
    },

    /// The manifest never declared the requested language, so asking could not
    /// have succeeded. `served` is what arrived, when the service said.
    Unsupported {
        /// What we asked for.
        requested: LangTag,
        /// What arrived, if the service labelled it.
        served: Option<LangTag>,
    },

    /// We asked, and the service labelled its answer with nothing at all —
    /// no `Content-Language`, no `lang` in the body — and its manifest does
    /// not settle the question either. The caller must not claim this content
    /// is in the requested language.
    Unknown {
        /// What we asked for.
        requested: LangTag,
    },
}

impl LanguageOutcome {
    /// True when no negotiation took place.
    ///
    /// Used to keep the serialized response byte-identical to the
    /// pre-negotiation shape for callers that set no preference.
    #[must_use]
    pub const fn is_not_negotiated(&self) -> bool {
        matches!(self, Self::NotNegotiated)
    }

    /// The language actually being held, when it is known.
    #[must_use]
    pub const fn served(&self) -> Option<&LangTag> {
        match self {
            Self::AsRequested { served } | Self::Fallback { served, .. } => Some(served),
            Self::Unsupported { served, .. } => served.as_ref(),
            Self::NotNegotiated | Self::Unknown { .. } => None,
        }
    }

    /// True when the content is in a language the user did not ask for, and we
    /// know it. The caller MUST label it (§19.11).
    #[must_use]
    pub const fn needs_language_notice(&self) -> bool {
        matches!(self, Self::Fallback { .. } | Self::Unsupported { .. })
    }
}

/// Decide what happened, from what we asked for, what the service said it
/// served, and what its manifest declares it can serve.
///
/// `served` is the raw `Content-Language` value (or the response's `lang`);
/// `declared` is `languages.content` from the manifest, or `None` for a service
/// that declares nothing — in which case "the service cannot serve that
/// language" is simply not knowable and is never claimed.
#[must_use]
pub fn classify(
    preference: Option<&LanguagePreference>,
    served: Option<&str>,
    declared: Option<&[LangTag]>,
) -> LanguageOutcome {
    let Some(preference) = preference else {
        return LanguageOutcome::NotNegotiated;
    };
    let requested = preference.primary().clone();
    let served = served.and_then(parse_content_language);

    if let Some(served) = &served {
        if preference.accepts(served, declared) {
            return LanguageOutcome::AsRequested {
                served: served.clone(),
            };
        }
    }

    // Asking a service for a language its own manifest never lists is a
    // different situation from a service that has the language and chose not
    // to serve it here, and the user-facing copy differs: one is "this service
    // has no Spanish", the other "this page has no Spanish yet".
    if let Some(declared) = declared {
        let reachable = preference
            .request_chain(Some(declared))
            .iter()
            .any(|range| declared.iter().any(|tag| range.covers(tag)));
        if !reachable {
            return LanguageOutcome::Unsupported { requested, served };
        }
    }

    match served {
        Some(served) => LanguageOutcome::Fallback { requested, served },
        None => LanguageOutcome::Unknown { requested },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tag(s: &str) -> LangTag {
        LangTag::parse(s).expect("test tag parses")
    }

    fn tags(list: &[&str]) -> Vec<LangTag> {
        list.iter().map(|s| tag(s)).collect()
    }

    #[test]
    fn the_subset_of_bcp_47_is_accepted_and_canonicalised() {
        for (raw, expected) in [
            ("es", "es"),
            ("en", "en"),
            ("es-419", "es-419"),
            ("pt-BR", "pt-BR"),
            ("pt-br", "pt-BR"),
            ("ES_mx", "es-MX"),
            ("zh-Hant-TW", "zh-Hant-TW"),
            ("zh-hant", "zh-Hant"),
            ("  es-ES  ", "es-ES"),
            ("fil", "fil"),
        ] {
            assert_eq!(tag(raw).as_str(), expected, "canonicalising {raw:?}");
        }
    }

    /// The header is assembled from user-influenced preference data, so a tag
    /// that is not a tag must never reach it.
    #[test]
    fn anything_that_is_not_a_tag_is_refused() {
        for raw in [
            "",
            "   ",
            "-",
            "e",
            "english",
            "es-",
            "es--MX",
            "es-MEX",
            "es-4199",
            "es-419-419",
            "es-Latn-Hant",
            "es-MX-Latn",
            "es-x-private",
            "es-u-co-phonebk",
            "*",
            "es;q=1",
            "es, en",
            "es\r\nX-Injected: 1",
            "es\nX-Injected: 1",
            "es\0",
            "es en",
            "zh-Hant-TW-extra",
        ] {
            assert_eq!(
                LangTag::parse(raw),
                Err(LanguageError::MalformedTag(raw.to_string())),
                "should refuse {raw:?}"
            );
        }
    }

    /// The header is built from validated subtags, so even a hostile
    /// preference cannot open a second header line.
    #[test]
    fn a_preference_cannot_inject_a_header() {
        assert!(LanguagePreference::new("es\r\nAuthorization: Bearer x").is_err());
        let built = LanguagePreference::from_tags(["es-ES", "es", "en"])
            .expect("valid tags")
            .header_value(None);
        assert!(!built.contains(['\r', '\n']));
    }

    #[test]
    fn the_q_chain_steps_down_one_tenth_per_tag() {
        let pref = LanguagePreference::from_tags(["es-ES", "es", "en"]).expect("valid tags");
        assert_eq!(pref.header_value(None), "es-ES, es;q=0.9, en;q=0.8");
    }

    /// A single regional preference still reaches a service that only holds the
    /// plain language: the ancestors of the tag are named explicitly.
    #[test]
    fn a_regional_preference_falls_back_to_its_ancestors() {
        assert_eq!(
            LanguagePreference::new("pt-BR")
                .expect("valid tag")
                .header_value(None),
            "pt-BR, pt;q=0.9"
        );
        assert_eq!(
            LanguagePreference::new("zh-Hant-TW")
                .expect("valid tag")
                .header_value(None),
            "zh-Hant-TW, zh-Hant;q=0.9, zh;q=0.8"
        );
    }

    /// The other direction, which basic filtering does not cover: `es` asked,
    /// only `es-ES` available. Naming the declared variant is the only way a
    /// client gets Spanish out of that service.
    #[test]
    fn a_service_with_only_a_regional_variant_is_still_matched() {
        let declared = tags(&["en", "es-ES", "es-419"]);
        let pref = LanguagePreference::new("es").expect("valid tag");
        assert_eq!(
            pref.header_value(Some(&declared)),
            "es, es-ES;q=0.9, es-419;q=0.8"
        );
        // And the answer counts as what we asked for.
        assert!(pref.accepts(&tag("es-ES"), Some(&declared)));
    }

    #[test]
    fn the_header_never_exceeds_the_floor() {
        let pref = LanguagePreference::from_tags(["zh-Hant-TW", "es-419", "pt-BR", "en", "fr"])
            .expect("valid tags");
        assert_eq!(pref.tags().len(), ACCEPT_LANGUAGE_ENTRIES_MAX);
        let header = pref.header_value(None);
        assert_eq!(header.split(',').count(), ACCEPT_LANGUAGE_ENTRIES_MAX);
        assert_eq!(header, "zh-Hant-TW, zh-Hant;q=0.9, zh;q=0.8, es-419;q=0.7");
        assert!(!header.contains('*'));
    }

    #[test]
    fn a_duplicate_preference_is_named_once() {
        let pref = LanguagePreference::from_tags(["es", "ES", "en"]).expect("valid tags");
        assert_eq!(pref.header_value(None), "es, en;q=0.9");
    }

    #[test]
    fn an_empty_preference_is_refused() {
        let empty: [&str; 0] = [];
        assert_eq!(
            LanguagePreference::from_tags(empty),
            Err(LanguageError::Empty)
        );
    }

    #[test]
    fn basic_filtering_is_asymmetric() {
        assert!(tag("es").covers(&tag("es")));
        assert!(tag("es").covers(&tag("es-MX")));
        assert!(!tag("es-MX").covers(&tag("es")));
        assert!(!tag("es").covers(&tag("est")));
    }

    #[test]
    fn a_content_language_header_is_read_conservatively() {
        assert_eq!(parse_content_language("es"), Some(tag("es")));
        assert_eq!(parse_content_language("ES-mx"), Some(tag("es-MX")));
        assert_eq!(parse_content_language(" en , es "), Some(tag("en")));
        assert_eq!(parse_content_language(""), None);
        assert_eq!(parse_content_language("*"), None);
        assert_eq!(parse_content_language("not a language"), None);
    }

    #[test]
    fn no_preference_means_nothing_was_negotiated() {
        assert_eq!(
            classify(None, Some("en"), Some(&tags(&["en"]))),
            LanguageOutcome::NotNegotiated
        );
    }

    #[test]
    fn the_requested_language_arriving_is_recognised() {
        let pref = LanguagePreference::new("es").expect("valid tag");
        let declared = tags(&["en", "es"]);
        assert_eq!(
            classify(Some(&pref), Some("es"), Some(&declared)),
            LanguageOutcome::AsRequested { served: tag("es") }
        );
        // A regional answer to a plain request is still what we asked for.
        assert_eq!(
            classify(Some(&pref), Some("es-MX"), Some(&declared)),
            LanguageOutcome::AsRequested {
                served: tag("es-MX")
            }
        );
    }

    /// The service has Spanish, answered in English: a declared fallback that
    /// the caller must label rather than pass off as Spanish.
    #[test]
    fn a_declared_language_other_than_the_one_asked_for_is_a_fallback() {
        let pref = LanguagePreference::new("es").expect("valid tag");
        let outcome = classify(Some(&pref), Some("en"), Some(&tags(&["en", "es"])));
        assert_eq!(
            outcome,
            LanguageOutcome::Fallback {
                requested: tag("es"),
                served: tag("en"),
            }
        );
        assert!(outcome.needs_language_notice());
        assert_eq!(outcome.served(), Some(&tag("en")));
    }

    /// Astral's own landing manifest today: `content: ["en"]`. Asking for
    /// Spanish cannot succeed, and that is a different message to the user.
    #[test]
    fn a_language_the_manifest_never_declares_is_unsupported() {
        let pref = LanguagePreference::new("es").expect("valid tag");
        let outcome = classify(Some(&pref), Some("en"), Some(&tags(&["en"])));
        assert_eq!(
            outcome,
            LanguageOutcome::Unsupported {
                requested: tag("es"),
                served: Some(tag("en")),
            }
        );
        assert!(outcome.needs_language_notice());

        // Knowable from the manifest alone, even before the service answers.
        assert_eq!(
            classify(Some(&pref), None, Some(&tags(&["en"]))),
            LanguageOutcome::Unsupported {
                requested: tag("es"),
                served: None,
            }
        );
    }

    /// A service that serves the language and says so in a variant is reachable
    /// because the request named that variant.
    #[test]
    fn a_declared_variant_is_not_reported_as_unsupported() {
        let pref = LanguagePreference::new("es").expect("valid tag");
        assert_eq!(
            classify(Some(&pref), Some("es-ES"), Some(&tags(&["en", "es-ES"]))),
            LanguageOutcome::AsRequested {
                served: tag("es-ES")
            }
        );
    }

    /// No `Content-Language`, no manifest: we asked and got no answer about the
    /// language. Saying so is the only honest option — assuming success here is
    /// exactly how foreign content gets presented as requested.
    #[test]
    fn a_response_without_content_language_is_unknown() {
        let pref = LanguagePreference::new("es").expect("valid tag");
        let outcome = classify(Some(&pref), None, None);
        assert_eq!(
            outcome,
            LanguageOutcome::Unknown {
                requested: tag("es")
            }
        );
        assert_eq!(outcome.served(), None);
        assert!(!outcome.needs_language_notice());

        // An unparsable header is no answer either.
        assert_eq!(
            classify(Some(&pref), Some("¿qué?"), None),
            LanguageOutcome::Unknown {
                requested: tag("es")
            }
        );
    }

    #[test]
    fn an_unlabelled_answer_from_a_service_that_has_the_language_stays_unknown() {
        let pref = LanguagePreference::new("es").expect("valid tag");
        assert_eq!(
            classify(Some(&pref), None, Some(&tags(&["en", "es"]))),
            LanguageOutcome::Unknown {
                requested: tag("es")
            }
        );
    }

    #[test]
    fn the_outcome_serializes_for_ipc() {
        let json = serde_json::to_value(LanguageOutcome::Fallback {
            requested: tag("es"),
            served: tag("en"),
        })
        .expect("serializes");
        assert_eq!(
            json,
            serde_json::json!({ "state": "fallback", "requested": "es", "served": "en" })
        );
        assert_eq!(
            serde_json::to_value(LanguageOutcome::NotNegotiated).expect("serializes"),
            serde_json::json!({ "state": "not_negotiated" })
        );
    }

    #[test]
    fn a_tag_field_refuses_a_bad_value_on_deserialization() {
        assert!(serde_json::from_value::<LangTag>(serde_json::json!("es-419")).is_ok());
        assert!(serde_json::from_value::<LangTag>(serde_json::json!("*")).is_err());
        assert!(
            serde_json::from_value::<Vec<LangTag>>(serde_json::json!(["en", "nope!"])).is_err()
        );
    }
}
