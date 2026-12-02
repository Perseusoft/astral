//! The store and the keychain together.
//!
//! Every write goes **keychain first, then SQLite**, and undoes the keychain
//! write if SQLite refuses, so there is never a row whose secret is missing
//! because of a half-finished add, nor (after a failed add) a secret nobody
//! knows about. A delete does the opposite on purpose: the row becomes a
//! tombstone first (the user's deletion is final), then the secret is removed;
//! if that fails the call errors and a retry finishes the job.
//!
//! No method here returns a password to a caller that is not inside Rust:
//! [`Vault::secret`] is for the fill path only.

use std::sync::Arc;

use zeroize::Zeroizing;

use super::{
    normalize_origin, now_ms, PasswordEntry, PasswordsError, PasswordStore, Result, MAX_PASSWORD_BYTES, MAX_USERNAME_BYTES, SCOPE,
};

/// Where secrets are kept. The app uses [`Keychain`]; tests use a map.
pub trait SecretBackend: Send + Sync {
    /// # Errors
    ///
    /// A message without the value.
    fn set(&self, id: &str, value: &str) -> std::result::Result<(), String>;
    /// # Errors
    ///
    /// A message without the value.
    fn get(&self, id: &str) -> std::result::Result<Option<Zeroizing<String>>, String>;
    /// # Errors
    ///
    /// A message without the value.
    fn delete(&self, id: &str) -> std::result::Result<(), String>;
}

/// The OS keychain, scope [`SCOPE`].
pub struct Keychain;

impl SecretBackend for Keychain {
    fn set(&self, id: &str, value: &str) -> std::result::Result<(), String> {
        identity_broker::SecretStore::set(SCOPE, id, value).map_err(|e| e.to_string())
    }
    fn get(&self, id: &str) -> std::result::Result<Option<Zeroizing<String>>, String> {
        identity_broker::SecretStore::get(SCOPE, id).map(|v| v.map(Zeroizing::new)).map_err(|e| e.to_string())
    }
    fn delete(&self, id: &str) -> std::result::Result<(), String> {
        identity_broker::SecretStore::delete(SCOPE, id).map_err(|e| e.to_string())
    }
}

/// The settings key of [`Vault::suggest_enabled`].
const SUGGEST_KEY: &str = "suggest";

/// The metadata store plus a secret backend.
pub struct Vault {
    store: PasswordStore,
    secrets: Arc<dyn SecretBackend>,
}

fn clean_username(raw: &str) -> Result<String> {
    let u = raw.trim();
    if u.is_empty() {
        return Err(PasswordsError::Invalid("the username is empty"));
    }
    if u.len() > MAX_USERNAME_BYTES {
        return Err(PasswordsError::Invalid("the username is too long"));
    }
    if u.chars().any(char::is_control) {
        return Err(PasswordsError::Invalid("the username has control characters"));
    }
    Ok(u.to_owned())
}

fn check_password(p: &str) -> Result<()> {
    if p.is_empty() {
        return Err(PasswordsError::Invalid("the password is empty"));
    }
    if p.len() > MAX_PASSWORD_BYTES {
        return Err(PasswordsError::Invalid("the password is too long"));
    }
    Ok(())
}

/// Run a blocking keychain call off the async workers.
async fn blocking<T: Send + 'static>(
    secrets: &Arc<dyn SecretBackend>,
    f: impl FnOnce(&dyn SecretBackend) -> std::result::Result<T, String> + Send + 'static,
) -> Result<T> {
    let s = Arc::clone(secrets);
    tokio::task::spawn_blocking(move || f(&*s))
        .await
        .map_err(|e| PasswordsError::Keychain(e.to_string()))?
        .map_err(PasswordsError::Keychain)
}

impl Vault {
    #[must_use]
    pub fn new(store: PasswordStore, secrets: Arc<dyn SecretBackend>) -> Self {
        Self { store, secrets }
    }

    #[must_use]
    pub fn store(&self) -> &PasswordStore {
        &self.store
    }

