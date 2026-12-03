//! The JavaScript sandbox behind `run_script`: QuickJS (via `rquickjs`),
//! one fresh runtime per run, on the calling (blocking) thread.
//!
//! What a script can reach is exactly what is put in its global object:
//!
//! * the ECMAScript built-ins (JSON, Math, Date, Promise, RegExp, …);
//! * `astral.*`, whose every function ends in the host callback given to
//!   [`run_blocking`] — in Astral, the same permission-checked, audited tool
//!   dispatch an MCP call goes through;
//! * `console.log/info/warn/error/debug`, collected (capped) into `logs`.
//!
//! There is no `quickjs-libc` (so no `std`/`os` modules, no file system, no
//! network, no timers — `astral.sleep` is the only way to wait), no module
//! loader, and nothing persists between runs. Limits: memory and stack
//! (QuickJS's own accounting), wall-clock time (an interrupt handler, which
//! raises an exception the script cannot catch), and tool calls per run.
//!
//! Host calls are synchronous from the engine's point of view (the thread
//! blocks until the tool answers), so `await astral.click(…)` simply resolves
//! on the next microtask; `Promise.all` over tool calls runs them one by one.

// Product and language names (QuickJS, ECMAScript, RegExp) are prose here.
#![allow(clippy::doc_markdown)]

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use rquickjs::{CatchResultExt, CaughtError, Context, Function, Promise, Runtime};
use serde_json::{json, Value};

/// The limits of one run.
#[derive(Debug, Clone)]
pub struct Limits {
    pub timeout: Duration,
    pub memory_bytes: usize,
    pub stack_bytes: usize,
    /// Tool calls (`astral.*` except `help`) per run.
    pub max_calls: usize,
    /// Longest `astral.sleep`, per call.
    pub max_sleep: Duration,
    /// Console lines kept, and characters kept per line and in total.
    pub max_log_lines: usize,
    pub max_log_line_chars: usize,
    pub max_log_chars: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(30),
            memory_bytes: 64 * 1024 * 1024,
            stack_bytes: 1024 * 1024,
            max_calls: 200,
            max_sleep: Duration::from_secs(10),
            max_log_lines: 100,
            max_log_line_chars: 500,
            max_log_chars: 8000,
        }
    }
}

/// Why a run did not produce a value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// The script threw, or its promise rejected.
    Exception,
    /// It did not parse.
    Syntax,
    /// Wall-clock limit.
    Timeout,
    /// Memory limit.
    Memory,
    /// It awaited something that can never settle.
    Stalled,
    /// Astral stopped it (the call was cancelled).
    Cancelled,
    /// The engine could not be set up.
    Engine,
}

impl Failure {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Exception => "exception",
            Self::Syntax => "syntax",
            Self::Timeout => "timeout",
            Self::Memory => "memory",
            Self::Stalled => "stalled",
            Self::Cancelled => "cancelled",
            Self::Engine => "engine",
        }
    }
}

/// What a run produced.
#[derive(Debug, Clone)]
pub struct Outcome {
    /// The script's return value, as JSON (`null` for none).
    pub value: Result<Value, (Failure, String)>,
    pub logs: Vec<String>,
    /// Console lines not kept (over the caps).
    pub logs_dropped: usize,
    /// Tool calls made (including refused ones).
    pub calls: usize,
    pub elapsed: Duration,
}

/// The host side of `astral.*`: `(tool, args) → result`. Help and sleep are
/// handled here, not by the host.
pub trait ScriptHost {
    /// Run one tool call. `Err` becomes a JS `Error` with that message.
    ///
    /// # Errors
    ///
    /// Whatever the tool or the permission check refused, as text.
    fn call(&mut self, tool: &str, args: Value, deadline: Instant) -> Result<Value, String>;
    /// `astral.help(topic)`.
    fn help(&self, topic: Option<&str>) -> String;
    /// A test-run operation (`astral.test`, `astral.step`, `astral.expect.*`
    /// bookkeeping, see `testexec.rs`). Not a tool call: not counted against
    /// `max_calls`. Hosts without test runs keep the default.
    ///
    /// # Errors
    ///
    /// What the host refused, as text.
    fn test(&mut self, op: &str, args: Value, deadline: Instant) -> Result<Value, String> {
        let _ = (op, args, deadline);
        Err("test runs are not available here".into())
    }
    /// What `astral.env()`, `astral.url()` and `astral.credential()` read:
    /// `{env: {name, baseUrl} | null, credentials: {"<name>": {name, username?}}}`.
    /// Never a secret value. Hosts without a project keep the default.
    fn context(&self) -> Value {
        Value::Null
    }
}

