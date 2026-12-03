//! Min, median, p95 and max over repeated runs.

/// One repeat: its total time and whether it counted as a success.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub ms: f64,
    pub ok: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct Stats {
    pub n: usize,
    pub min: f64,
    pub median: f64,
    /// Nearest-rank 95th percentile: on fewer than 20 samples this is the max.
    pub p95: f64,
    pub max: f64,
}

impl Stats {
    /// `None` for no (finite) samples. Non-finite values are ignored.
    #[must_use]
    pub fn of(samples: &[f64]) -> Option<Self> {
        let mut v: Vec<f64> = samples.iter().copied().filter(|x| x.is_finite()).collect();
        if v.is_empty() {
            return None;
        }
        v.sort_by(f64::total_cmp);
        let n = v.len();
        let median = if n % 2 == 1 { v[n / 2] } else { f64::midpoint(v[n / 2 - 1], v[n / 2]) };
        // Nearest rank: the smallest value with at least 95% of samples at or below it.
        let rank = (n * 95).div_ceil(100).clamp(1, n);
        Some(Self { n, min: v[0], median, p95: v[rank - 1], max: v[n - 1] })
    }
}

/// A repeated run: the stats over all repeats, the failures, and the
/// approximate connect+TLS cost.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct RunStats {
    pub stats: Stats,
    pub failed: usize,
    /// First (cold) minus the median of the rest (warm), when it is positive
    /// and there are at least two repeats.
    pub cold_extra_ms: Option<f64>,
}

impl RunStats {
    /// `None` when there is no sample.
    #[must_use]
    pub fn of(samples: &[Sample]) -> Option<Self> {
        let all: Vec<f64> = samples.iter().map(|s| s.ms).collect();
        let stats = Stats::of(&all)?;
        let failed = samples.iter().filter(|s| !s.ok).count();
        let cold_extra_ms = (samples.len() >= 2)
            .then(|| Stats::of(&all[1..]).map(|w| all[0] - w.median))
            .flatten()
            .filter(|d| *d > 0.0);
        Some(Self { stats, failed, cold_extra_ms })
    }

    /// `repeat 10: min 98 · median 121 · p95 180 · max 190 ms · 0 failed (first cold)`.
    #[must_use]
    pub fn line(&self) -> String {
        let s = &self.stats;
        format!(
            "repeat {}: min {} · median {} · p95 {} · max {} ms · {} failed{}",
            s.n,
            round(s.min),
            round(s.median),
            round(s.p95),
            round(s.max),
            self.failed,
            if s.n > 1 { " (first cold)" } else { "" }
        )
    }
}

fn round(ms: f64) -> String {
    format!("{ms:.0}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn min_median_p95_max() {
        let s = Stats::of(&[5.0, 1.0, 3.0, 2.0, 4.0]).unwrap();
        assert_eq!((s.n, s.min, s.median, s.p95, s.max), (5, 1.0, 3.0, 5.0, 5.0));
        let even = Stats::of(&[10.0, 20.0, 30.0, 40.0]).unwrap();
        assert!((even.median - 25.0).abs() < f64::EPSILON);
    }

    #[test]
    fn p95_on_small_samples_is_the_max_and_on_100_is_the_95th() {
        assert_eq!(Stats::of(&[42.0]).unwrap().p95, 42.0);
        let ten: Vec<f64> = (1..=10).map(f64::from).collect();
        assert_eq!(Stats::of(&ten).unwrap().p95, 10.0);
        let hundred: Vec<f64> = (1..=100).map(f64::from).collect();
        let s = Stats::of(&hundred).unwrap();
        assert_eq!((s.p95, s.median), (95.0, 50.5));
        let twenty: Vec<f64> = (1..=20).map(f64::from).collect();
        assert_eq!(Stats::of(&twenty).unwrap().p95, 19.0);
    }

    #[test]
    fn empty_and_non_finite() {
        assert!(Stats::of(&[]).is_none());
        assert!(Stats::of(&[f64::NAN]).is_none());
        let s = Stats::of(&[f64::NAN, 7.0, f64::INFINITY]).unwrap();
        assert_eq!((s.n, s.max), (1, 7.0));
    }

    #[test]
    fn run_stats_line_failures_and_cold() {
        let mut v = vec![Sample { ms: 190.0, ok: true }];
        v.extend((0..9).map(|i| Sample { ms: 98.0 + f64::from(i) * 4.0, ok: i != 3 }));
        let r = RunStats::of(&v).unwrap();
        assert_eq!(r.failed, 1);
        assert_eq!(r.line(), "repeat 10: min 98 · median 116 · p95 190 · max 190 ms · 1 failed (first cold)");
        assert!((r.cold_extra_ms.unwrap() - (190.0 - 114.0)).abs() < 1e-9);
        let one = RunStats::of(&[Sample { ms: 12.4, ok: true }]).unwrap();
        assert!(one.cold_extra_ms.is_none());
        assert_eq!(one.line(), "repeat 1: min 12 · median 12 · p95 12 · max 12 ms · 0 failed");
        let faster_cold = RunStats::of(&[Sample { ms: 1.0, ok: true }, Sample { ms: 5.0, ok: true }]).unwrap();
        assert!(faster_cold.cold_extra_ms.is_none());
    }
}
