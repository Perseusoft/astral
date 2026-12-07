//! Live overlapping browser panels (#166): native z-order and masks.
//!
//! Each browser panel is a native child webview (a `WKWebView` on macOS) laid
//! over the main webview, which draws the canvas, the panel headers and every
//! menu in HTML. A native view paints above all of that HTML, so `z-index`
//! cannot put the header of the panel in front over the page of the panel
//! behind. Until #166 the canvas parked the covered webview and drew "Preview
//! paused" instead, which also stopped the page (WebKit throttles a hidden view).
//!
//! What this module does instead, on the canvas's request
//! (`browser_layer_sync`):
//!
//! * **Order.** The panel webviews are stacked among themselves in the canvas
//!   order (back to front). Only the listed views move, and only within the
//!   slots they already hold among their siblings, so the main webview and any
//!   view the canvas does not list (a streaming panel, its mini popover) keep
//!   their place. `sortSubviewsUsingFunction:context:` reorders without
//!   removing a view from its superview, so the first responder (the page the
//!   person is typing into) is not lost.
//! * **Masks.** Each webview's backing layer gets a `CAShapeLayer` mask whose
//!   even-odd path is a rectangle far larger than the view minus the
//!   rectangles Astral's HTML must show through: the panels in front of it
//!   (their header and chrome) and open menus, popovers and dialogs. The page
//!   behind keeps running and painting in what is left of it.
//!   `document.visibilityState` stays `visible`, `requestAnimationFrame` keeps
//!   firing, and an agent's screenshot (a `WKWebView` snapshot, which ignores
//!   the layer mask) shows the whole page.
//! * **Hit testing.** A layer mask does not change where AppKit delivers a
//!   click: `-[NSView hitTest:]` still answers the whole frame. `hitTest:` is
//!   therefore added to wry's webview class (it does not implement it, so
//!   this overrides `WKWebView`'s): a point the view's own mask hides answers
//!   `nil`, and AppKit carries on to the view below (the main webview, whose
//!   HTML is what is drawn there). A view without a mask behaves exactly as
//!   before. AppKit only sends `hitTest:` down a tree whose classes it saw
//!   override it when it first met them, and wry's class was met long before
//!   the method is added, so the window's content view is also moved onto a
//!   fresh subclass with a `hitTest:` of its own (`route_hit_test`). That
//!   `hitTest:` decides the masks itself (#182): it walks the panel webviews
//!   front to back, steps past one whose mask hides the point, and asks the
//!   first other view; anywhere no mask is involved it gives the original
//!   class's answer. So a click under a mask no longer depends on AppKit
//!   sending `hitTest:` to wry's class at all. Without the routing the mask
//!   was only visual: a front panel's header over a page behind sent every
//!   click to that page (macOS 27). When the content view cannot be routed
//!   (it is observed through KVO), `probe` reports it in `route_error`.
//!
//! # Coordinates
//!
//! Rectangles arrive in CSS pixels of the main window's viewport, the space
//! `browser_tab_set_bounds` takes (logical points, top-down from the content
//! view's top-left). At apply time each view's real frame is read back and
//! expressed in that same space through the window's content view (honouring
//! whether the content view is flipped), so a hole is `rect - origin`, clipped
//! to the view. Overlapping holes are merged into disjoint rectangles first: an
//! even-odd path would show the page again where two holes overlap. The result
//! is then expressed in the layer's own space: the backing layer of a flipped
//! view (a `WKWebView`) is drawn top-down when `contentsAreFlipped` says so,
//! bottom-up otherwise. Points, not pixels: Core Animation applies the backing
//! scale itself, so no `devicePixelRatio` appears anywhere.
//!
//! # When it runs
//!
//! The canvas sends one `browser_layer_sync` per animation frame at most, and
//! only when the order or a rectangle changed; Rust also drops a call identical
//! to the last one. The whole batch is applied in one main-thread hop inside a
//! `CATransaction` with actions disabled (no implicit 0.25 s animation of the
//! path). A view whose frame and holes did not change since the last apply is
//! not touched. When `browser_tab_set_bounds` moves a webview that has holes,
//! its mask is re-derived right after the move (the move and the re-derivation
//! go through the same event-loop queue, in that order), so a mask never lags a
//! frame change by more than that.
//!
//! # Platforms
//!
//! macOS: implemented and checked by `examples/agent_tools_e2e.rs` (#166).
//! Windows and Linux: `browser_layer_caps` answers `masks: false` and the
//! canvas keeps the old hide-and-placeholder path. WebView2 hosted in a child
//! HWND could be clipped with `SetWindowRgn`, and a WebKitGTK child with an
//! input/shape region on its `GdkWindow`, but neither has been tried, and there
//! is no Windows machine to verify the first (#34). Not verified on Windows.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Manager as _;

use super::browser::label_for;

/// A rectangle in CSS pixels of the main window's viewport (`x`/`y` top-left).
#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
pub struct LayerRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl LayerRect {
    #[must_use]
    pub const fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Self { x, y, w, h }
    }

    fn is_empty(&self) -> bool {
        !(self.w > 0.0 && self.h > 0.0)
    }

    fn right(&self) -> f64 {
        self.x + self.w
    }

    fn bottom(&self) -> f64 {
        self.y + self.h
    }

    /// The part of `self` inside `other`, or `None` when they share no area.
    fn intersect(&self, other: &Self) -> Option<Self> {
        let x0 = self.x.max(other.x);
        let y0 = self.y.max(other.y);
        let x1 = self.right().min(other.right());
        let y1 = self.bottom().min(other.bottom());
        (x1 > x0 && y1 > y0).then(|| Self::new(x0, y0, x1 - x0, y1 - y0))
    }
}

/// What the platform can do. The canvas keeps its hide-and-placeholder path
/// for overlapping panels where `masks` is `false`.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LayerCaps {
    pub masks: bool,
}

/// More panels than this in one call is not a canvas; refused.
pub const MAX_TABS: usize = 64;
/// Holes per panel: the panels in front plus open popups. Beyond this a tab's
/// list is degraded by [`cap_rects`], never refused.
pub const MAX_RECTS: usize = 64;

/// At most [`MAX_RECTS`] rectangles that cover everything `rects` covers: the
/// first `MAX_RECTS - 1` kept as they are, the rest replaced by their bounding
/// box (a larger hole, never a smaller one, so nothing of Astral's HTML is
/// painted over). Unchanged when it is short enough.
#[must_use]
pub fn cap_rects(rects: Vec<LayerRect>) -> Vec<LayerRect> {
    if rects.len() <= MAX_RECTS {
        return rects;
    }
    let (keep, extra) = rects.split_at(MAX_RECTS - 1);
    let mut out = keep.to_vec();
    let x0 = extra.iter().map(|r| r.x).fold(f64::INFINITY, f64::min);
    let y0 = extra.iter().map(|r| r.y).fold(f64::INFINITY, f64::min);
    let x1 = extra.iter().map(LayerRect::right).fold(f64::NEG_INFINITY, f64::max);
    let y1 = extra.iter().map(LayerRect::bottom).fold(f64::NEG_INFINITY, f64::max);
    out.push(LayerRect::new(x0, y0, x1 - x0, y1 - y0));
    out
}

/// One validated request, by webview label.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct LayerPlan {
    /// Back to front.
    pub order: Vec<String>,
    /// Holes in viewport coordinates. A label with no entry has no mask.
    pub masks: HashMap<String, Vec<LayerRect>>,
}

fn finite(r: &LayerRect) -> bool {
    r.x.is_finite() && r.y.is_finite() && r.w.is_finite() && r.h.is_finite()
}

/// Check and translate the IPC arguments: tab ids to webview labels, tabs that
/// live in a window of their own (#165) left out, empty rectangles dropped.
///
/// # Errors
///
/// Too many tabs, a duplicate tab in `order`, an empty tab id, or
/// a rectangle with a non-finite number.
pub fn plan(order: &[String], masks: &HashMap<String, Vec<LayerRect>>, in_own_window: impl Fn(&str) -> bool) -> Result<LayerPlan, String> {
    if order.len() > MAX_TABS || masks.len() > MAX_TABS {
        return Err(format!("browser_layer_sync: at most {MAX_TABS} tabs"));
    }
    let mut out = LayerPlan::default();
    for id in order {
        if id.is_empty() {
            return Err("browser_layer_sync: empty tab id".into());
        }
        let label = label_for(id);
        if out.order.contains(&label) {
            return Err(format!("browser_layer_sync: tab {id} is listed twice"));
        }
        if !in_own_window(id) {
            out.order.push(label);
        }
    }
    for (id, rects) in masks {
        if rects.iter().any(|r| !finite(r)) {
            return Err("browser_layer_sync: a rectangle is not finite".into());
        }
        if id.is_empty() || in_own_window(id) {
            continue;
        }
        let kept = cap_rects(rects.iter().copied().filter(|r| !r.is_empty()).collect());
        if !kept.is_empty() {
            out.masks.insert(label_for(id), kept);
        }
    }
    Ok(out)
}

