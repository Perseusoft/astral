//! The MCP tools that set a project's Requests up (#212): import an `OpenAPI`
//! document into a folder, organise folders, move and delete requests, save and
//! delete collections, and edit the project's envs and variable references.
//!
//! Every tool here WRITES (files under `.astral/`, or the network for a spec
//! URL), so none of them runs inside `run_script` ([`WRITE_TOOLS`]) and none is
//! batched or listed in code mode. The rules, in one place:
//!
//! * **Same library, same rules as the panel.** Folders, moves, collections and
//!   the spec importer are the functions the Tauri commands call
//!   ([`super::folders`], [`super::collections`], [`super::openapi`],
//!   [`super::tools::load_spec`]); a spec URL is fetched by
//!   [`super::exec::fetch_spec`], which asks the user in a native dialog for a
//!   first request to an undeclared loopback port. A public URL is fetched only
//!   when its origin is the baseUrl of an env of a project the user added, or
//!   the origin of a tab the user shared with agents (the page they are looking
//!   at); anything else is refused, so an agent cannot use Astral as a way to
//!   reach arbitrary hosts.
//! * **Spec text is untrusted.** Everything the document wrote (operation
//!   names, paths, notes, the server URL) sits in one [`crate::untrusted::wrap`]
//!   block via [`Out::Lines`]; our own sentence after it holds only numbers, ids
//!   made of `a-z0-9-` and a hash we computed.
//! * **A delete needs `confirm: true` and the person's approval in a native
//!   dialog ([`ConfirmKind::Delete`])** (the rule of `test_delete` for a project
//!   test); deleting requests together with a folder needs `deleteRequests`
//!   as well.
//! * **Envs are a trust decision.** Adding an env, or pointing one at another
//!   origin, in a project the user added makes that origin a target of its
//!   requests (and a loopback port a trusted one), and `env` / `local` secret
//!   references are not bound to an origin. So that change opens a native
//!   confirmation ([`ConfirmKind::EnvBaseUrl`]); no answer is a refusal. An
//!   agent never weakens a protected env: it cannot turn protection off, delete
//!   such an env or point it elsewhere.
//! * **No secret ever crosses.** A variable is a reference
//!   (`{keychain}` / `{env}` / `{local}`) or a plain value that does not look
//!   like a credential; the user types a secret in Astral's Requests panel.

use std::path::Path;

use serde_json::{json, Map, Value};
use url::Url;

use super::collections::{self, Collection};
use super::folders;
use super::model;
use super::openapi::{self, OpenApiPreview};
use super::plan::{self, ConfirmKind, ConfirmNotice};
use super::tools::{self, read_saved, saved_ids, tidy};
use crate::policy::TabKind;
use crate::project::{self, VarValue};
use crate::server::{arg_bool, arg_str, require, Handler, Host, Out, ToolOut};
use crate::upload;

/// The tools of this module: all write, so a script may not call them.
pub const WRITE_TOOLS: &[&str] = &["request_openapi_import", "request_folder", "request_move", "request_delete", "request_scenario", "request_collection_save", "request_collection_delete", "request_env"];

/// Variables set in one `request_env` call.
const MAX_ENV_VARS: usize = 50;
/// Longest plain variable value.
const MAX_VAR_CHARS: usize = 2048;

fn string_list(args: &Map<String, Value>, key: &str, max: usize) -> Result<Option<Vec<String>>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Array(a)) => {
            if a.len() > max {
                return Err(format!("{key} has at most {max} entries"));
            }
            a.iter().map(|v| v.as_str().map(str::to_owned).ok_or_else(|| format!("{key} must be a list of strings"))).collect::<Result<Vec<_>, _>>().map(Some)
        }
        Some(_) => Err(format!("{key} must be a list of strings")),
    }
}

fn need_confirm(args: &Map<String, Value>, what: &str) -> Result<(), String> {
    if arg_bool(args, "confirm") {
        Ok(())
    } else {
        Err(format!("{what} is destructive: pass confirm: true to go ahead (files in a git repo can be restored from git, others cannot)"))
    }
}

/// The refusal when the person does not approve a delete.
fn delete_refused(what: &str) -> String {
    format!("refused: deleting {what} needs the user's approval (a native dialog in Astral), and it was not given (declined, closed, no answer in 60 s, or this host cannot ask). Nothing was deleted")
}

/// How many ids sit in each folder, for a summary line.
fn per_folder(ids: &[String]) -> Vec<(String, usize)> {
    let mut m: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for id in ids {
        *m.entry(model::split_id(id).0.unwrap_or("(top level)").to_owned()).or_default() += 1;
    }
    m.into_iter().collect()
}

