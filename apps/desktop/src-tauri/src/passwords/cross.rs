//! Logins saved for another origin than the page's (issue #170,
//! `docs/Astral_Passwords.md` §6.3).
//!
//! Two ways to reach one, both an explicit choice of one login by the user:
//!
//! * **Loopback group.** A page on `localhost`, `127.0.0.1` or `[::1]` (any
//!   scheme, any port) is offered the logins of every other loopback origin,
//!   listed after those of its own exact origin ([`rank`]). Development servers
//!   come and go on new ports; the owner of all of them is the same machine.
//! * **The picker.** Any saved login, on any page, from "Use a login from
//!   another site…". Never suggested by itself.
//!
//! Matching is by the *parsed* origin, never by prefix: `localhost.evil.com`
//! and `127.0.0.1.nip.io` are ordinary hosts. After a cross-origin fill the UI
//! may offer to save the login for the page's origin too: [`CopyOffers`] holds
//! that offer in Rust (the secret is copied keychain to keychain by
//! [`super::vault::Vault::copy_to_origin`], it never reaches TypeScript).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Event: after a cross-origin fill, "save it for this site too?".
pub const EVENT_OFFER_COPY: &str = "passwords:offer-copy";

/// How long the "save for this site" offer may be answered.
pub const COPY_TTL: Duration = Duration::from_secs(120);

/// Is `origin` a loopback origin (`localhost`, `127.0.0.1`, `::1`; http or
/// https, any port)? Parsed, so look-alike hosts are not.
#[must_use]
pub fn is_loopback(origin: &str) -> bool {
    let Ok(url) = url::Url::parse(origin) else { return false };
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    match url.host() {
        Some(url::Host::Domain(d)) => d == "localhost",
        Some(url::Host::Ipv4(ip)) => ip == std::net::Ipv4Addr::LOCALHOST,
        Some(url::Host::Ipv6(ip)) => ip == std::net::Ipv6Addr::LOCALHOST,
        None => false,
    }
}

/// How a saved login's origin relates to the page's.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Relation {
    /// The same origin: always suggested.
    Exact,
    /// Both are loopback origins: suggested after the exact ones.
    Loopback,
    /// Anything else: only through the picker.
    Other,
}

/// The relation of `entry_origin` to `page_origin` (both as saved, normalised).
#[must_use]
pub fn rank(page_origin: &str, entry_origin: &str) -> Relation {
    if page_origin == entry_origin {
        Relation::Exact
    } else if is_loopback(page_origin) && is_loopback(entry_origin) {
        Relation::Loopback
    } else {
        Relation::Other
    }
}

/// One pending "save for this site" offer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CopyOffer {
    pub offer_id: String,
    /// The login that was filled.
    pub source_id: String,
    /// The page's origin: where the copy would be saved.
    pub target_origin: String,
}

/// The offer of each tab (one at a time).
#[derive(Default)]
pub struct CopyOffers {
    map: Mutex<HashMap<String, (Instant, CopyOffer)>>,
}

impl CopyOffers {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, (Instant, CopyOffer)>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The tab now has `o` pending (it replaces an older one).
    pub fn put_at(&self, tab_id: &str, o: CopyOffer, now: Instant) {
        let mut m = self.lock();
        m.retain(|_, (at, _)| now.saturating_duration_since(*at) < COPY_TTL);
        m.insert(tab_id.to_owned(), (now, o));
    }

    /// Take the offer `offer_id` of the tab, if it is the one pending and
    /// unexpired. On a mismatch nothing is taken.
    pub fn take_at(&self, tab_id: &str, offer_id: &str, now: Instant) -> Option<CopyOffer> {
        let mut m = self.lock();
        let (at, o) = m.get(tab_id)?;
        if now.saturating_duration_since(*at) >= COPY_TTL || o.offer_id != offer_id {
            return None;
        }
        m.remove(tab_id).map(|(_, o)| o)
    }

    pub fn forget(&self, tab_id: &str) {
        self.lock().remove(tab_id);
    }
}

