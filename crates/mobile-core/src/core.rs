//! The handle the apps hold: UADP, pages, and secrets.
//!
//! # The surface, and why it is this small
//!
//! An FFI boundary is a contract that two app binaries in two app stores will
//! depend on, so every function here had to earn its place. What the iOS and
//! Android apps actually need to do is: ask a service for data, read a page
//! that never heard of UADP, and keep a key. That is three things, and this is
//! three things plus the manifest the agent needs to plan with.
//!
//! What is deliberately **not** here:
//!
//!   * **No scraping-adapter fallback.** `UadpClient` falls back to the YAML
//!     adapters in `adapters/` for services with no manifest. On a phone the
//!     better answer for a non-UADP page is `prism`, which needs no per-site
//!     rule and marks what it produces. So [`AstralCore::fetch_uadp`] refuses a
//!     non-native service by name and points at [`AstralCore::read_page`],
//!     rather than silently returning something of a different provenance under
//!     the same type.
//!   * **No secret read.** See [`crate::vault`].
//!   * **No panel placement.** `panel-layout.ts` also has `placeOne`, which
//!     searches for a free slot for a dragged panel. Neither phone app has
//!     free-floating draggable panels, and a Rust function returning rects for
//!     a scrolling list would be fighting `LazyVGrid` and `LazyVerticalGrid`
//!     for the job they are good at. [`crate::layout::plan`] answers the part
//!     that is a *decision* — how many columns, how wide, where the hinge is —
//!     and stops there.
//!   * **No conversation state, no agent loop.** That lives in
//!     `packages/astral-gateway` and reaches the phones over HTTP like it
//!     reaches the desktop.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::Value;
use uadp_client::browse::accept_language;
use uadp_client::{Manifest, Url};

use crate::error::CoreError;
use crate::refract::{refract_str, RefractedObject};
use crate::transport::{body_text, Fetcher, HttpHeader, HttpTransport};
use crate::vault::{check_key, check_scope, check_value, SecretVault};

/// What a service's manifest says, as the agent needs it to plan.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ServiceInfo {
    pub service_name: String,
    pub domain: String,
    pub uadp_version: String,
    /// `false` for a service with no native UADP support.
    /// [`AstralCore::fetch_uadp`] will refuse it; [`AstralCore::read_page`] is
    /// the way in.
    pub native_uadp: bool,
    pub actions: Vec<ActionInfo>,
    /// Languages the service declares it can serve (§19.3). Empty means it
    /// declared none — which is "unanswerable from the manifest", not "English
    /// only", and a UI must not tell the user a language is unsupported on a
    /// manifest's silence.
    pub content_languages: Vec<String>,
    pub default_language: Option<String>,
}

/// One action a service declares.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ActionInfo {
    pub name: String,
    pub method: String,
    pub scopes: Vec<String>,
    /// Written for an agent to read. This is the tool description the planner
    /// gets, so it is carried across verbatim.
    pub description: Option<String>,
}

/// A UADP answer.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UadpAnswer {
    pub uadp_type: String,
    /// One UADP+JSON object per item, each as its own string.
    ///
    /// Per item rather than one document, so a platform decoder that chokes on
    /// item 40 still has items 1–39 — a service extending `ext.*` with
    /// something new (`UADP_Flexibility.md` §5) must degrade one card, not the
    /// whole answer.
    pub items_json: Vec<String>,
    pub next_cursor: Option<String>,
    /// The language the service says the content is in: `Content-Language` if it
    /// sent one, else the body's own `lang`.
    pub served_language: Option<String>,
}

/// Everything the apps call.
#[derive(uniffi::Object)]
pub struct AstralCore {
    fetcher: Fetcher,
    vault: Arc<dyn SecretVault>,
    /// Manifests, by domain. A plain `std::sync::Mutex` and not an async one:
    /// the lock is taken, the map is read or written, the lock is dropped, and
    /// nothing is awaited in between — so there is no runtime here to need an
    /// async-aware lock, which is the point of having no runtime.
    manifests: Mutex<HashMap<String, Manifest>>,
    /// The user's content-language preference, as the app's settings hold it.
    language: Option<String>,
}

#[uniffi::export]
impl AstralCore {
    /// Build the core over the platform's HTTP client and secret store.
    ///
    /// Both are foreign traits because both are things the OS does better than
    /// a bundled Rust library — see [`crate::transport`] and [`crate::vault`]
    /// for the arguments. `language` is the user's BCP 47 tag (`es`, `pt-BR`),
    /// or `None` to negotiate nothing.
    #[uniffi::constructor]
    pub fn new(
        transport: Arc<dyn HttpTransport>,
        vault: Arc<dyn SecretVault>,
        language: Option<String>,
    ) -> Arc<Self> {
        Arc::new(AstralCore {
            fetcher: Fetcher::new(transport),
            vault,
            manifests: Mutex::new(HashMap::new()),
            language,
        })
    }

