//! The notes folder: one markdown file per document, cached in memory.
//!
//! A document's id is its path relative to the folder, with `/` separators.
//! The cache keeps each file's exact contents, so a filesystem event for a
//! file the app itself just wrote can be told apart from an outside edit.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;

use chrono::{DateTime, Local, SecondsFormat};
use serde::Serialize;

use crate::frontmatter::{self, Kind, Meta};
use crate::search::{self, Hit};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub title: String,
    pub kind: Kind,
    pub created: Option<String>,
    pub edited: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    #[serde(flatten)]
    pub summary: Summary,
    pub body: String,
}

/// What a filesystem event turned out to mean.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    Changed(String),
    Removed(String),
}

struct Entry {
    meta: Meta,
    body: String,
    /// The file's full contents as last read or written.
    raw: String,
    /// When the document was last edited, in milliseconds since the epoch:
    /// the `edited` field, or the file's modification time without one.
    edited_at: i64,
}

pub struct Vault {
    root: PathBuf,
    docs: BTreeMap<String, Entry>,
}

impl Vault {
    pub fn open(root: &Path) -> io::Result<Vault> {
        let root = fs::canonicalize(root)?;
        if !root.is_dir() {
            return Err(io::Error::new(io::ErrorKind::NotADirectory, "not a folder"));
        }
        let mut vault = Vault {
            root,
            docs: BTreeMap::new(),
        };
        vault.rescan();
        Ok(vault)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn contains(&self, id: &str) -> bool {
        self.docs.contains_key(id)
    }

    pub fn summaries(&self) -> Vec<Summary> {
        self.docs
            .iter()
            .map(|(id, entry)| summary(id, entry))
            .collect()
    }

    pub fn get(&self, id: &str) -> Option<Document> {
        let entry = self.docs.get(id)?;
        Some(Document {
            summary: summary(id, entry),
            body: entry.body.clone(),
        })
    }

    /// Writes a document's title and body, stamping `edited`. Does nothing if
    /// neither changed.
    pub fn save(&mut self, id: &str, title: &str, body: &str) -> io::Result<Summary> {
        let path = self.path_of(id)?;
        let entry = self.docs.get(id).ok_or_else(not_found)?;
        let title = clean_title(title);
        if title_of(id, entry) == title && entry.body == body {
            return Ok(summary(id, entry));
        }

        let mut meta = entry.meta.clone();
        meta.title = Some(title);
        meta.edited = Some(now());
        if meta.created.is_none() {
            meta.created = Some(file_created(&path).unwrap_or_else(now));
        }
        let raw = frontmatter::render(&meta, body);
        write_atomic(&path, &raw)?;

        let entry = Entry {
            edited_at: edited_millis(&meta, &path),
            meta,
            body: body.to_string(),
            raw,
        };
        let result = summary(id, &entry);
        self.docs.insert(id.to_string(), entry);
        Ok(result)
    }

    /// Retitles a document and renames its file to match. The returned
    /// summary carries the new id.
    pub fn rename(&mut self, id: &str, title: &str) -> io::Result<Summary> {
        let old_path = self.path_of(id)?;
        let title = clean_title(title);
        let stem = file_stem_for(&title);

        let new_id = if old_path.file_stem().and_then(|s| s.to_str()) == Some(stem.as_str()) {
            id.to_string()
        } else {
            let dir = old_path.parent().ok_or_else(not_found)?;
            let new_path = unique_path(dir, &stem, Some(&old_path));
            fs::rename(&old_path, &new_path)?;
            let new_id = self.id_of(&new_path).ok_or_else(not_found)?;
            let entry = self.docs.remove(id).ok_or_else(not_found)?;
            self.docs.insert(new_id.clone(), entry);
            new_id
        };

        let body = self.docs[&new_id].body.clone();
        self.save(&new_id, &title, &body)
    }

    pub fn create(&mut self, kind: Kind, title: &str) -> io::Result<Document> {
        let path = unique_path(&self.root, &file_stem_for(&clean_title(title)), None);
        let title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();
        let stamp = now();
        let meta = Meta {
            title: Some(title),
            kind,
            created: Some(stamp.clone()),
            edited: Some(stamp),
            other: Vec::new(),
        };
        let raw = frontmatter::render(&meta, "");
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .and_then(|mut file| io::Write::write_all(&mut file, raw.as_bytes()))?;

        let id = self.id_of(&path).ok_or_else(not_found)?;
        self.docs.insert(
            id.clone(),
            Entry {
                edited_at: edited_millis(&meta, &path),
                meta,
                body: String::new(),
                raw,
            },
        );
        Ok(self.get(&id).expect("just inserted"))
    }

    /// Moves a document to the system trash.
    pub fn delete(&mut self, id: &str) -> io::Result<()> {
        let path = self.path_of(id)?;
        #[allow(unused_mut)]
        let mut trash = trash::TrashContext::default();
        // The default asks Finder to do it, which makes macOS prompt for
        // permission to control Finder the first time.
        #[cfg(target_os = "macos")]
        {
            use trash::macos::{DeleteMethod, TrashContextExtMacos};
            trash.set_delete_method(DeleteMethod::NsFileManager);
        }
        trash.delete(&path).map_err(io::Error::other)?;
        self.docs.remove(id);
        Ok(())
    }

    /// Brings the cache up to date with one path the filesystem reported.
    /// `None` means nothing the app needs to react to.
    pub fn refresh(&mut self, path: &Path) -> Option<Change> {
        let id = self.id_of(path)?;
        match fs::read_to_string(path) {
            Ok(raw) => {
                if self.docs.get(&id).is_some_and(|entry| entry.raw == raw) {
                    return None;
                }
                self.docs.insert(id.clone(), entry_from(raw, path));
                Some(Change::Changed(id))
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                self.docs.remove(&id).map(|_| Change::Removed(id))
            }
            Err(_) => None,
        }
    }

    /// Rereads the whole folder, reporting what differs from the cache.
    pub fn rescan(&mut self) -> Vec<Change> {
        let mut found = BTreeMap::new();
        walk(&self.root, &mut |path| {
            if let (Some(id), Ok(raw)) = (self.id_of(path), fs::read_to_string(path)) {
                found.insert(id, (raw, path.to_path_buf()));
            }
        });

        let mut changes: Vec<Change> = self
            .docs
            .keys()
            .filter(|id| !found.contains_key(*id))
            .map(|id| Change::Removed(id.clone()))
            .collect();
        for (id, (raw, path)) in found {
            if self.docs.get(&id).is_some_and(|entry| entry.raw == raw) {
                continue;
            }
            self.docs.insert(id.clone(), entry_from(raw, &path));
            changes.push(Change::Changed(id));
        }
        for change in &changes {
            if let Change::Removed(id) = change {
                self.docs.remove(id);
            }
        }
        changes
    }

    /// When a document was last edited, in milliseconds since the epoch;
    /// 0 for an unknown id. Newer sorts first everywhere documents are listed.
    pub fn edited_at(&self, id: &str) -> i64 {
        self.docs.get(id).map_or(0, |entry| entry.edited_at)
    }

    /// Full-text search. Equally good matches come most recently edited
    /// first.
    pub fn search(&self, query: &str) -> Vec<Hit> {
        let docs = self.docs.iter().map(|(id, entry)| search::Candidate {
            id,
            title: title_of_ref(id, entry),
            kind: entry.meta.kind,
            body: &entry.body,
        });
        search::search(docs, query, |id| std::cmp::Reverse(self.edited_at(id)))
    }

    /// Whether a path is strictly inside the folder with no hidden component
    /// along the way.
    pub fn is_visible(&self, path: &Path) -> bool {
        match path.strip_prefix(&self.root) {
            Ok(relative) => {
                relative.components().next().is_some()
                    && relative.components().all(|c| match c {
                        Component::Normal(part) => !part.to_string_lossy().starts_with('.'),
                        _ => false,
                    })
            }
            Err(_) => false,
        }
    }

    /// The id for a path inside the folder, if it names a visible `.md` file.
    pub fn id_of(&self, path: &Path) -> Option<String> {
        let relative = path.strip_prefix(&self.root).ok()?;
        let mut parts = Vec::new();
        for component in relative.components() {
            let Component::Normal(part) = component else {
                return None;
            };
            let part = part.to_str()?;
            if part.starts_with('.') {
                return None;
            }
            parts.push(part);
        }
        let last = parts.last()?;
        if !last.to_ascii_lowercase().ends_with(".md") {
            return None;
        }
        Some(parts.join("/"))
    }

    fn path_of(&self, id: &str) -> io::Result<PathBuf> {
        let relative = Path::new(id);
        let safe = relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)));
        if !safe || !self.docs.contains_key(id) {
            return Err(not_found());
        }
        Ok(self.root.join(relative))
    }
}