/// The global API, installed before the script runs. `__astral_*` are the
/// raw host functions; they are captured in closures and removed from the
/// global object, so a script sees only `astral` and `console`.
const PRELUDE: &str = r#"(function (g, fns) {
  'use strict';
  const call = g.__astral_call, help = g.__astral_help, sleep = g.__astral_sleep, log = g.__astral_log, testop = g.__astral_test, ctxRaw = g.__astral_ctx;
  delete g.__astral_call; delete g.__astral_help; delete g.__astral_sleep; delete g.__astral_log; delete g.__astral_test; delete g.__astral_ctx;
  const CTX = (function () { try { return (ctxRaw ? JSON.parse(ctxRaw) : null) || {}; } catch (_) { return {}; } })();
  function invoke(tool, args) {
    if (typeof args === 'string') args = { tabId: args };
    if (args === undefined || args === null) args = {};
    if (typeof args !== 'object' || Array.isArray(args)) throw new TypeError(tool + ': pass an argument object, e.g. {tabId: "panel-1"}');
    const r = JSON.parse(call(tool, JSON.stringify(args)));
    if (!r.ok) { const e = new Error(r.error); e.tool = tool; throw e; }
    return r.value;
  }
  const astral = {};
  for (const [name, tool] of Object.entries(fns)) {
    astral[name] = async function (args) { return invoke(tool, args); };
  }
  astral.call = async function (tool, args) { return invoke(String(tool), args); };
  // astral.fetch(url, init) reads like the web API (#138); {url, method, headers, body, tabId} works too.
  astral.fetch = async function (url, init) {
    const a = url !== null && typeof url === 'object' && !Array.isArray(url) ? url : Object.assign({}, init !== null && typeof init === 'object' ? init : {}, { url: url });
    return invoke('page_fetch', a);
  };
  // astral.request('orders/create-order', {env, vars, repeat, expect}) or astral.request({from: 'curl …'}) (#173).
  astral.request = async function (idOrArgs, opts) {
    const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    const base = typeof idOrArgs === 'string' ? { id: idOrArgs } : plain(idOrArgs) ? Object.assign({}, idOrArgs) : null;
    if (base === null) throw new TypeError('astral.request: pass a saved request id or {id | from, env, vars, repeat, expect}');
    return invoke('request_run', Object.assign(base, plain(opts) ? opts : {}));
  };
  astral.help = function (topic) { return help(topic === undefined || topic === null ? '' : String(topic)); };
  astral.sleep = async function (ms) { sleep(Number(ms) || 0); };

  // ── Project context (saved tests, #32): never a secret value ──
  function noEnv() { return new Error("no env: this run has no project env. Run a saved test (test_run), or pass env (and project) to run_script. astral.help('tests')"); }
  astral.env = function () {
    if (!CTX.env) throw noEnv();
    return Object.freeze({ name: String(CTX.env.name), baseUrl: String(CTX.env.baseUrl) });
  };
  astral.url = function (path) {
    if (!CTX.env) throw noEnv();
    const p = path === undefined || path === null ? '' : String(path);
    if (/^https?:\/\//i.test(p)) return p;
    return String(CTX.env.baseUrl).replace(/\/+$/, '') + '/' + p.replace(/^\/+/, '');
  };
  astral.credential = function (name) {
    const all = CTX.credentials || {};
    const n = String(name);
    if (!Object.prototype.hasOwnProperty.call(all, n)) {
      const known = Object.keys(all);
      throw new Error('no credential ' + JSON.stringify(n) + (known.length ? ' (declared: ' + known.join(', ') + ')' : ' (this project declares none in .astral/config.json)'));
    }
    return Object.freeze(Object.assign({}, all[n]));
  };

  // ── Test runs (testexec.rs does the recording) ──
  function T(op, args) {
    const r = JSON.parse(testop(op, JSON.stringify(args === undefined ? {} : args)));
    if (!r.ok) { const e = new Error(r.error); e.testOp = op; throw e; }
    return r.value;
  }
  let inTest = false, inStep = false;
  class AssertionError extends Error {
    constructor(message, assertion) { super(message); this.name = 'AssertionError'; this.assertion = assertion; }
  }
  function describeError(e) {
    if (e instanceof Error) return (e.name === 'Error' || e.name === 'AssertionError') ? e.message : e.name + ': ' + e.message;
    try { return typeof e === 'string' ? e : JSON.stringify(e); } catch (_) { return String(e); }
  }
  function failure(e) {
    return { error: describeError(e), assertion: e && e.assertion ? e.assertion : null, stepFailed: !!(e && e.astralStepFailed) };
  }
  astral.test = async function (name, fn, opts) {
    if (typeof name === 'function') { opts = fn; fn = name; name = 'test'; }
    if (typeof fn !== 'function') throw new TypeError('astral.test(name, async () => {...}, {tabId, continueOnFailure, record, guide})');
    if (inTest) throw new Error('astral.test cannot be nested');
    opts = opts || {};
    T('begin', { name: String(name), tabId: opts.tabId, continueOnFailure: !!opts.continueOnFailure, record: opts.record, guide: opts.guide });
    inTest = true;
    let fail = null;
    try { await fn(); } catch (e) { fail = failure(e); }
    inTest = false; inStep = false;
    return T('end', fail || {});
  };
  astral.step = async function (name, fn) {
    if (typeof name === 'function') { fn = name; name = ''; }
    if (typeof fn !== 'function') throw new TypeError('astral.step(name, async () => {...})');
    if (!inTest) throw new Error('astral.step runs inside astral.test(name, async () => {...}) or a run_script call with test: {name}');
    if (inStep) throw new Error('astral.step cannot be nested');
    T('stepStart', { name: String(name) });
    inStep = true;
    let fail = null, value;
    try { value = await fn(); } catch (e) { fail = failure(e); }
    inStep = false;
    const r = T('stepEnd', fail || {});
    if (r.status === 'failed' && r.stop) {
      const e = new Error('step "' + name + '" failed' + (fail ? ': ' + fail.error : ': an expectation failed'));
      e.astralStepFailed = true;
      throw e;
    }
    return value;
  };
  function check(a) {
    a.pass = !!a.pass;
    if (inTest) T('assert', a);
    if (!a.pass) {
      throw new AssertionError('expect.' + a.kind + ' failed: ' + a.description +
        (a.expected !== undefined ? ' — expected ' + a.expected : '') + (a.actual !== undefined ? ', got ' + a.actual : '') +
        (a.message ? ' (' + a.message + ')' : ''), a);
    }
    return a;
  }
  function locArgs(loc) {
    if (typeof loc === 'string') return /^e\d+$/.test(loc) ? { ref: loc } : { text: loc };
    if (loc && typeof loc === 'object' && !Array.isArray(loc)) {
      const a = {};
      for (const k of ['ref', 'role', 'name', 'text', 'css', 'nth', 'exact']) if (loc[k] !== undefined) a[k] = loc[k];
      return a;
    }
    throw new TypeError('a locator is {role, name, text, css, nth, exact}, a ref like "e12", or a text');
  }
  function locText(loc) {
    const a = locArgs(loc);
    if (a.ref) return 'ref ' + a.ref;
    return [a.role, a.name !== undefined ? JSON.stringify(String(a.name)) : null, a.text !== undefined ? 'text ' + JSON.stringify(String(a.text)) : null, a.css !== undefined ? 'css ' + JSON.stringify(String(a.css)) : null, a.nth !== undefined ? 'nth ' + a.nth : null].filter(Boolean).join(' ');
  }
  const timeoutOf = (o) => Math.min(30000, Math.max(0, Number(o && o.timeoutMs !== undefined ? o.timeoutMs : 5000) || 0));
  const expect = {
    visible: async function (loc, o) {
      const r = invoke('verify_element', Object.assign(locArgs(loc), { state: 'visible', timeoutMs: timeoutOf(o) }));
      return check({ kind: 'visible', description: locText(loc) + ' is visible', pass: r.pass, message: r.evidence });
    },
    hidden: async function (loc, o) {
      const r = invoke('verify_element', Object.assign(locArgs(loc), { state: 'hidden', timeoutMs: timeoutOf(o) }));
      return check({ kind: 'hidden', description: locText(loc) + ' is hidden', pass: r.pass, message: r.evidence });
    },
    text: async function (loc, contains, o) {
      if (contains === undefined || (contains !== null && typeof contains === 'object')) {
        o = contains;
        const text = String(loc);
        const r = invoke('verify_text_visible', { text, timeoutMs: timeoutOf(o) });
        return check({ kind: 'text', description: 'text ' + JSON.stringify(text) + ' is visible', pass: r.pass, expected: text, message: r.evidence });
      }
      const want = String(contains);
      const r = invoke('verify_element', Object.assign(locArgs(loc), { text: want, state: 'visible', timeoutMs: timeoutOf(o) }));
      let actual;
      if (!r.pass) {
        try {
          const f = invoke('find', Object.assign(locArgs(loc), { limit: 3 }));
          actual = f.matches && f.matches.length ? f.matches.map((m) => JSON.stringify(String(m.text || m.name || m.value || '').slice(0, 120))).join(', ') : 'no element matches ' + locText(loc);
        } catch (e) { actual = e.message; }
      }
      return check({ kind: 'text', description: locText(loc) + ' contains ' + JSON.stringify(want), pass: r.pass, expected: want, actual, message: r.evidence });
    },
    url: async function (want, o) {
      const t = timeoutOf(o);
      if (want instanceof RegExp) {
        const until = Date.now() + t;
        let url = '';
        for (;;) {
          url = String(T('page', {}).url || '');
          want.lastIndex = 0;
          if (want.test(url) || Date.now() >= until) break;
          sleep(200);
        }
        want.lastIndex = 0;
        return check({ kind: 'url', description: 'URL matches ' + String(want), pass: want.test(url), expected: String(want), actual: url });
      }
      const r = invoke('verify_url', { pattern: String(want), timeoutMs: t });
      return check({ kind: 'url', description: 'URL contains ' + JSON.stringify(String(want)), pass: r.pass, expected: String(want), message: r.evidence });
    },
    request: async function (m, o) {
      m = m || {};
      const r = T('expectRequest', { urlContains: m.urlContains, method: m.method, status: m.status, timeoutMs: timeoutOf(o || m) });
      if (!r.pass) throw new AssertionError(r.text, r.assertion);
      return r.assertion;
    },
    noErrors: async function (o) {
      o = o || {};
      const r = T('expectNoErrors', { kinds: o.kinds, waitMs: o.waitMs, ignoreStatus: o.ignoreStatus, ignore: o.ignore });
      if (!r.pass) throw new AssertionError(r.text, r.assertion);
      return r.assertion;
    },
    layout: async function (o) {
      o = o || {};
      const r = T('assertLayout', { rules: o.rules, ignore: o.ignore, maxFindings: o.maxFindings });
      // An engine without layout: recorded as skipped, never a pass.
      if (r.skipped) return r.check;
      if (!r.pass) throw new AssertionError(r.text, r.assertion);
      return r.check;
    },
  };
  // Stream messages (#161): wait for one, and record that it arrived.
  expect.stream = async function (match, o) {
    const a = Object.assign({}, o);
    a.match = typeof match === 'string' ? { text: match } : match instanceof RegExp ? { regex: match.source } : match;
    a.timeoutMs = timeoutOf(o);
    const r = invoke('stream_wait', a);
    const want = JSON.stringify(a.match);
    return check({
      kind: 'stream', description: 'a stream message matches ' + want, pass: !!r.matched, expected: want,
      actual: r.matched ? undefined : 'no matching message in ' + r.waitedMs + ' ms (' + r.checked + ' checked)',
      message: r.matched ? 'stream ' + r.stream + ', message ' + r.message.n : undefined,
    });
  };
  astral.expect = Object.freeze(expect);
  // astral.streams.*: the stream tools, grouped (the same arguments as the tools).
  astral.streams = Object.freeze({
    list: async function (a) { return invoke('streams_list', a); },
    messages: async function (a) { return invoke('stream_messages', a); },
    wait: async function (a) { return invoke('stream_wait', a); },
    send: async function (a) { return invoke('stream_send', a); },
  });
  astral.assertLayout = expect.layout;
  astral.screenshot = async function (args) {
    if (!inTest) return invoke('screenshot', args);
    if (typeof args === 'string') args = { name: args };
    return T('screenshot', args || {});
  };
  g.astral = Object.freeze(astral);
  function fmt(x) {
    if (typeof x === 'string') return x;
    if (x instanceof Error) return x.name + ': ' + x.message;
    try { const s = JSON.stringify(x); return s === undefined ? String(x) : s; } catch (_) { return String(x); }
  }
  const out = (level) => function () { log(level, Array.prototype.map.call(arguments, fmt).join(' ')); };
  g.console = Object.freeze({ log: out('log'), info: out('info'), warn: out('warn'), error: out('error'), debug: out('debug') });
})(globalThis, "#;

/// What the script's promise settles into: a JSON string either way.
const EPILOGUE: &str = r#"
})().then(
  (v) => { let s; try { s = JSON.stringify(v === undefined ? null : v, (k, x) => typeof x === 'bigint' ? String(x) : x); } catch (e) { s = JSON.stringify('[the result could not be serialized: ' + e.message + ']'); } return '{"ok":true,"value":' + (s === undefined ? 'null' : s) + '}'; },
  (e) => { let m; try { m = e instanceof Error ? (e.name + ': ' + e.message + (e.stack ? '\n' + e.stack : '')) : (typeof e === 'string' ? e : JSON.stringify(e)); } catch (_) { m = String(e); } return JSON.stringify({ ok: false, error: String(m) }); }
)"#;

