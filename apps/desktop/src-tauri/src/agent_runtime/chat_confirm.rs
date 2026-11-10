//! The chat asks the user before a guarded action (#17, #22).
//!
//! `astral_mcp::inprocess` refuses a form submission with `needs_confirmation`
//! and a one-time token. This module is the Rust half of asking: it shows the
//! main window a prompt, waits for the answer, and returns the outcome.
//!
//! ## Contract for the frontend
//!
//! ```ts
//! listen<{ id: string; tool: string; summary: string; origin: string | null }>('chat:confirm-request', …);
//! listen<{ id: string; outcome: 'allowed' | 'declined' | 'timeout' }>('chat:confirm-resolved', …); // close a stale prompt
//! await invoke('chat_confirm_respond', { id, allow: boolean }); // once per id; unknown or answered id is an error
//! ```
//!
//! Both events go to the main window only. `summary` is plain text
//! (it contains page-controlled words, such as a button label: render it as
//! text, never as HTML). The confirmation token never leaves Rust: the
//! frontend sees an opaque request id that this module maps to the waiting
//! call. Only `chat_confirm_respond`, callable by the main window alone
//! (`capabilities/default.json` grants it to `main`, and the command checks the
//! caller), resolves a prompt; nothing a page says can.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::oneshot;

pub const EVENT_REQUEST: &str = "chat:confirm-request";
pub const EVENT_RESOLVED: &str = "chat:confirm-resolved";

/// How long the user has to answer before the action is declined.
pub const CONFIRM_TIMEOUT: Duration = Duration::from_secs(120);
/// Prompts waiting at once (the chat runs few turns in parallel).
const MAX_PENDING: usize = 8;
/// The longest request id `chat_confirm_respond` accepts.
const MAX_ID_LEN: usize = 128;
const SUMMARY_MAX: usize = 300;

/// How a prompt ended.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Allowed,
    Declined,
    Timeout,
}

/// Prompts waiting for the user, by opaque request id.
#[derive(Default)]
pub struct Pendings {
    map: Mutex<HashMap<String, oneshot::Sender<bool>>>,
}

impl Pendings {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, oneshot::Sender<bool>>> {
        self.map.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A new waiting prompt, unless too many wait already.
    fn register(&self) -> Result<(String, oneshot::Receiver<bool>), String> {
        let id = astral_mcp::transport::new_token().map_err(|e| e.to_string())?;
        let (tx, rx) = oneshot::channel();
        let mut map = self.lock();
        if map.len() >= MAX_PENDING {
            return Err("too many confirmations are waiting".into());
        }
        map.insert(id.clone(), tx);
        Ok((id, rx))
    }

    /// Answer a prompt, once.
    ///
    /// # Errors
    ///
    /// An unknown, already answered or expired id.
    pub fn respond(&self, id: &str, allow: bool) -> Result<(), String> {
        if id.is_empty() || id.len() > MAX_ID_LEN {
            return Err("unknown confirmation".into());
        }
        let tx = self.lock().remove(id).ok_or("unknown or already answered confirmation")?;
        tx.send(allow).map_err(|_| "the confirmation is no longer waiting".to_owned())
    }

    fn forget(&self, id: &str) {
        self.lock().remove(id);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.lock().len()
    }
}

static PENDINGS: LazyLock<Pendings> = LazyLock::new(Pendings::default);

#[derive(Serialize)]
struct Request<'a> {
    id: &'a str,
    tool: &'a str,
    summary: &'a str,
    origin: Option<&'a str>,
}

/// Leaves no prompt behind on any exit, including the future being dropped
/// (the turn was stopped): the id is forgotten and the UI told it ended.
struct Cleanup<'a, E: Fn(&str, Value) -> bool> {
    pendings: &'a Pendings,
    emit: &'a E,
    id: &'a str,
    outcome: Option<Outcome>,
}

impl<E: Fn(&str, Value) -> bool> Drop for Cleanup<'_, E> {
    fn drop(&mut self) {
        self.pendings.forget(self.id);
        let outcome = self.outcome.unwrap_or(Outcome::Declined);
        let _ = (self.emit)(EVENT_RESOLVED, json!({ "id": self.id, "outcome": outcome }));
    }
}

