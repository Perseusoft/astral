//! Where parallelism pays, measured rather than asserted.
//!
//!     cargo run -p prism --example bench --release
//!
//! Three questions:
//! 1. How long does one page take, and where does the time go (parse vs. the
//!    three readers)? This bounds what intra-document parallelism could save.
//! 2. Sequential vs. `refract_all` over the 17 real fixtures.
//! 3. The same over a 170-page batch (each fixture ten times) — a feed or a
//!    search result set, which is the workload the thread pool is for.

use std::io::Read;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use prism::{Capture, Prism};

fn fixtures() -> Vec<Capture> {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let index: Vec<serde_json::Value> =
        serde_json::from_str(&std::fs::read_to_string(dir.join("index.json")).unwrap()).unwrap();
    index
        .iter()
        .map(|e| {
            let gz = std::fs::read(dir.join(format!("{}.html.gz", e["name"].as_str().unwrap()))).unwrap();
            let mut html = String::new();
            flate2::read::GzDecoder::new(&gz[..]).read_to_string(&mut html).unwrap();
            Capture::new(e["url"].as_str().unwrap(), html, 1_791_400_000).unwrap()
        })
        .collect()
}

fn time<T>(reps: u32, mut f: impl FnMut() -> T) -> Duration {
    let mut best = Duration::MAX;
    for _ in 0..reps {
        let t = Instant::now();
        std::hint::black_box(f());
        best = best.min(t.elapsed());
    }
    best
}

fn main() {
    let prism = Prism::new();
    let caps = fixtures();
    let threads = rayon::current_num_threads();
    println!("rayon threads: {threads}\n");

    println!("{:<20} {:>8} {:>10}", "page", "KB", "refract");
    let mut per_page = Vec::new();
    for c in &caps {
        let d = time(5, || prism.refract(c));
        per_page.push(d);
        let name = url::Url::parse(c.url()).unwrap().host_str().unwrap().trim_start_matches("www.").to_string();
        println!("{:<20} {:>8} {:>8.2}ms", name, c.html().len() / 1024, d.as_secs_f64() * 1e3);
    }
    let total_one_by_one: Duration = per_page.iter().sum();
    println!("{:<20} {:>8} {:>8.2}ms  (sum of best single-page times)\n", "all 17", caps.iter().map(|c| c.html().len()).sum::<usize>() / 1024, total_one_by_one.as_secs_f64() * 1e3);

    for (label, batch) in [("17 pages", caps.clone()), ("170 pages", caps.iter().cycle().take(170).cloned().collect())] {
        let seq = time(3, || batch.iter().map(|c| prism.refract(c)).collect::<Vec<_>>());
        let par = time(3, || prism.refract_all(&batch));
        println!(
            "{label}: sequential {:>8.1}ms   refract_all {:>8.1}ms   speedup {:.1}x",
            seq.as_secs_f64() * 1e3,
            par.as_secs_f64() * 1e3,
            seq.as_secs_f64() / par.as_secs_f64()
        );
    }
}