/// `holes` (viewport) as seen from a view whose frame is `frame` (viewport):
/// moved to the view's own top-down coordinates, clipped to it, and merged into
/// disjoint rectangles. Empty when nothing of the view is covered.
#[must_use]
pub fn local_holes(frame: LayerRect, holes: &[LayerRect]) -> Vec<LayerRect> {
    let bounds = LayerRect::new(0.0, 0.0, frame.w, frame.h);
    let local: Vec<LayerRect> = holes
        .iter()
        .filter_map(|h| LayerRect::new(h.x - frame.x, h.y - frame.y, h.w, h.h).intersect(&bounds))
        .collect();
    disjoint_union(&local)
}

/// The union of `rects` as rectangles that do not overlap. Vertical slabs
/// between consecutive x edges, each with its merged y intervals; neighbouring
/// slabs with the same intervals are joined. An even-odd path needs this: two
/// overlapping holes would otherwise cancel out where they overlap.
#[must_use]
pub fn disjoint_union(rects: &[LayerRect]) -> Vec<LayerRect> {
    let rects: Vec<&LayerRect> = rects.iter().filter(|r| !r.is_empty()).collect();
    if rects.len() <= 1 {
        return rects.into_iter().copied().collect();
    }
    let mut xs: Vec<f64> = rects.iter().flat_map(|r| [r.x, r.right()]).collect();
    xs.sort_by(f64::total_cmp);
    xs.dedup();
    // (x0, x1, merged y spans) per vertical slab.
    type Slab = (f64, f64, Vec<(f64, f64)>);
    let mut slabs: Vec<Slab> = Vec::new();
    for pair in xs.windows(2) {
        let (x0, x1) = (pair[0], pair[1]);
        let mut spans: Vec<(f64, f64)> = rects.iter().filter(|r| r.x <= x0 && r.right() >= x1).map(|r| (r.y, r.bottom())).collect();
        if spans.is_empty() {
            continue;
        }
        spans.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut merged: Vec<(f64, f64)> = Vec::with_capacity(spans.len());
        for (a, b) in spans {
            match merged.last_mut() {
                Some(last) if a <= last.1 => last.1 = last.1.max(b),
                _ => merged.push((a, b)),
            }
        }
        match slabs.last_mut() {
            Some(prev) if prev.1 == x0 && prev.2 == merged => prev.1 = x1,
            _ => slabs.push((x0, x1, merged)),
        }
    }
    slabs
        .into_iter()
        .flat_map(|(x0, x1, spans)| spans.into_iter().map(move |(a, b)| LayerRect::new(x0, a, x1 - x0, b - a)))
        .collect()
}

/// `r` (top-down in a box `height` tall) in a bottom-up space, or back.
#[must_use]
pub fn flip_y(r: LayerRect, height: f64) -> LayerRect {
    LayerRect::new(r.x, height - r.y - r.h, r.w, r.h)
}

/// How far the mask's outer rectangle reaches beyond the view on every side, so
/// a view that grows before its mask is re-derived shows its new area instead
/// of hiding it.
pub const OUTER_MARGIN: f64 = 8192.0;

/// The last plan applied, to drop an identical call without a main-thread hop.
fn last_plan() -> &'static Mutex<Option<LayerPlan>> {
    static LAST: Mutex<Option<LayerPlan>> = Mutex::new(None);
    &LAST
}

/// Syncs handed out so far, numbered in the order their plans were recorded.
static ISSUED: AtomicU64 = AtomicU64::new(0);
/// The newest sync a main-thread job has applied.
static APPLIED: AtomicU64 = AtomicU64::new(0);

/// Debug builds only: `disable_hit_routing_for_examples` was called.
#[cfg(debug_assertions)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
static ROUTING_OFF_FOR_EXAMPLES: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Debug builds only, for the e2e examples: do not route AppKit's hit test
/// through `hitTest:` (macOS), so an example can show that a real click under
/// a mask reaches the page behind without it. Call before the first layer
/// sync; a content view already routed stays routed.
#[cfg(debug_assertions)]
pub fn disable_hit_routing_for_examples() {
    ROUTING_OFF_FOR_EXAMPLES.store(true, Ordering::SeqCst);
}

/// Whether a plan numbered `seq` should still be applied. Run on the main
/// thread, where jobs run one at a time: an older plan that got there after a
/// newer one is dropped, so the stacking never goes back to a stale state.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn admit(applied: &AtomicU64, seq: u64) -> bool {
    applied.fetch_max(seq, Ordering::SeqCst) < seq
}

/// The holes of a label, for re-deriving its mask after a move.
#[must_use]
pub fn holes_of(label: &str) -> Vec<LayerRect> {
    last_plan()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .as_ref()
        .and_then(|p| p.masks.get(label).cloned())
        .unwrap_or_default()
}

/// The app, for the `browser:focused` event a native mouse-down raises (macOS).
/// Set by the first `browser_layer_sync`, which is also what installs the hit
/// routing that reports the mouse-down.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
static FOCUS_APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// Payload of `browser:focused`: the page of this tab took a mouse-down.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct FocusedPayload {
    pub tab_id: String,
}

/// The tab id behind a panel webview's label (`astral-tab-<id>`).
#[must_use]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn tab_id_of_label(label: &str) -> Option<&str> {
    label.strip_prefix(super::browser::TAB_PREFIX).filter(|id| !id.is_empty())
}

/// Tell the main window a tab's page took a mouse-down, so the canvas can focus
/// and raise that panel. A native signal: the page cannot raise itself.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn emit_focused(label: &str) {
    use tauri::Emitter as _;
    let (Some(app), Some(id)) = (FOCUS_APP.get(), tab_id_of_label(label)) else { return };
    let _ = app.emit_to(tauri::EventTarget::webview(super::browser::MAIN_WINDOW), "browser:focused", FocusedPayload { tab_id: id.to_owned() });
}

/// Whether overlapping panels can stay live on this platform.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn browser_layer_caps(webview: tauri::Webview) -> Result<LayerCaps, String> {
    crate::devmcp::main_only(&webview)?;
    Ok(caps())
}

fn caps() -> LayerCaps {
    LayerCaps { masks: cfg!(target_os = "macos") }
}

/// Stack the panel webviews in `order` (back to front) and mask each one where
/// `masks[tabId]` (viewport CSS pixels) says Astral's HTML must show above it.
/// A tab with no entry, or an empty one, has its mask removed. Tabs in a window
/// of their own (#165) are ignored. A no-op where `browser_layer_caps` says
/// `masks: false`.
///
/// # Errors
///
/// A caller that is not the main window, an invalid request (see [`plan`]), or
/// the main window's webview not being reachable.
#[tauri::command]
pub async fn browser_layer_sync(webview: tauri::Webview, app: AppHandle, order: Vec<String>, masks: HashMap<String, Vec<LayerRect>>) -> Result<(), String> {
    crate::devmcp::main_only(&webview)?;
    let plan = plan(&order, &masks, crate::tabwin::in_own_window)?;
    let _ = FOCUS_APP.set(app.clone());
    // Recording the plan and numbering it happen together, so the number says
    // which plan is newer however the main-thread jobs end up ordered.
    let seq = {
        let mut last = last_plan().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if last.as_ref() == Some(&plan) {
            return Ok(());
        }
        *last = Some(plan.clone());
        ISSUED.fetch_add(1, Ordering::SeqCst) + 1
    };
    let applied = apply(&app, plan, seq).await;
    if applied.is_err() {
        // Send it again next time rather than believe it is in place; but not
        // over a newer plan that was recorded while this one was failing.
        let mut last = last_plan().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if ISSUED.load(Ordering::SeqCst) == seq {
            *last = None;
        }
    }
    applied
}

