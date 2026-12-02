//! Auto-share by exact origin (#162): a tab that opens on an origin the user
//! listed is shared with AI from the start, as if they had pressed the toggle.
//!
//! * Off by default, and an empty list shares nothing.
//! * A rule is one **exact origin**: scheme, host and port. No wildcard, no
//!   path, no "any subdomain": `http://localhost:8013` does not cover
//!   `http://localhost:8014` or `https://localhost:8013`.
//! * Local origins (`localhost`, `127.0.0.1`, `*.localhost`) are allowed as
//!   they are. A public origin needs `confirmedPublic: true` on its rule, which
//!   the settings UI sets only after a warning. The check runs when a rule is
//!   saved **and** again when a tab is matched, so a hand-edited file cannot
//!   skip the confirmation.
//! * Sharing is the existing flag. It grants the agent the tab, not the
//!   password manager: passwords stay unreadable to agents whatever is shared.
//!
//! Persisted next to the Developer settings as `devmcp-autoshare.json`
//! (camelCase). Only the main window reads or writes it.

use serde::{Deserialize, Serialize};
use url::{Host, Url};

/// Rules kept at most; more is a mistake, not a use.
pub const MAX_RULES: usize = 20;

/// One origin to share, as the settings UI sends it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AutoShareRule {
    /// `http://localhost:8013`: scheme, host and (when not the scheme's default) port.
    pub origin: String,
    /// The user confirmed, with the warning shown, that this public origin may be shared.
    pub confirmed_public: bool,
}

/// The auto-share setting.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AutoShare {
    pub enabled: bool,
    pub rules: Vec<AutoShareRule>,
}

/// Is this URL's host this machine (`localhost`, `*.localhost`, `127.0.0.1`)?
#[must_use]
pub fn is_local(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost")
        }
        Some(Host::Ipv4(ip)) => ip == std::net::Ipv4Addr::LOCALHOST,
        _ => false,
    }
}

/// An exact origin, normalised (`https://x.test:443` → `https://x.test`).
///
/// # Errors
///
/// Anything that is not a bare http(s) origin: other schemes, a path, a query,
/// credentials, a wildcard, no host.
pub fn parse_origin(raw: &str) -> Result<(String, Url), String> {
    let raw = raw.trim();
    if raw.contains('*') {
        return Err("an auto-share rule is one exact origin: no wildcards".into());
    }
    let url = Url::parse(raw).map_err(|_| format!("'{}' is not an origin like http://localhost:8013", raw.chars().take(80).collect::<String>()))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("an auto-share rule needs an http or https origin".into());
    }
    if url.host().is_none() || !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() || !matches!(url.path(), "" | "/") {
        return Err("an auto-share rule is a bare origin (scheme, host and port): no path, query or credentials".into());
    }
    Ok((url.origin().ascii_serialization(), url))
}

impl AutoShare {
    /// The setting with every rule normalised and checked.
    ///
    /// # Errors
    ///
    /// A malformed origin, a public origin without `confirmedPublic`, or more
    /// than [`MAX_RULES`] rules. Nothing is saved on error.
    pub fn validated(&self) -> Result<Self, String> {
        if self.rules.len() > MAX_RULES {
            return Err(format!("at most {MAX_RULES} auto-share rules"));
        }
        let mut rules: Vec<AutoShareRule> = Vec::new();
        for r in &self.rules {
            let (origin, url) = parse_origin(&r.origin)?;
            let local = is_local(&url);
            if !local && !r.confirmed_public {
                return Err(format!("{origin} is a public site: confirm it explicitly (confirmedPublic) to share its tabs with AI automatically"));
            }
            // A local origin never carries the public flag, so it cannot be left over.
            let rule = AutoShareRule { origin, confirmed_public: !local };
            if !rules.iter().any(|x| x.origin == rule.origin) {
                rules.push(rule);
            }
        }
        Ok(Self { enabled: self.enabled, rules })
    }

    /// Should a tab showing `url` be shared automatically? Re-checks the
    /// public-origin confirmation, whatever the file says.
    #[must_use]
    pub fn matches(&self, url: &Url) -> bool {
        if !self.enabled || !matches!(url.scheme(), "http" | "https") {
            return false;
        }
        let origin = url.origin().ascii_serialization();
        self.rules.iter().any(|r| r.origin == origin && (r.confirmed_public || is_local(url)))
    }
}