    /// Read `/.well-known/uadp.json` and report what the service can do.
    ///
    /// Cached per domain for the life of the core. A manifest is a contract, so
    /// it is fetched with no `Accept-Language` (§19.4) — two translations of one
    /// contract could disagree about an endpoint or a required scope.
    ///
    /// # Errors
    ///
    /// [`CoreError::InvalidInput`] when `service` is not a domain,
    /// [`CoreError::Transport`] when the well-known URL cannot be reached, and
    /// [`CoreError::Protocol`] when what comes back is not a manifest.
    pub async fn service_info(&self, service: String) -> Result<ServiceInfo, CoreError> {
        let manifest = self.manifest(&service).await?;
        Ok(ServiceInfo {
            service_name: manifest.service_name.clone(),
            domain: manifest.domain.clone(),
            uadp_version: manifest.uadp_version.clone(),
            native_uadp: manifest.is_native_uadp(),
            actions: manifest
                .actions
                .iter()
                .map(|a| ActionInfo {
                    name: a.name.clone(),
                    method: a.method.clone(),
                    scopes: a.scopes.clone(),
                    description: a.description.clone(),
                })
                .collect(),
            content_languages: manifest
                .declared_languages()
                .unwrap_or_default()
                .iter()
                .map(|t| t.as_str().to_string())
                .collect(),
            default_language: manifest
                .default_language()
                .map(|t| t.as_str().to_string()),
        })
    }

    /// Run a UADP action against a service.
    ///
    /// `params_json` is a JSON object, as a string. The endpoint is resolved
    /// through [`Manifest::endpoint_for_action`], which checks it lands on the
    /// service's own origin — a manifest that names somewhere else is broken or
    /// hostile, and the request that would carry the user's token is not made.
    ///
    /// # Errors
    ///
    /// [`CoreError::Protocol`] when the service declares no such action or no
    /// native UADP support, [`CoreError::Refused`] when the manifest points off
    /// its own origin, [`CoreError::Transport`] when the request fails, and
    /// [`CoreError::InvalidInput`] when `params_json` is not a JSON object.
    pub async fn fetch_uadp(
        &self,
        service: String,
        action: String,
        params_json: String,
    ) -> Result<UadpAnswer, CoreError> {
        let params: Value = serde_json::from_str(&params_json)
            .map_err(|e| CoreError::invalid(format!("params are not JSON: {e}")))?;
        if !params.is_object() {
            return Err(CoreError::invalid("params must be a JSON object"));
        }

        let manifest = self.manifest(&service).await?;
        if !manifest.is_native_uadp() {
            return Err(CoreError::protocol(format!(
                "{service} publishes no native UADP; read its pages with read_page instead"
            )));
        }
        let endpoint = manifest.endpoint_for_action(&action).map_err(|e| match e {
            uadp_client::manifest::ManifestError::Endpoint(_) => CoreError::refused(e.to_string()),
            other => CoreError::protocol(other.to_string()),
        })?;

        let mut headers = Vec::new();
        // The bearer is read here, inside Rust, at the moment the request is
        // built — so it never becomes a value on the platform side that
        // something could log, screenshot or send to an analytics SDK.
        if let Some(token) = self.vault.get("uadp".to_string(), service.clone())? {
            headers.push(HttpHeader {
                name: "Authorization".to_string(),
                value: format!("UADP {token}"),
            });
        }
        // Content *is* negotiated (§19.2), unlike the manifest.
        if let Some(language) = self.accept_language_for(&manifest) {
            headers.push(HttpHeader {
                name: "Accept-Language".to_string(),
                value: language,
            });
        }

        let body = serde_json::to_vec(&params)
            .map_err(|e| CoreError::invalid(format!("params are not serializable: {e}")))?;
        let response = self
            .fetcher
            .post_json(endpoint.as_str(), body, headers)
            .await?;
        let content_language = response.header("content-language").map(str::to_owned);
        let text = body_text(&response)?;
        answer(&text, content_language)
    }

    /// Fetch a page and derive a marked UADP object from it.
    ///
    /// The operation a phone needs most: point Astral at any URL and get
    /// something typed back. The fetch carries the shared browser fingerprint
    /// and the shared destination policy; the refraction runs on the device, so
    /// the page never leaves it and no model is involved.
    ///
    /// Returns an opaque handle whose fields can only be read together with the
    /// provenance mark — see [`crate::refract`].
    ///
    /// # Errors
    ///
    /// [`CoreError::Refused`] when the destination policy says no or the body
    /// exceeds the cap, [`CoreError::Transport`] when the fetch fails, and
    /// [`CoreError::Protocol`] when the body is not UTF-8.
    pub async fn read_page(&self, url: String) -> Result<Arc<RefractedObject>, CoreError> {
        let language = accept_language(self.language.as_deref());
        let response = self.fetcher.get_page(&url, &language).await?;
        // The *final* URL, not the one asked for: a page that redirected is the
        // page we actually read, and `derived.from` has to say where the bytes
        // came from. The transport contract requires it to be reported, and
        // `Fetcher` has already refused a response that did not.
        let html = body_text(&response)?;
        refract_str(&html_source(&response.final_url)?, &html, now())
    }

