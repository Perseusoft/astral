//! The macOS engine: the WebKit calls Developer mode needs, on a live `WKWebView`.
//!
//! macOS only in phase 1. Every function dispatches to the main thread through
//! `with_webview` (which is where Tauri runs those closures, and where every
//! `WKWebView` method must be called) and returns through a oneshot, so
//! callers on the async runtime never block the UI.
//!
//! ## What was measured before this was written
//!
//! In a bare `WKWebView` harness on macOS 27 (the same scripts, a local test
//! server with a cross-origin second port):
//!
//! * `callAsyncJavaScript:arguments:inFrame:inContentWorld:` in a named world
//!   sees the DOM; the page's scripts see neither `__astralDev` nor anything
//!   else defined there (`typeof` is `undefined` from the page world).
//! * `PerformanceObserver('resource')` **works from the isolated world** and
//!   reports the document's resources; cross-origin entries without
//!   `Timing-Allow-Origin` come back with zero phases and zero sizes.
//!   `buffered: true` delivers its backlog asynchronously, so `agent.js` reads
//!   `getEntriesByType('resource')` synchronously instead.
//! * Synthetic clicks from the isolated world reach the page's listeners and
//!   trigger default actions (a submit button submits); setting a value with
//!   the isolated world's prototype setter and dispatching `input` fires a
//!   React-style page-world value tracker.
//! * `wkWebView.configuration.userContentController` read back from a live
//!   view is the live controller: a script added there runs on the next
//!   document, and removing scripts by source prefix keeps the others (wry's
//!   and Tauri's) intact.
//! * `takeSnapshotWithConfiguration:` returns the page for a view moved to
//!   (-100000, -100000) — where hidden panels live — and a `rect` taller than
//!   the view renders the full page.
//!
//! ## Native input (measured on macOS 27, `tests/fixtures/webkit_harness.swift`)
//!
//! Real `NSEvent`s handed straight to the view (`-[WKWebView mouseDown:]`,
//! `-mouseUp:`, `-keyDown:`, `-keyUp:` — public `NSResponder` methods, no SPI)
//! reach the page as DOM events with `isTrusted === true`:
//!
//! * with Astral **not** the active app and its window not key: no app is
//!   activated, the user's frontmost app keeps focus;
//! * for a hidden panel parked at (-100000, -100000), for an ordered-out
//!   window and for a minimised one;
//! * text in any script (é, 日, 😀) as `characters:` with key code 0, as
//!   WebKit's WebDriver does; a multi-character `characters:` string is
//!   inserted whole (used for long text, `astral_mcp::input`).
//!
//! The same events through `-[NSWindow sendEvent:]` (WebDriver's route) are
//! swallowed while the window is not key in the active app, so they are not
//! used. Side effect, the same as a real click: focusing a field in the page
//! makes the tab's view first responder of Astral's window (WebKit does it).


// Framework names (WebKit, WKWebView) are prose here, as in the rest of
// this crate, not code identifiers to backtick.
#![allow(clippy::doc_markdown)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::MainThreadMarker;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::{NSDictionary, NSError, NSString};
use objc2::runtime::NSObjectProtocol;
use objc2_web_kit::{WKContentWorld, WKInactiveSchedulingPolicy, WKSnapshotConfiguration, WKUserScript, WKUserScriptInjectionTime, WKWebView};

use super::{History, World};
use crate::commands::browser_site_data::SiteDataKind;
use astral_mcp::input::{Modifiers, NativeInput, NativeReport};
use astral_mcp::scripts::{ISOLATED_WORLD, SCRIPT_MARKER};
use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType, NSWindow};
use objc2_foundation::NSProcessInfo;

type Reply<T> = Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<T, String>>>>>;

fn reply<T>(r: &Reply<T>, v: Result<T, String>) {
    if let Some(tx) = r.lock().ok().and_then(|mut g| g.take()) {
        let _ = tx.send(v);
    }
}

