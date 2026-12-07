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
//! A fifth mode records the day-2 film footage (the password-manager flow, one
//! continuous take) instead of taking screenshots: set `STUDIO_CAPTURE_VIDEO` to
//! the `.mov` to write (`scripts/media/capture-astral.sh --video dia2`). The
//! window is 1600x900 at density 1 and the region of the screen it covers is
//! recorded with `screencapture -v`. The flow is the app's own: typing, clicking
//! "Guardar", signing out, pressing the key in the address bar, opening
//! Settings, Passwords. When the terminal has Accessibility permission the
//! pointer and the keys are real HID events (`CGEventPost`), so the cursor and
//! the clicks show in the recording; without it the example says so and falls
//! back to the engine's native input (real, trusted key and click events inside
//! the webview, but no visible cursor).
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
    astral_desktop::commands::browser::browser_tab_set_bounds(app, tab_id, x * d, y * d, w * d, h * d, None).await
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
/// Length of the recording: the take (about 38 s, of which the first second or so is the recorder starting) plus slack; the page stays still after it.
const TAKE_SECS: u64 = 42;
const DEMO_USER: &str = "demo@devlab.test";
// DevLab's public fixture password (tools/devlab/server.mjs), not a secret.
const DEMO_PASSWORD: &str = "Demo1234!";

/// Process id of the running `screencapture` (0 when none), stopped on failure.
static RECORDER: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

