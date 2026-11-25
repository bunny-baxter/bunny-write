//! The YAML frontmatter block at the top of every note.
//!
//! Only flat `key: value` lines are understood, which is all the app writes.
//! Keys it does not know, and anything nested under them, are kept verbatim so
//! metadata written by other tools survives a save.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Document,
    Journal,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Meta {
    pub title: Option<String>,
    pub kind: Kind,
    /// RFC 3339 timestamps, kept as written.
    pub created: Option<String>,
    pub edited: Option<String>,
    /// Lines belonging to keys we don't manage, in their original order.
    pub other: Vec<String>,
}

/// Splits a file into its metadata and body. A file without a frontmatter
/// block is all body.
pub fn parse(text: &str) -> (Meta, &str) {
    let Some((block, body)) = split(text) else {
        return (Meta::default(), text);
    };

    let mut meta = Meta::default();
    for entry in entries(block) {
        if !take_known(&mut meta, &entry) {
            meta.other.extend(entry.iter().map(|line| line.to_string()));
        }
    }
    (meta, body)
}

/// Writes metadata and body back into one file.
pub fn render(meta: &Meta, body: &str) -> String {
    let mut out = String::from("---\n");
    if let Some(title) = &meta.title {
        out.push_str(&format!("title: {}\n", scalar(title)));
    }
    if meta.kind == Kind::Journal {
        out.push_str("type: journal\n");
    }
    if let Some(created) = &meta.created {
        out.push_str(&format!("created: {created}\n"));
    }
    if let Some(edited) = &meta.edited {
        out.push_str(&format!("edited: {edited}\n"));
    }
    for line in &meta.other {
        out.push_str(line);
        out.push('\n');
    }
    out.push_str("---\n");
    out.push_str(body);
    out
}

/// The text between the opening `---` and the closing `---` (or `...`), and
/// everything after the closing line.
fn split(text: &str) -> Option<(&str, &str)> {
    let rest = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))?;

    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\n', '\r']).trim_end();
        if bare == "---" || bare == "..." {
            return Some((&rest[..offset], &rest[offset + line.len()..]));
        }
        offset += line.len();
    }
    None
}

/// Groups the block's lines by top-level key: a key line plus any indented or
/// list lines under it.
fn entries(block: &str) -> Vec<Vec<&str>> {
    let mut entries: Vec<Vec<&str>> = Vec::new();
    for line in block.lines() {
        let continues = line.starts_with([' ', '\t']) || line.starts_with("- ") || line == "-";
        match entries.last_mut() {
            Some(entry) if continues => entry.push(line),
            _ => entries.push(vec![line]),
        }
    }
    entries
}

/// Reads one entry into `meta` if it is a key we manage, in a shape we can
/// round-trip. Returns false to keep the entry verbatim instead.
fn take_known(meta: &mut Meta, entry: &[&str]) -> bool {
    let [line] = entry else { return false };
    let Some((key, value)) = line.split_once(':') else {
        return false;
    };
    let Some(value) = parse_scalar(value) else {
        return false;
    };

    match key {
        "title" => meta.title = Some(value),
        "created" => meta.created = Some(value),
        "edited" => meta.edited = Some(value),
        "type" if value.eq_ignore_ascii_case("journal") => meta.kind = Kind::Journal,
        "type" if value.eq_ignore_ascii_case("document") => meta.kind = Kind::Document,
        _ => return false,
    }
    true
}

/// A single-line YAML scalar: double-quoted, single-quoted or plain. Block
/// scalars and empty values come back as `None`.
fn parse_scalar(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if let Some(inner) = raw.strip_prefix('"') {
        return parse_double_quoted(inner);
    }
    if let Some(inner) = raw.strip_prefix('\'') {
        return parse_single_quoted(inner);
    }
    if raw.is_empty() || raw.starts_with(['|', '>', '[', '{', '&', '*', '!']) {
        return None;
    }
    // In a plain scalar, " #" starts a comment.
    let value = match raw.find(" #") {
        Some(at) => raw[..at].trim_end(),
        None => raw,
    };
    Some(value.to_string())
}

fn parse_double_quoted(inner: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => return trailing_is_comment(chars.as_str()).then_some(out),
            '\\' => match chars.next()? {
                'n' => out.push('\n'),
                't' => out.push('\t'),
                'r' => out.push('\r'),
                '0' => out.push('\0'),
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                ' ' => out.push(' '),
                'x' => out.push(hex_char(&mut chars, 2)?),
                'u' => out.push(hex_char(&mut chars, 4)?),
                'U' => out.push(hex_char(&mut chars, 8)?),
                _ => return None,
            },
            c => out.push(c),
        }
    }
    None
}

fn parse_single_quoted(inner: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = inner.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\'' {
            if chars.peek() == Some(&'\'') {
                chars.next();
                out.push('\'');
            } else {
                let rest: String = chars.collect();
                return trailing_is_comment(&rest).then_some(out);
            }
        } else {
            out.push(c);
        }
    }
    None
}

fn trailing_is_comment(rest: &str) -> bool {
    let rest = rest.trim_start();
    rest.is_empty() || rest.starts_with('#')
}

fn hex_char(chars: &mut std::str::Chars, digits: usize) -> Option<char> {
    let hex: String = chars.by_ref().take(digits).collect();
    if hex.len() != digits {
        return None;
    }
    char::from_u32(u32::from_str_radix(&hex, 16).ok()?)
}