/// Run `f` with the `WKWebView` on the main thread; await what it sends.
async fn on_webview<T: Send + 'static>(
    webview: &tauri::Webview,
    timeout: Duration,
    f: impl FnOnce(&WKWebView, MainThreadMarker, Reply<T>) + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx: Reply<T> = Arc::new(Mutex::new(Some(tx)));
    let tx_for_main = Arc::clone(&tx);
    webview
        .with_webview(move |platform| {
            let ptr = platform.inner();
            let Some(mtm) = MainThreadMarker::new() else {
                reply(&tx_for_main, Err("not on the main thread".into()));
                return;
            };
            if ptr.is_null() {
                reply(&tx_for_main, Err("the tab has no web view".into()));
                return;
            }
            // SAFETY: `PlatformWebview::inner()` is the `WKWebView` backing
            // this Tauri webview, non-null (checked), owned by wry for as
            // long as the webview exists, and this closure runs on the main
            // thread (checked above). The reference does not outlive the
            // closure; anything kept for a completion block is retained.
            let wk: &WKWebView = unsafe { &*ptr.cast::<WKWebView>() };
            f(wk, mtm, tx_for_main);
        })
        .map_err(|e| format!("could not reach the tab: {e}"))?;
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(v)) => v,
        Ok(Err(_)) => Err("the tab went away".into()),
        Err(_) => Err(format!("the page did not answer within {} s", timeout.as_secs())),
    }
}

fn world(w: World, mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    // SAFETY: both are plain class methods; main thread proven by `mtm`.
    unsafe {
        match w {
            World::Page => WKContentWorld::pageWorld(mtm),
            World::Isolated => WKContentWorld::worldWithName(&NSString::from_str(ISOLATED_WORLD), mtm),
            World::Passwords => WKContentWorld::worldWithName(&NSString::from_str(super::PASSWORDS_WORLD), mtm),
        }
    }
}

fn error_text(err: *mut NSError) -> String {
    // SAFETY: non-null checked by the caller; the NSError is valid for the
    // duration of the completion block that handed it to us.
    let e = unsafe { &*err };
    let mut msg = e.localizedDescription().to_string();
    let info = e.userInfo();
    let key = NSString::from_str("WKJavaScriptExceptionMessage");
    if let Some(detail) = info.objectForKey(&key) {
        if let Some(s) = detail.downcast_ref::<NSString>() {
            msg = format!("{msg}: {s}");
        }
    }
    msg.chars().take(500).collect()
}

async fn call_js(
    webview: &tauri::Webview,
    w: World,
    body: String,
    args: Vec<(&'static str, String)>,
    timeout: Duration,
) -> Result<Option<String>, String> {
    on_webview(webview, timeout, move |wk, mtm, tx| {
        let keys: Vec<Retained<NSString>> = args.iter().map(|(k, _)| NSString::from_str(k)).collect();
        let values: Vec<Retained<NSString>> = args.iter().map(|(_, v)| NSString::from_str(v)).collect();
        let key_refs: Vec<&NSString> = keys.iter().map(|k| &**k).collect();
        let value_refs: Vec<&AnyObject> = values.iter().map(|v| -> &AnyObject { v.as_ref() }).collect();
        let dict: Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::from_slices(&key_refs, &value_refs);
        let block = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
            if !error.is_null() {
                reply(&tx, Err(error_text(error)));
                return;
            }
            if result.is_null() {
                reply(&tx, Ok(None));
                return;
            }
            // SAFETY: non-null, and valid for the duration of this block.
            let obj = unsafe { &*result };
            reply(&tx, Ok(obj.downcast_ref::<NSString>().map(ToString::to_string)));
        });
        // SAFETY: main thread; every argument is a valid object; the
        // dictionary holds only NSString values, which is the type the
        // bridged JS arguments are documented to accept; the block is
        // retained by WebKit until it is called.
        unsafe {
            wk.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&body),
                Some(&dict),
                None,
                &world(w, mtm),
                Some(&block),
            );
        }
    })
    .await
}

