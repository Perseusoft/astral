//! Astral Developer mode: let an AI agent (Claude Code, …) drive the browser
//! tabs the user shared, over MCP, without screenshots.
//!
//! | module | what |
//! |---|---|
//! | [`policy`] | settings, the tool catalog, the permission matrix |
//! | [`server`] | the MCP server (rmcp) that runs inside Astral, behind [`server::Host`] |
//! | [`inprocess`] | the same tools for Astral's own chat, without the socket: grants, origin scope, OpenAI tool schemas |
//! | [`transport`] | the Unix socket + token + peer-uid channel to the bridge |
//! | [`bridge`] | the stdio side, used by the `astral-mcp` binary |
//! | [`daemon`] | `astrald`, the background service: routing, socket, crash state, supervisor units (#160) |
//! | [`sandbox`] | `run_script`'s QuickJS sandbox: limits, `astral.*`, console capture |
//! | [`redact`] | which names and values are credentials |
//! | [`capture`] | validation/redaction of everything drained from a page |
//! | [`cdp`] | the page over the Chrome DevTools Protocol (WebView2 on Windows; external Chrome later): isolated world, scripts, history, screenshots, trusted input |
//! | [`hub`] | `DevHub`: per-tab network/console ring buffers and the Error Inbox |
//! | [`errors`] | Error Inbox: error events, grouping, redacted previews |
//! | [`feed`] | `DevFeed`: the user's devtools drawer history (network, console, navigations, performance) |
//! | [`perf`] | page performance: the collector's snapshot, web-vitals ratings, per-tab records, per-page history |
//! | [`sourcemaps`] | resolving local dev-server stack frames through source maps |
//! | [`tools`] | what each tool does: reading, acting (native input, navigation settle), verifying, batches |
//! | [`layout`] | viewports (presets, custom, how a host applied them) and the responsive layout validator: `js/layout.js` findings, `layout_check`, `astral.expect.layout` |
//! | [`listing`] | `network_requests` / `console_messages`: filters and compact lines |
//! | [`input`] | native (trusted) input: key strokes, text, clicks |
//! | [`nav`] | did an action navigate? the settle state machine |
//! | [`snapdiff`] | `snapshot_diff`: changes between two snapshots |
//! | [`project`] | saved tests' projects: roots, `.astral/config.json`, secret references, gitignore check, TOTP |
//! | [`approvals`] | who vouches for a test's `readOnly` claim: the approval store outside the project, bound to the test's content |
//! | [`saved`] | saved tests on disk: `.astral/tests/<id>.astral.js` and temporary ones, metadata, expiry |
//! | [`headless`] | replaying saved tests outside the app (`astral-test`): a detached server on any [`server::Host`] |
//! | [`history`] | saved tests' local run history per test and env (`test-history.jsonl`) |
//! | [`collections`] | collections of saved tests: running one in order, its summary report |
//! | [`savedexec`] | the `test_*` tools, replaying a saved test, slow motion / pause / step / stop, live events |
//! | [`prompts`] | MCP prompts (`create-test-for-ticket`) |
//! | [`testrun`] | test runs: the report model, redaction of typed secrets, folders, listing, retention |
//! | [`testexec`] | test runs inside `run_script`: steps, evidence, expect, action markers, recording, `test_runs_*` tools |
//! | [`report_html`] | a test run's `report.html` |
//! | [`apng`] | frames → animated PNG, without decoding |
//! | [`script`] | `run_script`: the bridge from the sandbox to permission-checked, audited tool calls; `astral.help` |
//! | [`scripts`] | the isolated-world agent script and the page-world capture script |
//! | [`untrusted`] | marking page text as untrusted for the agent |
//! | [`requests`] | saved API requests (#173): model, `{{variables}}`, importer, assertions, repeat stats |
//! | [`services`] | local services (#172): the types of a scan of listening ports and Docker containers |
//! | [`setup`] | `astral-mcp setup`: registering the server with MCP clients (Claude Code, Codex, VS Code, …) |
//! | [`ui`] | `devtools_show`: driving Astral's DevTools drawer for the user to watch |
//! | [`urls`] | which URLs an agent may open |
//! | [`audit`] | the append-only audit log |
//! | [`whatsnew`] | what is new for agents (`whats-new.md`): the instructions block, `astral://whats-new`, the `whats-new` prompt |

#![warn(clippy::pedantic)]

pub mod apng;
pub mod approvals;
pub mod audit;
pub mod bridge;
pub mod bridge_log;
pub mod capture;
pub mod cdp;
pub mod daemon;
pub mod collections;
pub mod errors;
pub mod evidence_export;
pub mod feed;
#[cfg(unix)]
pub mod fstrust;
pub mod gitstate;
pub mod guide;
pub mod guide_export;
pub mod guide_i18n;
pub mod guide_video;
pub mod guide_office;
pub mod headless;
pub mod history;
pub mod hub;
pub mod inprocess;
pub mod input;
pub mod launch;
pub mod layout;
pub mod listing;
pub mod nav;
pub mod offline;
pub(crate) mod ownership;
pub use ownership::TabClaim;
pub mod pagefetch;
pub mod perf;
pub mod policy;
pub mod project;
pub mod prompts;
pub mod redact;
pub mod requests;
pub mod report_html;
pub mod saved;
pub mod savedexec;
pub mod sandbox;
pub mod script;
pub mod scripts;
pub mod server;
pub mod services;
pub mod setup;
pub mod shots;
pub mod site;
pub mod snapdiff;
pub mod sourcemaps;
pub mod streams;
pub mod tasks;
pub mod testexec;
pub mod testrun;
pub mod tools;
pub mod tools_export;
pub mod transport;
pub mod ui;
pub mod untrusted;
pub mod upload;
pub mod urls;
pub mod whatsnew;
