//! What is new in Astral for an agent (#167): a short, hand-maintained list
//! (`whats-new.md`, English, one line per new tool or mode).
//!
//! It reaches an agent three ways, so one that never installed the skill still
//! learns it in its first session after an update: appended to the server
//! `instructions` as `New in <version>`, readable as the resource
//! [`URI`], and as the MCP prompt `whats-new`.
//!
//! The file's first line is `New in X.Y.Z`: the release that brings the list.
//! A test keeps it at or above the crate's version, so cutting a release
//! without rewriting the list fails the build instead of shipping stale news.

/// The resource that serves [`TEXT`].
pub const URI: &str = "astral://whats-new";

/// The whole list, header line included.
pub const TEXT: &str = include_str!("../whats-new.md");

/// The most bytes the list may take in the server instructions.
pub const MAX_BYTES: usize = 1200;

/// The release the list is for (the header's `X.Y.Z`).
#[must_use]
pub fn version() -> &'static str {
    TEXT.lines().next().and_then(|l| l.strip_prefix("New in ")).map_or("", str::trim)
}

/// The block appended to the instructions: the list, trimmed.
#[must_use]
pub fn block() -> &'static str {
    TEXT.trim()
}

/// `X.Y.Z` as numbers, for comparing.
#[must_use]
pub fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let mut it = v.split(['.', '-', '+']);
    let n = |s: Option<&str>| s?.parse::<u64>().ok();
    Some((n(it.next())?, n(it.next())?, n(it.next())?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_short_english_and_for_this_release_or_the_next() {
        assert!(block().len() <= MAX_BYTES, "{} bytes", block().len());
        let have = parse_version(version()).expect("first line is `New in X.Y.Z`");
        let crate_version = parse_version(env!("CARGO_PKG_VERSION")).unwrap();
        assert!(have >= crate_version, "whats-new.md is for {} but the crate is {}: rewrite it for this release", version(), env!("CARGO_PKG_VERSION"));
        assert!(TEXT.lines().skip(1).all(|l| l.starts_with("- ")), "one bullet per line");
    }

    #[test]
    fn every_tool_it_names_exists() {
        for tool in ["screenshot", "request_run", "request_get", "request_scenario", "request_openapi_import", "request_folder", "request_move", "request_delete", "request_collection_save", "request_collection_delete", "request_env", "request_save", "list_tabs", "activate_tab", "close_tab", "open_tab"] {
            assert!(TEXT.contains(tool), "{tool} is not in the list");
            assert!(crate::policy::spec(tool).is_some(), "{tool} is not an MCP tool");
        }
    }
}
