//! Takes the four real screenshots of the Astral desktop app that the social
//! carousel needs, unattended: the real shell (Solid frontend) and real tab
//! webviews in one process, driven from inside. macOS only.
//!
//! 1. `01-guardar.png`: DevLab's sign-in has just been submitted (a trusted
//!    native click, like a person's) and Astral asks "Save the password for
//!    ...?" with Save / Never for this site.
//! 2. `02-contrasenas.png`: Settings, Passwords, with that login saved.
//! 3. `03-developer.png`: Settings, Developer, "Connect your AI tool", the
//!    Claude Code row after the app's own "install the skill and subagent"
//!    button was pressed (the files go under the temporary `HOME`).
//! 4. `04-zoom.png`: `https://astrallab.dev` at 125 % with the zoom pill in the
//!    address bar, zoomed through the app's own `browser:zoom-shortcut` path.
//!
//! `STUDIO_CAPTURE_MODE=ui-audit` (`capture-astral.sh --audit`) takes a different
//! set instead: full-window shots of every main screen in the light and the dark
//! theme (the app's own theme button, no change of the OS appearance), written to
//! `<out>/<light|dark>/NN-<name>.png`. See `audit_scenario`.
//!
//! Content is demo-only: DevLab's seeded `demo@devlab.test` account (the
//! password `Demo1234!` is DevLab's public fixture value) and Astral's own site.
//!
//! Do not run this bare; `scripts/media/capture-astral.sh` sets up everything
//! the example needs and cleans up after it:
//!
//! * a temporary `HOME` (also `CFFIXED_USER_HOME`, so WebKit's data store of the
//!   main window stays in it too) and a short `ASTRAL_DEV_DIR`;
//! * DevLab on a free port (`STUDIO_CAPTURE_DEVLAB`);
//! * the Vite dev server of `apps/desktop` on a free port (`STUDIO_CAPTURE_UI`):
//!   the example points the main window's dev URL at it instead of 1420, which
//!   the owner's own dev app may be using;
//! * `astral-mcp` next to this executable (Developer mode looks for it there).
//!
//! The secret store is process memory (`keep_examples_offline`, debug builds)
//! and the password vault gets an in-memory keychain, so nothing reaches the
//! real keychain. Nothing here is a product change: the example only calls what
//! the app calls (events, DOM clicks in the shell, the engine's native input).
//!
//! Variables: `STUDIO_CAPTURE_LANG` (`es` or `en`, the app's UI language),
//! `STUDIO_CAPTURE_OUT` (output directory), `STUDIO_CAPTURE_UI`,
//! `STUDIO_CAPTURE_DEVLAB`. Prints one line per step; exits 1 on a failure.
//!
//! The window is raised (always on top, focused) because WebKit stops painting
//! a window that other apps cover, and a covered window captures stale pixels.
//! It is the example's window only, for about a minute.

use std::collections::HashSet;
use std::time::Duration;

use astral_desktop::devmcp::engine::{self, World};
use astral_desktop::passwords;
use astral_mcp::input::NativeInput;
use tauri::{Emitter as _, Manager as _};

/// Retina emulation (this Mac may be a 1x display): the shell webview is zoomed
/// by `density()` and so is every tab's page. The frontend lays out in CSS px
/// and tells Rust the bounds in those px, so the example registers its own
/// versions of three tab commands that scale by the density before calling the
/// product's code. The product is untouched.
fn density() -> f64 {
    static D: std::sync::OnceLock<f64> = std::sync::OnceLock::new();
    *D.get_or_init(|| std::env::var("STUDIO_CAPTURE_ZOOM").ok().and_then(|v| v.parse().ok()).filter(|z: &f64| (1.0..=3.0).contains(z)).unwrap_or(1.0))
}

/// Zoom of the shell while Settings is open: the sheet is a fixed 680 CSS px
/// wide, so a bigger zoom is what makes its text fill a slide (the sheet shrinks
/// to the narrower window).
fn settings_zoom() -> f64 {
    std::env::var("STUDIO_CAPTURE_SETTINGS_ZOOM").ok().and_then(|v| v.parse().ok()).filter(|z: &f64| (1.0..=4.0).contains(z)).unwrap_or_else(density)
}

/// The zoom factor each tab has as far as the app knows (what its pill shows).
fn app_zoom() -> &'static std::sync::Mutex<std::collections::HashMap<String, f64>> {
    static M: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, f64>>> = std::sync::OnceLock::new();
    M.get_or_init(Default::default)
}