/// Show the prompt and wait. `emit(event, payload)` delivers to the main window
/// and says whether it could (`false`: the window is gone, so the action is
/// declined). Never panics; every failure is [`Outcome::Declined`].
pub async fn ask<E: Fn(&str, Value) -> bool>(pendings: &Pendings, emit: E, tool: &str, summary: &str, origin: Option<&str>, timeout: Duration) -> Outcome {
    let Ok((id, rx)) = pendings.register() else {
        return Outcome::Declined;
    };
    let mut cleanup = Cleanup { pendings, emit: &emit, id: &id, outcome: None };
    let payload = serde_json::to_value(Request { id: &id, tool, summary, origin }).unwrap_or(Value::Null);
    if !emit(EVENT_REQUEST, payload) {
        cleanup.outcome = Some(Outcome::Declined);
        return Outcome::Declined;
    }
    let outcome = match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(true)) => Outcome::Allowed,
        Ok(_) => Outcome::Declined,
        Err(_) => Outcome::Timeout,
    };
    cleanup.outcome = Some(outcome);
    outcome
}

/// [`ask`] on the app's main window with the shared pending map.
pub async fn ask_main_window(app: &tauri::AppHandle, tool: &str, summary: &str, origin: Option<&str>) -> Outcome {
    use tauri::{Emitter as _, Manager as _};
    let main = crate::commands::browser::MAIN_WINDOW;
    let emit = |event: &str, payload: Value| app.get_webview(main).is_some() && app.emit_to(tauri::EventTarget::webview(main), event, payload).is_ok();
    ask(&PENDINGS, emit, tool, summary, origin, CONFIRM_TIMEOUT).await
}

/// What the user is asked, from the tool and the description `astral-mcp`
/// built from the page. Short, plain text; page-controlled words are cleaned
/// and credential-shaped values and registered secrets masked. It is built
/// from the description alone, never from the call's arguments, so a typed
/// value (a password in `type`) cannot reach it.
#[must_use]
pub fn summarize(tool: &str, description: &str) -> String {
    let what = if tool == "batch" { "Run steps that submit a form" } else { "Submit a form" };
    let d = astral_mcp::capture::clean_text(description, SUMMARY_MAX, false);
    astral_mcp::redact::redact_secret_values(&format!("{what}: {d}"))
}

