//! End-to-end check of the local password manager (issue #103) on a real tab
//! webview against DevLab's sign-in form. macOS only (capture and fill are not
//! implemented elsewhere yet).
//!
//! * a trusted click on the sign-in button is captured in the isolated world
//!   and `passwords:offer-save` arrives (`isUpdate` false);
//! * `passwords_pending_resolve('save')` stores it: the entry has no password
//!   and the secret is in the keychain;
//! * after a reload `passwords:available` arrives, `tab_state` lists the
//!   entry, and `fill_tab` fills the username and the password;
//! * a changed password is offered as an update; `dismiss` drops it and a
//!   later `save` says it expired; `never` stops further offers for the site;
//! * an entry of another origin is refused by `fill_tab`;
//! * Developer mode is not initialised here, so the tab is not agent-reachable
//!   (the manager refuses tabs an agent can reach: unit-tested in
//!   `passwords::tests::eligibility_rules`).
//!
//! The vault here is a temp-dir database plus an in-memory keychain: under a
//! temporary `HOME` macOS has no default keychain, and the real one is checked
//! by `cargo test -p astral-desktop keychain_round_trip -- --ignored`. Needs a
//! window server and DevLab on a port that is not the owner's 4555:
//!
//! ```text
//! node tools/devlab/server.mjs --port 4577 &
//! cargo build -p astral-desktop --example passwords_e2e
//! HOME=$(mktemp -d) PASSWORDS_E2E_URL=http://127.0.0.1:4577 target/debug/examples/passwords_e2e
//! ```
//!
//! Prints one line per check; exits 1 on the first failure. `Demo1234!` is
//! DevLab's public demo password.

use std::time::Duration;

use astral_desktop::devmcp::engine::{self, World};
use astral_desktop::passwords::{self, tabs};
use astral_mcp::input::NativeInput;
use serde_json::Value;
use tauri::{Listener as _, Manager as _};
use tokio::sync::mpsc;

const TAB: &str = "panel-e2e-pw";
const DEMO_USER: &str = "demo@devlab.test";
const DEMO_PASSWORD: &str = "Demo1234!";
const CHANGED_PASSWORD: &str = "Changed-1234!";

fn fail(msg: &str) -> ! {
    println!("FAIL {msg}");
    std::process::exit(1);
}

fn check(ok: bool, msg: &str) {
    if ok {
        println!("ok   {msg}");
    } else {
        fail(msg);
    }
}

async fn open(app: &tauri::AppHandle, url: &str) {
    if let Err(e) = astral_desktop::commands::browser::browser_tab_open(app.clone(), TAB.into(), Some(url.into()), 0.0, 40.0, 1000.0, 760.0, None).await {
        fail(&format!("tab open: {e}"));
    }
}

async fn js(wv: &tauri::Webview, world: World, body: &str) -> String {
    engine::call_js(wv, world, body.to_owned(), Vec::new(), Duration::from_secs(10)).await.unwrap_or_else(|e| fail(&format!("js: {e}"))).unwrap_or_default()
}

/// Wait until the tab shows `/login` and has finished loading.
async fn wait_login(wv: &tauri::Webview) {
    let mut last = String::new();
    for _ in 0..100 {
        tokio::time::sleep(Duration::from_millis(150)).await;
        if let Ok((url, loading)) = engine::page_state(wv).await {
            last = format!("{url} loading={loading}");
        }
        if let Ok((url, false)) = engine::page_state(wv).await {
            if url.ends_with("/login") && js(wv, World::Page, "return document.querySelector('#login-password') ? '1' : ''").await == "1" {
                return;
            }
        }
    }
    fail(&format!("the sign-in page did not load (last: {last})"));
}

