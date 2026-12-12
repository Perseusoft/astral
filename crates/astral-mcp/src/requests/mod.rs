//! Saved API requests (#173): `.astral/requests/<folder>/<id>.json`.
//!
//! The core is pure (no network, no UI); [`exec`] runs it through the `Host`.
//!
//! | module | what |
//! |---|---|
//! | [`model`] | the saved request, its ids and limits, validation, literal-secret check |
//! | [`vars`] | `{{variables}}`: precedence, built-ins, secret resolution, substitution, masking |
//! | [`import`] | curl, JSON, HAR entry or `{method,url,headers,body}` object into a request; secrets become variables |
//! | [`openapi`] | an OpenAPI 3.x / Swagger 2.0 document into one request per operation (#210) |
//! | [`expect`] | assertions on a response: status, `maxMs`, `contains`, headers, a `jsonPath` subset |
//! | [`folders`] | folders, the saved order and moves of requests (#212) |
//! | [`collections`] | request collections: an ordered list of requests (and scenarios) run in sequence (#212) |
//! | [`recents`] | the page's recent calls per endpoint (loopback and project env origins only) |
//! | [`stats`] | min / median / p95 / max over repeated runs |
//! | [`plan`] | the safety rules of the `direct` transport: allowlist, addresses, headers, caps, writes |
//! | [`history`] | stored runs (`run.json`), the index, pruning |
//! | [`evidence`] | the markdown + JSON export of a stored run, ready for a ticket |
//! | [`tools`] | the MCP tools and `astral.request` |
//! | [`scenarios`] | `request_get` and `request_scenario`: read a saved request in full, edit only its scenarios (#212) |
//! | [`manage`] | the write tools that set a project up: `OpenAPI` import into a folder, folders, moves, deletes, collections, envs (#212) |
//! | [`exec`] | run a request: variables, secrets, protected-env confirmation, `direct` or `tab`, repeats, assertions |

pub mod collections;
pub mod exec;
pub mod evidence;
pub mod expect;
pub mod folders;
pub mod history;
pub mod import;
pub mod manage;
pub mod model;
pub mod openapi;
pub mod plan;
pub mod recents;
pub mod scenarios;
pub mod stats;
pub mod tools;
pub mod vars;

/// At most this many saved requests per project.
pub const MAX_REQUESTS: usize = 500;
/// A request file is at most this large.
pub const MAX_FILE_BYTES: usize = 512 * 1024;
/// Repeats per run: 1..=this.
pub const MAX_REPEAT: u32 = 50;

/// At most `max` characters of `s`, for a message that quotes a name.
pub(crate) fn cap_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}