    async fn put_secret(&self, id: &str, password: &str) -> Result<()> {
        let (id, pw) = (id.to_owned(), Zeroizing::new(password.to_owned()));
        blocking(&self.secrets, move |s| s.set(&id, &pw)).await
    }

    async fn get_secret(&self, id: &str) -> Result<Option<Zeroizing<String>>> {
        let id = id.to_owned();
        blocking(&self.secrets, move |s| s.get(&id)).await
    }

    async fn drop_secret(&self, id: &str) -> Result<()> {
        let id = id.to_owned();
        blocking(&self.secrets, move |s| s.delete(&id)).await
    }

    /// Put the keychain back the way it was after a failed SQLite write.
    async fn restore_secret(&self, id: &str, previous: Option<Zeroizing<String>>) {
        let r = match previous {
            Some(p) => self.put_secret(id, &p).await,
            None => self.drop_secret(id).await,
        };
        if let Err(e) = r {
            tracing::warn!(id, error = %e, "passwords: could not undo a keychain write");
        }
    }

    /// Live entries, optionally of one origin (normalised here).
    ///
    /// # Errors
    ///
    /// [`PasswordsError::BadOrigin`] for an unusable origin filter, or storage.
    pub async fn list(&self, origin: Option<&str>) -> Result<Vec<PasswordEntry>> {
        match origin {
            Some(o) => self.store.list(Some(&normalize_origin(o)?)).await,
            None => self.store.list(None).await,
        }
    }

    /// Save a login; if `(origin, username)` is already saved, replace its
    /// password and keep its id. A concurrent save of the same pair (the unique
    /// index refuses the second insert) is retried once as an update.
    ///
    /// # Errors
    ///
    /// Invalid input, the keychain, or storage.
    pub async fn add(&self, origin: &str, username: &str, password: &str) -> Result<PasswordEntry> {
        let origin = normalize_origin(origin)?;
        let username = clean_username(username)?;
        check_password(password)?;
        match self.add_once(&origin, &username, password).await {
            Err(PasswordsError::Conflict) => self.add_once(&origin, &username, password).await,
            other => other,
        }
    }

    async fn add_once(&self, origin: &str, username: &str, password: &str) -> Result<PasswordEntry> {
        let now = now_ms();
        let existing = self.store.find(origin, username).await?;
        let id = existing.as_ref().map_or_else(|| uuid::Uuid::new_v4().to_string(), |e| e.id.clone());
        let previous = if existing.is_some() { self.get_secret(&id).await? } else { None };

        // `SecretStore::set` writes the secret and then its index: a failure
        // may have left either behind, so undo on any error.
        if let Err(e) = self.put_secret(&id, password).await {
            self.restore_secret(&id, previous).await;
            return Err(e);
        }
        let stored = match &existing {
            Some(e) => self.store.touch(&e.id, None, now).await,
            None => {
                let e = PasswordEntry { id: id.clone(), origin: origin.to_owned(), username: username.to_owned(), created_at: now, updated_at: now, last_used_at: None };
                self.store.insert(&e).await.map(|()| e)
            }
        };
        match stored {
            Ok(e) => {
                tracing::info!(id = %e.id, "passwords: saved");
                Ok(e)
            }
            Err(err) => {
                self.restore_secret(&id, previous).await;
                Err(err)
            }
        }
    }

    /// Change the username and/or the password of an entry.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::NotFound`], [`PasswordsError::Conflict`], invalid
    /// input, the keychain, or storage.
    pub async fn update(&self, id: &str, username: Option<&str>, password: Option<&str>) -> Result<PasswordEntry> {
        let current = self.store.get(id).await?.ok_or(PasswordsError::NotFound)?;
        let username = username.map(clean_username).transpose()?;
        if let Some(p) = password {
            check_password(p)?;
        }
        if let Some(u) = username.as_deref() {
            if u != current.username && self.store.find(&current.origin, u).await?.is_some() {
                return Err(PasswordsError::Conflict);
            }
        }
        let previous = if password.is_some() { self.get_secret(id).await? } else { None };
        if let Some(p) = password {
            if let Err(e) = self.put_secret(id, p).await {
                self.restore_secret(id, previous).await;
                return Err(e);
            }
        }
        match self.store.touch(id, username.as_deref(), now_ms()).await {
            Ok(e) => Ok(e),
            Err(err) => {
                if password.is_some() {
                    self.restore_secret(id, previous).await;
                }
                Err(err)
            }
        }
    }

