//! Linux: can browser panels be placed, resized, hidden and shown again?
//! (`src/linux_panels.rs`.) Run under a display, with a scratch HOME:
//!
//! ```text
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev PANELS_PROBE_SHOTS=/tmp/shots \
//!   xvfb-run -a -s "-screen 0 1440x900x24" \
//!   cargo run -p astral-desktop --example linux_panels_probe
//! ```
//!
//! The main view and two panels (A red, B blue) load pages from a tiny local
//! server. Through the real commands (`browser_tab_open`,
//! `browser_tab_set_bounds`, `browser_tab_hide`) it moves and resizes A,
//! hides B, shows B again, and after each step compares the bounds asked for
//! with where GTK actually put each panel. With `PANELS_PROBE_SHOTS` set it
//! saves a screenshot of the X display per step (`ImageMagick`'s `import`), and
//! with `xdotool` installed it clicks the main view where hidden B was, to
//! show the panel layer lets input through (the main view turns green).
//! One line per check; exits 1 on the first failure. Elsewhere it does
//! nothing: macOS and Windows place panels natively.

#[cfg(target_os = "linux")]
mod probe {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::time::Duration;

    use astral_desktop::commands::browser;
    use tauri::Manager;

    type Rect = (f64, f64, f64, f64);
    const A0: Rect = (20.0, 60.0, 560.0, 380.0);
    const B0: Rect = (620.0, 60.0, 560.0, 380.0);
    const A1: Rect = (120.0, 470.0, 420.0, 260.0);

    fn page(title: &str, color: &str) -> String {
        format!(
            "<!doctype html><html><head><title>{title}</title></head>\
             <body style=\"margin:0;height:100vh;background:{color};color:#fff;font:bold 42px sans-serif;\
             display:flex;align-items:center;justify-content:center\">{title}\
             <script>addEventListener('click',()=>{{document.body.textContent='{title} GOT THE CLICK';\
             document.body.style.background='#6a1b9a';}});</script></body></html>"
        )
    }

    const MAIN: &str = "<!doctype html><html><head><title>main</title></head>\
        <body style=\"margin:0;height:100vh;background:#555;color:#fff;font:bold 28px sans-serif;padding:8px\">\
        MAIN VIEW (Astral UI stands here) <span id=s></span>\
        <script>addEventListener('click',e=>{document.body.style.background='#1a7f37';\
        document.getElementById('s').textContent='- clicked at '+e.clientX+','+e.clientY;});</script></body></html>";

    fn serve() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut buf = [0u8; 2048];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("/");
                let body = match path {
                    "/a" => page("PANEL A", "#c62828"),
                    "/b" => page("PANEL B", "#1565c0"),
                    _ => MAIN.to_owned(),
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        port
    }

    fn shot(step: &str) {
        let Ok(dir) = std::env::var("PANELS_PROBE_SHOTS") else { return };
        let _ = std::fs::create_dir_all(&dir);
        let path = format!("{dir}/{step}.png");
        match std::process::Command::new("import").args(["-window", "root", &path]).status() {
            Ok(s) if s.success() => println!("      screenshot: {path}"),
            other => println!("      (no screenshot: {other:?})"),
        }
    }

    async fn check(app: &tauri::AppHandle, step: &str, tab: &str, want: Rect) {
        let wv = app.get_webview(&format!("astral-tab-{tab}")).expect("panel webview");
        let asked = astral_desktop::linux_panels::bounds(wv.label());
        let actual = astral_desktop::linux_panels::actual_bounds(&wv).await;
        #[allow(clippy::cast_possible_truncation)]
        let want_i = (want.0 as i32, want.1 as i32, want.2 as i32, want.3 as i32);
        let ok = matches!(actual, Ok(Some(a)) if a == want_i);
        println!(
            "{} {step}: panel {tab} asked={:?} actual(x,y,w,h in window)={actual:?} want={want_i:?}",
            if ok { "PASS" } else { "FAIL" },
            asked.map(|b| (b.x, b.y, b.w, b.h))
        );
        if !ok {
            std::process::exit(1);
        }
    }

