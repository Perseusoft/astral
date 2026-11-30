//! `astrald`: Astral's background service (#160).
//!
//! With Astral closed, a paired agent's `astral-mcp` bridge sends the saved-test
//! tools here (`astral_mcp::daemon::HEADLESS_TOOLS`) instead of opening the app.
//! The OS supervisor (launchd / systemd / Task Scheduler, installed by the app:
//! `astral_mcp::daemon::supervisor`) starts it when an agent connects and again
//! after a crash; it exits on its own after `daemon::IDLE_EXIT` without work.
//!
//! | module | what |
//! |---|---|
//! | [`activation`] | the listening socket: launchd's or systemd's, else our own |
//! | [`service`] | the accept loop, the token check, the idle exit |
//! | [`proxy`] | one connection: the MCP session behind the headless-tool filter |
//! | [`host`] | the `Host`: a headless browser per connection, the app's folders and keychain |
//! | [`reap`] | browsers a crashed service left behind |
//!
//! Design and limits: `docs/Astral_Developer.md`, "Servicio en segundo plano `astrald`".

#![warn(clippy::pedantic)]
#![allow(clippy::doc_markdown)]

pub mod activation;
pub mod host;
pub mod proxy;
pub mod reap;
pub mod service;
