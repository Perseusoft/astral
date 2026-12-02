//! Developer mode over the Chrome DevTools Protocol, independent of how the
//! protocol is reached.
//!
//! The host supplies a [`Channel`] — WebView2's `CallDevToolsProtocolMethod`
//! on Windows (`apps/desktop/src-tauri/src/devmcp/engine/cdp.rs`), a
//! WebSocket to an external Chrome later (#34 phase 4) — and [`Session`] does
//! the rest: the isolated world, the page scripts, history, screenshots and
//! trusted input. Everything here is plain message building and parsing, so
//! it is unit-tested with a fake channel on any OS.
//!
//! ## Worlds
//!
//! The agent library runs in an isolated world named
//! [`ISOLATED_WORLD`](crate::scripts::ISOLATED_WORLD), the same name as the
//! `WKContentWorld` on macOS:
//!
//! * `Page.addScriptToEvaluateOnNewDocument { worldName }` installs it at
//!   document start, and
//! * `Page.createIsolatedWorld { frameId, worldName }` returns the execution
//!   context of that **same** world for the current document (Chromium keys
//!   isolated worlds by name per frame), which calls then target with
//!   `Runtime.callFunctionOn { executionContextId }`.
//!
//! The context id is cached per session and dropped when the main frame
//! navigates (`Page.frameNavigated`) or when a call reports the context gone;
//! a call that hits a stale id is retried once with a fresh one.
//!
//! Arguments reach the isolated world as `callFunctionOn` *arguments*, never
//! spliced into source. The page world (the capture script's drain and
//! configure) is reached with `Runtime.evaluate` in the default context; its
//! two arguments are JSON string literals produced by `serde_json`, the same
//! rule `scripts::capture_source` follows.
//!
//! ## Input
//!
//! `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent` / `Input.insertText`
//! produce events with `isTrusted === true`, which is what typing a credential
//! into a page that checks needs. [`key_events`] maps the macOS-flavoured
//! [`KeyStroke`]s of `crate::input` to DOM `key`/`code` and Windows virtual
//! key codes.

// Product names (DevTools, WebView2, Chromium) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

use std::future::Future;
use std::sync::{Arc, Mutex, PoisonError};

use base64::Engine as _;
use serde_json::{json, Value};

use crate::input::{KeyStroke, Modifiers};
use crate::scripts::ISOLATED_WORLD;

/// A way to send CDP commands to one page.
pub trait Channel: Send + Sync {
    /// Send `method` with `params`; the `result` object, or the protocol
    /// error's message.
    fn call(&self, method: &str, params: Value) -> impl Future<Output = Result<Value, String>> + Send;
}

/// Which JS world a call runs in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum World {
    /// The page's own world (only for the capture script).
    Page,
    /// [`ISOLATED_WORLD`].
    Isolated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum History {
    Back,
    Forward,
    Reload,
}

/// One CDP command: a method and its params.
#[derive(Debug, Clone, PartialEq)]
pub struct Command {
    pub method: &'static str,
    pub params: Value,
}

impl Command {
    fn new(method: &'static str, params: Value) -> Self {
        Self { method, params }
    }
}

// ── Message building ─────────────────────────────────────────────────────────

/// Is `name` usable as a JS parameter name? (ASCII identifiers only: the
/// argument names are the host's own constants, never page or agent input.)
#[must_use]
pub fn is_js_identifier(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphabetic() || c == '_' || c == '$')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
        && !matches!(name, "await" | "yield" | "arguments" | "eval" | "this" | "function" | "return" | "var" | "let" | "const")
}

fn check_names(names: &[&str]) -> Result<(), String> {
    match names.iter().find(|n| !is_js_identifier(n)) {
        Some(bad) => Err(format!("not a JS parameter name: {bad:?}")),
        None => Ok(()),
    }
}

/// `async function(<names>) {\n<body>\n}` — the shape `callAsyncJavaScript`
/// gives a body on macOS: arguments are locals, `return`/`await` work.
///
/// # Errors
///
/// A name that is not a plain JS identifier.
pub fn function_declaration(body: &str, names: &[&str]) -> Result<String, String> {
    check_names(names)?;
    Ok(format!("async function({}) {{\n{body}\n}}", names.join(", ")))
}

/// `Runtime.callFunctionOn` in an execution context, arguments by value.
///
/// # Errors
///
/// A name that is not a plain JS identifier.
pub fn call_function_on(context_id: i64, body: &str, args: &[(&str, String)]) -> Result<Command, String> {
    let names: Vec<&str> = args.iter().map(|(k, _)| *k).collect();
    let arguments: Vec<Value> = args.iter().map(|(_, v)| json!({ "value": v })).collect();
    Ok(Command::new(
        "Runtime.callFunctionOn",
        json!({
            "functionDeclaration": function_declaration(body, &names)?,
            "executionContextId": context_id,
            "arguments": arguments,
            "awaitPromise": true,
            "returnByValue": true,
            "userGesture": false,
        }),
    ))
}

/// `Runtime.evaluate` in the page's default context: the body as an async
/// function applied to its arguments as JSON string literals.
///
/// # Errors
///
/// A name that is not a plain JS identifier.
pub fn evaluate_in_page(body: &str, args: &[(&str, String)]) -> Result<Command, String> {
    let names: Vec<&str> = args.iter().map(|(k, _)| *k).collect();
    let decl = function_declaration(body, &names)?;
    let values: Vec<String> = args.iter().map(|(_, v)| serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into())).collect();
    Ok(Command::new(
        "Runtime.evaluate",
        json!({ "expression": format!("({decl})({})", values.join(", ")), "awaitPromise": true, "returnByValue": true }),
    ))
}

/// Run `src` only in the top-level document, as a main-frame-only
/// `WKUserScript` does (`addScriptToEvaluateOnNewDocument` runs in every frame).
#[must_use]
pub fn main_frame_only(src: &str) -> String {
    format!("if (window === window.top) {{\n{src}\n}}")
}

/// `Page.addScriptToEvaluateOnNewDocument`, in `world` (`None`: the page's).
#[must_use]
pub fn add_script(src: &str, world: Option<&str>) -> Command {
    let mut p = json!({ "source": main_frame_only(src) });
    if let Some(w) = world {
        p["worldName"] = json!(w);
    }
    Command::new("Page.addScriptToEvaluateOnNewDocument", p)
}

#[must_use]
pub fn remove_script(identifier: &str) -> Command {
    Command::new("Page.removeScriptToEvaluateOnNewDocument", json!({ "identifier": identifier }))
}

#[must_use]
pub fn create_isolated_world(frame_id: &str) -> Command {
    Command::new("Page.createIsolatedWorld", json!({ "frameId": frame_id, "worldName": ISOLATED_WORLD, "grantUniveralAccess": false }))
}