    async fn settle() {
        tokio::time::sleep(Duration::from_millis(1200)).await;
    }

    async fn scenario(app: tauri::AppHandle) {
        let port = serve();
        let base = format!("http://127.0.0.1:{port}");
        let main = app.get_webview("main").expect("main webview");
        main.navigate(format!("{base}/main").parse().expect("url")).expect("navigate main");
        settle().await;

        let open = |tab: &'static str, r: Rect| {
            let (app, url) = (app.clone(), format!("{base}/{tab}"));
            async move { browser::browser_tab_open(app, format!("probe-{tab}"), Some(url), r.0, r.1, r.2, r.3, None).await.expect("open") }
        };
        open("a", A0).await;
        open("b", B0).await;
        tokio::time::sleep(Duration::from_secs(3)).await;
        check(&app, "1 opened", "probe-a", A0).await;
        check(&app, "1 opened", "probe-b", B0).await;
        shot("1-opened");

        browser::browser_tab_set_bounds(app.clone(), "probe-a".into(), A1.0, A1.1, A1.2, A1.3, None).await.expect("bounds");
        settle().await;
        check(&app, "2 A moved and resized", "probe-a", A1).await;
        check(&app, "2 A moved and resized", "probe-b", B0).await;
        shot("2-a-moved-resized");

        browser::browser_tab_hide(app.clone(), "probe-b".into()).await.expect("hide");
        settle().await;
        check(&app, "3 B hidden (parked off-screen)", "probe-b", (-100_000.0, -100_000.0, B0.2, B0.3)).await;
        check(&app, "3 B hidden", "probe-a", A1).await;
        shot("3-b-hidden");

        // A real X click where B was: the panel layer must let it through to
        // the main view. The window sits at the screen's origin under Xvfb's
        // bare X server (no window manager), so window = screen coordinates.
        let clicked = std::process::Command::new("xdotool")
            .args(["mousemove", "900", "250", "click", "1"])
            .status()
            .is_ok_and(|s| s.success());
        if clicked {
            settle().await;
            println!("      clicked the main view at (900, 250) with xdotool");
            shot("4-main-clicked-through");
            // And one on panel A: it goes to the panel, not the main view.
            let _ = std::process::Command::new("xdotool").args(["mousemove", "330", "600", "click", "1"]).status();
            settle().await;
            let wv = app.get_webview("astral-tab-probe-a").expect("panel a");
            let text = astral_desktop::devmcp::engine::call_js(
                &wv,
                astral_desktop::devmcp::engine::World::Page,
                "return document.body.textContent".into(),
                vec![],
                Duration::from_secs(5),
            )
            .await;
            let ok = matches!(&text, Ok(Some(t)) if t.contains("GOT THE CLICK"));
            println!("{} 4b a real click on panel A reaches panel A: {text:?}", if ok { "PASS" } else { "FAIL" });
            if !ok {
                std::process::exit(1);
            }
            shot("4b-panel-a-clicked");
        } else {
            println!("      (xdotool not available: no click-through check)");
        }

        browser::browser_tab_set_bounds(app.clone(), "probe-b".into(), B0.0, B0.1, B0.2, B0.3, None).await.expect("show");
        settle().await;
        check(&app, "5 B shown again", "probe-b", B0).await;
        check(&app, "5 B shown again", "probe-a", A1).await;
        shot("5-b-shown-again");
        std::process::exit(0);
    }

    pub fn main() {
        tauri::Builder::default()
            .setup(|app| {
                let h = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    scenario(h).await;
                });
                tauri::async_runtime::spawn(async {
                    tokio::time::sleep(Duration::from_secs(90)).await;
                    println!("FAIL timeout");
                    std::process::exit(1);
                });
                Ok(())
            })
            .run(tauri::generate_context!())
            .expect("error running the probe");
    }
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    #[cfg(target_os = "linux")]
    probe::main();
    #[cfg(not(target_os = "linux"))]
    println!("linux_panels_probe: Linux only (macOS and Windows place panels natively)");
}
