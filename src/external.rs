//! Markdown files opened from outside the notes folder.
//!
//! These belong to something else (a code repository, say), so the app treats
//! them as plain text: the editor shows the whole file, frontmatter included,
//! and saving writes back exactly that. Nothing is stamped, titled or renamed.
//!
//! A file's id is its absolute path, which can't clash with a note's id, as
//! those are relative to the notes folder.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::frontmatter::Kind;
use crate::vault::{Change, Document, Summary, not_found, write_atomic};

const BOM: char = '\u{feff}';

/// A file's text as the editor has it (`\n` line endings, no byte order mark)
/// and what it takes to turn that back into the file.
#[derive(Debug, Clone, PartialEq)]
struct Content {
    body: String,
    bom: bool,
    crlf: bool,
}

impl Content {
    fn read(path: &Path) -> io::Result<Content> {
        match fs::read_to_string(path) {
            Ok(raw) => Ok(Content::parse(&raw)),
            Err(err) if err.kind() == io::ErrorKind::InvalidData => {
                Err(io::Error::new(err.kind(), "the file isn't UTF-8 text"))
            }
            Err(err) => Err(err),
        }
    }

    fn parse(raw: &str) -> Content {
        let text = raw.strip_prefix(BOM);
        let bom = text.is_some();
        let text = text.unwrap_or(raw);
        let crlf = text.matches("\r\n").count() * 2 > text.matches('\n').count();
        Content {
            body: text.replace("\r\n", "\n").replace('\r', "\n"),
            bom,
            crlf,
        }
    }

    fn render(&self) -> String {
        let mut raw = String::new();
        if self.bom {
            raw.push(BOM);
        }
        if self.crlf {
            raw.push_str(&self.body.replace('\n', "\r\n"));
        } else {
            raw.push_str(&self.body);
        }
        raw
    }
}

struct File {
    id: String,
    path: PathBuf,
    content: Content,
}

impl File {
    fn summary(&self) -> Summary {
        let name = self.path.file_name().unwrap_or(self.path.as_os_str());
        Summary {
            id: self.id.clone(),
            title: name.to_string_lossy().into_owned(),
            kind: Kind::Document,
            created: None,
            edited: None,
        }
    }
}

/// The external files that are open, in the order they were opened.
#[derive(Default)]
pub struct Externals {
    files: Vec<File>,
}

impl Externals {
    /// Reopens the files from last time, leaving out any that are gone.
    pub fn restore(paths: &[PathBuf]) -> Externals {
        let mut externals = Externals::default();
        for path in paths {
            let _ = externals.open(path);
        }
        externals
    }

    /// Opens a file, or rereads it if it is open already. Returns its id.
    pub fn open(&mut self, path: &Path) -> io::Result<String> {
        let path = fs::canonicalize(path)?;
        let content = Content::read(&path)?;
        let id = path
            .to_str()
            .ok_or_else(|| io::Error::other("the file's path isn't valid text"))?
            .to_string();
        match self.files.iter_mut().find(|file| file.id == id) {
            Some(file) => file.content = content,
            None => self.files.push(File {
                id: id.clone(),
                path,
                content,
            }),
        }
        Ok(id)
    }

    /// Takes a file off the list. The file itself is left alone.
    pub fn close(&mut self, id: &str) {
        self.files.retain(|file| file.id != id);
    }

    /// Closes every file for which `keep` is false.
    pub fn retain(&mut self, keep: impl Fn(&Path) -> bool) {
        self.files.retain(|file| keep(&file.path));
    }

    pub fn contains(&self, id: &str) -> bool {
        self.files.iter().any(|file| file.id == id)
    }

    pub fn paths(&self) -> Vec<PathBuf> {
        self.files.iter().map(|file| file.path.clone()).collect()
    }

    pub fn summaries(&self) -> Vec<Summary> {
        self.files.iter().map(File::summary).collect()
    }

    /// A file's current contents, straight from disk.
    pub fn read(&mut self, id: &str) -> io::Result<Document> {
        let file = self.find(id)?;
        file.content = Content::read(&file.path)?;
        Ok(Document {
            summary: file.summary(),
            body: file.content.body.clone(),
        })
    }

