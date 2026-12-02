//! The Linux engine: the WebKitGTK calls Developer mode needs, on a live
//! `WebKitWebView` (webkit2gtk-4.1, the one wry embeds).
//!
//! Same shape as `mac.rs`: every function reaches the view through
//! `with_webview`, which runs the closure on the GTK main thread (where every
//! WebKitGTK call must be made), and answers through a oneshot, so callers on
//! the async runtime never block the UI. WebKitGTK and WKWebView are the same
//! engine, so most calls are one-to-one:
//!
//! | macOS (`mac.rs`) | Linux (this file) |
//! |---|---|
//! | `callAsyncJavaScript:…inContentWorld:` | `webkit_web_view_call_async_javascript_function` (world by name) |
//! | `WKUserScript` in a `WKContentWorld` | `webkit_user_script_new_for_world` on the view's `WebKitUserContentManager` |
//! | `takeSnapshotWithConfiguration:` | `webkit_web_view_get_snapshot` (cairo surface → PNG) |
//! | `reloadFromOrigin` | `webkit_web_view_reload_bypass_cache` |
//! | `WKWebsiteDataStore` records | `WebKitWebsiteDataManager` records (also by registrable domain) |
//! | `NSEvent`s to `-mouseDown:`/`-keyDown:` | `GdkEvent`s to `gtk_widget_event` on the view |
//!
//! ## WebKitGTK 2.40
//!
//! `call_async_javascript_function` (the call that awaits a promise and takes
//! arguments by value, like `callAsyncJavaScript`) is WebKitGTK 2.40+. It is
//! looked up at run time (`dlsym`) instead of linked, so Astral still starts on
//! an older WebKitGTK — wry itself needs only 2.38 — and Developer mode says
//! what is missing there instead of the dynamic loader refusing the whole app.
//! Every maintained distribution ships ≥ 2.40 (Ubuntu 22.04 and Debian 12 get
//! WebKitGTK through their security updates).
//!
//! ## Scripts
//!
//! `WebKitUserContentManager` cannot list its scripts, so ours cannot be
//! recognised by source the way `mac.rs` does. The `WebKitUserScript`s this
//! file adds are kept per content manager instead (main thread only) and
//! removed one by one with `webkit_user_content_manager_remove_script`, which
//! leaves wry's and Tauri's scripts alone.
//!
//! ## Native input
//!
//! Real `GdkEventButton`/`GdkEventKey`s are handed straight to the view with
//! `gtk_widget_event` — the GTK counterpart of `-[WKWebView mouseDown:]` —
//! which WebKit turns into DOM events with `isTrusted === true`, without
//! raising or focusing Astral's window. Characters are typed by keysym
//! (`astral_mcp::input::gdk_key`), so GTK's input method commits them as text;
//! long chunks go through WebKit's `InsertText` editing command (trusted
//! `beforeinput`/`input`, as `Input.insertText` over CDP).
//!
//! ## Network and performance
//!
//! As on macOS, the DevTools feed, `network_requests`, the Error Inbox and
//! `page_performance` come from the capture script (page world: fetch/XHR) and
//! `agent.js` (isolated world: Resource and Navigation Timing, paint, LCP,
//! INP); neither needs anything from the engine beyond the two calls above.
//!
//! ## Verified
//!
//! Under Xvfb with WebKitGTK 2.54 (Debian 13), through the real bridge:
//! `examples/devmcp_e2e.rs` (isolated world, capture, screenshots, trusted
//! clicks and non-ASCII typing, CSP), `devtools_feed_e2e`, `saved_tests_e2e`,
//! `collections_e2e`, `test_runs_e2e` and `engine_e2e` (performance, hard
//! reload, clearing site data, keychain credentials, ▶ Play). See
//! `docs/Astral_Tests.md` («Verificación en Linux»).
//!
//! ## Not here
//!
//! * **Video** of test runs stays the animated PNG (`video.rs` is macOS-only).
//!
//! Panels are placed, sized and parked off-screen by `crate::linux_panels`
//! (Tauri alone packs Linux child webviews into the window's `GtkBox`).

// Product names (WebKitGTK, WebKit, GTK) are prose here.
#![allow(clippy::doc_markdown)]

use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::{c_char, c_void, CString};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use gtk::gdk;
use javascriptcore::ValueExt as _;
use gtk::glib::translate::{from_glib_full, FromGlibPtrNone, ToGlibPtr};
use gtk::glib::{self, ToVariant as _};
use gtk::prelude::*;
use webkit2gtk::{
    SnapshotOptions, SnapshotRegion, UserContentInjectedFrames, UserContentManager, UserContentManagerExt, UserScript,
    UserScriptInjectionTime, WebView, WebViewExt, WebsiteData, WebsiteDataManagerExt, WebsiteDataManagerExtManual,
    WebsiteDataTypes,
};