fn entry_from(raw: String, path: &Path) -> Entry {
    let (meta, body) = frontmatter::parse(&raw);
    let body = body.to_string();
    Entry {
        edited_at: edited_millis(&meta, path),
        meta,
        body,
        raw,
    }
}

fn edited_millis(meta: &Meta, path: &Path) -> i64 {
    let stamped = meta
        .edited
        .as_deref()
        .and_then(|edited| DateTime::parse_from_rfc3339(edited).ok())
        .map(|time| time.timestamp_millis());
    stamped
        .or_else(|| {
            let modified = fs::metadata(path).ok()?.modified().ok()?;
            let since = modified.duration_since(SystemTime::UNIX_EPOCH).ok()?;
            i64::try_from(since.as_millis()).ok()
        })
        .unwrap_or(0)
}

fn summary(id: &str, entry: &Entry) -> Summary {
    Summary {
        id: id.to_string(),
        title: title_of(id, entry),
        kind: entry.meta.kind,
        created: entry.meta.created.clone(),
        edited: entry.meta.edited.clone(),
    }
}

/// The frontmatter title, or the file's name when there is none.
fn title_of(id: &str, entry: &Entry) -> String {
    title_of_ref(id, entry).to_string()
}

fn title_of_ref<'a>(id: &'a str, entry: &'a Entry) -> &'a str {
    if let Some(title) = entry.meta.title.as_deref().filter(|t| !t.trim().is_empty()) {
        return title;
    }
    let name = id.rsplit('/').next().unwrap_or(id);
    name.get(..name.len().saturating_sub(3)).unwrap_or(name)
}

