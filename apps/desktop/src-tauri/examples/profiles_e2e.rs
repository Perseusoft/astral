//! End-to-end check of per-panel data profiles against real WKWebView panels.
//!
//! Not a `cargo test`: it needs a window server. Run by hand (macOS 14+):
//!
//! ```text
//! HOME=$(mktemp -d) cargo run -p astral-desktop --example profiles_e2e
//! ```
//!
//! `HOME` is overridden so the profile index goes to a scratch directory. The
//! WebKit stores themselves live under `~/Library/WebKit/profiles_e2e/` of that
//! HOME (WebKit resolves the home directory itself, so check with `ls`).
//!
//! Serves a page on 127.0.0.1 (random port) from inside the example, opens
//! panels through the real `browser_tab_open` with each profile, writes and
//! reads cookies and localStorage with JavaScript, and checks isolation:
//! ephemeral jars die with the tab, project A is invisible to project B and to
//! the default jar, and the default jar is unaffected. Then clears site data
//! on a project tab and deletes a project store. Prints one line per check;
//! exits 1 on the first failure.
//!
//! Then run it again with `PROFILES_E2E_PROBE=1`: it removes every data store
//! left behind, which is the half of a delete WebKit defers to the next launch.

#![allow(clippy::doc_markdown, clippy::many_single_char_names, clippy::unnecessary_wraps)]

// WebKit data stores (`dataStoreForIdentifier:`) exist only on macOS; elsewhere
// the example builds to a stub so `cargo check --all-targets` stays green (#34).
#[cfg(not(target_os = "macos"))]
fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    eprintln!("profiles_e2e drives WKWebView data stores and runs on macOS only");
}

#[cfg(target_os = "macos")]
use std::time::Duration;

#[cfg(target_os = "macos")]
use astral_desktop::commands::{browser, browser_profile, browser_site_data};
#[cfg(target_os = "macos")]
use astral_desktop::devmcp::engine as webkit;
#[cfg(target_os = "macos")]
use serde_json::json;
#[cfg(target_os = "macos")]
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[cfg(target_os = "macos")]
fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

#[cfg(target_os = "macos")]
async fn serve() -> u16 {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else { continue };
            tokio::spawn(async move {
                let mut buf = [0u8; 4096];
                let _ = sock.read(&mut buf).await;
                let body = "<!doctype html><title>profiles</title><p>profiles e2e</p>";
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            });
        }
    });
    port
}

#[cfg(target_os = "macos")]
fn profile(v: serde_json::Value) -> Option<browser_profile::ProfileRequest> {
    Some(serde_json::from_value(v).unwrap())
}

#[cfg(target_os = "macos")]
async fn open(app: &tauri::AppHandle, tab: &str, url: &str, p: Option<browser_profile::ProfileRequest>) -> Result<tauri::Webview, String> {
    use tauri::Manager;
    browser::browser_tab_open(app.clone(), tab.into(), Some(url.into()), 0.0, 40.0, 600.0, 400.0, p).await?;
    // Let the document load.
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if let Some(wv) = app.get_webview(&format!("astral-tab-{tab}")) {
            if let Ok(Some(t)) = webkit::call_js(&wv, webkit::World::Page, "return document.readyState".into(), vec![], Duration::from_secs(2)).await {
                if t == "complete" {
                    return Ok(wv);
                }
            }
        }
    }
    Err(format!("{tab} did not load"))
}

#[cfg(target_os = "macos")]
async fn js(wv: &tauri::Webview, body: &str) -> String {
    webkit::call_js(wv, webkit::World::Page, body.into(), vec![], Duration::from_secs(5)).await.unwrap().unwrap_or_default()
}

/// Cookie and localStorage value `k` as seen by this tab: `"<cookie>|<local>"`.
#[cfg(target_os = "macos")]
async fn read(wv: &tauri::Webview, k: &str) -> String {
    js(wv, &format!(
        "const c = document.cookie.split('; ').find(x => x.startsWith('{k}=')); \
         return (c ? c.split('=')[1] : '-') + '|' + (localStorage.getItem('{k}') ?? '-');"
    ))
    .await
}

#[cfg(target_os = "macos")]
async fn write(wv: &tauri::Webview, k: &str, v: &str) {
    js(wv, &format!("document.cookie = '{k}={v}; max-age=3600; path=/'; localStorage.setItem('{k}', '{v}'); return 'ok';")).await;
}