fn apply_density(app: &tauri::AppHandle, tab_id: &str) {
    let f = app_zoom().lock().ok().and_then(|m| m.get(tab_id).copied()).unwrap_or(1.0);
    if let Some(wv) = app.get_webview(&format!("astral-tab-{tab_id}")) {
        let _ = wv.set_zoom((f * density()).clamp(0.25, 5.0));
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn browser_tab_open(
    app: tauri::AppHandle,
    tab_id: String,
    url: Option<String>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    profile: Option<astral_desktop::commands::browser_profile::ProfileRequest>,
) -> Result<(), String> {
    let d = density();
    astral_desktop::commands::browser::browser_tab_open(app.clone(), tab_id.clone(), url, x * d, y * d, w * d, h * d, profile).await?;
    apply_density(&app, &tab_id);
    Ok(())
}

#[tauri::command]
async fn browser_tab_set_bounds(app: tauri::AppHandle, tab_id: String, x: f64, y: f64, w: f64, h: f64) -> Result<(), String> {
    let d = density();
    astral_desktop::commands::browser::browser_tab_set_bounds(app, tab_id, x * d, y * d, w * d, h * d).await
}

#[tauri::command]
async fn browser_tab_set_zoom(app: tauri::AppHandle, tab_id: String, factor: f64) -> Result<f64, String> {
    if !factor.is_finite() {
        return Err("zoom factor must be a finite number".into());
    }
    let applied = (factor.clamp(0.25, 5.0) * 100.0).round() / 100.0;
    if let Ok(mut m) = app_zoom().lock() {
        m.insert(tab_id.clone(), applied);
    }
    apply_density(&app, &tab_id);
    Ok(applied)
}

/// Size of the browser panel in the shell's CSS px (the window is 800x500 of them at 2x).
const PANEL_W: f64 = 480.0;
const PANEL_H: f64 = 340.0;
const DEMO_USER: &str = "demo@devlab.test";
// DevLab's public fixture password (tools/devlab/server.mjs), not a secret.
const DEMO_PASSWORD: &str = "Demo1234!";

fn fail(msg: &str) -> ! {
    println!("FAIL {msg}");
    std::process::exit(1);
}

fn step(msg: &str) {
    println!("ok   {msg}");
}

async fn sleep(ms: u64) {
    tokio::time::sleep(Duration::from_millis(ms)).await;
}

/// The `NSWindow` number of the main window, for `screencapture -l`.
#[cfg(target_os = "macos")]
fn window_number(app: &tauri::AppHandle) -> isize {
    let (tx, rx) = std::sync::mpsc::channel();
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        let number = a.get_window("main").and_then(|w| w.ns_window().ok()).map(|ptr| {
            // SAFETY: `ns_window()` returns the `NSWindow` behind the main
            // window, non-null while the window exists (it does: it is held by
            // `a`), and `windowNumber` is a plain getter declared on `NSWindow`
            // returning `NSInteger` (`isize`). It runs on the main thread.
            unsafe { objc2::msg_send![&*ptr.cast::<objc2::runtime::AnyObject>(), windowNumber] }
        });
        let _ = tx.send(number.unwrap_or(0isize));
    });
    rx.recv().unwrap_or(0)
}

/// Elsewhere there is no `NSWindow`; `main` exits before any capture runs.
#[cfg(not(target_os = "macos"))]
fn window_number(_app: &tauri::AppHandle) -> isize {
    0
}

/// One window, no shadow, at the display's native resolution, even if covered.
fn shot(app: &tauri::AppHandle, path: &std::path::Path) {
    let number = window_number(app);
    if number == 0 {
        fail("no window number to capture");
    }
    let ok = std::process::Command::new("screencapture").args(["-x", "-o", "-l", &number.to_string()]).arg(path).status().is_ok_and(|s| s.success());
    if !ok || !path.is_file() {
        fail(&format!("screencapture did not write {}", path.display()));
    }
    step(&format!("captured {}", path.display()));
}


/// Pixel size of a PNG, from `sips`.
fn png_size(path: &std::path::Path) -> (f64, f64) {
    let out = std::process::Command::new("sips").args(["-g", "pixelWidth", "-g", "pixelHeight"]).arg(path).output().ok();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    let find = |key: &str| text.lines().find(|l| l.contains(key)).and_then(|l| l.rsplit(':').next()).and_then(|v| v.trim().parse::<f64>().ok());
    match (find("pixelWidth"), find("pixelHeight")) {
        (Some(w), Some(h)) => (w, h),
        _ => fail(&format!("cannot read the size of {}", path.display())),
    }
}

