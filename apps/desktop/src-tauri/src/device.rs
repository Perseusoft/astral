//! Stable, non-hardware device identifier.
//!
//! The Astral gateway meters its free tier per device, so the client needs an
//! id that survives restarts but says nothing about the machine it runs on:
//! a random UUID v4 generated on first run and persisted in the OS keychain.
//!
//! It is deliberately **not** derived from the MAC address, serial number,
//! hostname or any other hardware identifier. Those are trivially spoofable,
//! unstable across interfaces and OS-level MAC randomisation, and count as
//! personal data under GDPR. A random UUID gives exactly the same metering
//! benefit with none of those problems.
//!
//! Storage lives in `identity_broker::SecretStore` under the `session` scope,
//! which is in `commands::secret::ALLOWED_SCOPES` and is *not* write-only, so
//! the value can be read back on later runs (and by the renderer via
//! `secret_get`, if the frontend ever needs to stamp its own requests).

use identity_broker::SecretStore;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// Keychain scope holding the device id.
pub const DEVICE_ID_SCOPE: &str = "session";

/// Keychain key holding the device id.
pub const DEVICE_ID_KEY: &str = "device_id";

/// Environment override — mainly for CI and for pinning a device during
/// gateway-side debugging. Empty values are ignored.
///
/// Visible to the crate so that tests of code which *stamps* the device id can
/// pin it too. Without that they resolve it for real, and reading the keychain
/// under `cargo test` means a macOS consent dialog nobody is there to answer.
pub(crate) const DEVICE_ID_ENV: &str = "ASTRAL_DEVICE_ID";

/// Resolved once per process so repeated calls never re-hit the keychain.
static CACHE: OnceLock<String> = OnceLock::new();

/// Where the device id is persisted. Abstracted so the resolution logic can
/// be unit-tested (first run generates, second run reuses) without touching
/// the real OS keychain.
trait DeviceIdStore {
    fn load(&self) -> Option<String>;
    fn save(&self, id: &str);
}

/// Production backend — the OS keychain via `identity_broker::SecretStore`.
struct KeychainStore;

impl DeviceIdStore for KeychainStore {
    fn load(&self) -> Option<String> {
        match SecretStore::get(DEVICE_ID_SCOPE, DEVICE_ID_KEY) {
            Ok(value) => value,
            Err(e) => {
                tracing::warn!("[device] could not read device id from keychain: {e}");
                None
            }
        }
    }

    fn save(&self, id: &str) {
        if let Err(e) = SecretStore::set(DEVICE_ID_SCOPE, DEVICE_ID_KEY, id) {
            // Non-fatal: the app still works, the id just won't survive a
            // restart, which costs the user a fresh free-tier allowance.
            tracing::warn!("[device] could not persist device id: {e}");
        }
    }
}

/// The stable device id for this installation.
///
/// Order of resolution:
/// 1. `ASTRAL_DEVICE_ID` env var, when set and non-empty.
/// 2. The value previously stored in the OS keychain.
/// 3. A freshly generated UUID v4, which is then persisted.
///
/// Never panics: if the keychain is unavailable the id is still returned,
/// it simply won't persist across restarts.
pub fn device_id() -> String {
    CACHE
        .get_or_init(|| {
            if let Ok(from_env) = std::env::var(DEVICE_ID_ENV) {
                let trimmed = from_env.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_owned();
                }
            }
            resolve(&KeychainStore)
        })
        .clone()
}

/// [`device_id`] for async code: the first call may read the keychain, which is
/// a blocking OS call (on macOS it may wait on a consent dialog), so it runs on
/// a blocking thread. After the first call it is a cached string.
pub async fn device_id_async() -> String {
    tokio::task::spawn_blocking(device_id).await.unwrap_or_default()
}

/// The per-install account identity used with the UADP register/login pair:
/// `device-<id>@install.astral.local`.
///
/// Derived from the device id, so it names this installation and nobody else.
/// The id is lowercased and reduced to `[a-z0-9-]` so an overridden
/// `ASTRAL_DEVICE_ID` cannot produce a malformed address; an empty id yields
/// `device-unknown@...`.
pub fn install_email(device_id: &str) -> String {
    let id: String = device_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let id = if id.is_empty() { "unknown".to_owned() } else { id };
    format!("device-{id}@install.astral.local")
}

/// Load the persisted id, or generate and persist a new one.
fn resolve(store: &impl DeviceIdStore) -> String {
    if let Some(existing) = store.load() {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return trimmed.to_owned();
        }
    }

    let fresh = generate_uuid_v4();
    store.save(&fresh);
    fresh
}

