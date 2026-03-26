//! UADP Client crate for Astral.
//!
//! Provides the HTTP client for UADP endpoints, manifest parsing/caching,
//! and a scraping adapter fallback for non-UADP services.

pub mod client;
pub mod manifest;
pub mod scraping;

pub use client::UadpClient;
pub use manifest::{Manifest, ManifestCache};
pub use scraping::ScrapingAdapter;
