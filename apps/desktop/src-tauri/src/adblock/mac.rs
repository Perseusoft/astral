//! The WebKit half (macOS): compile content rule lists into a
//! `WKContentRuleListStore` and put them on, or take them off, a tab's
//! `WKUserContentController`.
//!
//! Everything here runs on the main thread. The compiled `WKContentRuleList`s are
//! not `Send`, so they live in a main-thread `thread_local`; only plain data
//! crosses to this module and back.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::MainThreadMarker;
use objc2_foundation::{NSArray, NSError, NSString, NSURL};
use objc2_web_kit::{WKContentRuleList, WKContentRuleListStore, WKWebView};
use tauri::AppHandle;

/// Every compiled list this module makes is named `astral-<set hash>-<n>`.
pub const ID_PREFIX: &str = "astral-";

thread_local! {
    /// The lists tabs get.
    static LISTS: RefCell<Vec<Retained<WKContentRuleList>>> = const { RefCell::new(Vec::new()) };
    /// Lists compiled (or looked up) for a set that is not committed yet.
    static STAGED: RefCell<HashMap<String, Retained<WKContentRuleList>>> = RefCell::new(HashMap::new());
}

type Reply = tokio::sync::oneshot::Sender<Result<(), String>>;

/// Delete compiled lists of earlier sets (their identifiers carry another hash).
/// Only called with the pipeline lock held, so no set is being staged meanwhile.
fn remove_stale(store: &Retained<WKContentRuleListStore>, keep: Vec<String>) {
    let remover = store.clone();
    let handler = RcBlock::new(move |ids: *mut NSArray<NSString>| {
        // SAFETY: WebKit hands a live array (or null) for the duration of the call.
        let Some(ids) = (unsafe { ids.as_ref() }) else { return };
        for id in ids.iter() {
            let name = id.to_string();
            if name.starts_with(ID_PREFIX) && !keep.contains(&name) {
                let ignore = RcBlock::new(|_: *mut NSError| {});
                // SAFETY: main thread; `id` is a live NSString.
                unsafe { remover.removeContentRuleListForIdentifier_completionHandler(Some(&id), Some(&ignore)) };
            }
        }
    });
    // SAFETY: main thread (callers run there or inside a completion handler delivered there).
    unsafe { store.getAvailableContentRuleListIdentifiers(Some(&handler)) };
}

fn describe(err: *mut NSError) -> String {
    // SAFETY: WebKit passes a live NSError (or null) to the completion handler.
    match unsafe { err.as_ref() } {
        Some(e) => e.localizedDescription().to_string(),
        None => "WebKit gave no reason".to_owned(),
    }
}

/// Make the rule list named `id` ready and keep it aside (staged) for [`commit`]. The
/// list is looked up first (an earlier run may have compiled it); with `None` for the
/// rules it must already be compiled, else this fails: that is how a start-up skips
/// converting the lists again. With `Some(json)` exactly one WebKit compile runs and
/// the JSON is dropped as soon as it finishes, so the caller can feed the chunks one
/// at a time. Completes on the main thread's own time; the caller just awaits.
pub async fn stage(app: &AppHandle, store_dir: PathBuf, id: String, json: Option<String>) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || stage_on_main(&store_dir, id, json, tx)).map_err(|e| format!("could not reach the main thread: {e}"))?;
    match tokio::time::timeout(Duration::from_secs(300), rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("WebKit dropped the compile request".into()),
        Err(_) => Err("WebKit took more than 5 minutes to compile a rule list".into()),
    }
}

/// Make the staged lists named in `keep` (in that order) the ones tabs get, and delete
/// every other compiled list of ours from the store. `keep` empty clears the lists.
pub async fn commit(app: &AppHandle, store_dir: PathBuf, keep: Vec<String>) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let result = (|| {
            let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
            let store = open_store(&store_dir, mtm)?;
            let all: Result<Vec<_>, String> = STAGED.with(|s| {
                let staged = s.borrow();
                keep.iter().map(|id| staged.get(id).cloned().ok_or_else(|| format!("rule list {id} was not compiled"))).collect()
            });
            let all = all?;
            LISTS.with(|l| *l.borrow_mut() = all);
            STAGED.with(|s| s.borrow_mut().clear());
            remove_stale(&store, keep);
            Ok(())
        })();
        let _ = tx.send(result);
    })
    .map_err(|e| format!("could not reach the main thread: {e}"))?;
    rx.await.map_err(|_| "the main thread dropped the commit".to_owned())?
}