/// 16 random bytes from the OS CSPRNG.
///
/// Falls back to a nanosecond timestamp if the OS RNG refuses (which should
/// never happen) rather than panicking — the id only needs to be unique per
/// installation, it is not a secret and carries no authority.
fn random_bytes() -> [u8; 16] {
    use ring::rand::{SecureRandom, SystemRandom};

    let mut bytes = [0u8; 16];
    if SystemRandom::new().fill(&mut bytes).is_err() {
        tracing::warn!("[device] OS RNG unavailable, falling back to a time-seeded device id");
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        bytes.copy_from_slice(&nanos.to_le_bytes());
    }
    bytes
}

/// Format 16 random bytes as a hyphenated RFC 4122 version-4 UUID.
fn generate_uuid_v4() -> String {
    let mut b = random_bytes();
    // Version 4 (random) in the high nibble of byte 6.
    b[6] = (b[6] & 0x0f) | 0x40;
    // RFC 4122 variant in the two high bits of byte 8.
    b[8] = (b[8] & 0x3f) | 0x80;

    let hex: String = b.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// In-memory stand-in for the keychain, so tests never touch the real
    /// OS credential store (which would prompt and leave residue).
    #[derive(Default)]
    struct MemStore {
        value: RefCell<Option<String>>,
        writes: RefCell<usize>,
    }

    impl DeviceIdStore for MemStore {
        fn load(&self) -> Option<String> {
            self.value.borrow().clone()
        }

        fn save(&self, id: &str) {
            *self.value.borrow_mut() = Some(id.to_owned());
            *self.writes.borrow_mut() += 1;
        }
    }

    #[test]
    fn device_id_is_stable_across_calls() {
        let store = MemStore::default();

        let first = resolve(&store);
        let second = resolve(&store);

        assert_eq!(first, second, "second run must reuse the persisted id");
        assert_eq!(
            *store.writes.borrow(),
            1,
            "the id must only be generated and written once"
        );
    }

    #[test]
    fn device_id_reuses_a_preexisting_value() {
        let store = MemStore {
            value: RefCell::new(Some("11111111-2222-4333-8444-555555555555".to_owned())),
            writes: RefCell::new(0),
        };

        assert_eq!(resolve(&store), "11111111-2222-4333-8444-555555555555");
        assert_eq!(*store.writes.borrow(), 0);
    }

    #[test]
    fn blank_stored_value_is_regenerated() {
        let store = MemStore {
            value: RefCell::new(Some("   ".to_owned())),
            writes: RefCell::new(0),
        };

        let id = resolve(&store);
        assert!(!id.trim().is_empty());
        assert_eq!(*store.writes.borrow(), 1);
    }

    #[test]
    fn generated_id_is_a_uuid_v4() {
        let id = generate_uuid_v4();

        assert_eq!(id.len(), 36, "hyphenated UUID is 36 chars: {id}");
        let groups: Vec<&str> = id.split('-').collect();
        assert_eq!(groups.len(), 5);
        assert_eq!(
            groups.iter().map(|g| g.len()).collect::<Vec<_>>(),
            vec![8, 4, 4, 4, 12]
        );
        assert!(id.chars().all(|c| c.is_ascii_hexdigit() || c == '-'));
        // Version nibble.
        assert!(groups[2].starts_with('4'), "version must be 4: {id}");
        // Variant nibble — one of 8, 9, a, b.
        assert!(
            matches!(groups[3].chars().next(), Some('8' | '9' | 'a' | 'b')),
            "RFC 4122 variant expected: {id}"
        );
    }

    #[test]
    fn install_identity_is_derived_from_the_device_id() {
        assert_eq!(
            install_email("11111111-2222-4333-8444-555555555555"),
            "device-11111111-2222-4333-8444-555555555555@install.astral.local"
        );
        // Distinct installs, distinct identities.
        assert_ne!(install_email("aaaa"), install_email("bbbb"));
    }

    #[test]
    fn install_identity_is_always_a_well_formed_local_part() {
        assert_eq!(install_email(""), "device-unknown@install.astral.local");
        assert_eq!(
            install_email(" A@b c/D\n"),
            "device-abcd@install.astral.local"
        );
        assert!(!install_email("x").contains("perseusoft"));
    }

    #[test]
    fn generated_ids_are_random() {
        let a = generate_uuid_v4();
        let b = generate_uuid_v4();
        assert_ne!(a, b, "ids must not be derived from stable machine data");
    }

    #[test]
    fn cached_device_id_is_identical_on_second_call() {
        // Exercises the public entry point. The env override is set first so
        // the test never reaches the real OS keychain (which would prompt on
        // macOS and leave a credential behind).
        std::env::set_var(DEVICE_ID_ENV, "00000000-0000-4000-8000-000000000000");

        let first = device_id();
        let second = device_id();

        assert_eq!(first, second);
        assert!(!first.is_empty());
    }
}