/// DevLab redirects `/login` to the account page while signed in: sign out first.
async fn reopen(app: &tauri::AppHandle, wv: &tauri::Webview, base: &str, login: &str) {
    // A successful sign-in navigates to /account a moment later; let it land.
    for _ in 0..20 {
        if matches!(engine::page_state(wv).await, Ok((u, false)) if u.ends_with("/account")) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    open(app, &format!("{base}/logout")).await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    open(app, login).await;
    wait_login(wv).await;
}

async fn type_and_submit(wv: &tauri::Webview, password: &str) {
    let script = format!(
        "document.querySelector('#login-email').value = {u:?}; document.querySelector('#login-password').value = {p:?}; \
         const r = document.querySelector('#login-submit').getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2);",
        u = DEMO_USER,
        p = password
    );
    let xy = js(wv, World::Page, &script).await;
    let (x, y) = xy.split_once(',').unwrap_or_else(|| fail("no button position"));
    let click = NativeInput::Click { x: x.parse().unwrap_or(0.0), y: y.parse().unwrap_or(0.0), count: 1 };
    if let Err(e) = engine::native_input(wv, click).await {
        fail(&format!("click: {e}"));
    }
}

async fn next(rx: &mut mpsc::UnboundedReceiver<Value>, secs: u64) -> Option<Value> {
    tokio::time::timeout(Duration::from_secs(secs), rx.recv()).await.ok().flatten()
}

/// An in-memory stand-in for the OS keychain.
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

async fn scenario(app: tauri::AppHandle, base: String) {
    let dir = std::env::temp_dir().join(format!("astral-passwords-e2e-{}", std::process::id()));
    let store = passwords::PasswordStore::open(&dir.join("passwords.sqlite")).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(passwords::install_vault(passwords::Vault::new(store, std::sync::Arc::new(MemKeychain::default()))), "vault installed");
    let login = format!("{base}/login");
    let origin = passwords::normalize_origin(&base).unwrap_or_else(|e| fail(&e.to_string()));
    let (offer_tx, mut offers) = mpsc::unbounded_channel::<Value>();
    app.listen_any(passwords::EVENT_OFFER_SAVE, move |e| {
        let _ = offer_tx.send(serde_json::from_str(e.payload()).unwrap_or_default());
    });
    let (avail_tx, mut avail) = mpsc::unbounded_channel::<Value>();
    app.listen_any(passwords::EVENT_AVAILABLE, move |e| {
        let _ = avail_tx.send(serde_json::from_str(e.payload()).unwrap_or_default());
    });

    open(&app, &login).await;
    let wv = app.get_webview(&format!("astral-tab-{TAB}")).unwrap_or_else(|| fail("no tab webview"));
    wait_login(&wv).await;
    let st = tabs::tab_state(&app, TAB).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(st.supported && st.eligible && st.has_password_field && st.entries.is_empty(), "tab_state: eligible, has a password field, nothing saved");
    check(st.origin.as_deref() == Some(origin.as_str()), "tab_state: origin comes from the engine");

    // 1. capture on a trusted click of the submit button
    type_and_submit(&wv, DEMO_PASSWORD).await;
    let offer = next(&mut offers, 10).await.unwrap_or_else(|| fail("no passwords:offer-save"));
    check(offer["tabId"] == TAB && offer["origin"] == origin.as_str() && offer["username"] == DEMO_USER && offer["isUpdate"] == false, "offer-save: tab, origin, username, isUpdate=false");
    check(!offer.to_string().contains(DEMO_PASSWORD), "offer-save carries no password");
    let saved = tabs::resolve_pending(&app, TAB, "save").await.unwrap_or_else(|e| fail(&e.to_string())).unwrap_or_else(|| fail("save returned null"));
    check(!serde_json::to_string(&saved).unwrap_or_default().contains(DEMO_PASSWORD), "the entry has no password");
    let vault = passwords::vault().await.unwrap_or_else(|e| fail(&e.to_string()));
    let (_, secret) = vault.secret(&saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(*secret == DEMO_PASSWORD, "the secret is in the (in-memory) keychain");
    let again = tabs::resolve_pending(&app, TAB, "save").await;
    check(matches!(&again, Err(e) if e.to_string() == "nothing to save (the login expired)"), "a second save: nothing to save (the login expired)");

    // 2. a reload announces the saved login, and fill is explicit
    while next(&mut avail, 1).await.is_some() {}
    reopen(&app, &wv, &base, &login).await;
    let a = next(&mut avail, 10).await.unwrap_or_else(|| fail("no passwords:available"));
    check(a["tabId"] == TAB && a["origin"] == origin.as_str() && a["count"] == 1, "available: tab, origin, count=1");
    check(js(&wv, World::Page, "return document.querySelector('#login-password').value").await.is_empty(), "nothing is filled automatically");
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    let filled = js(&wv, World::Page, "return (document.querySelector('#login-email').value === 'demo@devlab.test' && document.querySelector('#login-password').value === 'Demo1234!') ? 'yes' : 'no'").await;
    check(filled == "yes", "fill_tab filled the username and the password");
    let used = vault.list(None).await.unwrap_or_default();
    check(used.first().is_some_and(|e| e.last_used_at.is_some()), "lastUsedAt was updated");

    // 3. another origin's entry is refused
    let other = vault.add("https://example.com", "someone", zeroize::Zeroizing::new("x-fake-1".into())).await.unwrap_or_else(|e| fail(&e.to_string()));
    let refused = tabs::fill_tab(&app, TAB, &other.id).await;
    check(matches!(&refused, Err(e) if e.to_string().contains("different site")), "fill refuses an entry of another origin");

    // 4. Developer mode (re)installing its own scripts must leave ours alone
    //    (`strip_ours` removes by marker prefix and re-adds the rest).
    let marker = astral_mcp::scripts::SCRIPT_MARKER;
    engine::install(&wv, &format!("{marker}capture*/"), &format!("{marker}agent*/")).unwrap_or_else(|e| fail(&e));
    engine::install(&wv, &format!("{marker}capture*/"), &format!("{marker}agent*/")).unwrap_or_else(|e| fail(&e));
    tokio::time::sleep(Duration::from_millis(300)).await;

    // 5. a changed password is an update; dismiss drops it
    reopen(&app, &wv, &base, &login).await;
    type_and_submit(&wv, CHANGED_PASSWORD).await;
    let offer = next(&mut offers, 10).await.unwrap_or_else(|| fail("no offer for the changed password"));
    check(offer["isUpdate"] == true, "after Developer mode reinstalled its scripts, a changed password is still captured and offered with isUpdate=true");
    let dismissed = tabs::resolve_pending(&app, TAB, "dismiss").await.unwrap_or_else(|e| fail(&e.to_string()));
    check(dismissed.is_none(), "dismiss returns null");
    check(tabs::resolve_pending(&app, TAB, "save").await.is_err(), "after dismiss there is nothing to save");

    // 6. never: no further offer for the site
    reopen(&app, &wv, &base, &login).await;
    type_and_submit(&wv, CHANGED_PASSWORD).await;
    next(&mut offers, 10).await.unwrap_or_else(|| fail("no offer before never"));
    check(tabs::resolve_pending(&app, TAB, "never").await.unwrap_or_else(|e| fail(&e.to_string())).is_none(), "never returns null");
    check(vault.never_list().await.unwrap_or_default() == vec![origin.clone()], "the origin is on the never list");
    reopen(&app, &wv, &base, &login).await;
    type_and_submit(&wv, "Another-1234!").await;
    check(next(&mut offers, 3).await.is_none(), "no offer for a never-save origin");
    vault.never_remove(&origin).await.unwrap_or_else(|e| fail(&e.to_string()));

    // 7. save what is typed, from the key icon
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-email').value = 'demo@devlab.test'; document.querySelector('#login-password').value = 'Typed-5678!'; return ''").await;
    let manual = tabs::save_from_tab(&app, TAB).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(manual.id == saved.id, "save_from_tab is an upsert on (origin, username)");
    let (_, secret) = vault.secret(&saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(*secret == "Typed-5678!", "save_from_tab replaced the secret");

    // 8. cleanup: tombstone + keychain item
    for e in vault.list(None).await.unwrap_or_default() {
        vault.delete(&e.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    }
    check(vault.list(None).await.unwrap_or_default().is_empty(), "deleted entries are gone from the list");
    let _ = std::fs::remove_dir_all(&dir);
    println!("PASS passwords_e2e");
    std::process::exit(0);
}

fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    if !cfg!(target_os = "macos") {
        println!("passwords_e2e: capture and fill are macOS only; nothing to run here");
        return;
    }
    let base = std::env::var("PASSWORDS_E2E_URL").unwrap_or_else(|_| fail("set PASSWORDS_E2E_URL (DevLab)"));
    tauri::Builder::default()
        .setup(move |app| {
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h, base).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(240)).await;
                fail("timeout");
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