    /// Delete an entry: remove its secret **first**, then tombstone the row.
    ///
    /// The order matters for what a failure leaves: if the keychain removal
    /// fails nothing changed (the entry is still there and the user can try
    /// again); if the tombstone then fails the entry is still listed without a
    /// secret, and a retry finishes it (the removal is idempotent). Deleting
    /// an already deleted entry succeeds and re-runs the removal, so a stray
    /// item left by an older version is swept the same way.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::NotFound`] for an unknown id, the keychain, or storage.
    pub async fn delete(&self, id: &str) -> Result<()> {
        let live = self.store.get(id).await?.is_some();
        if !live && !self.store.exists_any(id).await? {
            return Err(PasswordsError::NotFound);
        }
        self.drop_secret(id).await?;
        if live {
            self.store.tombstone(id, now_ms()).await?;
        }
        tracing::info!(id, "passwords: deleted");
        Ok(())
    }

    /// The password of a live entry. For the fill path; never for IPC.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::NotFound`] when there is no such live entry or its
    /// keychain item is gone.
    pub async fn secret(&self, id: &str) -> Result<(PasswordEntry, Zeroizing<String>)> {
        let entry = self.store.get(id).await?.ok_or(PasswordsError::NotFound)?;
        let secret = self.get_secret(id).await?.ok_or(PasswordsError::NotFound)?;
        Ok((entry, secret))
    }

    /// Save a copy of login `source_id` for `target_origin` (same username, the
    /// same secret, read and written inside Rust: it never leaves the keychain
    /// path). Insert-only: an existing `(target_origin, username)` is a
    /// [`PasswordsError::Conflict`], decided by the unique index, never a
    /// replaced password.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::NotFound`], [`PasswordsError::BadOrigin`],
    /// [`PasswordsError::Conflict`], the keychain, or storage.
    pub async fn copy_to_origin(&self, source_id: &str, target_origin: &str) -> Result<PasswordEntry> {
        let (src, password) = self.secret(source_id).await?;
        let target = normalize_origin(target_origin)?;
        let username = clean_username(&src.username)?;
        check_password(&password)?;
        if self.store.find(&target, &username).await?.is_some() {
            return Err(PasswordsError::Conflict);
        }
        let now = now_ms();
        let e = PasswordEntry { id: uuid::Uuid::new_v4().to_string(), origin: target, username, created_at: now, updated_at: now, last_used_at: None };
        // A fresh id: nothing of the target's can be overwritten in the keychain.
        // On a failed write, or a unique violation (a concurrent save), the new
        // keychain item is removed again.
        if let Err(err) = self.put_secret(&e.id, &password).await {
            self.restore_secret(&e.id, None).await;
            return Err(err);
        }
        match self.store.insert(&e).await {
            Ok(()) => Ok(e),
            Err(err) => {
                self.restore_secret(&e.id, None).await;
                Err(err)
            }
        }
    }

    /// Whether `(origin, username)` is saved with exactly this password.
    ///
    /// Returns `(exists, identical)`.
    ///
    /// # Errors
    ///
    /// The keychain or storage.
    pub async fn compare(&self, origin: &str, username: &str, password: &str) -> Result<(bool, bool)> {
        let Some(e) = self.store.find(origin, username).await? else { return Ok((false, false)) };
        let identical = self.get_secret(&e.id).await?.is_some_and(|s| *s == password);
        Ok((true, identical))
    }

