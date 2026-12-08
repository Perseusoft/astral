//! The WebKit half (macOS): compile content rule lists into a
//! `WKContentRuleListStore` and put them on, or take them off, a tab's
//! `WKUserContentController`.
//!
//! Everything here runs on the main thread. The compiled `WKContentRuleList`s are
//! not `Send`, so they live in a main-thread `thread_local`; only plain data
//! crosses to this module and back.

use std::cell::{Cell, RefCell};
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
    static LISTS: RefCell<Vec<Retained<WKContentRuleList>>> = const { RefCell::new(Vec::new()) };
}

type Done = Rc<RefCell<Option<tokio::sync::oneshot::Sender<Result<(), String>>>>>;

/// Gathers the per-chunk answers (they arrive as completion handlers on the main
/// thread) and finishes once, with the first error or with all lists in place.
struct Gather {
    store: Retained<WKContentRuleListStore>,
    keep: Vec<String>,
    slots: RefCell<Vec<Option<Retained<WKContentRuleList>>>>,
    pending: Cell<usize>,
    error: RefCell<Option<String>>,
    done: Done,
}

impl Gather {
    fn settle(&self, index: usize, result: Result<Retained<WKContentRuleList>, String>) {
        match result {
            Ok(list) => self.slots.borrow_mut()[index] = Some(list),
            Err(e) => {
                self.error.borrow_mut().get_or_insert(e);
            }
        }
        self.pending.set(self.pending.get() - 1);
        if self.pending.get() > 0 {
            return;
        }
        let outcome = match self.error.borrow_mut().take() {
            Some(e) => Err(e),
            None => {
                let all: Vec<_> = self.slots.borrow_mut().drain(..).flatten().collect();
                LISTS.with(|l| *l.borrow_mut() = all);
                self.remove_stale();
                Ok(())
            }
        };
        if let Some(tx) = self.done.borrow_mut().take() {
            let _ = tx.send(outcome);
        }
    }

    /// Delete compiled lists of earlier sets (their identifiers carry another hash).
    fn remove_stale(&self) {
        let store = self.store.clone();
        let keep = self.keep.clone();
        let handler = RcBlock::new(move |ids: *mut NSArray<NSString>| {
            // SAFETY: WebKit hands a live array (or null) for the duration of the call.
            let Some(ids) = (unsafe { ids.as_ref() }) else { return };
            for id in ids.iter() {
                let name = id.to_string();
                if name.starts_with(ID_PREFIX) && !keep.contains(&name) {
                    let ignore = RcBlock::new(|_: *mut NSError| {});
                    // SAFETY: main thread; `id` is a live NSString.
                    unsafe { store.removeContentRuleListForIdentifier_completionHandler(Some(&id), Some(&ignore)) };
                }
            }
        });
        // SAFETY: main thread (this runs inside a completion handler delivered there).
        unsafe { self.store.getAvailableContentRuleListIdentifiers(Some(&handler)) };
    }
}

fn describe(err: *mut NSError) -> String {
    // SAFETY: WebKit passes a live NSError (or null) to the completion handler.
    match unsafe { err.as_ref() } {
        Some(e) => e.localizedDescription().to_string(),
        None => "WebKit gave no reason".to_owned(),
    }
}

/// Make each `(id, rules)` the compiled list named `id` (looked up first: an earlier
/// run may have compiled it), then make exactly those lists the ones tabs get.
/// With `None` for the rules the list must already be compiled, else this fails:
/// that is how a start-up skips converting the lists again. Completes on the main
/// thread's own time; the caller just awaits.
pub async fn compile(app: &AppHandle, store_dir: PathBuf, lists: Vec<(String, Option<String>)>) -> Result<(), String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || start(&store_dir, lists, tx)).map_err(|e| format!("could not reach the main thread: {e}"))?;
    match tokio::time::timeout(Duration::from_secs(300), rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("WebKit dropped the compile request".into()),
        Err(_) => Err("WebKit took more than 5 minutes to compile the lists".into()),
    }
}

fn start(store_dir: &std::path::Path, lists: Vec<(String, Option<String>)>, tx: tokio::sync::oneshot::Sender<Result<(), String>>) {
    let Some(mtm) = MainThreadMarker::new() else {
        let _ = tx.send(Err("not on the main thread".into()));
        return;
    };
    if let Err(e) = std::fs::create_dir_all(store_dir) {
        let _ = tx.send(Err(format!("could not create the rule list store: {e}")));
        return;
    }
    let url = NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&store_dir.to_string_lossy()), true);
    // SAFETY: main thread (checked); `url` is a live file URL.
    let Some(store) = (unsafe { WKContentRuleListStore::storeWithURL(Some(&url), mtm) }) else {
        let _ = tx.send(Err("WebKit would not open the rule list store".into()));
        return;
    };
    if lists.is_empty() {
        LISTS.with(|l| l.borrow_mut().clear());
        let _ = tx.send(Ok(()));
        return;
    }
    let gather = Rc::new(Gather {
        store: store.clone(),
        keep: lists.iter().map(|(id, _)| id.clone()).collect(),
        slots: RefCell::new(vec![None; lists.len()]),
        pending: Cell::new(lists.len()),
        error: RefCell::new(None),
        done: Rc::new(RefCell::new(Some(tx))),
    });
    for (index, (id, json)) in lists.into_iter().enumerate() {
        let id_ns = NSString::from_str(&id);
        let json_ns = json.map(|j| NSString::from_str(&j));
        let (g, st, id_for_compile) = (Rc::clone(&gather), store.clone(), id_ns.clone());
        let after_lookup = RcBlock::new(move |found: *mut WKContentRuleList, _not_found: *mut NSError| {
            // SAFETY: a non-null pointer is a live list owned by the store; retain it.
            if let Some(list) = unsafe { Retained::retain(found) } {
                g.settle(index, Ok(list));
                return;
            }
            let Some(json_ns) = json_ns.as_ref() else {
                g.settle(index, Err("a rule list that should be compiled is missing".into()));
                return;
            };
            let g2 = Rc::clone(&g);
            let after_compile = RcBlock::new(move |list: *mut WKContentRuleList, err: *mut NSError| {
                // SAFETY: as above.
                match unsafe { Retained::retain(list) } {
                    Some(list) => g2.settle(index, Ok(list)),
                    None => g2.settle(index, Err(describe(err))),
                }
            });
            // SAFETY: main thread (completion handlers are delivered there); arguments are live.
            unsafe { st.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(Some(&id_for_compile), Some(json_ns), Some(&after_compile)) };
        });
        // SAFETY: main thread; `id_ns` is live.
        unsafe { store.lookUpContentRuleListForIdentifier_completionHandler(Some(&id_ns), Some(&after_lookup)) };
    }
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
