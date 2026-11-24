//! `passwords.sqlite`: the metadata of every saved login, tombstones, and the
//! "never save for this site" list. Secrets are not here (the OS keychain
//! holds them, see [`super::vault`]).
//!
//! The shape is ready for a future end-to-end-encrypted sync service: stable
//! UUID ids, `updated_at` on every change, and a `deleted_at` tombstone
//! instead of a `DELETE`. A tombstone keeps only the id and the times: its
//! origin and username are blanked, so a deleted login leaves no trace of
//! where it was. (No sync code exists yet; tombstones are kept until it does.)

use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteRow};
use sqlx::{Row, SqlitePool};

use super::{PasswordEntry, PasswordsError, Result};

const COLUMNS: &str = "id, origin, username, created_at, updated_at, last_used_at";

const SCHEMA_V1: &str = "
CREATE TABLE IF NOT EXISTS passwords (
    id           TEXT PRIMARY KEY NOT NULL,
    origin       TEXT NOT NULL,
    username     TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    last_used_at INTEGER,
    deleted_at   INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS passwords_live_unique
    ON passwords (origin, username) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS passwords_by_updated ON passwords (updated_at);
CREATE TABLE IF NOT EXISTS never_save (
    origin     TEXT PRIMARY KEY NOT NULL,
    created_at INTEGER NOT NULL
);
PRAGMA user_version = 1;
";

/// v2: small key/value settings of the manager (`suggest`, #116).
const SCHEMA_V2: &str = "
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
);
PRAGMA user_version = 2;
";

fn storage(e: &sqlx::Error) -> PasswordsError {
    // Bound values are not part of a sqlx error's Display, and none of them
    // is a secret anyway.
    tracing::warn!(error = %e, "passwords: storage error");
    PasswordsError::Storage
}

fn unique_or_storage(e: &sqlx::Error) -> PasswordsError {
    if e.as_database_error().is_some_and(|d| d.is_unique_violation()) {
        PasswordsError::Conflict
    } else {
        storage(e)
    }
}

