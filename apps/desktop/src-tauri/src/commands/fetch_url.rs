//! Tauri command: fetch a URL from the user's machine with Chrome-like headers.
//! This bypasses server-side bot detection because the request comes from a
//! residential IP with a real browser TLS fingerprint (reqwest, not a datacenter).

#[tauri::command]
pub async fn fetch_url(url: String) -> Result<String, String> {
    if url.is_empty() {
        return Err("URL is empty".into());
    }

    let parsed = reqwest::Url::parse(&url).map_err(|e| format!("Invalid URL: {}", e))?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err(format!("Unsupported scheme: {}", scheme));
    }

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let resp = client
        .get(&url)
        .header("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8")
        .header("Accept-Language", "en-US,en;q=0.9")
        .header("Accept-Encoding", "gzip, deflate, br")
        .header("Cache-Control", "no-cache")
        .header("Sec-Fetch-Dest", "document")
        .header("Sec-Fetch-Mode", "navigate")
        .header("Sec-Fetch-Site", "none")
        .header("Sec-Fetch-User", "?1")
        .header("Upgrade-Insecure-Requests", "1")
        .send()
        .await
        .map_err(|e| format!("Fetch failed: {}", e))?;

    let status = resp.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status));
    }

    let bytes = resp.bytes().await.map_err(|e| format!("Read body failed: {}", e))?;
    if bytes.len() > 5 * 1024 * 1024 {
        return Err(format!("Response too large: {} MB", bytes.len() / 1024 / 1024));
    }

    String::from_utf8(bytes.to_vec())
        .map_err(|e| format!("Invalid UTF-8: {}", e))
}