    /// Stamp an entry as used now.
    ///
    /// # Errors
    ///
    /// Storage.
    pub async fn mark_used(&self, id: &str) -> Result<()> {
        self.store.mark_used(id, now_ms()).await
    }

    /// The "never save" origins.
    ///
    /// # Errors
    ///
    /// Storage.
    pub async fn never_list(&self) -> Result<Vec<String>> {
        self.store.never_list().await
    }

    /// Add an origin (normalised) to the "never save" list.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::BadOrigin`] or storage.
    pub async fn never_add(&self, origin: &str) -> Result<()> {
        self.store.never_add(&normalize_origin(origin)?, now_ms()).await
    }

    /// Take an origin off the list. The argument is normalised when it can be
    /// and used as given otherwise, so a stale odd entry can still be removed.
    ///
    /// # Errors
    ///
    /// Storage.
    pub async fn never_remove(&self, origin: &str) -> Result<()> {
        let key = normalize_origin(origin).unwrap_or_else(|_| origin.to_owned());
        self.store.never_remove(&key).await
    }

    /// Whether saving is switched off for this origin.
    ///
    /// # Errors
    ///
    /// Storage.
    pub async fn never_has(&self, origin: &str) -> Result<bool> {
        self.store.never_has(origin).await
    }

    /// Whether login suggestions on focus are on (#116). On unless the user
    /// turned them off.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn suggest_enabled(&self) -> Result<bool> {
        Ok(self.store.setting(SUGGEST_KEY).await?.as_deref() != Some("off"))
    }

    /// Turn login suggestions on focus on or off.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn set_suggest_enabled(&self, on: bool) -> Result<()> {
        self.store.set_setting(SUGGEST_KEY, if on { "on" } else { "off" }).await
    }
}

#[cfg(test)]
pub(crate) mod testing {
    use super::*;
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;

    type Hook = Box<dyn Fn() + Send + Sync>;

    /// An in-memory keychain that can be told to fail.
    #[derive(Default)]
    pub struct MemorySecrets {
        pub map: Mutex<HashMap<String, String>>,
        pub fail_set: AtomicBool,
        /// `set` stores the value and then reports an error, like
        /// `SecretStore::set` failing on its index after the secret.
        pub fail_set_after_write: AtomicBool,
        pub fail_delete: AtomicBool,
        /// Runs inside `set`, before it stores: a concurrent writer.
        pub on_set: Mutex<Option<Hook>>,
    }

    impl SecretBackend for MemorySecrets {
        fn set(&self, id: &str, value: &str) -> std::result::Result<(), String> {
            if self.fail_set.load(Ordering::SeqCst) {
                return Err("keychain locked".into());
            }
            if let Some(h) = self.on_set.lock().unwrap().as_ref() {
                h();
            }
            self.map.lock().unwrap().insert(id.to_owned(), value.to_owned());
            if self.fail_set_after_write.load(Ordering::SeqCst) {
                return Err("index write failed".into());
            }
            Ok(())
        }
        fn get(&self, id: &str) -> std::result::Result<Option<Zeroizing<String>>, String> {
            Ok(self.map.lock().unwrap().get(id).cloned().map(Zeroizing::new))
        }
        fn delete(&self, id: &str) -> std::result::Result<(), String> {
            if self.fail_delete.load(Ordering::SeqCst) {
                return Err("keychain locked".into());
            }
            self.map.lock().unwrap().remove(id);
            Ok(())
        }
    }

    /// A vault on a temp-dir database and an in-memory keychain.
    pub async fn vault() -> (Vault, Arc<MemorySecrets>, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let store = PasswordStore::open(&dir.path().join("passwords.sqlite")).await.unwrap();
        let secrets = Arc::new(MemorySecrets::default());
        (Vault::new(store, secrets.clone()), secrets, dir)
    }
}

#[cfg(test)]
mod tests {
    use super::testing::vault;
    use super::*;
    use std::sync::atomic::Ordering;

    fn pw(s: &str) -> &str {
        s
    }

