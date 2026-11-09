//! Browser panels (child webviews) that can be placed, on Linux.
//!
//! ## The problem
//!
//! Tauri 2.12 builds every Linux child webview with
//! `build_gtk(window.default_vbox())` (`tauri-runtime-wry`,
//! `WebviewKind::WindowChild`), so a panel is `pack_start`ed into the
//! window's `GtkBox` under the main view. wry's `set_bounds` only moves a
//! view whose parent was a `GtkFixed` at creation (or an X11 child window), so
//! `Webview::set_position` / `set_size` do nothing: the panels stack under the
//! app's UI, cannot be sized, and `browser_tab_hide` (which parks a panel
//! off-screen) cannot hide one. `Webview::position()` is always `(0, 0)`.
//!
//! ## The fix
//!
//! The first time a panel is created in a window, the window's main webview
//! is moved out of the `GtkBox` into a [`gtk::Overlay`] (at the same slot in
//! the box, so a menu bar above it stays where it is), and a [`gtk::Fixed`]
//! is laid over it as a pass-through overlay. Each panel is then moved out of
//! the `GtkBox` into that `Fixed`, and [`set_bounds`] / [`set_position`] place
//! it with `gtk_fixed_move` and size it with `gtk_widget_set_size_request`,
//! in the same logical pixels the frontend sends (GTK's units). A panel parked
//! at `(-100000, -100000)` is off-screen, as on macOS and Windows: still
//! mapped and rendering, so an agent can keep using a hidden tab.
//!
//! Why this is correct:
//!
//! * `GtkFixed` allocates each child at exactly its position and its
//!   *minimum* size, which `set_size_request` sets; negative positions are
//!   allowed. Nothing re-lays the panels out behind our back.
//! * `GtkOverlay` sizes itself from its main child only (`GtkBin`), so the
//!   `Fixed` never changes the window's size; the main view keeps filling it.
//! * The `Fixed` sits in an overlay child window marked pass-through
//!   (`gdk_window_set_pass_through`): where there is no panel, clicks, scrolls
//!   and drops reach the main view; the panels' own `GdkWindow`s, children of
//!   that window, still get their input.
//! * Panel z-order is their `GdkWindow` stacking; [`raise`] puts one on top
//!   (the popover in `streaming_media`), where macOS re-adds the subview.
//!
//! Everything GTK runs on the main thread inside `Webview::with_webview`,
//! which Tauri runs in order with the webview's own messages, so a panel is
//! adopted before any later move of it is applied. The requested bounds live
//! in a plain map ([`BOUNDS`]) that any thread may read: it is what
//! `list_tabs` asks instead of `Webview::position()`.
//!
//! macOS and Windows never reach this module; every call site is behind
//! `cfg(target_os = "linux")`.

// Product names (GTK, WebKitGTK) are prose here.
#![allow(clippy::doc_markdown)]

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use gtk::prelude::*;

/// Widget name of the overlay that holds a window's main view.
const OVERLAY_NAME: &str = "astral-panels-overlay";
/// Widget name of the `Fixed` the panels live in.
const FIXED_NAME: &str = "astral-panels-fixed";

/// A panel's bounds in logical pixels: x, y, width, height.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Bounds {
    /// GTK's integer units. Sizes are at least one pixel (the floor every
    /// caller already applies); positions are clamped to what `gint` holds.
    #[allow(clippy::cast_possible_truncation)] // clamped first
    fn to_gtk(self) -> (i32, i32, i32, i32) {
        let int = |v: f64, min: f64| {
            if v.is_finite() {
                v.round().clamp(min, f64::from(i32::MAX)) as i32
            } else {
                min as i32
            }
        };
        let min_pos = f64::from(i32::MIN);
        (int(self.x, min_pos), int(self.y, min_pos), int(self.w, 1.0), int(self.h, 1.0))
    }

    /// Parked far off-screen the way `browser_tab_hide` hides a panel.
    #[must_use]
    pub fn parked(&self) -> bool {
        self.x <= -50_000.0 || self.y <= -50_000.0
    }
}

