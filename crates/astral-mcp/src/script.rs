//! `run_script`: an agent's JavaScript, run in the sandbox (`sandbox.rs`),
//! calling the other tools.
//!
//! The engine runs on its own thread; each `astral.*` call crosses back over
//! a channel to this async side, where it goes through exactly what an MCP
//! `tools/call` goes through — fresh settings, [`policy::authorize`] (enabled,
//! group, tab reachable in scope), the tool itself, an audit line and an
//! activity event (tool `run_script:<tool>`, audit `via: run_script:<runId>`).
//! What a tool returns reaches the script as the parsed object, not the
//! untrusted-wrapped text; the script's own result goes back to the agent
//! wrapped as untrusted, because it is made of page data.

use std::fmt::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::policy::{self, Settings, ToolGroup, CATALOG};
use crate::sandbox::{self, Limits, ScriptHost};
use crate::server::{arg_str, arg_u64, require, Handler, Host, Out, ToolOut};

pub const DEFAULT_TIMEOUT_MS: u64 = 30_000;
pub const MAX_TIMEOUT_MS: u64 = 120_000;
pub const MAX_CODE_CHARS: usize = 100_000;
/// The script's result as returned to the agent, in characters of JSON.
pub const MAX_RESULT_CHARS: usize = 20_000;

/// Short names a script may use besides the camelCase tool names.
const ALIASES: &[(&str, &str)] = &[("network", "network_requests"), ("console", "console_messages"), ("verifyText", "verify_text_visible")];

fn camel(snake: &str) -> String {
    let mut out = String::with_capacity(snake.len());
    let mut up = false;
    for c in snake.chars() {
        if c == '_' {
            up = true;
        } else if up {
            out.push(c.to_ascii_uppercase());
            up = false;
        } else {
            out.push(c);
        }
    }
    out
}

/// `astral.*` function name → tool name: every catalog tool but `run_script`,
/// in camelCase, plus [`ALIASES`].
#[must_use]
pub fn api_functions() -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = CATALOG.iter().filter(|t| t.name != "run_script").map(|t| (camel(t.name), t.name.to_owned())).collect();
    v.extend(ALIASES.iter().map(|(a, t)| ((*a).to_owned(), (*t).to_owned())));
    v
}

fn group_name(g: ToolGroup) -> &'static str {
    match g {
        ToolGroup::Read => "read",
        ToolGroup::Navigate => "navigate",
        ToolGroup::Interact => "interact",
        ToolGroup::Network => "network",
        ToolGroup::Console => "console",
        ToolGroup::Screenshot => "screenshot",
        ToolGroup::Evaluate => "evaluate",
        ToolGroup::Errors => "console or network",
        ToolGroup::Script => "script",
    }
}

/// What a script gets back from a tool, when it differs from the tool's JSON.
fn returns(tool: &str) -> &'static str {
    match tool {
        "network_requests" => "{entries:[{seq, kind, method, url, status, durationMs, size, initiator, failed, error?}], nextSince}; fields/verbose add headers, timing, bodies",
        "console_messages" => "{messages:[{seq, level, kind?, text, source?, line?, column?}], nextSince}; verbose adds stack and ts",
        "errors" => "{groups:[{id, kind, count, message, action?:{kind,label,role?}, at?, request?:{method,url,status?,durationMs?}}], nextSeq, hidden}",
        "snapshot" | "snapshot_diff" => "{text, note}: the tree as text, refs inline ([ref=e12])",
        "screenshot" => "{taken, bytes}: images cannot pass through a script; call the screenshot tool to see one",
        "list_tabs" => "{tabs:[{id, title, url, kind, shared, active, profile}]}",
        _ => "the same object the tool returns",
    }
}

fn first_sentence(s: &str) -> &str {
    s.find(". ").map_or(s, |i| &s[..=i])
}