    #[tokio::test]
    async fn copy_to_origin_copies_the_secret_and_never_replaces() {
        let (v, secrets, _d) = vault().await;
        let src = v.add("http://localhost:3000", "ana", pw("hunter2-fake")).await.unwrap();
        let copy = v.copy_to_origin(&src.id, "http://localhost:3001/login").await.unwrap();
        assert_eq!((copy.origin.as_str(), copy.username.as_str()), ("http://localhost:3001", "ana"));
        assert_ne!(copy.id, src.id);
        assert_eq!(secrets.map.lock().unwrap().get(&copy.id).map(String::as_str), Some("hunter2-fake"));
        assert_eq!(secrets.map.lock().unwrap().get(&src.id).map(String::as_str), Some("hunter2-fake"), "the source is untouched");
        // A second copy would replace the target's password: refused.
        v.update(&copy.id, None, Some("changed-fake")).await.unwrap();
        assert!(matches!(v.copy_to_origin(&src.id, "http://localhost:3001").await, Err(PasswordsError::Conflict)));
        assert_eq!(secrets.map.lock().unwrap().get(&copy.id).map(String::as_str), Some("changed-fake"));
        assert!(matches!(v.copy_to_origin(&src.id, "http://example.com").await, Err(PasswordsError::BadOrigin)));
        assert!(matches!(v.copy_to_origin("nope", "http://localhost:3002").await, Err(PasswordsError::NotFound)));
        // The refused copies left no stray keychain item behind: source and copy only.
        assert_eq!(secrets.map.lock().unwrap().len(), 2);
        // A keychain failure leaves nothing either.
        secrets.fail_set.store(true, Ordering::SeqCst);
        assert!(v.copy_to_origin(&src.id, "http://localhost:3003").await.is_err());
        secrets.fail_set.store(false, Ordering::SeqCst);
        assert!(v.list(Some("http://localhost:3003")).await.unwrap().is_empty());
        assert_eq!(secrets.map.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn add_list_and_the_secret_stays_in_the_keychain() {
        let (v, secrets, _d) = vault().await;
        let e = v.add("https://Example.com/login", "ana", pw("hunter2-fake")).await.unwrap();
        assert_eq!(e.origin, "https://example.com");
        assert_eq!(e.username, "ana");
        assert_eq!(e.last_used_at, None);
        assert_eq!(secrets.map.lock().unwrap().get(&e.id).map(String::as_str), Some("hunter2-fake"));
        assert_eq!(v.list(None).await.unwrap(), vec![e.clone()]);
        assert_eq!(v.list(Some("https://example.com/other")).await.unwrap(), vec![e.clone()]);
        assert!(v.list(Some("https://www.example.com")).await.unwrap().is_empty());
        // The entry that crosses IPC has no password field at all.
        assert!(!serde_json::to_string(&e).unwrap().contains("hunter2"));
    }

    #[tokio::test]
    async fn suggestions_are_on_by_default_and_the_switch_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("passwords.sqlite");
        {
            let v = Vault::new(PasswordStore::open(&path).await.unwrap(), Arc::new(super::testing::MemorySecrets::default()));
            assert!(v.suggest_enabled().await.unwrap());
            v.set_suggest_enabled(false).await.unwrap();
            assert!(!v.suggest_enabled().await.unwrap());
        }
        // Reopened (the migration runs again and must keep the value).
        let v = Vault::new(PasswordStore::open(&path).await.unwrap(), Arc::new(super::testing::MemorySecrets::default()));
        assert!(!v.suggest_enabled().await.unwrap());
        v.set_suggest_enabled(true).await.unwrap();
        assert!(v.suggest_enabled().await.unwrap());
    }

    #[tokio::test]
    async fn a_version_1_database_gains_the_settings_table() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("passwords.sqlite");
        {
            let pool = sqlx::SqlitePool::connect_with(sqlx::sqlite::SqliteConnectOptions::new().filename(&path).create_if_missing(true)).await.unwrap();
            sqlx::raw_sql("CREATE TABLE passwords (id TEXT PRIMARY KEY NOT NULL, origin TEXT NOT NULL, username TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_used_at INTEGER, deleted_at INTEGER); CREATE TABLE never_save (origin TEXT PRIMARY KEY NOT NULL, created_at INTEGER NOT NULL); PRAGMA user_version = 1;")
                .execute(&pool)
                .await
                .unwrap();
            sqlx::raw_sql("INSERT INTO passwords (id, origin, username, created_at, updated_at, last_used_at, deleted_at) VALUES ('id-1', 'https://example.com', 'ana', 10, 20, 30, NULL); INSERT INTO never_save (origin, created_at) VALUES ('https://never.example', 40);")
                .execute(&pool)
                .await
                .unwrap();
            pool.close().await;
        }
        let store = PasswordStore::open(&path).await.unwrap();
        let version: i64 = sqlx::query_scalar("PRAGMA user_version").fetch_one(&store.pool_for_tests()).await.unwrap();
        assert_eq!(version, 2);
        let secrets = Arc::new(super::testing::MemorySecrets::default());
        let v = Vault::new(store, secrets);
        assert!(v.suggest_enabled().await.unwrap());
        // The v1 rows survive the migration untouched.
        assert_eq!(
            v.list(None).await.unwrap(),
            vec![PasswordEntry { id: "id-1".into(), origin: "https://example.com".into(), username: "ana".into(), created_at: 10, updated_at: 20, last_used_at: Some(30) }]
        );
        assert_eq!(v.never_list().await.unwrap(), vec!["https://never.example".to_owned()]);
        assert!(v.never_has("https://never.example").await.unwrap());
    }