/// Remove our user scripts (by source marker), keeping everyone else's.
/// Returns the scripts that were kept.
fn strip_ours(wk: &WKWebView) {
    // SAFETY: main thread (callers run inside `with_webview`); these are
    // plain property reads and mutations of the live controller.
    unsafe {
        let ucc = wk.configuration().userContentController();
        let all = ucc.userScripts();
        let keep: Vec<Retained<WKUserScript>> =
            all.iter().filter(|s| !s.source().to_string().starts_with(SCRIPT_MARKER)).collect();
        if keep.len() != all.count() {
            ucc.removeAllUserScripts();
            for s in &keep {
                ucc.addUserScript(s);
            }
        }
    }
}

fn fire_and_forget(webview: &tauri::Webview, f: impl FnOnce(&WKWebView, MainThreadMarker) + Send + 'static) -> Result<(), String> {
    webview
        .with_webview(move |platform| {
            let ptr = platform.inner();
            let Some(mtm) = MainThreadMarker::new() else { return };
            if ptr.is_null() {
                return;
            }
            // SAFETY: as in `on_webview`.
            let wk: &WKWebView = unsafe { &*ptr.cast::<WKWebView>() };
            f(wk, mtm);
        })
        .map_err(|e| e.to_string())
}

fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
    let (capture, agent) = (capture.to_owned(), agent.to_owned());
    fire_and_forget(webview, move |wk, mtm| {
        strip_ours(wk);
        // SAFETY: main thread; `initWithSource:…inContentWorld:` takes a
        // fresh allocation and valid objects.
        unsafe {
            let ucc = wk.configuration().userContentController();
            for (src, w) in [(capture.as_str(), World::Page), (agent.as_str(), World::Isolated)] {
                let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                    mtm.alloc::<WKUserScript>(),
                    &NSString::from_str(src),
                    WKUserScriptInjectionTime::AtDocumentStart,
                    true,
                    &world(w, mtm),
                );
                ucc.addUserScript(&script);
            }
        }
    })
}

fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
    fire_and_forget(webview, |wk, _| strip_ours(wk))
}

async fn title(webview: &tauri::Webview) -> Result<String, String> {
    on_webview(webview, Duration::from_secs(2), |wk, _, tx| {
        // SAFETY: main thread; plain property read.
        let t = unsafe { wk.title() }.map(|s| s.to_string()).unwrap_or_default();
        reply(&tx, Ok(t));
    })
    .await
}

async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
    on_webview(webview, Duration::from_secs(2), move |wk, _, tx| {
        // SAFETY: main thread; navigation methods of a live view.
        let started = unsafe {
            match h {
                History::Back => wk.goBack(),
                History::Forward => wk.goForward(),
                History::Reload => wk.reload(),
            }
        };
        reply(&tx, if started.is_some() { Ok(()) } else { Err("there is no page to go to".into()) });
    })
    .await
}

/// WebKit's URL and `isLoading` for the view.
async fn page_state(webview: &tauri::Webview) -> Result<(String, bool), String> {
    on_webview(webview, Duration::from_secs(2), |wk, _, tx| {
        // SAFETY: main thread; plain property reads of a live view.
        let (url, loading) = unsafe {
            (wk.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default(), wk.isLoading())
        };
        reply(&tx, Ok((url, loading)));
    })
    .await
}

static EVENT_NUMBER: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(1);

fn next_event_number() -> isize {
    EVENT_NUMBER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}

fn uptime() -> f64 {
    NSProcessInfo::processInfo().systemUptime()
}

fn flags(m: Modifiers) -> NSEventModifierFlags {
    let mut f = NSEventModifierFlags::empty();
    if m.shift {
        f |= NSEventModifierFlags::Shift;
    }
    if m.control {
        f |= NSEventModifierFlags::Control;
    }
    if m.option {
        f |= NSEventModifierFlags::Option;
    }
    if m.command {
        f |= NSEventModifierFlags::Command;
    }
    f
}