/// `astral.help(topic)`: no topic → the function list; a function or tool
/// name → its documentation; `limits` → the limits.
#[must_use]
pub fn help(topic: Option<&str>, settings: &Settings) -> String {
    let fns = api_functions();
    let off = |g: ToolGroup| if settings.groups.allows(g) { String::new() } else { format!(" [off: the user turned off the {} group]", group_name(g)) };
    let Some(topic) = topic.map(str::trim).filter(|t| !t.is_empty()) else {
        let mut s = String::from(
            "astral.* — every function is async and takes the same argument object as the MCP tool it mirrors (tabId may be left out when run_script got one; a bare string is taken as tabId). Results are parsed objects. A refused or failed call throws an Error.\n",
        );
        for (name, tool) in &fns {
            if ALIASES.iter().any(|(a, _)| a == name) {
                continue;
            }
            if let Some(spec) = policy::spec(tool) {
                let _ = writeln!(s, "- {name}() → {tool}: {}{}", first_sentence(spec.description), off(spec.group));
            }
        }
        s.push_str("Aliases: network = networkRequests, console = consoleMessages, verifyText = verifyTextVisible. Also: astral.call(toolName, args), astral.sleep(ms) (max 10000 each), console.log(...) (returned in logs), astral.help('<function>') for arguments and return shape, astral.help('limits').");
        return s;
    };
    if topic == "limits" {
        return format!(
            "Limits per run: timeoutMs (default {DEFAULT_TIMEOUT_MS}, max {MAX_TIMEOUT_MS}; the script is stopped, not asked), 200 tool calls, 64 MB of memory, 1 MB of stack, {MAX_RESULT_CHARS} characters of result (longer results are cut and marked), 100 console lines. No network, no files, no timers (astral.sleep is the only wait), nothing kept between runs."
        );
    }
    let tool = fns.iter().find(|(n, t)| n == topic || t == topic).map(|(_, t)| t.clone());
    let Some(spec) = tool.as_deref().and_then(policy::spec) else {
        return format!("No function {topic:?}. astral.help() lists them.");
    };
    let mut s = format!("astral.{}(args) → the {} tool (group {}){}\n{}\nArguments:", camel(spec.name), spec.name, group_name(spec.group), off(spec.group), spec.description);
    if spec.args.is_empty() {
        s.push_str(" none");
    }
    for (name, schema, required) in spec.args {
        let v: Value = serde_json::from_str(schema).unwrap_or(Value::Null);
        let ty = match v.get("type") {
            Some(Value::String(t)) => t.clone(),
            Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("|"),
            _ if v.get("anyOf").is_some() => "string|array".into(),
            _ => "any".into(),
        };
        let _ = write!(s, "\n- {name}: {ty}{}", if *required { if *name == "tabId" { " (required unless run_script got one)" } else { " (required)" } } else { "" });
        if let Some(e) = v.get("enum").or_else(|| v.pointer("/items/enum")).and_then(Value::as_array) {
            let _ = write!(s, " one of {}", e.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "));
        }
        if let Some(d) = v.get("description").and_then(Value::as_str) {
            let _ = write!(s, " — {d}");
        }
    }
    let _ = write!(s, "\nReturns: {}", returns(spec.name));
    s
}

/// One `astral.*` call on its way to the async side.
struct Call {
    tool: String,
    args: Value,
    reply: std::sync::mpsc::Sender<Result<Value, String>>,
}

/// The sandbox thread's end of the channel.
struct ChannelHost {
    tx: tokio::sync::mpsc::UnboundedSender<Call>,
    settings: Settings,
}

impl ScriptHost for ChannelHost {
    fn call(&mut self, tool: &str, args: Value, deadline: Instant) -> Result<Value, String> {
        let (reply, rx) = std::sync::mpsc::channel();
        self.tx.send(Call { tool: tool.to_owned(), args, reply }).map_err(|_| "Astral stopped the script".to_owned())?;
        rx.recv_timeout(deadline.saturating_duration_since(Instant::now()) + Duration::from_millis(200))
            .map_err(|_| format!("{tool} did not answer before the script's time ran out"))?
    }
    fn help(&self, topic: Option<&str>) -> String {
        help(topic, &self.settings)
    }
}

/// Sets `cancel` when dropped, so an abandoned call (the client cancelled,
/// the session ended) stops its script.
struct CancelOnDrop(Arc<AtomicBool>);

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

fn run_id() -> String {
    use ring::rand::SecureRandom as _;
    let mut b = [0u8; 4];
    let _ = ring::rand::SystemRandom::new().fill(&mut b);
    crate::transport::hex(&b)
}

impl Out {
    /// As a value inside a script: parsed, never wrapped.
    pub(crate) fn into_script_value(self) -> Value {
        match self {
            Out::Page(_, v) | Out::Plain(v) | Out::Lines { data: v, .. } | Out::PageError { value: v, .. } => v,
            Out::PageText { body, trailer, .. } => {
                if let Ok(mut v) = serde_json::from_str::<Value>(&body) {
                    if let (Some(o), false) = (v.as_object_mut(), trailer.is_empty()) {
                        o.insert("note".into(), Value::String(trailer));
                    }
                    return v;
                }
                let mut m = Map::new();
                m.insert("text".into(), Value::String(body));
                if !trailer.is_empty() {
                    m.insert("note".into(), Value::String(trailer));
                }
                Value::Object(m)
            }
            Out::Image(png) => json!({ "taken": true, "bytes": png.len(), "note": "images cannot pass through a script: call the screenshot tool directly to see it" }),
        }
    }
}

/// The result as the agent gets it: capped at [`MAX_RESULT_CHARS`].
fn capped_result(v: Value) -> (Value, bool) {
    let text = v.to_string();
    if text.chars().count() <= MAX_RESULT_CHARS {
        return (v, false);
    }
    let cut: String = text.chars().take(MAX_RESULT_CHARS).collect();
    (Value::String(cut), true)
}

impl<H: Host> Handler<H> {
    pub(crate) async fn run_script(&self, args: &Map<String, Value>) -> ToolOut {
        let code = require(args, "code")?;
        if code.chars().count() > MAX_CODE_CHARS {
            return Err(format!("code longer than {MAX_CODE_CHARS} characters"));
        }
        let timeout = Duration::from_millis(arg_u64(args, "timeoutMs").unwrap_or(DEFAULT_TIMEOUT_MS).clamp(1000, MAX_TIMEOUT_MS));
        let default_tab = arg_str(args, "tabId").map(|t| t.chars().take(200).collect::<String>());
        let run = run_id();
        let limits = Limits { timeout, ..Limits::default() };
        let deadline = Instant::now() + timeout;

        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Call>();
        let (done_tx, mut done_rx) = tokio::sync::oneshot::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let _guard = CancelOnDrop(Arc::clone(&cancel));
        let host = ChannelHost { tx, settings: self.shared.host.settings() };
        let code = code.to_owned();
        let thread_cancel = Arc::clone(&cancel);
        std::thread::Builder::new()
            .name("astral-run-script".into())
            .stack_size(8 * 1024 * 1024)
            .spawn(move || {
                let out = sandbox::run_blocking(&code, &api_functions(), &limits, &thread_cancel, host);
                let _ = done_tx.send(out);
            })
            .map_err(|e| format!("could not start the script: {e}"))?;

        // Serve the script's calls until it settles. The sandbox enforces the
        // deadline itself; this guard only covers a thread that never answers.
        let hard_stop = tokio::time::Instant::from_std(deadline + Duration::from_secs(5));
        let outcome = loop {
            tokio::select! {
                Some(call) = rx.recv() => {
                    let r = tokio::time::timeout_at(tokio::time::Instant::from_std(deadline), self.script_call(&call.tool, call.args, default_tab.as_deref(), &run))
                        .await
                        .unwrap_or_else(|_| Err(format!("{} did not finish before the script's time ran out", call.tool)));
                    let _ = call.reply.send(r);
                }
                out = &mut done_rx => break out.map_err(|_| "the script stopped unexpectedly".to_owned())?,
                () = tokio::time::sleep_until(hard_stop) => {
                    cancel.store(true, Ordering::Relaxed);
                    return Err(format!("the script did not stop after {} ms", timeout.as_millis()));
                }
            }
        };

        let mut out = Map::new();
        out.insert("ok".into(), json!(outcome.value.is_ok()));
        let failure = match outcome.value {
            Ok(v) => {
                let (v, truncated) = capped_result(v);
                out.insert("result".into(), v);
                if truncated {
                    out.insert("truncated".into(), json!(true));
                    out.insert("note".into(), json!(format!("the result was longer than {MAX_RESULT_CHARS} characters and was cut: return less (filter or summarize in the script)")));
                }
                None
            }
            Err((f, msg)) => {
                out.insert("error".into(), json!(msg.chars().take(4000).collect::<String>()));
                out.insert("errorKind".into(), json!(f.as_str()));
                Some(f)
            }
        };
        if !outcome.logs.is_empty() {
            out.insert("logs".into(), json!(outcome.logs));
        }
        if outcome.logs_dropped > 0 {
            out.insert("logsDropped".into(), json!(outcome.logs_dropped));
        }
        out.insert("calls".into(), json!(outcome.calls));
        out.insert("ms".into(), json!(u64::try_from(outcome.elapsed.as_millis()).unwrap_or(u64::MAX)));
        out.insert("runId".into(), json!(run));
        let what = format!("the result of run_script {run} (built from tool results, so it carries page content)");
        Ok(match failure {
            None => Out::Page(what, Value::Object(out)),
            Some(f) => Out::PageError { what, value: Value::Object(out), audit: format!("script {}", f.as_str()) },
        })
    }

    /// One `astral.*` call: authorized, run and recorded like a `tools/call`.
    async fn script_call(&self, tool: &str, args: Value, default_tab: Option<&str>, run: &str) -> Result<Value, String> {
        let Value::Object(mut args) = args else { return Err("arguments must be an object".into()) };
        let host = &*self.shared.host;
        let settings = host.settings();
        let outcome = if tool == "run_script" {
            Err("run_script cannot call itself".to_owned())
        } else if !settings.groups.script || !settings.enabled {
            Err("run_script was turned off by the user (Astral → Settings → Developer)".to_owned())
        } else {
            if policy::spec(tool).is_some_and(|s| s.needs_tab) && !args.contains_key("tabId") {
                if let Some(t) = default_tab {
                    args.insert("tabId".into(), json!(t));
                }
            }
            let tab_id = args.get("tabId").and_then(Value::as_str).map(str::to_owned);
            let tabs = host.list_tabs().await;
            let tab = tab_id.as_deref().and_then(|id| tabs.iter().find(|t| t.id == id));
            let facts = tab.map(|t| policy::TabFacts { kind: t.kind, shared: t.shared });
            match policy::authorize(&settings, tool, tab_id.as_deref(), facts) {
                Ok(spec) => self.run(spec, tab_id.as_deref().unwrap_or_default(), tab, &tabs, &settings, &args).await.map(Out::into_script_value),
                Err(e) => Err(e.to_string()),
            }
        };
        let tab_id = args.get("tabId").and_then(Value::as_str).map(str::to_owned);
        let label = format!("run_script:{}", tool.chars().take(40).collect::<String>());
        self.record_via(&label, tab_id, outcome.as_ref().err().map(String::as_str), Some(&format!("run_script:{run}")));
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_camel_case_and_cover_the_catalog() {
        let fns = api_functions();
        let find = |n: &str| fns.iter().find(|(a, _)| a == n).map(|(_, t)| t.as_str());
        assert_eq!(find("listTabs"), Some("list_tabs"));
        assert_eq!(find("pressKey"), Some("press_key"));
        assert_eq!(find("verifyTextVisible"), Some("verify_text_visible"));
        assert_eq!(find("network"), Some("network_requests"));
        assert_eq!(find("console"), Some("console_messages"));
        assert_eq!(find("errorDetail"), Some("error_detail"));
        assert_eq!(find("runScript"), None, "no recursion");
        assert_eq!(fns.len(), CATALOG.len() - 1 + ALIASES.len());
    }

    #[test]
    fn help_is_lazy_and_says_what_is_off() {
        let s = Settings { enabled: true, ..Settings::default() };
        let all = help(None, &s);
        assert!(all.contains("- click() → click:") && !all.contains("- network_requests") && all.contains("networkRequests() → network_requests"), "{all}");
        assert!(all.contains("evaluate() → evaluate") && all.contains("[off: the user turned off the evaluate group]"));
        assert!(all.len() < 6000, "the overview stays short: {}", all.len());
        let net = help(Some("network"), &s);
        assert!(net.contains("minDurationMs: number") && net.contains("Returns: {entries:"), "{net}");
        let click = help(Some("click"), &s);
        assert!(click.contains("tabId: string (required unless run_script got one)") && click.contains("input: string one of auto, native, synthetic"), "{click}");
        assert!(help(Some("limits"), &s).contains("200 tool calls"));
        assert!(help(Some("nope"), &s).contains("No function"));
    }

    #[test]
    fn script_values_are_parsed_never_wrapped() {
        assert_eq!(Out::Page("x".into(), json!({"a": 1})).into_script_value(), json!({"a": 1}));
        let v = Out::PageText { what: "w".into(), body: "{\"tabs\":[]}".into(), trailer: "No tabs".into() }.into_script_value();
        assert_eq!(v, json!({"tabs": [], "note": "No tabs"}));
        let v = Out::PageText { what: "w".into(), body: "- button \"Go\" [ref=e1]".into(), trailer: String::new() }.into_script_value();
        assert_eq!(v, json!({"text": "- button \"Go\" [ref=e1]"}));
        assert_eq!(Out::Image(vec![1, 2, 3]).into_script_value()["bytes"], 3);
    }

    #[test]
    fn results_are_capped() {
        let (v, cut) = capped_result(json!({"a": "x".repeat(MAX_RESULT_CHARS)}));
        assert!(cut);
        assert_eq!(v.as_str().unwrap().chars().count(), MAX_RESULT_CHARS);
        let (v, cut) = capped_result(json!([1, 2]));
        assert!(!cut);
        assert_eq!(v, json!([1, 2]));
    }
}