/// Answer the chat's confirmation prompt. Main window only.
///
/// # Errors
///
/// Not the main window; an unknown or already answered id.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn chat_confirm_respond(webview: tauri::Webview, id: String, allow: bool) -> Result<(), String> {
    crate::devmcp::main_only(&webview)?;
    PENDINGS.respond(&id, allow)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    type Log = Arc<Mutex<Vec<(String, Value)>>>;

    fn recorder() -> (Log, impl Fn(&str, Value) -> bool) {
        let log: Log = Arc::default();
        let l = log.clone();
        (log, move |e: &str, p: Value| {
            l.lock().unwrap().push((e.to_owned(), p));
            true
        })
    }

    /// The id of the request the recorder saw, once there is one.
    async fn request_id(log: &Log) -> String {
        for _ in 0..200 {
            if let Some((_, p)) = log.lock().unwrap().iter().find(|(e, _)| e == EVENT_REQUEST) {
                return p["id"].as_str().unwrap().to_owned();
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("no request was emitted");
    }

    #[tokio::test]
    async fn an_answer_resolves_once_and_cleans_up() {
        let pendings = Arc::new(Pendings::default());
        let (log, emit) = recorder();
        let p2 = pendings.clone();
        let l2 = log.clone();
        let answer = tokio::spawn(async move {
            let id = request_id(&l2).await;
            assert!(p2.respond(&id, true).is_ok());
            assert!(p2.respond(&id, false).unwrap_err().contains("unknown or already answered"), "an id answers once");
        });
        let out = ask(&pendings, emit, "click", "Click \"Pay\"", Some("https://shop.example"), Duration::from_secs(5)).await;
        answer.await.unwrap();
        assert_eq!(out, Outcome::Allowed);
        assert_eq!(pendings.len(), 0);
        let log = log.lock().unwrap();
        assert_eq!(log[0].0, EVENT_REQUEST);
        assert_eq!(log[0].1["tool"], "click");
        assert_eq!(log[0].1["origin"], "https://shop.example");
        assert!(log[0].1.get("token").is_none(), "only an opaque id reaches the UI");
        assert_eq!(log[1], (EVENT_RESOLVED.to_owned(), json!({"id": log[0].1["id"], "outcome": "allowed"})));
    }

    #[tokio::test]
    async fn a_refusal_is_declined() {
        let pendings = Arc::new(Pendings::default());
        let (log, emit) = recorder();
        let (p2, l2) = (pendings.clone(), log.clone());
        tokio::spawn(async move {
            let id = request_id(&l2).await;
            p2.respond(&id, false).unwrap();
        });
        assert_eq!(ask(&pendings, emit, "click", "x", None, Duration::from_secs(5)).await, Outcome::Declined);
        assert_eq!(log.lock().unwrap()[1].1["outcome"], "declined");
        assert_eq!(pendings.len(), 0);
    }

    #[tokio::test]
    async fn no_answer_times_out_and_a_late_answer_is_refused() {
        let pendings = Pendings::default();
        let (log, emit) = recorder();
        let out = ask(&pendings, emit, "click", "x", None, Duration::from_millis(40)).await;
        assert_eq!(out, Outcome::Timeout);
        assert_eq!(pendings.len(), 0);
        let log = log.lock().unwrap();
        let id = log[0].1["id"].as_str().unwrap();
        assert_eq!(log[1].1["outcome"], "timeout");
        assert!(pendings.respond(id, true).is_err(), "a stale prompt cannot be answered");
    }

    #[tokio::test]
    async fn a_gone_window_declines_without_waiting() {
        let pendings = Pendings::default();
        let out = ask(&pendings, |_: &str, _: Value| false, "click", "x", None, Duration::from_secs(60)).await;
        assert_eq!(out, Outcome::Declined);
        assert_eq!(pendings.len(), 0);
    }

    #[tokio::test]
    async fn a_stopped_turn_leaves_no_prompt_behind() {
        let pendings = Pendings::default();
        let (log, emit) = recorder();
        let fut = ask(&pendings, emit, "click", "x", None, Duration::from_secs(60));
        let _ = tokio::time::timeout(Duration::from_millis(40), fut).await; // the future is dropped, as a stopped turn drops it
        assert_eq!(pendings.len(), 0);
        let log = log.lock().unwrap();
        assert_eq!(log.last().unwrap().1["outcome"], "declined", "the UI is told to close the prompt");
    }

    #[test]
    fn the_map_is_bounded_and_ids_are_checked() {
        let pendings = Pendings::default();
        let mut held = Vec::new();
        for _ in 0..MAX_PENDING {
            held.push(pendings.register().unwrap());
        }
        assert!(pendings.register().is_err());
        for bad in ["", "nope", &"x".repeat(MAX_ID_LEN + 1)] {
            assert!(pendings.respond(bad, true).is_err());
        }
        assert_eq!(pendings.len(), MAX_PENDING);
        let (id, _rx) = held.pop().unwrap();
        pendings.forget(&id);
        assert!(pendings.register().is_ok());
    }

    #[test]
    fn the_summary_has_the_action_and_no_field_values() {
        let s = summarize("click", "Click \"Pay now\" to submit the form \"checkout\" (POST https://shop.example/pay)");
        assert_eq!(s, "Submit a form: Click \"Pay now\" to submit the form \"checkout\" (POST https://shop.example/pay)");
        assert!(summarize("batch", "x").starts_with("Run steps that submit a form"));
        // Built from the description alone: a registered secret, a credential-shaped value
        // and control characters never reach the prompt.
        astral_mcp::redact::set_literal_secrets("chat-confirm-test", ["hunter2-literal-value"]);
        let s = summarize("type", "Click \"hunter2-literal-value\"\u{0007} Bearer abcdefghijklmnopqrstuvwxyz0123456789 \u{202e}");
        astral_mcp::redact::set_literal_secrets("chat-confirm-test", Vec::<String>::new());
        assert!(!s.contains("hunter2") && !s.contains("abcdefghijklmnop") && !s.contains('\u{0007}') && !s.contains('\u{202e}'), "{s}");
        assert!(summarize("click", &"a".repeat(5000)).len() < SUMMARY_MAX + 40);
    }
}
