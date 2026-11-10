//! The `astral-gw/2` wire format (and its `astral-sentinel/2` twin): the
//! canonical string and the two proofs.
//!
//! Pure functions, no I/O and no clock. The contract is fixed; the vectors in
//! `vectors.json` are the shared test fixtures every implementation (this one,
//! the gateway, Sentinel) must reproduce byte for byte.
//!
//! * `X-Gateway-Sig`: `v2.<kid>.<unix_ms>.<hex HMAC-SHA256(app key, canonical)>`
//! * `X-Astral-Install-Sig`: `v1.<unix_ms>.<base64url Ed25519 signature of canonical>`

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ring::signature::Ed25519KeyPair;

use super::appkey::AppKey;

/// Header carrying the app proof.
pub const APP_SIG_HEADER: &str = "X-Gateway-Sig";
/// Header carrying the install proof.
pub const INSTALL_SIG_HEADER: &str = "X-Astral-Install-Sig";
/// Header carrying the gateway-issued token.
pub const INSTALL_TOKEN_HEADER: &str = "X-Astral-Install";

/// Lower-case hex of `bytes`.
pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write;
    bytes.iter().fold(String::with_capacity(bytes.len() * 2), |mut out, b| {
        let _ = write!(out, "{b:02x}");
        out
    })
}

/// Which service a signature is for. It is the first line of the canonical
/// string, so a signature made for one service does not verify at the other even
/// though the same app key signs both. An enum, not a string: a caller cannot
/// misspell the label or sign for a service it did not name.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Service {
    Gateway,
    Sentinel,
}

impl Service {
    /// The canonical string's first line.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Gateway => "astral-gw/2",
            Self::Sentinel => "astral-sentinel/2",
        }
    }
}

/// The six-field canonical string. `path` is the path and query exactly as sent;
/// `install_id` is empty before the install has one (enrolment, Sentinel).
pub fn canonical(service: Service, method: &str, path: &str, ts_ms: u64, body: &[u8], install_id: &str) -> String {
    let body_hash = hex(ring::digest::digest(&ring::digest::SHA256, body).as_ref());
    format!("{}\n{}\n{path}\n{ts_ms}\n{body_hash}\n{install_id}", service.label(), method.to_ascii_uppercase())
}

/// `X-Gateway-Sig` value.
pub fn app_signature(app: &AppKey, canonical: &str, ts_ms: u64) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, app.secret_bytes());
    let mac = ring::hmac::sign(&key, canonical.as_bytes());
    format!("v2.{}.{ts_ms}.{}", app.kid(), hex(mac.as_ref()))
}

/// `X-Astral-Install-Sig` value.
pub fn install_signature(key: &Ed25519KeyPair, canonical: &str, ts_ms: u64) -> String {
    let sig = key.sign(canonical.as_bytes());
    format!("v1.{ts_ms}.{}", URL_SAFE_NO_PAD.encode(sig.as_ref()))
}