struct Shared {
    logs: Vec<String>,
    log_chars: usize,
    logs_dropped: usize,
    calls: usize,
}

/// Run `code` (the body of an async function) with `fns` (camelCase name →
/// tool name) exposed as `astral.*`. Blocks until it settles, fails or hits a
/// limit; `cancel` stops it from outside.
#[allow(clippy::too_many_lines)] // one engine setup, one run, one teardown
pub fn run_blocking<H: ScriptHost + 'static>(code: &str, fns: &[(String, String)], limits: &Limits, cancel: &Arc<AtomicBool>, host: H) -> Outcome {
    let started = Instant::now();
    let deadline = started + limits.timeout;
    let shared = Rc::new(RefCell::new(Shared { logs: Vec::new(), log_chars: 0, logs_dropped: 0, calls: 0 }));
    let finish = |value: Result<Value, (Failure, String)>, shared: &Rc<RefCell<Shared>>| {
        let s = shared.borrow();
        Outcome { value, logs: s.logs.clone(), logs_dropped: s.logs_dropped, calls: s.calls, elapsed: started.elapsed() }
    };
    let engine_err = |e: rquickjs::Error| (Failure::Engine, format!("the script engine could not start: {e}"));

    let rt = match Runtime::new() {
        Ok(rt) => rt,
        Err(e) => return finish(Err(engine_err(e)), &shared),
    };
    rt.set_memory_limit(limits.memory_bytes);
    rt.set_max_stack_size(limits.stack_bytes);
    let interrupted = Arc::new(AtomicBool::new(false));
    {
        let (cancel, interrupted) = (Arc::clone(cancel), Arc::clone(&interrupted));
        rt.set_interrupt_handler(Some(Box::new(move || {
            let stop = cancel.load(Ordering::Relaxed) || Instant::now() >= deadline;
            if stop {
                interrupted.store(true, Ordering::Relaxed);
            }
            stop
        })));
    }
    let ctx = match Context::full(&rt) {
        Ok(c) => c,
        Err(e) => return finish(Err(engine_err(e)), &shared),
    };
    let host = Rc::new(RefCell::new(host));
    let fns_json = Value::Object(fns.iter().map(|(name, tool)| (name.clone(), Value::String(tool.clone()))).collect()).to_string();

    let result: Result<Value, (Failure, String)> = ctx.with(|ctx| {
        let globals = ctx.globals();
        let install = || -> rquickjs::Result<()> {
            let (h, s, max_calls) = (Rc::clone(&host), Rc::clone(&shared), limits.max_calls);
            globals.set(
                "__astral_call",
                Function::new(ctx.clone(), move |tool: String, args: String| -> String {
                    let calls = {
                        let mut s = s.borrow_mut();
                        s.calls += 1;
                        s.calls
                    };
                    let r = if calls > max_calls {
                        Err(format!("this script reached the limit of {max_calls} tool calls"))
                    } else {
                        match serde_json::from_str::<Value>(&args) {
                            Ok(a) => h.borrow_mut().call(&tool, a, deadline),
                            Err(e) => Err(format!("bad arguments: {e}")),
                        }
                    };
                    match r {
                        Ok(v) => json!({ "ok": true, "value": v }).to_string(),
                        Err(e) => json!({ "ok": false, "error": e }).to_string(),
                    }
                })?,
            )?;
            let h = Rc::clone(&host);
            globals.set(
                "__astral_test",
                Function::new(ctx.clone(), move |op: String, args: String| -> String {
                    let r = match serde_json::from_str::<Value>(&args) {
                        Ok(a) => h.borrow_mut().test(&op, a, deadline),
                        Err(e) => Err(format!("bad arguments: {e}")),
                    };
                    match r {
                        Ok(v) => json!({ "ok": true, "value": v }).to_string(),
                        Err(e) => json!({ "ok": false, "error": e }).to_string(),
                    }
                })?,
            )?;
            let ctx_json = host.borrow().context();
            if !ctx_json.is_null() {
                globals.set("__astral_ctx", ctx_json.to_string())?;
            }
            let h = Rc::clone(&host);
            globals.set(
                "__astral_help",
                Function::new(ctx.clone(), move |topic: String| -> String { h.borrow().help(Some(topic.as_str()).filter(|t| !t.is_empty())) })?,
            )?;
            let max_sleep = limits.max_sleep;
            let cancel = Arc::clone(cancel);
            globals.set(
                "__astral_sleep",
                Function::new(ctx.clone(), move |ms: f64| {
                    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                    let want = Duration::from_millis(if ms.is_finite() && ms > 0.0 { ms as u64 } else { 0 }).min(max_sleep);
                    let until = (Instant::now() + want).min(deadline);
                    while Instant::now() < until && !cancel.load(Ordering::Relaxed) {
                        std::thread::sleep(until.saturating_duration_since(Instant::now()).min(Duration::from_millis(50)));
                    }
                })?,
            )?;
            let (s, lim) = (Rc::clone(&shared), limits.clone());
            globals.set(
                "__astral_log",
                Function::new(ctx.clone(), move |level: String, text: String| {
                    let mut s = s.borrow_mut();
                    let mut line: String = format!("{level}: {text}").chars().take(lim.max_log_line_chars).collect();
                    if line.len() < text.len() + level.len() + 2 {
                        line.push('…');
                    }
                    let n = line.chars().count();
                    if s.logs.len() >= lim.max_log_lines || s.log_chars + n > lim.max_log_chars {
                        s.logs_dropped += 1;
                    } else {
                        s.log_chars += n;
                        s.logs.push(line);
                    }
                })?,
            )?;
            ctx.eval::<(), _>(format!("{PRELUDE}{fns_json});"))?;
            Ok(())
        };
        install().map_err(|e| if interrupted.load(Ordering::Relaxed) { stopped(cancel) } else { engine_err(e) })?;

        // The script is the body of an async function; its first line is
        // line 1 of what QuickJS reports.
        let src = format!("(async () => {{{code}{EPILOGUE}");
        let promise: Promise = match ctx.eval::<Promise, _>(src).catch(&ctx) {
            Ok(p) => p,
            Err(e) => return Err(classify(&e, &interrupted, cancel)),
        };
        match promise.finish::<String>().catch(&ctx) {
            Ok(json) => {
                let v: Value = serde_json::from_str(&json).unwrap_or_else(|_| json!({ "ok": false, "error": "the script result was not valid JSON" }));
                if v.get("ok") == Some(&Value::Bool(true)) {
                    Ok(v.get("value").cloned().unwrap_or(Value::Null))
                } else {
                    let msg = v.get("error").and_then(Value::as_str).unwrap_or("the script failed").to_owned();
                    if msg.contains("out of memory") {
                        Err((Failure::Memory, memory_message(limits)))
                    } else if msg == "null" {
                        // QuickJS rejects with null when it cannot even
                        // allocate its "out of memory" error. A script that
                        // literally throws null lands here too.
                        Err((Failure::Memory, format!("{} (or the script threw null)", memory_message(limits))))
                    } else {
                        Err((Failure::Exception, msg))
                    }
                }
            }
            Err(CaughtError::Error(rquickjs::Error::WouldBlock)) => {
                if interrupted.load(Ordering::Relaxed) {
                    Err(stopped(cancel))
                } else {
                    Err((Failure::Stalled, "the script awaited a promise that can never settle: there are no timers here (use await astral.sleep(ms) to wait)".into()))
                }
            }
            Err(e) => Err(classify(&e, &interrupted, cancel)),
        }
    });
    let result = match result {
        // An interrupt can surface as an ordinary exception in a job.
        Err((Failure::Exception | Failure::Stalled, _)) if interrupted.load(Ordering::Relaxed) => Err(stopped(cancel)),
        r => r,
    };
    let result = result.map_err(|(f, m)| match f {
        Failure::Timeout => (f, format!("the script was stopped after {} ms (timeoutMs; max 120000)", limits.timeout.as_millis())),
        _ => (f, m),
    });
    drop(ctx);
    drop(rt);
    finish(result, &shared)
}

