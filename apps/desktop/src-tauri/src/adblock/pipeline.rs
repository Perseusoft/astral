//! Download, convert and compile the lists, and keep them fresh (macOS).

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use std::sync::atomic::Ordering;
use tauri::AppHandle;

use super::lists::{is_due, list_path, refresh_one, set_hash, HttpFetcher, Outcome, CATALOGUE};
use super::{convert, lock, mac, runtime, sync_all, Runtime};

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// How long after launch the first network refresh waits when the lists on disk are
/// already in use: start-up is busy enough, and a refresh (download, convert, compile)
/// peaks at several hundred MB.
const FIRST_REFRESH_DELAY: Duration = Duration::from_secs(3 * 60);

/// The app's lifetime task: compile what is on disk, then check for fresh lists
/// when they are due.
pub async fn run(app: AppHandle) {
    let Some(rt) = runtime() else { return };
    #[cfg(debug_assertions)]
    if let Some(paths) = super::local_lists() {
        let _guard = rt.pipeline.lock().await;
        match load_local(&app, rt, paths).await {
            Ok(()) => {}
            Err(e) => {
                tracing::warn!("adblock: local lists: {e}");
                *lock(&rt.compile_error) = Some(e);
            }
        }
        return;
    }
    if let Err(e) = rebuild(&app, rt).await {
        tracing::warn!("adblock: {e}");
    }
    // With lists already on tabs, the first check waits; with none (first run) it is now.
    if rt.ready.load(Ordering::SeqCst) {
        tokio::time::sleep(FIRST_REFRESH_DELAY).await;
    }
    loop {
        if let Err(e) = refresh(&app, false).await {
            tracing::warn!("adblock: list refresh: {e}");
        }
        tokio::time::sleep(Duration::from_secs(60 * 60)).await;
    }
}

/// Ask for the lists that are due (all of them when `force`), then recompile if
/// anything changed.
pub async fn refresh(app: &AppHandle, force: bool) -> Result<(), String> {
    let rt = runtime().ok_or("the ad blocker did not start")?;
    #[cfg(debug_assertions)]
    if super::local_lists().is_some() {
        return Ok(());
    }
    let _guard = rt.pipeline.lock().await;
    rt.updating.store(true, Ordering::SeqCst);
    let result = download(rt, force).await;
    rt.updating.store(false, Ordering::SeqCst);
    let changed = result?;
    if changed || !rt.ready.load(Ordering::SeqCst) {
        rebuild_locked(app, rt).await?;
    }
    Ok(())
}

async fn download(rt: &Runtime, force: bool) -> Result<bool, String> {
    let fetcher = HttpFetcher::new()?;
    let mut changed = false;
    for def in &CATALOGUE {
        let mut meta = lock(&rt.meta).lists.get(def.id).cloned().unwrap_or_default();
        let has_copy = list_path(&rt.dir, def.id).exists();
        let now = now_secs();
        if !force && !is_due(&meta, has_copy, now) {
            continue;
        }
        let outcome = refresh_one(&fetcher, &rt.dir, def, &mut meta, now, convert::count_rules, convert::expires_hours).await;
        if let Outcome::Rejected(why) = &outcome {
            tracing::warn!("adblock: {}: {why}", def.name);
        }
        changed |= outcome == Outcome::Updated;
        let snapshot = {
            let mut all = lock(&rt.meta);
            all.lists.insert(def.id.to_owned(), meta);
            all.clone()
        };
        snapshot.save(&rt.dir)?;
    }
    Ok(changed)
}

/// Compile the lists on disk, unless that exact set is already the compiled one.
/// Takes the pipeline lock, so it never overlaps a refresh or another compile.
async fn rebuild(app: &AppHandle, rt: &Runtime) -> Result<(), String> {
    let _guard = rt.pipeline.lock().await;
    rebuild_locked(app, rt).await
}

/// [`rebuild`] for a caller that already holds the pipeline lock.
async fn rebuild_locked(app: &AppHandle, rt: &Runtime) -> Result<(), String> {
    let mut texts: Vec<(&str, String)> = Vec::new();
    for def in &CATALOGUE {
        let path = list_path(&rt.dir, def.id);
        let Ok(bytes) = std::fs::read(&path) else { continue };
        match String::from_utf8(bytes) {
            Ok(text) => texts.push((def.id, text)),
            Err(_) => reject_unreadable(rt, def.id, def.name, &path),
        }
    }
    install(app, rt, texts).await
}

/// A list file that is not UTF-8 text cannot be used: forget the copy so the status says
/// `failed` (not `ready`) and the next refresh downloads it again.
fn reject_unreadable(rt: &Runtime, id: &str, name: &str, path: &std::path::Path) {
    tracing::warn!("adblock: {name} on disk is not UTF-8 text; it will be downloaded again");
    let _ = std::fs::remove_file(path);
    let snapshot = {
        let mut all = lock(&rt.meta);
        let entry = all.lists.entry(id.to_owned()).or_default();
        entry.updated_at = None;
        entry.etag = None;
        entry.error = Some("the list on disk is not UTF-8 text".to_owned());
        all.clone()
    };
    if let Err(e) = snapshot.save(&rt.dir) {
        tracing::warn!("adblock: {e}");
    }
}