/// The CDP modifier bit mask: Alt 1, Control 2, Meta 4, Shift 8.
#[must_use]
pub fn modifier_mask(m: Modifiers) -> u8 {
    u8::from(m.option) | (u8::from(m.control) << 1) | (u8::from(m.command) << 2) | (u8::from(m.shift) << 3)
}

/// The mouse events of a click (or double click) at CSS px `(x, y)` of the
/// viewport: a move, then press/release per click with a rising click count.
#[must_use]
pub fn mouse_events(x: f64, y: f64, count: u8) -> Vec<Command> {
    let mut out = vec![Command::new("Input.dispatchMouseEvent", json!({ "type": "mouseMoved", "x": x, "y": y, "button": "none", "buttons": 0 }))];
    for i in 1..=count.max(1) {
        out.push(Command::new(
            "Input.dispatchMouseEvent",
            json!({ "type": "mousePressed", "x": x, "y": y, "button": "left", "buttons": 1, "clickCount": i }),
        ));
        out.push(Command::new(
            "Input.dispatchMouseEvent",
            json!({ "type": "mouseReleased", "x": x, "y": y, "button": "left", "buttons": 0, "clickCount": i }),
        ));
    }
    out
}

/// DOM `key`, DOM `code`, Windows virtual key code and the text a named key
/// types, from the macOS key code `crate::input` uses.
fn named_key(mac_code: u16) -> Option<(&'static str, &'static str, u16, Option<&'static str>)> {
    Some(match mac_code {
        36 => ("Enter", "Enter", 13, Some("\r")),
        76 => ("Enter", "NumpadEnter", 13, Some("\r")),
        48 => ("Tab", "Tab", 9, None),
        53 => ("Escape", "Escape", 27, None),
        51 => ("Backspace", "Backspace", 8, None),
        117 => ("Delete", "Delete", 46, None),
        126 => ("ArrowUp", "ArrowUp", 38, None),
        125 => ("ArrowDown", "ArrowDown", 40, None),
        123 => ("ArrowLeft", "ArrowLeft", 37, None),
        124 => ("ArrowRight", "ArrowRight", 39, None),
        115 => ("Home", "Home", 36, None),
        119 => ("End", "End", 35, None),
        116 => ("PageUp", "PageUp", 33, None),
        121 => ("PageDown", "PageDown", 34, None),
        122 => ("F1", "F1", 112, None),
        120 => ("F2", "F2", 113, None),
        99 => ("F3", "F3", 114, None),
        118 => ("F4", "F4", 115, None),
        96 => ("F5", "F5", 116, None),
        97 => ("F6", "F6", 117, None),
        98 => ("F7", "F7", 118, None),
        100 => ("F8", "F8", 119, None),
        101 => ("F9", "F9", 120, None),
        109 => ("F10", "F10", 121, None),
        103 => ("F11", "F11", 122, None),
        111 => ("F12", "F12", 123, None),
        _ => return None,
    })
}

/// DOM `code` and Windows virtual key code of a character on the US layout
/// (the shifted symbols map to their key: `!` is `Digit1`).
fn char_key(c: char) -> Option<(String, u16)> {
    let upper = c.to_ascii_uppercase();
    if upper.is_ascii_uppercase() || c.is_ascii_digit() {
        // ASCII letters and digits: the virtual key code is the character.
        let vk = u16::try_from(u32::from(upper)).unwrap_or(0);
        return Some((if c.is_ascii_digit() { format!("Digit{c}") } else { format!("Key{upper}") }, vk));
    }
    let (code, vk) = match c {
        ' ' => ("Space", 32),
        '!' => ("Digit1", 0x31),
        '@' => ("Digit2", 0x32),
        '#' => ("Digit3", 0x33),
        '$' => ("Digit4", 0x34),
        '%' => ("Digit5", 0x35),
        '^' => ("Digit6", 0x36),
        '&' => ("Digit7", 0x37),
        '*' => ("Digit8", 0x38),
        '(' => ("Digit9", 0x39),
        ')' => ("Digit0", 0x30),
        ';' | ':' => ("Semicolon", 186),
        '=' | '+' => ("Equal", 187),
        ',' | '<' => ("Comma", 188),
        '-' | '_' => ("Minus", 189),
        '.' | '>' => ("Period", 190),
        '/' | '?' => ("Slash", 191),
        '`' | '~' => ("Backquote", 192),
        '[' | '{' => ("BracketLeft", 219),
        '\\' | '|' => ("Backslash", 220),
        ']' | '}' => ("BracketRight", 221),
        '\'' | '"' => ("Quote", 222),
        _ => return None,
    };
    Some((code.to_owned(), vk))
}

/// What one key stroke becomes.
#[derive(Debug, Clone, PartialEq)]
pub enum KeyAction {
    /// `Input.dispatchKeyEvent` params, in order (down, then up).
    Events(Vec<Value>),
    /// A chunk of long text: `Input.insertText` (one `beforeinput`/`input`).
    Insert(String),
}