/// Requested bounds per webview label.
fn bounds_map() -> &'static Mutex<HashMap<String, Bounds>> {
    static BOUNDS: OnceLock<Mutex<HashMap<String, Bounds>>> = OnceLock::new();
    BOUNDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn store(label: &str, b: Bounds) {
    bounds_map().lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(label.to_owned(), b);
}

/// The bounds last asked for this webview, if it is a panel.
#[must_use]
pub fn bounds(label: &str) -> Option<Bounds> {
    bounds_map().lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(label).copied()
}

/// Forget a closed panel.
pub fn forget(label: &str) {
    bounds_map().lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(label);
}

/// A panel was just created with `Window::add_child` at these bounds: move it
/// out of the window's `GtkBox` into the panels' `Fixed`, and place it.
pub fn adopt(webview: &tauri::Webview, x: f64, y: f64, w: f64, h: f64) {
    let label = webview.label().to_owned();
    store(&label, Bounds { x, y, w, h });
    let dispatched = webview.with_webview(move |platform| {
        let panel: gtk::Widget = platform.inner().upcast();
        if let Err(e) = adopt_on_main(&panel) {
            tracing::warn!(label = %label, "linux panels: could not adopt the panel: {e}");
            return;
        }
        apply_on_main(&panel, &label);
    });
    if let Err(e) = dispatched {
        tracing::warn!(label = %webview.label(), "linux panels: could not reach the new panel: {e}");
    }
}

/// Place and size a panel.
pub fn set_bounds(webview: &tauri::Webview, x: f64, y: f64, w: f64, h: f64) {
    store(webview.label(), Bounds { x, y, w, h });
    apply(webview);
}

/// Move a panel, keeping its size (how a panel is parked off-screen).
pub fn set_position(webview: &tauri::Webview, x: f64, y: f64) {
    let label = webview.label();
    let (w, h) = bounds(label).map_or((1.0, 1.0), |b| (b.w, b.h));
    store(label, Bounds { x, y, w, h });
    apply(webview);
}

/// Put a panel above its sibling panels.
pub fn raise(webview: &tauri::Webview) {
    let _ = webview.with_webview(|platform| {
        if let Some(window) = platform.inner().window() {
            window.raise();
        }
    });
}

