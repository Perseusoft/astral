//! Saved API requests (#173): `.astral/requests/<folder>/<id>.json`.
//!
//! This module is the pure core: no network, no MCP tools, no UI.
//!
//! | module | what |
//! |---|---|
//! | [`model`] | the saved request, its ids and limits, validation, literal-secret check |
//! | [`vars`] | `{{variables}}`: precedence, built-ins, secret resolution, substitution, masking |
//! | [`import`] | curl, JSON, HAR entry or `{method,url,headers,body}` object into a request; secrets become variables |
//! | [`expect`] | assertions on a response: status, `maxMs`, `contains`, headers, a `jsonPath` subset |
//! | [`stats`] | min / median / p95 / max over repeated runs |

pub mod expect;
pub mod import;
pub mod model;
pub mod stats;
pub mod vars;

/// At most this many saved requests per project.
pub const MAX_REQUESTS: usize = 500;
/// A request file is at most this large.
pub const MAX_FILE_BYTES: usize = 512 * 1024;
/// Repeats per run: 1..=this.
pub const MAX_REPEAT: u32 = 50;
