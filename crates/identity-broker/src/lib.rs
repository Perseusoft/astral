//! Identity Broker crate for Astral.
//!
//! Handles WebAuthn passkey registration, key storage, and UADP token signing.
//! Private keys never leave the device — all crypto operations stay in Rust.

pub mod keystore;
pub mod token;
pub mod webauthn;

pub use keystore::KeyStore;
pub use token::UadpToken;
pub use webauthn::IdentityBroker;