#[cfg(target_os = "macos")]
async fn apply(app: &AppHandle, plan: LayerPlan, seq: u64) -> Result<(), String> {
    let main = app.get_webview(super::browser::MAIN_WINDOW).ok_or("the main webview is not available")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    main.with_webview(move |pv| {
        // A newer plan may have been applied while this job waited for the main thread.
        if !admit(&APPLIED, seq) {
            let _ = tx.send(Ok(()));
            return;
        }
        let _ = tx.send(mac::apply_plan(pv.ns_window(), &plan));
    })
    .map_err(|e| format!("browser_layer_sync: {e}"))?;
    match tokio::time::timeout(std::time::Duration::from_secs(2), rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("browser_layer_sync: the main webview went away".into()),
        Err(_) => Err("browser_layer_sync: the main thread did not answer within 2 s".into()),
    }
}

#[cfg(not(target_os = "macos"))]
#[allow(clippy::unused_async)]
async fn apply(_app: &AppHandle, _plan: LayerPlan, _seq: u64) -> Result<(), String> {
    Ok(())
}

/// Tag a new panel webview with its label, so a batch can find it among the
/// window's views. When the last plan already names it (the canvas reports a
/// panel's place before its webview exists), that plan is applied again now:
/// the canvas sends nothing new for a payload that did not change. macOS
/// only; a no-op elsewhere.
pub fn tag(webview: &tauri::Webview<tauri::Wry>) {
    #[cfg(target_os = "macos")]
    {
        let label = webview.label().to_owned();
        let pending = last_plan()
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
            .filter(|p| p.order.contains(&label) || p.masks.contains_key(&label));
        if let Err(e) = webview.with_webview(move |pv| {
            mac::tag(pv.inner(), &label);
            if let Some(plan) = pending {
                if let Err(e) = mac::apply_plan(pv.ns_window(), &plan) {
                    tracing::debug!("browser layers: {e}");
                }
            }
        }) {
            tracing::debug!("browser layers: could not tag the webview: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
}

/// After `browser_tab_set_bounds` moved `webview`: re-derive its mask from the
/// new frame, when it has one.
pub fn follow_frame(webview: &tauri::Webview<tauri::Wry>) {
    follow_frame_with(webview, None);
}

/// Record `holes` as the label's holes in the last plan (so a later move and
/// the next identical sync agree with them), merged down to [`MAX_RECTS`].
fn record_holes(label: &str, holes: Vec<LayerRect>) -> Vec<LayerRect> {
    let holes = cap_rects(holes.into_iter().filter(|r| finite(r) && !r.is_empty()).collect());
    let mut last = last_plan().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let plan = last.get_or_insert_with(LayerPlan::default);
    if holes.is_empty() {
        plan.masks.remove(label);
    } else {
        plan.masks.insert(label.to_owned(), holes.clone());
    }
    holes
}

/// Like [`follow_frame`], with the holes the new frame needs when the caller
/// already knows them. Applied in the same main-thread job as the mask, so the
/// page is never shown over Astral's UI at a frame whose holes are not in place.
pub fn follow_frame_with(webview: &tauri::Webview<tauri::Wry>, new_holes: Option<Vec<LayerRect>>) {
    #[cfg(target_os = "macos")]
    {
        let given = new_holes.is_some();
        let holes = match new_holes {
            Some(h) => record_holes(webview.label(), h),
            None => holes_of(webview.label()),
        };
        if holes.is_empty() && !given {
            return;
        }
        let label = webview.label().to_owned();
        if let Err(e) = webview.with_webview(move |pv| mac::reapply(pv.inner(), &label, &holes)) {
            tracing::debug!("browser layers: could not follow the frame: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (webview, new_holes);
}

/// One panel webview as the window has it now (`probe`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProbeView {
    pub label: String,
    /// Index among its superview's subviews (higher is in front).
    pub index: usize,
    /// Index of its layer among its superlayer's sublayers, when it has one.
    pub layer_index: Option<usize>,
    pub hidden: bool,
    /// Its frame in viewport coordinates.
    pub frame: LayerRect,
    /// Whether its layer has a mask.
    pub masked: bool,
    /// For each probed point (viewport): whether this view paints there (inside
    /// its frame and not cut out by its mask).
    pub paints: Vec<bool>,
}

/// What a probe saw: the panel views and, for each probed point, the label of
/// the view a click there reaches (`"main"` for the main webview, `null` for
/// anything else).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub views: Vec<ProbeView>,
    pub hits: Vec<Option<String>>,
    /// Whether clicks follow the masks (`hitTest:` was added), and the class
    /// of the panel views.
    pub hit_test_masked: bool,
    /// Whether AppKit is made to ask the views through `hitTest:` (the
    /// window's content view is on a routing subclass). Without it the
    /// probe's own `hitTest:` calls follow the masks while real clicks do not.
    pub hit_test_routed: bool,
    pub view_class: Option<String>,
    /// The class of the window's content view (a routing subclass when routed).
    pub content_class: String,
    /// Why hit testing could not be routed (the content view is observed
    /// through KVO, or the runtime refused the subclass): clicks then do not
    /// follow the masks. `None` when it is routed or was never tried.
    pub route_error: Option<String>,
    /// `hitTest:` calls the routing subclass has answered since launch. Real
    /// events raise it only when AppKit really asks the content view.
    pub routed_hit_tests: u64,
    /// Times a hit test stepped past a panel webview because its mask hides
    /// the point.
    pub masked_skips: u64,
}

/// Read back the stacking, the masks and hit testing of the main window's panel
/// webviews at `points` (viewport). Not a command: for the e2e examples.
///
/// # Errors
///
/// No main webview, or not macOS.
pub async fn probe(app: &AppHandle, points: Vec<(f64, f64)>) -> Result<Probe, String> {
    #[cfg(target_os = "macos")]
    {
        let main = app.get_webview(super::browser::MAIN_WINDOW).ok_or("the main webview is not available")?;
        let (tx, rx) = tokio::sync::oneshot::channel();
        main.with_webview(move |pv| {
            let _ = tx.send(mac::probe(pv.ns_window(), pv.inner(), &points));
        })
        .map_err(|e| e.to_string())?;
        rx.await.map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, points);
        Err("layer masks exist on macOS only".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::ffi::{c_void, CStr, CString};
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::OnceLock;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{msg_send, sel, ClassType as _, MainThreadMarker, Message as _};
    use objc2_app_kit::{NSApplication, NSEventType, NSUserInterfaceItemIdentification as _, NSView, NSWindow};
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_core_graphics::{CGMutablePath, CGPath};
    use objc2_foundation::{NSComparisonResult, NSPoint, NSString};
    use objc2_quartz_core::{kCAFillRuleEvenOdd, CALayer, CAShapeLayer, CATransaction};

    use super::{flip_y, local_holes, LayerPlan, LayerRect, Probe, ProbeView, OUTER_MARGIN};

    use super::super::browser::TAB_PREFIX;

    thread_local! {
        /// What was last applied to each label's view: its frame and its local
        /// holes. Main thread only (every caller runs in a `with_webview`).
        static APPLIED: RefCell<HashMap<String, (LayerRect, Vec<LayerRect>)>> = RefCell::new(HashMap::new());
        /// Why [`route_hit_test`] left the content view alone, for [`probe`].
        /// Main thread only.
        static ROUTE_ERROR: RefCell<Option<String>> = const { RefCell::new(None) };
    }

    /// `hitTest:` calls the routing subclass answered (see [`Probe`]).
    static ROUTED_HIT_TESTS: AtomicU64 = AtomicU64::new(0);
    /// Hit tests that stepped past a panel webview its mask hides there.
    static MASKED_SKIPS: AtomicU64 = AtomicU64::new(0);

    pub(super) fn tag(view: *mut c_void, label: &str) {
        if view.is_null() || MainThreadMarker::new().is_none() {
            return;
        }
        // SAFETY: `PlatformWebview::inner()` is the tab's `WKWebView` (an
        // `NSView`), non-null (checked), alive for the duration of this
        // `with_webview` callback, which runs on the main thread (checked).
        let view: &NSView = unsafe { &*view.cast::<NSView>() };
        view.setIdentifier(Some(&NSString::from_str(label)));
    }

    fn identifier(view: &NSView) -> Option<String> {
        view.identifier().map(|s| s.to_string())
    }

    /// The window's panel views by label (searched two levels below the content
    /// view: wry adds a child webview straight to it).
    fn panel_views(content: &NSView) -> HashMap<String, Retained<NSView>> {
        let mut out = HashMap::new();
        let mut stack: Vec<(Retained<NSView>, u8)> = vec![(content.retain(), 0)];
        while let Some((v, depth)) = stack.pop() {
            for sub in v.subviews() {
                match identifier(&sub) {
                    Some(id) if id.starts_with(TAB_PREFIX) => {
                        out.insert(id, sub);
                    }
                    _ if depth < 2 => stack.push((sub, depth + 1)),
                    _ => {}
                }
            }
        }
        out
    }

    /// `view`'s frame in viewport coordinates (top-down from the content view).
    fn viewport_frame(view: &NSView) -> Option<LayerRect> {
        let window = view.window()?;
        let content = window.contentView()?;
        let r = view.convertRect_toView(view.bounds(), Some(&content));
        let rect = LayerRect::new(r.origin.x, r.origin.y, r.size.width, r.size.height);
        Some(if content.isFlipped() { rect } else { flip_y(rect, content.bounds().size.height) })
    }

    fn to_cg(r: LayerRect) -> CGRect {
        CGRect::new(CGPoint::new(r.x, r.y), CGSize::new(r.w, r.h))
    }

    /// Is the backing layer drawn top-down? Then local (top-down) holes go in
    /// as they are; otherwise they are flipped.
    fn layer_top_down(layer: &CALayer) -> bool {
        layer.contentsAreFlipped()
    }

    /// Set (or remove) `view`'s mask so `holes` (viewport) are cut out of it.
    /// Skipped when the frame and the holes are what was applied last.
    fn mask_view(label: &str, view: &NSView, holes: &[LayerRect]) {
        let Some(frame) = viewport_frame(view) else { return };
        let Some(layer) = view.layer() else {
            tracing::debug!(label, "browser layers: the webview has no layer to mask");
            return;
        };
        let local = local_holes(frame, holes);
        let unchanged = APPLIED.with(|a| a.borrow().get(label).is_some_and(|(f, h)| *f == frame && *h == local));
        if unchanged && layer.mask().is_some() == !local.is_empty() {
            return;
        }
        APPLIED.with(|a| a.borrow_mut().insert(label.to_owned(), (frame, local.clone())));
        if local.is_empty() {
            if layer.mask().is_some() {
                // SAFETY: removing a mask is always valid; main thread (caller).
                unsafe { layer.setMask(None) };
            }
            return;
        }
        let top_down = layer_top_down(&layer);
        let path = CGMutablePath::new();
        let outer = LayerRect::new(-OUTER_MARGIN, -OUTER_MARGIN, frame.w + 2.0 * OUTER_MARGIN, frame.h + 2.0 * OUTER_MARGIN);
        // SAFETY: `path` is a live mutable path; a null transform is allowed.
        unsafe { CGMutablePath::add_rect(Some(&path), std::ptr::null(), to_cg(outer)) };
        for h in &local {
            let r = if top_down { *h } else { flip_y(*h, frame.h) };
            // SAFETY: as above.
            unsafe { CGMutablePath::add_rect(Some(&path), std::ptr::null(), to_cg(r)) };
        }
        let shape = match layer.mask().map(Retained::downcast::<CAShapeLayer>) {
            Some(Ok(existing)) => existing,
            _ => {
                let s = CAShapeLayer::new();
                // SAFETY: `kCAFillRuleEvenOdd` is a Core Animation constant.
                s.setFillRule(unsafe { kCAFillRuleEvenOdd });
                // SAFETY: a fresh layer that is no other layer's mask or sublayer.
                unsafe { layer.setMask(Some(&s)) };
                s
            }
        };
        shape.setFrame(layer.bounds());
        shape.setPath(Some(&path));
    }

    /// The order the views in `parent` should have: the listed ones fill the
    /// slots they already hold, in `order`; the others stay where they are.
    /// `None` when that is the current order.
    fn target_ranks(parent: &NSView, order: &[*const NSView]) -> Option<HashMap<usize, usize>> {
        let subs: Vec<*const NSView> = parent.subviews().iter().map(|v| Retained::as_ptr(&v)).collect();
        let slots: Vec<usize> = subs.iter().enumerate().filter(|(_, v)| order.contains(v)).map(|(i, _)| i).collect();
        let listed: Vec<*const NSView> = order.iter().copied().filter(|v| subs.contains(v)).collect();
        let mut target = subs.clone();
        for (slot, v) in slots.iter().zip(&listed) {
            target[*slot] = *v;
        }
        if target == subs {
            return None;
        }
        Some(target.iter().enumerate().map(|(i, v)| (*v as usize, i)).collect())
    }

    unsafe extern "C-unwind" fn by_rank(a: NonNull<NSView>, b: NonNull<NSView>, ctx: *mut c_void) -> NSComparisonResult {
        // SAFETY: `ctx` is the `HashMap` `order_views` passes, alive for the
        // whole (synchronous) sort.
        let ranks = unsafe { &*ctx.cast::<HashMap<usize, usize>>() };
        let ra = ranks.get(&(a.as_ptr() as usize)).copied().unwrap_or(usize::MAX);
        let rb = ranks.get(&(b.as_ptr() as usize)).copied().unwrap_or(usize::MAX);
        match ra.cmp(&rb) {
            std::cmp::Ordering::Less => NSComparisonResult::Ascending,
            std::cmp::Ordering::Equal => NSComparisonResult::Same,
            std::cmp::Ordering::Greater => NSComparisonResult::Descending,
        }
    }

    fn order_views(order: &[Retained<NSView>]) {
        let mut by_parent: Vec<(Retained<NSView>, Vec<*const NSView>)> = Vec::new();
        for v in order {
            let Some(parent) = (unsafe { v.superview() }) else { continue };
            let ptr = Retained::as_ptr(v);
            match by_parent.iter_mut().find(|(p, _)| Retained::as_ptr(p) == Retained::as_ptr(&parent)) {
                Some((_, list)) => list.push(ptr),
                None => by_parent.push((parent, vec![ptr])),
            }
        }
        for (parent, list) in by_parent {
            if let Some(mut ranks) = target_ranks(&parent, &list) {
                // SAFETY: `by_rank` is a total order over the parent's current
                // subviews (every one has a rank) and reads only `ranks`,
                // which outlives the call. Main thread (caller).
                unsafe { parent.sortSubviewsUsingFunction_context(by_rank, std::ptr::from_mut(&mut ranks).cast()) };
            }
        }
    }

    pub(super) fn apply_plan(ns_window: *mut c_void, plan: &LayerPlan) -> Result<(), String> {
        if ns_window.is_null() {
            return Err("browser_layer_sync: no window".into());
        }
        let Some(_mtm) = MainThreadMarker::new() else {
            return Err("browser_layer_sync: not on the main thread".into());
        };
        // SAFETY: `PlatformWebview::ns_window()` is the main window's
        // `NSWindow`, non-null (checked), alive for this callback, which runs
        // on the main thread (checked).
        let window: &NSWindow = unsafe { &*ns_window.cast::<NSWindow>() };
        let content = window.contentView().ok_or("browser_layer_sync: no content view")?;
        let views = panel_views(&content);
        if let Some(sample) = views.values().next() {
            install_hit_test(sample);
            route_hit_test(&content);
        }
        let ordered: Vec<Retained<NSView>> = plan.order.iter().filter_map(|l| views.get(l).cloned()).collect();
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        order_views(&ordered);
        for (label, view) in &views {
            let holes = plan.masks.get(label).map_or(&[][..], Vec::as_slice);
            mask_view(label, view, holes);
        }
        CATransaction::commit();
        Ok(())
    }

    /// Re-derive one view's mask after it moved (`follow_frame`).
    pub(super) fn reapply(view: *mut c_void, label: &str, holes: &[LayerRect]) {
        if view.is_null() || MainThreadMarker::new().is_none() {
            return;
        }
        // SAFETY: as in `tag`.
        let view: &NSView = unsafe { &*view.cast::<NSView>() };
        CATransaction::begin();
        CATransaction::setDisableActions(true);
        mask_view(label, view, holes);
        CATransaction::commit();
    }

    /* ── Hit testing that follows the mask ─────────────────────────────── */

    /// The class `hitTest:` was added to (wry's webview class).
    static HIT_CLASS: OnceLock<Option<&'static AnyClass>> = OnceLock::new();

    /// Does `view`'s own mask hide `local` (a point in its own coordinates)?
    fn masked_out(view: &NSView, local: NSPoint) -> bool {
        let Some(layer) = view.layer() else { return false };
        let Some(mask) = layer.mask() else { return false };
        let Ok(shape) = mask.downcast::<CAShapeLayer>() else { return false };
        let Some(path) = shape.path() else { return false };
        let height = view.bounds().size.height;
        // Local view coordinates to the layer's: the view is top-down when
        // flipped, the layer when its contents are.
        let y = if view.isFlipped() == layer_top_down(&layer) { local.y } else { height - local.y };
        // SAFETY: a live path; null transform allowed.
        !unsafe { CGPath::contains_point(Some(&path), std::ptr::null(), CGPoint::new(local.x, y), true) }
    }

    unsafe extern "C-unwind" fn masked_hit_test(this: &NSView, _cmd: Sel, point: NSPoint) -> *mut NSView {
        // `point` is in the superview's coordinates.
        // SAFETY: AppKit calls `hitTest:` on the main thread on a live view.
        let local = this.convertPoint_fromView(point, unsafe { this.superview() }.as_deref());
        if masked_out(this, local) {
            MASKED_SKIPS.fetch_add(1, Ordering::Relaxed);
            return std::ptr::null_mut();
        }
        let Some(Some(cls)) = HIT_CLASS.get() else { return std::ptr::null_mut() };
        let Some(sup) = cls.superclass() else { return std::ptr::null_mut() };
        // SAFETY: `sup` is `WKWebView` (an `NSView`), which answers `hitTest:`
        // with an unretained view or nil.
        unsafe { msg_send![super(this, sup), hitTest: point] }
    }

    /// wry's webview class, found from a live panel view: the direct
    /// subclass of `WKWebView` in its class chain. Walking up skips the
    /// `NSKVONotifying_` subclass KVO swaps in, and does not depend on the
    /// name objc2 gives wry's class (it carries wry's module path and version).
    fn wry_class(view: &NSView) -> Option<&'static AnyClass> {
        let wk = AnyClass::get(c"WKWebView")?;
        let mut cls: &'static AnyClass = view.class();
        loop {
            let sup = cls.superclass()?;
            if std::ptr::eq(sup, wk) {
                let kvo = cls.name().to_bytes().starts_with(b"NSKVONotifying_");
                return (!kvo).then_some(cls);
            }
            cls = sup;
        }
    }

    /* ── Routing AppKit's hit test through `hitTest:` ───────────────────── */

    /// Prefix of the subclasses [`route_hit_test`] moves a content view onto.
    pub(super) const ROUTE_PREFIX: &str = "AstralHitRoute_";

    /// Is `cls` (or one of its superclasses) a routing subclass? Also true for
    /// a KVO subclass that AppKit may later put above it.
    pub(super) fn is_routed(mut cls: &'static AnyClass) -> bool {
        loop {
            if cls.name().to_bytes().starts_with(ROUTE_PREFIX.as_bytes()) {
                return true;
            }
            match cls.superclass() {
                Some(sup) => cls = sup,
                None => return false,
            }
        }
    }

    /// The class the routing subclass in `cls`'s chain stands in for.
    pub(super) fn route_super(mut cls: &'static AnyClass) -> Option<&'static AnyClass> {
        loop {
            let sup = cls.superclass()?;
            if cls.name().to_bytes().starts_with(ROUTE_PREFIX.as_bytes()) {
                return Some(sup);
            }
            cls = sup;
        }
    }

    /// `hitTest:` of a routing subclass (the window's content view): the
    /// masks are decided here, then the original class answers the rest.
    ///
    /// Having the method at all makes AppKit ask the content view (see
    /// [`route_hit_test`]). Deciding the masks here, rather than leaving it to
    /// `-[NSView hitTest:]` to ask each subview, means a click under a mask
    /// does not depend on AppKit sending `hitTest:` to wry's class, to which
    /// [`install_hit_test`] adds it long after AppKit met it (#182).
    unsafe extern "C-unwind" fn routed_hit_test(this: &AnyObject, _cmd: Sel, point: NSPoint) -> *mut AnyObject {
        ROUTED_HIT_TESTS.fetch_add(1, Ordering::Relaxed);
        let Some(sup) = route_super(this.class()) else { return std::ptr::null_mut() };
        // SAFETY: only a window's content view is moved onto a routing
        // subclass (`route_hit_test`), and that subclass derives from the
        // view's own class, so `this` is a live `NSView`. AppKit hit tests on
        // the main thread.
        let view: &NSView = unsafe { &*std::ptr::from_ref(this).cast::<NSView>() };
        let hit: *mut AnyObject = if let Some(hit) = hit_past_masks(view, point) {
            hit.cast()
        } else {
            // SAFETY: `sup` is the content view's original class, an `NSView`
            // subclass, which answers `hitTest:` with an unretained view or nil.
            unsafe { msg_send![super(this, sup), hitTest: point] }
        };
        note_mouse_down(hit);
        hit
    }

    /// Bit pattern of the timestamp of the last mouse-down reported, so the
    /// many `hitTest:` calls one event causes emit once.
    static LAST_DOWN: AtomicU64 = AtomicU64::new(0);

    /// When the event being handled is a mouse-down and `hit` is a panel
    /// webview (or a view inside one), emit `browser:focused` for its tab.
    fn note_mouse_down(hit: *mut AnyObject) {
        if hit.is_null() {
            return;
        }
        let Some(mtm) = MainThreadMarker::new() else { return };
        let Some(event) = NSApplication::sharedApplication(mtm).currentEvent() else { return };
        if !matches!(event.r#type(), NSEventType::LeftMouseDown | NSEventType::RightMouseDown | NSEventType::OtherMouseDown) {
            return;
        }
        let stamp = event.timestamp().to_bits();
        // SAFETY: `hit` is the unretained, non-null view `hitTest:` just
        // answered, valid for this event; a hit view is an `NSView`.
        let mut view: Option<Retained<NSView>> = Some(unsafe { &*hit.cast::<NSView>() }.retain());
        while let Some(v) = view {
            if let Some(id) = identifier(&v).filter(|i| i.starts_with(TAB_PREFIX)) {
                // Mark the event consumed only once it resolved to a tab: an
                // earlier `hitTest:` of the same event may have answered a view
                // outside any tab.
                if LAST_DOWN.swap(stamp, Ordering::Relaxed) != stamp {
                    // Not from inside `hitTest:`: emitting re-enters WebKit
                    // while AppKit is hit testing. A worker thread posts it
                    // after this call has returned.
                    std::thread::spawn(move || super::emit_focused(&id));
                }
                return;
            }
            // SAFETY: reading the superview of a live view on the main thread.
            view = unsafe { v.superview() };
        }
    }

    /// Is `p` inside `r` (both in the same coordinates)?
    fn contains(r: CGRect, p: NSPoint) -> bool {
        p.x >= r.origin.x && p.x < r.origin.x + r.size.width && p.y >= r.origin.y && p.y < r.origin.y + r.size.height
    }

    /// The view a click at `point` (in `content`'s superview's coordinates)
    /// reaches when the masks are honoured, or `None` to keep the original
    /// answer: wherever no masked-out panel webview is the front view under
    /// the point, `-[NSView hitTest:]` already answers right.
    ///
    /// Walks `content`'s subviews front to back. A panel webview whose own
    /// mask hides the point is stepped past; the first other view under the
    /// point is asked with `hitTest:`, as `-[NSView hitTest:]` would. When
    /// nothing below takes it, `content` itself does (the point is inside it).
    fn hit_past_masks(content: &NSView, point: NSPoint) -> Option<*mut NSView> {
        // SAFETY: main thread (callers are `hitTest:` implementations, which
        // AppKit calls there); reads of a live view's superview.
        let local = content.convertPoint_fromView(point, unsafe { content.superview() }.as_deref());
        if !contains(content.bounds(), local) {
            return None;
        }
        let mut skipped = false;
        for sub in content.subviews().to_vec().iter().rev() {
            if sub.isHidden() || !contains(sub.frame(), local) {
                continue;
            }
            let masked = sub.layer().is_some_and(|l| l.mask().is_some());
            if masked && identifier(sub).is_some_and(|id| id.starts_with(TAB_PREFIX)) && masked_out(sub, sub.convertPoint_fromView(local, Some(content))) {
                skipped = true;
                MASKED_SKIPS.fetch_add(1, Ordering::Relaxed);
                continue;
            }
            if !skipped {
                return None;
            }
            // SAFETY: `sub` is a live subview of `content`, so `local` is in
            // its superview's coordinates as `hitTest:` expects; it answers
            // with an unretained view or nil, valid for this event.
            let hit: *mut NSView = unsafe { msg_send![&**sub, hitTest: local] };
            if !hit.is_null() {
                return Some(hit);
            }
        }
        skipped.then(|| std::ptr::from_ref(content).cast_mut())
    }

    /// A subclass of `cur` that implements `sel` with `imp` (`types` its
    /// encoding) and nothing else, created once per class and reused. `cur`
    /// itself when it already is (or derives from) one. `None` when the
    /// runtime refuses to create or extend it.
    pub(super) fn routed_class(cur: &'static AnyClass, sel: Sel, imp: Imp, types: &CStr) -> Option<&'static AnyClass> {
        if is_routed(cur) {
            return Some(cur);
        }
        let mut name = ROUTE_PREFIX.as_bytes().to_vec();
        name.extend_from_slice(cur.name().to_bytes());
        let name = CString::new(name).ok()?;
        if let Some(existing) = AnyClass::get(&name) {
            // Only a class made here for `cur`: same name, direct subclass.
            return existing.superclass().is_some_and(|sup| std::ptr::eq(sup, cur)).then_some(existing);
        }
        // SAFETY: `cur` is a registered class and `name` a NUL-terminated
        // name no class has (checked above). The pair is either registered
        // with its one method or disposed of before anything can use it.
        unsafe {
            let cls = objc2::ffi::objc_allocateClassPair(cur, name.as_ptr(), 0);
            if cls.is_null() {
                return None;
            }
            if !objc2::ffi::class_addMethod(cls, sel, imp, types.as_ptr()).as_bool() {
                objc2::ffi::objc_disposeClassPair(cls);
                return None;
            }
            objc2::ffi::objc_registerClassPair(cls);
            Some(&*cls)
        }
    }

    /// Make AppKit ask the views under `content` (the window's content view,
    /// the panel webviews' superview) through `hitTest:`.
    ///
    /// AppKit decides per class, the first time it meets one, whether that
    /// class overrides `hitTest:`; for a tree of classes that do not, it finds
    /// the view under the pointer by itself and never sends `hitTest:` to
    /// the views in it. A method added to a class AppKit has already met is
    /// not noticed: [`install_hit_test`] adds one to wry's webview class only
    /// once the first panel is masked, long after the main webview (same
    /// class) has taken clicks, so on its own a masked page still took every
    /// click under its mask (macOS 27; a front panel's header over a page
    /// behind could not be grabbed). A class AppKit has not met yet is
    /// honoured. So the content view is moved, once, onto a fresh subclass of
    /// its class whose `hitTest:` is the original's: AppKit then sends
    /// `hitTest:` to it, `-[NSView hitTest:]` sends it to each subview, and
    /// the masked webview answers nil where its mask hides it.
    fn route_hit_test(content: &NSView) {
        static WARNED: OnceLock<()> = OnceLock::new();
        static KVO_WARNED: OnceLock<()> = OnceLock::new();
        #[cfg(debug_assertions)]
        if super::ROUTING_OFF_FOR_EXAMPLES.load(std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        let cur = content.class();
        let class = cur.name().to_string_lossy().into_owned();
        let failed = |reason: String| ROUTE_ERROR.with(|e| *e.borrow_mut() = Some(reason));
        match route_decision(cur) {
            RouteDecision::AlreadyRouted => {
                ROUTE_ERROR.with(|e| *e.borrow_mut() = None);
                return;
            }
            RouteDecision::SkipKvo => {
                KVO_WARNED.get_or_init(|| tracing::warn!(class = %class, "browser layers: the content view is observed (KVO); hit testing is not routed and clicks are not masked"));
                failed(format!("the content view ({class}) is observed through KVO; hit testing is not routed and clicks under a mask reach the page"));
                return;
            }
            RouteDecision::Route => {}
        }
        let Some(routed) = routed_hit_test_imp().and_then(|(imp, types)| routed_class(cur, sel!(hitTest:), imp, &types)) else {
            WARNED.get_or_init(|| tracing::warn!("browser layers: could not route hit testing; clicks are not masked"));
            failed(format!("the runtime refused a routing subclass of {class}; clicks under a mask reach the page"));
            return;
        };
        // SAFETY: main thread (callers run in `with_webview`); `content` is a
        // live view whose class is not a KVO class (checked: KVO keeps its
        // own bookkeeping of the isa it set, which this must not disturb);
        // `routed` is a direct subclass of that class (checked in
        // `routed_class`) that adds one method and no instance variables, so
        // the object's layout is the same.
        unsafe { objc2::ffi::object_setClass(std::ptr::from_ref::<NSView>(content).cast_mut().cast(), routed) };
        ROUTE_ERROR.with(|e| *e.borrow_mut() = None);
    }

    /// What [`route_hit_test`] does with a view of class `cls`.
    #[derive(Debug, PartialEq, Eq)]
    pub(super) enum RouteDecision {
        /// It is on a routing subclass already (a KVO subclass above it included).
        AlreadyRouted,
        /// Its class is a KVO subclass (or derives from one): leave it alone.
        SkipKvo,
        /// Move it onto a routing subclass.
        Route,
    }

    /// The routed check comes first: KVO may put its subclass above ours
    /// after we moved the view, and that view is still routed.
    pub(super) fn route_decision(cls: &'static AnyClass) -> RouteDecision {
        if is_routed(cls) {
            RouteDecision::AlreadyRouted
        } else if is_kvo(cls) {
            RouteDecision::SkipKvo
        } else {
            RouteDecision::Route
        }
    }

    /// Is `cls`, or a class it derives from, a KVO subclass?
    pub(super) fn is_kvo(mut cls: &'static AnyClass) -> bool {
        loop {
            if cls.name().to_bytes().starts_with(b"NSKVONotifying_") {
                return true;
            }
            match cls.superclass() {
                Some(sup) => cls = sup,
                None => return false,
            }
        }
    }

    /// [`routed_hit_test`] as an `Imp`, with the encoding of `-[NSView hitTest:]`.
    pub(super) fn routed_hit_test_imp() -> Option<(Imp, CString)> {
        let method = NSView::class().instance_method(sel!(hitTest:))?;
        // SAFETY: as in `install_hit_test`.
        let types = unsafe {
            let raw = objc2::ffi::method_getTypeEncoding(method);
            if raw.is_null() {
                return None;
            }
            CStr::from_ptr(raw).to_owned()
        };
        let f: unsafe extern "C-unwind" fn(&AnyObject, Sel, NSPoint) -> *mut AnyObject = routed_hit_test;
        // SAFETY: `f` has the C ABI and signature of `-[NSView hitTest:]`
        // (receiver, selector, `NSPoint`, returns an object pointer), which
        // `types` describes.
        let imp: Imp = unsafe { std::mem::transmute::<unsafe extern "C-unwind" fn(&AnyObject, Sel, NSPoint) -> *mut AnyObject, Imp>(f) };
        Some((imp, types))
    }

    /// Add `hitTest:` to wry's webview class, once. When the class is not
    /// found or already has its own `hitTest:`, clicks keep AppKit's default
    /// (the mask is then only visual) and that is logged. On its own this is
    /// not consulted by AppKit; see [`route_hit_test`].
    fn install_hit_test(sample: &NSView) {
        HIT_CLASS.get_or_init(|| {
            let Some(cls) = wry_class(sample) else {
                tracing::warn!("browser layers: wry's webview class not found; clicks are not masked");
                return None;
            };
            let method = NSView::class().instance_method(sel!(hitTest:))?;
            // SAFETY: a live method of a registered class; the runtime returns
            // its NUL-terminated encoding, copied before anything else runs.
            let types = unsafe {
                let raw = objc2::ffi::method_getTypeEncoding(method);
                if raw.is_null() {
                    return None;
                }
                std::ffi::CStr::from_ptr(raw).to_owned()
            };
            let f: unsafe extern "C-unwind" fn(&NSView, Sel, NSPoint) -> *mut NSView = masked_hit_test;
            // SAFETY: `f` has the C ABI and signature of `-[NSView hitTest:]`
            // (receiver, selector, `NSPoint`, returns an object pointer), and
            // `types` is that method's own encoding. `class_addMethod` only
            // adds: it fails, changing nothing, if the class defines
            // `hitTest:` itself.
            let added = unsafe {
                let imp: Imp = std::mem::transmute::<unsafe extern "C-unwind" fn(&NSView, Sel, NSPoint) -> *mut NSView, Imp>(f);
                objc2::ffi::class_addMethod(std::ptr::from_ref(cls).cast_mut(), sel!(hitTest:), imp, types.as_ptr())
            };
            if added.as_bool() {
                Some(cls)
            } else {
                tracing::warn!("browser layers: wry's webview class already has hitTest:; clicks are not masked");
                None
            }
        });
    }

    /* ── Probe (examples) ──────────────────────────────────────────────── */

    fn index_in<T: objc2::Message>(list: &[Retained<T>], item: *const T) -> Option<usize> {
        list.iter().position(|v| Retained::as_ptr(v) == item)
    }

    pub(super) fn probe(ns_window: *mut c_void, main_view: *mut c_void, points: &[(f64, f64)]) -> Result<Probe, String> {
        if ns_window.is_null() || main_view.is_null() || MainThreadMarker::new().is_none() {
            return Err("no window".into());
        }
        // SAFETY: as in `apply_plan`; `main_view` is the main `WKWebView`.
        let window: &NSWindow = unsafe { &*ns_window.cast::<NSWindow>() };
        let main: &NSView = unsafe { &*main_view.cast::<NSView>() };
        let content = window.contentView().ok_or("no content view")?;
        // Read before this probe's own `hitTest:` calls below add to them.
        let routed_hit_tests = ROUTED_HIT_TESTS.load(Ordering::Relaxed);
        let masked_skips = MASKED_SKIPS.load(Ordering::Relaxed);
        let to_content = |x: f64, y: f64| -> NSPoint {
            if content.isFlipped() {
                NSPoint::new(x, y)
            } else {
                NSPoint::new(x, content.bounds().size.height - y)
            }
        };
        let mut views = Vec::new();
        for (label, view) in panel_views(&content) {
            let Some(parent) = (unsafe { view.superview() }) else { continue };
            let siblings: Vec<Retained<NSView>> = parent.subviews().to_vec();
            let index = index_in(&siblings, Retained::as_ptr(&view)).unwrap_or(usize::MAX);
            let layer = view.layer();
            let layer_index = layer.as_ref().and_then(|l| {
                let sup = l.superlayer()?;
                // SAFETY: reading `sublayers` on the main thread.
                let subs: Vec<Retained<CALayer>> = unsafe { sup.sublayers() }?.to_vec();
                index_in(&subs, Retained::as_ptr(l))
            });
            let masked = layer.as_ref().is_some_and(|l| l.mask().is_some());
            let frame = viewport_frame(&view).unwrap_or(LayerRect::new(0.0, 0.0, 0.0, 0.0));
            let paints = points
                .iter()
                .map(|&(x, y)| {
                    let inside = x >= frame.x && x < frame.x + frame.w && y >= frame.y && y < frame.y + frame.h;
                    let local = view.convertPoint_fromView(to_content(x, y), Some(&content));
                    inside && !masked_out(&view, local)
                })
                .collect();
            views.push(ProbeView { label, index, layer_index, hidden: view.isHidden(), frame, masked, paints });
        }
        views.sort_by_key(|v| v.index);
        let hits = points
            .iter()
            .map(|&(x, y)| {
                let p = content.convertPoint_toView(to_content(x, y), unsafe { content.superview() }.as_deref());
                let mut hit = content.hitTest(p);
                while let Some(v) = hit {
                    if std::ptr::eq(Retained::as_ptr(&v), main) {
                        return Some("main".to_owned());
                    }
                    if let Some(id) = identifier(&v).filter(|i| i.starts_with(TAB_PREFIX)) {
                        return Some(id);
                    }
                    hit = unsafe { v.superview() };
                }
                None
            })
            .collect();
        let view_class = panel_views(&content).values().next().map(|v| v.class().name().to_string_lossy().into_owned());
        let hit_test_routed = is_routed(content.class());
        let route_error = ROUTE_ERROR.with(|e| e.borrow().clone());
        Ok(Probe {
            views,
            hits,
            hit_test_masked: matches!(HIT_CLASS.get(), Some(Some(_))),
            hit_test_routed,
            view_class,
            content_class: content.class().name().to_string_lossy().into_owned(),
            route_error,
            routed_hit_tests,
            masked_skips,
        })
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn tab_id_comes_from_the_webview_label() {
        assert_eq!(super::tab_id_of_label("astral-tab-abc-1"), Some("abc-1"));
        assert_eq!(super::tab_id_of_label("astral-tab-"), None);
        assert_eq!(super::tab_id_of_label("main"), None);
    }

    use super::*;

    /// The routing subclass AppKit is made to honour (#166, clicks under a
    /// mask): created once per class, a direct subclass, with its own
    /// `hitTest:`, and recognised through a KVO-style subclass above it.
    #[cfg(target_os = "macos")]
    #[test]
    fn hit_test_routing_subclass_is_created_once_and_found_under_kvo() {
        use objc2::runtime::AnyClass;
        use objc2::{sel, ClassType as _};
        use objc2_app_kit::NSView;

        let base: &'static AnyClass = NSView::class();
        assert!(!mac::is_routed(base));
        assert!(mac::route_super(base).is_none());
        let (imp, types) = mac::routed_hit_test_imp().expect("hitTest: encoding");
        let routed = mac::routed_class(base, sel!(hitTest:), imp, &types).expect("routed class");
        assert!(routed.name().to_bytes().starts_with(mac::ROUTE_PREFIX.as_bytes()));
        assert!(std::ptr::eq(routed.superclass().expect("superclass"), base));
        assert!(mac::is_routed(routed));
        assert!(std::ptr::eq(mac::route_super(routed).expect("route super"), base));
        // Its own hitTest:, not NSView's.
        let own = routed.instance_method(sel!(hitTest:)).expect("method");
        let inherited = base.instance_method(sel!(hitTest:)).expect("method");
        assert!(!std::ptr::eq(own, inherited));
        // Asked again, for the class or for the routed class: the same one.
        assert!(std::ptr::eq(mac::routed_class(base, sel!(hitTest:), imp, &types).expect("again"), routed));
        assert!(std::ptr::eq(mac::routed_class(routed, sel!(hitTest:), imp, &types).expect("routed"), routed));

        // A subclass the runtime puts above it (KVO does this) is still routed
        // and still reaches the original class's hitTest:.
        let name = c"NSKVONotifying_AstralHitRouteTest";
        let kvo: &'static AnyClass = AnyClass::get(name).unwrap_or_else(|| {
            // SAFETY: a fresh name, registered at once with no methods.
            unsafe {
                let cls = objc2::ffi::objc_allocateClassPair(routed, name.as_ptr(), 0);
                assert!(!cls.is_null());
                objc2::ffi::objc_registerClassPair(cls);
                &*cls
            }
        });
        assert!(mac::is_routed(kvo));
        assert!(std::ptr::eq(mac::route_super(kvo).expect("route super"), base));
        assert!(std::ptr::eq(mac::routed_class(kvo, sel!(hitTest:), imp, &types).expect("kvo"), kvo));
        // Routed first: a KVO subclass above our class is left as it is.
        assert_eq!(mac::route_decision(kvo), mac::RouteDecision::AlreadyRouted);
        assert_eq!(mac::route_decision(routed), mac::RouteDecision::AlreadyRouted);
        assert_eq!(mac::route_decision(base), mac::RouteDecision::Route);
    }

    /// A view KVO has moved onto its own subclass is not routed: KVO keeps
    /// track of the isa it set, and changing it under KVO is not safe.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_kvo_observed_view_class_is_skipped_and_a_foreign_class_with_our_name_is_not_reused() {
        use objc2::runtime::AnyClass;
        use objc2::{sel, ClassType as _};
        use objc2_app_kit::{NSResponder, NSView};

        let base: &'static AnyClass = NSView::class();
        let fresh = |name: &std::ffi::CStr, sup: &'static AnyClass| -> &'static AnyClass {
            AnyClass::get(name).unwrap_or_else(|| {
                // SAFETY: a fresh name, registered at once with no methods.
                unsafe {
                    let cls = objc2::ffi::objc_allocateClassPair(sup, name.as_ptr(), 0);
                    assert!(!cls.is_null());
                    objc2::ffi::objc_registerClassPair(cls);
                    &*cls
                }
            })
        };
        let kvo = fresh(c"NSKVONotifying_AstralKvoTestView", base);
        assert!(mac::is_kvo(kvo));
        assert!(!mac::is_kvo(base));
        assert_eq!(mac::route_decision(kvo), mac::RouteDecision::SkipKvo);
        // Derived from a KVO class: skipped too.
        let below = fresh(c"AstralKvoTestViewChild", kvo);
        assert_eq!(mac::route_decision(below), mac::RouteDecision::SkipKvo);

        // A class that already has the name a routing subclass of `plain`
        // would get, but is not a subclass of it, is not reused.
        let plain = fresh(c"AstralRouteNameClashTestView", base);
        let _impostor = fresh(c"AstralHitRoute_AstralRouteNameClashTestView", NSResponder::class());
        let (imp, types) = mac::routed_hit_test_imp().expect("hitTest: encoding");
        assert!(mac::routed_class(plain, sel!(hitTest:), imp, &types).is_none());
    }

    #[test]
    fn an_older_plan_arriving_after_a_newer_one_is_dropped() {
        let applied = AtomicU64::new(0);
        assert!(admit(&applied, 1));
        assert!(admit(&applied, 3), "a newer plan is applied");
        assert!(!admit(&applied, 2), "plan 2 reached the main thread after plan 3");
        assert!(!admit(&applied, 3), "the same plan is not applied twice");
        assert!(admit(&applied, 4));
        assert_eq!(applied.load(Ordering::SeqCst), 4);
    }

    fn r(x: f64, y: f64, w: f64, h: f64) -> LayerRect {
        LayerRect::new(x, y, w, h)
    }

    fn area(rects: &[LayerRect]) -> f64 {
        rects.iter().map(|r| r.w * r.h).sum()
    }

    #[test]
    fn holes_are_moved_into_the_view_and_clipped_to_it() {
        // A view at (100, 50) 400×300; a panel in front from (300, 200) on.
        let got = local_holes(r(100.0, 50.0, 400.0, 300.0), &[r(300.0, 200.0, 500.0, 500.0)]);
        assert_eq!(got, vec![r(200.0, 150.0, 200.0, 150.0)]);
    }

    #[test]
    fn a_hole_outside_the_view_is_dropped() {
        assert!(local_holes(r(0.0, 0.0, 100.0, 100.0), &[r(200.0, 0.0, 50.0, 50.0)]).is_empty());
        // Touching edges share no area.
        assert!(local_holes(r(0.0, 0.0, 100.0, 100.0), &[r(100.0, 0.0, 50.0, 50.0)]).is_empty());
    }

    #[test]
    fn overlapping_holes_become_disjoint_with_the_same_union() {
        // Two 100×100 squares overlapping by 50×50: union area 17_500.
        let got = disjoint_union(&[r(0.0, 0.0, 100.0, 100.0), r(50.0, 50.0, 100.0, 100.0)]);
        assert!((area(&got) - 17_500.0).abs() < 1e-9, "{got:?}");
        for (i, a) in got.iter().enumerate() {
            for b in &got[i + 1..] {
                assert!(a.intersect(b).is_none(), "{a:?} overlaps {b:?}");
            }
        }
    }

    #[test]
    fn a_hole_inside_another_disappears_into_it() {
        let got = disjoint_union(&[r(0.0, 0.0, 100.0, 100.0), r(10.0, 10.0, 20.0, 20.0)]);
        assert_eq!(got, vec![r(0.0, 0.0, 100.0, 100.0)]);
    }

    #[test]
    fn side_by_side_slabs_with_the_same_span_are_joined() {
        let got = disjoint_union(&[r(0.0, 0.0, 50.0, 10.0), r(50.0, 0.0, 50.0, 10.0)]);
        assert_eq!(got, vec![r(0.0, 0.0, 100.0, 10.0)]);
    }

    #[test]
    fn flip_maps_top_down_to_bottom_up_and_back() {
        let a = r(10.0, 20.0, 30.0, 40.0);
        assert_eq!(flip_y(a, 100.0), r(10.0, 40.0, 30.0, 40.0));
        assert_eq!(flip_y(flip_y(a, 100.0), 100.0), a);
    }

    #[test]
    fn plan_maps_ids_to_labels_and_drops_empty_rects() {
        let masks = HashMap::from([("a".to_owned(), vec![r(0.0, 0.0, 0.0, 10.0), r(1.0, 2.0, 3.0, 4.0)]), ("b".to_owned(), vec![])]);
        let p = plan(&["a".into(), "b".into()], &masks, |_| false).expect("plan");
        assert_eq!(p.order, vec![label_for("a"), label_for("b")]);
        assert_eq!(p.masks.get(&label_for("a")), Some(&vec![r(1.0, 2.0, 3.0, 4.0)]));
        assert!(!p.masks.contains_key(&label_for("b")), "an empty list removes the mask");
    }

    #[test]
    fn plan_leaves_out_tabs_in_their_own_window() {
        let masks = HashMap::from([("w".to_owned(), vec![r(0.0, 0.0, 5.0, 5.0)])]);
        let p = plan(&["a".into(), "w".into()], &masks, |id| id == "w").expect("plan");
        assert_eq!(p.order, vec![label_for("a")]);
        assert!(p.masks.is_empty());
    }

    #[test]
    fn plan_refuses_bad_input() {
        let none = HashMap::new();
        assert!(plan(&["a".into(), "a".into()], &none, |_| false).is_err(), "duplicate");
        assert!(plan(&[String::new()], &none, |_| false).is_err(), "empty id");
        let too_many: Vec<String> = (0..=MAX_TABS).map(|i| format!("t{i}")).collect();
        assert!(plan(&too_many, &none, |_| false).is_err(), "too many tabs");
        let nan = HashMap::from([("a".to_owned(), vec![r(f64::NAN, 0.0, 1.0, 1.0)])]);
        assert!(plan(&[], &nan, |_| false).is_err(), "not finite");
    }

    #[test]
    fn plan_degrades_an_over_limit_tab_without_refusing_the_others() {
        let many: Vec<LayerRect> = (0..MAX_RECTS + 10).map(|i| r(i as f64 * 2.0, 0.0, 1.0, 1.0)).collect();
        let masks = HashMap::from([("a".to_owned(), many), ("b".to_owned(), vec![r(0.0, 0.0, 5.0, 5.0)])]);
        let p = plan(&[], &masks, |_| false).expect("plan");
        let a = &p.masks[&label_for("a")];
        assert_eq!(a.len(), MAX_RECTS);
        assert_eq!(p.masks[&label_for("b")].len(), 1, "the other tab is untouched");
        // The merged last hole covers every rectangle that was folded into it.
        let last = a[MAX_RECTS - 1];
        assert_eq!(last.x, (MAX_RECTS - 1) as f64 * 2.0);
        assert_eq!(last.right(), (MAX_RECTS + 9) as f64 * 2.0 + 1.0);
    }

    #[test]
    fn record_holes_replaces_one_label_and_drops_junk() {
        let kept = record_holes("astral-tab-rh", vec![r(0.0, 0.0, 4.0, 4.0), r(1.0, 1.0, 0.0, 3.0), r(f64::NAN, 0.0, 1.0, 1.0)]);
        assert_eq!(kept, vec![r(0.0, 0.0, 4.0, 4.0)]);
        assert_eq!(holes_of("astral-tab-rh"), kept);
        assert!(record_holes("astral-tab-rh", vec![]).is_empty());
        assert!(holes_of("astral-tab-rh").is_empty());
    }

    #[test]
    fn cap_rects_keeps_short_lists_as_they_are() {
        let v = vec![r(0.0, 0.0, 1.0, 1.0); MAX_RECTS];
        assert_eq!(cap_rects(v.clone()), v);
    }

    #[test]
    fn caps_say_masks_on_macos_only() {
        assert_eq!(caps().masks, cfg!(target_os = "macos"));
    }
}