    /// Store a secret. Validated, then handed to the platform store.
    ///
    /// Scope must be one of [`crate::vault::ALLOWED_SCOPES`]; the key must be a
    /// plain identifier. There is no matching read — see [`crate::vault`].
    ///
    /// # Errors
    ///
    /// [`CoreError::InvalidInput`] for a scope outside the allow-list, a key
    /// name carrying structure, or an empty or oversized value;
    /// [`CoreError::Vault`] when the platform store refuses.
    pub fn set_secret(&self, scope: String, key: String, value: String) -> Result<(), CoreError> {
        check_scope(&scope)?;
        check_key(&key)?;
        check_value(&value)?;
        self.vault.set(scope, key, value)
    }

    /// Remove a secret. Removing one that is not there is success.
    ///
    /// # Errors
    ///
    /// As [`AstralCore::set_secret`].
    pub fn delete_secret(&self, scope: String, key: String) -> Result<(), CoreError> {
        check_scope(&scope)?;
        check_key(&key)?;
        self.vault.delete(scope, key)
    }

    /// Whether a secret is configured, without revealing it.
    ///
    /// Enough for a settings screen to show "Groq — configured" and a
    /// "Replace key" button, and no more.
    ///
    /// # Errors
    ///
    /// As [`AstralCore::set_secret`]. A locked device is a
    /// [`CoreError::Vault`], distinct from the `false` that means "no key
    /// configured" — the first wants an error, the second wants a setup prompt.
    pub fn has_secret(&self, scope: String, key: String) -> Result<bool, CoreError> {
        check_scope(&scope)?;
        check_key(&key)?;
        Ok(self.vault.get(scope, key)?.is_some())
    }
}

impl AstralCore {
    async fn manifest(&self, service: &str) -> Result<Manifest, CoreError> {
        if let Some(cached) = self
            .manifests
            .lock()
            .map_err(|_| CoreError::protocol("manifest cache poisoned"))?
            .get(service)
        {
            return Ok(cached.clone());
        }

        // Built by the URL parser, never by concatenation: `service` comes from
        // the app and ends up as a host.
        let url = Url::parse(&format!("https://{service}/.well-known/uadp.json"))
            .map_err(|e| CoreError::invalid(format!("not a service domain: {e}")))?;
        let response = self.fetcher.get_document(url.as_str(), Vec::new()).await?;
        let manifest: Manifest = serde_json::from_slice(&response.body)
            .map_err(|e| CoreError::protocol(format!("manifest does not parse: {e}")))?;

        self.manifests
            .lock()
            .map_err(|_| CoreError::protocol("manifest cache poisoned"))?
            .insert(service.to_string(), manifest.clone());
        Ok(manifest)
    }

    /// The `Accept-Language` for a content request, narrowed to what the service
    /// says it can serve.
    fn accept_language_for(&self, manifest: &Manifest) -> Option<String> {
        let raw = self.language.as_deref()?;
        let preference = uadp_client::LanguagePreference::new(raw).ok()?;
        Some(preference.header_value(manifest.declared_languages()))
    }
}

/// Normalize a UADP response body into the shape the platforms decode.
fn answer(text: &str, content_language: Option<String>) -> Result<UadpAnswer, CoreError> {
    let parsed: uadp_client::UadpResponse = serde_json::from_str(text)
        .map_err(|e| CoreError::protocol(format!("response is not UADP: {e}")))?;
    // `Content-Language` wins over the body's `lang`: the header is written by
    // whatever actually served the bytes, while a body field survives being
    // copied from the translated file to the untranslated one (§19.10).
    let served = content_language.or_else(|| parsed.lang.clone());
    Ok(UadpAnswer {
        uadp_type: parsed.uadp_type,
        items_json: parsed.items.iter().map(ToString::to_string).collect(),
        next_cursor: parsed.next_cursor,
        served_language: served,
    })
}

/// A page's own URL has to be an absolute `http(s)` URL for `prism` to put it in
/// `derived.from` — and `read_page` only ever got there by passing the
/// destination policy, so this is a restatement rather than a new check.
fn html_source(url: &str) -> Result<String, CoreError> {
    Url::parse(url)
        .map(|u| u.to_string())
        .map_err(|e| CoreError::invalid(format!("invalid URL: {e}")))
}

/// Unix seconds. The one clock reading in this crate, and it is here because
/// `read_page` genuinely is the moment of retrieval. `refract` takes the time as
/// an argument instead, so a caller holding bytes from an hour ago can say so.
fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

#[cfg(test)]
#[path = "core_tests.rs"]
mod tests;
