//! SQLite offline cache for sentinel data.
//!
//! Stores a local copy of the user profile, connectors, component configs,
//! and sync metadata so the app can function without network access.

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use std::str::FromStr;

use crate::sentinel::types::{AstralProfile, ConnectorEntry};

/// Errors that can occur within the cache layer.
#[derive(Debug, thiserror::Error)]
pub enum CacheError {
    /// A SQLx database error.
    #[error("Database error: {0}")]
    DbError(#[from] sqlx::Error),

    /// JSON serialization or deserialization failed.
    #[error("JSON error: {0}")]
    JsonError(#[from] serde_json::Error),
}

/// Result alias for the cache module.
pub type Result<T> = std::result::Result<T, CacheError>;

/// Local SQLite cache for sentinel data.
pub struct SentinelCache {
    pool: SqlitePool,
}

impl SentinelCache {
    /// Open (or create) the SQLite database at `db_path` and initialize tables.
    pub async fn new(db_path: &str) -> Result<Self> {
        let options = SqliteConnectOptions::from_str(db_path)
            .unwrap_or_else(|_| {
                SqliteConnectOptions::new().filename(db_path)
            })
            .create_if_missing(true);

        let pool = SqlitePoolOptions::new()
            .max_connections(2)
            .connect_with(options)
            .await?;

        let cache = Self { pool };
        cache.init_tables().await?;
        Ok(cache)
    }

    /// Create the required tables if they do not already exist.
    pub async fn init_tables(&self) -> Result<()> {
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS cached_profile (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE TABLE IF NOT EXISTS cached_connectors (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE TABLE IF NOT EXISTS cached_components (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE TABLE IF NOT EXISTS cached_agents (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                data TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        )
        .execute(&self.pool)
        .await?;

        sqlx::query(
            "CREATE TABLE IF NOT EXISTS cache_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT (unixepoch())
            )",
        )
        .execute(&self.pool)
        .await?;

        Ok(())
    }

    // -- Profile ------------------------------------------------------------

    /// Persist a profile snapshot to the local cache.
    pub async fn save_profile(&self, profile: &AstralProfile) -> Result<()> {
        let json = serde_json::to_string(profile)?;
        sqlx::query(
            "INSERT INTO cached_profile (id, data, updated_at) VALUES (1, ?1, unixepoch())
             ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        )
        .bind(&json)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Load the cached profile, if any.
    pub async fn load_profile(&self) -> Result<Option<AstralProfile>> {
        let row = sqlx::query("SELECT data FROM cached_profile WHERE id = 1")
            .fetch_optional(&self.pool)
            .await?;

        match row {
            Some(r) => {
                let json: String = r.get("data");
                let profile: AstralProfile = serde_json::from_str(&json)?;
                Ok(Some(profile))
            }
            None => Ok(None),
        }
    }

    // -- Connectors ---------------------------------------------------------

    /// Persist a connectors snapshot to the local cache.
    pub async fn save_connectors(&self, connectors: &[ConnectorEntry]) -> Result<()> {
        let json = serde_json::to_string(connectors)?;
        sqlx::query(
            "INSERT INTO cached_connectors (id, data, updated_at) VALUES (1, ?1, unixepoch())
             ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        )
        .bind(&json)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Load cached connectors.
    pub async fn load_connectors(&self) -> Result<Vec<ConnectorEntry>> {
        let row = sqlx::query("SELECT data FROM cached_connectors WHERE id = 1")
            .fetch_optional(&self.pool)
            .await?;

        match row {
            Some(r) => {
                let json: String = r.get("data");
                let connectors: Vec<ConnectorEntry> = serde_json::from_str(&json)?;
                Ok(connectors)
            }
            None => Ok(Vec::new()),
        }
    }

    // -- Components ---------------------------------------------------------

    /// Persist component configurations to the local cache.
    pub async fn save_components(&self, configs: &[serde_json::Value]) -> Result<()> {
        let json = serde_json::to_string(configs)?;
        sqlx::query(
            "INSERT INTO cached_components (id, data, updated_at) VALUES (1, ?1, unixepoch())
             ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
        )
        .bind(&json)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Load cached component configurations.
    pub async fn load_components(&self) -> Result<Vec<serde_json::Value>> {
        let row = sqlx::query("SELECT data FROM cached_components WHERE id = 1")
            .fetch_optional(&self.pool)
            .await?;

        match row {
            Some(r) => {
                let json: String = r.get("data");
                let configs: Vec<serde_json::Value> = serde_json::from_str(&json)?;
                Ok(configs)
            }
            None => Ok(Vec::new()),
        }
    }

    // -- Sync metadata ------------------------------------------------------

    /// Record the timestamp of the last successful sync.
    pub async fn set_last_sync(&self, timestamp: i64) -> Result<()> {
        sqlx::query(
            "INSERT INTO cache_meta (key, value, updated_at) VALUES ('last_sync', ?1, unixepoch())
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        )
        .bind(timestamp.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Read the timestamp of the last successful sync, if any.
    pub async fn get_last_sync(&self) -> Result<Option<i64>> {
        let row = sqlx::query("SELECT value FROM cache_meta WHERE key = 'last_sync'")
            .fetch_optional(&self.pool)
            .await?;

        match row {
            Some(r) => {
                let val: String = r.get("value");
                Ok(val.parse::<i64>().ok())
            }
            None => Ok(None),
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sentinel::types::*;

    /// Helper to create an in-memory cache for testing.
    async fn test_cache() -> SentinelCache {
        SentinelCache::new(":memory:").await.expect("cache init")
    }

    /// Helper to build a minimal test profile.
    fn test_profile() -> AstralProfile {
        AstralProfile {
            base: ProfileBase {
                user_id: "user-001".into(),
                display_name: "Test User".into(),
                locale: "en-US".into(),
                avatar_seed: "abc".into(),
                created_at: 1700000000,
                updated_at: 1700000000,
            },
            ext: ProfileExtensions {
                voice: None,
                connectors: None,
                components: None,
                agents: None,
                shortcuts: None,
                input_layer: None,
            },
            ai_hints: AiHints {
                persona: "Helpful".into(),
                key_concepts: vec![],
                user_goals: vec![],
            },
        }
    }

    #[tokio::test]
    async fn profile_roundtrip() {
        let cache = test_cache().await;
        let profile = test_profile();

        cache.save_profile(&profile).await.unwrap();
        let loaded = cache.load_profile().await.unwrap();

        assert!(loaded.is_some());
        let loaded = loaded.unwrap();
        assert_eq!(loaded.base.user_id, "user-001");
        assert_eq!(loaded.base.display_name, "Test User");
    }

    #[tokio::test]
    async fn load_profile_when_empty() {
        let cache = test_cache().await;
        let loaded = cache.load_profile().await.unwrap();
        assert!(loaded.is_none());
    }

    #[tokio::test]
    async fn connectors_roundtrip() {
        let cache = test_cache().await;
        let connectors = vec![ConnectorEntry {
            service_id: "nova".into(),
            service_name: "Nova".into(),
            uadp_endpoint: "uadp://nova.local".into(),
            encrypted_token: "enc".into(),
            token_iv: "iv".into(),
            scopes: vec!["feed:read".into()],
            connected_at: 1700000000,
            expires_at: None,
        }];

        cache.save_connectors(&connectors).await.unwrap();
        let loaded = cache.load_connectors().await.unwrap();

        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].service_id, "nova");
    }

    #[tokio::test]
    async fn components_roundtrip() {
        let cache = test_cache().await;
        let configs = vec![serde_json::json!({"type": "feed", "visible": true})];

        cache.save_components(&configs).await.unwrap();
        let loaded = cache.load_components().await.unwrap();

        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0]["type"], "feed");
    }

    #[tokio::test]
    async fn last_sync_roundtrip() {
        let cache = test_cache().await;

        assert!(cache.get_last_sync().await.unwrap().is_none());

        cache.set_last_sync(1700000000).await.unwrap();
        let ts = cache.get_last_sync().await.unwrap();
        assert_eq!(ts, Some(1700000000));

        // Overwrite.
        cache.set_last_sync(1700001000).await.unwrap();
        let ts = cache.get_last_sync().await.unwrap();
        assert_eq!(ts, Some(1700001000));
    }

    #[tokio::test]
    async fn save_profile_overwrites() {
        let cache = test_cache().await;
        let mut profile = test_profile();

        cache.save_profile(&profile).await.unwrap();
        profile.base.display_name = "Updated".into();
        cache.save_profile(&profile).await.unwrap();

        let loaded = cache.load_profile().await.unwrap().unwrap();
        assert_eq!(loaded.base.display_name, "Updated");
    }
}
