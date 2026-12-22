//! Does the page of an isolated tab window (agent window, detached page) sit
//! exactly below the chrome bar and fill to the bottom of the window content?
//!
//! ```text
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   target/debug/examples/tabwin_bounds_probe
//! ```
//!
//! macOS only: it reads the real `NSView` frames of the chrome and the page,
//! converted to window coordinates and measured from the top of the window
//! content (below the title bar), in logical px. The chrome height is set
//! through the real `tabwin_set_chrome_height` command, so the check does not
//! depend on the chrome HTML. One line per check; exits 1 on the first failure.

#[cfg(not(target_os = "macos"))]
fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    println!("SKIP tabwin_bounds_probe is macOS only");
}

#[cfg(target_os = "macos")]
mod mac {
    use std::time::Duration;

    use astral_desktop::tabwin;
    use astral_mcp::server::OpenTabRequest;
    use objc2::rc::Retained;
    use objc2_app_kit::NSView;
    use tauri::{AppHandle, LogicalSize, Manager};

    const TOLERANCE: f64 = 1.5;

    /// (top, height, left, width) of a webview inside its window content, measured from the content top.
    #[derive(Debug, Clone, Copy)]
    pub struct Rect {
        top: f64,
        h: f64,
        w: f64,
        content_h: f64,
        content_w: f64,
        frame_h: f64,
    }

    fn native_rect(app: &AppHandle, wv_label: &str) -> Rect {
        let wv = app.get_webview(wv_label).unwrap_or_else(|| panic!("webview {wv_label}"));
        let (tx, rx) = std::sync::mpsc::channel();
        wv.with_webview(move |p| {
            // SAFETY: `inner()` is the WKWebView pointer wry created, valid on the main thread, where this runs.
            let view: Retained<NSView> = unsafe { Retained::retain(p.inner().cast::<NSView>()) }.expect("view");
            let win = view.window().expect("window");
            let content = win.contentView().expect("content view");
            let in_window = view.convertRect_toView(view.bounds(), None);
            // The visible content area: below the title bar, whatever the title bar style.
            let content_in_window = win.contentLayoutRect();
            let _ = &content;
            let r = Rect {
                top: (content_in_window.origin.y + content_in_window.size.height) - (in_window.origin.y + in_window.size.height),
                h: in_window.size.height,
                w: in_window.size.width,
                content_h: content_in_window.size.height,
                content_w: content_in_window.size.width,
                frame_h: win.frame().size.height,
            };
            let _ = tx.send(r);
        })
        .expect("with_webview");
        rx.recv_timeout(Duration::from_secs(5)).expect("native rect")
    }

    fn check(name: &str, ok: bool, detail: &str) {
        println!("{} {name}: {detail}", if ok { "PASS" } else { "FAIL" });
        if !ok {
            std::process::exit(1);
        }
    }

    fn verify(app: &AppHandle, step: &str, window: &str, page: &str, chrome_h: f64) {
        let c = native_rect(app, window);
        let p = native_rect(app, page);
        println!(
            "INFO {step}: window frame h={:.0} content={:.0}x{:.0} | chrome top={:.1} h={:.1} bottom={:.1} | page top={:.1} h={:.1} bottom={:.1} w={:.0} | rust chrome={chrome_h}",
            c.frame_h, c.content_w, c.content_h, c.top, c.h, c.top + c.h, p.top, p.h, p.top + p.h, p.w
        );
        check(&format!("{step}: page top == chrome height"), (p.top - chrome_h).abs() <= TOLERANCE, &format!("{:.1} vs {chrome_h}", p.top));
        check(&format!("{step}: page bottom == window content bottom"), (p.top + p.h - p.content_h).abs() <= TOLERANCE, &format!("{:.1} vs {:.1}", p.top + p.h, p.content_h));
        check(&format!("{step}: page fills the content width"), (p.w - p.content_w).abs() <= TOLERANCE, &format!("{:.1} vs {:.1}", p.w, p.content_w));
    }

    async fn settle() {
        tokio::time::sleep(Duration::from_millis(900)).await;
    }

    pub async fn scenario(app: AppHandle) {
        let url: url::Url = "about:blank".parse().expect("url");
        let req = OpenTabRequest { client: Some("probe".into()), ..OpenTabRequest::default() };
        let label = tabwin::open_routed(&app, &req, true, "probe-agent", &url, false)
            .await
            .expect("open_routed")
            .expect("an agent window");
        settle().await;
        let page = "astral-tab-probe-agent";
        verify(&app, "agent default chrome", &label, page, 84.0);
        for h in [120.0, 48.0] {
            let chrome = app.get_webview(&label).expect("chrome webview");
            tabwin::tabwin_set_chrome_height(chrome, app.clone(), h).expect("set chrome height");
            settle().await;
            verify(&app, &format!("agent chrome {h}"), &label, page, h);
        }
        let win = app.get_window(&label).expect("agent window");
        win.set_size(LogicalSize::new(1100.0, 760.0)).expect("resize");
        settle().await;
        verify(&app, "agent after resize", &label, page, 48.0);

        // A detached page.
        let main_page = "probe-main";
        astral_desktop::commands::browser::browser_tab_open(app.clone(), main_page.into(), Some("about:blank".into()), 300.0, 120.0, 500.0, 400.0, None)
            .await
            .expect("open main tab");
        let dl = tabwin::detach(&app, main_page).await.expect("detach");
        settle().await;
        verify(&app, "detached default chrome", &dl, "astral-tab-probe-main", 48.0);
        let chrome = app.get_webview(&dl).expect("chrome webview");
        tabwin::tabwin_set_chrome_height(chrome, app.clone(), 80.0).expect("set chrome height");
        settle().await;
        verify(&app, "detached chrome 80", &dl, "astral-tab-probe-main", 80.0);
        std::process::exit(0);
    }

}

#[cfg(target_os = "macos")]
fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    tauri::Builder::default()
        .setup(|app| {
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(3)).await;
                mac::scenario(h).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(std::time::Duration::from_secs(90)).await;
                println!("FAIL timeout");
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the probe");
}
