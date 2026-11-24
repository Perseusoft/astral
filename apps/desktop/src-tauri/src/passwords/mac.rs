//! macOS capture: a user script in a content world of its own, and a
//! `WKScriptMessageHandler` registered on **that world only**
//! (`addScriptMessageHandler:contentWorld:name:`).
//!
//! A handler on the page world would be reachable from the site's own scripts
//! (`webkit.messageHandlers`); on a named world only code running in that
//! world can see or post to it, and the page's scripts do not. The handler
//! then checks, for every message, that it came from the main frame and that
//! the frame's security origin is the origin the webview is showing
//! ([`super::capture::accept_message`]).
//!
//! The script is not one of Developer mode's (it does not start with
//! `astral_mcp::scripts::SCRIPT_MARKER`), so `devmcp::engine::mac::strip_ours`
//! leaves it alone when it reinstalls its own: that function removes scripts
//! by source prefix and re-adds the rest, each with its content world.

// Framework names are prose here.
#![allow(clippy::doc_markdown)]

use objc2::rc::Retained;
use objc2::runtime::{NSObject, ProtocolObject};
use objc2::{define_class, msg_send, DeclaredClass, MainThreadMarker, MainThreadOnly};
use objc2_foundation::{NSObjectProtocol, NSString};
use objc2_web_kit::{
    WKContentWorld, WKScriptMessage, WKScriptMessageHandler, WKUserContentController, WKUserScript, WKUserScriptInjectionTime,
};
use zeroize::Zeroizing;

use super::capture;
use super::page::capture_source;

/// The content world the capture script and its handler live in, and where
/// every other password script runs too (`engine::World::Passwords`).
const WORLD: &str = crate::devmcp::engine::PASSWORDS_WORLD;
/// The handler's name in that world (`webkit.messageHandlers.<name>`).
const HANDLER: &str = "astralPasswords";
/// The focus script's handler (#116): one word per message, see
/// [`super::suggest::Signal`].
const FOCUS_HANDLER: &str = "astralPasswordsFocus";
/// A larger message is not a login form.
const MAX_MESSAGE_BYTES: usize = 16 * 1024;
/// A larger focus message is not one of the four words.
const MAX_FOCUS_MESSAGE_BYTES: usize = 16;

pub struct Ivars {
    tab_id: String,
    app: tauri::AppHandle,
    /// This instance is the focus handler, not the capture one.
    focus: bool,
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Ivars]
    #[name = "AstralPasswordsCaptureHandler"]
    pub struct CaptureHandler;

    unsafe impl NSObjectProtocol for CaptureHandler {}

    unsafe impl WKScriptMessageHandler for CaptureHandler {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn did_receive(this: &CaptureHandler, _controller: &WKUserContentController, msg: &WKScriptMessage) {
            this.receive(msg);
        }
    }
);

#[derive(serde::Deserialize)]
struct Message {
    u: String,
    p: String,
}