/// Take `full-<name>` (the whole window) and `<name>`: the part of it that
/// holds what the slide is about. `rect_js` returns "x,y,w,h" in the shell's CSS
/// px; the crop is padded and grown to between 4:3 and `max_aspect` inside the window.
async fn capture(app: &tauri::AppHandle, out: &std::path::Path, name: &str, rect_js: &str, d: f64, pad_css: f64, max_aspect: f64) {
    let full = out.join(format!("full-{name}"));
    shot(app, &full);
    let r = ui(app, rect_js).await;
    let v: Vec<f64> = r.split(',').filter_map(|p| p.parse().ok()).collect();
    if v.len() != 4 {
        fail(&format!("no crop rectangle for {name} (got {r:?})"));
    }
    let (iw, ih) = png_size(&full);
    let pad = pad_css * d;
    let (mut x, mut y, mut w, mut h) = (v[0] * d - pad, v[1] * d - pad, v[2] * d + 2.0 * pad, v[3] * d + 2.0 * pad);
    if w / h > max_aspect {
        let nh = w / max_aspect;
        y -= (nh - h) / 2.0;
        h = nh;
    } else if w / h < 4.0 / 3.0 {
        let nw = h * 4.0 / 3.0;
        x -= (nw - w) / 2.0;
        w = nw;
    }
    w = w.min(iw);
    h = h.min(ih);
    x = x.clamp(0.0, iw - w);
    y = y.clamp(0.0, ih - h);
    let ok = std::process::Command::new("sips")
        .args(["--cropToHeightWidth", &format!("{}", h.round()), &format!("{}", w.round()), "--cropOffset", &format!("{}", y.round()), &format!("{}", x.round())])
        .arg(&full)
        .arg("--out")
        .arg(out.join(name))
        .output()
        .is_ok_and(|o| o.status.success());
    if !ok {
        fail(&format!("sips could not crop {name}"));
    }
    step(&format!("cropped {name}: {}x{} at {},{} of {iw}x{ih}", w.round(), h.round(), x.round(), y.round()));
}


/// Run a script in the shell (the main webview's page world).
async fn ui(app: &tauri::AppHandle, body: &str) -> String {
    let Some(wv) = app.get_webview("main") else { fail("no main webview") };
    engine::call_js(&wv, World::Page, body.to_owned(), Vec::new(), Duration::from_secs(15)).await.unwrap_or_else(|e| fail(&format!("shell script: {e}"))).unwrap_or_default()
}

/// Run a script in a tab's page.
async fn page(wv: &tauri::Webview, body: &str) -> String {
    engine::call_js(wv, World::Page, body.to_owned(), Vec::new(), Duration::from_secs(15)).await.unwrap_or_else(|e| fail(&format!("page script: {e}"))).unwrap_or_default()
}

/// Poll `script` (in the shell) until it returns "1".
async fn wait_ui(app: &tauri::AppHandle, what: &str, script: &str, secs: u64) {
    for _ in 0..(secs * 5) {
        if ui(app, script).await == "1" {
            return;
        }
        sleep(200).await;
    }
    fail(&format!("timed out waiting for {what}"));
}

/// Wait for a tab webview that did not exist in `before`.
async fn new_tab(app: &tauri::AppHandle, before: &HashSet<String>) -> tauri::Webview {
    for _ in 0..100 {
        if let Some((_, w)) = app.webviews().into_iter().find(|(l, _)| l.starts_with("astral-tab-") && !before.contains(l)) {
            return w;
        }
        sleep(200).await;
    }
    if let Ok(dir) = std::env::var("STUDIO_CAPTURE_OUT") {
        shot(app, &std::path::Path::new(&dir).join("fail.png"));
    }
    fail("the tab webview never appeared");
}

/// Wait until the tab finished loading a URL ending with `suffix` (any URL when
/// it is empty) and `ready` returns "1" in the page.
async fn wait_page(wv: &tauri::Webview, suffix: &str, ready: &str, secs: u64) {
    for _ in 0..(secs * 5) {
        sleep(200).await;
        if let Ok((url, false)) = engine::page_state(wv).await {
            if url.ends_with(suffix) && page(wv, ready).await == "1" {
                return;
            }
        }
    }
    fail(&format!("the page ({suffix}) did not load"));
}

async fn set_shell_zoom(app: &tauri::AppHandle, z: f64) {
    if let Some(wv) = app.get_webview("main") {
        let _ = wv.set_zoom(z);
    }
    sleep(1500).await;
}