/// Where GTK actually put the panel, relative to its toplevel window, in
/// logical pixels; `None` if it is not realized in a window yet. For probes
/// and tests: the answer comes from the widget, not from [`BOUNDS`].
///
/// # Errors
///
/// The webview could not be reached or did not answer within 5 s.
pub async fn actual_bounds(webview: &tauri::Webview) -> Result<Option<(i32, i32, i32, i32)>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    webview
        .with_webview(move |platform| {
            let panel: gtk::Widget = platform.inner().upcast();
            let r = panel.toplevel().and_then(|top| {
                let (x, y) = panel.translate_coordinates(&top, 0, 0)?;
                Some((x, y, panel.allocated_width(), panel.allocated_height()))
            });
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
    tokio::time::timeout(std::time::Duration::from_secs(5), rx)
        .await
        .map_err(|_| "the panel did not answer within 5 s".to_owned())?
        .map_err(|_| "the panel went away".to_owned())
}

fn apply(webview: &tauri::Webview) {
    let label = webview.label().to_owned();
    let dispatched = webview.with_webview(move |platform| {
        let panel: gtk::Widget = platform.inner().upcast();
        apply_on_main(&panel, &label);
    });
    if let Err(e) = dispatched {
        tracing::warn!(label = %webview.label(), "linux panels: could not reach the panel: {e}");
    }
}

/// Main thread. Apply the stored bounds if the panel is in our `Fixed`
/// (before adoption there is nothing to move; adoption applies them).
fn apply_on_main(panel: &gtk::Widget, label: &str) {
    let Some(b) = bounds(label) else { return };
    let Some(fixed) = panel.parent().and_then(|p| p.downcast::<gtk::Fixed>().ok()) else { return };
    if fixed.widget_name() != FIXED_NAME {
        return;
    }
    let (x, y, width, height) = b.to_gtk();
    panel.set_size_request(width, height);
    fixed.move_(panel, x, y);
}

/// Main thread. Move `panel` from the window's `GtkBox` into the panels'
/// `Fixed`, creating the overlay on the first call for that window.
fn adopt_on_main(panel: &gtk::Widget) -> Result<(), String> {
    let parent = panel.parent().ok_or("the panel has no parent widget")?;
    if parent.widget_name() == FIXED_NAME {
        return Ok(()); // already adopted
    }
    let vbox = parent
        .downcast::<gtk::Box>()
        .map_err(|p| format!("the panel's parent is a {}, not the window's GtkBox", p.type_().name()))?;
    let fixed = match find_fixed(&vbox) {
        Some(f) => f,
        None => build_overlay(&vbox, panel),
    };
    // `remove` drops the box's reference; `panel` (ours) keeps it alive until
    // `put` gives the `Fixed` its own.
    vbox.remove(panel);
    fixed.put(panel, 0, 0);
    Ok(())
}

/// The panels' `Fixed` in this window, if the overlay was built already.
fn find_fixed(vbox: &gtk::Box) -> Option<gtk::Fixed> {
    let overlay = vbox
        .children()
        .into_iter()
        .find(|c| c.widget_name() == OVERLAY_NAME)?
        .downcast::<gtk::Overlay>()
        .ok()?;
    overlay
        .children()
        .into_iter()
        .find(|c| c.widget_name() == FIXED_NAME)?
        .downcast::<gtk::Fixed>()
        .ok()
}

/// Wrap the window's main view (the first webview in the box that is not the
/// new panel: Tauri packs the window's content view first) in an overlay at
/// its slot, with a pass-through `Fixed` on top.
fn build_overlay(vbox: &gtk::Box, panel: &gtk::Widget) -> gtk::Fixed {
    let overlay = gtk::Overlay::new();
    overlay.set_widget_name(OVERLAY_NAME);
    let fixed = gtk::Fixed::new();
    fixed.set_widget_name(FIXED_NAME);

    let children = vbox.children();
    let slot = children.iter().position(|c| c != panel && c.is::<webkit2gtk::WebView>());
    let main = slot.map(|i| children[i].clone());
    let slot = slot.and_then(|i| i32::try_from(i).ok()).unwrap_or(-1);
    if let Some(main) = &main {
        // Same reference rule as in `adopt_on_main`.
        vbox.remove(main);
        overlay.add(main);
    }
    overlay.add_overlay(&fixed);
    overlay.set_overlay_pass_through(&fixed, true);
    vbox.pack_start(&overlay, true, true, 0);
    vbox.reorder_child(&overlay, slot);
    fixed.show();
    overlay.show();
    fixed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_round_to_gtk_units_with_a_one_pixel_floor() {
        let b = Bounds { x: 10.4, y: 39.6, w: 0.0, h: 700.5 };
        assert_eq!(b.to_gtk(), (10, 40, 1, 701));
    }

    #[test]
    fn a_parked_panel_keeps_its_negative_position() {
        let b = Bounds { x: -100_000.0, y: -100_000.0, w: 900.0, h: 700.0 };
        assert_eq!(b.to_gtk(), (-100_000, -100_000, 900, 700));
        assert!(b.parked());
        assert!(!Bounds { x: 0.0, y: 40.0, w: 1.0, h: 1.0 }.parked());
    }

    #[test]
    fn non_finite_and_huge_values_are_clamped() {
        let b = Bounds { x: f64::NAN, y: 1e12, w: f64::INFINITY, h: -5.0 };
        assert_eq!(b.to_gtk(), (i32::MIN, i32::MAX, 1, 1));
    }

    #[test]
    fn the_store_remembers_and_forgets_per_label() {
        store("astral-tab-test-a", Bounds { x: 1.0, y: 2.0, w: 3.0, h: 4.0 });
        assert_eq!(bounds("astral-tab-test-a"), Some(Bounds { x: 1.0, y: 2.0, w: 3.0, h: 4.0 }));
        forget("astral-tab-test-a");
        assert_eq!(bounds("astral-tab-test-a"), None);
    }
}