/// Does `code` (the body of an async function, as `run_script` takes it)
/// parse? Nothing is run: the source is compiled into a function that is
/// never called, in a fresh runtime with a small memory limit and a short
/// time limit.
///
/// # Errors
///
/// The `SyntaxError` (with its line), or an engine failure.
pub fn check_syntax(code: &str) -> Result<(), String> {
    let rt = Runtime::new().map_err(|e| format!("the script engine could not start: {e}"))?;
    rt.set_memory_limit(32 * 1024 * 1024);
    rt.set_max_stack_size(1024 * 1024);
    let until = Instant::now() + Duration::from_secs(2);
    rt.set_interrupt_handler(Some(Box::new(move || Instant::now() >= until)));
    let ctx = Context::full(&rt).map_err(|e| format!("the script engine could not start: {e}"))?;
    ctx.with(|ctx| {
        // The same wrapping as a run, so line numbers match.
        match ctx.eval::<Function, _>(format!("(async () => {{{code}\n}})")).catch(&ctx) {
            Ok(_) => Ok(()),
            Err(CaughtError::Exception(ex)) => {
                let name: String = ex.get::<_, String>("name").unwrap_or_else(|_| "Error".into());
                let line: Option<i32> = ex.get::<_, i32>("lineNumber").ok();
                Err(format!("{name}: {}{}", ex.message().unwrap_or_default(), line.map(|l| format!(" (line {l})")).unwrap_or_default()))
            }
            Err(e) => Err(e.to_string()),
        }
    })
}

