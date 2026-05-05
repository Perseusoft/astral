//! Identity Broker crate for Astral.
//!
//! Handles WebAuthn passkey registration, key storage, and UADP token signing.
//! Private keys never leave the device — all crypto operations stay in Rust.
//!
//! # Status: STUB (pre-alpha)
//!
//! `sign_uadp_token` currently returns a placeholder signature and
//! `register_complete` does not verify attestation. This crate is NOT
//! production-safe. Building a release binary that links it requires
//! opting in with the `stub` feature to acknowledge the gap.

// Guardrail: block the stub from being compiled into release binaries
// unless the caller explicitly opts in with `--features stub`.
#[cfg(all(not(debug_assertions), not(feature = "real-keystore")))]
compile_error!(
    "identity-broker requires the `real-keystore` feature in release mode"
);

pub mod keystore;
pub mod token;
pub mod webauthn;

pub use keystore::{KeyStore, KeyStoreError, SecretStore};
pub use token::UadpToken;
pub use webauthn::IdentityBroker;
