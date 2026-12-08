//! EasyList syntax in, WebKit content rules out, through Brave's `adblock` crate
//! (MPL-2.0, used unmodified). macOS only in P1.

use adblock::content_blocking::{CbRule, CbType};
use adblock::lists::{parse_filters, read_list_metadata, ExpiresInterval, ParseOptions};
use adblock::FilterSet;

use super::lists::chunk_rules;

/// WebKit's own cap is 150 000 rules per list; older macOS versions were stricter,
/// so lists are cut well below it.
pub const CHUNK_RULES: usize = 50_000;

/// How many rules (network and cosmetic) `text` parses to.
#[must_use]
pub fn count_rules(text: &str) -> usize {
    let (network, cosmetic) = parse_filters(text.lines(), false, ParseOptions::default());
    network.len() + cosmetic.len()
}

/// The list's own `! Expires`, in hours.
#[must_use]
pub fn expires_hours(text: &str) -> Option<u64> {
    read_list_metadata(text).expires.map(|e| match e {
        ExpiresInterval::Hours(h) => u64::from(h),
        ExpiresInterval::Days(d) => u64::from(d) * 24,
    })
}

/// The lists combined and converted, cut into chunks of rules. Takes the texts by
/// value so they are freed as soon as they are parsed. The chunks stay as rules:
/// [`chunk_json`] turns one into JSON just before it is compiled, so only one JSON
/// string is ever alive.
pub fn to_chunks(texts: Vec<String>) -> Result<Vec<Vec<CbRule>>, String> {
    let mut set = FilterSet::new(true);
    for text in texts {
        set.add_filter_list(text, ParseOptions::default());
    }
    let (rules, _used) = set.into_content_blocking().map_err(|()| "the lists could not be converted to content rules".to_owned())?;
    Ok(chunk_rules(rules, |r| matches!(r.action.typ, CbType::IgnorePreviousRules), CHUNK_RULES))
}

/// One chunk as the JSON array WebKit compiles.
pub fn chunk_json(chunk: &[CbRule]) -> Result<String, String> {
    serde_json::to_string(chunk).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_network_rule_a_cosmetic_rule_and_an_exception_convert() {
        let text = "! Expires: 2 days\n||ads.example^$script\n##.devlab-ad\n@@||ads.example^$domain=ok.example\n";
        assert_eq!(count_rules(text), 3);
        assert_eq!(expires_hours(text), Some(48));
        let chunks = to_chunks(vec![text.to_owned()]).unwrap();
        assert_eq!(chunks.len(), 1);
        let json: serde_json::Value = serde_json::from_str(&chunk_json(&chunks[0]).unwrap()).unwrap();
        let kinds: Vec<&str> = json.as_array().unwrap().iter().filter_map(|r| r["action"]["type"].as_str()).collect();
        assert!(kinds.contains(&"block"), "{kinds:?}");
        assert!(kinds.contains(&"css-display-none"), "{kinds:?}");
        assert!(kinds.contains(&"ignore-previous-rules"), "{kinds:?}");
        assert_eq!(*kinds.last().unwrap(), "ignore-previous-rules", "exceptions come after what they override");
    }

    #[test]
    fn text_that_is_not_a_filter_list_has_no_rules_and_no_chunks() {
        assert_eq!(count_rules("<html><body>Sign in to the hotel wifi</body></html>"), 1, "one line parses as a (useless) network rule");
        assert_eq!(count_rules("! only comments\n! here\n"), 0);
        assert!(to_chunks(vec!["! nothing\n".to_owned()]).unwrap().is_empty());
    }
}