use super::{History, World};
use crate::commands::browser_site_data::{record_matches, SiteDataKind};
use astral_mcp::input::{gdk_key, GdkKey, Modifiers, NativeInput, NativeReport};
use astral_mcp::scripts::ISOLATED_WORLD;

type Reply<T> = Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<T, String>>>>>;

fn reply<T>(r: &Reply<T>, v: Result<T, String>) {
    if let Some(tx) = r.lock().ok().and_then(|mut g| g.take()) {
        let _ = tx.send(v);
    }
}

/// Run `f` with the `WebKitWebView` on the GTK main thread; await what it
/// sends.
async fn on_webview<T: Send + 'static>(
    webview: &tauri::Webview,
    timeout: Duration,
    f: impl FnOnce(&WebView, Reply<T>) + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx: Reply<T> = Arc::new(Mutex::new(Some(tx)));
    let tx_for_main = Arc::clone(&tx);
    webview
        .with_webview(move |platform| {
            if !gtk::is_initialized_main_thread() {
                reply(&tx_for_main, Err("not on the GTK main thread".into()));
                return;
            }
            f(&platform.inner(), tx_for_main);
        })
        .map_err(|e| format!("could not reach the tab: {e}"))?;
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(v)) => v,
        Ok(Err(_)) => Err("the tab went away".into()),
        Err(_) => Err(format!("the page did not answer within {} s", timeout.as_secs())),
    }
}

fn fire_and_forget(webview: &tauri::Webview, f: impl FnOnce(&WebView) + Send + 'static) -> Result<(), String> {
    webview
        .with_webview(move |platform| {
            if gtk::is_initialized_main_thread() {
                f(&platform.inner());
            } else {
                tracing::warn!("devmcp: the GTK main thread is not initialised; the request was dropped");
            }
        })
        .map_err(|e| e.to_string())
}

fn world_name(w: World) -> Option<&'static str> {
    match w {
        World::Page => None,
        World::Isolated => Some(ISOLATED_WORLD),
        World::Passwords => Some(super::PASSWORDS_WORLD),
    }
}

// ── call_async_javascript_function (WebKitGTK 2.40, resolved at run time) ────

type AsyncReady = unsafe extern "C" fn(*mut glib::gobject_ffi::GObject, *mut gtk::gio::ffi::GAsyncResult, glib::ffi::gpointer);

/// `webkit_web_view_call_async_javascript_function`.
type CallFn = unsafe extern "C" fn(
    *mut webkit2gtk::ffi::WebKitWebView,
    *const c_char,
    isize,
    *mut glib::ffi::GVariant,
    *const c_char,
    *const c_char,
    *mut gtk::gio::ffi::GCancellable,
    Option<AsyncReady>,
    glib::ffi::gpointer,
);

/// `webkit_web_view_call_async_javascript_function_finish`.
type FinishFn = unsafe extern "C" fn(
    *mut webkit2gtk::ffi::WebKitWebView,
    *mut gtk::gio::ffi::GAsyncResult,
    *mut *mut glib::ffi::GError,
) -> *mut javascriptcore_rs_sys::JSCValue;

const NEEDS_2_40: &str = "Developer mode needs WebKitGTK 2.40 or later (webkit_web_view_call_async_javascript_function); update the system's libwebkit2gtk-4.1 package";

fn async_js() -> Option<(CallFn, FinishFn)> {
    static FNS: OnceLock<Option<(usize, usize)>> = OnceLock::new();
    let (call, finish) = (*FNS.get_or_init(|| {
        // SAFETY: `dlsym` with `RTLD_DEFAULT` and NUL-terminated names only
        // looks symbols up in the libraries already loaded (libwebkit2gtk is,
        // through wry); a null result means "not there" and is handled.
        unsafe {
            let call = libc::dlsym(libc::RTLD_DEFAULT, c"webkit_web_view_call_async_javascript_function".as_ptr());
            let finish = libc::dlsym(libc::RTLD_DEFAULT, c"webkit_web_view_call_async_javascript_function_finish".as_ptr());
            (!call.is_null() && !finish.is_null()).then_some((call as usize, finish as usize))
        }
    }))?;
    // SAFETY: both addresses are the WebKitGTK functions of those exact names,
    // whose C signatures (WebKitGTK 2.40 `WebKitWebView.h`) are `CallFn` and
    // `FinishFn`; a function pointer and a data pointer have the same size and
    // representation on every target Linux runs on.
    unsafe { Some((std::mem::transmute::<usize, CallFn>(call), std::mem::transmute::<usize, FinishFn>(finish))) }
}