/// The view is inside the visible content of a visible, unminimised window.
fn on_screen(wk: &WKWebView, window: &NSWindow) -> bool {
    if !window.isVisible() || window.isMiniaturized() {
        return false;
    }
    let Some(content) = window.contentView() else { return false };
    let r = wk.convertRect_toView(wk.bounds(), None);
    let c = content.convertRect_toView(content.bounds(), None);
    r.origin.x < c.origin.x + c.size.width
        && r.origin.x + r.size.width > c.origin.x
        && r.origin.y < c.origin.y + c.size.height
        && r.origin.y + r.size.height > c.origin.y
}

fn deliver(wk: &WKWebView, mtm: MainThreadMarker, input: &NativeInput) -> Result<NativeReport, String> {
    let window = wk.window().ok_or("the tab's view is not in a window")?;
    let report = NativeReport {
        app_active: NSApplication::sharedApplication(mtm).isActive(),
        window_key: window.isKeyWindow(),
        on_screen: on_screen(wk, &window),
    };
    let win_no = window.windowNumber();
    match input {
        NativeInput::Click { x, y, count } => {
            // CSS px → view points: page zoom and magnification; WKWebView
            // is flipped (origin top-left) but check rather than assume.
            // SAFETY: main thread; property reads of a live view.
            let zoom = unsafe { wk.pageZoom() * wk.magnification() };
            let b = wk.bounds();
            let (vx, vy) = (x * zoom, y * zoom);
            if !(vx.is_finite() && vy.is_finite() && vx >= 0.0 && vy >= 0.0 && vx <= b.size.width && vy <= b.size.height) {
                return Err("the point to click is outside the tab's view".into());
            }
            let pv = if wk.isFlipped() { CGPoint::new(vx, vy) } else { CGPoint::new(vx, b.size.height - vy) };
            let pw = wk.convertPoint_toView(pv, None);
            for i in 1..=isize::from(*count) {
                for (ty, pressure) in [(NSEventType::LeftMouseDown, 1.0), (NSEventType::LeftMouseUp, 0.0)] {
                    let ev = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                        ty,
                        pw,
                        NSEventModifierFlags::empty(),
                        uptime(),
                        win_no,
                        None,
                        next_event_number(),
                        i,
                        pressure,
                    )
                    .ok_or("AppKit refused to build a mouse event")?;
                    // Straight to the view, not through -[NSWindow sendEvent:]:
                    // see the module header for why.
                    if ty == NSEventType::LeftMouseDown {
                        wk.mouseDown(&ev);
                    } else {
                        wk.mouseUp(&ev);
                    }
                }
            }
        }
        NativeInput::Keys(strokes) => {
            for s in strokes {
                let chars = NSString::from_str(&s.chars);
                let bare = NSString::from_str(&s.chars_ignoring_modifiers);
                for ty in [NSEventType::KeyDown, NSEventType::KeyUp] {
                    let ev = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
                        ty,
                        CGPoint::new(0.0, 0.0),
                        flags(s.modifiers),
                        uptime(),
                        win_no,
                        None,
                        &chars,
                        &bare,
                        false,
                        s.key_code,
                    )
                    .ok_or("AppKit refused to build a key event")?;
                    if ty == NSEventType::KeyDown {
                        wk.keyDown(&ev);
                    } else {
                        wk.keyUp(&ev);
                    }
                }
            }
        }
    }
    Ok(report)
}

async fn native_input(webview: &tauri::Webview, input: NativeInput) -> Result<NativeReport, String> {
    on_webview(webview, Duration::from_secs(20), move |wk, mtm, tx| reply(&tx, deliver(wk, mtm, &input))).await
}

/// TIFF bytes to PNG bytes. Pure data in, pure data out: safe off the main thread.
fn encode_png(tiff: &[u8]) -> Option<Vec<u8>> {
    let data = objc2_foundation::NSData::with_bytes(tiff);
    let rep = NSBitmapImageRep::imageRepWithData(&data)?;
    // SAFETY: an empty properties dictionary; `rep` is owned by this thread.
    let png = unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(png.to_vec())
}

