//! A webview's current URL, read without ever reaching wry's `url_from_webview`.
//!
//! `tauri::Webview::url()` ends in wry's `url_from_webview`, which on macOS is
//! `webview.URL().unwrap()`: a `WKWebView` that has no URL yet (a freshly
//! created view that has not committed anything) or no longer has one panics
//! the main thread and takes the app down (#188). [`current_url`] asks WebKit
//! for the optional `URL` itself and turns "none" into `None`.
//!
//! macOS: the read runs inside `Webview::with_webview`, which executes the
//! closure on the main thread. When the caller is already on the main thread
//! tauri-runtime-wry runs it inline (so the result is ready and nothing waits
//! on the event loop); from any other thread the closure is queued and the
//! caller waits on a channel for a bounded time, so a stalled event loop gives
//! `None` instead of a hang. Other platforms keep `Webview::url()`, which
//! returns an error instead of panicking there (not verified on Windows).

use tauri::Url;

#[cfg(target_os = "macos")]
const MAIN_THREAD_WAIT: std::time::Duration = std::time::Duration::from_secs(2);

/// The URL the webview is showing, or `None` when it has none (yet).
pub fn current_url(webview: &tauri::Webview) -> Option<Url> {
    platform_url(webview).and_then(|raw| parse_url(Some(&raw)))
}

/// A webview's URL as a string, `""` when it has none: the shape the tab list uses.
pub fn current_url_string(webview: &tauri::Webview) -> String {
    current_url(webview).map(|u| u.to_string()).unwrap_or_default()
}

/// Turns what the platform reported into a URL: nothing, an empty string or
/// something that does not parse all mean "no URL".
fn parse_url(raw: Option<&str>) -> Option<Url> {
    let raw = raw?.trim();
    if raw.is_empty() {
        return None;
    }
    raw.parse().ok()
}

#[cfg(target_os = "macos")]
fn platform_url(webview: &tauri::Webview) -> Option<String> {
    use objc2_web_kit::WKWebView;
    let (tx, rx) = std::sync::mpsc::channel::<Option<String>>();
    webview
        .with_webview(move |platform| {
            let ptr = platform.inner();
            if ptr.is_null() {
                let _ = tx.send(None);
                return;
            }
            // SAFETY: `PlatformWebview::inner()` is the live `WKWebView` of
            // this webview, non-null (checked); this closure runs on the main
            // thread, where the property read is allowed, and the reference
            // does not outlive it.
            let wk: &WKWebView = unsafe { &*ptr.cast::<WKWebView>() };
            // SAFETY: main thread; `URL` is an optional property read of a live view.
            let url = unsafe { wk.URL() }.and_then(|u| u.absoluteString()).map(|s| s.to_string());
            let _ = tx.send(url);
        })
        .ok()?;
    // Inline on the main thread (the value is already there), queued elsewhere.
    rx.recv_timeout(MAIN_THREAD_WAIT).ok().flatten()
}

#[cfg(not(target_os = "macos"))]
fn platform_url(webview: &tauri::Webview) -> Option<String> {
    webview.url().ok().map(|u| u.to_string())
}

#[cfg(test)]
mod tests {
    use super::parse_url;

    #[test]
    fn no_url_is_none() {
        assert!(parse_url(None).is_none());
        assert!(parse_url(Some("")).is_none());
        assert!(parse_url(Some("  ")).is_none());
        assert!(parse_url(Some("not a url")).is_none());
    }

    #[test]
    fn a_url_parses() {
        let u = parse_url(Some("https://example.com/a?b=1")).expect("url");
        assert_eq!(u.host_str(), Some("example.com"));
        assert_eq!(parse_url(Some("about:blank")).expect("blank").scheme(), "about");
    }
}