/// Is the WebKitGTK this process loaded new enough for Developer mode?
#[must_use]
pub fn supported_at_runtime() -> bool {
    async_js().is_some()
}

unsafe extern "C" fn call_js_done(source: *mut glib::gobject_ffi::GObject, res: *mut gtk::gio::ffi::GAsyncResult, data: glib::ffi::gpointer) {
    // SAFETY: `data` is the `Box<Reply<…>>` leaked by `call_js` for exactly
    // this callback, which GIO invokes once.
    let tx: Box<Reply<Option<String>>> = unsafe { Box::from_raw(data.cast()) };
    let Some((_, finish)) = async_js() else {
        reply(&tx, Err(NEEDS_2_40.into()));
        return;
    };
    let mut err: *mut glib::ffi::GError = std::ptr::null_mut();
    // SAFETY: `source` is the web view the call was started on and `res`
    // the result GIO handed us; `finish` is called once, as documented.
    let value = unsafe { finish(source.cast(), res, &raw mut err) };
    if !err.is_null() {
        // SAFETY: a GError we own (transfer full), freed by the wrapper.
        let e: glib::Error = unsafe { from_glib_full(err) };
        reply(&tx, Err(e.message().chars().take(500).collect()));
        return;
    }
    if value.is_null() {
        reply(&tx, Ok(None));
        return;
    }
    // SAFETY: a JSCValue we own (transfer full), released by the wrapper.
    let value: javascriptcore::Value = unsafe { from_glib_full(value) };
    reply(&tx, Ok(value.is_string().then(|| value.to_str().to_string())));
}

async fn call_js(
    webview: &tauri::Webview,
    w: World,
    body: String,
    args: Vec<(&'static str, String)>,
    timeout: Duration,
) -> Result<Option<String>, String> {
    let Some((call, _)) = async_js() else { return Err(NEEDS_2_40.into()) };
    on_webview(webview, timeout, move |wv, tx| {
        let dict = glib::VariantDict::new(None);
        for (k, v) in &args {
            dict.insert_value(k, &v.to_variant());
        }
        let arguments = dict.end();
        let Ok(body_c) = CString::new(body) else {
            reply(&tx, Err("the script contains a NUL character".into()));
            return;
        };
        let world = world_name(w).map(|n| CString::new(n).unwrap_or_default());
        let data = Box::into_raw(Box::new(tx)).cast::<c_void>();
        // SAFETY: GTK main thread (inside `with_webview`); the view is alive
        // for the call; every string is NUL-terminated and outlives the call
        // (WebKit copies them); `arguments` is an `a{sv}` of strings, which
        // the function documents as becoming local variables of the body;
        // `data` is reclaimed exactly once, by `call_js_done`.
        unsafe {
            call(
                wv.to_glib_none().0,
                body_c.as_ptr(),
                -1,
                arguments.to_glib_none().0,
                world.as_ref().map_or(std::ptr::null(), |c| c.as_ptr()),
                std::ptr::null(),
                std::ptr::null_mut(),
                Some(call_js_done),
                data,
            );
        }
    })
    .await
}

// ── User scripts ─────────────────────────────────────────────────────────────

/// Our scripts in one content manager, and the manager (weakly).
type Installed = (glib::WeakRef<UserContentManager>, Vec<UserScript>);

thread_local! {
    /// Our scripts per content manager (main thread only, where every
    /// `with_webview` closure runs). Keyed by the manager's address; the weak
    /// reference drops entries of managers that went away.
    static OURS: RefCell<HashMap<usize, Installed>> = RefCell::new(HashMap::new());
}

fn strip_ours(ucm: &UserContentManager) {
    let key = ucm.as_ptr() as usize;
    OURS.with_borrow_mut(|m| {
        m.retain(|_, (weak, _)| weak.upgrade().is_some());
        if let Some((_, scripts)) = m.remove(&key) {
            for s in &scripts {
                ucm.remove_script(s);
            }
        }
    });
}

fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
    let (capture, agent) = (capture.to_owned(), agent.to_owned());
    fire_and_forget(webview, move |wv| {
        let Some(ucm) = wv.user_content_manager() else {
            tracing::warn!("devmcp: the tab has no user content manager; scripts not installed");
            return;
        };
        strip_ours(&ucm);
        let page = UserScript::new(&capture, UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, &[], &[]);
        let isolated = UserScript::for_world(&agent, UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, ISOLATED_WORLD, &[], &[]);
        ucm.add_script(&page);
        ucm.add_script(&isolated);
        OURS.with_borrow_mut(|m| {
            m.insert(ucm.as_ptr() as usize, (ucm.downgrade(), vec![page, isolated]));
        });
    })
}

fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
    fire_and_forget(webview, |wv| {
        if let Some(ucm) = wv.user_content_manager() {
            strip_ours(&ucm);
        }
    })
}

// ── Page state, history ──────────────────────────────────────────────────────

async fn title(webview: &tauri::Webview) -> Result<String, String> {
    on_webview(webview, Duration::from_secs(2), |wv, tx| reply(&tx, Ok(wv.title().map(|t| t.to_string()).unwrap_or_default()))).await
}

async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
    on_webview(webview, Duration::from_secs(2), move |wv, tx| {
        let r = match h {
            History::Back if wv.can_go_back() => {
                wv.go_back();
                Ok(())
            }
            History::Forward if wv.can_go_forward() => {
                wv.go_forward();
                Ok(())
            }
            History::Reload if wv.uri().is_some() => {
                wv.reload();
                Ok(())
            }
            _ => Err("there is no page to go to".to_owned()),
        };
        reply(&tx, r);
    })
    .await
}

async fn page_state(webview: &tauri::Webview) -> Result<(String, bool), String> {
    on_webview(webview, Duration::from_secs(2), |wv, tx| {
        reply(&tx, Ok((wv.uri().map(|u| u.to_string()).unwrap_or_default(), wv.is_loading())));
    })
    .await
}

async fn hard_reload(webview: &tauri::Webview) -> Result<(), String> {
    on_webview(webview, Duration::from_secs(3), |wv, tx| {
        if wv.uri().is_none() {
            reply(&tx, Err("there is no page to reload".into()));
            return;
        }
        wv.reload_bypass_cache();
        reply(&tx, Ok(()));
    })
    .await
}

// ── Snapshot ─────────────────────────────────────────────────────────────────

/// PNG of `surface`, cut to its top `height` pixels when given.
fn png_of(surface: &gtk::cairo::Surface, height: Option<i32>) -> Result<Vec<u8>, String> {
    let image = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| "the snapshot is not an image surface".to_owned())?;
    let image = match height {
        Some(h) if h > 0 && h < image.height() => {
            let cut = gtk::cairo::ImageSurface::create(gtk::cairo::Format::ARgb32, image.width(), h).map_err(|e| e.to_string())?;
            let cr = gtk::cairo::Context::new(&cut).map_err(|e| e.to_string())?;
            cr.set_source_surface(&image, 0.0, 0.0).map_err(|e| e.to_string())?;
            cr.paint().map_err(|e| e.to_string())?;
            drop(cr);
            cut
        }
        _ => image,
    };
    let mut png = Vec::new();
    image.write_to_png(&mut png).map_err(|e| format!("could not encode the screenshot as PNG: {e}"))?;
    Ok(png)
}

/// Surface pixels per CSS pixel, for the visible-area snapshot and the
/// full-document one alike: a CSS px is `zoom` widget px (`webkit_web_view_get_zoom_level`),
/// and the surface is `surface_w` px for a widget `widget_w` px wide (more than
/// 1:1 on a HiDPI display).
fn surface_px_per_css(zoom: f64, surface_w: f64, widget_w: f64) -> f64 {
    let zoom = if zoom.is_finite() && zoom > 0.0 { zoom } else { 1.0 };
    zoom * surface_w / widget_w.max(1.0)
}

async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
    on_webview(webview, Duration::from_secs(15), move |wv, tx| {
        let region = if full_height.is_some() { SnapshotRegion::FullDocument } else { SnapshotRegion::Visible };
        // CSS px → surface px: see `surface_px_per_css`, the one mapping the
        // region capture uses as well.
        let (zoom, widget_w) = (wv.zoom_level(), f64::from(wv.allocated_width().max(1)));
        wv.snapshot(region, SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |r| {
            let png = r.map_err(|e| format!("screenshot failed: {e}")).and_then(|surface| {
                let cut = match (full_height, gtk::cairo::ImageSurface::try_from(surface.clone())) {
                    (Some(h), Ok(img)) => {
                        let per_css = surface_px_per_css(zoom, f64::from(img.width()), widget_w);
                        // Rounded and clamped to the surface by `png_of`.
                        #[allow(clippy::cast_possible_truncation)]
                        Some((h * per_css).round().min(f64::from(i32::MAX)) as i32)
                    }
                    _ => None,
                };
                png_of(&surface, cut)
            });
            reply(&tx, png);
        });
    })
    .await
}

