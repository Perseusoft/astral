//! UADP Client crate for Astral.
//!
//! Provides the HTTP client for UADP endpoints, manifest parsing/caching,
//! and a scraping adapter fallback for non-UADP services.

pub mod client;
pub mod endpoint;
pub mod language;
pub mod manifest;
pub mod scraping;

pub use client::{with_accept_language, UadpClient, UadpResponse};
pub use endpoint::{resolve, resolve_raw, EndpointError, EndpointPath, Url};
pub use language::{classify, LangTag, LanguageError, LanguageOutcome, LanguagePreference};
pub use manifest::{Languages, Manifest, ManifestCache};
pub use scraping::ScrapingAdapter;