#[cfg(target_os = "macos")]
async fn close(app: &tauri::AppHandle, tab: &str) {
    browser::browser_tab_close(app.clone(), tab.into()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
}

#[cfg(target_os = "macos")]
async fn scenario(app: tauri::AppHandle) {
    let port = serve().await;
    let url = format!("http://127.0.0.1:{port}/");

    // Second run: a store no webview has used this session can be removed.
    if std::env::var_os("PROFILES_E2E_PROBE").is_some() {
        let ids = app.fetch_data_store_identifiers().await.unwrap_or_default();
        println!("INFO stores at start: {}", ids.len());
        // A deleted project's cookies must not come back at the next launch
        // (they used to: `removeDataStoreForIdentifier:` left them in the
        // network process, which flushed them back to disk).
        if ids.contains(&browser_profile::profile_uuid("proj-b")) {
            let c = browser_profile::project_store_contents(&app, "proj-b").await;
            check("next launch: deleted project B has no cookies", c.as_ref().is_ok_and(|c| c.cookies.is_empty()), &format!("{c:?}"));
        }
        for id in ids {
            let r = app.remove_data_store(id).await;
            check(&format!("next launch: remove store {}", browser_profile::format_uuid(&id)), r.is_ok(), &format!("{r:?}"));
        }
        println!("ALL PASS");
        app.exit(0);
        return;
    }
    check("macOS 14+ (project profiles available)", browser_profile::project_profiles_supported(), "this check needs macOS 14");

    // Default jar: a baseline value.
    let d = open(&app, "panel-default", &url, None).await.expect("default");
    write(&d, "d", "1").await;
    check("default tab reads its own write", read(&d, "d").await == "1|1", &read(&d, "d").await);

    // Ephemeral: private, and gone when the tab closes.
    let e = open(&app, "panel-eph", &url, profile(json!({"kind": "ephemeral"}))).await.expect("ephemeral");
    check("ephemeral tab does not see the default jar", read(&e, "d").await == "-|-", &read(&e, "d").await);
    write(&e, "e", "1").await;
    check("ephemeral tab reads its own write", read(&e, "e").await == "1|1", &read(&e, "e").await);
    check("default tab does not see the ephemeral write", read(&d, "e").await == "-|-", &read(&d, "e").await);
    check("profile is recorded for list_tabs", browser_profile::profile_of("panel-eph") == astral_mcp::server::TabProfile::Ephemeral, "");
    close(&app, "panel-eph").await;
    let e2 = open(&app, "panel-eph2", &url, profile(json!({"kind": "ephemeral"}))).await.expect("ephemeral 2");
    check("ephemeral cookie does not persist after close/reopen", read(&e2, "e").await == "-|-", &read(&e2, "e").await);
    close(&app, "panel-eph2").await;

    // Projects: isolated from each other and from the default jar, persistent.
    let a = open(&app, "panel-a", &url, profile(json!({"kind": "project", "id": "Proj-A", "label": "Project A"}))).await.expect("project a");
    check("project A does not see the default jar", read(&a, "d").await == "-|-", &read(&a, "d").await);
    write(&a, "a", "1").await;
    check("project A reads its own write", read(&a, "a").await == "1|1", &read(&a, "a").await);
    let b = open(&app, "panel-b", &url, profile(json!({"kind": "project", "id": "proj-b"}))).await.expect("project b");
    check("project B does not see project A", read(&b, "a").await == "-|-", &read(&b, "a").await);
    check("default does not see project A", read(&d, "a").await == "-|-", &read(&d, "a").await);
    let a_same = open(&app, "panel-a-2", &url, profile(json!({"kind": "project", "id": "proj-a"}))).await.expect("project a again");
    check("a second tab on project A (case-insensitive id) shares A's jar", read(&a_same, "a").await == "1|1", &read(&a_same, "a").await);
    close(&app, "panel-a-2").await;

    // Re-opening an existing tab with another profile is refused.
    let r = browser::browser_tab_open(app.clone(), "panel-a".into(), None, 0.0, 40.0, 600.0, 400.0, profile(json!({"kind": "ephemeral"}))).await;
    check("re-opening a tab with a different profile is refused", r.is_err(), &format!("{r:?}"));

    let refused = browser_profile::delete_profile(&app, "proj-a").await;
    check("deleting a profile in use is refused", refused.as_ref().is_err_and(|e| e.contains("in use")), &format!("{refused:?}"));

    close(&app, "panel-a").await;
    let a2 = open(&app, "panel-a3", &url, profile(json!({"kind": "project", "id": "proj-a"}))).await.expect("project a reopen");
    check("project A persists across close/reopen", read(&a2, "a").await == "1|1", &read(&a2, "a").await);

    // Clear site data on project A: cookies only, then everything.
    let cleared = browser_site_data::clear_webview(&a2, "127.0.0.1".into(), vec![browser_site_data::SiteDataKind::Cookies]).await;
    check("clear cookies on project A matched the 127.0.0.1 record", cleared.as_ref().is_ok_and(|c| c.iter().any(|n| n == "127.0.0.1")), &format!("{cleared:?}"));
    check("…removed A's cookie but kept its localStorage", read(&a2, "a").await == "-|1", &read(&a2, "a").await);
    // The store is held by a live tab: check the network process's cookie
    // storage itself, and a second tab on the same jar, not just this page.
    let c = browser_profile::project_store_contents(&app, "proj-a").await;
    check("…A's cookie store (held by a live tab) is empty", c.as_ref().is_ok_and(|c| c.cookies.is_empty()), &format!("{c:?}"));
    let a4 = open(&app, "panel-a4", &url, profile(json!({"kind": "project", "id": "proj-a"}))).await.expect("project a, fresh tab");
    check("…a fresh tab on A sees no cookie either", read(&a4, "a").await == "-|1", &read(&a4, "a").await);
    close(&app, "panel-a4").await;
    check("…and did not touch the default jar", read(&d, "d").await == "1|1", &read(&d, "d").await);
    let cleared = browser_site_data::clear_webview(&a2, "127.0.0.1".into(), vec![browser_site_data::SiteDataKind::All]).await;
    check("clear all on project A", cleared.is_ok(), &format!("{cleared:?}"));
    // localStorage held in the live document survives until a reload; WebKit
    // clears the backing store. Reload and look again.
    let hr = browser_site_data::hard_reload_webview(&a2).await;
    check("hard reload (reloadFromOrigin)", hr.is_ok(), &format!("{hr:?}"));
    tokio::time::sleep(Duration::from_secs(1)).await;
    check("…localStorage gone after clear-all + reload", read(&a2, "a").await == "-|-", &read(&a2, "a").await);
    check("default still unaffected", read(&d, "d").await == "1|1", &read(&d, "d").await);
    close(&app, "panel-a3").await;
    close(&app, "panel-b").await;

    // Delete project B's store.
    let ids = app.fetch_data_store_identifiers().await.unwrap_or_default();
    let b_uuid = browser_profile::profile_uuid("proj-b");
    check("WebKit knows project B's store", ids.contains(&b_uuid), &format!("{} stores", ids.len()));
    // A closed WKWebView is released asynchronously; give WebKit a moment.
    tokio::time::sleep(Duration::from_secs(2)).await;
    // WebKit keeps a store this session used until the app quits, so the
    // delete wipes it now and removes it at the next launch (PROFILES_E2E_PROBE
    // run below proves the removal half).
    let del = browser_profile::delete_profile(&app, "proj-b").await;
    println!("INFO first delete: {del:?}");
    check(
        "delete project B: wiped (verified) and removed or removal deferred",
        del.as_ref().is_ok_and(|d| d.wiped && d.warning.is_none() && (d.removed_store || d.removal_pending_restart)),
        &format!("{del:?}"),
    );
    let b2 = open(&app, "panel-b2", &url, profile(json!({"kind": "project", "id": "proj-b"}))).await.expect("project b reopen");
    write(&b2, "b", "1").await;
    close(&app, "panel-b2").await;
    let del = browser_profile::delete_profile(&app, "proj-b").await;
    println!("INFO second delete: {del:?}");
    check("delete project B again: wiped (verified)", del.as_ref().is_ok_and(|d| d.wiped && d.warning.is_none()), &format!("{del:?}"));
    let c = browser_profile::project_store_contents(&app, "proj-b").await;
    check("…B's cookie store is empty after the delete", c.as_ref().is_ok_and(|c| c.cookies.is_empty()), &format!("{c:?}"));
    let b3 = open(&app, "panel-b3", &url, profile(json!({"kind": "project", "id": "proj-b"}))).await.expect("project b reopen 2");
    check("…a deleted project's jar is empty when reopened", read(&b3, "b").await == "-|-", &read(&b3, "b").await);
    close(&app, "panel-b3").await;

    if let Some(home) = std::env::var_os("HOME") {
        println!("INFO stores on disk: {:?}", std::fs::read_dir(std::path::Path::new(&home).join("Library/WebKit")).map(|d| d.flatten().map(|e| e.path()).collect::<Vec<_>>()));
    }
    println!("ALL PASS");
    app.exit(0);
}

#[cfg(target_os = "macos")]
fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    // This example tests the default store itself (listed in tests/shipped_config.rs).
    astral_desktop::commands::browser_profile::examples_use_default_store();
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(120)).await;
                println!("FAIL timeout");
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
