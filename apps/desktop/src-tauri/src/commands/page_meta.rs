//! Standard page metadata and the favicon, for the tab strip, the panel header and the Workspace list.
//!
//! After a load, one script reads the page's `<title>`, icon links, description, Open Graph tags,
//! `theme-color`, canonical URL, `lang` and `application-name` (top document only, isolated world) and returns a
//! small JSON. Everything in it is untrusted page text: [`PageMeta::from_raw`] caps lengths, strips control and
//! bidi characters, resolves relative URLs against the page and keeps only `http(s)` URLs.
//!
//! The main window's CSP allows `https:` images but the page's icon may be on any host (including plain
//! `http:` or a private address), so the bytes are fetched here and handed over as a `data:` URL:
//!
//!  * candidates: `link[rel~=icon]` and `apple-touch-icon`, then `/favicon.ico`; the one nearest 32 px is
//!    tried first; at most [`MAX_TRIES`] are fetched;
//!  * a fetch has no cookies and no credentials, a [`FETCH_TIMEOUT`], at most [`MAX_REDIRECTS`] redirects
//!    (each hop re-checked), at most [`MAX_ICON_BYTES`], an `image/*` content type and a PNG, ICO, JPEG, GIF
//!    or WebP signature;
//!  * a public page can only make us fetch public addresses (the DNS answer is vetted, as in
//!    `fetch_url`); a local page (a dev server) may fetch from its own origin only;
//!  * SVG is **rejected**, whatever the source: it would need a rasteriser we do not ship, and an SVG is a
//!    document. A page whose only icon is an SVG shows the letter badge;
//!  * a `data:image/...;base64,` icon from the page is accepted under the same size cap and signature check.
//!
//! The cache is in memory only (never written to disk). A private tab neither reads nor writes it.
//! Not verified on Windows: nothing is read there (the engine would need a CDP session per load), the UI keeps
//! its letter badge.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use astral_mcp::server::TabProfile;
use base64::Engine as _;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use tauri::{Emitter, EventTarget};

use super::browser::MAIN_WINDOW;

/// The most bytes an icon may have, before and after base64.
pub const MAX_ICON_BYTES: usize = 100 * 1024;
/// Redirect hops followed for one icon.
pub const MAX_REDIRECTS: usize = 3;
/// One fetch, connect to last byte.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(3);
/// Candidates fetched at most, best first.
pub const MAX_TRIES: usize = 3;
/// Everything about one page's icon, so a slow site cannot keep a tab waiting long.
const TOTAL_TIMEOUT: Duration = Duration::from_secs(7);
/// The JSON the script returns is dropped when longer.
const MAX_RAW_BYTES: usize = 1024 * 1024;
const CACHE_CAP: usize = 64;
const TARGET_SIZE: u32 = 32;
const USER_AGENT: &str = concat!("Astral/", env!("CARGO_PKG_VERSION"), " (favicon)");

/// Reads the metadata in the page. Returns a JSON string; every value is a string (possibly empty) and the
/// icon list is short. Capped here too, so a hostile page cannot hand Rust megabytes.
const META_JS: &str = r#"
const cap = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');
const content = (sel) => { const e = document.querySelector(sel); return e ? cap(e.getAttribute('content'), 600) : ''; };
const icons = [];
for (const l of document.querySelectorAll('link[rel]')) {
  if (icons.length >= 12) break;
  const toks = cap(l.getAttribute('rel'), 80).toLowerCase().split(/\s+/);
  const rel = toks.includes('icon') ? 'icon'
    : (toks.includes('apple-touch-icon') || toks.includes('apple-touch-icon-precomposed')) ? 'apple-touch-icon'
    : toks.includes('mask-icon') ? 'mask-icon' : '';
  if (!rel) continue;
  const href = l.href;
  if (typeof href !== 'string') continue;
  if (href.startsWith('data:') ? href.length > 140000 : href.length > 2048) continue;
  icons.push({ rel, href, sizes: cap(l.getAttribute('sizes'), 64), type: cap(l.getAttribute('type'), 64) });
}
const canon = document.querySelector('link[rel~="canonical"]');
return JSON.stringify({
  url: cap(location.href, 2048),
  title: cap(document.title, 600),
  description: content('meta[name="description" i]'),
  og_title: content('meta[property="og:title" i]'),
  og_site_name: content('meta[property="og:site_name" i]'),
  og_image: content('meta[property="og:image" i]'),
  og_type: content('meta[property="og:type" i]'),
  theme_color: content('meta[name="theme-color" i]'),
  application_name: content('meta[name="application-name" i]'),
  canonical: canon ? cap(canon.href, 2048) : '',
  lang: cap(document.documentElement && document.documentElement.getAttribute('lang'), 35),
  icons,
});
"#;

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct RawMeta {
    url: String,
    title: String,
    description: String,
    og_title: String,
    og_site_name: String,
    og_image: String,
    og_type: String,
    theme_color: String,
    application_name: String,
    canonical: String,
    lang: String,
    icons: Vec<RawIcon>,
}

