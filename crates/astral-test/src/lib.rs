//! `astral-test`: run a project's saved Astral tests
//! (`.astral/tests/*.astral.js`) headless, for CI and for an AI coding agent's
//! inner loop, without the Astral app and without bundling a browser.
//!
//! | module | what |
//! |---|---|
//! | [`cli`] | the command line: `run`, `list`, `doctor`, their options and validation |
//! | [`events`] | the NDJSON event schema (`--reporter json`), versioned by [`events::SCHEMA_VERSION`] |
//! | [`report`] | reporters: `pretty` (TTY aware), `json` (NDJSON on stdout), `junit` (`junit.xml`) |
//! | [`project`] | finding the project, listing and selecting tests, envs, credentials preflight |
//! | [`contract`] | collections, protected envs and `readOnly` tests (the #36 contract) |
//! | [`engine`] | which browser: Lightpanda (`lite`) or Chrome/Chromium/Edge (`cdp`), found, launched or connected |
//! | [`host`] | `astral_mcp::server::Host` over a CDP browser: tabs are targets in a fresh browser context per test |
//! | [`failure`] | what an agent needs to fix a failure: step, expected vs actual, URL, DOM excerpt, console |
//! | [`run`] | the run: per test, replay through `astral_mcp::headless`, events, artifacts, exit code |
//! | [`guides`] | `--guide-export`: guide runs written as an Azure DevOps Wiki folder |
//! | [`list`] | `astral-test list`: tests, envs, collections, as text or JSON |
//! | [`doctor`] | `astral-test doctor`: project, config, credentials and engines, checked |
//!
//! The replay itself (sandbox, `astral.*`, evidence, redaction, reports) is
//! `astral_mcp`'s, unchanged: see `astral_mcp::headless`.

#![warn(clippy::pedantic)]
// Product names (DevTools, WebView2, Lightpanda) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

pub mod cli;
pub mod contract;
pub mod doctor;
pub mod engine;
pub mod events;
pub mod failure;
pub mod guides;
pub mod host;
pub mod list;
pub mod project;
pub mod report;
pub mod run;

/// The process exit codes. Stable: CI scripts and agents branch on them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Exit {
    /// Every selected test passed (skipped tests do not fail a run).
    Pass = 0,
    /// At least one test failed.
    Failure = 1,
    /// The command line, the project or its config is wrong.
    Usage = 2,
    /// No browser could be found, launched or reached, or it died.
    Engine = 3,
}

impl Exit {
    #[must_use]
    pub fn code(self) -> u8 {
        self as u8
    }

    /// The worse of two outcomes: engine > usage/config > failure > pass.
    #[must_use]
    pub fn worst(self, other: Self) -> Self {
        self.max(other)
    }
}

/// An error that ends the command with an exit code and, ideally, a hint.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{message}")]
pub struct Fatal {
    pub exit: Exit,
    pub message: String,
    pub hint: Option<String>,
}

impl Fatal {
    pub fn usage(message: impl Into<String>) -> Self {
        Self { exit: Exit::Usage, message: message.into(), hint: None }
    }
    pub fn engine(message: impl Into<String>) -> Self {
        Self { exit: Exit::Engine, message: message.into(), hint: None }
    }
    #[must_use]
    pub fn with_hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }
}

/// The runner's name and version, as reports and events give them.
pub const RUNNER: &str = "astral-test";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exit_codes_are_stable_and_ordered() {
        assert_eq!([Exit::Pass, Exit::Failure, Exit::Usage, Exit::Engine].map(Exit::code), [0, 1, 2, 3]);
        assert_eq!(Exit::Failure.worst(Exit::Pass), Exit::Failure);
        assert_eq!(Exit::Failure.worst(Exit::Engine), Exit::Engine);
        assert_eq!(Exit::Usage.worst(Exit::Failure), Exit::Usage);
    }
}
