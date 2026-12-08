//! Download, convert and compile the lists, and keep them fresh (macOS).

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use std::sync::atomic::Ordering;
use tauri::AppHandle;

use super::lists::{is_due, list_path, refresh_one, set_hash, HttpFetcher, Outcome, CATALOGUE};
use super::{convert, lock, mac, runtime, sync_all, Runtime};

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// The app's lifetime task: compile what is on disk, then check for fresh lists
/// when they are due.
pub async fn run(app: AppHandle) {
    let Some(rt) = runtime() else { return };
    #[cfg(debug_assertions)]
    if let Some(paths) = super::local_lists() {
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
        rebuild(app, rt).await?;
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
        let outcome = refresh_one(&fetcher, &rt.dir, def, &mut meta, now, &convert::count_rules, &convert::expires_hours).await;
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
async fn rebuild(app: &AppHandle, rt: &Runtime) -> Result<(), String> {
    let texts: Vec<(&str, String)> = CATALOGUE.iter().filter_map(|d| std::fs::read_to_string(list_path(&rt.dir, d.id)).ok().map(|t| (d.id, t))).collect();
    install(app, rt, texts).await
}

#[cfg(debug_assertions)]
async fn load_local(app: &AppHandle, rt: &Runtime, paths: &[std::path::PathBuf]) -> Result<(), String> {
    let mut texts = Vec::new();
    for (i, path) in paths.iter().enumerate() {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let id = format!("local-{i}");
        let mut meta = lock(&rt.meta);
        let entry = meta.lists.entry(id.clone()).or_default();
        entry.updated_at = Some(now_secs());
        entry.rule_count = convert::count_rules(&text);
        texts.push((id, text));
    }
    let texts: Vec<(&str, String)> = texts.iter().map(|(id, t)| (id.as_str(), t.clone())).collect();
    install(app, rt, texts).await
}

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
        let lookup: Vec<(String, Option<String>)> = ids_for(n).into_iter().map(|id| (id, None)).collect();
        if mac::compile(app, wk.clone(), lookup).await.is_ok() {
            tracing::info!("adblock: {n} rule list(s) taken from the store in {:?}", started.elapsed());
            return finish(app, rt, hash);
        }
    }

    let bodies: Vec<String> = texts.into_iter().map(|(_, t)| t).collect();
    let chunks = tokio::task::spawn_blocking(move || convert::to_chunks(bodies)).await.map_err(|e| e.to_string())??;
    let converted = started.elapsed();
    let count = chunks.len();
    let named: Vec<(String, Option<String>)> = ids_for(count).into_iter().zip(chunks).map(|(id, json)| (id, Some(json))).collect();
    match mac::compile(app, wk.clone(), named).await {
        Ok(()) => {
            tracing::info!("adblock: {count} rule list(s) compiled (convert {:?}, compile {:?})", converted, started.elapsed() - converted);
            // Remember the chunk count for the next start; forget other sets'.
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
        Err(e) => {
            *lock(&rt.compile_error) = Some(e.clone());
            Err(e)
        }
    }
}

fn finish(app: &AppHandle, rt: &Runtime, hash: String) -> Result<(), String> {
    *lock(&rt.compiled) = Some(hash);
    *lock(&rt.compile_error) = None;
    rt.ready.store(true, Ordering::SeqCst);
    sync_all(app, false);
    super::emit(app, None, rt.store.snapshot().enabled);
    Ok(())
}