impl<H: Host> Handler<H> {
    /// Ask the person, in a native dialog, to approve a delete an agent asked
    /// for. `what` is Astral's own description, already bounded and quoted.
    pub(crate) async fn approve_delete(&self, root: &Path, what: String) -> Result<(), String> {
        let notice = ConfirmNotice {
            kind: ConfirmKind::Delete,
            method: "DELETE".into(),
            target: what.clone(),
            env: None,
            override_header: None,
            body_bytes: 0,
            port: None,
            project: root.file_name().map(|n| tidy(&n.to_string_lossy(), 80)),
        };
        if self.shared.host.confirm_request(notice).await {
            Ok(())
        } else {
            Err(delete_refused(&what))
        }
    }

    // ── OpenAPI ──────────────────────────────────────────────────────────────

    /// The origin to allow for the spec URL's fetch (see the module notes), if any.
    async fn spec_origin(&self, raw: &str) -> Option<String> {
        let u = Url::parse(raw.trim()).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host().is_some())?;
        let origin = project::origin_of(&u);
        let host = &*self.shared.host;
        // Loopback and an env's own origin are allowed by the plan anyway: the origin only fills a relative `servers`.
        if plan::is_loopback_url(&u) {
            return Some(origin);
        }
        let env_origin = host.user_projects().iter().any(|r| project::load_config(r).ok().flatten().is_some_and(|c| project::env_origins(&c).contains(&origin)));
        if env_origin {
            return Some(origin);
        }
        let tabs = host.list_tabs().await;
        tabs.iter().any(|t| t.shared && t.kind == TabKind::Browser && Url::parse(&t.url).is_ok_and(|tu| project::origin_of(&tu) == origin)).then_some(origin)
    }

    /// The document of `url` | `text` | `path` (exactly one), parsed.
    async fn spec_preview(&self, root: &Path, args: &Map<String, Value>) -> Result<OpenApiPreview, String> {
        let (url, text, path) = (arg_str(args, "url"), arg_str(args, "text"), arg_str(args, "path"));
        if [url, text, path].iter().filter(|v| v.is_some_and(|s| !s.trim().is_empty())).count() != 1 {
            return Err("give exactly one of url (Astral fetches it), text (the pasted JSON) or path (a file inside the project)".into());
        }
        let host = &*self.shared.host;
        let text = match path {
            Some(p) => {
                // The rules of `upload`: inside the project root, no `..`, no hidden folder, nothing git ignores, no link out, 5 MB.
                let (p, r) = (p.to_owned(), root.to_path_buf());
                let cap = openapi::MAX_DOC_BYTES as u64;
                let files = tokio::task::spawn_blocking(move || upload::load_files(&[p], &[upload::AllowedRoot { path: r, allow_ignored: false }], upload::Limits { file_bytes: cap, total_bytes: cap, files: 1 }))
                    .await
                    .map_err(|e| e.to_string())??;
                let f = files.into_iter().next().ok_or("no file")?;
                Some(String::from_utf8(f.bytes).map_err(|_| "the file is not text".to_owned())?)
            }
            None => text.map(str::to_owned),
        };
        let fallback = match url {
            Some(u) => self.spec_origin(u).await,
            None => None,
        };
        tools::load_spec(host, text, url.map(str::to_owned), fallback).await.map_err(|e| {
            if url.is_some() && e.contains("is not an allowed target") {
                format!("{e}. From an agent a public spec URL is fetched only when a tab the user shared is on that origin: open it in a shared tab, or save the JSON inside the project and pass path, or ask the user to import it in Astral's Requests panel")
            } else {
                e
            }
        })
    }

    /// `request_openapi_import`: `preview: true` lists what a document would become;
    /// without it, the document is read again and the chosen operations are saved.
    pub(crate) async fn request_openapi_import(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        let preview_only = arg_bool(args, "preview");
        let sha = arg_str(args, "specSha256").map(str::to_owned);
        let wanted = string_list(args, "operations", openapi::MAX_OPERATIONS)?;
        if !preview_only && sha.is_none() {
            return Err("an import needs specSha256: call request_openapi_import with preview: true on the same document first and pass the specSha256 it returns".into());
        }
        let mut preview = self.spec_preview(&root, args).await?;
        if let Some(f) = arg_str(args, "folder").filter(|f| !f.trim().is_empty()) {
            openapi::nest_under(&mut preview, f)?;
        }
        if preview_only {
            let ids: Vec<String> = preview.operations.iter().map(|o| o.id.clone()).collect();
            let r2 = root.clone();
            let existing = tokio::task::spawn_blocking(move || saved_ids(&r2, None).map(|have| ids.into_iter().filter(|i| have.contains(i)).collect::<Vec<_>>())).await.map_err(|e| e.to_string())??;
            return Ok(render_preview(&preview, &existing));
        }
        let sha = sha.unwrap_or_default();
        // An import replaces a saved request with the same id: the person approves that, as for a delete.
        let chosen: Vec<String> = preview.operations.iter().filter(|o| wanted.as_ref().is_none_or(|w| w.contains(&o.id))).map(|o| o.id.clone()).collect();
        let r2 = root.clone();
        let replaced = tokio::task::spawn_blocking(move || saved_ids(&r2, None).map(|have| chosen.into_iter().filter(|i| have.contains(i)).collect::<Vec<_>>())).await.map_err(|e| e.to_string())??;
        if !replaced.is_empty() && preview.spec_sha256.eq_ignore_ascii_case(sha.trim()) {
            let shown: Vec<String> = replaced.iter().take(5).map(|i| format!("{:?}", tidy(i, 80))).collect();
            let more = if replaced.len() > 5 { format!(" and {} more", replaced.len() - 5) } else { String::new() };
            self.approve_delete(&root, format!("the {} existing saved request(s) {}{more}, which importing this API description would overwrite", replaced.len(), shown.join(", "))).await.map_err(|e| e.replace("Nothing was deleted", "Nothing was imported"))?;
        }
        let r2 = root.clone();
        let done = tokio::task::spawn_blocking(move || openapi::import_selected(&r2, preview, wanted.as_deref(), &sha)).await.map_err(|e| e.to_string())??;
        let (r3, kc) = (root.clone(), self.keychain());
        let setup = env_setup(&r3, &done.variables.iter().map(|v| v.name.clone()).collect::<Vec<_>>(), &kc);
        Ok(render_imported(&done, &setup))
    }

    // ── folders, moves, deletes ──────────────────────────────────────────────

    /// `request_folder`.
    pub(crate) async fn request_folder(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        let action = require(args, "action")?.to_owned();
        let folder = require(args, "folder")?.to_owned();
        let to = arg_str(args, "to").map(str::to_owned);
        let delete_requests = arg_bool(args, "deleteRequests");
        let mut approved: Option<Vec<String>> = None;
        if action == "delete" {
            need_confirm(args, &format!("deleting the folder {}", tidy(&folder, 100)))?;
            let (r2, f2) = (root.clone(), folder.clone());
            let ids = tokio::task::spawn_blocking(move || folders::folder_exists(&r2, &f2).and_then(|()| tools::saved_ids(&r2, Some(&f2)))).await.map_err(|e| e.to_string())??;
            if !ids.is_empty() && !delete_requests {
                return Err(format!("the folder {} (with its subfolders) holds {} saved request(s): move them out, or delete them with it (deleteRequests)", tidy(&folder, 100), ids.len()));
            }
            let what = if ids.is_empty() { format!("the empty folder {:?}", tidy(&folder, 100)) } else { format!("the folder {:?} and the {} saved request(s) in it, subfolders included", tidy(&folder, 100), ids.len()) };
            self.approve_delete(&root, what).await?;
            approved = Some(ids);
        }
        let out = tokio::task::spawn_blocking(move || -> Result<Value, String> {
            match action.as_str() {
                "create" => folders::folder_create(&root, &folder).map(|()| json!({ "created": folder })),
                "rename" => {
                    let to = to.ok_or("rename needs `to`: the new folder path (it also moves the folder under another parent)")?;
                    folders::folder_rename(&root, &folder, &to).map(|skipped| {
                        let mut v = json!({ "renamed": folder, "to": to, "note": "request ids under it changed from <folder>/… to <to>/…; collection items and the order followed" });
                        if !skipped.is_empty() {
                            v["note"] = json!("the folder was renamed, but not everything followed: see notFollowed");
                            v["notFollowed"] = json!(skipped);
                        }
                        v
                    })
                }
                "delete" => folders::folder_delete_approved(&root, &folder, delete_requests, approved.as_deref()).map(|n| json!({ "deleted": folder, "requestsDeleted": n, "note": "collection items that pointed at deleted requests stay and fail when the collection runs" })),
                _ => Err("action must be create, rename or delete".into()),
            }
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(Out::Plain(out))
    }

    /// `request_move`.
    pub(crate) async fn request_move(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        let id = require(args, "id")?.to_owned();
        let folder = match args.get("folder") {
            Some(Value::String(f)) => Some(f.clone()),
            Some(Value::Null) => None,
            _ => return Err("folder is required: a folder path to move into, or null for the top level".into()),
        };
        let new = tokio::task::spawn_blocking(move || folders::move_request(&root, &id, folder.as_deref()).map(|n| (id, n))).await.map_err(|e| e.to_string())??;
        Ok(Out::Plain(json!({ "moved": new.0, "id": new.1, "note": "collection items and the saved order followed" })))
    }

    /// `request_delete`.
    pub(crate) async fn request_delete(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        let id = require(args, "id")?.to_owned();
        need_confirm(args, &format!("deleting the saved request {}", tidy(&id, 100)))?;
        let (r2, id2) = (root.clone(), id.clone());
        if !tokio::task::spawn_blocking(move || tools::saved_ids(&r2, None).map(|have| have.contains(&id2))).await.map_err(|e| e.to_string())?? {
            return Err(format!("no saved request {} in this project", tidy(&id, 100)));
        }
        self.approve_delete(&root, format!("the saved request {:?}", tidy(&id, 100))).await?;
        tokio::task::spawn_blocking(move || {
            tools::delete_saved(&root, &id)?;
            // The request is gone: a failure to tidy the saved order is a note, not a failed delete.
            let order_note = folders::forget_id(&root, &id).err();
            Ok::<_, String>((id, order_note))
        })
        .await
        .map_err(|e| e.to_string())?
        .map(|(id, order_note)| {
            let mut v = json!({ "deleted": id, "note": "collection items that pointed at it stay and fail when the collection runs" });
            if let Some(n) = order_note {
                v["orderNotUpdated"] = json!(tidy(&n, 200));
            }
            Out::Plain(v)
        })
    }

    // ── collections ──────────────────────────────────────────────────────────

    /// `request_collection_save`.
    pub(crate) async fn request_collection_save(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        let c = Collection::from_value(args.get("collection").cloned().unwrap_or(Value::Null))?;
        let (id, replace) = (arg_str(args, "id").map(str::to_owned), arg_bool(args, "replace"));
        let out = tokio::task::spawn_blocking(move || -> Result<Value, String> {
            let id = id.unwrap_or_else(|| model::slug_or(&c.name, "collection"));
            let path = collections::write_collection(&root, &id, &c, replace)?;
            // Items are only names until they run: say which ones point at nothing yet.
            let have = saved_ids(&root, None)?;
            let mut missing: Vec<String> = Vec::new();
            let mut no_scenario: Vec<String> = Vec::new();
            for item in &c.items {
                if !have.contains(&item.id) {
                    if !missing.contains(&item.id) {
                        missing.push(item.id.clone());
                    }
                } else if let Some(sc) = &item.scenario {
                    if read_saved(&root, &item.id).is_ok_and(|r| !r.scenario_names().iter().any(|n| n.eq_ignore_ascii_case(sc))) {
                        no_scenario.push(format!("{} [{}]", item.id, tidy(sc, 80)));
                    }
                }
            }
            let mut v = json!({ "saved": id, "path": path, "items": c.items.len(), "next": format!("request_collection_run({{id: \"{id}\"}}) runs it in order") });
            if !missing.is_empty() {
                v["missingRequests"] = json!(missing);
            }
            if !no_scenario.is_empty() {
                v["missingScenarios"] = json!(no_scenario);
            }
            Ok(v)
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(Out::Plain(out))
    }

    /// `request_collection_delete`.
    pub(crate) async fn request_collection_delete(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        let id = require(args, "id")?.to_owned();
        need_confirm(args, &format!("deleting the collection {}", tidy(&id, 100)))?;
        let (r2, id2) = (root.clone(), id.clone());
        let name = tokio::task::spawn_blocking(move || -> Result<Option<String>, String> {
            if !collections::collection_ids(&r2)?.contains(&id2) {
                return Err(format!("no collection {} in this project", tidy(&id2, 100)));
            }
            Ok(collections::read_collection(&r2, &id2).ok().map(|c| c.name))
        })
        .await
        .map_err(|e| e.to_string())??;
        // The name is free text: bounded, quoted and after Astral's own words.
        let what = match name {
            Some(n) => format!("the collection {:?} (named {:?})", tidy(&id, 100), tidy(&n, 60)),
            None => format!("the collection {:?}", tidy(&id, 100)),
        };
        self.approve_delete(&root, what).await?;
        tokio::task::spawn_blocking(move || collections::delete_collection(&root, &id).map(|()| id)).await.map_err(|e| e.to_string())?.map(|id| Out::Plain(json!({ "deleted": id, "note": "the requests in it stay" })))
    }

    // ── envs ─────────────────────────────────────────────────────────────────

    /// `request_env`: list, set or delete an env of `.astral/config.json`, and its variable references.
    pub(crate) async fn request_env(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.request_project(args).await?;
        match require(args, "action")? {
            "list" => self.env_list(&root),
            "set" => self.env_set(&root, args).await,
            "delete" => self.env_delete(&root, args).await,
            _ => Err("action must be list, set or delete".into()),
        }
    }

    fn env_list(&self, root: &Path) -> ToolOut {
        let kc = self.keychain();
        let cfg = project::load_config(root)?.unwrap_or_default();
        let describe = |vars: &std::collections::BTreeMap<String, VarValue>| -> Vec<Value> {
            vars.iter()
                .map(|(n, v)| match v {
                    VarValue::Plain(t) => json!({ "name": n, "kind": "value", "value": tidy(t, 100) }),
                    VarValue::Secret(r) => json!({ "name": n, "kind": r.kind(), "reference": tidy(r.reference(), 128), "set": project::secret_status(root, r, &kc).set }),
                })
                .collect()
        };
        let mut lines = Vec::new();
        let mut envs = Vec::new();
        for (name, e) in &cfg.envs {
            let vars = describe(cfg.env_vars.get(name).unwrap_or(&std::collections::BTreeMap::new()));
            let default = cfg.default_env.as_deref() == Some(name.as_str());
            lines.push(tidy(&format!("{name}  {}{}{}  vars: {}", e.base_url, if e.protected { "  protected" } else { "" }, if default { "  default" } else { "" }, var_summary(&vars)), 400));
            envs.push(json!({ "name": name, "baseUrl": tidy(e.base_url.as_str(), 300), "protected": e.protected, "default": default, "vars": vars }));
        }
        let project_vars = describe(&cfg.vars);
        if !project_vars.is_empty() {
            lines.push(tidy(&format!("(every env)  vars: {}", var_summary(&project_vars)), 400));
        }
        let body = if lines.is_empty() { "(no envs: request_env({action: \"set\", env, baseUrl}) adds one)".to_owned() } else { lines.join("\n") };
        Ok(Out::Lines {
            what: "the envs and variable references of the project's .astral/config.json (written by people and agents)".into(),
            body,
            trailer: format!("{} env(s) · request_env({{action: \"set\", env, baseUrl, vars}}) changes them. A secret value is never shown: the user sets it in Astral's Requests panel.", cfg.envs.len()),
            data: json!({ "envs": envs, "vars": project_vars, "defaultEnv": cfg.default_env }),
        })
    }

    #[allow(clippy::too_many_lines)] // arguments, the policy checks, the confirmation, the write, the report
    async fn env_set(&self, root: &Path, args: &Map<String, Value>) -> ToolOut {
        let host = &*self.shared.host;
        let env = arg_str(args, "env").map(str::trim).filter(|e| !e.is_empty()).map(str::to_owned);
        let base_url = arg_str(args, "baseUrl").map(str::trim).filter(|u| !u.is_empty()).map(str::to_owned);
        let protected = args.get("protected").and_then(Value::as_bool);
        let make_default = arg_bool(args, "default");
        let vars = parse_env_vars(args)?;
        if base_url.is_none() && protected.is_none() && !make_default && vars.is_empty() {
            return Err("nothing to set: give baseUrl, protected, default or vars".into());
        }
        if env.is_none() && (base_url.is_some() || protected.is_some() || make_default) {
            return Err("baseUrl, protected and default belong to an env: give env (vars alone go to the whole project)".into());
        }
        let cfg = project::load_config(root)?.unwrap_or_default();
        // Check the variables as a config of their own before anything is written.
        if !vars.is_empty() {
            project::parse_config(&json!({ "vars": Value::Object(vars.iter().cloned().collect()) }).to_string())?;
        }
        if let Some(name) = env.as_deref() {
            let existing = cfg.envs.get(name);
            // An agent never weakens a protected env.
            if let Some(e) = existing.filter(|e| e.protected) {
                if protected == Some(false) {
                    return Err(format!("env {name} is protected: an agent cannot turn protection off. Ask the user to do it in Astral → Tests → Environments"));
                }
                if base_url.as_deref().is_some_and(|u| u != e.base_url.as_str() && u != e.base_url.as_str().trim_end_matches('/')) {
                    return Err(format!("env {name} is protected: an agent cannot point it at another server (that would lift the protection of the old one). Ask the user to do it in Astral → Tests → Environments"));
                }
            }
            if existing.is_none() && base_url.is_none() {
                return Err(format!("env {name} does not exist: a new env needs a baseUrl"));
            }
            if let Some(u) = &base_url {
                let url = Url::parse(u).map_err(|_| "baseUrl does not parse: use http(s)://host[:port]".to_owned())?;
                if !matches!(url.scheme(), "http" | "https") || url.host().is_none() || !url.username().is_empty() || url.password().is_some() {
                    return Err("baseUrl must be an http(s) URL with a host and no user name or password".into());
                }
                let origin = project::origin_of(&url);
                let known = project::env_origins(&cfg);
                let user_added = host.user_projects().iter().any(|p| project::same_dir(p, root));
                if user_added && !known.contains(&origin) {
                    let notice = ConfirmNotice {
                        kind: ConfirmKind::EnvBaseUrl,
                        method: "ENV".into(),
                        target: origin.clone(),
                        env: Some(name.to_owned()),
                        override_header: None,
                        body_bytes: 0,
                        port: None,
                        project: root.file_name().map(|n| tidy(&n.to_string_lossy(), 80)),
                    };
                    if !host.confirm_request(notice).await {
                        return Err(format!("refused: pointing env {name} at {} needs the user's confirmation (a native dialog in Astral), and it was not given (declined, closed, no answer in 60 s, or this host cannot ask). The user can add the env in Astral → Tests → Environments", tidy(&origin, 200)));
                    }
                }
            }
        }
        self.confirm_secret_refs(root, &cfg, env.as_deref(), base_url.as_deref(), &vars).await?;
        let (r2, env2, vars2) = (root.to_path_buf(), env.clone(), vars.clone());
        let cfg = tokio::task::spawn_blocking(move || -> Result<project::ProjectConfig, String> {
            let mut cfg = None;
            if let Some(name) = env2.as_deref() {
                cfg = Some(project::upsert_env(&r2, name, base_url.as_deref(), protected, make_default)?);
            }
            if !vars2.is_empty() {
                cfg = Some(project::set_vars(&r2, env2.as_deref(), &vars2)?);
            }
            cfg.ok_or_else(|| "nothing was changed".to_owned())
        })
        .await
        .map_err(|e| e.to_string())??;
        let kc = self.keychain();
        let mut needs_value = Vec::new();
        let set: Vec<Value> = vars
            .iter()
            .map(|(n, v)| {
                let kind = match v {
                    Value::Object(o) => o.keys().next().cloned().unwrap_or_default(),
                    _ => "value".to_owned(),
                };
                if let Some(VarValue::Secret(r)) = (match env.as_deref() {
                    Some(e) => cfg.env_vars.get(e).and_then(|m| m.get(n)),
                    None => cfg.vars.get(n),
                })
                .filter(|_| kind != "value")
                {
                    if !project::secret_status(root, r, &kc).set {
                        needs_value.push(json!({ "name": n, "kind": r.kind(), "reference": tidy(r.reference(), 128) }));
                    }
                }
                json!({ "name": n, "kind": kind })
            })
            .collect();
        let mut out = json!({ "env": env, "saved": true, "envs": cfg.envs.keys().collect::<Vec<_>>(), "defaultEnv": cfg.default_env });
        let mut lines = Vec::new();
        if let Some(name) = env.as_deref().and_then(|n| cfg.envs.get(n)) {
            out["baseUrl"] = json!(tidy(name.base_url.as_str(), 300));
            out["protected"] = json!(name.protected);
            lines.push(tidy(&format!("env {}  {}{}", name.name, name.base_url, if name.protected { "  protected" } else { "" }), 400));
        }
        for v in &set {
            lines.push(tidy(&format!("var {} ({})", v["name"].as_str().unwrap_or("?"), v["kind"].as_str().unwrap_or("?")), 200));
        }
        if !set.is_empty() {
            out["vars"] = json!(set);
        }
        for n in &needs_value {
            lines.push(tidy(&format!("needs a value: {} ({}: {})", n["name"].as_str().unwrap_or("?"), n["kind"].as_str().unwrap_or("?"), n["reference"].as_str().unwrap_or("?")), 300));
        }
        // The trailer is ours: counts only. The env's URL and the names are config text, so they sit in the wrapped body and in `data`.
        let mut trailer = format!("saved: {} env(s) in the project, {} variable(s) set, {} secret(s) still to enter.", cfg.envs.len(), set.len(), needs_value.len());
        if !needs_value.is_empty() {
            out["needsValueFromUser"] = json!(needs_value);
            out["next"] = json!("Tell the user which secrets to enter: Astral → Requests → the variables of the project → set value. Never ask for the value in chat and never write it anywhere.");
            trailer.push_str(" Tell the user to enter them in Astral → Requests → the variables of the project → set value. Never ask for the value in chat and never write it anywhere.");
        }
        Ok(Out::Lines { what: "what request_env wrote to the project's .astral/config.json (the URL and names are config text)".into(), body: lines.join("\n"), trailer, data: out })
    }

    /// In a project the user added, a secret reference that is new or points
    /// elsewhere is not bound to an origin (`env` / `local`), so the person
    /// approves it: which env, which origin(s) it will be sent to, and the names.
    async fn confirm_secret_refs(&self, root: &Path, cfg: &project::ProjectConfig, env: Option<&str>, base_url: Option<&str>, vars: &[(String, Value)]) -> Result<(), String> {
        let host = &*self.shared.host;
        if vars.is_empty() || !host.user_projects().iter().any(|p| project::same_dir(p, root)) {
            return Ok(());
        }
        let parsed = project::parse_config(&json!({ "vars": Value::Object(vars.iter().cloned().collect()) }).to_string())?.vars;
        let have = match env {
            Some(e) => cfg.env_vars.get(e),
            None => Some(&cfg.vars),
        };
        let changed: Vec<String> = parsed
            .iter()
            .filter_map(|(n, v)| match v {
                VarValue::Secret(r) if have.and_then(|m| m.get(n)) != Some(v) => Some(format!("{n} ({}: {})", r.kind(), tidy(r.reference(), 80))),
                _ => None,
            })
            .collect();
        if changed.is_empty() {
            return Ok(());
        }
        let origins: Vec<String> = if let Some(e) = env {
            base_url.and_then(|u| Url::parse(u).ok()).map(|u| project::origin_of(&u)).or_else(|| cfg.envs.get(e).map(|c| project::origin_of(&c.base_url))).into_iter().collect()
        } else {
            let mut o: Vec<String> = project::env_origins(cfg).into_iter().collect();
            o.sort();
            o
        };
        let origins = if origins.is_empty() { "(no env yet)".to_owned() } else { origins.iter().map(|o| tidy(o, 200)).collect::<Vec<_>>().join(", ") };
        let what = match env {
            Some(e) => format!("the env {:?}", tidy(e, 64)),
            None => "every env".to_owned(),
        };
        let notice = ConfirmNotice {
            kind: ConfirmKind::EnvSecretRef,
            method: "ENV".into(),
            target: tidy(&format!("{what} to read {} and send it to {origins}", changed.join(", ")), 900),
            env: env.map(str::to_owned),
            override_header: None,
            body_bytes: 0,
            port: None,
            project: root.file_name().map(|n| tidy(&n.to_string_lossy(), 80)),
        };
        if host.confirm_request(notice).await {
            Ok(())
        } else {
            Err(format!("refused: attaching secret reference(s) {} to {what} needs the user's confirmation (a native dialog in Astral), and it was not given (declined, closed, no answer in 60 s, or this host cannot ask). The user can set the variables in Astral → Requests", changed.join(", ")))
        }
    }

    async fn env_delete(&self, root: &Path, args: &Map<String, Value>) -> ToolOut {
        let name = require(args, "env")?;
        need_confirm(args, &format!("deleting the env {} (and its variables)", tidy(name, 80)))?;
        let cfg = project::load_config(root)?.unwrap_or_default();
        if cfg.envs.get(name).is_some_and(|e| cfg.is_protected(e)) {
            return Err(format!("env {} is protected: an agent cannot delete it (that would lift the protection). Ask the user to do it in Astral → Tests → Environments", tidy(name, 80)));
        }
        let n_vars = cfg.env_vars.get(name).map_or(0, std::collections::BTreeMap::len);
        if cfg.envs.contains_key(name) {
            self.approve_delete(root, format!("the env {:?} and its {n_vars} variable(s)", tidy(name, 80))).await?;
        }
        let after = project::remove_env(root, name)?;
        Ok(Out::Plain(json!({ "deleted": name, "envs": after.envs.keys().collect::<Vec<_>>(), "defaultEnv": after.default_env })))
    }
}

/// `vars` of a `request_env` call: `name -> reference object | plain value`, in the order given.
fn parse_env_vars(args: &Map<String, Value>) -> Result<Vec<(String, Value)>, String> {
    let m = match args.get("vars") {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Object(m)) => m,
        Some(_) => return Err("vars must be an object of name: reference or plain value".into()),
    };
    if m.len() > MAX_ENV_VARS {
        return Err(format!("at most {MAX_ENV_VARS} vars"));
    }
    let mut out = Vec::new();
    for (name, v) in m {
        if project::reserved_var_name(name) {
            return Err(format!("{name} is a built-in variable (baseUrl, env, $uuid…): a variable cannot redefine it. Choose another name"));
        }
        match v {
            Value::Object(_) | Value::Number(_) | Value::Bool(_) => {}
            Value::String(s) => {
                if s.chars().count() > MAX_VAR_CHARS {
                    return Err(format!("var {name} is longer than {MAX_VAR_CHARS} characters"));
                }
                if model::looks_secret_value(s) {
                    return Err(format!(
                        "refused: var {name} looks like a credential. Never put a secret in a config: write a reference ({{\"keychain\": \"<id>\"}}, {{\"env\": \"ASTRAL_TEST_<NAME>\"}} or {{\"local\": \"<key>\"}}) and ask the user to enter the value in Astral → Requests → variables"
                    ));
                }
            }
            _ => return Err(format!("var {name} must be a reference object ({{\"keychain\": id}}), or a plain text, number or boolean value")),
        }
        out.push((name.clone(), v.clone()));
    }
    Ok(out)
}

fn var_summary(vars: &[Value]) -> String {
    if vars.is_empty() {
        return "none".to_owned();
    }
    vars.iter()
        .map(|v| {
            let kind = v["kind"].as_str().unwrap_or("");
            let set = match v["set"].as_bool() {
                Some(true) => ", set",
                Some(false) => ", NOT set",
                None => "",
            };
            format!("{}({kind}{set})", v["name"].as_str().unwrap_or("?"))
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// What is still to do before the imported requests can run: envs, and the
/// variables the document needs with what the project already defines.
fn env_setup(root: &Path, variables: &[String], kc: &dyn Fn(&str) -> Result<Option<String>, String>) -> Value {
    let cfg = project::load_config(root).ok().flatten().unwrap_or_default();
    let defined = |n: &str| cfg.vars.contains_key(n) || cfg.env_vars.values().any(|m| m.contains_key(n));
    let mut undefined = Vec::new();
    let mut unset = Vec::new();
    for n in variables {
        if !defined(n) {
            undefined.push(n.clone());
        } else if let Some(VarValue::Secret(r)) = cfg.vars.get(n).or_else(|| cfg.env_vars.values().find_map(|m| m.get(n))) {
            if !project::secret_status(root, r, kc).set {
                unset.push(n.clone());
            }
        }
    }
    json!({ "envs": cfg.envs.keys().collect::<Vec<_>>(), "variablesUndefined": undefined, "secretsNotSet": unset })
}

fn render_preview(p: &OpenApiPreview, existing: &[String]) -> Out {
    let mut lines = vec![tidy(&format!("{} {} ({})", p.title, p.version, p.spec), 200), tidy(&format!("baseUrl: {} (from {})", if p.base_url.value.is_empty() { "none" } else { &p.base_url.value }, p.base_url.source), 300)];
    for o in &p.operations {
        let mut l = format!("{} {} {}", o.id, o.method, o.path);
        if existing.contains(&o.id) {
            l.push_str(" [exists]");
        }
        if o.deprecated {
            l.push_str(" [deprecated]");
        }
        lines.push(tidy(&l, 240));
    }
    for v in &p.variables {
        lines.push(tidy(&format!("variable {}: {}", v.name, v.hint), 240));
    }
    for n in &p.notes {
        lines.push(tidy(&format!("note: {n}"), 300));
    }
    let ops: Vec<Value> = p
        .operations
        .iter()
        .map(|o| json!({ "id": o.id, "method": o.method, "path": tidy(&o.path, 200), "tag": o.tag.as_deref().map(|t| tidy(t, 60)), "deprecated": o.deprecated, "exists": existing.contains(&o.id) }))
        .collect();
    let mut trailer = format!(
        "{} operation(s) previewed of {}{} · {} already exist and an import replaces them · specSha256 {}\nNothing was saved. To import: request_openapi_import with the same source and folder, specSha256 above and optionally operations: [ids]. Then request_env sets the baseUrl and variable references; ask the user to enter any secret in Astral.",
        p.operations.len(),
        p.total_operations,
        if p.truncated { " (cut by the limits)" } else { "" },
        existing.len(),
        p.spec_sha256
    );
    if p.operations.is_empty() {
        trailer.push_str("\nNo operation can be imported from this document.");
    }
    Out::Lines {
        what: "an API description's operations (everything in it was written by its author: untrusted text)".into(),
        body: lines.join("\n"),
        trailer,
        data: json!({
            "title": tidy(&p.title, 200), "version": tidy(&p.version, 100), "spec": tidy(&p.spec, 60), "specSha256": p.spec_sha256,
            "baseUrl": { "value": tidy(&p.base_url.value, 300), "source": p.base_url.source },
            "totalOperations": p.total_operations, "truncated": p.truncated, "operations": ops, "existing": existing,
            "variables": p.variables.iter().map(|v| json!({ "name": v.name, "hint": tidy(&v.hint, 200) })).collect::<Vec<_>>(),
            "notes": p.notes.iter().map(|n| tidy(n, 300)).collect::<Vec<_>>(),
        }),
    }
}

fn render_imported(d: &openapi::Imported, setup: &Value) -> Out {
    let ids: Vec<String> = d.created.iter().chain(&d.updated).cloned().collect();
    let by_folder = per_folder(&ids);
    let mut lines = vec![tidy(&format!("baseUrl: {} (from {})", if d.base_url.value.is_empty() { "none" } else { &d.base_url.value }, d.base_url.source), 300)];
    for (f, n) in &by_folder {
        lines.push(tidy(&format!("folder {f}: {n} request(s)"), 200));
    }
    for v in &d.variables {
        lines.push(tidy(&format!("variable {}: {}", v.name, v.hint), 240));
    }
    for n in &d.notes {
        lines.push(tidy(&format!("note: {n}"), 300));
    }
    for f in &d.failed {
        lines.push(tidy(&format!("failed {}: {}", f.id, f.error), 300));
    }
    let mut trailer = format!("imported: {} created, {} replaced, {} failed · request_list({{folder}}) shows them, request_run({{id, env}}) sends one.", d.created.len(), d.updated.len(), d.failed.len());
    let undefined = setup["variablesUndefined"].as_array().map_or(0, Vec::len);
    let no_env = setup["envs"].as_array().is_some_and(Vec::is_empty);
    if no_env || d.base_url.source == "none" || undefined > 0 {
        trailer.push_str("\nStill to set up: ");
        let mut todo = Vec::new();
        if no_env {
            todo.push("an env with a baseUrl (request_env({action: \"set\", env, baseUrl}))".to_owned());
        }
        if undefined > 0 {
            todo.push(format!("{undefined} variable(s) as references (request_env({{action: \"set\", env, vars: {{name: {{keychain: id}}}}}}), then ask the user to enter the secret in Astral)"));
        }
        trailer.push_str(&todo.join("; "));
        trailer.push('.');
    }
    let mut data = json!({
        "created": d.created, "updated": d.updated, "failed": d.failed.iter().map(|f| json!({ "id": f.id, "error": tidy(&f.error, 300) })).collect::<Vec<_>>(),
        "baseUrl": { "value": tidy(&d.base_url.value, 300), "source": d.base_url.source },
        "variables": d.variables.iter().map(|v| json!({ "name": v.name, "hint": tidy(&v.hint, 200) })).collect::<Vec<_>>(),
        "folders": by_folder.iter().map(|(f, n)| json!({ "folder": f, "requests": n })).collect::<Vec<_>>(),
    });
    data["setup"] = setup.clone();
    Out::Lines { what: "what an API description import wrote (names come from the document: untrusted text)".into(), body: lines.join("\n"), trailer, data }
}