async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
    snapshot_with(webview, full_height.map(SnapRect::FromTop), None).await
}

/// `region` is a viewport region in CSS px (`x, y, w, h`), scaled to
/// `scale` output pixels per CSS pixel. WebKit's rect and `snapshotWidth` are
/// in view points: a CSS px is `pageZoom * magnification` points, and the image
/// has the window's backing scale on top of the width asked for, so the width
/// is `w_css * scale / backing` (see [`region_geometry`]).
async fn snapshot_region(webview: &tauri::Webview, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
    snapshot_with(webview, Some(SnapRect::Region(region)), Some(scale)).await
}

/// A CSS-px region as WebKit wants it: `(x, y, w, h)` in view points, and the
/// `snapshotWidth` (points) that makes the image `w_css * scale` pixels wide.
/// `zoom` is `pageZoom * magnification`, `backing` the window's backing scale.
fn region_geometry(r: astral_mcp::shots::Region, zoom: f64, backing: f64, scale: f64) -> ((f64, f64, f64, f64), f64) {
    let zoom = if zoom.is_finite() && zoom > 0.0 { zoom } else { 1.0 };
    let backing = backing.max(1.0);
    ((r.x * zoom, r.y * zoom, r.w * zoom, r.h * zoom), r.w * scale / backing)
}

/// What a snapshot covers besides the viewport.
enum SnapRect {
    /// The view's width, this many CSS px from the top.
    FromTop(f64),
    Region(astral_mcp::shots::Region),
}

/// One `takeSnapshot`: the viewport, or a rect, optionally at `scale` output
/// pixels per CSS pixel.
async fn snapshot_with(webview: &tauri::Webview, rect: Option<SnapRect>, scale: Option<f64>) -> Result<Vec<u8>, String> {
    on_webview(webview, Duration::from_secs(15), move |wk, mtm, tx| {
        // SAFETY: main thread; a fresh configuration; the block is
        // retained by WebKit until it is called.
        unsafe {
            let cfg = WKSnapshotConfiguration::new(mtm);
            if let Some(rect) = rect {
                let ((x, y, w, h), snapshot_width) = match rect {
                    SnapRect::FromTop(h) => ((0.0, 0.0, wk.frame().size.width, h), None),
                    SnapRect::Region(r) => {
                        let zoom = wk.pageZoom() * wk.magnification();
                        let backing = wk.window().map_or(1.0, |win| win.backingScaleFactor());
                        let (rect, width) = region_geometry(r, zoom, backing, scale.unwrap_or(1.0));
                        (rect, scale.map(|_| width))
                    }
                };
                cfg.setRect(CGRect::new(CGPoint::new(x, y), CGSize::new(w, h)));
                if let Some(width) = snapshot_width {
                    cfg.setSnapshotWidth(Some(&objc2_foundation::NSNumber::new_f64(width)));
                }
            }
            let block = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                if image.is_null() {
                    let msg = if error.is_null() { "no image".to_owned() } else { error_text(error) };
                    reply(&tx, Err(format!("screenshot failed: {msg}")));
                    return;
                }
                let image = &*image;
                // Only the NSImage read stays on the main thread (an NSImage is
                // not thread-safe); the bitmap decode and PNG encode run on a
                // worker so the recorder's 4 fps does not stall the UI.
                let Some(tiff) = image.TIFFRepresentation().map(|d| d.to_vec()) else {
                    reply(&tx, Err("could not encode the screenshot as PNG".to_owned()));
                    return;
                };
                let tx = Arc::clone(&tx);
                let spawned = std::thread::Builder::new().name("astral-snapshot-png".into()).spawn({
                    let tx = Arc::clone(&tx);
                    move || {
                        let png = encode_png(&tiff);
                        reply(&tx, png.ok_or_else(|| "could not encode the screenshot as PNG".to_owned()));
                    }
                });
                if spawned.is_err() {
                    reply(&tx, Err("could not start the screenshot encoder".to_owned()));
                }
            });
            wk.takeSnapshotWithConfiguration_completionHandler(Some(&cfg), &block);
        }
    })
    .await
}