/// PNG of the `crop` box `(x, y, w, h)` of `surface` (surface px), drawn
/// into an image `out_w` x `out_h` px. A bigger output is an enlargement of
/// the surface's own pixels (WebKitGTK renders no finer than the display).
fn png_region(surface: &gtk::cairo::Surface, crop: (f64, f64, f64, f64), out_w: i32, out_h: i32) -> Result<Vec<u8>, String> {
    let image = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| "the snapshot is not an image surface".to_owned())?;
    let (cx, cy, cw, ch) = crop;
    if cw < 1.0 || ch < 1.0 || out_w < 1 || out_h < 1 {
        return Err("the region has no size".into());
    }
    let out = gtk::cairo::ImageSurface::create(gtk::cairo::Format::ARgb32, out_w, out_h).map_err(|e| e.to_string())?;
    let cr = gtk::cairo::Context::new(&out).map_err(|e| e.to_string())?;
    cr.scale(f64::from(out_w) / cw, f64::from(out_h) / ch);
    cr.set_source_surface(&image, -cx, -cy).map_err(|e| e.to_string())?;
    cr.paint().map_err(|e| e.to_string())?;
    drop(cr);
    let mut png = Vec::new();
    out.write_to_png(&mut png).map_err(|e| format!("could not encode the screenshot as PNG: {e}"))?;
    Ok(png)
}

/// A region of the visible viewport (CSS px) at `scale` output pixels per
/// CSS pixel. WebKitGTK snapshots the visible area or the whole document
/// from its top, so a region has to be inside the view; Astral's callers
/// scroll it there first.
async fn snapshot_region(webview: &tauri::Webview, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
    on_webview(webview, Duration::from_secs(15), move |wv, tx| {
        let (zoom, widget_w, widget_h) = (wv.zoom_level(), f64::from(wv.allocated_width().max(1)), f64::from(wv.allocated_height().max(1)));
        let (view_w, view_h) = (widget_w / zoom, widget_h / zoom);
        if region.x < -0.5 || region.y < -0.5 || region.x + region.w > view_w + 1.0 || region.y + region.h > view_h + 1.0 {
            reply(&tx, Err("on WebKitGTK a clip or selector must lie inside the tab's visible area: use a smaller region".into()));
            return;
        }
        wv.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |r| {
            let png = r.map_err(|e| format!("screenshot failed: {e}")).and_then(|surface| {
                let img = gtk::cairo::ImageSurface::try_from(surface.clone()).map_err(|_| "the snapshot is not an image surface".to_owned())?;
                let per_css = surface_px_per_css(zoom, f64::from(img.width()), widget_w);
                let crop = (region.x.max(0.0) * per_css, region.y.max(0.0) * per_css, region.w * per_css, region.h * per_css);
                #[allow(clippy::cast_possible_truncation)]
                let (out_w, out_h) = ((region.w * scale).round() as i32, (region.h * scale).round() as i32);
                png_region(&surface, crop, out_w, out_h)
            });
            reply(&tx, png);
        });
    })
    .await
}

// ── Site data ────────────────────────────────────────────────────────────────

/// The `WebKitWebsiteDataTypes` a kind covers.
fn data_types(kinds: &[SiteDataKind]) -> WebsiteDataTypes {
    let mut t = WebsiteDataTypes::empty();
    for k in kinds {
        t |= match k {
            SiteDataKind::Cookies => WebsiteDataTypes::COOKIES,
            SiteDataKind::LocalStorage => WebsiteDataTypes::LOCAL_STORAGE,
            SiteDataKind::SessionStorage => WebsiteDataTypes::SESSION_STORAGE,
            SiteDataKind::IndexedDb => WebsiteDataTypes::INDEXEDDB_DATABASES,
            SiteDataKind::Cache => {
                WebsiteDataTypes::DISK_CACHE
                    | WebsiteDataTypes::MEMORY_CACHE
                    | WebsiteDataTypes::OFFLINE_APPLICATION_CACHE
                    | WebsiteDataTypes::DOM_CACHE
            }
            SiteDataKind::ServiceWorkers => WebsiteDataTypes::SERVICE_WORKER_REGISTRATIONS,
            SiteDataKind::All => WebsiteDataTypes::ALL,
        };
    }
    t
}