/// The URL pill of the top bar, as a person would use it.
async fn open_url(app: &tauri::AppHandle, url: &str) {
    let js = format!(
        "window.dispatchEvent(new CustomEvent('astral:open-url-bar')); await new Promise(r => setTimeout(r, 500)); \
         const i = document.querySelector('[data-tour=\"url\"] input'); if (!i) return 'no input'; \
         Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, {url:?}); \
         i.dispatchEvent(new Event('input', {{ bubbles: true }})); \
         i.dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Enter', bubbles: true }})); return 'sent'"
    );
    if ui(app, &js).await != "sent" {
        fail("the URL pill did not open");
    }
}

/// Resize the front browser panel by dragging its corner grip, as a person
/// would (mouse events in the shell), to `w` x `h` CSS px.
async fn resize_panel(app: &tauri::AppHandle, w: f64, h: f64) {
    let js = format!(
        "const grips = [...document.querySelectorAll('[title=\"Drag to resize\"], [title=\"Arrastra para redimensionar\"]')].filter((g) => g.style.cursor === 'se-resize' || getComputedStyle(g).cursor === 'se-resize'); \
         const g = grips[grips.length - 1]; if (!g) return ''; const panel = g.closest('.astral-floating-panel') || g.parentElement; const pr = panel.getBoundingClientRect(); \
         const r = g.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; \
         const ev = (type, cx, cy) => new MouseEvent(type, {{ bubbles: true, clientX: cx, clientY: cy, button: 0 }}); \
         g.dispatchEvent(ev('mousedown', x, y)); window.dispatchEvent(ev('mousemove', x + ({w} - pr.width), y + ({h} - pr.height))); \
         await new Promise((r) => setTimeout(r, 100)); window.dispatchEvent(ev('mouseup', x, y)); return '1'"
    );
    if ui(app, &js).await != "1" {
        fail("no resize grip on the browser panel");
    }
}

/// Press the button whose title is one of the two languages' strings.
async fn press_title(app: &tauri::AppHandle, pattern: &str) -> bool {
    let js = format!("const b = [...document.querySelectorAll('button')].find((b) => /^({pattern})$/.test(b.title)); if (b) {{ b.click(); return '1'; }} return '';");
    ui(app, &js).await == "1"
}

/// An in-memory stand-in for the OS keychain (the vault's secret backend).
#[derive(Default)]
struct MemKeychain(std::sync::Mutex<std::collections::HashMap<String, String>>);

impl passwords::SecretBackend for MemKeychain {
    fn set(&self, id: &str, value: &str) -> Result<(), String> {
        self.0.lock().map_err(|e| e.to_string())?.insert(id.into(), value.into());
        Ok(())
    }
    fn get(&self, id: &str) -> Result<Option<zeroize::Zeroizing<String>>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.get(id).cloned().map(zeroize::Zeroizing::new))
    }
    fn delete(&self, id: &str) -> Result<(), String> {
        self.0.lock().map_err(|e| e.to_string())?.remove(id);
        Ok(())
    }
}

/// Numbered full-window shots of one theme: `<dir>/NN-<name>.png`.
struct Audit {
    app: tauri::AppHandle,
    dir: std::path::PathBuf,
    n: u32,
}

impl Audit {
    async fn snap(&mut self, name: &str) {
        sleep(900).await;
        self.n += 1;
        shot(&self.app, &self.dir.join(format!("{:02}-{name}.png", self.n)));
    }
}

/// Force the app's theme with its own top-bar button (the theme is a signal in
/// the shell, not the OS appearance, so this does not depend on the system).
async fn audit_set_theme(app: &tauri::AppHandle, theme: &str) {
    let js = format!(
        "const want = {theme:?}; const cur = () => document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; \
         if (cur() !== want) {{ const b = document.querySelector('[data-tour=\"theme\"]'); if (!b) return ''; b.click(); await new Promise((r) => setTimeout(r, 400)); }} \
         return cur() === want ? '1' : ''"
    );
    if ui(app, &js).await != "1" {
        fail(&format!("could not switch the app to the {theme} theme"));
    }
}

/// Open a DevLab page as a browser panel and wait until it has loaded.
async fn audit_open_page(app: &tauri::AppHandle, url: &str, suffix: &str, w: f64, h: f64) {
    let before: HashSet<String> = app.webviews().into_keys().collect();
    open_url(app, url).await;
    sleep(1000).await;
    resize_panel(app, w, h).await;
    let tab = new_tab(app, &before).await;
    wait_page(&tab, suffix, "return document.readyState === 'complete' ? '1' : ''", 30).await;
    sleep(1000).await;
}

