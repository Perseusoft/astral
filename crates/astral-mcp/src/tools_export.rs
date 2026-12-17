//! `astral-mcp tools --json`: the tool catalogue as a stable JSON document,
//! the source of the public docs' reference (`apps/landing/src/data/mcp-tools.json`).
//!
//! The document lists the FULL catalogue: every group on (including
//! `evaluate` and `script`) and code mode off, so nothing is hidden by a
//! user's settings. It carries no version, so a version bump never makes
//! the committed copy stale. It needs no running app and no network, and holds only
//! static catalogue text: no paths, user names or environment values.

use serde_json::{json, Value};

use crate::policy::{Groups, Settings, ToolGroup};
use crate::server::tools_for;

/// `(id, group, title, description)` in display order.
const GROUPS: &[(&str, ToolGroup, &str, &str)] = &[
    ("read", ToolGroup::Read, "Read", "Read page content: tabs, snapshots, text and element queries."),
    ("navigate", ToolGroup::Navigate, "Navigate", "Open tabs, navigate, go back and forward, reload and wait for the page."),
    ("interact", ToolGroup::Interact, "Interact", "Act on the page: click, type, press keys, scroll and select."),
    ("network", ToolGroup::Network, "Network", "Inspect the requests a page made."),
    ("console", ToolGroup::Console, "Console", "Read the page's console messages."),
    ("screenshot", ToolGroup::Screenshot, "Screenshot", "Capture screenshots and recordings of a tab."),
    ("evaluate", ToolGroup::Evaluate, "Evaluate", "Run JavaScript in the page. Off by default."),
    ("fetch", ToolGroup::Fetch, "Fetch", "page_fetch: send requests, any method, with the shared tab's session to that tab's own site. Off by default."),
    ("upload", ToolGroup::Upload, "Upload", "upload: put files from the project root (and folders the user added) into a page's file input. Off by default."),
    ("streamSend", ToolGroup::StreamSend, "Send to streams", "stream_send: send a message on a WebSocket the page opened, as if the page sent it. Off by default."),
    ("errors", ToolGroup::Errors, "Errors", "The Error Inbox: grouped page errors. Visible when Console or Network is on."),
    ("script", ToolGroup::Script, "Scripts", "run_script: agent-written JavaScript in a sandbox that calls the other tools. Off by default."),
    ("tests", ToolGroup::Tests, "Tests", "Test runs and saved tests. Needs the Scripts group as well."),
    ("services", ToolGroup::Services, "Services", "services_list: the dev services listening on this computer and Docker containers that publish a port. Read only; on by default."),
    ("requests", ToolGroup::Requests, "Requests", "request_list, request_get, request_run, request_save, request_scenario, request_history, request_evidence, request_collections, request_collection_run: saved API requests with variables, assertions, scenarios, timings and evidence, and collections of them run in order. request_openapi_import, request_folder, request_move, request_delete, request_collection_save, request_collection_delete and request_env set a project up: import an OpenAPI document into folders, organise requests and collections, edit envs and variable references. A write on a protected env asks the user, and so does pointing an env at a new server. On by default."),
];

fn group_default_on(g: ToolGroup) -> bool {
    let d = Groups::default();
    match g {
        ToolGroup::Errors => d.console || d.network,
        // On by default, but only effective once Scripts is on too.
        ToolGroup::Tests => d.tests,
        ToolGroup::Services => d.services,
        ToolGroup::Requests => d.requests,
        other => d.allows(other),
    }
}

fn group_id(g: ToolGroup) -> &'static str {
    GROUPS.iter().find(|(_, x, _, _)| *x == g).map_or("", |(id, _, _, _)| id)
}

/// The document, deterministic: tools sorted by group (display order) then name.
#[must_use]
pub fn render() -> Value {
    let settings = Settings {
        enabled: true,
        groups: Groups { evaluate: true, fetch: true, upload: true, stream_send: true, script: true, tests: true, ..Groups::default() },
        compact_tools: false,
        ..Settings::default()
    };
    let order = |id: &str| GROUPS.iter().position(|(g, _, _, _)| *g == id).unwrap_or(usize::MAX);
    let mut tools: Vec<(usize, String, Value)> = tools_for(&settings)
        .into_iter()
        .map(|t| {
            let v = serde_json::to_value(&t).unwrap_or(Value::Null);
            let name = t.name.to_string();
            let group = crate::policy::spec(&name).map_or("", |s| group_id(s.group));
            let mut o = serde_json::Map::new();
            o.insert("name".into(), json!(name));
            o.insert("group".into(), json!(group));
            if let Some(title) = v.get("title").filter(|x| x.is_string()) {
                o.insert("title".into(), title.clone());
            }
            o.insert("description".into(), v.get("description").cloned().unwrap_or(json!("")));
            o.insert("inputSchema".into(), v.get("inputSchema").cloned().unwrap_or(json!({})));
            if let Some(ro) = v.pointer("/annotations/readOnlyHint").filter(|x| x.is_boolean()) {
                o.insert("readOnly".into(), ro.clone());
            }
            (order(group), name, Value::Object(o))
        })
        .collect();
    tools.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));

    let prompts: Vec<Value> = crate::prompts::list()
        .iter()
        .filter_map(|p| serde_json::to_value(p).ok())
        .map(|p| {
            json!({
                "name": p.get("name").cloned().unwrap_or(Value::Null),
                "description": p.get("description").cloned().unwrap_or(Value::Null),
                "arguments": p.get("arguments").cloned().unwrap_or(json!([])),
            })
        })
        .collect();

    json!({
        "groups": GROUPS.iter().map(|(id, g, title, desc)| json!({
            "id": id, "title": title, "description": desc, "defaultOn": group_default_on(*g),
        })).collect::<Vec<_>>(),
        "tools": tools.into_iter().map(|t| t.2).collect::<Vec<_>>(),
        "prompts": prompts,
    })
}

/// Pretty JSON with a trailing newline.
#[must_use]
pub fn render_string() -> String {
    let mut s = serde_json::to_string_pretty(&render()).unwrap_or_default();
    s.push('\n');
    s
}
