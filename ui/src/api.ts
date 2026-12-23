// Typed wrappers around the Rust commands in src/main.rs.

import { invoke } from "@tauri-apps/api/core";

export type Kind = "document" | "journal";

export interface Summary {
  /** Path relative to the notes folder, e.g. "Groceries.md", or an absolute
   * path for an external file. */
  id: string;
  title: string;
  kind: Kind;
  created: string | null;
  edited: string | null;
}

export interface Doc extends Summary {
  body: string;
}

export interface Listing {
  pinned: Summary[];
  all: Summary[];
  lastOpened: string | null;
  /** Files open from outside the notes folder. */
  external: Summary[];
}

/** Whether an id is for a file outside the notes folder. */
export function isExternal(id: string): boolean {
  return /^(\/|\\\\|[a-z]:\\)/i.test(id);
}

export interface Snippet {
  before: string;
  matched: string;
  after: string;
  /** UTF-16 offsets into the body, as the editor counts. */
  from: number;
  to: number;
}

export interface Hit {
  id: string;
  title: string;
  kind: Kind;
  titleMatch: boolean;
  snippets: Snippet[];
}

export interface VaultChanged {
  changed: string[];
  removed: string[];
}

export const api = {
  currentFolder: () => invoke<string | null>("current_folder"),
  openFolder: (path: string) => invoke<string>("open_folder", { path }),
  list: () => invoke<Listing>("list_documents"),
  open: (id: string) => invoke<Doc>("open_document", { id }),
  save: (id: string, title: string, body: string) => invoke<Summary>("save_document", { id, title, body }),
  rename: (id: string, title: string) => invoke<Summary>("rename_document", { id, title }),
  create: (kind: Kind) => invoke<Doc>("create_document", { kind }),
  remove: (id: string) => invoke<void>("delete_document", { id }),
  setPinned: (id: string, pinned: boolean) => invoke<void>("set_pinned", { id, pinned }),
  /** Returns the file's id, which is a note's if it's in the notes folder. */
  openExternal: (path: string) => invoke<string>("open_external", { path }),
  closeExternal: (id: string) => invoke<void>("close_external", { id }),
  search: (query: string) => invoke<Hit[]>("search", { query }),
  quit: () => invoke<void>("quit"),
};