    pub fn save(&mut self, id: &str, body: &str) -> io::Result<Summary> {
        let file = self.find(id)?;
        if file.content.body != body {
            let content = Content {
                body: body.to_string(),
                ..file.content.clone()
            };
            write_atomic(&file.path, &content.render()).map_err(|err| {
                let name = file.summary().title;
                io::Error::new(err.kind(), format!("Couldn't save {name}: {err}"))
            })?;
            file.content = content;
        }
        Ok(file.summary())
    }

    /// Catches up with one path the filesystem reported. `None` means it isn't
    /// an open file, or hasn't changed. A file that is gone is closed.
    pub fn refresh(&mut self, path: &Path) -> Option<Change> {
        let at = self.files.iter().position(|file| file.path == path)?;
        match Content::read(path) {
            Ok(content) if content == self.files[at].content => None,
            Ok(content) => {
                self.files[at].content = content;
                Some(Change::Changed(self.files[at].id.clone()))
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                Some(Change::Removed(self.files.remove(at).id))
            }
            Err(_) => None,
        }
    }

    pub fn rescan(&mut self) -> Vec<Change> {
        let paths = self.paths();
        paths.iter().filter_map(|path| self.refresh(path)).collect()
    }

    fn find(&mut self, id: &str) -> io::Result<&mut File> {
        self.files
            .iter_mut()
            .find(|file| file.id == id)
            .ok_or_else(not_found)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(dir: &tempfile::TempDir, name: &str, contents: &str) -> PathBuf {
        let path = fs::canonicalize(dir.path()).unwrap().join(name);
        fs::write(&path, contents).unwrap();
        path
    }

    #[test]
    fn saving_changes_only_what_was_edited() {
        let dir = tempfile::tempdir().unwrap();
        let raw = "---\nname: tool\ntitle: Tool\n---\n\n# Tool\n";
        let path = file(&dir, "README.md", raw);
        let mut externals = Externals::default();
        let id = externals.open(&path).unwrap();

        let doc = externals.read(&id).unwrap();
        assert_eq!(doc.summary.title, "README.md");
        assert_eq!(doc.body, raw);

        externals.save(&id, &format!("{raw}More.")).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), format!("{raw}More."));
    }

    #[test]
    fn keeps_windows_line_endings_and_byte_order_mark() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(&dir, "a.md", "\u{feff}one\r\ntwo\r\n");
        let mut externals = Externals::default();
        let id = externals.open(&path).unwrap();
        assert_eq!(externals.read(&id).unwrap().body, "one\ntwo\n");

        externals.save(&id, "one\n2\n").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "\u{feff}one\r\n2\r\n");
    }

    #[cfg(unix)]
    #[test]
    fn keeps_permissions_and_symlinks() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = tempfile::tempdir().unwrap();
        let path = file(&dir, "real.md", "one");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        let link = path.with_file_name("link.md");
        symlink(&path, &link).unwrap();

        let mut externals = Externals::default();
        let id = externals.open(&link).unwrap();
        externals.save(&id, "two").unwrap();

        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::read_to_string(&path).unwrap(), "two");
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn follows_outside_changes_but_not_its_own() {
        let dir = tempfile::tempdir().unwrap();
        let path = file(&dir, "a.md", "one");
        let mut externals = Externals::default();
        let id = externals.open(&path).unwrap();

        externals.save(&id, "two").unwrap();
        assert_eq!(externals.refresh(&path), None);

        fs::write(&path, "three").unwrap();
        assert_eq!(externals.refresh(&path), Some(Change::Changed(id.clone())));

        fs::remove_file(&path).unwrap();
        assert_eq!(externals.refresh(&path), Some(Change::Removed(id.clone())));
        assert!(!externals.contains(&id));
    }

    #[test]
    fn opens_each_file_once_and_skips_missing_ones_on_restore() {
        let dir = tempfile::tempdir().unwrap();
        let a = file(&dir, "a.md", "a");
        let b = file(&dir, "b.md", "b");
        let gone = a.with_file_name("gone.md");
        let mut externals = Externals::restore(&[b.clone(), gone, a.clone()]);
        externals.open(&b).unwrap();
        assert_eq!(externals.paths(), [b.clone(), a.clone()]);

        externals.close(b.to_str().unwrap());
        assert_eq!(externals.paths(), [a]);
        assert!(b.exists());
    }
}