fn memory_message(limits: &Limits) -> String {
    format!("the script ran out of memory (limit {} MB)", limits.memory_bytes / (1024 * 1024))
}

fn stopped(cancel: &AtomicBool) -> (Failure, String) {
    if cancel.load(Ordering::Relaxed) {
        (Failure::Cancelled, "the script was stopped by Astral".into())
    } else {
        (Failure::Timeout, String::new())
    }
}

fn classify(e: &CaughtError<'_>, interrupted: &AtomicBool, cancel: &AtomicBool) -> (Failure, String) {
    if interrupted.load(Ordering::Relaxed) {
        return stopped(cancel);
    }
    let text = match e {
        CaughtError::Exception(ex) => {
            let msg = ex.message().unwrap_or_default();
            let name: String = ex.get::<_, String>("name").unwrap_or_else(|_| "Error".into());
            let stack = ex.stack().unwrap_or_default();
            if name == "SyntaxError" {
                return (Failure::Syntax, format!("SyntaxError: {msg}{}", if stack.is_empty() { String::new() } else { format!("\n{stack}") }));
            }
            format!("{name}: {msg}{}", if stack.is_empty() { String::new() } else { format!("\n{stack}") })
        }
        CaughtError::Value(v) => format!("{v:?}"),
        CaughtError::Error(err) => err.to_string(),
    };
    if text.contains("out of memory") || matches!(e, CaughtError::Error(rquickjs::Error::Allocation)) {
        return (Failure::Memory, String::new());
    }
    (Failure::Exception, text)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A host that answers `echo` with its arguments and refuses everything else.
    struct Echo {
        seen: Rc<RefCell<Vec<String>>>,
    }

    impl ScriptHost for Echo {
        fn call(&mut self, tool: &str, args: Value, _deadline: Instant) -> Result<Value, String> {
            self.seen.borrow_mut().push(tool.to_owned());
            match tool {
                "echo" => Ok(json!({ "echo": args })),
                "network_requests" => Ok(json!({ "entries": [
                    {"url": "/api/a", "status": 200, "durationMs": 20},
                    {"url": "/api/slow", "status": 200, "durationMs": 2400},
                    {"url": "/api/pay", "status": 500, "durationMs": 90}
                ]})),
                other => Err(format!("the {other} tool is turned off by the user (Astral → Settings → Developer)")),
            }
        }
        fn help(&self, topic: Option<&str>) -> String {
            format!("help for {}", topic.unwrap_or("everything"))
        }
    }

    fn fns() -> Vec<(String, String)> {
        vec![("echo".into(), "echo".into()), ("network".into(), "network_requests".into()), ("click".into(), "click".into())]
    }

    fn run_with(code: &str, limits: &Limits) -> (Outcome, Vec<String>) {
        let seen = Rc::new(RefCell::new(Vec::new()));
        let out = run_blocking(code, &fns(), limits, &Arc::new(AtomicBool::new(false)), Echo { seen: Rc::clone(&seen) });
        let seen = seen.borrow().clone();
        (out, seen)
    }

    fn run(code: &str) -> Outcome {
        run_with(code, &Limits::default()).0
    }

    #[test]
    fn returns_values_and_parsed_tool_results() {
        let o = run("const r = await astral.echo({tabId: 'p1', n: 2}); return {n: r.echo.n * 21, tab: r.echo.tabId};");
        assert_eq!(o.value.unwrap(), json!({"n": 42, "tab": "p1"}));
        assert_eq!(o.calls, 1);
        assert_eq!(run("1 + 1").value.unwrap(), Value::Null, "no return → null");
    }

    #[test]
    fn filters_inside_the_script() {
        let o = run("const {entries} = await astral.network({tabId: 'p1'}); return entries.filter(e => e.status >= 400 || e.durationMs > 1000).map(e => e.url);");
        assert_eq!(o.value.unwrap(), json!(["/api/slow", "/api/pay"]));
    }

    #[test]
    fn a_refused_call_is_a_catchable_error_with_the_policy_message() {
        let o = run("try { await astral.click({tabId: 'p1', ref: 'e1'}); return 'clicked'; } catch (e) { return e.message; }");
        assert!(o.value.unwrap().as_str().unwrap().contains("turned off by the user"));
        let o = run("await astral.click({tabId: 'p1', ref: 'e1'});");
        let (f, msg) = o.value.unwrap_err();
        assert_eq!(f, Failure::Exception);
        assert!(msg.contains("turned off"), "{msg}");
    }

    #[test]
    fn console_is_collected_and_capped() {
        let o = run("console.log('a', {b: 1}, [2]); console.error(new TypeError('x')); for (let i = 0; i < 500; i++) console.log('line', i); return 1;");
        assert_eq!(o.logs[0], "log: a {\"b\":1} [2]");
        assert_eq!(o.logs[1], "error: TypeError: x");
        assert_eq!(o.logs.len(), 100);
        assert_eq!(o.logs_dropped, 402);
        let o = run(&format!("console.log('{}');", "y".repeat(2000)));
        assert!(o.logs[0].chars().count() <= 501 && o.logs[0].ends_with('…'));
    }

    #[test]
    fn an_infinite_loop_times_out_and_cannot_catch_it() {
        let limits = Limits { timeout: Duration::from_millis(300), ..Limits::default() };
        let t0 = Instant::now();
        let (o, _) = run_with("while (true) { try { for (;;) {} } catch (e) {} }", &limits);
        let (f, msg) = o.value.unwrap_err();
        assert_eq!(f, Failure::Timeout, "{msg}");
        assert!(msg.contains("stopped after 300 ms"), "{msg}");
        assert!(t0.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn a_memory_bomb_fails_cleanly() {
        let limits = Limits { memory_bytes: 16 * 1024 * 1024, ..Limits::default() };
        let (o, _) = run_with("const a = []; while (true) a.push('x'.repeat(1 << 16) + a.length);", &limits);
        let (f, msg) = o.value.unwrap_err();
        assert_eq!(f, Failure::Memory, "{msg}");
        assert!(msg.contains("16 MB"), "{msg}");
    }

    #[test]
    fn deep_recursion_is_a_range_error_not_a_crash() {
        let (f, msg) = run("function f(n) { return f(n + 1) + 1; } return f(0);").value.unwrap_err();
        assert_eq!(f, Failure::Exception);
        assert!(msg.contains("RangeError") || msg.contains("stack"), "{msg}");
    }

    #[test]
    fn the_call_cap_holds() {
        let limits = Limits { max_calls: 5, ..Limits::default() };
        let (o, seen) = run_with("let n = 0; try { for (;;) { await astral.echo({}); n++; } } catch (e) { return [n, e.message]; }", &limits);
        let v = o.value.unwrap();
        assert_eq!(v[0], 5);
        assert!(v[1].as_str().unwrap().contains("limit of 5 tool calls"));
        assert_eq!(seen.len(), 5, "the host never sees calls past the cap");
        assert_eq!(o.calls, 6);
    }

    #[test]
    fn syntax_errors_and_stalls_are_explained() {
        let (f, msg) = run("return (;").value.unwrap_err();
        assert_eq!(f, Failure::Syntax, "{msg}");
        let (f, msg) = run("await new Promise(() => {});").value.unwrap_err();
        assert_eq!(f, Failure::Stalled);
        assert!(msg.contains("astral.sleep"), "{msg}");
    }

    #[test]
    fn nothing_but_astral_and_console_is_reachable() {
        let o = run("return [typeof __astral_call, typeof require, typeof fetch, typeof setTimeout, typeof XMLHttpRequest, typeof std, typeof os, typeof astral.click, Object.isFrozen(astral)];");
        assert_eq!(o.value.unwrap(), json!(["undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "undefined", "function", true]));
        let (f, _) = run("import('fs')").value.map(|_| ()).err().unwrap_or((Failure::Exception, String::new()));
        assert_eq!(f, Failure::Exception);
    }

    #[test]
    fn help_sleep_and_string_tab_shorthand() {
        let o = run("return [astral.help(), astral.help('network')];");
        assert_eq!(o.value.unwrap(), json!(["help for everything", "help for network"]));
        assert_eq!(o.calls, 0, "help is not a tool call");
        let t0 = Instant::now();
        run("await astral.sleep(120);").value.unwrap();
        assert!(t0.elapsed() >= Duration::from_millis(120));
        assert_eq!(run("return (await astral.echo('panel-9')).echo;").value.unwrap(), json!({"tabId": "panel-9"}));
    }

    #[test]
    fn cancel_stops_a_run() {
        let cancel = Arc::new(AtomicBool::new(true));
        let o = run_blocking("for (;;) {}", &fns(), &Limits::default(), &cancel, Echo { seen: Rc::default() });
        assert_eq!(o.value.unwrap_err().0, Failure::Cancelled);
    }

    struct WithCtx;
    impl ScriptHost for WithCtx {
        fn call(&mut self, tool: &str, args: Value, _deadline: Instant) -> Result<Value, String> {
            Ok(json!({ "tool": tool, "args": args }))
        }
        fn help(&self, _topic: Option<&str>) -> String {
            String::new()
        }
        fn context(&self) -> Value {
            json!({ "env": { "name": "local", "baseUrl": "http://127.0.0.1:4555/" }, "credentials": { "devlab.demo": { "name": "devlab.demo", "username": "demo@devlab.test" } } })
        }
    }

    #[test]
    fn the_project_context_is_readable_and_holds_no_secret() {
        let fill = vec![("fill".to_owned(), "type".to_owned())];
        let run = |code: &str| run_blocking(code, &fill, &Limits::default(), &Arc::new(AtomicBool::new(false)), WithCtx).value;
        let v = run("return [astral.env(), astral.url('/login'), astral.url('a/b'), astral.url(), astral.credential('devlab.demo'), typeof __astral_ctx, Object.keys(astral.credential('devlab.demo'))];").unwrap();
        assert_eq!(v, json!([{ "name": "local", "baseUrl": "http://127.0.0.1:4555/" }, "http://127.0.0.1:4555/login", "http://127.0.0.1:4555/a/b", "http://127.0.0.1:4555/", { "name": "devlab.demo", "username": "demo@devlab.test" }, "undefined", ["name", "username"]]));
        let e = run("try { astral.credential('admin'); } catch (e) { return e.message; }").unwrap();
        assert!(e.as_str().unwrap().contains("declared: devlab.demo"), "{e}");
        // The credential travels to Rust by name; the script never has a value.
        let v = run("return await astral.fill({ref: 'e2', credential: 'devlab.demo', field: 'password'});").unwrap();
        assert_eq!(v["tool"], "type");
        assert_eq!(v["args"]["credential"], "devlab.demo");
        // Without a context: a clear error.
        let e = run_blocking("try { astral.env(); } catch (e) { return e.message; }", &fns(), &Limits::default(), &Arc::new(AtomicBool::new(false)), Echo { seen: Rc::default() }).value.unwrap();
        assert!(e.as_str().unwrap().contains("no env"), "{e}");
    }

    #[test]
    fn syntax_is_checked_without_running_anything() {
        assert!(check_syntax("await astral.click({}); for (;;) {}").is_ok(), "an endless loop parses and is never run");
        let e = check_syntax("await astral.test('x', async () => {\n  await astral.click({);\n});").unwrap_err();
        assert!(e.contains("SyntaxError"), "{e}");
        assert!(check_syntax("return 1").is_ok());
    }

    #[test]
    fn each_run_is_fresh() {
        run("globalThis.leak = 1;").value.unwrap();
        assert_eq!(run("return typeof leak;").value.unwrap(), "undefined");
    }
}
