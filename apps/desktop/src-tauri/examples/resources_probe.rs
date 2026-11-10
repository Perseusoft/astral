//! Real measurement of `commands/resources.rs` against live WKWebView panels.
//!
//! Not a `cargo test`: it needs a window server and the network, so it is run
//! by hand (macOS):
//!
//! ```text
//! cargo run -p astral-desktop --example resources_probe
//! ```
//!
//! Opens three browser panels through the real `browser_tab_open` — two on
//! different sites and a second one on the first site — takes two samples
//! three seconds apart, prints the snapshot, checks the claims the module makes
//! and prints, per measured process, what `top` and `footprint` say about the
//! same pid so the figures can be compared. Exits 1 on the first failed check.

// A by-hand harness: one long scripted scenario reads best top to bottom.
#![allow(clippy::too_many_lines, clippy::items_after_statements, clippy::doc_markdown)]

use std::time::Duration;

use astral_desktop::commands::resources::{self, sample, ProcessKind, TabKind};

fn check(name: &str, ok: bool, detail: &str) {
    println!(
        "{} {name}{}",
        if ok { "PASS" } else { "FAIL" },
        if ok { String::new() } else { format!(": {detail}") }
    );
    if !ok {
        std::process::exit(1);
    }
}

fn run(cmd: &str, args: &[&str]) -> String {
    std::process::Command::new(cmd).args(args).output().map_or_else(
        |e| format!("{cmd}: {e}"),
        |o| {
            format!(
                "{}{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            )
        },
    )
}

#[allow(clippy::cast_precision_loss)]
fn mib(b: u64) -> f64 {
    b as f64 / 1_048_576.0
}

async fn scenario(app: tauri::AppHandle) {
    for (id, url, x) in [
        ("panel-a", "https://example.com/", 0.0),
        ("panel-b", "https://www.wikipedia.org/", 420.0),
        ("panel-a2", "https://example.com/?again", 840.0),
    ] {
        astral_desktop::commands::browser::browser_tab_open(
            app.clone(),
            id.into(),
            Some(url.into()),
            x,
            40.0,
            400.0,
            500.0,
            None,
        )
        .await
        .expect("browser_tab_open");
    }
    tokio::time::sleep(Duration::from_secs(8)).await;

    let first = sample(&app).await;
    check(
        "first sample has no CPU figure",
        first.totals.cpu_percent.is_none(),
        &format!("{:?}", first.totals),
    );
    tokio::time::sleep(Duration::from_secs(3)).await;
    let snap = sample(&app).await;
    println!("{}", serde_json::to_string_pretty(&snap).unwrap_or_default());

    check("platform supported", snap.platform_supported, "");
    let tab = |label: &str| snap.tabs.iter().find(|t| t.label == label).cloned();
    let a = tab("astral-tab-panel-a").expect("panel-a listed");
    let b = tab("astral-tab-panel-b").expect("panel-b listed");
    let a2 = tab("astral-tab-panel-a2").expect("panel-a2 listed");
    check("panel-a mapped to a pid", a.pid.is_some(), &format!("{a:?}"));
    check("panel-b mapped to a pid", b.pid.is_some(), &format!("{b:?}"));
    check(
        "different sites, different WebContent pids",
        a.pid != b.pid,
        &format!("{:?} vs {:?}", a.pid, b.pid),
    );
    check(
        "nonzero footprints",
        a.footprint_bytes.unwrap_or(0) > 0 && b.footprint_bytes.unwrap_or(0) > 0,
        "",
    );
    check(
        "tab ids derived",
        a.tab_id.as_deref() == Some("panel-a") && a.kind == TabKind::Browser,
        &format!("{a:?}"),
    );
    println!(
        "INFO same-site panel-a2 pid {:?} (panel-a {:?}); sharedWith a={:?} a2={:?}",
        a2.pid, a.pid, a.shared_with, a2.shared_with
    );
    if a.pid == a2.pid {
        check(
            "shared process reported both ways",
            a.shared_with.contains(&a2.label) && a2.shared_with.contains(&a.label),
            "",
        );
    }
    check(
        "a CPU figure on the second sample",
        snap.totals.cpu_percent.is_some(),
        "",
    );
    for kind in [ProcessKind::Ui, ProcessKind::Networking, ProcessKind::Gpu] {
        check(
            &format!("{kind:?} process found"),
            snap.processes.iter().any(|p| p.kind == kind),
            "",
        );
    }
    let pids: std::collections::HashSet<i32> = snap.processes.iter().map(|p| p.pid).collect();
    check("each pid listed once", pids.len() == snap.processes.len(), "");
    let sum: u64 = snap.processes.iter().map(|p| p.footprint_bytes).sum();
    check(
        "totals = sum of de-duplicated processes",
        sum == snap.totals.footprint_bytes,
        "",
    );

    // Comparison. `footprint` for every pid in one call, bracketed by two of
    // our samples, so memory is compared at (nearly) the same moment; `top`
    // runs over the same 3 s window our CPU delta covers.
    println!("\n=== comparison with footprint(1) and top(1) — memory in MiB ===");
    let pids: Vec<String> = snap.processes.iter().map(|p| p.pid.to_string()).collect();
    let top = std::thread::spawn(|| ());
    let before = sample(&app).await;
    let mut fp_args = vec!["-f", "bytes"];
    for p in &pids {
        fp_args.extend(["-p", p.as_str()]);
    }
    let fp = run("footprint", &fp_args);
    let after = sample(&app).await;
    let _ = top.join();
    let mut worst_mem: f64 = 0.0;
    for p in &before.processes {
        let pid = p.pid.to_string();
        let ours_after = after
            .processes
            .iter()
            .find(|q| q.pid == p.pid)
            .map_or(0, |q| q.footprint_bytes);
        let fp_bytes: Option<u64> = fp
            .lines()
            .find(|l| l.contains(&format!("[{pid}]")) && l.contains("Footprint:"))
            .and_then(|l| l.split("Footprint:").nth(1))
            .and_then(|r| r.split_whitespace().next())
            .and_then(|n| n.parse().ok());
        let mid = u64::midpoint(p.footprint_bytes, ours_after);
        let diff = fp_bytes.map(|f| (mib(f) - mib(mid)).abs() / mib(f).max(0.001) * 100.0);
        if let Some(d) = diff {
            worst_mem = worst_mem.max(d);
        }
        println!(
            "{:>6} {:<10} ours {:>7.1}..{:<7.1} footprint(1) {:>7} Δ {:>5}",
            p.pid,
            format!("{:?}", p.kind),
            mib(p.footprint_bytes),
            mib(ours_after),
            fp_bytes.map_or("n/a".into(), |f| format!("{:.1}", mib(f))),
            diff.map_or("n/a".into(), |d| format!("{d:.1}%")),
        );
    }
    check(
        "memory within 10% of footprint(1) for every process",
        worst_mem <= 10.0,
        &format!("{worst_mem:.1}%"),
    );

    // CPU. A busy-looping child is the known reference (~100 %); our window
    // and top's are the same 3 s: top takes its first sample as it starts,
    // ours right after, then both again 3 s later.
    println!("\n=== CPU over the same 3 s window: ours vs top(1) ===");
    let mut busy = std::process::Command::new("/bin/sh")
        .args(["-c", "while :; do :; done"])
        .spawn()
        .expect("busy child");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let _ = sample(&app).await;
    let mut pids: Vec<String> = snap.processes.iter().map(|p| p.pid.to_string()).collect();
    pids.push(busy.id().to_string());
    let mut args: Vec<String> = ["-l", "2", "-s", "3", "-stats", "pid,mem,cpu"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect();
    for p in &pids {
        args.extend(["-pid".to_owned(), p.clone()]);
    }
    let top = std::thread::spawn(move || run("top", &args.iter().map(String::as_str).collect::<Vec<_>>()));
    tokio::time::sleep(Duration::from_millis(30)).await;
    let _ = sample(&app).await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    let cpu_snap = sample(&app).await;
    let top = top.join().unwrap_or_default();
    let _ = busy.kill();
    let _ = busy.wait();
    let top_block = top.rsplit("PID").next().unwrap_or("").to_owned();
    for pid in &pids {
        let ours = cpu_snap.processes.iter().find(|q| q.pid.to_string() == *pid);
        let top_line = top_block
            .lines()
            .find(|l| l.split_whitespace().next() == Some(pid.as_str()))
            .unwrap_or("")
            .trim()
            .to_owned();
        println!(
            "{:>6} {:<10} ours {:>6} | top [{}]",
            pid,
            ours.map_or("-".into(), |q| format!("{:?}", q.kind)),
            ours.and_then(|q| q.cpu_percent)
                .map_or("null".into(), |c| format!("{c:.1}")),
            top_line
        );
    }
    let busy_cpu = cpu_snap
        .processes
        .iter()
        .find(|q| q.pid.to_string() == busy.id().to_string())
        .and_then(|q| q.cpu_percent);
    check(
        "the busy child is found (our child) and reads ~100 %",
        busy_cpu.is_some_and(|c| (90.0..=110.0).contains(&c)),
        &format!("{busy_cpu:?}"),
    );

    println!("\n=== watch ===");
    use tauri::{Listener, Manager};
    let seen = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counter = std::sync::Arc::clone(&seen);
    app.listen_any(resources::UPDATE_EVENT, move |e| {
        let ok = serde_json::from_str::<serde_json::Value>(e.payload()).is_ok_and(|v| v["processes"].is_array());
        if ok {
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
    });
    let main = app.get_webview("main").expect("main webview");
    let refused = app
        .webviews()
        .into_values()
        .find(|w| w.label() != "main")
        .expect("a panel");
    check(
        "watch refused from a panel",
        resources::resources_watch(refused, app.clone(), 1_000).is_err(),
        "",
    );
    let interval = resources::resources_watch(main.clone(), app.clone(), 10).expect("watch");
    check(
        "watch interval clamped to 1000",
        interval == 1_000,
        &interval.to_string(),
    );
    tokio::time::sleep(Duration::from_millis(3_500)).await;
    let n = seen.load(std::sync::atomic::Ordering::SeqCst);
    check(
        "watch emitted resources:update about once a second",
        (3..=5).contains(&n),
        &n.to_string(),
    );
    check(
        "unwatch stops a running watch",
        resources::resources_unwatch(main.clone()) == Ok(true),
        "",
    );
    tokio::time::sleep(Duration::from_millis(2_500)).await;
    let after = seen.load(std::sync::atomic::Ordering::SeqCst);
    check("no events after unwatch", after == n, &format!("{n} -> {after}"));
    check(
        "second unwatch reports nothing running",
        resources::resources_unwatch(main) == Ok(false),
        "",
    );
    app.exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(120)).await;
                println!("FAIL timeout");
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the resources probe");
}
