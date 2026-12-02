//! End-to-end check of find in page (#156) against a real tab webview and
//! DevLab's `/article.html`: `browser_find` finds a word that appears many
//! times (the count agrees with an independent count over the page's
//! `innerText`), returns context snippets, `next`/`prev` wrap around and
//! scroll, options narrow the matches, `clear` removes the highlights and
//! the page DOM is never changed. No Developer mode and no MCP bridge: the
//! tab is opened with `browser_tab_open`, as the UI does.
//!
//! ```text
//! node tools/devlab/server.mjs --port 4556 &
//! cargo build -p astral-desktop --example find_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   FIND_E2E_URL=http://127.0.0.1:4556 target/debug/examples/find_e2e
//! ```
//!
//! Needs a window server (Xvfb on Linux). Prints one line per check; exits 1
//! on the first failure.

use std::path::PathBuf;
use std::time::Duration;

use astral_desktop::commands::browser_find::{self, FindOptions, FindStep, FindTarget};
use astral_desktop::devmcp::engine::{self, World};
use tauri::Manager as _;

const TAB: &str = "find-e2e";

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

/// Evaluate an expression in the tab's isolated world.
async fn eval(app: &tauri::AppHandle, expr: &str) -> String {
    let wv = app.get_webview(&format!("astral-tab-{TAB}")).expect("the tab's webview");
    engine::call_js(&wv, World::Isolated, format!("return String({expr});"), Vec::new(), Duration::from_secs(5)).await.expect("eval").unwrap_or_default()
}

async fn scenario(app: tauri::AppHandle) {
    let base = std::env::var("FIND_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4556".into());
    let url = format!("{base}/article.html");
    let opened = astral_desktop::commands::browser::browser_tab_open(app.clone(), TAB.into(), Some(url), 0.0, 40.0, 1000.0, 760.0, None).await;
    check("browser_tab_open opens DevLab's article", opened.is_ok(), &format!("{opened:?}"));
    for _ in 0..40 {
        if eval(&app, "document.readyState").await == "complete" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    tokio::time::sleep(Duration::from_millis(500)).await;

    let html_before = eval(&app, "document.documentElement.outerHTML.length").await;
    let expected: usize = eval(&app, "(document.body.innerText.match(/\\bthe\\b/gi) || []).length").await.parse().unwrap_or(0);
    check("the article has the word several times", expected >= 3, &expected.to_string());

    let word = FindOptions { match_case: false, whole_word: true };
    let r = browser_find::find(&app, TAB, "the", word).await;
    let r = r.unwrap_or_else(|e| {
        check("browser_find answers", false, &e);
        unreachable!()
    });
    check("count agrees with an independent count of the visible text", usize::try_from(r.count).ok() == Some(expected), &format!("{} vs {expected}", r.count));
    check("the first match is current", r.current == 0 && r.matches.len() == r.count as usize, &format!("{}", r.current));
    check("the page has the highlight API (or reports the selection fallback)", r.highlight || eval(&app, "getSelection().toString()").await.to_lowercase() == "the", &format!("{}", r.highlight));
    println!("      highlight API: {}", r.highlight);
    if r.highlight {
        check("the matches are in the page's highlight registry", eval(&app, "CSS.highlights.has('astral-find-current') && CSS.highlights.has('astral-find')").await == "true", "");
    }
    let m = &r.matches[0].snippet;
    check("snippets carry the match and context", m.r#match.eq_ignore_ascii_case("the") && (m.before.len() + m.after.len()) > 10, &format!("{m:?}"));
    check("y positions are fractions", r.matches.iter().all(|m| (0.0..=1.0).contains(&m.y)), "");

    let n1 = browser_find::go(&app, TAB, FindTarget::Step(FindStep::Next)).await.expect("next");
    check("go(next) moves to the second match", n1.current == 1 && n1.count == r.count, &format!("{n1:?}"));
    let p = browser_find::go(&app, TAB, FindTarget::Step(FindStep::Prev)).await.expect("prev");
    let p2 = browser_find::go(&app, TAB, FindTarget::Step(FindStep::Prev)).await.expect("prev wraps");
    check("go(prev) wraps to the last match", p.current == 0 && i64::from(p2.current) == i64::from(r.count) - 1, &format!("{p:?} {p2:?}"));
    let last = r.matches.last().map_or(0.0, |m| m.y);
    check("the last match's y agrees with the list", (p2.y - last).abs() < 0.02, &format!("{} vs {last}", p2.y));
    let j = browser_find::go(&app, TAB, FindTarget::Index(2)).await.expect("go 2");
    check("go(index) jumps and scrolls the page", j.current == 2, &format!("{j:?}"));

    let exact = browser_find::find(&app, TAB, "THE", FindOptions { match_case: true, whole_word: true }).await.expect("matchCase");
    check("matchCase narrows the matches", exact.count < r.count, &format!("{} vs {}", exact.count, r.count));
    let none = browser_find::find(&app, TAB, "zzzz-no-such-word", FindOptions::default()).await.expect("no match");
    check("no match: count 0, current -1", none.count == 0 && none.current == -1 && none.matches.is_empty(), &format!("{none:?}"));

    browser_find::find(&app, TAB, "the", FindOptions::default()).await.expect("again");
    browser_find::clear(&app, TAB).await.expect("clear");
    if r.highlight {
        check("clear removes the highlights", eval(&app, "CSS.highlights.has('astral-find') || CSS.highlights.has('astral-find-current')").await == "false", "");
    }
    let after = browser_find::go(&app, TAB, FindTarget::Step(FindStep::Next)).await.expect("next after clear");
    check("clear forgets the matches", after.current == -1, &format!("{after:?}"));
    let cleared = browser_find::find(&app, TAB, "", FindOptions::default()).await.expect("empty");
    check("an empty query clears", cleared.count == 0, &format!("{cleared:?}"));
    let html_after = eval(&app, "document.documentElement.outerHTML.length").await;
    check("the page DOM was never changed", html_before == html_after, &format!("{html_before} vs {html_after}"));
    std::process::exit(0);
}

fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    let _home = PathBuf::from(std::env::var("HOME").expect("HOME"));
    tauri::Builder::default()
        .setup(|app| {
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h).await;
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