/// `WKPreferences.inactiveSchedulingPolicy`: `.none` while an agent drives the
/// tab so WebKit never suspends or throttles it when it is hidden, `.suspend`
/// (WebKit's own default) afterwards. Available from macOS 14: on an older
/// system the selector is missing and the call says so instead of crashing.
async fn keep_active(webview: &tauri::Webview, on: bool) -> Result<(), String> {
    on_webview(webview, Duration::from_secs(2), move |wk, _, tx| {
        // SAFETY: main thread; `configuration` and `preferences` return
        // retained, valid objects. The selector is checked before it is sent.
        let result = unsafe {
            let prefs = wk.configuration().preferences();
            if prefs.respondsToSelector(objc2::sel!(setInactiveSchedulingPolicy:)) {
                let policy = if on { WKInactiveSchedulingPolicy::None } else { WKInactiveSchedulingPolicy::Suspend };
                prefs.setInactiveSchedulingPolicy(policy);
                if prefs.inactiveSchedulingPolicy() == policy {
                    Ok(())
                } else {
                    Err("WebKit did not take the scheduling policy".to_owned())
                }
            } else {
                Err("this macOS (before 14) cannot keep a hidden tab from being throttled".to_owned())
            }
        };
        reply(&tx, result);
    })
    .await
}

/// [`super::Engine`] on WebKit. Every call is the function above, unchanged.
pub struct Mac;

impl super::Engine for Mac {
    async fn call_js(webview: &tauri::Webview, w: World, body: String, args: Vec<(&'static str, String)>, timeout: Duration) -> Result<Option<String>, String> {
        call_js(webview, w, body, args, timeout).await
    }

    fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
        install(webview, capture, agent)
    }

    fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
        uninstall(webview)
    }

    async fn title(webview: &tauri::Webview) -> Result<String, String> {
        title(webview).await
    }

    async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
        history(webview, h).await
    }

    async fn page_state(webview: &tauri::Webview) -> Result<(String, bool), String> {
        page_state(webview).await
    }

    async fn native_input(webview: &tauri::Webview, input: NativeInput) -> Result<NativeReport, String> {
        native_input(webview, input).await
    }

    async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
        snapshot(webview, full_height).await
    }

    async fn snapshot_region(webview: &tauri::Webview, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
        snapshot_region(webview, region, scale).await
    }

    async fn hard_reload(webview: &tauri::Webview) -> Result<(), String> {
        crate::commands::browser_site_data::imp::hard_reload(webview).await
    }

    async fn keep_active(webview: &tauri::Webview, on: bool) -> Result<(), String> {
        keep_active(webview, on).await
    }

    async fn clear_site_data(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
        crate::commands::browser_site_data::imp::clear(webview, host, kinds).await
    }
}

#[cfg(test)]
mod region_tests {
    use super::region_geometry;
    use astral_mcp::shots::Region;

    #[test]
    fn a_css_region_follows_the_zoom_and_the_output_width_does_not() {
        let r = Region { x: 10.0, y: 20.0, w: 300.0, h: 100.0 };
        // 150% zoom, a 2x display, 2 output pixels per CSS px.
        let ((x, y, w, h), width) = region_geometry(r, 1.5, 2.0, 2.0);
        assert_eq!((x, y, w, h), (15.0, 30.0, 450.0, 150.0), "view points");
        assert_eq!(width, 300.0, "points of snapshot width: 300 css px * 2 / backing 2");
        // 1x display, no zoom: the old behaviour.
        let ((_, _, w, _), width) = region_geometry(r, 1.0, 1.0, 1.0);
        assert_eq!((w, width), (300.0, 300.0));
        // A nonsense zoom or backing falls back to 1.
        let ((x, ..), width) = region_geometry(r, 0.0, 0.0, 1.0);
        assert_eq!((x, width), (10.0, 300.0));
    }
}
