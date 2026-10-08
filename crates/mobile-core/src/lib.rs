//! Astral's shared core for the native iOS and Android apps.
//!
//! # What this crate is
//!
//! Astral's value is not its UI. It is the protocol work that already exists in
//! Rust: `prism` derives typed, marked UADP objects from pages that never heard
//! of UADP; `uadp-client` holds what a manifest may say and which URLs an action
//! may resolve to; `uadp_client::browse` holds where a request may go and what
//! it looks like on the wire. Written a second time in Swift and a third time in
//! Kotlin, those would become three behaviours that drift — and the ones that
//! drift first are the ones nobody looks at, like whether `::ffff:127.0.0.1`
//! counts as loopback.
//!
//! So: **one Rust core, two native UIs.** This crate is the boundary. It adds
//! almost no logic of its own; it decides *shapes*.
//!
//! # Where async lives
//!
//! On the platform. There is no tokio here, no thread pool and no executor.
//!
//!   * **Pure functions are synchronous.** [`layout::plan`] is arithmetic and
//!     returns in nanoseconds. [`refract`] is CPU-bound for tens of
//!     milliseconds and is still synchronous, documented as such, and meant to
//!     be called from `Task.detached` or `Dispatchers.Default`. Wrapping CPU
//!     work in `async` would hide which thread it runs on and hand scheduling
//!     to a library instead of to the platform that owns the priorities, the
//!     QoS classes and the cancellation.
//!   * **I/O is `async`, and driven by the caller's executor.** UniFFI turns
//!     [`AstralCore::fetch_uadp`] into a Swift `async throws` method and a
//!     Kotlin `suspend fun`, and the future is polled by Swift concurrency or by
//!     the coroutine that called it. It can do that because the I/O itself is
//!     performed *by the platform*, behind [`transport::HttpTransport`] — so
//!     cancelling the `Task` or the `Job` cancels a real `URLSessionTask` or a
//!     real OkHttp `Call`, instead of leaving a Rust runtime holding a socket
//!     nobody is waiting on.
//!
//! # Where errors go
//!
//! Across as a closed enum, [`CoreError`] — not as `String` the way the Tauri
//! commands do it. The webview's `catch` is untyped so a string is the honest
//! shape there; Swift and Kotlin both match exhaustively, and "retry",
//! "the guard said no" and "the app passed something malformed" need different
//! handling. See [`error`].
//!
//! # What cannot be lost in translation
//!
//! A `prism::Derived` has no public constructor, because a transformation must
//! never be able to pass as a publication. That invariant survives the boundary
//! because [`RefractedObject`] is a UniFFI **object** — an opaque handle with no
//! foreign constructor — and its only field accessor,
//! [`RefractedObject::json`], writes the `derived` mark unconditionally. A
//! record would have handed Swift a memberwise `init` and Kotlin a `copy()`, and
//! the guarantee would have evaporated. See [`refract`].
//!
//! # The responsive contract
//!
//! [`layout`] publishes the numbers the desktop settled — 360, 300, 3, 620, 16,
//! 10 — as data, and turns a window measurement into a layout decision. Device
//! class is an *output*: a tablet in split view is a phone-width window, and a
//! foldable is two devices depending on its posture. See that module.

#![warn(clippy::pedantic)]
// Every `#[uniffi::export]` method is called from Swift and Kotlin, where
// `#[must_use]` means nothing and the Rust-side caller is generated code.
// Annotating twenty of them would be noise around the two that matter, which
// say so themselves.
#![allow(clippy::must_use_candidate)]
// `UniFFI`, `OkHttp`, `URLSession`, `QoS` are product names, not code items.
// Backticking them would make the prose read like an API listing.
#![allow(clippy::doc_markdown)]
#![forbid(unsafe_code)]

uniffi::setup_scaffolding!();

pub mod core;
pub mod error;
pub mod layout;
pub mod refract;
pub mod transport;
pub mod vault;

#[cfg(test)]
mod testing;

pub use crate::core::{ActionInfo, AstralCore, ServiceInfo, UadpAnswer};
pub use error::CoreError;
pub use refract::{refract, DerivationMethod, ProvenanceMark, RefractedObject};
pub use transport::{HttpHeader, HttpRequest, HttpResponse, HttpTransport};
pub use vault::SecretVault;

/// Every number the layout decides with, as data.
///
/// Published rather than retyped, so iOS and Android cannot drift from the
/// desktop or from each other. A platform that wants to know *why*
/// `minColumnWidthDp` is 360 reads the doc comment on
/// [`layout::MIN_COLUMN_WIDTH`]; a platform that wants to lay something out
/// reads this.
#[uniffi::export]
#[must_use]
pub fn layout_constants() -> layout::Constants {
    layout::constants()
}

/// Measure a window, get a layout.
///
/// The only input is the measurement — width, height, the system insets, and
/// the fold if the platform can report one. There is deliberately no device
/// parameter and no device enum: a tablet in split view *is* a phone-width
/// window, and the same foldable is a phone shut, a tablet open flat and two
/// panes half-opened. A [`layout::WindowClass`] label comes back on the result,
/// derived from the measurement and clearly secondary.
///
/// Pure: same input, same output, no clock, no globals, no platform calls.
#[uniffi::export]
#[must_use]
pub fn plan_layout(viewport: layout::Viewport) -> layout::Plan {
    layout::plan(&viewport)
}

/// The version of the core the app is linked against, for a bug report.
#[uniffi::export]
#[must_use]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