/// Forget what a failed or abandoned compile staged.
pub fn discard(app: &AppHandle) {
    let _ = app.run_on_main_thread(|| STAGED.with(|s| s.borrow_mut().clear()));
}

fn open_store(store_dir: &std::path::Path, mtm: MainThreadMarker) -> Result<Retained<WKContentRuleListStore>, String> {
    std::fs::create_dir_all(store_dir).map_err(|e| format!("could not create the rule list store: {e}"))?;
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&store_dir.to_string_lossy()), true);
    // SAFETY: main thread (the marker proves it); `url` is a live file URL.
    unsafe { WKContentRuleListStore::storeWithURL(Some(&url), mtm) }.ok_or_else(|| "WebKit would not open the rule list store".to_owned())
}

fn stage_on_main(store_dir: &std::path::Path, id: String, json: Option<String>, tx: Reply) {
    let Some(mtm) = MainThreadMarker::new() else {
        let _ = tx.send(Err("not on the main thread".into()));
        return;
    };
    let store = match open_store(store_dir, mtm) {
        Ok(s) => s,
        Err(e) => {
            let _ = tx.send(Err(e));
            return;
        }
    };
    let tx = Rc::new(RefCell::new(Some(tx)));
    let finish = {
        let (tx, id) = (Rc::clone(&tx), id.clone());
        move |result: Result<Retained<WKContentRuleList>, String>| {
            let outcome = result.map(|list| STAGED.with(|s| drop(s.borrow_mut().insert(id.clone(), list))));
            if let Some(tx) = tx.borrow_mut().take() {
                let _ = tx.send(outcome);
            }
        }
    };
    let finish = Rc::new(finish);
    let id_ns = NSString::from_str(&id);
    // The JSON becomes an NSString only if the lookup misses, and is released the moment
    // the compile answers.
    let json = Rc::new(RefCell::new(json));
    let (st, id_for_compile) = (store.clone(), id_ns.clone());
    let after_lookup = RcBlock::new(move |found: *mut WKContentRuleList, _not_found: *mut NSError| {
        // SAFETY: a non-null pointer is a live list owned by the store; retain it.
        if let Some(list) = unsafe { Retained::retain(found) } {
            finish(Ok(list));
            return;
        }
        let Some(json) = json.borrow_mut().take() else {
            finish(Err("a rule list that should be compiled is missing".into()));
            return;
        };
        let json_ns = NSString::from_str(&json);
        drop(json);
        let done = Rc::clone(&finish);
        let keep_alive = RefCell::new(Some(json_ns.clone()));
        let after_compile = RcBlock::new(move |list: *mut WKContentRuleList, err: *mut NSError| {
            keep_alive.borrow_mut().take();
            // SAFETY: as above.
            match unsafe { Retained::retain(list) } {
                Some(list) => done(Ok(list)),
                None => done(Err(describe(err))),
            }
        });
        // SAFETY: main thread (completion handlers are delivered there); arguments are live.
        unsafe { st.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(Some(&id_for_compile), Some(&json_ns), Some(&after_compile)) };
    });
    // SAFETY: main thread; `id_ns` is live.
    unsafe { store.lookUpContentRuleListForIdentifier_completionHandler(Some(&id_ns), Some(&after_lookup)) };
}

/// Put the compiled lists on `webview` (or take every list off it). Takes effect
/// for the next document the tab loads.
pub fn apply(webview: &tauri::Webview, enabled: bool) -> Result<(), String> {
    webview
        .with_webview(move |platform| {
            let ptr = platform.inner();
            if ptr.is_null() {
                return;
            }
            // SAFETY: `inner()` is the tab's `WKWebView`, non-null (checked), owned by wry
            // while the webview exists; this closure runs on the main thread, and the
            // reference does not outlive it.
            let wk: &WKWebView = unsafe { &*ptr.cast::<WKWebView>() };
            // SAFETY: main thread; plain mutations of the live controller.
            unsafe {
                let ucc = wk.configuration().userContentController();
                ucc.removeAllContentRuleLists();
                if enabled {
                    LISTS.with(|l| {
                        for list in l.borrow().iter() {
                            ucc.addContentRuleList(list);
                        }
                    });
                }
            }
        })
        .map_err(|e| e.to_string())
}
