//! Case-insensitive full-text search over titles and bodies.
//!
//! Every word of the query must appear somewhere in the document (title or
//! body). Documents whose title matches rank first, so the search box also
//! works as a quick switcher.

use serde::Serialize;

use crate::frontmatter::Kind;

pub struct Candidate<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub kind: Kind,
    pub body: &'a str,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub id: String,
    pub title: String,
    pub kind: Kind,
    pub title_match: bool,
    pub snippets: Vec<Snippet>,
}

/// A piece of one body line around a match. `from` and `to` are UTF-16
/// offsets into the body, which is how the editor counts positions.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub before: String,
    pub matched: String,
    pub after: String,
    pub from: usize,
    pub to: usize,
}

const MAX_HITS: usize = 50;
const MAX_SNIPPETS: usize = 3;
const CONTEXT_CHARS: usize = 40;

/// `rank` orders equally good matches, lower first.
pub fn search<'a, R: Ord>(
    docs: impl Iterator<Item = Candidate<'a>>,
    query: &str,
    rank: impl Fn(&str) -> R,
) -> Vec<Hit> {
    let phrase = Folded::new(query.trim());
    let words: Vec<String> = query
        .split_whitespace()
        .map(|w| Folded::new(w).text)
        .collect();
    if words.is_empty() {
        return Vec::new();
    }

    let mut scored = Vec::new();
    for doc in docs {
        let title = Folded::new(doc.title);
        let body = Folded::new(doc.body);
        let all_found = words
            .iter()
            .all(|w| title.text.contains(w.as_str()) || body.text.contains(w.as_str()));
        if !all_found {
            continue;
        }

        let score = if title.text.contains(&phrase.text) {
            if title.text.starts_with(&phrase.text) {
                0
            } else {
                1
            }
        } else if words.iter().all(|w| title.text.contains(w.as_str())) {
            2
        } else if words.iter().any(|w| title.text.contains(w.as_str())) {
            3
        } else {
            4
        };

        let hit = Hit {
            id: doc.id.to_string(),
            title: doc.title.to_string(),
            kind: doc.kind,
            title_match: score < 4,
            snippets: snippets(doc.body, &body, &phrase.text, &words),
        };
        scored.push((score, rank(doc.id), doc.title.to_lowercase(), hit));
    }

    scored.sort_by(|a, b| (a.0, &a.1, &a.2).cmp(&(b.0, &b.1, &b.2)));
    scored
        .into_iter()
        .take(MAX_HITS)
        .map(|(.., hit)| hit)
        .collect()
}

/// Up to a few matches in the body, preferring the whole phrase, then the
/// longest word, one per line.
fn snippets(body: &str, folded: &Folded, phrase: &str, words: &[String]) -> Vec<Snippet> {
    let mut needles: Vec<&str> = vec![phrase];
    let mut longest: Vec<&str> = words.iter().map(String::as_str).collect();
    longest.sort_by_key(|w| std::cmp::Reverse(w.len()));
    needles.extend(longest);

    for needle in needles {
        if needle.is_empty() {
            continue;
        }
        let mut found = Vec::new();
        let mut last_line_start = None;
        for (at, _) in folded.text.match_indices(needle) {
            let start = folded.original(at);
            let end = folded.original(at + needle.len()).max(start);
            let line_start = body[..start].rfind('\n').map_or(0, |i| i + 1);
            if last_line_start == Some(line_start) {
                continue;
            }
            last_line_start = Some(line_start);
            found.push(snippet(body, start, end, line_start));
            if found.len() == MAX_SNIPPETS {
                break;
            }
        }
        if !found.is_empty() {
            return found;
        }
    }
    Vec::new()
}

fn snippet(body: &str, start: usize, end: usize, line_start: usize) -> Snippet {
    let line_end = body[end..].find('\n').map_or(body.len(), |i| end + i);

    let before_all = &body[line_start..start];
    let before_chars: Vec<char> = before_all.chars().collect();
    let before = if before_chars.len() > CONTEXT_CHARS {
        let kept: String = before_chars[before_chars.len() - CONTEXT_CHARS..]
            .iter()
            .collect();
        format!("…{}", kept.trim_start())
    } else {
        before_all.trim_start().to_string()
    };

    let after_all = &body[end..line_end];
    let after = if after_all.chars().count() > CONTEXT_CHARS {
        let kept: String = after_all.chars().take(CONTEXT_CHARS).collect();
        format!("{}…", kept.trim_end())
    } else {
        after_all.trim_end().to_string()
    };

    let from = utf16_len(&body[..start]);
    Snippet {
        before,
        matched: body[start..end].to_string(),
        after,
        from,
        to: from + utf16_len(&body[start..end]),
    }
}

