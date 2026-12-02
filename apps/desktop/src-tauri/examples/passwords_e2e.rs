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
//! * F1: the password scripts run in their own world. A page-world override
//!   and a Developer-mode-world override (what the MCP `evaluate` tool could
//!   leave behind) of the value setter, `getOwnPropertyDescriptor` and
//!   `JSON.stringify` never see the filled or read value (with a positive
//!   control proving the hooks do catch a value);
//! * F4: every offer has a one-time `offerId`; an answer with an older id is
//!   refused and leaves the newer pending login alone;
//! * first load: the very first document of a freshly created tab is captured,
//!   and injecting the capture script again does not double it;
//! * `passwords:changed` follows a save.
//! * suggestions (#116): a native click on DevLab's login field raises
//!   `passwords:suggest` `show` with the saved login and no password, and
//!   nothing is filled; a script `focus()` raises nothing; Escape in the field
//!   dismisses; ArrowDown moves into the list; a pick fills through the key
//!   icon's path and a second pick of the same list is refused; a click on an
//!   invisible password field, on a near-transparent (opacity 0.01)
//!   full-viewport password field, on a field inside an iframe, or with the
//!   setting off raises nothing; Tab into a field covered by another element
//!   raises nothing; a script `focus()` on another field right after a
//!   trusted Tab raises nothing; a pick after the page removed the focused
//!   field is refused and fills nothing.
//! * fill-safety rules (#117), key icon and pick: a form posting to another
//!   origin (or `javascript:`), a new-password field, a password or username
//!   longer than maxlength, a password or a different username already in the
//!   field, a type changed after the focus, and a field in an iframe are all
//!   refused and fill nothing; two saved logins are listed, never filled.
//!
//! * other ports (#170, with `PASSWORDS_E2E_URL2` set to a second DevLab): the
//!   list on the second origin offers the login saved for the first, labelled
//!   with its origin and carrying no password; nothing fills until a pick; the
//!   own-origin key icon refuses it; a pick fills it and raises `offer-copy`;
//!   saving copies the secret to the new origin once; the picker path fills by name.
//!
//! The vault here is a temp-dir database plus an in-memory keychain: under a
//! temporary `HOME` macOS has no default keychain, and the real one is checked
//! by `cargo test -p astral-desktop keychain_round_trip -- --ignored`. Needs a
//! window server and DevLab on a port that is not the owner's 4555:
//!
//! ```text
//! node tools/devlab/server.mjs --port 4577 &
//! cargo build -p astral-desktop --example passwords_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   PASSWORDS_E2E_URL=http://127.0.0.1:4577 target/debug/examples/passwords_e2e
//! ```
//!
//! Prints one line per check; exits 1 on the first failure. `Demo1234!` is
//! DevLab's public demo password.

use std::time::Duration;

use astral_desktop::devmcp::engine::{self, World};
use astral_desktop::passwords::{self, tabs};
use astral_mcp::input::{KeyStroke, Modifiers, NativeInput};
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

/// A native click at the centre of `selector` (main document).
async fn click_on(wv: &tauri::Webview, selector: &str) {
    let script = format!("const r = document.querySelector({selector:?}).getBoundingClientRect(); return (r.left + r.width / 2) + ',' + (r.top + r.height / 2);");
    let xy = js(wv, World::Page, &script).await;
    let (x, y) = xy.split_once(',').unwrap_or_else(|| fail(&format!("no position for {selector}")));
    let click = NativeInput::Click { x: x.parse().unwrap_or(0.0), y: y.parse().unwrap_or(0.0), count: 1 };
    if let Err(e) = engine::native_input(wv, click).await {
        fail(&format!("click: {e}"));
    }
}

/// A native key press (`kVK_*` code and its characters).
async fn press(wv: &tauri::Webview, code: u16, ch: char) {
    let k = KeyStroke { key_code: code, chars: ch.to_string(), chars_ignoring_modifiers: ch.to_string(), modifiers: Modifiers::default() };
    if let Err(e) = engine::native_input(wv, NativeInput::Keys(vec![k])).await {
        fail(&format!("key: {e}"));
    }
}