#[derive(Debug, Default, Clone, Deserialize)]
#[serde(default)]
pub(crate) struct RawIcon {
    rel: String,
    href: String,
    sizes: String,
    #[serde(rename = "type")]
    mime: String,
}

/// The sanitised metadata of the page a tab shows (`browser:page-meta`, with the tab id).
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct PageMeta {
    /// The page's address, `http(s)` only.
    pub url: String,
    pub title: String,
    pub description: String,
    /// `og:site_name`, else `application-name`.
    pub site_name: String,
    pub og_title: String,
    pub og_image: Option<String>,
    pub og_type: String,
    /// A hex, `rgb()` or `hsl()` colour, nothing else.
    pub theme_color: Option<String>,
    pub canonical: Option<String>,
    pub lang: String,
    /// A `data:image/...` URL of the favicon, when one could be fetched.
    pub favicon: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PageMetaPayload {
    pub tab_id: String,
    #[serde(flatten)]
    pub meta: PageMeta,
}

// ── Sanitising ────────────────────────────────────────────────────────────────

/// Page text as one short line: control and bidi-override characters dropped, whitespace collapsed, at most
/// `max` characters (an ellipsis marks a cut).
pub(crate) fn clean_text(raw: &str, max: usize) -> String {
    let spaced: String = raw
        .chars()
        .filter(|c| !matches!(*c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200B}'..='\u{200F}' | '\u{FEFF}'))
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let one_line = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    match one_line.char_indices().nth(max) {
        Some((cut, _)) => format!("{}…", one_line[..cut].trim_end()),
        None => one_line,
    }
}

/// An absolute `http(s)` URL, resolved against `base` when relative. `None` for anything else (other
/// schemes, control characters, over 2048 characters).
pub(crate) fn clean_http_url(base: Option<&Url>, raw: &str) -> Option<Url> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > 2048 || raw.chars().any(char::is_control) {
        return None;
    }
    let url = match base {
        Some(b) => b.join(raw).ok()?,
        None => Url::parse(raw).ok()?,
    };
    (matches!(url.scheme(), "http" | "https") && url.host_str().is_some()).then_some(url)
}

/// A colour that is safe to put in a style: `#rgb[a]`, `#rrggbb[aa]`, or `rgb()`/`rgba()`/`hsl()`/`hsla()` with
/// only digits, spaces, commas, dots, percent and slash inside.
pub(crate) fn clean_color(raw: &str) -> Option<String> {
    let c = raw.trim().to_ascii_lowercase();
    if c.is_empty() || c.len() > 48 {
        return None;
    }
    if let Some(hex) = c.strip_prefix('#') {
        return (matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|h| h.is_ascii_hexdigit())).then_some(c);
    }
    let inner = ["rgba(", "rgb(", "hsla(", "hsl("].iter().find_map(|p| c.strip_prefix(p))?.strip_suffix(')')?;
    (!inner.is_empty() && inner.chars().all(|h| h.is_ascii_digit() || matches!(h, ' ' | ',' | '.' | '%' | '/')))
        .then_some(c)
}

impl PageMeta {
    /// Sanitise what the script returned. `None` when the page is not `http(s)` (nothing to describe).
    fn from_raw(raw: RawMeta, favicon: Option<String>) -> Option<Self> {
        let base = clean_http_url(None, &raw.url)?;
        let site = clean_text(&raw.og_site_name, 80);
        Some(Self {
            url: base.to_string(),
            title: clean_text(&raw.title, 160),
            description: clean_text(&raw.description, 300),
            site_name: if site.is_empty() { clean_text(&raw.application_name, 80) } else { site },
            og_title: clean_text(&raw.og_title, 160),
            og_image: clean_http_url(Some(&base), &raw.og_image).map(String::from),
            og_type: clean_text(&raw.og_type, 40),
            theme_color: clean_color(&raw.theme_color),
            canonical: clean_http_url(Some(&base), &raw.canonical).map(String::from),
            lang: clean_text(&raw.lang, 35),
            favicon,
        })
    }
}

// ── Favicon candidates ────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Candidate {
    /// An icon URL to fetch.
    Fetch(Url),
    /// A `data:image/...` URL the page gave, already validated.
    Inline(String),
}

/// Pixel sizes a `sizes` attribute lists (`"16x16 32x32"`). `any` and junk give none.
fn parse_sizes(sizes: &str) -> Vec<u32> {
    sizes
        .split_whitespace()
        .filter_map(|s| {
            let (w, h) = s.to_ascii_lowercase().split_once('x').map(|(w, h)| (w.to_owned(), h.to_owned()))?;
            let (w, h) = (w.parse::<u32>().ok()?, h.parse::<u32>().ok()?);
            (w == h && w > 0 && w <= 4096).then_some(w)
        })
        .collect()
}

/// How far an icon is from what a tab wants: sizes at or above the target cost their excess, smaller ones
/// twice their shortfall (blurry), unknown sizes sit in between.
fn size_cost(sizes: &[u32]) -> u32 {
    sizes
        .iter()
        .map(|&s| if s >= TARGET_SIZE { s - TARGET_SIZE } else { (TARGET_SIZE - s) * 2 })
        .min()
        .unwrap_or(40)
}