/// Remove `kinds` for `host`'s records from the tab's own data manager. The
/// records are WebKit's, keyed by registrable domain exactly as on macOS
/// (`webkit_website_data_get_name`), so `record_matches` applies unchanged.
async fn clear_site_data(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
    on_webview(webview, Duration::from_secs(20), move |wv, tx| {
        // The view's own manager: a project tab has its own data directory
        // (its own `WebKitWebContext`), an ephemeral one an ephemeral manager.
        let Some(manager) = wv.website_data_manager() else {
            reply(&tx, Err("the tab has no website data manager".into()));
            return;
        };
        let types = data_types(&kinds);
        let for_remove = manager.clone();
        manager.fetch(types, None::<&gtk::gio::Cancellable>, move |r| {
            let records: Vec<WebsiteData> = match r {
                Ok(v) => v,
                Err(e) => {
                    reply(&tx, Err(format!("WebKit could not list the site data: {e}")));
                    return;
                }
            };
            let matching: Vec<WebsiteData> =
                records.into_iter().filter(|d| d.name().is_some_and(|n| record_matches(&host, n.as_str()))).collect();
            let names: Vec<String> = matching.iter().filter_map(|d| d.name().map(|n| n.to_string())).collect();
            if matching.is_empty() {
                reply(&tx, Ok(names));
                return;
            }
            let refs: Vec<&WebsiteData> = matching.iter().collect();
            let tx_done = Arc::clone(&tx);
            for_remove.remove(types, &refs, None::<&gtk::gio::Cancellable>, move |r| {
                reply(&tx_done, r.map(|()| names).map_err(|e| format!("WebKit could not remove the site data: {e}")));
            });
        });
    })
    .await
}

// ── Native input ─────────────────────────────────────────────────────────────

/// Milliseconds on GDK's clock, increasing, for event timestamps (WebKit's
/// click counter compares them against the double-click time).
fn now_ms() -> u32 {
    // Wraps after ~49 days, as X server timestamps do.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let ms = (glib::monotonic_time() / 1000) as u32;
    ms
}

fn gdk_state(m: Modifiers) -> gdk::ffi::GdkModifierType {
    let mut s = 0;
    if m.shift {
        s |= gdk::ffi::GDK_SHIFT_MASK;
    }
    if m.control {
        s |= gdk::ffi::GDK_CONTROL_MASK;
    }
    if m.option {
        s |= gdk::ffi::GDK_MOD1_MASK;
    }
    if m.command {
        s |= gdk::ffi::GDK_SUPER_MASK | gdk::ffi::GDK_META_MASK;
    }
    s
}

/// A pointer event at `(x, y)` in `window`'s coordinates.
fn pointer_event(ty: gdk::ffi::GdkEventType, window: &gdk::Window, device: Option<&gdk::Device>, x: f64, y: f64, time: u32) -> gdk::Event {
    let (_, ox, oy) = window.origin();
    // SAFETY: `gdk_event_new` returns a zeroed event of `ty`, whose union
    // member for button and motion types is the one written; the window is
    // referenced (`to_glib_full`) because `gdk_event_free` unrefs it; the
    // device is set through the API, which takes its own reference. The
    // event is owned (`from_glib_full`) and freed when dropped.
    unsafe {
        let ev = gdk::ffi::gdk_event_new(ty);
        let win: *mut gdk::ffi::GdkWindow = window.to_glib_full();
        if ty == gdk::ffi::GDK_MOTION_NOTIFY {
            let m = &mut (*ev).motion;
            (m.window, m.time, m.x, m.y, m.x_root, m.y_root) = (win, time, x, y, f64::from(ox) + x, f64::from(oy) + y);
        } else {
            let b = &mut (*ev).button;
            (b.window, b.time, b.x, b.y, b.x_root, b.y_root, b.button) = (win, time, x, y, f64::from(ox) + x, f64::from(oy) + y, 1);
            if ty == gdk::ffi::GDK_BUTTON_RELEASE {
                b.state = gdk::ffi::GDK_BUTTON1_MASK;
            }
        }
        if let Some(d) = device {
            gdk::ffi::gdk_event_set_device(ev, d.to_glib_none().0);
        }
        from_glib_full(ev)
    }
}

