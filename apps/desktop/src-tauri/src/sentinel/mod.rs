//! Sentinel client module for the Astral desktop application.
//!
//! Provides HTTP client, offline caching, crypto utilities, and sync
//! logic for communicating with the astral-sentinel server.

pub mod cache;
pub mod client;
pub mod crypto;
pub mod sync;
pub mod types;

pub use client::SentinelClient;
pub use types::*;