fn clean_title(title: &str) -> String {
    let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if title.is_empty() {
        "Untitled".to_string()
    } else {
        title
    }
}

/// A filename stem for a title: characters that filesystems reject or that
/// would hide the file are dropped or replaced.
pub fn file_stem_for(title: &str) -> String {
    let mut stem = String::new();
    for c in title.chars() {
        match c {
            '/' | '\\' | ':' => stem.push('-'),
            '*' | '?' | '"' | '<' | '>' | '|' => {}
            c if c.is_control() => stem.push(' '),
            c => stem.push(c),
        }
    }
    let stem = stem.split_whitespace().collect::<Vec<_>>().join(" ");
    let stem = stem.trim_start_matches('.').trim_end_matches(['.', ' ']);
    let stem: String = stem.chars().take(120).collect();
    let stem = stem.trim_end_matches(['.', ' ']);
    if stem.is_empty() {
        "Untitled".to_string()
    } else {
        stem.to_string()
    }
}

/// `dir/stem.md`, or `dir/stem 2.md` and so on if that is taken. A path
/// that is `except` itself (as on a case-only rename) counts as free.
fn unique_path(dir: &Path, stem: &str, except: Option<&Path>) -> PathBuf {
    let mut n = 1;
    loop {
        let name = if n == 1 {
            format!("{stem}.md")
        } else {
            format!("{stem} {n}.md")
        };
        let candidate = dir.join(name);
        let taken = match fs::symlink_metadata(&candidate) {
            Err(_) => false,
            Ok(_) => !except.is_some_and(|except| same_file(&candidate, except)),
        };
        if !taken {
            return candidate;
        }
        n += 1;
    }
}