fn looks_like_svg(icon: &RawIcon, url: &Url) -> bool {
    icon.mime.to_ascii_lowercase().contains("svg") || url.path().to_ascii_lowercase().ends_with(".svg")
}

/// Candidates in the order to try them: the nearest to 32 px first, `icon` before `apple-touch-icon` on a tie,
/// then `/favicon.ico`. SVG, `mask-icon` (an SVG by definition), other schemes and bad data URLs are dropped.
pub(crate) fn pick_candidates(page: &Url, icons: &[RawIcon]) -> Vec<Candidate> {
    let mut scored: Vec<(u32, u8, Candidate)> = Vec::new();
    for icon in icons {
        let kind = match icon.rel.as_str() {
            "icon" => 0,
            "apple-touch-icon" => 1,
            _ => continue,
        };
        let cost = size_cost(&parse_sizes(&icon.sizes));
        let href = icon.href.trim();
        let cand = if href.len() >= 5 && href[..5].eq_ignore_ascii_case("data:") {
            match accept_data_icon(href) {
                Some(d) => Candidate::Inline(d),
                None => continue,
            }
        } else {
            let Some(url) = clean_http_url(Some(page), href) else { continue };
            if looks_like_svg(icon, &url) {
                continue;
            }
            Candidate::Fetch(url)
        };
        if !scored.iter().any(|(_, _, c)| *c == cand) {
            scored.push((cost, kind, cand));
        }
    }
    scored.sort_by_key(|(cost, kind, _)| (*cost, *kind));
    let mut out: Vec<Candidate> = scored.into_iter().map(|(_, _, c)| c).collect();
    if let Ok(ico) = page.join("/favicon.ico") {
        let ico = Candidate::Fetch(ico);
        if !out.contains(&ico) {
            out.push(ico);
        }
    }
    out
}

// ── Image bytes ───────────────────────────────────────────────────────────────

/// The MIME type of a raster image by its signature, `None` for anything else (SVG, HTML, a cursor...).
pub(crate) fn sniff_image(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0, 0, 1, 0]) {
        Some("image/x-icon")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

fn to_data_url(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() || bytes.len() > MAX_ICON_BYTES {
        return None;
    }
    let mime = sniff_image(bytes)?;
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// A page's own `data:image/<raster>;base64,...` icon, re-encoded from its checked bytes (so the mime type in
/// the result is the real one), or `None` when it is not base64, too large, not an image or not a raster.
pub(crate) fn accept_data_icon(href: &str) -> Option<String> {
    // base64 inflates by 4/3, plus the header.
    if href.len() > MAX_ICON_BYTES * 4 / 3 + 128 {
        return None;
    }
    let rest = href.get(5..)?;
    let (head, payload) = rest.split_once(',')?;
    let head = head.to_ascii_lowercase();
    let mut parts = head.split(';');
    let mime = parts.next()?;
    if !mime.starts_with("image/") || mime.contains("svg") || !parts.any(|p| p == "base64") {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(payload.trim()).ok()?;
    to_data_url(&bytes)
}

// ── Fetching ──────────────────────────────────────────────────────────────────

/// The favicon HTTP client. `no_proxy` on both: a proxy would resolve the host itself and skip the
/// public-address resolver. `pooled` false is for a tab that does not use the shared cache (private or
/// unknown): a client of its own that keeps no idle connection, so no socket outlives the fetch and no
/// connection is shared with another tab's icons.
fn client(public: bool, pooled: bool) -> Result<std::borrow::Cow<'static, Client>, String> {
    use std::borrow::Cow;
    fn build(public: bool, pooled: bool) -> Result<Client, String> {
        let mut b = Client::builder().timeout(FETCH_TIMEOUT).redirect(reqwest::redirect::Policy::none()).user_agent(USER_AGENT).no_proxy();
        if public {
            b = b.dns_resolver(Arc::new(super::fetch_url::PublicOnlyResolver));
        }
        if !pooled {
            b = b.pool_max_idle_per_host(0);
        }
        b.build().map_err(|e| format!("favicon client: {e}"))
    }
    if !pooled {
        return build(public, false).map(Cow::Owned);
    }
    static PUBLIC: OnceLock<Result<Client, String>> = OnceLock::new();
    static LOCAL: OnceLock<Result<Client, String>> = OnceLock::new();
    let cell = if public { &PUBLIC } else { &LOCAL };
    cell.get_or_init(|| build(public, true)).as_ref().map(Cow::Borrowed).map_err(Clone::clone)
}

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme() && a.host_str() == b.host_str() && a.port_or_known_default() == b.port_or_known_default()
}

/// May we request `url` for a page at `page`? A public address always; a non-public one only from the page's
/// own origin (a dev server's icon), never from another page.
fn hop_allowed(url: &Url, page: &Url) -> Option<bool> {
    if uadp_client::browse::validate_public_url(url).is_ok() {
        Some(true)
    } else if same_origin(url, page) {
        Some(false)
    } else {
        None
    }
}

/// Fetch one icon and return it as a `data:` URL, or why not. Follows at most [`MAX_REDIRECTS`] redirects,
/// re-checking every hop. `pooled` false (a tab outside the shared cache) uses a one-off client with no
/// idle connections.
pub(crate) async fn fetch_icon(start: &Url, page: &Url, pooled: bool) -> Result<String, String> {
    let mut current = start.clone();
    let mut hops = 0;
    let mut resp = loop {
        let public = hop_allowed(&current, page).ok_or_else(|| "the icon is on a private address".to_owned())?;
        let resp = client(public, pooled)?
            .get(current.as_str())
            .header(reqwest::header::ACCEPT, "image/png,image/*;q=0.8,*/*;q=0.5")
            .send()
            .await
            .map_err(|e| format!("favicon fetch: {e}"))?;
        if !resp.status().is_redirection() {
            break resp;
        }
        hops += 1;
        if hops > MAX_REDIRECTS {
            return Err("too many redirects".into());
        }
        let loc = resp.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()).ok_or("redirect without a location")?;
        current = clean_http_url(Some(&current), loc).ok_or("bad redirect target")?;
    };
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let ctype = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    if !ctype.starts_with("image/") || ctype.contains("svg") {
        return Err(format!("not a raster image ({ctype})"));
    }
    if resp.content_length().is_some_and(|n| n > MAX_ICON_BYTES as u64) {
        return Err("icon too large".into());
    }
    let mut body: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("favicon read: {e}"))? {
        if body.len() + chunk.len() > MAX_ICON_BYTES {
            return Err("icon too large".into());
        }
        body.extend_from_slice(&chunk);
    }
    to_data_url(&body).ok_or_else(|| "not a PNG, ICO, JPEG, GIF or WebP image".to_owned())
}