/// Scroll container of the open Settings sheet that is taller than its box.
const SHEET_SCROLLER: &str = "const sheet = document.querySelector('[data-settings-sheet]'); \
    const sc = sheet && [...sheet.querySelectorAll('div')].find((d) => ['auto', 'scroll'].includes(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 40);";

/// The UI audit: every main screen, once per theme, at the window's own size
/// (use `STUDIO_CAPTURE_ZOOM=1`, the script default in this mode).
async fn audit_scenario(app: tauri::AppHandle, devlab: String, out: std::path::PathBuf) -> ! {
    const TABS: [(&str, &str); 6] = [("general", "General"), ("services", "Servicios"), ("plugins", "Plugins"), ("keys", "Claves API"), ("passwords", "Contrase\u{f1}as"), ("developer", "Desarrollador")];
    for theme in ["light", "dark"] {
        let dir = out.join(theme);
        let _ = std::fs::remove_dir_all(&dir);
        if let Err(e) = std::fs::create_dir_all(&dir) {
            fail(&format!("cannot create {}: {e}", dir.display()));
        }
        let mut a = Audit { app: app.clone(), dir, n: 0 };
        let app = &a.app.clone();
        audit_set_theme(app, theme).await;
        step(&format!("audit: {theme} theme"));

        // The start page: the empty canvas, chat column visible.
        a.snap("start-page-chat").await;

        // A shell with two DevLab pages open and the chat column visible.
        audit_open_page(app, &format!("{devlab}/"), "/", 720.0, 460.0).await;
        audit_open_page(app, &format!("{devlab}/login"), "/login", 620.0, 420.0).await;
        a.snap("shell-chat-visible").await;

        // The chat column hidden.
        press_title(app, "Ocultar el chat|Hide chat").await;
        a.snap("shell-chat-hidden").await;
        press_title(app, "Abrir el chat|Open chat").await;
        sleep(800).await;

        // The workspace sidebar (open panels, bookmarks, notes), expanded and with its groups collapsed.
        if !press_title(app, "Mostrar los paneles abiertos|Show the open panels").await {
            fail("no workspace sidebar button");
        }
        sleep(900).await;
        a.snap("workspace-expanded").await;
        ui(app, "document.querySelectorAll('[data-workspace-section]').forEach((b) => { if (/^(Contraer|Collapse)/.test(b.title)) b.click(); }); return ''").await;
        a.snap("workspace-groups-collapsed").await;
        ui(app, "document.querySelectorAll('[data-workspace-section]').forEach((b) => { if (/^(Desplegar|Expand)/.test(b.title)) b.click(); }); return ''").await;
        sleep(400).await;
        press_title(app, "Ocultar la lista de paneles|Hide the panel list").await;
        sleep(600).await;

        // Every Settings section, from the top and then scrolled down page by page.
        for (id, label) in TABS {
            ui(app, &format!("window.dispatchEvent(new CustomEvent('astral:open-settings', {{ detail: {{ tab: {id:?} }} }})); return ''")).await;
            wait_ui(app, label, &format!("const b = [...document.querySelectorAll('[data-settings-sheet] [role=\"tab\"]')].find((b) => b.textContent.trim() === {label:?} && b.getAttribute('aria-selected') === 'true'); return b ? '1' : ''"), 20).await;
            sleep(2500).await;
            ui(app, &format!("{SHEET_SCROLLER} if (sc) sc.scrollTop = 0; return ''")).await;
            a.snap(&format!("settings-{id}")).await;
            for page_no in 0..6 {
                let more = ui(app, &format!("{SHEET_SCROLLER} if (!sc) return ''; if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) return ''; sc.scrollTop = Math.min(sc.scrollTop + sc.clientHeight * 0.85, sc.scrollHeight); return '1'")).await;
                if more != "1" {
                    break;
                }
                a.snap(&format!("settings-{id}-scrolled-{}", page_no + 1)).await;
            }
            ui(app, &format!("{SHEET_SCROLLER} if (sc) sc.scrollTop = 0; return ''")).await;
        }
        ui(app, "window.dispatchEvent(new CustomEvent('astral:close-settings')); return ''").await;
        sleep(800).await;

        // Back to an empty canvas for the next theme: close every panel from the sidebar.
        press_title(app, "Mostrar los paneles abiertos|Show the open panels").await;
        sleep(600).await;
        for _ in 0..10 {
            if ui(app, "const b = document.querySelector('[data-workspace-panel] button[title=\"Cerrar definitivamente\"], [data-workspace-panel] button[title=\"Close permanently\"]'); if (!b) return ''; b.click(); return '1'").await != "1" {
                break;
            }
            sleep(700).await;
        }
        press_title(app, "Ocultar la lista de paneles|Hide the panel list").await;
        sleep(800).await;
        step(&format!("audit: {theme} done, {} shots", a.n));
    }
    println!("PASS studio_capture ui-audit");
    std::process::exit(0);
}

