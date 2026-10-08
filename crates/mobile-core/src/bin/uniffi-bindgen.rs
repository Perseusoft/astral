//! The binding generator, as a binary in the crate that defines the interface.
//!
//! UniFFI's CLI has to be built from the same `uniffi` version as the library
//! it reads, or the metadata it finds in the compiled artifact is a version it
//! does not understand. Vendoring it here as a `[[bin]]` makes that automatic:
//! `cargo run --features bindgen --bin uniffi-bindgen` can only ever be the
//! matching generator. See `generate-bindings.sh`.
fn main() {
    uniffi::uniffi_bindgen_main();
}