#[cfg(unix)]
fn same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::metadata(a), fs::metadata(b)) {
        (Ok(a), Ok(b)) => a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn same_file(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
}

/// Writes through a hidden temporary file and a rename, so a crash mid-write
/// never leaves a half-written note. The temporary file starts as a copy of
/// the original, which keeps its permissions and Finder tags.
pub(crate) fn write_atomic(path: &Path, contents: &str) -> io::Result<()> {
    let dir = path.parent().ok_or_else(not_found)?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(not_found)?;
    let temp = dir.join(format!(".{name}.saving"));
    let result = (|| {
        if path.exists() {
            fs::copy(path, &temp)?;
        }
        let mut file = fs::File::create(&temp)?;
        io::Write::write_all(&mut file, contents.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn walk(dir: &Path, visit: &mut dyn FnMut(&Path)) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let hidden = entry
            .file_name()
            .to_str()
            .is_none_or(|name| name.starts_with('.'));
        if hidden {
            continue;
        }
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => walk(&path, visit),
            Ok(kind) if kind.is_file() => visit(&path),
            _ => {}
        }
    }
}

pub fn now() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Secs, false)
}

fn file_created(path: &Path) -> Option<String> {
    let created = fs::metadata(path).ok()?.created().ok()?;
    Some(DateTime::<Local>::from(created).to_rfc3339_opts(SecondsFormat::Secs, false))
}