/// A key event for `keyval`, with the hardware key code of the keyboard
/// layout when the keysym has one (WebKit derives the DOM `code` from it).
fn key_event(
    ty: gdk::ffi::GdkEventType,
    window: &gdk::Window,
    device: Option<&gdk::Device>,
    keymap: Option<&gdk::Keymap>,
    keyval: u32,
    modifiers: Modifiers,
    time: u32,
) -> gdk::Event {
    let mut state = gdk_state(modifiers);
    let (mut hw, mut group) = (0u16, 0u8);
    if let Some(entry) = keymap.and_then(|k| k.entries_for_keyval(keyval).into_iter().next()) {
        hw = u16::try_from(entry.keycode()).unwrap_or(0);
        group = u8::try_from(entry.group()).unwrap_or(0);
        if entry.level() == 1 {
            state |= gdk::ffi::GDK_SHIFT_MASK;
        }
    }
    let text = char::from_u32(keyval_char(keyval)).filter(|c| !c.is_control()).map(String::from).unwrap_or_default();
    // SAFETY: as in `pointer_event`; `string` is `g_strdup`'d because
    // `gdk_event_free` frees it.
    unsafe {
        let ev = gdk::ffi::gdk_event_new(ty);
        let k = &mut (*ev).key;
        k.window = window.to_glib_full();
        k.time = time;
        k.state = state;
        k.keyval = keyval;
        k.hardware_keycode = hw;
        k.group = group;
        let c = CString::new(text).unwrap_or_default();
        k.length = i32::try_from(c.as_bytes().len()).unwrap_or(0);
        k.string = glib::ffi::g_strdup(c.as_ptr());
        if let Some(d) = device {
            gdk::ffi::gdk_event_set_device(ev, d.to_glib_none().0);
        }
        from_glib_full(ev)
    }
}

/// `gdk_keyval_to_unicode` for the keysyms `gdk_key` produces.
fn keyval_char(keyval: u32) -> u32 {
    if keyval & 0xff00_0000 == 0x0100_0000 {
        keyval & 0x00ff_ffff
    } else if keyval < 0x100 {
        keyval
    } else {
        0
    }
}

/// A rectangle in root-window logical pixels: x, y, width, height.
type Area = (f64, f64, f64, f64);

/// The inside of the tab's Tauri window, in logical pixels.
fn window_area(webview: &tauri::Webview) -> Option<Area> {
    let w = webview.window();
    let scale = w.scale_factor().ok().filter(|s| *s > 0.0).unwrap_or(1.0);
    let (p, s) = (w.inner_position().ok()?, w.inner_size().ok()?);
    Some((f64::from(p.x) / scale, f64::from(p.y) / scale, f64::from(s.width) / scale, f64::from(s.height) / scale))
}

/// What GTK knows about the view, for the native-input report (read on the
/// main thread, at delivery).
///
/// A panel lives in the pass-through `GtkFixed` of `crate::linux_panels`
/// (Tauri alone would leave it in the window's `GtkBox`), and wry's
/// `build_as_child` would give it an X11 child window whose GTK toplevel is
/// not Astral's. Either way the root-coordinate origin of the view's
/// `GdkWindow` is where it really is, so "on screen" is that rectangle
/// overlapping Astral's window (`window`, from Tauri), in a mapped,
/// non-minimised window. A panel hidden with `browser_tab_hide` is parked at
/// (-100000, -100000) and reported off-screen.
fn gtk_report(widget: &gtk::Widget, window: Option<Area>) -> NativeReport {
    let app_active = gtk::Window::list_toplevels().iter().filter_map(|w| w.downcast_ref::<gtk::Window>()).any(GtkWindowExt::is_active);
    let window_key = widget.toplevel().and_then(|t| t.downcast::<gtk::Window>().ok()).is_some_and(|t| t.is_active() || t.has_toplevel_focus())
        || app_active && widget.has_focus();
    let minimised = widget.toplevel().and_then(|t| t.window()).is_some_and(|w| w.state().intersects(gdk::WindowState::ICONIFIED | gdk::WindowState::WITHDRAWN));
    let (w, h) = (f64::from(widget.allocated_width()), f64::from(widget.allocated_height()));
    let origin = widget.window().map(|g| {
        let (_, x, y) = g.origin();
        (f64::from(x), f64::from(y))
    });
    let overlaps = match (origin, window) {
        (Some((x, y)), Some((ax, ay, aw, ah))) => x < ax + aw && x + w > ax && y < ay + ah && y + h > ay,
        // Without Tauri's window geometry, the parking offset alone.
        (Some((x, y)), None) => x > -50_000.0 && y > -50_000.0,
        (None, _) => false,
    };
    NativeReport { app_active, window_key, on_screen: widget.is_mapped() && !minimised && overlaps }
}