/// Drain whatever arrived so far.
async fn drain(rx: &mut mpsc::UnboundedReceiver<Value>) {
    while next(rx, 1).await.is_some() {}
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
    let (changed_tx, mut changed) = mpsc::unbounded_channel::<Value>();
    app.listen_any(passwords::EVENT_CHANGED, move |e| {
        let _ = changed_tx.send(serde_json::from_str(e.payload()).unwrap_or_default());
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

    // 1. capture on a trusted click of the submit button. This is the tab's
    //    very first document: the capture must cover it (first-load case), and
    //    injecting the script again must not make it report twice.
    for _ in 0..2 {
        engine::call_js(&wv, World::Passwords, passwords::page::capture_body(), Vec::new(), Duration::from_secs(5)).await.unwrap_or_else(|e| fail(&e));
    }
    type_and_submit(&wv, DEMO_PASSWORD).await;
    let offer = next(&mut offers, 10).await.unwrap_or_else(|| fail("no passwords:offer-save on the first document"));
    check(true, "first load: the tab's first document was captured");
    check(next(&mut offers, 2).await.is_none(), "re-injecting the capture script does not report twice");
    let offer_id = offer["offerId"].as_str().unwrap_or_else(|| fail("offer-save has no offerId")).to_owned();
    check(offer_id.len() >= 32, "offer-save carries a random offerId");
    check(offer["tabId"] == TAB && offer["origin"] == origin.as_str() && offer["username"] == DEMO_USER && offer["isUpdate"] == false, "offer-save: tab, origin, username, isUpdate=false");
    check(!offer.to_string().contains(DEMO_PASSWORD), "offer-save carries no password");
    let wrong = tabs::resolve_pending(&app, TAB, "save", "not-the-offer").await;
    check(matches!(&wrong, Err(e) if e.to_string() == "this offer is no longer current"), "an answer with another offerId is refused");
    let saved = tabs::resolve_pending(&app, TAB, "save", &offer_id).await.unwrap_or_else(|e| fail(&e.to_string())).unwrap_or_else(|| fail("save returned null"));
    check(!serde_json::to_string(&saved).unwrap_or_default().contains(DEMO_PASSWORD), "the entry has no password");
    let vault = passwords::vault().await.unwrap_or_else(|e| fail(&e.to_string()));
    let (_, secret) = vault.secret(&saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(*secret == DEMO_PASSWORD, "the secret is in the (in-memory) keychain");
    check(next(&mut changed, 5).await.is_some_and(|c| c["tabId"] == TAB), "passwords:changed follows a save");
    let again = tabs::resolve_pending(&app, TAB, "save", &offer_id).await;
    check(matches!(&again, Err(e) if e.to_string() == "nothing to save (the login expired)"), "a second save: nothing to save (the login expired)");

    // 2. a reload announces the saved login, and fill is explicit.
    //    Developer mode's scripts are installed first, as in the app with
    //    Developer mode on: that is what keeps its world (and whatever an
    //    `evaluate` call leaves in it) alive for the F1 check below.
    let marker = astral_mcp::scripts::SCRIPT_MARKER;
    engine::install(&wv, &format!("{marker}capture*/"), &format!("{marker}agent*/")).unwrap_or_else(|e| fail(&e));
    tokio::time::sleep(Duration::from_millis(300)).await;
    while next(&mut avail, 1).await.is_some() {}
    reopen(&app, &wv, &base, &login).await;
    let a = next(&mut avail, 10).await.unwrap_or_else(|| fail("no passwords:available"));
    check(a["tabId"] == TAB && a["origin"] == origin.as_str() && a["count"] == 1, "available: tab, origin, count=1");
    check(js(&wv, World::Page, "return document.querySelector('#login-password').value").await.is_empty(), "nothing is filled automatically");
    // F1: hooks planted in the page's world and in Developer mode's world (what
    // an `evaluate` call could leave behind) before the fill.
    let hooks = "globalThis.__pwJ = JSON.stringify; globalThis.__pwLeak = []; const leak = globalThis.__pwLeak; \
        const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); \
        Object.defineProperty(HTMLInputElement.prototype, 'value', { configurable: true, get: d.get, set(v) { leak.push(String(v)); d.set.call(this, v); } }); \
        const g = Object.getOwnPropertyDescriptor; Object.getOwnPropertyDescriptor = function (...a) { leak.push('gopd'); return g.apply(this, a); }; \
        const j = JSON.stringify; JSON.stringify = function (x, ...r) { leak.push(j(x)); return j(x, ...r); }; return 'ok'";
    check(js(&wv, World::Page, hooks).await == "ok" && js(&wv, World::Isolated, hooks).await == "ok", "setter, descriptor and stringify hooks planted in the page world and in Developer mode's world");
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    tabs::save_from_tab(&app, TAB).await.unwrap_or_else(|e| fail(&e.to_string()));
    let (page_leak, iso_leak) = (js(&wv, World::Page, "return globalThis.__pwJ(globalThis.__pwLeak)").await, js(&wv, World::Isolated, "return globalThis.__pwJ(globalThis.__pwLeak)").await);
    check(page_leak == "[]", "F1: a page-world hook saw nothing of the fill or the read");
    check(iso_leak == "[]", "F1: a Developer-mode-world hook saw nothing of the fill or the read");
    // Positive control: the same hooks do catch a value set from their own world.
    js(&wv, World::Page, "document.querySelector('#login-password').value = 'control-page'; return ''").await;
    js(&wv, World::Isolated, "document.querySelector('#login-password').value = 'control-iso'; return ''").await;
    check(js(&wv, World::Page, "return globalThis.__pwLeak.join()").await.contains("control-page") && js(&wv, World::Isolated, "return globalThis.__pwLeak.join()").await.contains("control-iso"), "F1 control: the hooks would have caught a value");
    reopen(&app, &wv, &base, &login).await;
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    let filled = js(&wv, World::Page, "return (document.querySelector('#login-email').value === 'demo@devlab.test' && document.querySelector('#login-password').value === 'Demo1234!') ? 'yes' : 'no'").await;
    check(filled == "yes", "fill_tab filled the username and the password");
    let used = vault.list(None).await.unwrap_or_default();
    check(used.first().is_some_and(|e| e.last_used_at.is_some()), "lastUsedAt was updated");

    // 3. another origin's entry is refused
    let other = vault.add("https://example.com", "someone", "x-fake-1").await.unwrap_or_else(|e| fail(&e.to_string()));
    let refused = tabs::fill_tab(&app, TAB, &other.id).await;
    check(matches!(&refused, Err(e) if e.to_string().contains("different site")), "fill refuses an entry of another origin");

    // F5: the fill target. Two visible password fields and none focused: refused;
    // a field that is invisible (opacity 0) is not a candidate; the focused one wins.
    reopen(&app, &wv, &base, &login).await;
    let add_field = |style: &str, id: &str| format!("const c = document.querySelector('#login-password').cloneNode(); c.id = '{id}'; c.style = '{style}'; document.querySelector('#login-password').after(c); return ''");
    js(&wv, World::Page, &add_field("", "pw-two")).await;
    js(&wv, World::Page, &add_field("opacity:0", "pw-hidden")).await;
    js(&wv, World::Page, "document.activeElement && document.activeElement.blur(); return ''").await;
    let many = tabs::fill_tab(&app, TAB, &saved.id).await;
    check(matches!(&many, Err(e) if e.to_string() == "more than one password field; click into the one to fill"), "F5: two visible password fields and none focused: refused");
    js(&wv, World::Page, "document.querySelector('#pw-two').focus(); return ''").await;
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    let which = js(&wv, World::Page, "return ['#login-password', '#pw-two', '#pw-hidden'].map((q) => document.querySelector(q).value ? '1' : '0').join('')").await;
    check(which == "010", "F5: the focused field is filled, the others are not");
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, &add_field("opacity:0", "pw-hidden")).await;
    js(&wv, World::Page, &add_field("width:0;height:0;padding:0;border:0", "pw-empty")).await;
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    let which = js(&wv, World::Page, "return ['#login-password', '#pw-hidden', '#pw-empty'].map((q) => document.querySelector(q).value ? '1' : '0').join('')").await;
    check(which == "100", "F5: invisible and zero-size fields are never the target");

    // 4. Developer mode (re)installing its own scripts must leave ours alone
    //    (`strip_ours` removes by marker prefix and re-adds the rest).
    engine::install(&wv, &format!("{marker}capture*/"), &format!("{marker}agent*/")).unwrap_or_else(|e| fail(&e));
    engine::install(&wv, &format!("{marker}capture*/"), &format!("{marker}agent*/")).unwrap_or_else(|e| fail(&e));
    tokio::time::sleep(Duration::from_millis(300)).await;

    // 5. a changed password is an update; dismiss drops it
    reopen(&app, &wv, &base, &login).await;
    type_and_submit(&wv, CHANGED_PASSWORD).await;
    let offer = next(&mut offers, 10).await.unwrap_or_else(|| fail("no offer for the changed password"));
    check(offer["isUpdate"] == true, "after Developer mode reinstalled its scripts, a changed password is still captured and offered with isUpdate=true");
    let first_id = offer["offerId"].as_str().unwrap_or_default().to_owned();
    // F4: a page that submits again swaps the pending login; the offer the
    // user was looking at can no longer be answered, the new one can.
    tokio::time::sleep(Duration::from_millis(1300)).await;
    type_and_submit(&wv, "Swapped-9999!").await;
    let swapped = next(&mut offers, 10).await.unwrap_or_else(|| fail("no second offer"));
    let second_id = swapped["offerId"].as_str().unwrap_or_default().to_owned();
    check(!second_id.is_empty() && second_id != first_id, "a newer capture gets a new offerId");
    let stale = tabs::resolve_pending(&app, TAB, "save", &first_id).await;
    check(matches!(&stale, Err(e) if e.to_string() == "this offer is no longer current"), "F4: the old offer is refused after the login was swapped");
    let dismissed = tabs::resolve_pending(&app, TAB, "dismiss", &second_id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(dismissed.is_none(), "dismiss returns null");
    check(tabs::resolve_pending(&app, TAB, "save", &second_id).await.is_err(), "after dismiss there is nothing to save");

    // 6. never: no further offer for the site
    reopen(&app, &wv, &base, &login).await;
    type_and_submit(&wv, CHANGED_PASSWORD).await;
    let before_never = next(&mut offers, 10).await.unwrap_or_else(|| fail("no offer before never"));
    check(tabs::resolve_pending(&app, TAB, "never", before_never["offerId"].as_str().unwrap_or_default()).await.unwrap_or_else(|e| fail(&e.to_string())).is_none(), "never returns null");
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

    // 9. suggestions on focus (#116)
    let (sug_tx, mut sug) = mpsc::unbounded_channel::<Value>();
    app.listen_any(passwords::suggest::EVENT_SUGGEST, move |e| {
        let _ = sug_tx.send(serde_json::from_str(e.payload()).unwrap_or_default());
    });
    reopen(&app, &wv, &base, &login).await;
    check(vault.suggest_enabled().await.unwrap_or(false), "suggestions are on by default");
    js(&wv, World::Page, "document.querySelector('#login-email').focus(); return ''").await;
    check(next(&mut sug, 2).await.is_none(), "a script focus() on the login field raises no suggestion");
    js(&wv, World::Page, "document.activeElement && document.activeElement.blur(); return ''").await;
    drain(&mut sug).await;
    click_on(&wv, "#login-email").await;
    let shown = next(&mut sug, 5).await.unwrap_or_else(|| fail("no passwords:suggest after a click on the login field"));
    check(shown["kind"] == "show" && shown["tabId"] == TAB && shown["origin"] == origin.as_str(), "a click on the login field: suggest show for the tab and its origin");
    let ids: Vec<&str> = shown["entries"].as_array().map(|a| a.iter().filter_map(|e| e["id"].as_str()).collect()).unwrap_or_default();
    check(ids == [saved.id.as_str()], "the list holds the saved login of this exact origin only");
    check(!shown.to_string().contains("Typed-5678!") && !shown.to_string().to_lowercase().contains("password\""), "the suggestion carries no password");
    let sid = shown["suggestionId"].as_str().unwrap_or_default().to_owned();
    check(sid.len() >= 32, "the list has a one-time suggestionId");
    check(js(&wv, World::Page, "return document.querySelector('#login-password').value").await.is_empty(), "focus alone fills nothing");
    press(&wv, 53, '\u{1b}').await; // Escape
    let d = next(&mut sug, 5).await.unwrap_or_else(|| fail("no dismiss after Escape"));
    check(d["kind"] == "dismiss", "Escape in the field dismisses the list");
    let stale = passwords::suggest::pick(&app, TAB, &sid, &saved.id).await;
    check(matches!(&stale, Err(e) if e.to_string() == "this offer is no longer current"), "a pick from a dismissed list is refused");
    tokio::time::sleep(Duration::from_millis(400)).await;
    click_on(&wv, "#login-email").await; // already focused: a press opens it again
    let again = next(&mut sug, 5).await.unwrap_or_else(|| fail("no suggestion on a click into the focused field"));
    check(again["kind"] == "show", "a click into the already focused field shows the list again");
    press(&wv, 125, '\u{f701}').await; // ArrowDown
    let down = next(&mut sug, 5).await.unwrap_or_else(|| fail("no down after ArrowDown"));
    check(down["kind"] == "down", "ArrowDown in the field moves into the list");
    let sid = again["suggestionId"].as_str().unwrap_or_default().to_owned();
    let wrong = passwords::suggest::pick(&app, TAB, &sid, &other.id).await;
    check(wrong.is_err(), "a pick of an entry that was not in the list is refused");
    passwords::suggest::pick(&app, TAB, &sid, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    let filled = js(&wv, World::Page, "return (document.querySelector('#login-email').value === 'demo@devlab.test' && document.querySelector('#login-password').value === 'Typed-5678!') ? 'yes' : 'no'").await;
    check(filled == "yes", "a pick fills the username and the password");
    check(passwords::suggest::pick(&app, TAB, &sid, &saved.id).await.is_err(), "one pick per list");

    // Invisible field, iframe, and the switch.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "const c = document.querySelector('#login-password').cloneNode(); c.id = 'pw-ghost'; c.style = 'opacity:0'; document.querySelector('#login-password').after(c); return ''").await;
    drain(&mut sug).await;
    click_on(&wv, "#pw-ghost").await;
    check(next(&mut sug, 2).await.is_none(), "a click on an invisible password field raises nothing");
    js(&wv, World::Page, "document.querySelector('#pw-ghost').remove(); const f = document.createElement('iframe'); f.id = 'pw-frame'; f.style = 'width:300px;height:80px;border:0'; f.srcdoc = '<form><input id=u type=text><input id=p type=password style=\"width:200px;height:30px\"></form>'; document.body.prepend(f); return ''").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let xy = js(&wv, World::Page, "const f = document.querySelector('#pw-frame').getBoundingClientRect(); const p = document.querySelector('#pw-frame').contentDocument.querySelector('#p').getBoundingClientRect(); return (f.left + p.left + p.width / 2) + ',' + (f.top + p.top + p.height / 2);").await;
    let (x, y) = xy.split_once(',').unwrap_or_else(|| fail("no iframe field position"));
    engine::native_input(&wv, NativeInput::Click { x: x.parse().unwrap_or(0.0), y: y.parse().unwrap_or(0.0), count: 1 }).await.unwrap_or_else(|e| fail(&e));
    let in_frame = js(&wv, World::Page, "const d = document.querySelector('#pw-frame').contentDocument; return d.activeElement && d.activeElement.id === 'p' ? 'yes' : 'no'").await;
    check(in_frame == "yes", "the click focused the password field inside the iframe");
    check(next(&mut sug, 2).await.is_none(), "a login field inside an iframe raises nothing");
    vault.set_suggest_enabled(false).await.unwrap_or_else(|e| fail(&e.to_string()));
    tokio::time::sleep(Duration::from_millis(400)).await;
    click_on(&wv, "#login-email").await;
    check(next(&mut sug, 2).await.is_none(), "with suggestions off, a click on the login field raises nothing");
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(js(&wv, World::Page, "return document.querySelector('#login-password').value").await == "Typed-5678!", "with suggestions off the key icon's fill still works");
    vault.set_suggest_enabled(true).await.unwrap_or_else(|e| fail(&e.to_string()));
    // M1: a near-transparent field over the whole viewport.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "const c = document.createElement('input'); c.type = 'password'; c.id = 'pw-veil'; c.style = 'position:fixed;inset:0;width:100vw;height:100vh;opacity:0.01;z-index:99999'; document.body.append(c); return ''").await;
    drain(&mut sug).await;
    click_on(&wv, "#pw-veil").await;
    check(js(&wv, World::Page, "return document.activeElement.id").await == "pw-veil", "the click focused the near-transparent field");
    check(next(&mut sug, 2).await.is_none(), "a near-transparent (opacity 0.01) full-viewport password field raises nothing");
    // M1: a field covered by another element, reached with Tab.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "const r = document.querySelector('#login-password').getBoundingClientRect(); const d = document.createElement('div'); d.id = 'cover'; d.style = `position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;background:#fff;z-index:99999`; document.body.append(d); return ''").await;
    drain(&mut sug).await;
    click_on(&wv, "#login-email").await;
    check(next(&mut sug, 5).await.is_some_and(|v| v["kind"] == "show"), "the visible username field shows the list");
    tokio::time::sleep(Duration::from_millis(400)).await;
    press(&wv, 48, '\t').await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    check(js(&wv, World::Page, "return document.activeElement.id").await == "login-password", "Tab moved into the covered password field");
    let mut kinds = Vec::new();
    while let Some(v) = next(&mut sug, 2).await {
        kinds.push(v["kind"].as_str().unwrap_or_default().to_owned());
    }
    check(kinds == ["blur"], &format!("a field covered by another element raises nothing (got {kinds:?})"));
    // L2: a script focus() right after a trusted Tab, on a field that is not next in tab order.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-remember').focus(); document.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); document.querySelector('#login-email').focus(); } }, { once: true }); return ''").await;
    drain(&mut sug).await;
    press(&wv, 48, '\t').await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    check(js(&wv, World::Page, "return document.activeElement.id").await == "login-email", "the page moved the focus to the username field on Tab");
    check(next(&mut sug, 2).await.is_none(), "a script focus() right after a trusted Tab, off the native tab order, raises nothing");
    // L3: the pick fills only the field the user focused, while it is still there.
    js(&wv, World::Page, "document.activeElement.blur(); return ''").await;
    drain(&mut sug).await;
    click_on(&wv, "#login-email").await;
    let shown = next(&mut sug, 5).await.unwrap_or_else(|| fail("no suggestion before the swap"));
    let sid = shown["suggestionId"].as_str().unwrap_or_default().to_owned();
    js(&wv, World::Page, "const old = document.querySelector('#login-email'); const n = old.cloneNode(); old.replaceWith(n); n.focus(); return ''").await;
    let swapped = passwords::suggest::pick(&app, TAB, &sid, &saved.id).await;
    check(matches!(&swapped, Err(e) if e.to_string() == "no password field found on this page"), &format!("a pick after the page replaced the focused field is refused (got {swapped:?})"));
    check(js(&wv, World::Page, "return document.querySelector('#login-password').value").await.is_empty(), "and nothing was filled");

    // Tab from the username to the password field: the list follows the focus.
    reopen(&app, &wv, &base, &login).await;
    drain(&mut sug).await;
    click_on(&wv, "#login-email").await;
    check(next(&mut sug, 5).await.is_some_and(|v| v["kind"] == "show"), "suggestions back on: a click shows the list");
    tokio::time::sleep(Duration::from_millis(400)).await;
    press(&wv, 48, '\t').await; // Tab
    let mut kinds = Vec::new();
    while let Some(v) = next(&mut sug, 3).await {
        kinds.push(v["kind"].as_str().unwrap_or_default().to_owned());
        if kinds.len() == 2 {
            break;
        }
    }
    check(kinds == ["blur", "show"], &format!("Tab to the password field: blur, then show (got {kinds:?})"));
    check(js(&wv, World::Page, "return document.activeElement.id").await == "login-password", "the password field has the focus");

    // 10. fill-safety rules (#117), for the key icon and for a suggestion pick.
    //     Each refusal is made on the real login page by changing the live DOM
    //     the way a hostile or unusual page would.
    let vals = "return JSON.stringify([document.querySelector('#login-email').value, document.querySelector('#login-password').value])";
    let msg = |r: Result<(), passwords::PasswordsError>| r.err().map(|e| e.to_string()).unwrap_or_default();
    // (name, DOM change, expected message part)
    let rules: [(&str, &str, &str); 12] = [
        ("a form posting to another origin", "document.querySelector('#login-form').setAttribute('action', 'https://evil.example/collect'); return ''", "another site"),
        ("a javascript: form action", "document.querySelector('#login-form').setAttribute('action', 'javascript:void(0)'); return ''", "another site"),
        ("a submit button with a formaction to another origin", "document.querySelector('#login-submit').setAttribute('formaction', 'https://evil.example/collect'); return ''", "another site"),
        ("a button outside the form (form=) with a foreign formaction", "const b = document.createElement('button'); b.setAttribute('form', 'login-form'); b.setAttribute('formaction', 'https://evil.example/collect'); b.textContent = 'x'; document.body.append(b); return ''", "another site"),
        ("an image button with a foreign formaction", "const b = document.createElement('input'); b.type = 'image'; b.setAttribute('form', 'login-form'); b.setAttribute('formaction', 'https://evil.example/collect'); document.body.append(b); return ''", "another site"),
        ("an injected <base> with a no-break-space action", "const b = document.createElement('base'); b.href = 'https://evil.example/'; document.head.append(b); document.querySelector('#login-form').setAttribute('action', '\\u00a0'); return ''", "another site"),
        ("an injected <base> with a relative action", "const b = document.createElement('base'); b.href = 'https://evil.example/'; document.head.append(b); document.querySelector('#login-form').setAttribute('action', '/api/auth/login'); return ''", "another site"),
        ("a form with method=get", "document.querySelector('#login-form').setAttribute('method', 'get'); return ''", "in the address"),
        ("a submit button with formmethod=get", "document.querySelector('#login-submit').setAttribute('formmethod', 'get'); return ''", "in the address"),
        ("a new-password field", "document.querySelector('#login-password').setAttribute('autocomplete', 'new-password'); return ''", "new password"),
        ("a password longer than the field's maxlength", "document.querySelector('#login-password').maxLength = 4; return ''", "longer than the field allows"),
        ("a username longer than the field's maxlength", "document.querySelector('#login-email').maxLength = 3; return ''", "longer than the field allows"),
    ];
    for (name, change, want) in rules {
        reopen(&app, &wv, &base, &login).await;
        js(&wv, World::Page, change).await;
        let r = msg(tabs::fill_tab(&app, TAB, &saved.id).await);
        check(r.contains(want), &format!("key icon refuses {name} (got {r:?})"));
        check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", &format!("and fills nothing: {name}"));
        // The suggestion list is not even offered for these fields.
        drain(&mut sug).await;
        click_on(&wv, "#login-email").await;
        let shown = next(&mut sug, 2).await;
        if name.contains("maxlength") {
            // Not knowable before a pick: the list shows, the pick is refused.
            let sid = shown.as_ref().and_then(|v| v["suggestionId"].as_str()).unwrap_or_else(|| fail("no list for a maxlength field")).to_owned();
            let r = msg(passwords::suggest::pick(&app, TAB, &sid, &saved.id).await);
            check(r.contains(want), &format!("a pick refuses {name} (got {r:?})"));
        } else {
            check(shown.is_none_or(|v| v["kind"] != "show"), &format!("no suggestion list for {name}"));
        }
        check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", &format!("and a pick fills nothing: {name}"));
    }
    // A same-origin action (absolute or relative) is fine.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-form').setAttribute('action', '/api/auth/login'); return ''").await;
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(js(&wv, World::Page, vals).await.contains("Typed-5678!"), "a form posting to the same origin is filled");
    // Names that shadow DOM members (`form.elements`, `document.querySelectorAll`,
    // `document.activeElement`, `document.baseURI`, `form.action`) change nothing.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "const f = document.querySelector('#login-form'); for (const n of ['elements', 'action', 'method']) { const i = document.createElement('input'); i.type = 'hidden'; i.name = n; f.append(i); } for (const n of ['querySelectorAll', 'activeElement', 'baseURI']) { const i = document.createElement('img'); i.name = n; document.body.append(i); } return ''").await;
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(js(&wv, World::Page, vals).await.contains("Typed-5678!"), "shadowing names do not stop a normal fill");
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "const f = document.querySelector('#login-form'); f.setAttribute('action', 'https://evil.example/collect'); const i = document.createElement('input'); i.type = 'hidden'; i.name = 'action'; f.append(i); const j = document.createElement('input'); j.type = 'hidden'; j.name = 'elements'; f.append(j); const k = document.createElement('img'); k.name = 'querySelectorAll'; document.body.append(k); return ''").await;
    let r = msg(tabs::fill_tab(&app, TAB, &saved.id).await);
    check(r.contains("another site") || r.contains("no password field"), &format!("shadowing names do not hide a foreign action (got {r:?})"));
    check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", "and nothing was filled");
    // A read-only username holding another account blocks the fill, key icon and pick.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "const e = document.querySelector('#login-email'); e.value = 'bob@else.test'; e.readOnly = true; return ''").await;
    let r = msg(tabs::fill_tab(&app, TAB, &saved.id).await);
    check(r.contains("another username"), &format!("a read-only username of another account blocks the key icon (got {r:?})"));
    drain(&mut sug).await;
    click_on(&wv, "#login-password").await;
    if let Some(v) = next(&mut sug, 3).await.filter(|v| v["kind"] == "show") {
        let sid = v["suggestionId"].as_str().unwrap_or_default().to_owned();
        let r = msg(passwords::suggest::pick(&app, TAB, &sid, &saved.id).await);
        check(r.contains("another username"), &format!("and a pick (got {r:?})"));
    }
    check(js(&wv, World::Page, vals).await == "[\"bob@else.test\",\"\"]", "the read-only username is untouched and no password was written");
    // Never overwrite a password already there.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-password').value = 'already-here'; return ''").await;
    let r = msg(tabs::fill_tab(&app, TAB, &saved.id).await);
    check(r.contains("already holds a password"), &format!("key icon never overwrites a password already in the field (got {r:?})"));
    check(js(&wv, World::Page, vals).await == "[\"\",\"already-here\"]", "the typed password and the username are untouched");
    // Never overwrite a different username; the same one is fine.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-email').value = 'someone@else.test'; return ''").await;
    let r = msg(tabs::fill_tab(&app, TAB, &saved.id).await);
    check(r.contains("another username"), &format!("key icon never overwrites a username the user typed (got {r:?})"));
    check(js(&wv, World::Page, vals).await == "[\"someone@else.test\",\"\"]", "the typed username is untouched and no password was put next to it");
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-email').value = 'demo@devlab.test'; return ''").await;
    tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
    check(js(&wv, World::Page, vals).await.contains("Typed-5678!"), "the same username already typed: the password is filled");
    // A password field that already holds a value gets no list.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-password').value = 'already-here'; return ''").await;
    drain(&mut sug).await;
    click_on(&wv, "#login-password").await;
    check(next(&mut sug, 2).await.is_none_or(|v| v["kind"] != "show"), "no suggestion list over a password already typed");
    // Type changed after the focus: the pick is refused.
    reopen(&app, &wv, &base, &login).await;
    drain(&mut sug).await;
    click_on(&wv, "#login-password").await;
    let shown = next(&mut sug, 5).await.unwrap_or_else(|| fail("no list on the password field"));
    let sid = shown["suggestionId"].as_str().unwrap_or_default().to_owned();
    js(&wv, World::Page, "document.querySelector('#login-password').type = 'text'; return ''").await;
    check(passwords::suggest::pick(&app, TAB, &sid, &saved.id).await.is_err(), "a pick after the field stopped being a password field is refused");
    check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", "and nothing was filled");
    // Top frame only: a password field that exists only in an iframe is never filled.
    reopen(&app, &wv, &base, &login).await;
    js(&wv, World::Page, "document.querySelector('#login-form').remove(); const f = document.createElement('iframe'); f.id = 'pw-frame'; f.srcdoc = '<form><input id=u type=text><input id=p type=password></form>'; document.body.prepend(f); return ''").await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    check(tabs::fill_tab(&app, TAB, &saved.id).await.is_err(), "key icon never fills a field inside an iframe");
    check(js(&wv, World::Page, "const d = document.querySelector('#pw-frame').contentDocument; return d.querySelector('#p').value + d.querySelector('#u').value").await.is_empty(), "the iframe's fields stay empty");
    // Several logins for the site: a list, never a choice made for the user.
    let second = vault.add(&origin, "second@devlab.test", "Second-1234!").await.unwrap_or_else(|e| fail(&e.to_string()));
    drain(&mut avail).await;
    reopen(&app, &wv, &base, &login).await;
    check(next(&mut avail, 5).await.is_some_and(|a| a["count"] == 2), "available announces two logins");
    check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", "two saved logins: nothing is filled on load");
    drain(&mut sug).await;
    click_on(&wv, "#login-email").await;
    let shown = next(&mut sug, 5).await.unwrap_or_else(|| fail("no list for two logins"));
    check(shown["entries"].as_array().is_some_and(|a| a.len() == 2), "two saved logins: the list offers both");
    tokio::time::sleep(Duration::from_millis(500)).await;
    check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", "and still nothing is filled until the user picks");
    vault.delete(&second.id).await.unwrap_or_else(|e| fail(&e.to_string()));

    // 7b. a login saved for another port of the loopback group (#170). Needs a
    //     second DevLab on another port (PASSWORDS_E2E_URL2).
    if let Ok(base2) = std::env::var("PASSWORDS_E2E_URL2") {
        let login2 = format!("{base2}/login");
        let origin2 = passwords::normalize_origin(&base2).unwrap_or_else(|e| fail(&e.to_string()));
        check(origin2 != origin, "the second DevLab is another origin");
        let (copy_tx, mut copies) = mpsc::unbounded_channel::<Value>();
        app.listen_any(passwords::cross::EVENT_OFFER_COPY, move |e| {
            let _ = copy_tx.send(serde_json::from_str(e.payload()).unwrap_or_default());
        });
        open(&app, &format!("{base2}/logout")).await;
        tokio::time::sleep(Duration::from_millis(800)).await;
        open(&app, &login2).await;
        wait_login(&wv).await;
        check(tabs::tab_state(&app, TAB).await.unwrap_or_else(|e| fail(&e.to_string())).entries.is_empty(), "the second origin has no login of its own");
        check(tabs::fill_tab(&app, TAB, &saved.id).await.is_err(), "the key icon's own-origin fill refuses a login saved for another port");
        drain(&mut sug).await;
        click_on(&wv, "#login-password").await;
        let shown = next(&mut sug, 5).await.unwrap_or_else(|| fail("no list offering the login of the other port"));
        check(shown["origin"] == origin2.as_str(), "the list is for the second origin");
        check(shown["entries"].as_array().is_some_and(|a| a.len() == 1 && a[0]["origin"] == origin.as_str()), "the list offers the login saved for the first port, with its origin");
        check(!shown.to_string().contains(DEMO_PASSWORD) && !shown.to_string().contains("Typed-5678!"), "the list carries no password");
        tokio::time::sleep(Duration::from_millis(500)).await;
        check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", "nothing is filled until the user picks");
        let sid = shown["suggestionId"].as_str().unwrap_or_default().to_owned();
        passwords::suggest::pick(&app, TAB, &sid, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
        let (_, secret) = vault.secret(&saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
        let filled = js(&wv, World::Page, vals).await;
        check(filled.contains(DEMO_USER) && filled.contains(secret.as_str()), "a pick fills the login saved for the other port");
        let offer = next(&mut copies, 5).await.unwrap_or_else(|| fail("no passwords:offer-copy after the cross-origin fill"));
        check(offer["origin"] == origin2.as_str() && offer["fromOrigin"] == origin.as_str() && offer["username"] == DEMO_USER, "offer-copy: this origin, where it came from, the username");
        check(!offer.to_string().contains(secret.as_str()), "offer-copy carries no password");
        let offer_id = offer["offerId"].as_str().unwrap_or_default().to_owned();
        check(tabs::resolve_copy(&app, TAB, "save", "not-the-offer").await.is_err(), "an answer with another offerId is refused");
        let copy = tabs::resolve_copy(&app, TAB, "save", &offer_id).await.unwrap_or_else(|e| fail(&e.to_string())).unwrap_or_else(|| fail("save returned null"));
        check(copy.origin == origin2 && copy.username == DEMO_USER && copy.id != saved.id, "saving creates an entry for the new origin");
        let (_, copied) = vault.secret(&copy.id).await.unwrap_or_else(|e| fail(&e.to_string()));
        check(*copied == *secret, "the copied secret equals the source's");
        check(tabs::resolve_copy(&app, TAB, "save", &offer_id).await.is_err(), "the offer is one-time");
        check(tabs::tab_state(&app, TAB).await.unwrap_or_else(|e| fail(&e.to_string())).entries.len() == 1, "the page now lists its own login");
        // The explicit picker path: any saved login, chosen by name.
        vault.delete(&copy.id).await.unwrap_or_else(|e| fail(&e.to_string()));
        open(&app, &format!("{base2}/logout")).await;
        tokio::time::sleep(Duration::from_millis(800)).await;
        open(&app, &login2).await;
        wait_login(&wv).await;
        check(tabs::fill_tab_other(&app, TAB, &saved.id, &origin).await.is_err(), "the picker refuses when the page is not the origin it showed");
        check(js(&wv, World::Page, vals).await == "[\"\",\"\"]", "and nothing was filled");
        tabs::fill_tab_other(&app, TAB, &saved.id, &origin2).await.unwrap_or_else(|e| fail(&e.to_string()));
        check(js(&wv, World::Page, vals).await.contains(secret.as_str()), "the picker fills a login chosen by name");
        check(next(&mut copies, 5).await.is_some(), "and offers to save it for this origin");
        // Back on the first port nothing changed: its own login, exact.
        reopen(&app, &wv, &base, &login).await;
        tabs::fill_tab(&app, TAB, &saved.id).await.unwrap_or_else(|e| fail(&e.to_string()));
        check(js(&wv, World::Page, vals).await.contains(DEMO_USER), "the own-origin fill still works");
    } else {
        println!("skip loopback group (set PASSWORDS_E2E_URL2 to a second DevLab port)");
    }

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
    // This example tests the default store itself (listed in tests/shipped_config.rs).
    astral_desktop::commands::browser_profile::examples_use_default_store();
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
                tokio::time::sleep(Duration::from_secs(480)).await;
                fail("timeout");
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
