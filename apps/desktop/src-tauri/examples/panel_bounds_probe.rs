//! Does a browser panel's native page sit exactly where the canvas asked, from
//! the first frame and after the window changes size?
//!
//! ```text
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   target/debug/examples/panel_bounds_probe
//! ```
//!
//! It opens a tab through the real `browser_tab_open` at a known rect, reads
//! the webview's frame back, resizes the window (as a restored window size or a
//! maximize does right after a relaunch) and reads it again. The canvas only
//! sends a frame when its own rect changes, so nothing may move the page behind
//! its back. One line per check; exits 1 on the first failure.

use std::time::Duration;

use astral_desktop::commands::{browser, streaming_app};
use tauri::{LogicalSize, Manager};

const WANT: (f64, f64, f64, f64) = (300.0, 120.0, 500.0, 400.0);
const TOLERANCE: f64 = 2.0;

fn check(app: &tauri::AppHandle, step: &str) {
    check_label(app, "astral-tab-probe-restored", step);
}

fn check_label(app: &tauri::AppHandle, label: &str, step: &str) {
    let wv = app.get_webview(label).expect("panel webview");
    let win = app.get_window("main").expect("main window");
    let scale = win.scale_factor().expect("scale");
    let b = wv.bounds().expect("bounds");
    let p = b.position.to_logical::<f64>(scale);
    let s = b.size.to_logical::<f64>(scale);
    let got = (p.x, p.y, s.width, s.height);
    let ok = (got.0 - WANT.0).abs() <= TOLERANCE
        && (got.1 - WANT.1).abs() <= TOLERANCE
        && (got.2 - WANT.2).abs() <= TOLERANCE
        && (got.3 - WANT.3).abs() <= TOLERANCE;
    println!("{} {step}: webview frame (x,y,w,h)={got:?} want={WANT:?} (+-{TOLERANCE})", if ok { "PASS" } else { "FAIL" });
    if !ok {
        std::process::exit(1);
    }
}

async fn scenario(app: tauri::AppHandle) {
    let (x, y, w, h) = WANT;
    browser::browser_tab_open(app.clone(), "probe-restored".into(), Some("about:blank".into()), x, y, w, h, None)
        .await
        .expect("open");
    check(&app, "1 immediately after creation");
    tokio::time::sleep(Duration::from_millis(800)).await;

    let win = app.get_window("main").expect("main window");
    win.set_size(LogicalSize::new(1500.0, 950.0)).expect("grow");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    check(&app, "2 after the window grew");
    win.set_size(LogicalSize::new(1000.0, 700.0)).expect("shrink");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    check(&app, "3 after the window shrank");

    // A mounted streaming service (#190) follows the same rule.
    let tab = streaming_app::streaming_app_mount(app.clone(), "netflix".into(), x + 40.0, y + 40.0, w, h)
        .await
        .expect("streaming mount");
    let label = format!("astral-tab-{tab}");
    let want_stream = (x + 40.0, y + 40.0, w, h);
    let stream_check = |step: &str| {
        let wv = app.get_webview(&label).expect("streaming webview");
        let win = app.get_window("main").expect("main window");
        let scale = win.scale_factor().expect("scale");
        let b = wv.bounds().expect("bounds");
        let p = b.position.to_logical::<f64>(scale);
        let s = b.size.to_logical::<f64>(scale);
        let got = (p.x, p.y, s.width, s.height);
        let ok = (got.0 - want_stream.0).abs() <= TOLERANCE
            && (got.1 - want_stream.1).abs() <= TOLERANCE
            && (got.2 - want_stream.2).abs() <= TOLERANCE
            && (got.3 - want_stream.3).abs() <= TOLERANCE;
        println!("{} {step}: frame={got:?} want={want_stream:?} (+-{TOLERANCE})", if ok { "PASS" } else { "FAIL" });
        if !ok {
            std::process::exit(1);
        }
    };
    stream_check("4 streaming, immediately after mount");
    win.set_size(LogicalSize::new(1500.0, 950.0)).expect("grow");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    stream_check("5 streaming, after the window grew");
    win.set_size(LogicalSize::new(1000.0, 700.0)).expect("shrink");
    tokio::time::sleep(Duration::from_millis(1200)).await;
    stream_check("6 streaming, after the window shrank");
    std::process::exit(0);
}

fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    tauri::Builder::default()
        .setup(|app| {
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(3)).await;
                scenario(h).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(60)).await;
                println!("FAIL timeout");
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the probe");
}
