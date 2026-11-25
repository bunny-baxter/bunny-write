# Bunny Write — Spec V1

A personal note-taking desktop app, somewhere between Obsidian and Logseq. This
spec is frozen once V1 is built; later changes go in a new `SPEC_V2.md` rather
than edits here.

## Stack

- **Tauri 2.** The Rust side owns files, metadata, search and app state.
- **CodeMirror 6** in the webview is the editor, with a Lezer markdown parser.
  The rest of the UI (sidebar, title, buttons) is plain TypeScript and CSS.
- **macOS first**, with ⌘ shortcuts. Nothing should rule out Windows or Linux
  later.

## Look

- Dark color scheme only. No light mode.
- Body text in a proportional serif. Code is monospace.
- Markdown control characters (`#`, `**`, `-`, `[ ]`, `>`, `` ` `` …) stay
  visible, dimmed, so the styled text stands out. They never hide.
- The app has its own custom icon.

## Storage

- On first launch you choose a notes folder. You can change it later.
- One plain `.md` file per document, in that folder.
- Each file begins with a YAML frontmatter block:

  ```yaml
  ---
  title: Grocery ideas
  type: journal            # present only for journals
  created: 2026-11-24T20:31:05-08:00
  edited: 2026-11-24T20:45:10-08:00
  ---
  ```

  `created` and `edited` are kept up to date but not shown in the editor.
  Unknown keys are preserved.
- The filename comes from the title. Renaming a document renames its file;
  a clashing name gets a number (`Untitled 2.md`).
- The frontmatter is hidden in the editor. The title is a large editable field
  above the text.
- Saving is automatic. There is no save button.
- If a file changes outside the app, the app picks up the change and reloads
  the open document.
- Pinned documents and the recently-opened order live in a small state file
  inside the notes folder (`.bunny-write/state.json`), so they sync with it.

## Documents

There are two types, chosen when the document is created and not changeable
afterwards.

### Ordinary documents

Freeform markdown. There is one level of header below the title: a line
starting with any number of `#` is a **section header**. The file keeps the
number of `#` you typed.

### Journals

Like ordinary documents, plus **date headers** above the section headers.

- A date header is a header whose text is a date written like
  `Tuesday, November 24, 2026`. Any other header is a section header.
- Date sections run **newest at the top**.
- A button at the top of the journal adds a new date section: the day after
  the newest date, or today if every date is in the past. Its label reads
  "Add today", then "Add tomorrow", then "Add Thursday, November 26", and so
  on. The new section goes above the others and the cursor lands in it.

## Editor

### Markdown styled as you type

- Section headers and journal date headers
- `**bold**`, `*italic*`, `~~strikethrough~~`
- `` `inline code` `` and ```` ``` ```` fenced code blocks (monospace, with
  syntax colors for known languages)
- `[text](https://…)` links and bare URLs. ⌘-click opens them in the browser.
- `>` block quotes
- `>>>` fenced block quotes: a line of `>>>` opens a quote and the next `>>>`
  line closes it. This is not standard markdown (GitLab has it); other apps
  render the fence as an empty nested quote.
- `---` horizontal rules
- Bulleted lists, numbered lists and checklists, all nestable

Setext headers (text underlined with `===`/`---`), indented code blocks and
raw HTML blocks are not recognized, so `---` is always a rule and indenting a
line never turns it into code.

### Lists and checklists

- **Tab** on a plain line turns it into a bullet (`- `). On a list item it
  indents the item, with its children, one level, never more than one level
  deeper than the item above. Tab and Shift+Tab work on every line of a
  selection. Inside a code block Tab inserts a tab.
- **Shift+Tab** outdents an item (with its children). At the top level it
  removes the bullet.
- Indentation is stored as tab characters.
- **Enter** continues the list: a new bullet, a new unchecked `- [ ]`, or the
  next number. Enter on an empty item outdents it, and at the top level ends
  the list.
- Numbered lists renumber themselves.
- Typing `[ ]` at the start of a line writes `- [ ]`: a standard GFM checkbox,
  shown exactly as it is in the file.
- Clicking the `[ ]` toggles it to `[x]` and back. **⌘Enter** toggles the
  checkbox on the current line.
- A checked item is dimmed.

### Other

- Undo/redo, spellcheck.
- ⌘F finds within the open document.

## Sidebar

From top to bottom:

1. **Search box.** ⌘K focuses it from anywhere.
2. **Pinned** documents, in the order they were pinned.
3. **All documents**, most recently opened first. Pinned documents appear
   only under Pinned, not here.

- Journals get a small icon.
- A ＋ button creates a document or a journal. ⌘N creates a document, ⌘⇧N a
  journal.
- Right-clicking a document offers Pin/Unpin, Rename and Delete. Delete
  moves the file to the macOS Trash.

### Search

- Searches titles and text as you type, ignoring case. Every word of the query
  must appear in the document.
- Title matches rank first, so the box doubles as a quick switcher.
- While there is a query, the results replace the lists. Each shows the title
  and a snippet around the match.
- ↑/↓ moves through results, Enter or a click opens one at the match, Esc
  clears the search and returns to the editor.

## Not in V1

- Links between documents and backlinks
- Folding, moving items with keys, drag to reorder
- Images and attachments
- Changing a document's type
- Light mode