fn entry(row: &SqliteRow) -> PasswordEntry {
    PasswordEntry {
        id: row.get("id"),
        origin: row.get("origin"),
        username: row.get("username"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
        last_used_at: row.get("last_used_at"),
    }
}

/// The metadata database.
pub struct PasswordStore {
    pool: SqlitePool,
}

impl PasswordStore {
    /// Open (or create) the database at `path` and migrate it.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| {
                tracing::warn!(error = %e, "passwords: cannot create the data directory");
                PasswordsError::Storage
            })?;
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
        // One connection: every write is a short statement, and a single
        // writer means no SQLITE_BUSY between our own commands.
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(options).await.map_err(|e| storage(&e))?;
        let version: i64 = sqlx::query_scalar("PRAGMA user_version").fetch_one(&pool).await.map_err(|e| storage(&e))?;
        if version < 1 {
            sqlx::raw_sql(SCHEMA_V1).execute(&pool).await.map_err(|e| storage(&e))?;
        }
        if version < 2 {
            sqlx::raw_sql(SCHEMA_V2).execute(&pool).await.map_err(|e| storage(&e))?;
        }
        Ok(Self { pool })
    }

    /// Live entries, optionally of one origin, ordered by origin then username.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn list(&self, origin: Option<&str>) -> Result<Vec<PasswordEntry>> {
        let rows = match origin {
            Some(o) => {
                sqlx::query(&format!("SELECT {COLUMNS} FROM passwords WHERE deleted_at IS NULL AND origin = ?1 ORDER BY username"))
                    .bind(o)
                    .fetch_all(&self.pool)
                    .await
            }
            None => {
                sqlx::query(&format!("SELECT {COLUMNS} FROM passwords WHERE deleted_at IS NULL ORDER BY origin, username"))
                    .fetch_all(&self.pool)
                    .await
            }
        }
        .map_err(|e| storage(&e))?;
        Ok(rows.iter().map(entry).collect())
    }

    /// A live entry by id.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn get(&self, id: &str) -> Result<Option<PasswordEntry>> {
        let row = sqlx::query(&format!("SELECT {COLUMNS} FROM passwords WHERE id = ?1 AND deleted_at IS NULL"))
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage(&e))?;
        Ok(row.as_ref().map(entry))
    }

    /// Whether a row with this id exists at all, tombstone or not.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn exists_any(&self, id: &str) -> Result<bool> {
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM passwords WHERE id = ?1")
            .bind(id)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| storage(&e))?;
        Ok(n > 0)
    }

    /// The live entry for `(origin, username)`.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn find(&self, origin: &str, username: &str) -> Result<Option<PasswordEntry>> {
        let row = sqlx::query(&format!("SELECT {COLUMNS} FROM passwords WHERE origin = ?1 AND username = ?2 AND deleted_at IS NULL"))
            .bind(origin)
            .bind(username)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage(&e))?;
        Ok(row.as_ref().map(entry))
    }

    /// Insert a new live entry.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Conflict`] when `(origin, username)` is already live,
    /// else [`PasswordsError::Storage`].
    pub async fn insert(&self, e: &PasswordEntry) -> Result<()> {
        sqlx::query("INSERT INTO passwords (id, origin, username, created_at, updated_at, last_used_at) VALUES (?1, ?2, ?3, ?4, ?5, NULL)")
            .bind(&e.id)
            .bind(&e.origin)
            .bind(&e.username)
            .bind(e.created_at)
            .bind(e.updated_at)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|err| unique_or_storage(&err))
    }

    /// Stamp a live entry as changed, optionally renaming its user.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::NotFound`], [`PasswordsError::Conflict`] or
    /// [`PasswordsError::Storage`].
    pub async fn touch(&self, id: &str, username: Option<&str>, now: i64) -> Result<PasswordEntry> {
        let done = sqlx::query("UPDATE passwords SET username = COALESCE(?2, username), updated_at = ?3 WHERE id = ?1 AND deleted_at IS NULL")
            .bind(id)
            .bind(username)
            .bind(now)
            .execute(&self.pool)
            .await
            .map_err(|err| unique_or_storage(&err))?;
        if done.rows_affected() == 0 {
            return Err(PasswordsError::NotFound);
        }
        self.get(id).await?.ok_or(PasswordsError::NotFound)
    }

    /// Record that an entry was just used to fill a page.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn mark_used(&self, id: &str, now: i64) -> Result<()> {
        sqlx::query("UPDATE passwords SET last_used_at = ?2 WHERE id = ?1 AND deleted_at IS NULL")
            .bind(id)
            .bind(now)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| storage(&e))
    }

    /// Turn a live entry into a tombstone: origin and username are blanked,
    /// `deleted_at` and `updated_at` set. Returns whether a live row existed.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn tombstone(&self, id: &str, now: i64) -> Result<bool> {
        sqlx::query("UPDATE passwords SET origin = '', username = '', deleted_at = ?2, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NULL")
            .bind(id)
            .bind(now)
            .execute(&self.pool)
            .await
            .map(|d| d.rows_affected() > 0)
            .map_err(|e| storage(&e))
    }

    // ── never save ──────────────────────────────────────────────────────────

    /// Add an origin to the "never save" list.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn never_add(&self, origin: &str, now: i64) -> Result<()> {
        sqlx::query("INSERT INTO never_save (origin, created_at) VALUES (?1, ?2) ON CONFLICT(origin) DO NOTHING")
            .bind(origin)
            .bind(now)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| storage(&e))
    }

    /// The "never save" origins, oldest first.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn never_list(&self) -> Result<Vec<String>> {
        sqlx::query_scalar("SELECT origin FROM never_save ORDER BY created_at, origin")
            .fetch_all(&self.pool)
            .await
            .map_err(|e| storage(&e))
    }

    /// Whether `origin` is on the list.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn never_has(&self, origin: &str) -> Result<bool> {
        let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM never_save WHERE origin = ?1")
            .bind(origin)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| storage(&e))?;
        Ok(n > 0)
    }

    /// Take an origin off the list.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn never_remove(&self, origin: &str) -> Result<()> {
        sqlx::query("DELETE FROM never_save WHERE origin = ?1")
            .bind(origin)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| storage(&e))
    }

    // ── settings ────────────────────────────────────────────────────────────

    /// A setting's stored value, `None` when it was never set.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn setting(&self, key: &str) -> Result<Option<String>> {
        sqlx::query_scalar("SELECT value FROM settings WHERE key = ?1")
            .bind(key)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| storage(&e))
    }

    /// Store a setting.
    ///
    /// # Errors
    ///
    /// [`PasswordsError::Storage`].
    pub async fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        sqlx::query("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(key)
            .bind(value)
            .execute(&self.pool)
            .await
            .map(|_| ())
            .map_err(|e| storage(&e))
    }

    #[cfg(test)]
    pub fn pool_for_tests(&self) -> SqlitePool {
        self.pool.clone()
    }

    /// Every row including tombstones, for the sync-readiness test.
    #[cfg(test)]
    pub async fn raw_rows(&self) -> Vec<(String, String, String, Option<i64>)> {
        sqlx::query("SELECT id, origin, username, deleted_at FROM passwords ORDER BY created_at, id")
            .fetch_all(&self.pool)
            .await
            .unwrap()
            .iter()
            .map(|r| (r.get("id"), r.get("origin"), r.get("username"), r.get("deleted_at")))
            .collect()
    }
}