fn utf16_len(s: &str) -> usize {
    s.chars().map(char::len_utf16).sum()
}

/// Lowercased text that remembers where each of its bytes came from, since
/// lowercasing can change a character's length.
struct Folded {
    text: String,
    /// For each byte of `text` (plus one past the end), the byte offset of the
    /// original character it came from.
    origin: Vec<usize>,
}

impl Folded {
    fn new(original: &str) -> Folded {
        let mut text = String::with_capacity(original.len());
        let mut origin = Vec::with_capacity(original.len() + 1);
        for (at, c) in original.char_indices() {
            for lower in c.to_lowercase() {
                text.push(lower);
                origin.extend(std::iter::repeat_n(at, lower.len_utf8()));
            }
        }
        origin.push(original.len());
        Folded { text, origin }
    }

    fn original(&self, folded_at: usize) -> usize {
        self.origin[folded_at]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn docs<'a>(items: &'a [(&'a str, &'a str, &'a str)]) -> impl Iterator<Item = Candidate<'a>> {
        items.iter().map(|(id, title, body)| Candidate {
            id,
            title,
            kind: Kind::Document,
            body,
        })
    }

    fn ids(hits: &[Hit]) -> Vec<&str> {
        hits.iter().map(|h| h.id.as_str()).collect()
    }

    #[test]
    fn every_word_must_appear_somewhere() {
        let items = [
            ("a", "Groceries", "milk and eggs"),
            ("b", "Errands", "buy milk"),
            ("c", "Other", "nothing"),
        ];
        let hits = search(docs(&items), "MILK eggs", |_| 0);
        assert_eq!(ids(&hits), ["a"]);
        // Equal matches fall back to title order.
        let hits = search(docs(&items), "milk", |_| 0);
        assert_eq!(ids(&hits), ["b", "a"]);
    }

    #[test]
    fn title_matches_rank_first_then_by_recency() {
        let items = [
            ("body", "Notes", "a plan for the garden"),
            ("inner", "My garden", ""),
            ("prefix", "Garden plan", ""),
            ("older", "Garden", ""),
        ];
        let recency = |id: &str| match id {
            "prefix" => 1,
            "older" => 2,
            _ => 0,
        };
        let hits = search(docs(&items), "garden", recency);
        assert_eq!(ids(&hits), ["prefix", "older", "inner", "body"]);
        assert!(hits[0].title_match);
        assert!(!hits[3].title_match);
    }

    #[test]
    fn snippets_point_at_the_match_in_utf16() {
        let body = "first line\n🐇 hops over the lazy dog\nlast";
        let items = [("a", "T", body)];
        let hits = search(docs(&items), "LAZY", |_| 0);
        let s = &hits[0].snippets[0];
        assert_eq!(s.before, "🐇 hops over the ");
        assert_eq!(s.matched, "lazy");
        assert_eq!(s.after, " dog");
        let utf16: Vec<u16> = body.encode_utf16().collect();
        assert_eq!(String::from_utf16(&utf16[s.from..s.to]).unwrap(), "lazy");
    }

    #[test]
    fn snippets_prefer_the_phrase_and_take_one_per_line() {
        let body = "red apple red\nthe red apple again\napple";
        let items = [("a", "T", body)];
        let hits = search(docs(&items), "red apple", |_| 0);
        let matched: Vec<_> = hits[0]
            .snippets
            .iter()
            .map(|s| s.matched.as_str())
            .collect();
        assert_eq!(matched, ["red apple", "red apple"]);
    }

    #[test]
    fn long_lines_are_trimmed_around_the_match() {
        let body = format!("{} needle {}", "x".repeat(100), "y".repeat(100));
        let items = [("a", "T", body.as_str())];
        let s = &search(docs(&items), "needle", |_| 0)[0].snippets[0];
        assert!(s.before.starts_with('…') && s.after.ends_with('…'));
        assert!(s.before.chars().count() <= CONTEXT_CHARS + 1);
    }

    #[test]
    fn folding_maps_back_through_length_changes() {
        // 'İ' lowercases to two characters.
        let body = "İstanbul trip";
        let items = [("a", "T", body)];
        let s = &search(docs(&items), "trip", |_| 0)[0].snippets[0];
        assert_eq!(s.matched, "trip");
        assert_eq!(s.before, "İstanbul ");
    }

    #[test]
    fn an_empty_query_finds_nothing() {
        let items = [("a", "T", "body")];
        assert!(search(docs(&items), "   ", |_| 0).is_empty());
    }
}