/// Renders a string as a YAML scalar, plain when that is unambiguous and
/// double-quoted otherwise.
fn scalar(value: &str) -> String {
    if needs_quotes(value) {
        let mut out = String::from("\"");
        for c in value.chars() {
            match c {
                '"' => out.push_str("\\\""),
                '\\' => out.push_str("\\\\"),
                '\n' => out.push_str("\\n"),
                '\t' => out.push_str("\\t"),
                '\r' => out.push_str("\\r"),
                c if c.is_control() => out.push_str(&format!("\\u{:04x}", c as u32)),
                c => out.push(c),
            }
        }
        out.push('"');
        out
    } else {
        value.to_string()
    }
}

fn needs_quotes(value: &str) -> bool {
    let Some(first) = value.chars().next() else {
        return true;
    };
    if value != value.trim() || value.chars().any(char::is_control) {
        return true;
    }
    if "-?:,[]{}#&*!|>'\"%@`".contains(first) {
        return true;
    }
    if value.contains(": ") || value.contains(" #") || value.ends_with(':') {
        return true;
    }
    // Words and numbers YAML would read as something other than a string.
    let lower = value.to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "true" | "false" | "yes" | "no" | "on" | "off" | "y" | "n" | "null" | "~"
    ) {
        return true;
    }
    let numeric = value
        .chars()
        .all(|c| c.is_ascii_hexdigit() || "+-._:xXoO".contains(c));
    numeric && value.chars().any(|c| c.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_fields_the_app_writes() {
        let text = "---\ntitle: Grocery ideas\ntype: journal\ncreated: 2026-11-24T20:31:05-08:00\nedited: 2026-11-24T20:45:10-08:00\n---\n# Monday\n";
        let (meta, body) = parse(text);
        assert_eq!(meta.title.as_deref(), Some("Grocery ideas"));
        assert_eq!(meta.kind, Kind::Journal);
        assert_eq!(meta.created.as_deref(), Some("2026-11-24T20:31:05-08:00"));
        assert_eq!(meta.edited.as_deref(), Some("2026-11-24T20:45:10-08:00"));
        assert!(meta.other.is_empty());
        assert_eq!(body, "# Monday\n");
    }

    #[test]
    fn round_trips() {
        let text = "---\ntitle: Grocery ideas\ntype: journal\ncreated: 2026-11-24T20:31:05-08:00\nedited: 2026-11-24T20:45:10-08:00\n---\nBody text\n";
        let (meta, body) = parse(text);
        assert_eq!(render(&meta, body), text);
    }

    #[test]
    fn a_file_without_frontmatter_is_all_body() {
        let (meta, body) = parse("Just some notes\n---\nmore\n");
        assert_eq!(meta, Meta::default());
        assert_eq!(body, "Just some notes\n---\nmore\n");
    }

    #[test]
    fn an_unclosed_block_is_body() {
        let text = "---\ntitle: oops\nno end here\n";
        assert_eq!(parse(text).1, text);
    }

    #[test]
    fn keeps_unknown_keys_and_their_nested_lines() {
        let text = "---\ntitle: T\ntags:\n  - one\n  - two\naliases: [a, b]\ntype: book\n---\nbody";
        let (meta, body) = parse(text);
        assert_eq!(meta.kind, Kind::Document);
        assert_eq!(
            meta.other,
            [
                "tags:",
                "  - one",
                "  - two",
                "aliases: [a, b]",
                "type: book"
            ]
        );
        assert_eq!(render(&meta, body), text);
    }

    #[test]
    fn quotes_titles_that_need_it_and_reads_them_back() {
        for title in [
            "Notes #1",
            "Plan: Q1",
            "- dash first",
            "true",
            "2026",
            "0x1F",
            "say \"hi\"",
            "back\\slash",
            " padded ",
            "",
            "[draft]",
            "it's",
        ] {
            let meta = Meta {
                title: Some(title.into()),
                ..Meta::default()
            };
            let (back, _) = parse(&render(&meta, ""));
            assert_eq!(back.title.as_deref(), Some(title), "title {title:?}");
        }
    }

    #[test]
    fn leaves_ordinary_titles_plain() {
        let meta = Meta {
            title: Some("Grocery ideas, 2026".into()),
            ..Meta::default()
        };
        assert!(render(&meta, "").contains("title: Grocery ideas, 2026\n"));
    }

    #[test]
    fn reads_other_tools_quoting() {
        let (meta, _) = parse("---\ntitle: 'It''s here' # note\n---\n");
        assert_eq!(meta.title.as_deref(), Some("It's here"));
        let (meta, _) = parse("---\ntitle: \"caf\\u00e9\"\n---\n");
        assert_eq!(meta.title.as_deref(), Some("café"));
        let (meta, _) = parse("---\ntitle: Notes #draft\n---\n");
        assert_eq!(meta.title.as_deref(), Some("Notes"));
    }

    #[test]
    fn handles_crlf_files() {
        let (meta, body) = parse("---\r\ntitle: Windows\r\n---\r\nbody\r\n");
        assert_eq!(meta.title.as_deref(), Some("Windows"));
        assert_eq!(body, "body\r\n");
    }
}