// ── Cache ─────────────────────────────────────────────────────────────────────

/// A small in-memory LRU of icon URL → `data:` URL. Never persisted.
#[derive(Debug, Default)]
pub(crate) struct IconCache {
    map: HashMap<String, String>,
    order: VecDeque<String>,
    /// Page origin → when no usable icon was found there (see [`MISS_TTL`]).
    misses: HashMap<String, Instant>,
}

/// How long a page origin with no usable icon is not asked again.
const MISS_TTL: Duration = Duration::from_secs(10 * 60);
/// Page origins remembered as having no icon.
const MISS_CAP: usize = 256;

impl IconCache {
    fn get(&mut self, key: &str) -> Option<String> {
        let v = self.map.get(key)?.clone();
        self.order.retain(|k| k != key);
        self.order.push_back(key.to_owned());
        Some(v)
    }

    fn put(&mut self, key: String, value: String) {
        self.order.retain(|k| *k != key);
        self.order.push_back(key.clone());
        self.map.insert(key, value);
        while self.order.len() > CACHE_CAP {
            if let Some(old) = self.order.pop_front() {
                self.map.remove(&old);
            }
        }
    }

    /// Was no usable icon found for this page origin less than [`MISS_TTL`] ago?
    fn recently_missed(&mut self, origin: &str, now: Instant) -> bool {
        match self.misses.get(origin) {
            Some(at) if now.saturating_duration_since(*at) < MISS_TTL => true,
            Some(_) => {
                self.misses.remove(origin);
                false
            }
            None => false,
        }
    }

    fn note_miss(&mut self, origin: String, now: Instant) {
        if self.misses.len() >= MISS_CAP && !self.misses.contains_key(&origin) {
            self.misses.retain(|_, at| now.saturating_duration_since(*at) < MISS_TTL);
            if self.misses.len() >= MISS_CAP {
                if let Some(oldest) = self.misses.iter().min_by_key(|(_, at)| **at).map(|(k, _)| k.clone()) {
                    self.misses.remove(&oldest);
                }
            }
        }
        self.misses.insert(origin, now);
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.map.len()
    }
}

fn shared_cache() -> &'static Mutex<IconCache> {
    static CACHE: OnceLock<Mutex<IconCache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

/// Whether a tab's icons may go through the shared cache: only a tab known to be on the default or a project
/// profile. A private tab (and a tab Rust has no record of) neither reads nor writes it.
pub(crate) fn cacheable(profile: Option<&TabProfile>) -> bool {
    matches!(profile, Some(TabProfile::Default | TabProfile::Project { .. }))
}

fn lock(c: &Mutex<IconCache>) -> std::sync::MutexGuard<'_, IconCache> {
    c.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The first candidate that yields an image, as a `data:` URL.