/// Does a tab an auto-share rule shared stay shared after it navigated to
/// `url`? A tab the person has shared by hand always does; any other only
/// while a rule still matches the new origin.
#[must_use]
pub fn keeps_share(rules: &AutoShare, shared_by_person: bool, url: &Url) -> bool {
    shared_by_person || rules.matches(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(o: &str, c: bool) -> AutoShareRule {
        AutoShareRule { origin: o.into(), confirmed_public: c }
    }
    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn it_is_off_and_empty_by_default_and_old_files_parse() {
        let d = AutoShare::default();
        assert!(!d.enabled && d.rules.is_empty());
        assert!(!d.matches(&u("http://localhost:8013/")));
        let parsed: AutoShare = serde_json::from_str("{}").unwrap();
        assert_eq!(parsed, d);
    }

    #[test]
    fn a_rule_is_one_exact_origin() {
        let s = AutoShare { enabled: true, rules: vec![rule("http://localhost:8013", false)] }.validated().unwrap();
        assert!(s.matches(&u("http://localhost:8013/any/path?q=1")));
        assert!(!s.matches(&u("http://localhost:8014/")), "another port");
        assert!(!s.matches(&u("https://localhost:8013/")), "another scheme");
        assert!(!s.matches(&u("http://127.0.0.1:8013/")), "another host");
        assert!(!s.matches(&u("http://sub.localhost:8013/")), "no subdomain wildcard");
        assert!(!s.matches(&u("http://localhost.evil.test:8013/")));
        assert!(!s.matches(&u("about:blank")));
        let off = AutoShare { enabled: false, ..s };
        assert!(!off.matches(&u("http://localhost:8013/")), "the switch wins");
    }

    #[test]
    fn local_origins_are_allowed_directly() {
        for o in ["http://localhost:3000", "http://127.0.0.1:8013", "http://app.localhost:5173", "http://LOCALHOST:80"] {
            let v = AutoShare { enabled: true, rules: vec![rule(o, false)] }.validated();
            assert!(v.is_ok(), "{o}: {v:?}");
        }
    }

    #[test]
    fn a_public_origin_needs_the_explicit_confirmation() {
        let no = AutoShare { enabled: true, rules: vec![rule("https://example.com", false)] };
        assert!(no.validated().unwrap_err().contains("confirm"));
        let yes = AutoShare { enabled: true, rules: vec![rule("https://example.com", true)] }.validated().unwrap();
        assert!(yes.matches(&u("https://example.com/x")));
        // A hand-edited file that skips validation still does not share a public origin.
        let forged = AutoShare { enabled: true, rules: vec![rule("https://example.com", false)] };
        assert!(!forged.matches(&u("https://example.com/")));
        // Not a local look-alike.
        assert!(AutoShare { enabled: true, rules: vec![rule("http://localhost.evil.test", false)] }.validated().is_err());
        assert!(AutoShare { enabled: true, rules: vec![rule("http://127.0.0.2:80", false)] }.validated().is_err());
    }

    #[test]
    fn malformed_rules_are_refused_and_origins_are_normalised() {
        for bad in ["*.example.com", "https://*.example.com", "file:///etc", "ftp://x.test", "localhost:8013", "http://localhost:8013/app", "http://u:p@localhost", "http://localhost?x=1", ""] {
            assert!(AutoShare { enabled: true, rules: vec![rule(bad, true)] }.validated().is_err(), "{bad}");
        }
        let s = AutoShare { enabled: true, rules: vec![rule("https://Example.com:443/", true), rule("https://example.com", true)] }.validated().unwrap();
        assert_eq!(s.rules, vec![rule("https://example.com", true)]);
        let many = AutoShare { enabled: true, rules: (0..=MAX_RULES).map(|i| rule(&format!("http://localhost:{}", 3000 + i), false)).collect() };
        assert!(many.validated().is_err());
    }

    #[test]
    fn a_rule_shared_tab_is_unshared_when_it_leaves_the_listed_origins() {
        let rules = AutoShare { enabled: true, rules: vec![rule("http://localhost:4574", false)] }.validated().unwrap();
        assert!(keeps_share(&rules, false, &u("http://localhost:4574/other-page")), "same origin, another path");
        assert!(!keeps_share(&rules, false, &u("http://127.0.0.1:4574/")), "another host");
        assert!(!keeps_share(&rules, false, &u("http://localhost:4575/")), "another port");
        assert!(!keeps_share(&rules, false, &u("https://example.com/")), "a public site");
        assert!(!keeps_share(&rules, false, &u("about:blank")), "not http");
        // A tab the person shared by hand is left alone wherever it goes.
        assert!(keeps_share(&rules, true, &u("https://example.com/")));
        // Turning the feature off or removing the rule revokes it too.
        let off = AutoShare { enabled: false, rules: rules.rules.clone() };
        assert!(!keeps_share(&off, false, &u("http://localhost:4574/")));
    }
}