/// The public half as the gateway wants it: 32 raw bytes, base64url, no padding.
pub fn public_key_b64(key: &Ed25519KeyPair) -> String {
    use ring::signature::KeyPair;
    URL_SAFE_NO_PAD.encode(key.public_key().as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn vectors() -> Value {
        serde_json::from_str(include_str!("vectors.json")).expect("vectors.json is valid JSON")
    }

    fn unhex(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).expect("hex")).collect()
    }

    fn fixture_key() -> Ed25519KeyPair {
        let v = vectors();
        let seed = unhex(v["ed25519SeedHex"].as_str().expect("seed"));
        Ed25519KeyPair::from_seed_unchecked(&seed).expect("a 32-byte seed")
    }

    #[test]
    fn the_fixture_public_key_matches() {
        assert_eq!(public_key_b64(&fixture_key()), vectors()["ed25519PublicKeyB64Url"].as_str().expect("pk"));
    }

    #[test]
    fn every_vector_reproduces_byte_for_byte() {
        let v = vectors();
        let app = AppKey::new(v["kid"].as_str().expect("kid"), v["appKey"].as_str().expect("key")).expect("a valid fixture key");
        let key = fixture_key();
        let cases = v["cases"].as_array().expect("cases");
        assert!(cases.len() >= 4);
        for case in cases {
            let name = case["name"].as_str().expect("name");
            let ts = case["ts"].as_u64().expect("ts");
            let body = case["body"].as_str().expect("body");
            let c = canonical(Service::Gateway, case["method"].as_str().expect("method"), case["path"].as_str().expect("path"), ts, body.as_bytes(), case["installId"].as_str().expect("id"));
            assert_eq!(c, case["canonical"].as_str().expect("canonical"), "canonical: {name}");
            assert_eq!(
                hex(ring::digest::digest(&ring::digest::SHA256, body.as_bytes()).as_ref()),
                case["bodySha256"].as_str().expect("sha"),
                "body hash: {name}"
            );
            assert_eq!(app_signature(&app, &c, ts), case["headers"][APP_SIG_HEADER].as_str().expect("app sig"), "X-Gateway-Sig: {name}");
            assert_eq!(install_signature(&key, &c, ts), case["headers"][INSTALL_SIG_HEADER].as_str().expect("install sig"), "X-Astral-Install-Sig: {name}");
        }
    }

    /// When the build embedded the fixture key (`ASTRAL_GATEWAY_APP_KEY` set to
    /// the vector file's `appKey`, kid `t1`), the key unmasked from the binary
    /// must produce the vector's signatures: the masking round-trips.
    #[test]
    fn an_embedded_fixture_key_unmasks_to_the_vector_signatures() {
        let v = vectors();
        let Some(embedded) = AppKey::compiled_in() else { return };
        if embedded.secret_text() != v["appKey"].as_str().expect("key") {
            return;
        }
        assert_eq!(embedded.kid(), v["kid"].as_str().expect("kid"));
        let case = &v["cases"][0];
        let ts = case["ts"].as_u64().expect("ts");
        let c = canonical(Service::Gateway, "POST", "/v1/llm", ts, case["body"].as_str().expect("body").as_bytes(), case["installId"].as_str().expect("id"));
        assert_eq!(app_signature(&embedded, &c, ts), case["headers"][APP_SIG_HEADER].as_str().expect("sig"));
    }

    /// The shared Sentinel vectors (the server's own file): the label is
    /// `astral-sentinel/2`, the install id is empty, the app signature matches.
    #[test]
    fn every_sentinel_vector_reproduces_byte_for_byte() {
        let v = vectors();
        let app = AppKey::new(v["kid"].as_str().expect("kid"), v["appKey"].as_str().expect("key")).expect("a valid fixture key");
        let cases = v["sentinelCases"].as_array().expect("sentinelCases");
        assert!(cases.len() >= 2);
        for case in cases {
            let name = case["name"].as_str().expect("name");
            let ts = case["ts"].as_u64().expect("ts");
            let c = canonical(Service::Sentinel, case["method"].as_str().expect("method"), case["path"].as_str().expect("path"), ts, case["body"].as_str().expect("body").as_bytes(), case["installId"].as_str().expect("id"));
            assert_eq!(c, case["canonical"].as_str().expect("canonical"), "canonical: {name}");
            assert_eq!(app_signature(&app, &c, ts), case["headers"][APP_SIG_HEADER].as_str().expect("app sig"), "X-Gateway-Sig: {name}");
        }
    }

    /// A signature for one service must not verify for the other: the label is
    /// the only thing that differs, and it changes the proof.
    #[test]
    fn a_gateway_signature_is_not_a_sentinel_signature() {
        let app = AppKey::new("t1", "label-test-app-key-label-test-app-key-").expect("valid");
        let gw = canonical(Service::Gateway, "POST", "/v1/auth/challenge", 1, b"{}", "");
        let st = canonical(Service::Sentinel, "POST", "/v1/auth/challenge", 1, b"{}", "");
        assert_ne!(gw, st);
        assert!(gw.starts_with("astral-gw/2\n") && st.starts_with("astral-sentinel/2\n"));
        assert_ne!(app_signature(&app, &gw, 1), app_signature(&app, &st, 1));
    }

    #[test]
    fn the_method_is_upper_cased_in_the_canonical_string() {
        assert_eq!(canonical(Service::Gateway, "post", "/v1/x", 1, b"", ""), canonical(Service::Gateway, "POST", "/v1/x", 1, b"", ""));
    }
}