async fn scenario(app: tauri::AppHandle, devlab: String, lang: String, out: std::path::PathBuf) {
    if let Err(e) = std::fs::create_dir_all(&out) {
        fail(&format!("cannot create {}: {e}", out.display()));
    }
    // The vault: a database in the temporary data directory, secrets in memory.
    let Some(data) = dirs::data_dir().map(|d| d.join("astral")) else { fail("no data directory") };
    if std::fs::create_dir_all(&data).is_err() {
        fail("cannot create the data directory");
    }
    let store = passwords::PasswordStore::open(&data.join("passwords.sqlite")).await.unwrap_or_else(|e| fail(&e.to_string()));
    if !passwords::install_vault(passwords::Vault::new(store, std::sync::Arc::new(MemKeychain::default()))) {
        fail("a vault already existed");
    }
    step("vault installed (in-memory keychain)");
    {
        use tauri::Listener as _;
        let a = app.clone();
        for event in ["browser:page-loading", "browser:page-loaded"] {
            let a = a.clone();
            app.listen_any(event, move |e| {
                if let Some(id) = serde_json::from_str::<serde_json::Value>(e.payload()).ok().and_then(|v| v["tab_id"].as_str().map(str::to_owned)) {
                    apply_density(&a, &id);
                }
            });
        }
    }

    sleep(2500).await;
    let Some(win) = app.get_window("main") else { fail("no main window") };
    let (ww, wh) = std::env::var("STUDIO_CAPTURE_WINDOW")
        .ok()
        .and_then(|v| v.split_once('x').and_then(|(a, b)| Some((a.parse::<f64>().ok()?, b.parse::<f64>().ok()?))))
        .unwrap_or((1600.0, 1000.0));
    let _ = win.set_size(tauri::LogicalSize::new(ww, wh));
    let _ = win.center();
    let _ = win.set_always_on_top(true);
    let _ = win.set_focus();

    // The app's own preferences, set the way its settings would: language,
    // no welcome dialog, tour, first-run panel or hint, and no restored session.
    let seed = format!(
        "Object.keys(localStorage).filter((k) => k.startsWith('astral:session:')).forEach((k) => localStorage.removeItem(k)); \
         localStorage.setItem('astral:voice-language', {lang:?}); localStorage.setItem('astral:welcome-hidden:v1', '1'); \
         localStorage.setItem('astral:tour:v1', '1'); localStorage.setItem('astral:first-run:v1', '1'); \
         localStorage.setItem('astral:examples-hint-dismissed', '1'); setTimeout(() => location.reload(), 50); return 'ok'"
    );
    ui(&app, &seed).await;
    sleep(2000).await;
    wait_ui(&app, "the shell after the reload", "return document.querySelector('[data-tour=\"url\"]') ? '1' : ''", 40).await;
    sleep(1500).await;
    let audit = std::env::var("STUDIO_CAPTURE_MODE").is_ok_and(|m| m == "ui-audit");
    if !audit && ui(&app, "return document.documentElement.getAttribute('data-theme') === 'light' || window.matchMedia('(prefers-color-scheme: light)').matches ? '1' : ''").await != "1" {
        fail("the app is not in the light theme (set the OS to light appearance)");
    }
    step(&format!("shell loaded, language {lang}{}", if audit { ", theme chosen per shot" } else { ", light theme" }));
    if density() > 1.0 {
        if let Some(wv) = app.get_webview("main") {
            let _ = wv.set_zoom(density());
        }
        sleep(1500).await;
    }
    if audit {
        audit_scenario(app, devlab, out).await;
    }
    // The chat column is not part of these shots.
    press_title(&app, "Ocultar el chat|Hide chat").await;

    // 1. Sign in to DevLab in a real tab and ask to save the password.
    let before: HashSet<String> = app.webviews().into_keys().collect();
    open_url(&app, &format!("{devlab}/login")).await;
    sleep(1000).await;
    resize_panel(&app, PANEL_W, PANEL_H).await;
    let tab = new_tab(&app, &before).await;
    wait_page(&tab, "/login", "return document.querySelector('#login-password') ? '1' : ''", 30).await;
    sleep(1000).await;
    let fill = format!("document.querySelector('#login-email').value = {DEMO_USER:?}; document.querySelector('#login-password').value = {DEMO_PASSWORD:?}; return ''");
    page(&tab, &fill).await;
    page(&tab, "document.querySelector('#login-submit').scrollIntoView({ block: 'center' }); return ''").await;
    sleep(500).await;
    let xy = page(&tab, "const r = document.querySelector('#login-submit').getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2)").await;
    let Some((x, y)) = xy.split_once(',').and_then(|(x, y)| Some((x.parse::<f64>().ok()?, y.parse::<f64>().ok()?))) else { fail("no position for the sign-in button") };
    if let Err(e) = engine::native_input(&tab, NativeInput::Click { x, y, count: 1 }).await {
        shot(&app, &out.join("fail.png"));
        fail(&format!("native click: {e} at {x},{y}"));
    }
    wait_page(&tab, "/account", "return '1'", 30).await;
    wait_ui(&app, "the save-password prompt", "return document.querySelector('[data-passwords-offer]') ? '1' : ''", 20).await;
    sleep(1500).await;
    capture(&app, &out, "01-guardar.png", "const o = document.querySelector('[data-passwords-offer]'); const p = o.closest('.astral-floating-panel').getBoundingClientRect(), r = o.getBoundingClientRect(); return [p.left, r.top - 44, p.width, p.bottom - r.top + 44].join(',')", density(), 4.0, 1.8).await;

    // 2. Save it, then show it in Settings.
    if ui(&app, "const b = document.querySelector('[data-passwords-offer-save]'); if (b) { b.click(); return '1'; } return ''").await != "1" {
        fail("no Save button in the prompt");
    }
    sleep(1500).await;
    set_shell_zoom(&app, settings_zoom()).await;
    ui(&app, "window.dispatchEvent(new CustomEvent('astral:open-settings', { detail: { tab: 'passwords' } })); return ''").await;
    wait_ui(&app, "the saved login in Settings", "return document.body.innerText.includes('demo@devlab.test') ? '1' : ''", 20).await;
    sleep(1500).await;
    ui(&app, "const h = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && /^127\\.0\\.0\\.1:\\d+$/.test(e.textContent.trim())); if (h) h.scrollIntoView({ block: 'center' }); return ''").await;
    sleep(800).await;
    let sheet_js = "return [0, 12, innerWidth, innerHeight - 12].join(',')";
    capture(&app, &out, "02-contrasenas.png", sheet_js, settings_zoom(), 0.0, 1.8).await;

    // 3. Developer: switch the mode on, install the skill and subagent.
    ui(&app, "window.dispatchEvent(new CustomEvent('astral:open-settings', { detail: { tab: 'developer' } })); return ''").await;
    wait_ui(&app, "the Developer tab", "return document.querySelector('[role=\"switch\"]') ? '1' : ''", 20).await;
    sleep(800).await;
    ui(&app, "const s = document.querySelector('[role=\"switch\"]'); if (s && s.getAttribute('aria-checked') !== 'true') s.click(); return ''").await;
    wait_ui(&app, "Claude Code's skill button", "return document.querySelector('[data-devmcp-skills-action]') ? '1' : ''", 30).await;
    ui(&app, "document.querySelector('[data-devmcp-skills-action]').click(); return ''").await;
    wait_ui(&app, "the skill installed line", "return document.querySelector('[data-devmcp-skills-installed]') ? '1' : ''", 30).await;
    ui(&app, "document.querySelector('[data-devmcp-skills]')?.scrollIntoView({ block: 'center' }); return ''").await;
    sleep(1500).await;
    capture(&app, &out, "03-developer.png", sheet_js, settings_zoom(), 0.0, 1.8).await;
    // Back to the default (mode off) so the next shot is the plain browser.
    ui(&app, "const s = document.querySelector('[role=\"switch\"]'); if (s && s.getAttribute('aria-checked') === 'true') s.click(); return ''").await;
    sleep(1000).await;

    set_shell_zoom(&app, density()).await;
    // 4. A public page, zoomed through the app's own zoom event. It opens in a
    // new panel over the DevLab one, which the expanded panel then covers.
    ui(&app, "window.dispatchEvent(new CustomEvent('astral:close-settings')); return ''").await;
    sleep(800).await;
    let before: HashSet<String> = app.webviews().into_keys().collect();
    open_url(&app, "https://astrallab.dev").await;
    sleep(1000).await;
    resize_panel(&app, PANEL_W, PANEL_H).await;
    let site = new_tab(&app, &before).await;
    wait_page(&site, "", "return document.readyState === 'complete' ? '1' : ''", 45).await;
    sleep(2500).await;
    for _ in 0..2 {
        if let Err(e) = app.emit("browser:zoom-shortcut", serde_json::json!({ "action": "in" })) {
            fail(&format!("zoom event: {e}"));
        }
        sleep(900).await;
    }
    wait_ui(&app, "the 125 % pill", "const p = document.querySelector('[data-zoom-pill]'); return p && p.textContent.trim() === '125%' ? '1' : ''", 20).await;
    sleep(2000).await;
    capture(&app, &out, "04-zoom.png", "const z = document.querySelector('[data-zoom-pill]'); const f = z.closest('.astral-floating-panel').getBoundingClientRect(), p = z.getBoundingClientRect(); return [f.left, p.top - 10, f.width, f.bottom - p.top + 10].join(',')", density(), 4.0, 1.8).await;
    println!("PASS studio_capture ({lang})");
    std::process::exit(0);
}

fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    // This example tests the default store itself (listed in tests/shipped_config.rs).
    astral_desktop::commands::browser_profile::examples_use_default_store();
    if !cfg!(target_os = "macos") {
        println!("studio_capture: macOS only; nothing to run here");
        return;
    }
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| fail(&format!("set {name} (run scripts/media/capture-astral.sh)")));
    let (ui_url, devlab, out) = (var("STUDIO_CAPTURE_UI"), var("STUDIO_CAPTURE_DEVLAB"), var("STUDIO_CAPTURE_OUT"));
    let lang = std::env::var("STUDIO_CAPTURE_LANG").unwrap_or_else(|_| "es".into());
    if lang != "es" && lang != "en" {
        fail("STUDIO_CAPTURE_LANG must be es or en");
    }
    let mut context = tauri::generate_context!();
    context.config_mut().build.dev_url = Some(ui_url.parse().unwrap_or_else(|e| fail(&format!("STUDIO_CAPTURE_UI: {e}"))));
    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            astral_desktop::pip::init(&handle);
            astral_desktop::devmcp::init(&handle);
            tauri::async_runtime::spawn(scenario(handle, devlab, lang, out.into()));
            tauri::async_runtime::spawn(async {
                sleep(300_000).await;
                fail("timeout");
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            astral_desktop::commands::ping::ping,
            browser_tab_open,
            astral_desktop::commands::browser::browser_tab_hide,
            astral_desktop::commands::browser::browser_tabs_hide_all,
            browser_tab_set_bounds,
            astral_desktop::commands::browser::browser_tab_navigate,
            astral_desktop::commands::browser::browser_tab_close,
            browser_tab_set_zoom,
            astral_desktop::commands::passwords::passwords_list,
            astral_desktop::commands::passwords::passwords_add,
            astral_desktop::commands::passwords::passwords_update,
            astral_desktop::commands::passwords::passwords_delete,
            astral_desktop::commands::passwords::passwords_tab_state,
            astral_desktop::commands::passwords::passwords_save_from_tab,
            astral_desktop::commands::passwords::passwords_fill_tab,
            astral_desktop::commands::passwords::passwords_pending_resolve,
            astral_desktop::commands::passwords::passwords_supported,
            astral_desktop::commands::passwords::passwords_never_list,
            astral_desktop::commands::passwords::passwords_never_remove,
            astral_desktop::commands::passwords::passwords_suggest_get,
            astral_desktop::commands::passwords::passwords_suggest_set,
            astral_desktop::commands::passwords::passwords_suggest_pick,
            astral_desktop::commands::passwords::passwords_suggest_close,
            astral_desktop::devmcp::devmcp_get_settings,
            astral_desktop::devmcp::devmcp_set_settings,
            astral_desktop::devmcp::devmcp_set_tab_shared,
            astral_desktop::devmcp::devmcp_disconnect,
            astral_desktop::devmcp::devmcp_status,
            astral_desktop::devmcp::clients::devmcp_client_targets,
            astral_desktop::devmcp::clients::devmcp_client_install,
            astral_desktop::devmcp::clients::devmcp_client_uninstall,
            astral_desktop::devmcp::clients::devmcp_client_install_skills,
        ])
        .run(context)
        .unwrap_or_else(|e| fail(&format!("error running the app: {e}")));
}