#[cfg(debug_assertions)]
async fn load_local(app: &AppHandle, rt: &Runtime, paths: &[std::path::PathBuf]) -> Result<(), String> {
    let mut ids = Vec::new();
    let mut bodies = Vec::new();
    for (i, path) in paths.iter().enumerate() {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let id = format!("local-{i}");
        let mut meta = lock(&rt.meta);
        let entry = meta.lists.entry(id.clone()).or_default();
        entry.updated_at = Some(now_secs());
        entry.rule_count = convert::count_rules(&text);
        ids.push(id);
        bodies.push(text);
    }
    let texts: Vec<(&str, String)> = ids.iter().map(String::as_str).zip(bodies).collect();
    install(app, rt, texts).await
}

/// Make `texts` the lists tabs get. The caller holds the pipeline lock.
async fn install(app: &AppHandle, rt: &Runtime, texts: Vec<(&str, String)>) -> Result<(), String> {
    if texts.is_empty() {
        return Ok(());
    }
    let hash = set_hash(&texts.iter().map(|(id, t)| (*id, t.as_str())).collect::<Vec<_>>());
    if lock(&rt.compiled).as_deref() == Some(hash.as_str()) && rt.ready.load(Ordering::SeqCst) {
        return Ok(());
    }
    let wk = rt.dir.join("wk");
    let ids_for = |n: usize| (0..n).map(|i| format!("{}{hash}-{i}", mac::ID_PREFIX)).collect::<Vec<_>>();
    let marker = wk.join(format!("{hash}.chunks"));
    let started = Instant::now();

    // The same set was compiled by an earlier run: take the lists from WebKit's store
    // without converting the text again.
    if let Some(n) = std::fs::read_to_string(&marker).ok().and_then(|t| t.trim().parse::<usize>().ok()) {
        let ids = ids_for(n);
        let mut found = true;
        for id in &ids {
            if mac::stage(app, wk.clone(), id.clone(), None).await.is_err() {
                found = false;
                break;
            }
        }
        if found && mac::commit(app, wk.clone(), ids).await.is_ok() {
            tracing::info!("adblock: {n} rule list(s) taken from the store in {:?}", started.elapsed());
            return finish(app, rt, hash);
        }
        mac::discard(app);
    }

    // Convert once, then serialize and compile one chunk at a time: only one JSON string
    // and one WebKit compile are alive at any moment, and each chunk's rules are freed as
    // soon as they are serialized.
    let bodies: Vec<String> = texts.into_iter().map(|(_, t)| t).collect();
    let chunks = tokio::task::spawn_blocking(move || convert::to_chunks(bodies)).await.map_err(|e| e.to_string())??;
    let converted = started.elapsed();
    let count = chunks.len();
    let ids = ids_for(count);
    for (id, chunk) in ids.iter().zip(chunks) {
        let staged = async {
            let json = tokio::task::spawn_blocking(move || convert::chunk_json(&chunk)).await.map_err(|e| e.to_string())??;
            mac::stage(app, wk.clone(), id.clone(), Some(json)).await
        }
        .await;
        if let Err(e) = staged {
            mac::discard(app);
            *lock(&rt.compile_error) = Some(e.clone());
            return Err(e);
        }
    }
    if let Err(e) = mac::commit(app, wk.clone(), ids).await {
        mac::discard(app);
        *lock(&rt.compile_error) = Some(e.clone());
        return Err(e);
    }
    tracing::info!("adblock: {count} rule list(s) compiled (convert {:?}, compile {:?})", converted, started.elapsed() - converted);
    // Remember the chunk count for the next start; forget other sets'. Safe: the caller
    // holds the pipeline lock, so no other compile is writing a marker.
    if let Ok(entries) = std::fs::read_dir(&wk) {
        for entry in entries.flatten() {
            if entry.path().extension().is_some_and(|e| e == "chunks") {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    let _ = std::fs::write(&marker, count.to_string());
    finish(app, rt, hash)
}

fn finish(app: &AppHandle, rt: &Runtime, hash: String) -> Result<(), String> {
    *lock(&rt.compiled) = Some(hash);
    *lock(&rt.compile_error) = None;
    rt.ready.store(true, Ordering::SeqCst);
    // Tabs that already have lists keep the old ones until told: a new generation
    // makes `sync_all` put the new lists on them (no reload).
    rt.generation.fetch_add(1, Ordering::SeqCst);
    sync_all(app);
    super::emit(app, None, rt.store.snapshot().enabled);
    Ok(())
}
