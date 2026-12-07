//! #28: does a panel's Web Inspector survive reloads, and leave the panel's
//! frame alone? Run by hand (macOS, needs a window server and any local page):
//!
//! ```text
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev PROBE_URL=http://127.0.0.1:4555/ \
//!   cargo run -p astral-desktop --example devtools_reload_probe
//! ```
//!
//! Opens a panel through the real `browser_tab_open`, opens its inspector
//! through `browser_tab_toggle_devtools`, then reloads it the two ways the UI
//! does (`browser_tab_navigate` to the same URL, `browser_tab_hard_reload`),
//! moves, hides and shows it. After each step: is the inspector open, and is
//! the panel where Astral put it? Prints one line per check; exits 1 on the
//! first failure.

use std::time::Duration;

use astral_desktop::commands::{browser, browser_site_data};
use tauri::Manager;

const TAB: &str = "panel-probe";
const BOUNDS: (f64, f64, f64, f64) = (50.0, 80.0, 900.0, 600.0);

fn check(app: &tauri::AppHandle, step: &str, expect_at: Option<(f64, f64)>) {
    let wv = app.get_webview(&format!("astral-tab-{TAB}")).expect("panel webview");
    let open = wv.is_devtools_open();
    let b = wv.bounds().ok().map(|b| {
        let p = b.position.to_logical::<f64>(1.0);
        let s = b.size.to_logical::<f64>(1.0);
        (p.x, p.y, s.width, s.height)
    });
    let placed = expect_at.is_none_or(|(x, y)| b.is_some_and(|(bx, by, w, h)| bx == x && by == y && w == BOUNDS.2 && h == BOUNDS.3));
    let ok = open && placed;
    println!("{} {step}: inspector open={open} panel={b:?}", if ok { "PASS" } else { "FAIL" });
    if !ok {
        std::process::exit(1);
    }
}

async fn scenario(app: tauri::AppHandle) {
    let url = std::env::var("PROBE_URL").unwrap_or_else(|_| "http://127.0.0.1:4555/".into());
    let (x, y, w, h) = BOUNDS;
    browser::browser_tab_open(app.clone(), TAB.into(), Some(url.clone()), x, y, w, h, None).await.expect("open");
    tokio::time::sleep(Duration::from_secs(3)).await;
    browser::browser_tab_toggle_devtools(app.clone(), TAB.into()).await.expect("toggle");
    tokio::time::sleep(Duration::from_secs(3)).await;
    check(&app, "inspector opened, panel untouched", Some((x, y)));
    browser::browser_tab_navigate(app.clone(), TAB.into(), url).await.expect("navigate");
    tokio::time::sleep(Duration::from_secs(3)).await;
    check(&app, "after reload (navigate to the same URL)", Some((x, y)));
    browser_site_data::browser_tab_hard_reload(app.clone(), TAB.into()).await.expect("hard reload");
    tokio::time::sleep(Duration::from_secs(3)).await;
    check(&app, "after hard reload", Some((x, y)));
    browser::browser_tab_set_bounds(app.clone(), TAB.into(), x + 10.0, y, w, h, None).await.expect("bounds");
    tokio::time::sleep(Duration::from_secs(1)).await;
    check(&app, "after a move", Some((x + 10.0, y)));
    browser::browser_tab_hide(app.clone(), TAB.into()).await.expect("hide");
    tokio::time::sleep(Duration::from_secs(1)).await;
    browser::browser_tab_set_bounds(app.clone(), TAB.into(), x, y, w, h, None).await.expect("show");
    tokio::time::sleep(Duration::from_secs(1)).await;
    check(&app, "after hide and show", Some((x, y)));
    std::process::exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    tauri::Builder::default()
        .setup(|app| {
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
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