impl CaptureHandler {
    fn receive(&self, msg: &WKScriptMessage) {
        // SAFETY: plain property reads on a message WebKit is delivering to us
        // on the main thread; nothing is kept past this call except owned Rust
        // values copied out of it.
        let (body, is_main, frame_origin, shown_url) = unsafe {
            let Ok(body) = msg.body().downcast::<NSString>() else { return };
            let frame = msg.frameInfo();
            let so = frame.securityOrigin();
            let host = so.host().to_string();
            let host = if host.contains(':') && !host.starts_with('[') { format!("[{host}]") } else { host };
            let port = so.port();
            let origin = if port > 0 { format!("{}://{host}:{port}", so.protocol()) } else { format!("{}://{host}", so.protocol()) };
            let url = msg.webView().and_then(|w| w.URL()).and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
            (Zeroizing::new(body.to_string()), frame.isMainFrame(), origin, url)
        };
        let tab_id = &self.ivars().tab_id;
        if self.ivars().focus {
            if body.len() > MAX_FOCUS_MESSAGE_BYTES {
                return;
            }
            let Some(signal) = super::suggest::Signal::parse(&body) else { return };
            let Ok(origin) = capture::accept_message(is_main, &frame_origin, &shown_url) else { return };
            // In arrival order, before any async work: a blur or Escape that
            // arrives while a list is being prepared supersedes it.
            let generation = super::suggest::arrived(tab_id, signal);
            let (app, tab) = (self.ivars().app.clone(), tab_id.clone());
            tauri::async_runtime::spawn(async move {
                super::suggest::on_signal(&app, &tab, &origin, signal, generation).await;
            });
            return;
        }
        if body.len() > MAX_MESSAGE_BYTES {
            return;
        }
        let origin = match capture::accept_message(is_main, &frame_origin, &shown_url) {
            Ok(o) => o,
            Err(why) => {
                tracing::debug!(tab = %tab_id, "passwords: capture dropped: {why}");
                return;
            }
        };
        let Ok(m) = serde_json::from_str::<Message>(&body) else { return };
        let password = Zeroizing::new(m.p);
        let (app, tab) = (self.ivars().app.clone(), tab_id.clone());
        tauri::async_runtime::spawn(async move {
            if let Err(e) = capture::handle(&app, &tab, &origin, m.u, password).await {
                tracing::debug!(tab = %tab, "passwords: capture dropped: {e}");
            }
        });
    }

    fn create(mtm: MainThreadMarker, tab_id: String, app: tauri::AppHandle, focus: bool) -> Retained<Self> {
        let this = mtm.alloc::<Self>().set_ivars(Ivars { tab_id, app, focus });
        // SAFETY: `init` on an allocated, ivar-initialised NSObject subclass.
        unsafe { msg_send![super(this), init] }
    }
}

/// Install the capture in a tab: the user script (document start, main frame;
/// capture and focus) and its two handlers, all on the [`WORLD`] content world.
///
/// # Errors
///
/// When the webview cannot be reached.
pub fn install(webview: &tauri::Webview, tab_id: &str, app: tauri::AppHandle) -> Result<(), String> {
    let tab_id = tab_id.to_owned();
    let source = capture_source();
    webview
        .with_webview(move |platform| {
            let ptr = platform.inner();
            let Some(mtm) = MainThreadMarker::new() else { return };
            if ptr.is_null() {
                return;
            }
            // SAFETY: `PlatformWebview::inner()` is the live `WKWebView` of
            // this webview, non-null (checked), and this closure runs on the
            // main thread (checked); the reference does not outlive it.
            let wk: &objc2_web_kit::WKWebView = unsafe { &*ptr.cast::<objc2_web_kit::WKWebView>() };
            // SAFETY: main thread; fresh objects handed to the live controller,
            // which retains the handler and the script. The handler name is
            // registered once per webview (this runs once, at creation).
            unsafe {
                let world = WKContentWorld::worldWithName(&NSString::from_str(WORLD), mtm);
                let ucc = wk.configuration().userContentController();
                let handler = CaptureHandler::create(mtm, tab_id.clone(), app.clone(), false);
                ucc.addScriptMessageHandler_contentWorld_name(
                    ProtocolObject::from_ref(&*handler),
                    &world,
                    &NSString::from_str(HANDLER),
                );
                let focus = CaptureHandler::create(mtm, tab_id, app, true);
                ucc.addScriptMessageHandler_contentWorld_name(
                    ProtocolObject::from_ref(&*focus),
                    &world,
                    &NSString::from_str(FOCUS_HANDLER),
                );
                let script = WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                    mtm.alloc::<WKUserScript>(),
                    &NSString::from_str(&source),
                    WKUserScriptInjectionTime::AtDocumentStart,
                    true,
                    &world,
                );
                ucc.addUserScript(&script);
            }
        })
        .map_err(|e| e.to_string())
}