///
/// With a cache, a page origin where no icon was usable is remembered for [`MISS_TTL`] (memory only), so a
/// page that is loaded again does not fetch up to [`MAX_TRIES`] URLs each time. Without one (a private or
/// unknown tab) nothing is remembered.
pub(crate) async fn resolve_favicon(page: &Url, candidates: &[Candidate], cache: Option<&Mutex<IconCache>>) -> Option<String> {
    let origin = page.origin().ascii_serialization();
    let work = async {
        let mut tries = 0;
        for cand in candidates {
            match cand {
                Candidate::Inline(d) => return Some(d.clone()),
                Candidate::Fetch(url) => {
                    // Before the cache: an address this page may not make us request is never served either.
                    if hop_allowed(url, page).is_none() {
                        continue;
                    }
                    if let Some(hit) = cache.and_then(|c| lock(c).get(url.as_str())) {
                        return Some(hit);
                    }
                    if cache.is_some_and(|c| lock(c).recently_missed(&origin, Instant::now())) {
                        continue;
                    }
                    if tries >= MAX_TRIES {
                        continue;
                    }
                    tries += 1;
                    if let Ok(data) = fetch_icon(url, page, cache.is_some()).await {
                        if let Some(c) = cache {
                            lock(c).put(url.to_string(), data.clone());
                        }
                        return Some(data);
                    }
                }
            }
        }
        // Every try failed (not a timeout, not a skipped fetch): do not ask this origin again for a while.
        if tries > 0 {
            if let Some(c) = cache {
                lock(c).note_miss(origin.clone(), Instant::now());
            }
        }
        None
    };
    tokio::time::timeout(TOTAL_TIMEOUT, work).await.ok().flatten()
}

// ── Event ─────────────────────────────────────────────────────────────────────

