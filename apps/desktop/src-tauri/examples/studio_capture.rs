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

    sleep(2500).await;
    let Some(win) = app.get_window("main") else { fail("no main window") };
    let _ = win.set_size(tauri::LogicalSize::new(1600.0, 900.0));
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
    if ui(&app, "return document.documentElement.getAttribute('data-theme') === 'light' || window.matchMedia('(prefers-color-scheme: light)').matches ? '1' : ''").await != "1" {
        fail("the app is not in the light theme (set the OS to light appearance)");
    }
    step(&format!("shell loaded, language {lang}, light theme"));
    // The chat column is not part of these shots.
    press_title(&app, "Ocultar el chat|Hide chat").await;

    // 1. Sign in to DevLab in a real tab and ask to save the password.
    let before: HashSet<String> = app.webviews().into_keys().collect();
    open_url(&app, &format!("{devlab}/login")).await;
    let tab = new_tab(&app, &before).await;
    sleep(800).await;
    if !press_title(&app, "Ver en pantalla completa|Expand to fullscreen").await {
        fail("no expand button on the browser panel");
    }
    wait_page(&tab, "/login", "return document.querySelector('#login-password') ? '1' : ''", 30).await;
    sleep(1000).await;
    let fill = format!("document.querySelector('#login-email').value = {DEMO_USER:?}; document.querySelector('#login-password').value = {DEMO_PASSWORD:?}; return ''");
    page(&tab, &fill).await;
    let xy = page(&tab, "const r = document.querySelector('#login-submit').getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2)").await;
    let Some((x, y)) = xy.split_once(',').and_then(|(x, y)| Some((x.parse::<f64>().ok()?, y.parse::<f64>().ok()?))) else { fail("no position for the sign-in button") };
    if let Err(e) = engine::native_input(&tab, NativeInput::Click { x, y, count: 1 }).await {
        fail(&format!("native click: {e}"));
    }
    wait_page(&tab, "/account", "return '1'", 30).await;
    wait_ui(&app, "the save-password prompt", "return document.querySelector('[data-passwords-offer]') ? '1' : ''", 20).await;
    sleep(1500).await;
    shot(&app, &out.join("01-guardar.png"));

    // 2. Save it, then show it in Settings.
    if ui(&app, "const b = document.querySelector('[data-passwords-offer-save]'); if (b) { b.click(); return '1'; } return ''").await != "1" {
        fail("no Save button in the prompt");
    }
    sleep(1500).await;
    ui(&app, "window.dispatchEvent(new CustomEvent('astral:open-settings', { detail: { tab: 'passwords' } })); return ''").await;
    wait_ui(&app, "the saved login in Settings", "return document.body.innerText.includes('demo@devlab.test') ? '1' : ''", 20).await;
    sleep(1500).await;
    shot(&app, &out.join("02-contrasenas.png"));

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
    shot(&app, &out.join("03-developer.png"));
    // Back to the default (mode off) so the next shot is the plain browser.
    ui(&app, "const s = document.querySelector('[role=\"switch\"]'); if (s && s.getAttribute('aria-checked') === 'true') s.click(); return ''").await;
    sleep(1000).await;

    // 4. A public page, zoomed through the app's own zoom event. It opens in a
    // new panel over the DevLab one, which the expanded panel then covers.
    ui(&app, "window.dispatchEvent(new CustomEvent('astral:close-settings')); return ''").await;
    sleep(800).await;
    let before: HashSet<String> = app.webviews().into_keys().collect();
    open_url(&app, "https://astrallab.dev").await;
    let site = new_tab(&app, &before).await;
    sleep(800).await;
    press_title(&app, "Ver en pantalla completa|Expand to fullscreen").await;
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
    shot(&app, &out.join("04-zoom.png"));
    println!("PASS studio_capture ({lang})");
    std::process::exit(0);
}

fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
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
            astral_desktop::commands::browser::browser_tab_open,
            astral_desktop::commands::browser::browser_tab_hide,
            astral_desktop::commands::browser::browser_tabs_hide_all,
            astral_desktop::commands::browser::browser_tab_set_bounds,
            astral_desktop::commands::browser::browser_tab_navigate,
            astral_desktop::commands::browser::browser_tab_close,
            astral_desktop::commands::browser::browser_tab_set_zoom,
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