pub(crate) fn not_found() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "no such document")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        (dir, vault)
    }

    fn read(vault: &Vault, name: &str) -> String {
        fs::read_to_string(vault.root().join(name)).unwrap()
    }

    #[test]
    fn stems_drop_characters_filesystems_reject() {
        assert_eq!(file_stem_for("Q1/Q2: plan?"), "Q1-Q2- plan");
        assert_eq!(file_stem_for("  ...hidden  "), "hidden");
        assert_eq!(file_stem_for("ends with dot."), "ends with dot");
        assert_eq!(file_stem_for("???"), "Untitled");
        assert_eq!(file_stem_for("tab\tand\nnewline"), "tab and newline");
    }

    #[test]
    fn creates_documents_with_unique_names_and_timestamps() {
        let (_dir, mut vault) = vault();
        let a = vault.create(Kind::Document, "Untitled").unwrap();
        let b = vault.create(Kind::Journal, "Untitled").unwrap();
        assert_eq!(a.summary.id, "Untitled.md");
        assert_eq!(b.summary.id, "Untitled 2.md");
        assert_eq!(b.summary.title, "Untitled 2");
        assert_eq!(b.summary.kind, Kind::Journal);

        let text = read(&vault, "Untitled 2.md");
        let (meta, body) = frontmatter::parse(&text);
        assert_eq!(meta.kind, Kind::Journal);
        assert!(meta.created.is_some() && meta.created == meta.edited);
        assert_eq!(body, "");
    }

    #[test]
    fn saves_body_and_title_and_skips_no_op_saves() {
        let (_dir, mut vault) = vault();
        let id = vault.create(Kind::Document, "Notes").unwrap().summary.id;
        vault.save(&id, "Notes", "- one\n").unwrap();
        let text = read(&vault, "Notes.md");
        assert!(text.ends_with("---\n- one\n"));
        assert!(text.contains("title: Notes\n"));

        fs::write(vault.root().join("Notes.md"), "sentinel").unwrap();
        vault.save(&id, "Notes", "- one\n").unwrap();
        assert_eq!(
            read(&vault, "Notes.md"),
            "sentinel",
            "an unchanged save must not write"
        );
    }

    #[test]
    fn keeps_created_and_unknown_keys_across_saves() {
        let (dir, _) = vault();
        fs::write(
            dir.path().join("Old.md"),
            "---\ntitle: Old\ncreated: 2020-01-01T00:00:00+00:00\ntags: [x]\n---\nbody",
        )
        .unwrap();
        let mut vault = Vault::open(dir.path()).unwrap();
        vault.save("Old.md", "Old", "new body").unwrap();
        let text = read(&vault, "Old.md");
        let (meta, body) = frontmatter::parse(&text);
        assert_eq!(meta.created.as_deref(), Some("2020-01-01T00:00:00+00:00"));
        assert_ne!(meta.edited, None);
        assert_eq!(meta.other, ["tags: [x]"]);
        assert_eq!(body, "new body");
    }

    #[test]
    fn files_without_frontmatter_take_their_title_from_the_name() {
        let (dir, _) = vault();
        fs::create_dir(dir.path().join("sub")).unwrap();
        fs::write(dir.path().join("sub/Plain.md"), "hello").unwrap();
        fs::write(dir.path().join("skip.txt"), "no").unwrap();
        fs::create_dir(dir.path().join(".obsidian")).unwrap();
        fs::write(dir.path().join(".obsidian/x.md"), "hidden").unwrap();

        let vault = Vault::open(dir.path()).unwrap();
        let all = vault.summaries();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].id, "sub/Plain.md");
        assert_eq!(all[0].title, "Plain");
        assert_eq!(vault.get("sub/Plain.md").unwrap().body, "hello");
    }

    #[test]
    fn renames_the_file_with_the_title() {
        let (_dir, mut vault) = vault();
        let id = vault.create(Kind::Document, "Untitled").unwrap().summary.id;
        vault.save(&id, "Untitled", "text").unwrap();
        vault.create(Kind::Document, "Taken").unwrap();

        let renamed = vault.rename(&id, "Taken").unwrap();
        assert_eq!(renamed.id, "Taken 2.md");
        assert_eq!(renamed.title, "Taken");
        assert!(!vault.root().join("Untitled.md").exists());
        assert!(read(&vault, "Taken 2.md").contains("title: Taken\n"));
        assert_eq!(vault.get("Taken 2.md").unwrap().body, "text");
    }

    #[test]
    fn renaming_to_a_different_case_keeps_the_same_file() {
        let (_dir, mut vault) = vault();
        let id = vault.create(Kind::Document, "notes").unwrap().summary.id;
        let renamed = vault.rename(&id, "Notes").unwrap();
        assert_eq!(renamed.id, "Notes.md");
        assert_eq!(vault.summaries().len(), 1);
    }

    #[test]
    fn refresh_ignores_the_apps_own_writes() {
        let (_dir, mut vault) = vault();
        let id = vault.create(Kind::Document, "A").unwrap().summary.id;
        vault.save(&id, "A", "mine").unwrap();
        let path = vault.root().join("A.md");
        assert_eq!(vault.refresh(&path), None);

        fs::write(&path, "---\ntitle: A\n---\ntheirs").unwrap();
        assert_eq!(vault.refresh(&path), Some(Change::Changed(id.clone())));
        assert_eq!(vault.get(&id).unwrap().body, "theirs");

        fs::remove_file(&path).unwrap();
        assert_eq!(vault.refresh(&path), Some(Change::Removed(id)));
        assert!(vault.summaries().is_empty());
    }

    #[test]
    fn rescan_reports_differences() {
        let (_dir, mut vault) = vault();
        vault.create(Kind::Document, "Keep").unwrap();
        vault.create(Kind::Document, "Gone").unwrap();
        fs::remove_file(vault.root().join("Gone.md")).unwrap();
        fs::write(vault.root().join("New.md"), "new").unwrap();
        let mut changes = vault.rescan();
        changes.sort_by_key(|c| format!("{c:?}"));
        assert_eq!(
            changes,
            [
                Change::Changed("New.md".into()),
                Change::Removed("Gone.md".into())
            ]
        );
    }

    #[test]
    fn edited_time_comes_from_the_field_or_else_the_file() {
        let (dir, _) = vault();
        fs::write(
            dir.path().join("Stamped.md"),
            "---\nedited: 2026-11-24T20:00:00-08:00\n---\n",
        )
        .unwrap();
        let plain = dir.path().join("Plain.md");
        fs::write(&plain, "no frontmatter").unwrap();
        let an_hour_later = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_795_582_800);
        fs::File::options()
            .write(true)
            .open(&plain)
            .unwrap()
            .set_modified(an_hour_later)
            .unwrap();

        let vault = Vault::open(dir.path()).unwrap();
        assert_eq!(vault.edited_at("Stamped.md"), 1_795_579_200_000);
        assert_eq!(vault.edited_at("Plain.md"), 1_795_582_800_000);
        assert_eq!(vault.edited_at("missing.md"), 0);
    }

    #[test]
    fn rejects_ids_that_escape_the_folder() {
        let (_dir, mut vault) = vault();
        assert!(vault.save("../outside.md", "x", "y").is_err());
        assert!(vault.save("/etc/passwd", "x", "y").is_err());
    }
}