fn deliver(wv: &WebView, input: &NativeInput, area: Option<Area>) -> Result<NativeReport, String> {
    let widget: &gtk::Widget = wv.upcast_ref();
    let report = gtk_report(widget, area);
    let window = widget.window().ok_or("the tab's view is not realized (it has no GDK window)")?;
    let seat = widget.display().default_seat();
    match input {
        NativeInput::Click { x, y, count } => {
            let zoom = wv.zoom_level();
            let (w, h) = (f64::from(widget.allocated_width()), f64::from(widget.allocated_height()));
            let (vx, vy) = (x * zoom, y * zoom);
            if !(vx.is_finite() && vy.is_finite() && vx >= 0.0 && vy >= 0.0 && vx <= w && vy <= h) {
                return Err("the point to click is outside the tab's view".into());
            }
            let pointer = seat.as_ref().and_then(gdk::prelude::SeatExt::pointer);
            let t = now_ms();
            widget.event(&pointer_event(gdk::ffi::GDK_MOTION_NOTIFY, &window, pointer.as_ref(), vx, vy, t));
            for i in 0..u32::from(*count) {
                // Successive presses a millisecond apart at one point: WebKit's
                // click counter makes the second a double click.
                let t = t.wrapping_add(1 + 2 * i);
                widget.event(&pointer_event(gdk::ffi::GDK_BUTTON_PRESS, &window, pointer.as_ref(), vx, vy, t));
                widget.event(&pointer_event(gdk::ffi::GDK_BUTTON_RELEASE, &window, pointer.as_ref(), vx, vy, t.wrapping_add(1)));
            }
        }
        NativeInput::Keys(strokes) => {
            let keyboard = seat.as_ref().and_then(gdk::prelude::SeatExt::keyboard);
            let keymap = gdk::Keymap::for_display(&widget.display());
            for s in strokes {
                match gdk_key(s) {
                    GdkKey::Insert(text) => wv.execute_editing_command_with_argument("InsertText", &text),
                    GdkKey::Press { keyval, modifiers } => {
                        let t = now_ms();
                        for ty in [gdk::ffi::GDK_KEY_PRESS, gdk::ffi::GDK_KEY_RELEASE] {
                            widget.event(&key_event(ty, &window, keyboard.as_ref(), keymap.as_ref(), keyval, modifiers, t));
                        }
                    }
                }
            }
        }
    }
    Ok(report)
}

async fn native_input(webview: &tauri::Webview, input: NativeInput) -> Result<NativeReport, String> {
    let area = window_area(webview);
    on_webview(webview, Duration::from_secs(20), move |wv, tx| reply(&tx, deliver(wv, &input, area))).await
}

/// [`super::Engine`] on WebKitGTK.
pub struct Gtk;

impl super::Engine for Gtk {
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
        hard_reload(webview).await
    }

    async fn keep_active(_: &tauri::Webview, _: bool) -> Result<(), String> {
        // WebKitGTK has no inactive-scheduling policy. A hidden panel is
        // parked off-screen inside a mapped widget, so WebKit still treats it
        // as visible; nothing is done.
        Err("WebKitGTK has no setting to keep a hidden tab running; a parked panel is not throttled by Astral".into())
    }

    async fn clear_site_data(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
        clear_site_data(webview, host, kinds).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_kind_maps_to_webkit_data_types() {
        assert_eq!(data_types(&[SiteDataKind::All]), WebsiteDataTypes::ALL);
        for k in [
            SiteDataKind::Cookies,
            SiteDataKind::LocalStorage,
            SiteDataKind::SessionStorage,
            SiteDataKind::IndexedDb,
            SiteDataKind::Cache,
            SiteDataKind::ServiceWorkers,
        ] {
            assert!(!data_types(&[k]).is_empty(), "{k:?}");
        }
        let both = data_types(&[SiteDataKind::Cookies, SiteDataKind::LocalStorage]);
        assert!(both.contains(WebsiteDataTypes::COOKIES | WebsiteDataTypes::LOCAL_STORAGE));
        assert!(!both.contains(WebsiteDataTypes::DISK_CACHE));
    }

    #[test]
    fn keysyms_map_back_to_their_characters() {
        assert_eq!(keyval_char(u32::from('a')), u32::from('a'));
        assert_eq!(keyval_char(0xe9), 0xe9);
        assert_eq!(keyval_char(0x0100_65e5), 0x65e5);
        assert_eq!(keyval_char(0xff0d), 0, "Return has no text");
    }
}

#[cfg(test)]
mod mapping_tests {
    use super::surface_px_per_css;

    #[test]
    fn one_mapping_covers_zoom_and_density() {
        assert_eq!(surface_px_per_css(1.0, 1000.0, 1000.0), 1.0);
        assert_eq!(surface_px_per_css(1.5, 1000.0, 1000.0), 1.5, "150% zoom: a CSS px is 1.5 widget px");
        assert_eq!(surface_px_per_css(1.0, 2000.0, 1000.0), 2.0, "a 2x display");
        assert_eq!(surface_px_per_css(1.25, 2000.0, 1000.0), 2.5);
        assert_eq!(surface_px_per_css(0.0, 1000.0, 1000.0), 1.0, "a nonsense zoom counts as 1");
    }
}