/// The CDP events for one [`KeyStroke`].
///
/// * A multi-character chunk (key code 0, see `input::text_strokes`) is one
///   `insertText`.
/// * A named key (Enter, Tab, arrows, F-keys…) is `rawKeyDown` (`keyDown`
///   with text for Enter, so `keypress` and form submission happen) + `keyUp`.
/// * A character is `keyDown` carrying the character as `text` (which is
///   what inserts it) + `keyUp`; with Control or Meta held it is a shortcut:
///   `rawKeyDown` without text, so the page and the editor see e.g. Ctrl+A.
#[must_use]
pub fn key_events(stroke: &KeyStroke) -> KeyAction {
    let modifiers = modifier_mask(stroke.modifiers);
    let shortcut = stroke.modifiers.control || stroke.modifiers.command;
    let bare = if stroke.chars_ignoring_modifiers.is_empty() { &stroke.chars } else { &stroke.chars_ignoring_modifiers };
    if stroke.key_code == 0 && bare.chars().count() > 1 {
        return KeyAction::Insert(stroke.chars.clone());
    }
    // A stroke whose character is printable is that character, whatever its
    // key code; otherwise the macOS key code names the key (Enter, Tab,
    // arrows, F-keys: AppKit reports those as control or private-use chars).
    let single = bare.chars().next().filter(|_| bare.chars().count() == 1);
    let printable = single.filter(|c| !c.is_control() && !('\u{f700}'..='\u{f8ff}').contains(c));
    let Some(c) = printable else {
        let Some((key, code, vk, text)) = named_key(stroke.key_code) else {
            return KeyAction::Insert(stroke.chars.clone());
        };
        let mut down = json!({ "type": "rawKeyDown", "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers });
        if let Some(t) = text.filter(|_| !shortcut) {
            down["type"] = json!("keyDown");
            down["text"] = json!(t);
            down["unmodifiedText"] = json!(t);
        }
        let up = json!({ "type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers });
        return KeyAction::Events(vec![down, up]);
    };
    // The DOM `key` is the character produced (Shift applied), never the
    // control character AppKit reports for Control+letter.
    let key = if stroke.modifiers.shift && c.is_ascii_alphabetic() {
        c.to_ascii_uppercase().to_string()
    } else if stroke.chars.chars().count() == 1 && !stroke.chars.chars().any(char::is_control) {
        stroke.chars.clone()
    } else {
        c.to_string()
    };
    let (code, vk) = char_key(c).unwrap_or_default();
    let mut down = json!({ "type": "keyDown", "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers });
    if shortcut {
        down["type"] = json!("rawKeyDown");
    } else {
        down["text"] = json!(key);
        down["unmodifiedText"] = json!(key);
    }
    let up = json!({ "type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": vk, "nativeVirtualKeyCode": vk, "modifiers": modifiers });
    KeyAction::Events(vec![down, up])
}

/// `Page.captureScreenshot` params: the viewport, or `(width, height)` CSS
/// px from the top of the page.
#[must_use]
pub fn screenshot(full: Option<(f64, f64)>) -> Command {
    let mut p = json!({ "format": "png", "fromSurface": true });
    if let Some((w, h)) = full {
        p["captureBeyondViewport"] = json!(true);
        p["clip"] = json!({ "x": 0, "y": 0, "width": w, "height": h, "scale": 1 });
    }
    Command::new("Page.captureScreenshot", p)
}

/// `Page.captureScreenshot` of a region given in document CSS px (also past
/// the viewport). `scale` is the protocol's own clip scale, which the browser
/// multiplies by the device pixel ratio: use [`clip_scale`] to turn "output
/// pixels per CSS pixel" into it.
#[must_use]
pub fn screenshot_clip(x: f64, y: f64, w: f64, h: f64, scale: f64) -> Command {
    Command::new(
        "Page.captureScreenshot",
        json!({ "format": "png", "fromSurface": true, "captureBeyondViewport": true, "clip": { "x": x, "y": y, "width": w, "height": h, "scale": scale } }),
    )
}

/// The clip `scale` that yields `wanted` output pixels per CSS pixel on a
/// page whose `devicePixelRatio` is `dpr` (the capture is already `dpr` times
/// denser than the clip scale says). A missing or absurd ratio counts as 1.
#[must_use]
pub fn clip_scale(wanted: f64, dpr: f64) -> f64 {
    let dpr = if dpr.is_finite() && (0.25..=16.0).contains(&dpr) { dpr } else { 1.0 };
    wanted / dpr
}

/// `Runtime.evaluate` of `window.devicePixelRatio` (the zoom is part of it).
#[must_use]
pub fn device_pixel_ratio() -> Command {
    Command::new("Runtime.evaluate", json!({ "expression": "window.devicePixelRatio", "returnByValue": true }))
}

/// The number [`device_pixel_ratio`] returned; 1 when the answer is not one.
#[must_use]
pub fn parse_device_pixel_ratio(result: &Value) -> f64 {
    result.pointer("/result/value").and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0).unwrap_or(1.0)
}

/// `Page.navigate` to `url`.
#[must_use]
pub fn navigate(url: &str) -> Command {
    Command::new("Page.navigate", json!({ "url": url }))
}

/// The outcome of `Page.navigate`: a reply with `errorText` is a load the
/// browser refused or could not make.
///
/// # Errors
///
/// `errorText`, e.g. `could not load http://…: net::ERR_CONNECTION_REFUSED`.
pub fn navigate_result(v: &Value) -> Result<(), String> {
    match v.get("errorText").and_then(Value::as_str).filter(|t| !t.is_empty()) {
        Some(t) => Err(format!("the page could not be loaded: {}", t.chars().take(300).collect::<String>())),
        None => Ok(()),
    }
}

/// `Storage.clearDataForOrigin` for `types` (CDP storage type names).
#[must_use]
pub fn clear_data_for_origin(origin: &str, types: &[&str]) -> Command {
    Command::new("Storage.clearDataForOrigin", json!({ "origin": origin, "storageTypes": types.join(",") }))
}

// ── Response parsing ─────────────────────────────────────────────────────────

/// The text of a protocol error object (`{"code":…,"message":…}`), or the
/// raw text when it is not one.
#[must_use]
pub fn protocol_error_text(raw: &str) -> String {
    let v: Option<Value> = serde_json::from_str(raw).ok();
    let msg = v.as_ref().and_then(|v| v.get("message").or_else(|| v.pointer("/error/message"))).and_then(Value::as_str);
    let text = match msg {
        Some(m) => m.to_owned(),
        None if raw.trim().is_empty() => "the DevTools protocol call failed".to_owned(),
        None => raw.to_owned(),
    };
    text.chars().take(500).collect()
}

/// Did a call fail because the execution context it named is gone (the
/// document navigated)?
#[must_use]
pub fn is_stale_context(err: &str) -> bool {
    let e = err.to_ascii_lowercase();
    e.contains("cannot find context") || e.contains("execution context was destroyed") || e.contains("cannot find default execution context")
}

/// The result of `Runtime.evaluate` / `callFunctionOn`: the string the body
/// returned, `None` for anything else (as `callAsyncJavaScript` on macOS
/// hands back only strings), or the exception's text.
///
/// # Errors
///
/// The thrown exception's description.
pub fn parse_call_result(v: &Value) -> Result<Option<String>, String> {
    if let Some(ex) = v.get("exceptionDetails") {
        let msg = ex
            .pointer("/exception/description")
            .and_then(Value::as_str)
            .or_else(|| ex.get("text").and_then(Value::as_str))
            .unwrap_or("the page threw");
        return Err(msg.chars().take(500).collect());
    }
    Ok(v.pointer("/result/value").and_then(Value::as_str).map(str::to_owned))
}

/// The main frame's id from `Page.getFrameTree`.
///
/// # Errors
///
/// A malformed reply.
pub fn main_frame_id(tree: &Value) -> Result<String, String> {
    tree.pointer("/frameTree/frame/id").and_then(Value::as_str).map(str::to_owned).ok_or_else(|| "no main frame".to_owned())
}

/// `Page.getNavigationHistory`: the current entry's URL and title.
#[must_use]
pub fn current_entry(history: &Value) -> Option<(String, String)> {
    let i = usize::try_from(history.get("currentIndex")?.as_i64()?).ok()?;
    let e = history.get("entries")?.as_array()?.get(i)?;
    Some((e.get("url")?.as_str()?.to_owned(), e.get("title").and_then(Value::as_str).unwrap_or_default().to_owned()))
}

/// The history entry id to go to for back/forward.
///
/// # Errors
///
/// "there is no page to go to", as `goBack` returning nil on macOS.
pub fn history_target(history: &Value, back: bool) -> Result<i64, String> {
    let i = history.get("currentIndex").and_then(Value::as_i64).ok_or("malformed navigation history")?;
    let entries = history.get("entries").and_then(Value::as_array).ok_or("malformed navigation history")?;
    let j = if back { i - 1 } else { i + 1 };
    usize::try_from(j)
        .ok()
        .and_then(|j| entries.get(j))
        .and_then(|e| e.get("id"))
        .and_then(Value::as_i64)
        .ok_or_else(|| "there is no page to go to".to_owned())
}

/// The PNG bytes of a `Page.captureScreenshot` reply.
///
/// # Errors
///
/// No data, or data that is not base64.
pub fn decode_screenshot(v: &Value) -> Result<Vec<u8>, String> {
    let data = v.get("data").and_then(Value::as_str).ok_or("screenshot failed: no image")?;
    base64::engine::general_purpose::STANDARD.decode(data).map_err(|_| "screenshot failed: the image is not base64".to_owned())
}

/// Where the viewport's top-left is in the document, in CSS px, from
/// `Page.getLayoutMetrics`.
#[must_use]
pub fn page_offset(metrics: &Value) -> (f64, f64) {
    let n = |p: &str| metrics.pointer(p).and_then(Value::as_f64).filter(|v| v.is_finite());
    (
        n("/cssVisualViewport/pageX").or_else(|| n("/visualViewport/pageX")).unwrap_or(0.0),
        n("/cssVisualViewport/pageY").or_else(|| n("/visualViewport/pageY")).unwrap_or(0.0),
    )
}

/// The CSS size of the layout viewport from `Page.getLayoutMetrics`.
#[must_use]
pub fn layout_width(metrics: &Value) -> Option<f64> {
    metrics
        .pointer("/cssLayoutViewport/clientWidth")
        .or_else(|| metrics.pointer("/layoutViewport/clientWidth"))
        .and_then(Value::as_f64)
        .filter(|w| w.is_finite() && *w > 0.0)
}

// ── Session state ────────────────────────────────────────────────────────────

/// What a session remembers between calls; shared with the event handler.
#[derive(Debug, Default)]
pub struct SessionState {
    inner: Mutex<Inner>,
    /// The WebSockets the protocol reported (`Network.webSocket*`), for hosts
    /// that call [`Session::watch_sockets`] (#161).
    sockets: crate::streams::NativeSockets,
}

#[derive(Debug, Default)]
struct Inner {
    /// The isolated world's execution context in the current document.
    context: Option<i64>,
    /// Identifiers of our `addScriptToEvaluateOnNewDocument` scripts.
    scripts: Vec<String>,
    /// `Page.enable` sent (needed for `Page.frameNavigated`).
    page_enabled: bool,
}

impl SessionState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The cached isolated context, if any.
    #[must_use]
    pub fn context(&self) -> Option<i64> {
        self.lock().context
    }

    /// Forget the isolated context (the document changed).
    pub fn invalidate(&self) {
        self.lock().context = None;
    }

    /// The sockets the protocol reported for this page.
    #[must_use]
    pub fn sockets(&self) -> &crate::streams::NativeSockets {
        &self.sockets
    }

    /// A protocol event arrived: forget the context when the main frame
    /// navigated or every context was cleared. Returns whether it did.
    pub fn on_event(&self, method: &str, params: &Value) -> bool {
        if crate::streams::NativeSockets::wants(method) {
            self.sockets.on_event(method, params, crate::server::now_ms());
        }
        let main_navigated = method == "Page.frameNavigated" && params.pointer("/frame/parentId").is_none_or(Value::is_null);
        if main_navigated {
            // The page's sockets died with its document.
            self.sockets.clear();
        }
        if main_navigated || method == "Runtime.executionContextsCleared" {
            self.invalidate();
            return true;
        }
        if method == "Runtime.executionContextDestroyed" {
            let id = params.get("executionContextId").and_then(Value::as_i64);
            let mut g = self.lock();
            if id.is_some() && g.context == id {
                g.context = None;
                return true;
            }
        }
        false
    }

    /// Mark `Page.enable` as sent; `true` the first time.
    pub fn first_page_enable(&self) -> bool {
        let mut g = self.lock();
        !std::mem::replace(&mut g.page_enabled, true)
    }

    /// The installed script identifiers, taken (they are about to be removed).
    #[must_use]
    pub fn take_scripts(&self) -> Vec<String> {
        std::mem::take(&mut self.lock().scripts)
    }
}

/// A page reached through a [`Channel`], with its [`SessionState`].
pub struct Session<C: Channel> {
    pub chan: C,
    pub state: Arc<SessionState>,
}

impl<C: Channel> Session<C> {
    pub fn new(chan: C, state: Arc<SessionState>) -> Self {
        Self { chan, state }
    }

    async fn send(&self, c: Command) -> Result<Value, String> {
        self.chan.call(c.method, c.params).await
    }

    /// Send `Page.enable` once per session (the host subscribes to
    /// `Page.frameNavigated` with it).
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn ensure_page_enabled(&self) -> Result<(), String> {
        if self.state.first_page_enable() {
            if let Err(e) = self.send(Command::new("Page.enable", json!({}))).await {
                self.state.lock().page_enabled = false;
                return Err(e);
            }
        }
        Ok(())
    }

    /// Start receiving `Network.webSocket*` events (and nothing else of the
    /// Network domain is kept: its buffers are set small). Once per session.
    ///
    /// # Errors
    ///
    /// The protocol error: a browser without a Network domain.
    pub async fn watch_sockets(&self) -> Result<(), String> {
        self.send(Command::new("Network.enable", json!({ "maxTotalBufferSize": 1_000_000, "maxResourceBufferSize": 100_000, "maxPostDataSize": 0 }))).await?;
        // A Worker's sockets are reported on the Worker's own session: attach to Workers as they
        // start (paused until the host has turned their Network domain on). A browser that cannot
        // keeps the page's own sockets.
        let _ = self
            .send(Command::new(
                "Target.setAutoAttach",
                json!({ "autoAttach": true, "waitForDebuggerOnStart": true, "flatten": true, "filter": [{ "type": "worker" }, { "type": "shared_worker" }, { "exclude": true }] }),
            ))
            .await;
        Ok(())
    }

    async fn isolated_context(&self) -> Result<i64, String> {
        if let Some(c) = self.state.context() {
            return Ok(c);
        }
        let tree = self.send(Command::new("Page.getFrameTree", json!({}))).await?;
        let frame = main_frame_id(&tree)?;
        let world = self.send(create_isolated_world(&frame)).await?;
        let id = world.get("executionContextId").and_then(Value::as_i64).ok_or("no isolated world context")?;
        self.state.lock().context = Some(id);
        Ok(id)
    }

    /// Run `body` (an async function body; `args` are its locals) in `world`.
    /// The string it returns, or `None`.
    ///
    /// # Errors
    ///
    /// The exception the body threw, or the protocol error.
    pub async fn call_function(&self, world: World, body: &str, args: &[(&str, String)]) -> Result<Option<String>, String> {
        match world {
            World::Page => parse_call_result(&self.send(evaluate_in_page(body, args)?).await?),
            World::Isolated => {
                let ctx = self.isolated_context().await?;
                match self.send(call_function_on(ctx, body, args)?).await {
                    Ok(v) => parse_call_result(&v),
                    Err(e) if is_stale_context(&e) => {
                        self.state.invalidate();
                        let ctx = self.isolated_context().await?;
                        parse_call_result(&self.send(call_function_on(ctx, body, args)?).await?)
                    }
                    Err(e) => Err(e),
                }
            }
        }
    }

    /// Install the capture (page world) and agent (isolated world) scripts
    /// for every later document, replacing ours from before.
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn install(&self, capture: &str, agent: &str) -> Result<(), String> {
        // An identifier the page no longer knows (a new web view behind the
        // same host key) fails to remove; that must not block installing.
        let _ = self.uninstall().await;
        let mut ids = Vec::with_capacity(2);
        for (src, world) in [(capture, None), (agent, Some(ISOLATED_WORLD))] {
            let r = self.send(add_script(src, world)).await?;
            if let Some(id) = r.get("identifier").and_then(Value::as_str) {
                ids.push(id.to_owned());
            }
        }
        self.state.lock().scripts.extend(ids);
        Ok(())
    }

    /// Remove our scripts (only ours: others' identifiers are never known).
    ///
    /// # Errors
    ///
    /// The first protocol error (every removal is still attempted).
    pub async fn uninstall(&self) -> Result<(), String> {
        let mut first_err = None;
        for id in self.state.take_scripts() {
            if let Err(e) = self.send(remove_script(&id)).await {
                first_err.get_or_insert(e);
            }
        }
        first_err.map_or(Ok(()), Err)
    }

    async fn navigation_history(&self) -> Result<Value, String> {
        self.send(Command::new("Page.getNavigationHistory", json!({}))).await
    }

    /// The current entry's title.
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn title(&self) -> Result<String, String> {
        Ok(current_entry(&self.navigation_history().await?).map(|(_, t)| t).unwrap_or_default())
    }

    /// Back / forward / reload.
    ///
    /// # Errors
    ///
    /// Nowhere to go, or the protocol error.
    pub async fn history(&self, h: History) -> Result<(), String> {
        let entry = match h {
            History::Reload => {
                self.send(Command::new("Page.reload", json!({ "ignoreCache": false }))).await?;
                return Ok(());
            }
            History::Back => history_target(&self.navigation_history().await?, true)?,
            History::Forward => history_target(&self.navigation_history().await?, false)?,
        };
        self.send(Command::new("Page.navigateToHistoryEntry", json!({ "entryId": entry }))).await.map(|_| ())
    }

    /// Load `url` in the page (an external browser's tab; WebView2 navigates
    /// through the webview itself). Returns once the browser has started
    /// the navigation, not when it has loaded.
    ///
    /// # Errors
    ///
    /// The protocol error, or the browser's own reason the load failed
    /// (`errorText`, e.g. `net::ERR_CONNECTION_REFUSED`).
    pub async fn navigate(&self, url: &str) -> Result<(), String> {
        let r = self.send(navigate(url)).await?;
        navigate_result(&r)
    }

    /// Reload bypassing the cache.
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn hard_reload(&self) -> Result<(), String> {
        self.send(Command::new("Page.reload", json!({ "ignoreCache": true }))).await.map(|_| ())
    }

    /// The browser's URL for the page (not the page's claim) and whether the
    /// document is still loading.
    ///
    /// # Errors
    ///
    /// The protocol error of the history call.
    pub async fn page_state(&self) -> Result<(String, bool), String> {
        let url = current_entry(&self.navigation_history().await?).map(|(u, _)| u).unwrap_or_default();
        // A context torn down mid-navigation means "loading".
        let loading = !matches!(
            self.call_function(World::Isolated, "return document.readyState;", &[]).await,
            Ok(Some(ref s)) if s == "complete"
        );
        Ok((url, loading))
    }

    /// PNG of the viewport, or of `full_height` CSS px from the top.
    ///
    /// # Errors
    ///
    /// The protocol error, or an undecodable image.
    pub async fn screenshot(&self, full_height: Option<f64>) -> Result<Vec<u8>, String> {
        let full = match full_height {
            Some(h) => {
                let m = self.send(Command::new("Page.getLayoutMetrics", json!({}))).await?;
                Some((layout_width(&m).ok_or("no layout viewport")?, h))
            }
            None => None,
        };
        decode_screenshot(&self.send(screenshot(full)).await?)
    }

    /// PNG of a region given in viewport CSS px, at `scale` output pixels
    /// per CSS pixel.
    ///
    /// # Errors
    ///
    /// The protocol error, or an undecodable image.
    pub async fn screenshot_region(&self, region: crate::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
        let m = self.send(Command::new("Page.getLayoutMetrics", json!({}))).await?;
        let (ox, oy) = page_offset(&m);
        let dpr = parse_device_pixel_ratio(&self.send(device_pixel_ratio()).await.unwrap_or(Value::Null));
        decode_screenshot(&self.send(screenshot_clip(region.x + ox, region.y + oy, region.w, region.h, clip_scale(scale, dpr))).await?)
    }

    /// A trusted click at CSS px `(x, y)` of the viewport.
    ///
    /// # Errors
    ///
    /// A point outside the viewport, or the protocol error.
    pub async fn click(&self, x: f64, y: f64, count: u8) -> Result<(), String> {
        if !(x.is_finite() && y.is_finite() && x >= 0.0 && y >= 0.0) {
            return Err("the point to click is outside the tab's view".into());
        }
        for c in mouse_events(x, y, count) {
            self.send(c).await?;
        }
        Ok(())
    }

    /// Trusted key strokes to whatever has focus.
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn keys(&self, strokes: &[KeyStroke]) -> Result<(), String> {
        for s in strokes {
            match key_events(s) {
                KeyAction::Insert(text) => {
                    self.send(Command::new("Input.insertText", json!({ "text": text }))).await?;
                }
                KeyAction::Events(evs) => {
                    for e in evs {
                        self.send(Command::new("Input.dispatchKeyEvent", e)).await?;
                    }
                }
            }
        }
        Ok(())
    }

    /// Keep the page running as if it were visible and focused (`on`), or give
    /// it back the browser's own scheduling: `Emulation.setFocusEmulationEnabled`
    /// so it reports `visible`/focused, and `Page.setWebLifecycleState active`
    /// so it is not frozen. The lifecycle call is best effort (it is
    /// experimental in the protocol); the focus emulation is the one that counts.
    ///
    /// # Errors
    ///
    /// The protocol error of the focus emulation call.
    pub async fn keep_active(&self, on: bool) -> Result<(), String> {
        self.send(Command::new("Emulation.setFocusEmulationEnabled", json!({ "enabled": on }))).await?;
        if on {
            let _ = self.send(Command::new("Page.setWebLifecycleState", json!({ "state": "active" }))).await;
        }
        Ok(())
    }

    /// Clear `types` of storage for `origin`.
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn clear_origin(&self, origin: &str, types: &[&str]) -> Result<(), String> {
        self.send(clear_data_for_origin(origin, types)).await.map(|_| ())
    }

    /// Delete the cookies the browser would send to any of `urls`; returns
    /// the distinct cookie domains removed.
    ///
    /// # Errors
    ///
    /// The protocol error.
    pub async fn delete_cookies_for(&self, urls: &[String]) -> Result<Vec<String>, String> {
        let r = self.send(Command::new("Network.getCookies", json!({ "urls": urls }))).await?;
        let mut domains: Vec<String> = Vec::new();
        for c in r.get("cookies").and_then(Value::as_array).into_iter().flatten() {
            let (Some(name), Some(domain)) = (c.get("name").and_then(Value::as_str), c.get("domain").and_then(Value::as_str)) else { continue };
            let path = c.get("path").and_then(Value::as_str).unwrap_or("/");
            self.send(Command::new("Network.deleteCookies", json!({ "name": name, "domain": domain, "path": path }))).await?;
            let d = domain.trim_start_matches('.').to_owned();
            if !domains.contains(&d) {
                domains.push(d);
            }
        }
        Ok(domains)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::input::{backspace, enter, parse_combo, text_strokes};

    type Reply = Box<dyn Fn(&str, &Value, usize) -> Result<Value, String> + Send + Sync>;

    /// Replies from a script; records every call.
    struct Fake {
        calls: Mutex<Vec<(String, Value)>>,
        reply: Reply,
    }

    impl Fake {
        fn new(reply: impl Fn(&str, &Value, usize) -> Result<Value, String> + Send + Sync + 'static) -> Self {
            Self { calls: Mutex::new(Vec::new()), reply: Box::new(reply) }
        }
        fn methods(&self) -> Vec<String> {
            self.calls.lock().unwrap().iter().map(|(m, _)| m.clone()).collect()
        }
    }

    impl Channel for &Fake {
        async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
            tokio::task::yield_now().await;
            let n = {
                let mut c = self.calls.lock().unwrap();
                c.push((method.to_owned(), params.clone()));
                c.iter().filter(|(m, _)| m == method).count()
            };
            (self.reply)(method, &params, n)
        }
    }

    fn session(f: &Fake) -> Session<&Fake> {
        Session::new(f, Arc::new(SessionState::default()))
    }

    #[test]
    fn identifiers_and_declarations() {
        assert!(is_js_identifier("op") && is_js_identifier("args") && is_js_identifier("_k$1"));
        assert!(!is_js_identifier("") && !is_js_identifier("1a") && !is_js_identifier("a-b") && !is_js_identifier("a b"));
        assert!(!is_js_identifier("await") && !is_js_identifier("this"));
        assert_eq!(function_declaration("return 1;", &["op", "args"]).unwrap(), "async function(op, args) {\nreturn 1;\n}");
        assert!(function_declaration("x", &["a){alert(1)}//"]).is_err());
    }

    #[test]
    fn isolated_calls_pass_arguments_by_value() {
        let c = call_function_on(7, "return op;", &[("op", "snap\"shot".into()), ("args", "{}".into())]).unwrap();
        assert_eq!(c.method, "Runtime.callFunctionOn");
        assert_eq!(c.params["executionContextId"], 7);
        assert_eq!(c.params["arguments"], json!([{ "value": "snap\"shot" }, { "value": "{}" }]));
        assert_eq!(c.params["awaitPromise"], true);
        assert_eq!(c.params["returnByValue"], true);
        assert!(!c.params["functionDeclaration"].as_str().unwrap().contains("snap"), "values are never in the source");
    }

    #[test]
    fn page_calls_splice_only_json_string_literals() {
        let c = evaluate_in_page("return key + cfg;", &[("key", "k\"); alert(1); (\"".into()), ("cfg", "{\"a\":1}".into())]).unwrap();
        let expr = c.params["expression"].as_str().unwrap();
        assert!(expr.starts_with("(async function(key, cfg) {\nreturn key + cfg;\n})("), "{expr}");
        assert!(expr.ends_with(r#"("k\"); alert(1); (\"", "{\"a\":1}")"#), "{expr}");
        assert!(c.params.get("contextId").is_none(), "the page's default context");
    }

    #[test]
    fn scripts_are_main_frame_only_and_the_agent_goes_to_the_named_world() {
        let a = add_script("/*astral-devmcp:agent*/ x();", Some(ISOLATED_WORLD));
        assert_eq!(a.params["worldName"], ISOLATED_WORLD);
        assert_eq!(a.params["source"], "if (window === window.top) {\n/*astral-devmcp:agent*/ x();\n}");
        assert!(add_script("y", None).params.get("worldName").is_none());
        assert_eq!(create_isolated_world("F1").params, json!({ "frameId": "F1", "worldName": ISOLATED_WORLD, "grantUniveralAccess": false }));
    }

    #[test]
    fn results_and_errors() {
        assert_eq!(parse_call_result(&json!({ "result": { "type": "string", "value": "ok" } })).unwrap(), Some("ok".into()));
        assert_eq!(parse_call_result(&json!({ "result": { "type": "undefined" } })).unwrap(), None);
        assert_eq!(parse_call_result(&json!({ "result": { "type": "number", "value": 3 } })).unwrap(), None);
        let e = json!({ "result": {}, "exceptionDetails": { "text": "Uncaught", "exception": { "description": "TypeError: x is not a function" } } });
        assert_eq!(parse_call_result(&e).unwrap_err(), "TypeError: x is not a function");
        assert_eq!(parse_call_result(&json!({ "exceptionDetails": { "text": "Uncaught" } })).unwrap_err(), "Uncaught");
        assert_eq!(protocol_error_text(r#"{"code":-32000,"message":"Cannot find context with specified id"}"#), "Cannot find context with specified id");
        assert_eq!(protocol_error_text(""), "the DevTools protocol call failed");
        assert!(is_stale_context("Cannot find context with specified id"));
        assert!(is_stale_context("Execution context was destroyed."));
        assert!(!is_stale_context("No node with given id found"));
    }

    #[test]
    fn history_and_frames() {
        let h = json!({ "currentIndex": 1, "entries": [
            { "id": 10, "url": "https://a.test/", "title": "A" },
            { "id": 11, "url": "https://b.test/", "title": "B" } ] });
        assert_eq!(current_entry(&h), Some(("https://b.test/".into(), "B".into())));
        assert_eq!(history_target(&h, true).unwrap(), 10);
        assert_eq!(history_target(&h, false).unwrap_err(), "there is no page to go to");
        let first = json!({ "currentIndex": 0, "entries": [{ "id": 1, "url": "about:blank", "title": "" }] });
        assert!(history_target(&first, true).is_err());
        assert_eq!(main_frame_id(&json!({ "frameTree": { "frame": { "id": "MAIN" } } })).unwrap(), "MAIN");
        assert!(main_frame_id(&json!({})).is_err());
    }

    #[test]
    fn screenshots() {
        let viewport = screenshot(None);
        assert_eq!(viewport.params, json!({ "format": "png", "fromSurface": true }));
        let full = screenshot(Some((800.0, 5000.0)));
        assert_eq!(full.params["captureBeyondViewport"], true);
        assert_eq!(full.params["clip"], json!({ "x": 0, "y": 0, "width": 800.0, "height": 5000.0, "scale": 1 }));
        assert_eq!(decode_screenshot(&json!({ "data": "iVBORw0KGgo=" })).unwrap(), b"\x89PNG\r\n\x1a\n");
        assert!(decode_screenshot(&json!({})).is_err());
        assert!(decode_screenshot(&json!({ "data": "%%%" })).is_err());
        let c = screenshot_clip(10.0, 20.0, 300.0, 200.0, 2.0);
        assert_eq!(c.params["clip"], json!({ "x": 10.0, "y": 20.0, "width": 300.0, "height": 200.0, "scale": 2.0 }));
        assert_eq!(c.params["captureBeyondViewport"], true);
        assert_eq!(clip_scale(2.0, 2.0), 1.0, "a 2x display already doubles the clip scale");
        assert_eq!(clip_scale(3.0, 1.5), 2.0);
        assert_eq!(clip_scale(2.0, 1.0), 2.0);
        for bad in [0.0, -1.0, f64::NAN, 1000.0] {
            assert_eq!(clip_scale(2.0, bad), 2.0, "{bad}");
        }
        assert_eq!(parse_device_pixel_ratio(&json!({ "result": { "type": "number", "value": 1.25 } })), 1.25);
        assert_eq!(parse_device_pixel_ratio(&json!({})), 1.0);
        assert_eq!(device_pixel_ratio().method, "Runtime.evaluate");
        assert_eq!(page_offset(&json!({ "cssVisualViewport": { "pageX": 5.0, "pageY": 1500.5 } })), (5.0, 1500.5));
        assert_eq!(page_offset(&json!({})), (0.0, 0.0));
        assert_eq!(layout_width(&json!({ "cssLayoutViewport": { "clientWidth": 1024 } })), Some(1024.0));
        assert_eq!(layout_width(&json!({ "cssLayoutViewport": { "clientWidth": 0 } })), None);
    }

    #[test]
    fn mouse_clicks_count_up() {
        let ev = mouse_events(10.5, 20.0, 2);
        let types: Vec<&str> = ev.iter().map(|c| c.params["type"].as_str().unwrap()).collect();
        assert_eq!(types, ["mouseMoved", "mousePressed", "mouseReleased", "mousePressed", "mouseReleased"]);
        assert_eq!(ev[3].params["clickCount"], 2);
        assert_eq!(ev[1].params["x"], 10.5);
        assert_eq!(ev[1].params["button"], "left");
        assert_eq!(mouse_events(0.0, 0.0, 0).len(), 3, "a count of 0 is one click");
    }

    fn events(s: &KeyStroke) -> Vec<Value> {
        match key_events(s) {
            KeyAction::Events(e) => e,
            KeyAction::Insert(t) => panic!("insert {t:?}"),
        }
    }

    #[test]
    fn characters_carry_text_named_keys_carry_codes() {
        let s = text_strokes("aZ!é 7", false).unwrap();
        let a = events(&s[0]);
        assert_eq!((a[0]["type"].as_str(), a[0]["key"].as_str(), a[0]["code"].as_str(), a[0]["text"].as_str()), (Some("keyDown"), Some("a"), Some("KeyA"), Some("a")));
        assert_eq!(a[0]["windowsVirtualKeyCode"], 65);
        assert_eq!(a[1]["type"], "keyUp");
        let z = events(&s[1]);
        assert_eq!((z[0]["key"].as_str(), z[0]["text"].as_str(), z[0]["modifiers"].as_u64()), (Some("Z"), Some("Z"), Some(8)));
        let bang = events(&s[2]);
        assert_eq!((bang[0]["key"].as_str(), bang[0]["code"].as_str(), bang[0]["text"].as_str()), (Some("!"), Some("Digit1"), Some("!")));
        let e = events(&s[3]);
        assert_eq!((e[0]["key"].as_str(), e[0]["text"].as_str(), e[0]["code"].as_str()), (Some("é"), Some("é"), Some("")));
        let sp = events(&s[4]);
        assert_eq!((sp[0]["code"].as_str(), sp[0]["text"].as_str(), sp[0]["windowsVirtualKeyCode"].as_u64()), (Some("Space"), Some(" "), Some(32)));
        assert_eq!(events(&s[5])[0]["code"], "Digit7");

        let ent = events(&enter());
        assert_eq!((ent[0]["type"].as_str(), ent[0]["key"].as_str(), ent[0]["text"].as_str(), ent[0]["windowsVirtualKeyCode"].as_u64()), (Some("keyDown"), Some("Enter"), Some("\r"), Some(13)));
        let bs = events(&backspace());
        assert_eq!((bs[0]["type"].as_str(), bs[0]["key"].as_str(), bs[0].get("text")), (Some("rawKeyDown"), Some("Backspace"), None));
        let tab = events(&parse_combo("Shift+Tab").unwrap().stroke);
        assert_eq!((tab[0]["key"].as_str(), tab[0]["modifiers"].as_u64()), (Some("Tab"), Some(8)));
        assert_eq!(events(&parse_combo("ArrowDown").unwrap().stroke)[0]["windowsVirtualKeyCode"], 40);
        assert_eq!(events(&parse_combo("F5").unwrap().stroke)[0]["key"], "F5");
    }

    #[test]
    fn shortcuts_have_no_text_and_long_text_is_inserted() {
        let ca = events(&parse_combo("Control+a").unwrap().stroke);
        assert_eq!((ca[0]["type"].as_str(), ca[0]["key"].as_str(), ca[0]["code"].as_str(), ca[0]["modifiers"].as_u64()), (Some("rawKeyDown"), Some("a"), Some("KeyA"), Some(2)));
        assert!(ca[0].get("text").is_none());
        let alt = events(&parse_combo("Alt+x").unwrap().stroke);
        assert_eq!(alt[0]["modifiers"], 1);
        let long = "x".repeat(crate::input::PER_KEY_MAX_CHARS + 1);
        let strokes = text_strokes(&long, false).unwrap();
        assert!(matches!(key_events(&strokes[0]), KeyAction::Insert(ref t) if t.len() == crate::input::CHUNK_CHARS));
    }

    #[tokio::test]
    async fn isolated_calls_create_the_world_once_and_retry_a_stale_context() {
        let f = Fake::new(|m, p, n| match m {
            "Page.getFrameTree" => Ok(json!({ "frameTree": { "frame": { "id": "F" } } })),
            "Page.createIsolatedWorld" => Ok(json!({ "executionContextId": 40 + n })),
            // The second call finds its context gone (the page navigated).
            "Runtime.callFunctionOn" if n == 2 => Err("Cannot find context with specified id".into()),
            "Runtime.callFunctionOn" => Ok(json!({ "result": { "type": "string", "value": format!("ctx {}", p["executionContextId"]) } })),
            _ => Err(format!("unexpected {m}")),
        });
        let s = session(&f);
        assert_eq!(s.call_function(World::Isolated, "return 'x';", &[]).await.unwrap().as_deref(), Some("ctx 41"));
        assert_eq!(s.call_function(World::Isolated, "return 'x';", &[]).await.unwrap().as_deref(), Some("ctx 42"));
        assert_eq!(
            f.methods(),
            ["Page.getFrameTree", "Page.createIsolatedWorld", "Runtime.callFunctionOn", "Runtime.callFunctionOn", "Page.getFrameTree", "Page.createIsolatedWorld", "Runtime.callFunctionOn"]
        );
        assert_eq!(s.state.context(), Some(42));
        // A main-frame navigation drops it; a child frame's does not.
        assert!(!s.state.on_event("Page.frameNavigated", &json!({ "frame": { "id": "C", "parentId": "F" } })));
        assert_eq!(s.state.context(), Some(42));
        assert!(s.state.on_event("Page.frameNavigated", &json!({ "frame": { "id": "F" } })));
        assert_eq!(s.state.context(), None);
    }

    #[tokio::test]
    async fn install_replaces_only_our_scripts() {
        let f = Fake::new(|m, _, n| match m {
            "Page.addScriptToEvaluateOnNewDocument" => Ok(json!({ "identifier": format!("s{n}") })),
            "Page.removeScriptToEvaluateOnNewDocument" => Ok(json!({})),
            _ => Err(format!("unexpected {m}")),
        });
        let s = session(&f);
        s.install("capture", "agent").await.unwrap();
        s.install("capture2", "agent2").await.unwrap();
        let calls = f.calls.lock().unwrap().clone();
        let removed: Vec<&str> = calls.iter().filter(|(m, _)| m == "Page.removeScriptToEvaluateOnNewDocument").map(|(_, p)| p["identifier"].as_str().unwrap()).collect();
        assert_eq!(removed, ["s1", "s2"]);
        let worlds: Vec<Option<&str>> = calls.iter().filter(|(m, _)| m == "Page.addScriptToEvaluateOnNewDocument").map(|(_, p)| p["worldName"].as_str()).collect();
        assert_eq!(worlds, [None, Some(ISOLATED_WORLD), None, Some(ISOLATED_WORLD)]);
        s.uninstall().await.unwrap();
        assert!(s.state.take_scripts().is_empty());
    }

    #[tokio::test]
    async fn page_state_uses_the_browsers_url_and_ready_state() {
        let f = Fake::new(|m, _, _| match m {
            "Page.getNavigationHistory" => Ok(json!({ "currentIndex": 0, "entries": [{ "id": 1, "url": "https://x.test/a", "title": "X" }] })),
            "Page.getFrameTree" => Ok(json!({ "frameTree": { "frame": { "id": "F" } } })),
            "Page.createIsolatedWorld" => Ok(json!({ "executionContextId": 1 })),
            "Runtime.callFunctionOn" => Ok(json!({ "result": { "type": "string", "value": "interactive" } })),
            _ => Err(format!("unexpected {m}")),
        });
        let s = session(&f);
        assert_eq!(s.page_state().await.unwrap(), ("https://x.test/a".into(), true));
        assert_eq!(s.title().await.unwrap(), "X");
    }

    #[tokio::test]
    async fn keep_active_emulates_focus_and_wakes_the_page() {
        let f = Fake::new(|m, p, _| match m {
            "Emulation.setFocusEmulationEnabled" => {
                assert!(p["enabled"].is_boolean());
                Ok(json!({}))
            }
            "Page.setWebLifecycleState" => Err("not supported".into()),
            _ => Err(format!("unexpected {m}")),
        });
        let s = session(&f);
        s.keep_active(true).await.unwrap();
        s.keep_active(false).await.unwrap();
        let calls: Vec<String> = f.calls.lock().unwrap().iter().map(|(m, _)| m.clone()).collect();
        assert_eq!(calls, ["Emulation.setFocusEmulationEnabled", "Page.setWebLifecycleState", "Emulation.setFocusEmulationEnabled"]);
    }

    #[tokio::test]
    async fn back_with_no_history_says_so() {
        let f = Fake::new(|m, _, _| match m {
            "Page.getNavigationHistory" => Ok(json!({ "currentIndex": 0, "entries": [{ "id": 1, "url": "about:blank" }] })),
            _ => Err(format!("unexpected {m}")),
        });
        assert_eq!(session(&f).history(History::Back).await.unwrap_err(), "there is no page to go to");
    }

    #[tokio::test]
    async fn navigate_reports_the_browsers_load_error() {
        let f = Fake::new(|m, p, _| match (m, p["url"].as_str()) {
            ("Page.navigate", Some("http://ok.test/")) => Ok(json!({ "frameId": "F", "loaderId": "L" })),
            ("Page.navigate", _) => Ok(json!({ "frameId": "F", "errorText": "net::ERR_CONNECTION_REFUSED" })),
            _ => Err(format!("unexpected {m}")),
        });
        let s = session(&f);
        s.navigate("http://ok.test/").await.unwrap();
        assert!(s.navigate("http://down.test/").await.unwrap_err().contains("net::ERR_CONNECTION_REFUSED"));
        assert_eq!(navigate("http://a.test/x").params, json!({ "url": "http://a.test/x" }));
    }

    #[tokio::test]
    async fn cookies_are_deleted_by_name_domain_and_path() {
        let f = Fake::new(|m, _, _| match m {
            "Network.getCookies" => Ok(json!({ "cookies": [
                { "name": "sid", "domain": ".example.com", "path": "/" },
                { "name": "pref", "domain": "app.example.com", "path": "/x" },
                { "name": "other", "domain": ".example.com", "path": "/" } ] })),
            "Network.deleteCookies" => Ok(json!({})),
            _ => Err(format!("unexpected {m}")),
        });
        let s = session(&f);
        let d = s.delete_cookies_for(&["https://app.example.com/".into()]).await.unwrap();
        assert_eq!(d, ["example.com", "app.example.com"]);
        let deleted: Vec<Value> = f.calls.lock().unwrap().iter().filter(|(m, _)| m == "Network.deleteCookies").map(|(_, p)| p.clone()).collect();
        assert_eq!(deleted[1], json!({ "name": "pref", "domain": "app.example.com", "path": "/x" }));
        assert_eq!(clear_data_for_origin("https://a.test", &["local_storage", "indexeddb"]).params["storageTypes"], "local_storage,indexeddb");
    }
}