fn fail(msg: &str) -> ! {
    println!("FAIL {msg}");
    let pid = RECORDER.load(std::sync::atomic::Ordering::Relaxed);
    if pid != 0 {
        let _ = std::process::Command::new("kill").args(["-INT", &pid.to_string()]).status();
    }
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

/// Real pointer and key events for the video take (macOS only; elsewhere every
/// call is a no-op and `trusted()` is false, so the example never uses them).
#[cfg(target_os = "macos")]
mod hid {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreate(source: *const c_void) -> *mut c_void;
        fn CGEventGetLocation(event: *const c_void) -> CGPoint;
        fn CGEventCreateMouseEvent(source: *const c_void, kind: u32, at: CGPoint, button: u32) -> *mut c_void;
        fn CGEventSetIntegerValueField(event: *mut c_void, field: u32, value: i64);
        fn CGEventCreateKeyboardEvent(source: *const c_void, key: u16, down: bool) -> *mut c_void;
        fn CGEventKeyboardSetUnicodeString(event: *mut c_void, len: usize, text: *const u16);
        fn CGEventPost(tap: u32, event: *mut c_void);
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(object: *const c_void);
    }

    const HID_TAP: u32 = 0; // kCGHIDEventTap
    const MOUSE_MOVED: u32 = 5;
    const LEFT_DOWN: u32 = 1;
    const LEFT_UP: u32 = 2;
    const CLICK_STATE: u32 = 1; // kCGMouseEventClickState

    /// Whether this process may post events (Accessibility permission).
    pub fn trusted() -> bool {
        // SAFETY: a plain getter with no arguments.
        unsafe { AXIsProcessTrusted() }
    }

    /// Where the pointer is, in points from the top-left of the main display.
    pub fn position() -> (f64, f64) {
        // SAFETY: `CGEventCreate(NULL)` returns an owned event (or NULL, checked)
        // that is read once and released.
        unsafe {
            let e = CGEventCreate(std::ptr::null());
            if e.is_null() {
                return (0.0, 0.0);
            }
            let p = CGEventGetLocation(e);
            CFRelease(e);
            (p.x, p.y)
        }
    }

    fn post(event: *mut c_void) {
        if event.is_null() {
            return;
        }
        // SAFETY: `event` is a non-null event the caller just created and owns;
        // it is posted once and released here.
        unsafe {
            CGEventPost(HID_TAP, event);
            CFRelease(event);
        }
    }

    fn mouse(kind: u32, x: f64, y: f64, clicks: i64) {
        // SAFETY: a null source is allowed; the event is owned until `post`.
        unsafe {
            let e = CGEventCreateMouseEvent(std::ptr::null(), kind, CGPoint { x, y }, 0);
            if !e.is_null() && clicks > 0 {
                CGEventSetIntegerValueField(e, CLICK_STATE, clicks);
            }
            post(e);
        }
    }

    pub fn move_to(x: f64, y: f64) {
        mouse(MOUSE_MOVED, x, y, 0);
    }

    pub fn press(x: f64, y: f64) {
        mouse(LEFT_DOWN, x, y, 1);
    }

    pub fn release(x: f64, y: f64) {
        mouse(LEFT_UP, x, y, 1);
    }

    /// One character typed: key down and key up carrying the character itself.
    pub fn key(c: char) {
        let mut buf = [0u16; 2];
        let units = c.encode_utf16(&mut buf);
        for down in [true, false] {
            // SAFETY: `units` outlives the call and `len` is its length; the
            // event is owned until `post`.
            unsafe {
                let e = CGEventCreateKeyboardEvent(std::ptr::null(), 0, down);
                if !e.is_null() {
                    CGEventKeyboardSetUnicodeString(e, units.len(), units.as_ptr());
                }
                post(e);
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod hid {
    pub fn trusted() -> bool {
        false
    }
    pub fn position() -> (f64, f64) {
        (0.0, 0.0)
    }
    pub fn move_to(_x: f64, _y: f64) {}
    pub fn press(_x: f64, _y: f64) {}
    pub fn release(_x: f64, _y: f64) {}
    pub fn key(_c: char) {}
}

/// Drives the take as a person would. `real` is the HID path (visible cursor
/// and clicks); otherwise the engine's native input (trusted events delivered
/// to the webview, no visible cursor).
struct Driver {
    app: tauri::AppHandle,
    real: bool,
}

impl Driver {
    /// Screen position (points) of the top-left of the shell's content.
    fn shell_origin(&self) -> (f64, f64) {
        let Some(w) = self.app.get_window("main") else { fail("no main window") };
        let s = w.scale_factor().unwrap_or(1.0);
        match w.inner_position() {
            Ok(p) => (f64::from(p.x) / s, f64::from(p.y) / s),
            Err(e) => fail(&format!("window position: {e}")),
        }
    }

    /// Glide the pointer to a screen point with an eased path, as a hand would.
    async fn glide(&self, x: f64, y: f64) {
        let (x0, y0) = hid::position();
        let dist = ((x - x0).powi(2) + (y - y0).powi(2)).sqrt();
        let ms = (350.0 + dist * 0.9).min(1100.0);
        let steps = (ms / 16.0).ceil().max(1.0) as u32;
        for i in 1..=steps {
            let t = f64::from(i) / f64::from(steps);
            let e = t * t * (3.0 - 2.0 * t);
            hid::move_to(x0 + (x - x0) * e, y0 + (y - y0) * e);
            sleep(16).await;
        }
        sleep(250).await;
    }

    async fn real_click(&self, x: f64, y: f64) {
        self.glide(x, y).await;
        hid::press(x, y);
        sleep(90).await;
        hid::release(x, y);
        sleep(300).await;
    }

    /// The centre of the element `expr` (a JS expression in the shell) in shell px.
    async fn ui_point(&self, expr: &str) -> (f64, f64) {
        let js = format!(
            "const el = {expr}; if (!el) return ''; el.scrollIntoView({{ block: 'nearest' }}); \
             const r = el.getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2)"
        );
        let r = ui(&self.app, &js).await;
        match r.split_once(',').and_then(|(x, y)| Some((x.parse::<f64>().ok()?, y.parse::<f64>().ok()?))) {
            // CSS px of the zoomed shell to screen points.
            Some((x, y)) => (x * density(), y * density()),
            None => fail(&format!("no element for {expr}")),
        }
    }

    /// Press an element of the shell.
    async fn click_ui(&self, expr: &str) {
        if self.real {
            let (x, y) = self.ui_point(expr).await;
            let (ox, oy) = self.shell_origin();
            self.real_click(ox + x, oy + y).await;
        } else {
            sleep(600).await;
            let js = format!("const el = {expr}; if (!el) return ''; el.click(); return '1'");
            if ui(&self.app, &js).await != "1" {
                fail(&format!("no element for {expr}"));
            }
            sleep(300).await;
        }
    }

    /// The centre of `selector` in a tab's page, in page px (after scrolling it into view).
    async fn page_point(&self, tab: &tauri::Webview, selector: &str) -> (f64, f64) {
        let scroll = format!("const el = document.querySelector({selector:?}); if (!el) return ''; el.scrollIntoView({{ block: 'center' }}); return '1'");
        if page(tab, &scroll).await != "1" {
            fail(&format!("no element {selector} in the page"));
        }
        sleep(200).await;
        let read = format!("const r = document.querySelector({selector:?}).getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2)");
        match page(tab, &read).await.split_once(',').and_then(|(x, y)| Some((x.parse::<f64>().ok()?, y.parse::<f64>().ok()?))) {
            Some(p) => p,
            None => fail(&format!("no position for {selector}")),
        }
    }

    /// Click an element of a tab's page.
    async fn click_page(&self, tab: &tauri::Webview, selector: &str) {
        let (x, y) = self.page_point(tab, selector).await;
        if self.real {
            let (ox, oy) = self.shell_origin();
            let s = self.app.get_window("main").and_then(|w| w.scale_factor().ok()).unwrap_or(1.0);
            let Ok(p) = tab.position() else { fail("tab position") };
            self.real_click(ox + f64::from(p.x) / s + x * density(), oy + f64::from(p.y) / s + y * density()).await;
        } else {
            sleep(600).await;
            if let Err(e) = engine::native_input(tab, NativeInput::Click { x, y, count: 1 }).await {
                fail(&format!("native click: {e} at {x},{y}"));
            }
            sleep(300).await;
        }
    }

    /// Click a field and type `text` into it, one key at a time at about ten
    /// characters a second.
    async fn type_into(&self, tab: &tauri::Webview, selector: &str, text: &str) {
        self.click_page(tab, selector).await;
        sleep(250).await;
        for (i, c) in text.chars().enumerate() {
            if self.real {
                hid::key(c);
            } else {
                let strokes = astral_mcp::input::text_strokes(&c.to_string(), false).unwrap_or_else(|e| fail(&format!("keys: {e}")));
                if let Err(e) = engine::native_input(tab, NativeInput::Keys(strokes)).await {
                    fail(&format!("native keys: {e}"));
                }
            }
            // 70 to 130 ms between keys, deterministic.
            sleep(70 + ((i as u64 * 37) % 61)).await;
        }
        sleep(300).await;
    }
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

/// Record `region` (x, y, w, h in points) for `secs` seconds into `path`.
///
/// With `pointer` the real pointer and the clicks are drawn (`-C -k`); without it
/// the system pointer is left out, so a stray one (the owner's own) never shows.
fn start_recording(path: &std::path::Path, region: (f64, f64, f64, f64), secs: u64, pointer: bool) -> std::process::Child {
    let _ = std::fs::remove_file(path);
    let (x, y, w, h) = region;
    let mut cmd = std::process::Command::new("screencapture");
    cmd.args(["-v", "-x"]);
    if pointer {
        cmd.args(["-C", "-k"]);
    }
    cmd.args(["-V", &secs.to_string(), "-R", &format!("{},{},{},{}", x.round(), y.round(), w.round(), h.round())])
        .arg(path);
    cmd.spawn()
        .unwrap_or_else(|e| fail(&format!("cannot start screencapture: {e}")))
}

/// The day-2 take: sign in to DevLab, save the password, sign out, fill it from
/// the key in the address bar, then show Settings, Passwords. One continuous
/// recording; every state is held long enough to read.
async fn video_scenario(app: tauri::AppHandle, devlab: String, lang: String, out: std::path::PathBuf) {
    let Ok(video) = std::env::var("STUDIO_CAPTURE_VIDEO") else { fail("STUDIO_CAPTURE_VIDEO is not set") };
    let video = std::path::PathBuf::from(video);
    if (settings_zoom() - density()).abs() > f64::EPSILON {
        fail("the video keeps one density: set STUDIO_CAPTURE_SETTINGS_ZOOM equal to STUDIO_CAPTURE_ZOOM");
    }
    let debug = std::env::var("STUDIO_CAPTURE_DEBUG").is_ok();
    let _ = std::fs::create_dir_all(&out);
    let Some(data) = dirs::data_dir().map(|d| d.join("astral")) else { fail("no data directory") };
    if std::fs::create_dir_all(&data).is_err() {
        fail("cannot create the data directory");
    }
    let store = passwords::PasswordStore::open(&data.join("passwords.sqlite")).await.unwrap_or_else(|e| fail(&e.to_string()));
    if !passwords::install_vault(passwords::Vault::new(store, std::sync::Arc::new(MemKeychain::default()))) {
        fail("a vault already existed");
    }
    step("vault installed (in-memory keychain)");

    sleep(2500).await;
    let Some(win) = app.get_window("main") else { fail("no main window") };
    let (ww, wh) = std::env::var("STUDIO_CAPTURE_WINDOW")
        .ok()
        .and_then(|v| v.split_once('x').and_then(|(a, b)| Some((a.parse::<f64>().ok()?, b.parse::<f64>().ok()?))))
        .unwrap_or((1600.0, 900.0));
    let _ = win.set_size(tauri::LogicalSize::new(ww, wh));
    // The resize is asynchronous: centre only once the window has its new size,
    // and fail if it still does not fit on the screen.
    sleep(800).await;
    let _ = win.center();
    sleep(500).await;
    let _ = win.set_always_on_top(true);
    let _ = win.set_focus();
    let seed = format!(
        "Object.keys(localStorage).filter((k) => k.startsWith('astral:session:')).forEach((k) => localStorage.removeItem(k)); \
         localStorage.setItem('astral:voice-language', {lang:?}); localStorage.setItem('astral:welcome-hidden:v1', '1'); \
         localStorage.setItem('astral:tour:v1', '1'); localStorage.setItem('astral:first-run:v1', '1'); \
         localStorage.setItem('astral:examples-hint-dismissed', '1'); localStorage.setItem('astral:session:demoMode', 'false'); setTimeout(() => location.reload(), 50); return 'ok'"
    );
    ui(&app, &seed).await;
    sleep(2000).await;
    wait_ui(&app, "the shell after the reload", "return document.querySelector('[data-tour=\"url\"]') ? '1' : ''", 40).await;
    sleep(1500).await;
    // The theme follows the system; on a dark system press the app's own
    // "Modo claro" toggle, as a person would.
    let is_light = "return document.documentElement.getAttribute('data-theme') === 'light' ? '1' : ''";
    if ui(&app, is_light).await != "1" {
        ui(&app, "const b = document.querySelector('[data-tour=\"theme\"]'); if (b) b.click(); return ''").await;
        sleep(800).await;
    }
    if ui(&app, "return document.documentElement.getAttribute('data-theme') === 'light' || window.matchMedia('(prefers-color-scheme: light)').matches ? '1' : ''").await != "1" {
        fail("the app is not in the light theme (set the OS to light appearance)");
    }
    step(&format!("shell loaded, language {lang}, light theme"));
    // A bigger UI (the app's own zoom), so the take reads on a phone.
    if density() > 1.0 {
        if let Some(wv) = app.get_webview("main") {
            let _ = wv.set_zoom(density());
        }
        sleep(1500).await;
    }
    press_title(&app, "Ocultar el chat|Hide chat").await;
    sleep(800).await;

    // Real events only if this process may post them: the permission says so,
    // and a 9 px nudge of the pointer proves it (events are dropped silently otherwise).
    let want_real = std::env::var("STUDIO_CAPTURE_INPUT").map_or(true, |v| v != "native");
    let real = want_real && {
        let (px, py) = hid::position();
        hid::move_to(px + 9.0, py);
        sleep(200).await;
        let moved = (hid::position().0 - px).abs() > 4.0;
        hid::move_to(px, py);
        sleep(100).await;
        hid::trusted() && moved
    };
    if real {
        step("pointer and keys: real HID events (Accessibility granted)");
    } else if cfg!(target_os = "macos") && want_real {
        println!("note Accessibility is not granted to this terminal (System Settings, Privacy & Security, Accessibility): no visible cursor; using the engine's native input");
    } else {
        println!("note using the engine's native input (no visible cursor)");
    }
    let d = Driver { app: app.clone(), real };

    // The page the take starts on: DevLab's sign-in, opened in a real tab.
    let before: HashSet<String> = app.webviews().into_keys().collect();
    open_url(&app, &format!("{devlab}/login")).await;
    sleep(1000).await;
    let tab = new_tab(&app, &before).await;
    wait_page(&tab, "/login", "return document.querySelector('#login-password') ? '1' : ''", 30).await;
    sleep(800).await;
    // Fill the canvas with the panel's own expand control (off camera).
    let d0 = Driver { app: app.clone(), real: false };
    d0.click_ui("[...document.querySelectorAll('button')].find((b) => /^(Ampliar el panel|Expand panel)$/.test(b.getAttribute('aria-label') || ''))").await;
    sleep(1500).await;
    // DevLab follows the system theme unless it has its own saved preference
    // (`devlab:theme`); the take is the light theme end to end.
    page(&tab, "localStorage.setItem('devlab:theme', 'light'); setTimeout(() => location.reload(), 30); return ''").await;
    sleep(1200).await;
    wait_page(&tab, "/login", "return document.querySelector('#login-password') && document.documentElement.dataset.theme === 'light' ? '1' : ''", 30).await;
    sleep(1000).await;

    // The recording covers the window; the pointer waits outside of it.
    let (ox, oy) = d.shell_origin();
    let region = (ox, oy, ww, wh);
    if let Some(m) = win.current_monitor().ok().flatten() {
        let k = m.scale_factor();
        let (mx, my, mw, mh) = (f64::from(m.position().x) / k, f64::from(m.position().y) / k, f64::from(m.size().width) / k, f64::from(m.size().height) / k);
        if ox < mx || oy < my || ox + ww > mx + mw || oy + wh > my + mh {
            fail(&format!("the {ww}x{wh} window does not fit on the display ({mw}x{mh}); it is at {ox},{oy}"));
        }
    }
    println!(
        "note window: inner {:?} {:?}, outer {:?} {:?}, scale {:?}, monitor {:?}",
        win.inner_position().ok(),
        win.inner_size().ok(),
        win.outer_position().ok(),
        win.outer_size().ok(),
        win.scale_factor().ok(),
        win.current_monitor().ok().flatten().map(|m| (*m.position(), *m.size(), m.scale_factor()))
    );
    if real {
        hid::move_to(ox + ww + 40.0, oy + wh * 0.6);
    }
    if debug {
        shot(&app, &out.join("debug-0-login.png"));
    }
    // Lead-in 1 s, then the take.
    let started = std::time::Instant::now();
    let mut rec = start_recording(&video, region, TAKE_SECS, real);
    RECORDER.store(rec.id(), std::sync::atomic::Ordering::Relaxed);
    let mark = |what: &str| println!("mark {:5.1}s {what}", started.elapsed().as_secs_f64());
    sleep(5000).await; // 1 s lead-in + 4 s of the still login page
    mark("login page held");

    // 4-8 s: user and password at human speed, then submit.
    d.type_into(&tab, "#login-email", DEMO_USER).await;
    d.type_into(&tab, "#login-password", DEMO_PASSWORD).await;
    sleep(500).await;
    if debug {
        shot(&app, &out.join("debug-1-typed.png"));
    }
    mark("typed");
    d.click_page(&tab, "#login-submit").await;
    wait_page(&tab, "/account", "return '1'", 30).await;
    wait_ui(&app, "the save-password prompt", "return document.querySelector('[data-passwords-offer]') ? '1' : ''", 20).await;
    sleep(2600).await;
    mark("offer visible");
    if debug {
        shot(&app, &out.join("debug-2-offer.png"));
    }

    // 8-12 s: Guardar.
    d.click_ui("document.querySelector('[data-passwords-offer-save]')").await;
    wait_ui(&app, "the prompt to close", "return document.querySelector('[data-passwords-offer]') ? '' : '1'", 20).await;
    sleep(1500).await;
    mark("saved");

    // 12-15 s: sign out and come back to the sign-in page.
    d.click_page(&tab, "[data-testid=\"logout-submit\"]").await;
    wait_page(&tab, "/login?logged_out=1", "return document.querySelector('#login-password') ? '1' : ''", 30).await;
    wait_ui(&app, "the key in the address bar", "return document.querySelector('[data-passwords-key]') ? '1' : ''", 20).await;
    sleep(2000).await;
    mark("signed out");
    if debug {
        shot(&app, &out.join("debug-3-loggedout.png"));
    }

    // 15-19 s: the key, the entry, the form fills.
    d.click_ui("document.querySelector('[data-passwords-key]')").await;
    wait_ui(&app, "the key menu", "return document.querySelector('[data-passwords-fill]') ? '1' : ''", 20).await;
    sleep(1400).await;
    mark("menu open");
    if debug {
        shot(&app, &out.join("debug-4-menu.png"));
    }
    d.click_ui("document.querySelector('[data-passwords-fill]')").await;
    wait_page(&tab, "logged_out=1", "return document.querySelector('#login-password').value.length > 0 ? '1' : ''", 20).await;
    sleep(2500).await;
    mark("filled");
    if debug {
        shot(&app, &out.join("debug-5-filled.png"));
    }

    // 19-25 s: Settings, Passwords.
    d.click_ui("document.querySelector('[data-tour=\"settings\"]')").await;
    sleep(1200).await;
    d.click_ui("[...document.querySelectorAll('button, [role=\"tab\"]')].find((b) => /^(Contraseñas|Passwords)$/.test(b.textContent.trim()))").await;
    wait_ui(&app, "the saved login in Settings", "return document.body.innerText.includes('demo@devlab.test') ? '1' : ''", 20).await;
    sleep(4500).await;
    mark("settings, passwords");
    if debug {
        shot(&app, &out.join("debug-6-settings.png"));
    }
    // Close Settings: the take ends on the bright page, which the film's end
    // card wipes in over (a dimmed frame would leave a flat light frame).
    d.click_ui("document.querySelector('[aria-label=\"Cerrar ajustes\"], [aria-label=\"Close settings\"]')").await;
    sleep(2200).await; // lead-out
    mark("done");
    if real {
        hid::move_to(ox + ww + 40.0, oy + wh * 0.6);
    }
    // The recorder ends by itself when its time is up (a signal would drop the
    // movie); the Settings page stays still until then.
    let _ = rec.wait();
    RECORDER.store(0, std::sync::atomic::Ordering::Relaxed);
    if !video.is_file() {
        fail(&format!("screencapture did not write {}", video.display()));
    }
    println!("PASS studio_capture video ({lang}) {}", video.display());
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
            if std::env::var("STUDIO_CAPTURE_VIDEO").is_ok() {
                tauri::async_runtime::spawn(video_scenario(handle, devlab, lang, out.into()));
            } else {
                tauri::async_runtime::spawn(scenario(handle, devlab, lang, out.into()));
            }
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
            astral_desktop::commands::passwords::passwords_fill_other_tab,
            astral_desktop::commands::passwords::passwords_copy_resolve,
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