/// Read, sanitise and send `browser:page-meta` for a tab after a load. Sends nothing when the page is not
/// `http(s)` or the script failed. Not verified on Windows: sends nothing there.
pub async fn emit_page_meta(app: &tauri::AppHandle, webview: &tauri::Webview, tab_id: String) {
    #[cfg(windows)]
    {
        let _ = (app, webview, tab_id);
    }
    #[cfg(not(windows))]
    {
        use crate::devmcp::engine::{self, World};
        let Ok(Some(json)) = engine::call_js(webview, World::Isolated, META_JS.to_owned(), Vec::new(), Duration::from_secs(3)).await else {
            return;
        };
        if json.len() > MAX_RAW_BYTES {
            return;
        }
        let Ok(raw) = serde_json::from_str::<RawMeta>(&json) else { return };
        let Some(page) = clean_http_url(None, &raw.url) else { return };
        let candidates = pick_candidates(&page, &raw.icons);
        let profile = super::browser_profile::known_profile_of(&tab_id);
        let cache = cacheable(profile.as_ref()).then(shared_cache);
        let favicon = resolve_favicon(&page, &candidates, cache).await;
        let Some(meta) = PageMeta::from_raw(raw, favicon) else { return };
        let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), "browser:page-meta", PageMetaPayload { tab_id, meta });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn page(u: &str) -> Url {
        Url::parse(u).unwrap()
    }

    fn icon(rel: &str, href: &str, sizes: &str, mime: &str) -> RawIcon {
        RawIcon { rel: rel.into(), href: href.into(), sizes: sizes.into(), mime: mime.into() }
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

    // ── sanitising ──

    #[test]
    fn text_is_one_clean_line_within_its_cap() {
        assert_eq!(clean_text("  a\u{0}b\n\tc\u{202E}d  ", 50), "a b cd");
        assert_eq!(clean_text("é".repeat(400).as_str(), 300).chars().count(), 301);
        assert!(clean_text(&"x".repeat(400), 300).ends_with('…'));
        assert_eq!(clean_text("\u{7}\u{1b}", 10), "");
    }

    #[test]
    fn only_http_urls_survive_and_relative_ones_are_resolved() {
        let base = page("https://example.test/a/b.html");
        assert_eq!(clean_http_url(Some(&base), "/i.png").unwrap().as_str(), "https://example.test/i.png");
        assert_eq!(clean_http_url(Some(&base), "i.png").unwrap().as_str(), "https://example.test/a/i.png");
        assert_eq!(clean_http_url(Some(&base), "//cdn.test/i.png").unwrap().as_str(), "https://cdn.test/i.png");
        for bad in ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "ftp://x.test/i", "", "   "] {
            assert!(clean_http_url(Some(&base), bad).is_none(), "{bad}");
        }
        assert!(clean_http_url(Some(&base), "/a\u{0}b").is_none());
        assert!(clean_http_url(Some(&base), &format!("/{}", "a".repeat(2100))).is_none());
    }

    #[test]
    fn a_theme_colour_is_a_plain_colour_or_nothing() {
        assert_eq!(clean_color(" #FFF ").as_deref(), Some("#fff"));
        assert_eq!(clean_color("#1a2b3c").as_deref(), Some("#1a2b3c"));
        assert_eq!(clean_color("rgb(1, 2, 3)").as_deref(), Some("rgb(1, 2, 3)"));
        assert_eq!(clean_color("hsl(200 50% 40% / 0.5)").as_deref(), Some("hsl(200 50% 40% / 0.5)"));
        for bad in ["red", "#12", "#ggg", "url(x)", "rgb(1,2,3);color:red", "rgb(var(--x))", "expression(1)", ""] {
            assert!(clean_color(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn metadata_is_sanitised_as_a_whole() {
        let raw = RawMeta {
            url: "https://example.test/p".into(),
            title: format!("  T\u{0}itle {}", "x".repeat(300)),
            description: "d\n\nd".into(),
            og_site_name: "".into(),
            application_name: "App".into(),
            og_image: "/og.png".into(),
            canonical: "javascript:1".into(),
            theme_color: "red;x".into(),
            lang: "en\u{0}".into(),
            ..RawMeta::default()
        };
        let m = PageMeta::from_raw(raw, None).unwrap();
        assert_eq!(m.title.chars().count(), 161);
        assert_eq!(m.description, "d d");
        assert_eq!(m.site_name, "App");
        assert_eq!(m.og_image.as_deref(), Some("https://example.test/og.png"));
        assert_eq!(m.canonical, None);
        assert_eq!(m.theme_color, None);
        assert_eq!(m.lang, "en");
        assert!(PageMeta::from_raw(RawMeta { url: "about:blank".into(), ..RawMeta::default() }, None).is_none());
        assert!(PageMeta::from_raw(RawMeta { url: "file:///x".into(), ..RawMeta::default() }, None).is_none());
    }

    // ── candidates ──

    #[test]
    fn the_candidate_nearest_32px_comes_first_and_favicon_ico_is_last() {
        let p = page("https://example.test/docs/");
        let icons = vec![
            icon("icon", "/16.png", "16x16", "image/png"),
            icon("apple-touch-icon", "/180.png", "180x180", ""),
            icon("icon", "/32.png", "32x32", "image/png"),
            icon("icon", "/48.png", "48x48", ""),
        ];
        let urls: Vec<String> = pick_candidates(&p, &icons)
            .into_iter()
            .map(|c| match c {
                Candidate::Fetch(u) => u.path().to_owned(),
                Candidate::Inline(_) => "inline".into(),
            })
            .collect();
        assert_eq!(urls, ["/32.png", "/48.png", "/16.png", "/180.png", "/favicon.ico"]);
    }

    #[test]
    fn svg_mask_icons_and_foreign_schemes_are_never_candidates() {
        let p = page("https://example.test/");
        let icons = vec![
            icon("icon", "/a.svg", "", ""),
            icon("icon", "/b", "", "image/svg+xml"),
            icon("mask-icon", "/c.png", "", ""),
            icon("icon", "javascript:1", "", ""),
            icon("icon", "data:image/svg+xml;base64,PHN2Zz4=", "", ""),
            icon("shortcut", "/d.png", "", ""),
        ];
        let c = pick_candidates(&p, &icons);
        assert_eq!(c, vec![Candidate::Fetch(page("https://example.test/favicon.ico"))]);
    }

    #[test]
    fn a_pages_own_data_icon_is_checked_like_a_fetched_one() {
        let ok = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(PNG));
        assert!(accept_data_icon(&ok).unwrap().starts_with("data:image/png;base64,"));
        // The declared type is not trusted: the bytes decide.
        let liar = format!("data:image/gif;base64,{}", base64::engine::general_purpose::STANDARD.encode(PNG));
        assert!(accept_data_icon(&liar).unwrap().starts_with("data:image/png;"));
        let html = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(b"<html>"));
        assert!(accept_data_icon(&html).is_none());
        assert!(accept_data_icon("data:image/png,%89PNG").is_none());
        assert!(accept_data_icon("data:text/html;base64,PGh0bWw+").is_none());
        let big = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode([&PNG[..], &vec![0; MAX_ICON_BYTES][..]].concat()));
        assert!(accept_data_icon(&big).is_none());
    }

    #[test]
    fn signatures_tell_rasters_from_everything_else() {
        assert_eq!(sniff_image(PNG), Some("image/png"));
        assert_eq!(sniff_image(&[0, 0, 1, 0, 1, 0]), Some("image/x-icon"));
        assert_eq!(sniff_image(&[0, 0, 2, 0]), None);
        assert_eq!(sniff_image(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(sniff_image(b"<svg xmlns='http://www.w3.org/2000/svg'/>"), None);
        assert_eq!(sniff_image(b"<!doctype html>"), None);
    }

    // ── cache ──

    #[test]
    fn the_cache_is_a_bounded_lru() {
        let mut c = IconCache::default();
        for i in 0..CACHE_CAP {
            c.put(format!("k{i}"), "v".into());
        }
        assert!(c.get("k0").is_some()); // k0 is now the newest
        c.put("new".into(), "v".into());
        assert_eq!(c.len(), CACHE_CAP);
        assert!(c.get("k1").is_none(), "the least recently used goes");
        assert!(c.get("k0").is_some());
    }

    #[test]
    fn private_and_unknown_tabs_never_touch_the_cache() {
        assert!(cacheable(Some(&TabProfile::Default)));
        assert!(cacheable(Some(&TabProfile::Project { id: "p".into() })));
        assert!(!cacheable(Some(&TabProfile::Ephemeral)));
        assert!(!cacheable(None));
    }

    // ── fetch limits, against a local server ──

    /// A one-shot-per-connection HTTP server: `routes` maps a path to the full raw response.
    async fn serve(routes: Vec<(&'static str, Vec<u8>)>) -> u16 {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let routes: HashMap<String, Vec<u8>> = routes.into_iter().map(|(p, r)| (p.to_owned(), r)).collect();
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { return };
                let routes = routes.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let path = req.split_whitespace().nth(1).unwrap_or("/").to_owned();
                    let resp = routes.get(&path).cloned().unwrap_or_else(|| http("404 Not Found", &[], b""));
                    let _ = sock.write_all(&resp).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        port
    }

    fn http(status: &str, headers: &[(&str, &str)], body: &[u8]) -> Vec<u8> {
        let mut out = format!("HTTP/1.1 {status}\r\nConnection: close\r\n");
        for (k, v) in headers {
            out.push_str(&format!("{k}: {v}\r\n"));
        }
        let mut bytes = out.into_bytes();
        bytes.extend_from_slice(b"\r\n");
        bytes.extend_from_slice(body);
        bytes
    }

    fn png_response() -> Vec<u8> {
        let len = PNG.len().to_string();
        http("200 OK", &[("Content-Type", "image/png"), ("Content-Length", &len)], PNG)
    }

    fn redirect(to: &str) -> Vec<u8> {
        http("302 Found", &[("Location", to), ("Content-Length", "0")], b"")
    }

    #[tokio::test]
    async fn a_local_page_fetches_its_own_icon() {
        let port = serve(vec![("/i.png", png_response())]).await;
        let p = page(&format!("http://127.0.0.1:{port}/"));
        let got = fetch_icon(&p.join("/i.png").unwrap(), &p, true).await.unwrap();
        assert!(got.starts_with("data:image/png;base64,"));
    }

    #[tokio::test]
    async fn a_page_cannot_make_us_fetch_another_private_origin() {
        let port = serve(vec![("/i.png", png_response())]).await;
        let other = serve(vec![("/i.png", png_response())]).await;
        let p = page(&format!("http://127.0.0.1:{port}/"));
        let err = fetch_icon(&page(&format!("http://127.0.0.1:{other}/i.png")), &p, true).await.unwrap_err();
        assert!(err.contains("private"), "{err}");
        // A public page pointing at the loopback is refused too.
        let public_page = page("https://example.test/");
        assert!(fetch_icon(&page(&format!("http://127.0.0.1:{port}/i.png")), &public_page, true).await.is_err());
        assert!(fetch_icon(&page("http://169.254.169.254/latest"), &public_page, true).await.is_err());
    }

    #[tokio::test]
    async fn redirects_are_followed_up_to_three_hops() {
        let port = serve(vec![
            ("/r1", redirect("/r2")),
            ("/r2", redirect("/r3")),
            ("/r3", redirect("/i.png")),
            ("/r4", redirect("/r1")),
            ("/i.png", png_response()),
            ("/out", redirect("http://10.0.0.1/i.png")),
        ])
        .await;
        let p = page(&format!("http://127.0.0.1:{port}/"));
        assert!(fetch_icon(&p.join("/r1").unwrap(), &p, true).await.is_ok(), "3 hops");
        let err = fetch_icon(&p.join("/r4").unwrap(), &p, true).await.unwrap_err();
        assert!(err.contains("redirects"), "{err}");
        let err = fetch_icon(&p.join("/out").unwrap(), &p, true).await.unwrap_err();
        assert!(err.contains("private"), "a hop to another private host is refused: {err}");
    }

    #[tokio::test]
    async fn size_type_and_signature_limits_hold() {
        let big = vec![0x89u8; MAX_ICON_BYTES + 1];
        let big_len = big.len().to_string();
        let mut big_png = PNG.to_vec();
        big_png.resize(MAX_ICON_BYTES + 1, 0);
        let port = serve(vec![
            ("/declared", http("200 OK", &[("Content-Type", "image/png"), ("Content-Length", &big_len)], &big)),
            // No Content-Length: the cap is enforced while streaming.
            ("/streamed", http("200 OK", &[("Content-Type", "image/png")], &big_png)),
            ("/html", http("200 OK", &[("Content-Type", "text/html")], b"<html>not found</html>")),
            ("/svg", http("200 OK", &[("Content-Type", "image/svg+xml")], b"<svg/>")),
            ("/liar", http("200 OK", &[("Content-Type", "image/png")], b"<html>")),
            ("/octet", http("200 OK", &[("Content-Type", "application/octet-stream")], PNG)),
            ("/missing", http("404 Not Found", &[("Content-Type", "image/png")], PNG)),
            ("/ico", http("200 OK", &[("Content-Type", "image/x-icon")], &[0, 0, 1, 0, 1, 0])),
        ])
        .await;
        let p = page(&format!("http://127.0.0.1:{port}/"));
        for (path, why) in [("/declared", "large"), ("/streamed", "large"), ("/html", "raster"), ("/svg", "raster"), ("/liar", "PNG"), ("/octet", "raster"), ("/missing", "404")] {
            let err = fetch_icon(&p.join(path).unwrap(), &p, true).await.unwrap_err();
            assert!(err.contains(why), "{path}: {err}");
        }
        assert!(fetch_icon(&p.join("/ico").unwrap(), &p, true).await.unwrap().starts_with("data:image/x-icon;"));
    }

    #[tokio::test]
    async fn resolve_tries_the_next_candidate_and_caches_only_when_given_a_cache() {
        let port = serve(vec![("/bad.png", http("404 Not Found", &[], b"")), ("/favicon.ico", png_response())]).await;
        let p = page(&format!("http://127.0.0.1:{port}/x"));
        let cands = pick_candidates(&p, &[icon("icon", "/bad.png", "32x32", "")]);
        let cache = Mutex::new(IconCache::default());
        assert!(resolve_favicon(&p, &cands, Some(&cache)).await.is_some());
        assert_eq!(lock(&cache).len(), 1);
        // Private path: no cache handed in, nothing stored anywhere.
        let none = Mutex::new(IconCache::default());
        assert!(resolve_favicon(&p, &cands, None).await.is_some());
        assert_eq!(lock(&none).len(), 0);
        // A hit needs no server.
        let hit = Mutex::new(IconCache::default());
        lock(&hit).put(format!("http://127.0.0.1:{port}/favicon.ico"), "data:image/png;base64,AA==".into());
        assert_eq!(
            resolve_favicon(&p, &cands, Some(&hit)).await.as_deref(),
            Some("data:image/png;base64,AA==")
        );
    }

    #[test]
    fn a_miss_is_remembered_per_origin_for_ten_minutes_and_bounded() {
        let mut c = IconCache::default();
        let t0 = Instant::now();
        assert!(!c.recently_missed("https://a.test", t0));
        c.note_miss("https://a.test".into(), t0);
        assert!(c.recently_missed("https://a.test", t0 + Duration::from_secs(599)));
        assert!(!c.recently_missed("https://b.test", t0), "per origin");
        assert!(!c.recently_missed("https://a.test", t0 + MISS_TTL), "expired");
        assert!(c.misses.is_empty(), "an expired entry is dropped");
        for i in 0..MISS_CAP + 10 {
            c.note_miss(format!("https://h{i}.test"), t0 + Duration::from_secs(i as u64));
        }
        assert_eq!(c.misses.len(), MISS_CAP);
        assert!(c.recently_missed(&format!("https://h{}.test", MISS_CAP + 9), t0 + Duration::from_secs(1)), "the newest stay");
        assert!(!c.recently_missed("https://h0.test", t0 + Duration::from_secs(1)), "the oldest went");
    }

    #[tokio::test]
    async fn a_page_with_no_usable_icon_is_not_fetched_again_but_a_private_tab_leaves_no_trace() {
        let port = serve(vec![("/bad.png", http("404 Not Found", &[], b"")), ("/good.png", png_response())]).await;
        let p = page(&format!("http://127.0.0.1:{port}/x"));
        let origin = p.origin().ascii_serialization();
        let fetch = |path: &str| vec![Candidate::Fetch(p.join(path).unwrap())];
        let cache = Mutex::new(IconCache::default());
        assert!(resolve_favicon(&p, &fetch("/bad.png"), Some(&cache)).await.is_none());
        assert!(lock(&cache).recently_missed(&origin, Instant::now()));
        // The icon exists now, but the origin is not asked again within the window.
        assert!(resolve_favicon(&p, &fetch("/good.png"), Some(&cache)).await.is_none());
        // Another cache (another session of the app) is not told.
        assert!(resolve_favicon(&p, &fetch("/good.png"), Some(&Mutex::new(IconCache::default()))).await.is_some());
        // No cache (private or unknown tab): nothing remembered, and it can fetch every time.
        assert!(resolve_favicon(&p, &fetch("/bad.png"), None).await.is_none());
        assert!(resolve_favicon(&p, &fetch("/good.png"), None).await.is_some());
    }

    #[tokio::test]
    async fn an_address_the_page_may_not_request_is_refused_before_the_cache_answers() {
        let port = serve(vec![]).await;
        let other = serve(vec![]).await;
        let p = page(&format!("http://127.0.0.1:{port}/"));
        let foreign = format!("http://127.0.0.1:{other}/i.png");
        let cache = Mutex::new(IconCache::default());
        lock(&cache).put(foreign.clone(), "data:image/png;base64,AA==".into());
        assert!(resolve_favicon(&p, &[Candidate::Fetch(page(&foreign))], Some(&cache)).await.is_none(), "a cached entry for a forbidden hop is not served");
    }

    #[test]
    fn the_one_off_client_for_uncached_tabs_builds() {
        assert!(client(true, false).is_ok());
        assert!(client(false, false).is_ok());
        assert!(client(true, true).is_ok());
    }
}
