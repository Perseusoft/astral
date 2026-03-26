//! Sync manager that reconciles server data with the local cache.
//!
//! When the network is available, data is fetched from the sentinel server
//! and written to the cache. When offline, the most recent cached copy is
//! returned instead.

use crate::sentinel::cache::SentinelCache;
use crate::sentinel::client::{SentinelClient, SentinelError};
use crate::sentinel::types::{AstralProfile, ConnectorEntry, SyncResult, SyncSource};

/// Errors that can occur during synchronization.
#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    /// An error from the HTTP client.
    #[error("Client error: {0}")]
    ClientError(#[from] SentinelError),

    /// An error from the local cache.
    #[error("Cache error: {0}")]
    CacheError(#[from] crate::sentinel::cache::CacheError),
}

/// Result alias for the sync module.
pub type Result<T> = std::result::Result<T, SyncError>;

/// Orchestrates data synchronization between the sentinel server and the
/// local SQLite cache.
pub struct SyncManager {
    client: SentinelClient,
    cache: SentinelCache,
}

impl SyncManager {
    /// Create a new sync manager from an existing client and cache.
    pub async fn new(client: SentinelClient, cache: SentinelCache) -> Self {
        Self { client, cache }
    }

    /// Perform a full sync: fetch every resource from the server and update
    /// the local cache.
    pub async fn full_sync(&mut self) -> Result<SyncResult> {
        let mut result = SyncResult {
            source: SyncSource::Server,
            profile_updated: false,
            connectors_updated: false,
            components_updated: false,
        };

        // Profile
        match self.client.get_profile().await {
            Ok(profile) => {
                self.cache.save_profile(&profile).await?;
                result.profile_updated = true;
            }
            Err(e) => return Err(SyncError::ClientError(e)),
        }

        // Connectors
        match self.client.get_connectors().await {
            Ok(connectors) => {
                self.cache.save_connectors(&connectors).await?;
                result.connectors_updated = true;
            }
            Err(e) => return Err(SyncError::ClientError(e)),
        }

        // Components
        match self.client.get_components().await {
            Ok(components) => {
                self.cache.save_components(&components).await?;
                result.components_updated = true;
            }
            Err(e) => return Err(SyncError::ClientError(e)),
        }

        // Record sync timestamp.
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        self.cache.set_last_sync(now).await?;

        Ok(result)
    }

    /// Try to sync with the server; fall back to cached data on network failure.
    ///
    /// Returns a [`SyncResult`] indicating which data was refreshed and
    /// whether it came from the server or cache.
    pub async fn try_sync(&mut self) -> Result<SyncResult> {
        match self.full_sync().await {
            Ok(result) => Ok(result),
            Err(SyncError::ClientError(SentinelError::HttpError(_))) => {
                // Network failure — serve from cache.
                Ok(SyncResult {
                    source: SyncSource::Cache,
                    profile_updated: false,
                    connectors_updated: false,
                    components_updated: false,
                })
            }
            Err(other) => Err(other),
        }
    }

    /// Get the user profile, preferring the cache and refreshing from the
    /// server in the background when possible.
    ///
    /// If the cache is empty the server is queried directly.
    pub async fn get_profile(&self) -> Result<AstralProfile> {
        // Try cache first.
        if let Some(cached) = self.cache.load_profile().await? {
            return Ok(cached);
        }

        // Cache miss — hit the server.
        let profile = self.client.get_profile().await?;
        self.cache.save_profile(&profile).await?;
        Ok(profile)
    }

    /// Get connectors, preferring the cache and refreshing from the server
    /// when the cache is empty.
    pub async fn get_connectors(&self) -> Result<Vec<ConnectorEntry>> {
        let cached = self.cache.load_connectors().await?;
        if !cached.is_empty() {
            return Ok(cached);
        }

        // Cache miss.
        let connectors = self.client.get_connectors().await?;
        self.cache.save_connectors(&connectors).await?;
        Ok(connectors)
    }
}