/// The app-wide store.
pub fn offers() -> &'static CopyOffers {
    static O: std::sync::OnceLock<CopyOffers> = std::sync::OnceLock::new();
    O.get_or_init(CopyOffers::default)
}

/// The payload of [`EVENT_OFFER_COPY`]. Never carries a password.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyOfferEvent<'a> {
    pub tab_id: &'a str,
    pub offer_id: &'a str,
    /// The page's origin (where it would be saved).
    pub origin: &'a str,
    /// The origin the login was saved for.
    pub from_origin: &'a str,
    pub username: &'a str,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_is_one_group_across_hosts_ports_and_schemes() {
        for o in ["http://localhost:3000", "http://127.0.0.1:8013", "http://[::1]:3001", "https://localhost", "http://localhost"] {
            assert!(is_loopback(o), "{o}");
        }
        for o in [
            "https://localhost.evil.com",
            "http://localhost.evil.com:3000",
            "https://127.0.0.1.nip.io",
            "http://127.0.0.2",
            "http://foo.localhost",
            "http://localhost@evil.com",
            "https://example.com",
            "ftp://localhost",
            "null",
            "",
        ] {
            assert!(!is_loopback(o), "{o}");
        }
    }

    #[test]
    fn rank_orders_exact_then_loopback_then_other() {
        let page = "http://localhost:3001";
        assert_eq!(rank(page, "http://localhost:3001"), Relation::Exact);
        assert_eq!(rank(page, "http://localhost:3000"), Relation::Loopback);
        assert_eq!(rank(page, "http://127.0.0.1:8013"), Relation::Loopback);
        assert_eq!(rank(page, "http://[::1]:9"), Relation::Loopback);
        assert_eq!(rank(page, "https://localhost.evil.com"), Relation::Other);
        assert_eq!(rank(page, "https://127.0.0.1.nip.io"), Relation::Other);
        assert_eq!(rank(page, "https://example.com"), Relation::Other);
        assert!(Relation::Exact < Relation::Loopback && Relation::Loopback < Relation::Other);
    }

    #[test]
    fn a_public_page_gets_no_cross_origin_relation() {
        for entry in ["http://localhost:3000", "https://other.example", "https://example.com:8443"] {
            assert_eq!(rank("https://example.com", entry), Relation::Other, "{entry}");
        }
        // A look-alike page is not loopback, so it never inherits the group.
        assert_eq!(rank("https://localhost.evil.com", "http://localhost:3000"), Relation::Other);
    }

    fn offer(id: &str) -> CopyOffer {
        CopyOffer { offer_id: id.into(), source_id: "s".into(), target_origin: "http://localhost:3001".into() }
    }

    #[test]
    fn a_copy_offer_is_one_time_per_tab_and_expires() {
        let s = CopyOffers::default();
        let t0 = Instant::now();
        s.put_at("t", offer("a"), t0);
        assert!(s.take_at("t", "wrong", t0).is_none());
        assert!(s.take_at("other", "a", t0).is_none());
        assert!(s.take_at("t", "a", t0 + COPY_TTL).is_none(), "expired");
        s.put_at("t", offer("a"), t0);
        assert!(s.take_at("t", "a", t0 + Duration::from_secs(1)).is_some());
        assert!(s.take_at("t", "a", t0 + Duration::from_secs(1)).is_none(), "taken once");
        s.put_at("t", offer("a"), t0);
        s.put_at("t", offer("b"), t0);
        assert!(s.take_at("t", "a", t0).is_none(), "a newer offer replaces it");
    }

    #[test]
    fn the_offer_event_carries_no_password() {
        let v = serde_json::to_value(CopyOfferEvent { tab_id: "t", offer_id: "o", origin: "a", from_origin: "b", username: "u" }).unwrap();
        let keys: std::collections::BTreeSet<_> = v.as_object().unwrap().keys().cloned().collect();
        let want: std::collections::BTreeSet<_> = ["tabId", "offerId", "origin", "fromOrigin", "username"].into_iter().map(String::from).collect();
        assert_eq!(keys, want);
    }
}
