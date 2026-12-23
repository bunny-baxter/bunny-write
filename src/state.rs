//! Per-folder app state: which documents are pinned and the order they were
//! last opened in (so the app can reopen where you left off). It lives in the
//! notes folder, so it syncs along with it.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::external::Externals;
use crate::vault::{Summary, Vault};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct VaultState {
    #[serde(default)]
    pub pinned: Vec<String>,
    /// Most recently opened first.
    #[serde(default)]
    pub recent: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub pinned: Vec<Summary>,
    /// Everything not pinned, most recently edited first.
    pub all: Vec<Summary>,
    /// The document opened most recently, pinned or not.
    pub last_opened: Option<String>,
    /// Files open from outside the folder, in the order they were opened.
    pub external: Vec<Summary>,
}

impl VaultState {
    pub fn path(root: &Path) -> PathBuf {
        root.join(".bunny-write").join("state.json")
    }

    pub fn load(root: &Path) -> VaultState {
        fs::read_to_string(Self::path(root))
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, root: &Path) -> io::Result<()> {
        let path = Self::path(root);
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        let text = serde_json::to_string_pretty(self).map_err(io::Error::other)?;
        fs::write(path, text + "\n")
    }

    pub fn opened(&mut self, id: &str) {
        self.recent.retain(|r| r != id);
        self.recent.insert(0, id.to_string());
    }

    pub fn set_pinned(&mut self, id: &str, pinned: bool) {
        let present = self.pinned.iter().any(|p| p == id);
        if pinned && !present {
            self.pinned.push(id.to_string());
        } else if !pinned {
            self.pinned.retain(|p| p != id);
        }
    }

    pub fn renamed(&mut self, old: &str, new: &str) {
        for id in self.pinned.iter_mut().chain(self.recent.iter_mut()) {
            if id == old {
                *id = new.to_string();
            }
        }
    }

    pub fn removed(&mut self, id: &str) {
        self.pinned.retain(|p| p != id);
        self.recent.retain(|r| r != id);
    }

    /// Drops ids for documents that no longer exist. Returns whether anything
    /// changed.
    pub fn prune(&mut self, vault: &Vault) -> bool {
        let before = (self.pinned.len(), self.recent.len());
        self.pinned.retain(|id| vault.contains(id));
        self.recent.retain(|id| vault.contains(id));
        before != (self.pinned.len(), self.recent.len())
    }

    pub fn listing(&self, vault: &Vault, external: &Externals) -> Listing {
        let mut all = vault.summaries();
        let pinned = self
            .pinned
            .iter()
            .filter_map(|id| all.iter().find(|doc| &doc.id == id).cloned())
            .collect();
        all.retain(|doc| !self.pinned.contains(&doc.id));
        all.sort_by(|a, b| {
            vault
                .edited_at(&b.id)
                .cmp(&vault.edited_at(&a.id))
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });
        let last_opened = self.recent.iter().find(|id| vault.contains(id)).cloned();
        Listing {
            pinned,
            all,
            last_opened,
            external: external.summaries(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(docs: &[Summary]) -> Vec<&str> {
        docs.iter().map(|d| d.title.as_str()).collect()
    }

    #[test]
    fn lists_pinned_separately_and_the_rest_by_last_edit() {
        let dir = tempfile::tempdir().unwrap();
        for (title, day) in [("A", 21), ("B", 23), ("C", 24), ("D", 22), ("E", 23)] {
            let text = format!("---\ntitle: {title}\nedited: 2026-11-{day}T09:00:00-08:00\n---\n");
            fs::write(dir.path().join(format!("{title}.md")), text).unwrap();
        }
        let vault = Vault::open(dir.path()).unwrap();
        let mut state = VaultState::default();
        state.opened("D.md");
        state.opened("A.md");
        state.set_pinned("C.md", true);

        let listing = state.listing(&vault, &Externals::default());
        assert_eq!(titles(&listing.pinned), ["C"]);
        // Opening doesn't move a document; ties go by title.
        assert_eq!(titles(&listing.all), ["B", "E", "D", "A"]);
        assert_eq!(listing.last_opened.as_deref(), Some("A.md"));
    }

    #[test]
    fn follows_renames_and_removals() {
        let mut state = VaultState::default();
        state.opened("old.md");
        state.set_pinned("old.md", true);
        state.renamed("old.md", "new.md");
        assert_eq!(state.pinned, ["new.md"]);
        assert_eq!(state.recent, ["new.md"]);
        state.removed("new.md");
        assert_eq!(state, VaultState::default());
    }

    #[test]
    fn round_trips_through_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let mut state = VaultState::default();
        state.opened("x.md");
        state.save(dir.path()).unwrap();
        assert_eq!(VaultState::load(dir.path()), state);
    }
}
