//! The WebKit calls Developer mode needs, on a live `WKWebView`.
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


// Framework names (WebKit, WKWebView) are prose here, as in the rest of
// this crate, not code identifiers to backtick.
#![allow(clippy::doc_markdown)]

use std::time::Duration;

/// Which JS world a call runs in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum World {
    /// The page's own world (only for the capture script).
    Page,
    /// `astral_mcp::scripts::ISOLATED_WORLD`.
    Isolated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum History {
    Back,
    Forward,
    Reload,
}

#[cfg(not(target_os = "macos"))]
const UNSUPPORTED: &str = "Developer mode page access is not yet supported on this platform: phase 1 is macOS only. Windows will use WebView2's DevTools protocol, Linux WebKitGTK's script worlds.";

#[cfg(target_os = "macos")]
mod imp {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{NSDictionary, NSError, NSString};
    use objc2_web_kit::{WKContentWorld, WKSnapshotConfiguration, WKUserScript, WKUserScriptInjectionTime, WKWebView};

    use super::{History, World};
    use astral_mcp::scripts::{ISOLATED_WORLD, SCRIPT_MARKER};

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

    pub async fn call_js(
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

    pub fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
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

    pub fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
        fire_and_forget(webview, |wk, _| strip_ours(wk))
    }

    pub async fn title(webview: &tauri::Webview) -> Result<String, String> {
        on_webview(webview, Duration::from_secs(2), |wk, _, tx| {
            // SAFETY: main thread; plain property read.
            let t = unsafe { wk.title() }.map(|s| s.to_string()).unwrap_or_default();
            reply(&tx, Ok(t));
        })
        .await
    }

    pub async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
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

    pub async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
        on_webview(webview, Duration::from_secs(15), move |wk, mtm, tx| {
            // SAFETY: main thread; a fresh configuration; the block is
            // retained by WebKit until it is called.
            unsafe {
                let cfg = WKSnapshotConfiguration::new(mtm);
                if let Some(h) = full_height {
                    let width = wk.frame().size.width;
                    cfg.setRect(CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(width, h)));
                }
                let block = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                    if image.is_null() {
                        let msg = if error.is_null() { "no image".to_owned() } else { error_text(error) };
                        reply(&tx, Err(format!("screenshot failed: {msg}")));
                        return;
                    }
                    let image = &*image;
                    let png = image
                        .TIFFRepresentation()
                        .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
                        .and_then(|rep| rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()))
                        .map(|data| data.to_vec());
                    reply(&tx, png.ok_or_else(|| "could not encode the screenshot as PNG".to_owned()));
                });
                wk.takeSnapshotWithConfiguration_completionHandler(Some(&cfg), &block);
            }
        })
        .await
    }
}

/// Run a function body in a tab. Arguments become local variables of the
/// body; the body must return a string (or nothing).
///
/// # Errors
///
/// The WebKit or JS error, a timeout, or "not supported" off macOS.
pub async fn call_js(
    webview: &tauri::Webview,
    world: World,
    body: String,
    args: Vec<(&'static str, String)>,
    timeout: Duration,
) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        imp::call_js(webview, world, body, args, timeout).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, world, body, args, timeout);
        Err(UNSUPPORTED.into())
    }
}

/// Install the capture (page world) and agent (isolated world) user scripts,
/// replacing any earlier copy of ours.
///
/// # Errors
///
/// When the webview cannot be reached, or off macOS.
pub fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        imp::install(webview, capture, agent)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, capture, agent);
        Err(UNSUPPORTED.into())
    }
}

/// Remove our user scripts, leaving wry's and Tauri's.
///
/// # Errors
///
/// When the webview cannot be reached, or off macOS.
pub fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        imp::uninstall(webview)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = webview;
        Err(UNSUPPORTED.into())
    }
}

/// The page title WebKit reports.
///
/// # Errors
///
/// When the webview cannot be reached, or off macOS.
pub async fn title(webview: &tauri::Webview) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        imp::title(webview).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = webview;
        Err(UNSUPPORTED.into())
    }
}

/// Back / forward / reload.
///
/// # Errors
///
/// When there is nowhere to go, the webview cannot be reached, or off macOS.
pub async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        imp::history(webview, h).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, h);
        Err(UNSUPPORTED.into())
    }
}

/// PNG of the tab: the viewport, or `full_height` CSS px from the top.
///
/// # Errors
///
/// When WebKit cannot render or encode it, or off macOS.
pub async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "macos")]
    {
        imp::snapshot(webview, full_height).await
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, full_height);
        Err(UNSUPPORTED.into())
    }
}

