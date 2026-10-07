//! Dates and durations as the web writes them, into the integers §6.2 wants.

use chrono::{DateTime, NaiveDate, NaiveDateTime};

/// `datePublished`, `uploadDate`, `article:published_time`, `<time datetime>`
/// → Unix seconds. Accepts RFC 3339 with any offset, a naive date-time (read as
/// UTC — the page gave no offset, and inventing one would be a guess by hours
/// where reading it as UTC is a guess by hours too, but a stated one), and a
/// bare date (midnight UTC).
pub(crate) fn unix_seconds(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        return Some(dt.timestamp());
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            return Some(ndt.and_utc().timestamp());
        }
    }
    if let Ok(d) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        return d.and_hms_opt(0, 0, 0).map(|ndt| ndt.and_utc().timestamp());
    }
    None
}

/// ISO 8601 duration (`PT3M33S`, `PT1H40M`, `P1DT2H`) → seconds. Years and
/// months are refused: their length is not a number.
pub(crate) fn duration_seconds(raw: &str) -> Option<u64> {
    let s = raw.trim();
    let rest = s.strip_prefix('P')?;
    let (date_part, time_part) = match rest.split_once('T') {
        Some((d, t)) => (d, Some(t)),
        None => (rest, None),
    };
    let mut total: u64 = 0;
    let mut saw_component = false;
    let mut consume = |part: &str, units: &[(char, u64)]| -> Option<()> {
        let mut num = String::new();
        for c in part.chars() {
            if c.is_ascii_digit() || c == '.' {
                num.push(c);
            } else {
                let (_, mult) = units.iter().find(|(u, _)| *u == c)?;
                let n: f64 = num.parse().ok()?;
                total = total.checked_add((n * *mult as f64).round() as u64)?;
                num.clear();
                saw_component = true;
            }
        }
        num.is_empty().then_some(())
    };
    consume(date_part, &[('D', 86_400), ('W', 604_800)])?;
    if let Some(t) = time_part {
        consume(t, &[('H', 3_600), ('M', 60), ('S', 1)])?;
    }
    saw_component.then_some(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc3339_in_any_offset() {
        assert_eq!(unix_seconds("2025-05-26T00:38:27.819Z"), Some(1_748_219_907));
        assert_eq!(unix_seconds("2026-10-07T05:30:01+02:00"), Some(1_791_343_801));
        assert_eq!(unix_seconds("2009-10-24T23:57:33-07:00"), Some(1_256_453_853));
    }

    #[test]
    fn naive_and_date_only_forms_are_read_as_utc() {
        assert_eq!(unix_seconds("2019-06-27"), Some(1_561_593_600));
        assert_eq!(unix_seconds("2019-06-27T14:22:10"), Some(1_561_645_330));
        assert_eq!(unix_seconds("yesterday"), None);
        assert_eq!(unix_seconds(""), None);
    }

    #[test]
    fn iso_durations() {
        assert_eq!(duration_seconds("PT3M33S"), Some(213));
        assert_eq!(duration_seconds("PT1H40M"), Some(6000));
        assert_eq!(duration_seconds("P1DT2H"), Some(93_600));
        assert_eq!(duration_seconds("PT0S"), Some(0));
        assert_eq!(duration_seconds("P1M"), None, "a month is not a number of seconds");
        assert_eq!(duration_seconds("3:33"), None);
        assert_eq!(duration_seconds("P"), None);
    }
}
