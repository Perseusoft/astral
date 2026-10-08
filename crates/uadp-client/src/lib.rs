//! UADP Client crate for Astral.
//!
//! Provides the HTTP client for UADP endpoints, manifest parsing/caching,
//! and a scraping adapter fallback for non-UADP services.
//!
//! # Two halves
//!
//! The protocol and the transport are separate, and the `http` feature is the
//! seam. [`endpoint`], [`language`] and [`Manifest`] are the *contract*: what a
//! manifest may say, which URLs an action is allowed to resolve to, how a
//! language preference becomes a header and what the answer means. They are
//! pure, they are on by default and they cannot be switched off.
//!
//! [`client`], [`scraping`] and [`ManifestCache`] are the reqwest-backed
//! transport, behind `http` (default on). `crates/mobile-core` turns it off and
//! hands the I/O to the platform's own HTTP client, while still reading the
//! same contract — so an endpoint that is refused on the desktop is refused on
//! iOS and Android for the same reason, from the same code.

pub mod browse;
#[cfg(feature = "http")]
pub mod client;
pub mod endpoint;
pub mod language;
pub mod manifest;
#[cfg(feature = "http")]
pub mod scraping;

#[cfg(feature = "http")]
pub use client::{with_accept_language, UadpClient};
pub use browse::{browser_headers, validate_public_url};
pub use client_types::UadpResponse;
pub use endpoint::{resolve, resolve_raw, EndpointError, EndpointPath, Url};
pub use language::{classify, LangTag, LanguageError, LanguageOutcome, LanguagePreference};
#[cfg(feature = "http")]
pub use manifest::ManifestCache;
pub use manifest::{Languages, Manifest};
#[cfg(feature = "http")]
pub use scraping::ScrapingAdapter;

pub mod client_types;