    #[tokio::test]
    async fn add_is_an_upsert_on_origin_and_username() {
        let (v, secrets, _d) = vault().await;
        let a = v.add("https://example.com", "ana", pw("one")).await.unwrap();
        let b = v.add("https://example.com", "ana", pw("two")).await.unwrap();
        assert_eq!(a.id, b.id);
        assert_eq!(a.created_at, b.created_at);
        assert!(b.updated_at >= a.updated_at);
        assert_eq!(v.list(None).await.unwrap().len(), 1);
        assert_eq!(secrets.map.lock().unwrap().get(&a.id).map(String::as_str), Some("two"));
        let c = v.add("https://example.com", "bob", pw("three")).await.unwrap();
        assert_ne!(a.id, c.id);
        assert_eq!(v.list(None).await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn add_rejects_bad_input() {
        let (v, secrets, _d) = vault().await;
        assert!(matches!(v.add("http://example.com", "ana", pw("x")).await, Err(PasswordsError::BadOrigin)));
        assert!(matches!(v.add("https://example.com", "  ", pw("x")).await, Err(PasswordsError::Invalid(_))));
        assert!(matches!(v.add("https://example.com", "ana", pw("")).await, Err(PasswordsError::Invalid(_))));
        assert!(secrets.map.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn update_changes_username_and_password() {
        let (v, secrets, _d) = vault().await;
        let a = v.add("https://example.com", "ana", pw("one")).await.unwrap();
        let b = v.add("https://example.com", "bob", pw("two")).await.unwrap();
        let u = v.update(&a.id, Some("ana2"), Some(pw("uno"))).await.unwrap();
        assert_eq!(u.username, "ana2");
        assert_eq!(secrets.map.lock().unwrap().get(&a.id).map(String::as_str), Some("uno"));
        assert!(matches!(v.update(&a.id, Some("bob"), None).await, Err(PasswordsError::Conflict)));
        assert!(matches!(v.update("nope", Some("x"), None).await, Err(PasswordsError::NotFound)));
        // Password only: the username stays.
        let p = v.update(&b.id, None, Some(pw("dos"))).await.unwrap();
        assert_eq!(p.username, "bob");
        assert!(p.updated_at >= b.updated_at);
    }

    #[tokio::test]
    async fn delete_tombstones_and_removes_the_secret() {
        let (v, secrets, _d) = vault().await;
        let a = v.add("https://example.com", "ana", pw("one")).await.unwrap();
        v.delete(&a.id).await.unwrap();
        assert!(v.list(None).await.unwrap().is_empty());
        assert!(secrets.map.lock().unwrap().is_empty());
        assert!(matches!(v.secret(&a.id).await, Err(PasswordsError::NotFound)));
        // The row is kept as a tombstone with no origin or username in it.
        let rows = v.store().raw_rows().await;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, a.id);
        assert_eq!((rows[0].1.as_str(), rows[0].2.as_str()), ("", ""));
        assert!(rows[0].3.is_some());
        // Deleting again retries the keychain removal and succeeds; an unknown id does not.
        v.delete(&a.id).await.unwrap();
        assert!(matches!(v.delete("nope").await, Err(PasswordsError::NotFound)));
        // The (origin, username) pair is free again, with a new id.
        let again = v.add("https://example.com", "ana", pw("new")).await.unwrap();
        assert_ne!(again.id, a.id);
        assert_eq!(v.list(None).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_keychain_failure_leaves_no_row() {
        let (v, secrets, _d) = vault().await;
        secrets.fail_set.store(true, Ordering::SeqCst);
        assert!(matches!(v.add("https://example.com", "ana", pw("one")).await, Err(PasswordsError::Keychain(_))));
        assert!(v.list(None).await.unwrap().is_empty());
        assert!(v.store().raw_rows().await.is_empty());
    }

    #[tokio::test]
    async fn a_keychain_write_that_fails_part_way_leaves_nothing_behind() {
        let (v, secrets, _d) = vault().await;
        // New entry: the secret was written, then the call failed: it is removed.
        secrets.fail_set_after_write.store(true, Ordering::SeqCst);
        assert!(matches!(v.add("https://example.com", "ana", pw("one")).await, Err(PasswordsError::Keychain(_))));
        assert!(secrets.map.lock().unwrap().is_empty(), "the half-written secret must be removed");
        assert!(v.store().raw_rows().await.is_empty());
        // Existing entry: the previous value is restored, on add and on update.
        secrets.fail_set_after_write.store(false, Ordering::SeqCst);
        let a = v.add("https://example.com", "ana", pw("original")).await.unwrap();
        secrets.fail_set_after_write.store(true, Ordering::SeqCst);
        assert!(v.add("https://example.com", "ana", pw("replacement")).await.is_err());
        assert_eq!(secrets.map.lock().unwrap().get(&a.id).map(String::as_str), Some("original"));
        assert!(v.update(&a.id, None, Some(pw("replacement"))).await.is_err());
        assert_eq!(secrets.map.lock().unwrap().get(&a.id).map(String::as_str), Some("original"));
    }

    #[tokio::test]
    async fn a_failed_keychain_delete_changes_nothing_and_a_retry_finishes() {
        let (v, secrets, _d) = vault().await;
        let a = v.add("https://example.com", "ana", pw("one")).await.unwrap();
        secrets.fail_delete.store(true, Ordering::SeqCst);
        assert!(matches!(v.delete(&a.id).await, Err(PasswordsError::Keychain(_))));
        // Still listed, secret intact: the user can try again.
        assert_eq!(v.list(None).await.unwrap().len(), 1);
        assert!(secrets.map.lock().unwrap().contains_key(&a.id));
        secrets.fail_delete.store(false, Ordering::SeqCst);
        v.delete(&a.id).await.unwrap();
        assert!(v.list(None).await.unwrap().is_empty());
        assert!(secrets.map.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn deleting_a_tombstone_sweeps_a_stray_secret() {
        let (v, secrets, _d) = vault().await;
        let a = v.add("https://example.com", "ana", pw("one")).await.unwrap();
        v.delete(&a.id).await.unwrap();
        // A stray item (say, from an older run that tombstoned first and crashed).
        secrets.map.lock().unwrap().insert(a.id.clone(), "stray".into());
        v.delete(&a.id).await.unwrap();
        assert!(secrets.map.lock().unwrap().is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_concurrent_save_of_the_same_pair_is_retried_as_an_update() {
        let (v, secrets, _d) = vault().await;
        // While our add is inside the keychain write (after it looked for an
        // existing entry), another save of the same pair lands.
        let pool = v.store().pool_for_tests();
        let rival = "rival-id";
        *secrets.on_set.lock().unwrap() = Some(Box::new(move || {
            let pool = pool.clone();
            let _ = tokio::runtime::Handle::current().block_on(async move {
                sqlx::query("INSERT OR IGNORE INTO passwords (id, origin, username, created_at, updated_at) VALUES (?1, 'https://example.com', 'ana', 1, 1)")
                    .bind(rival)
                    .execute(&pool)
                    .await
            });
        }));
        let e = v.add("https://example.com", "ana", pw("mine")).await.unwrap();
        assert_eq!(e.id, rival, "the retry updated the rival's row instead of failing");
        assert_eq!(v.list(None).await.unwrap().len(), 1);
        assert_eq!(secrets.map.lock().unwrap().get(rival).map(String::as_str), Some("mine"));
        assert_eq!(secrets.map.lock().unwrap().len(), 1, "no secret is left under the id that lost");
    }

    #[tokio::test]
    async fn a_sqlite_failure_removes_the_new_keychain_item() {
        let (v, secrets, _d) = vault().await;
        // Break the table so the insert fails after the keychain write.
        sqlx::query("DROP TABLE passwords").execute(&v.store().pool_for_tests()).await.unwrap();
        assert!(v.add("https://example.com", "ana", pw("one")).await.is_err());
        assert!(secrets.map.lock().unwrap().is_empty(), "the keychain item must be removed");
    }

    /// The real OS keychain round trip (run by hand: `cargo test -p astral-desktop
    /// keychain_round_trip -- --ignored`). Uses a random id and removes it.
    #[test]
    #[ignore = "touches the OS keychain"]
    fn keychain_round_trip() {
        let k = Keychain;
        let id = format!("e2e-{}", uuid::Uuid::new_v4());
        k.set(&id, "round-trip-fake").unwrap();
        assert_eq!(k.get(&id).unwrap().as_deref().map(String::as_str), Some("round-trip-fake"));
        k.delete(&id).unwrap();
        assert!(k.get(&id).unwrap().is_none());
    }

    #[tokio::test]
    async fn compare_reports_identical_and_changed() {
        let (v, _s, _d) = vault().await;
        v.add("https://example.com", "ana", pw("one")).await.unwrap();
        assert_eq!(v.compare("https://example.com", "ana", "one").await.unwrap(), (true, true));
        assert_eq!(v.compare("https://example.com", "ana", "other").await.unwrap(), (true, false));
        assert_eq!(v.compare("https://example.com", "bob", "one").await.unwrap(), (false, false));
    }

    #[tokio::test]
    async fn mark_used_sets_last_used_at() {
        let (v, _s, _d) = vault().await;
        let a = v.add("https://example.com", "ana", pw("one")).await.unwrap();
        v.mark_used(&a.id).await.unwrap();
        assert!(v.list(None).await.unwrap()[0].last_used_at.is_some());
    }

    #[tokio::test]
    async fn never_list_round_trip() {
        let (v, _s, _d) = vault().await;
        v.never_add("https://bank.example/login").await.unwrap();
        v.never_add("https://bank.example").await.unwrap();
        assert_eq!(v.never_list().await.unwrap(), vec!["https://bank.example".to_owned()]);
        assert!(v.never_has("https://bank.example").await.unwrap());
        assert!(matches!(v.never_add("http://bank.example").await, Err(PasswordsError::BadOrigin)));
        v.never_remove("https://bank.example/anything").await.unwrap();
        assert!(v.never_list().await.unwrap().is_empty());
    }
}
