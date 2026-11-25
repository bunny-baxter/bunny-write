# Bunny Write

A personal markdown note-taking app: a sidebar of documents and journals, and
an editor that styles markdown as you type while keeping the control
characters visible but dimmed. Tauri 2 (Rust) around a CodeMirror 6 editor.

What it should do is in `SPEC_V1.md`, with the changes in `SPEC_V2.md`,
`SPEC_V3.md` and `SPEC_V4.md` on top, in that order. All are frozen: new
requirements go in a new `SPEC_V5.md`, not edits to an old spec.

## Layout

| Path | What it holds |
| --- | --- |
| `src/main.rs` | Tauri shell: commands, the folder watcher, quit handling, the test hook. |
| `src/vault.rs` | The notes folder: read, save, rename, create, trash, refresh from disk. |
| `src/frontmatter.rs` | The YAML block at the top of each file. |
| `src/search.rs` | Full-text search with UTF-16 snippet offsets. |
| `src/state.rs` | Pins and the last-opened document, stored in `<folder>/.bunny-write/state.json`; the sidebar listing. |
| `ui/src/app.ts` | The frontend controller: opening, autosave, renames, menus, shortcuts. |
| `ui/src/sidebar.ts` | Search box, pinned and all-documents lists, search results. |
| `ui/src/editor/lists.ts` | Tab / Shift+Tab / Enter on lists, checkboxes, renumbering, typing around drawn markers. |
| `ui/src/editor/format.ts` | ⌘I, ⌘B and typed `` ` `` wrapping (and unwrapping) selected text. |
| `ui/src/editor/paste.ts` | Pasted HTML (Google Docs, web pages) to markdown. Its tests run under jsdom. |
| `ui/src/editor/typography.ts` | When typing `--` makes an em dash. |
| `ui/src/editor/journal.ts` | Date headers and the add-day button's logic. |
| `ui/src/editor/decorations.ts` | Line styling: headers, quotes, code blocks, list hanging indents, bullet and checkbox widgets. |
| `ui/src/editor/markdown.ts` | The markdown dialect (GFM bits on, setext/indented code/HTML off). |
| `icons/icon.svg` | The icon's source. `icons/*` are generated from it (see below). |
| `tools/drive.py`, `tools/eval.py` | Drive the running app; see below. |

Everything in `src/lib.rs`'s modules is free of Tauri types so it unit-tests.

## Commands

```sh
npx tauri dev           # run the app (Vite on :1420 + cargo run)
npx tauri build         # release .app in target/release/bundle/macos/
cargo test --lib        # backend tests
npm test                # frontend tests (vitest): list editing, journal dates
npm run check           # TypeScript
```

To change the icon, edit `icons/icon.svg`, then:

```sh
rsvg-convert -w 1024 -h 1024 icons/icon.svg -o icons/icon-source.png
npx tauri icon icons/icon-source.png -o icons && rm -rf icons/android icons/ios icons/Square*Logo.png icons/StoreLogo.png
cp icons/128x128@2x.png ui/public/icon.png
```

## How it fits together

- **Files are the truth.** Each document is `<title>.md` with frontmatter
  (`title`, `type: journal`, `created`, `edited`, plus any unknown keys, which
  are preserved). A document's id is its path relative to the folder.
- **The backend caches each file's exact contents** so a watcher event caused
  by its own write is recognised and ignored (`Vault::refresh`). Writes go
  through a hidden temp file and a rename.
- **Saving is automatic.** Edits mark the document dirty; a 400ms timer, a
  document switch, window blur, or quitting writes it. All writes go through
  one promise queue in `app.ts` so a rename and the save after it can't cross.
  The file is renamed only when the title field loses focus.
- **Quitting waits for a save.** Closing the window or quitting is held back
  in `main.rs`; the frontend gets `flush-before-quit`, saves, and calls
  `quit`. If it doesn't answer in 2s the app quits anyway.
- **The sidebar lists documents most recently edited first**
  (`Vault::edited_at`: the `edited` field, else the file's mtime). Opening a
  document doesn't reorder it; `state.json`'s `recent` only picks what to
  reopen at launch.
- **List indentation is tabs in the file** but drawn by a fixed-width widget
  (`IndentWidget`), so wrapped lines can hang under the item's text.
- **Bullets and checkboxes are widgets** replacing the marker text
  (`markerWidget` in `lists.ts` says which range), 1.2em wide (`MARKER_EM`,
  matched in `styles.css`). They are atomic ranges, so Backspace after one
  deletes the whole marker. Numbers stay text; their width is measured in
  the editor font (`TextMeasure`) for the hanging indent.
- **Pasting converts HTML to markdown** (`htmlToMarkdown`, hooked up as a
  paste handler in `editor.ts`). Google Docs puts formatting in inline
  styles on spans rather than tags, so styles win over tags. A paste into a
  code block, or one that is all monospace (copied from a code editor), goes
  in as plain text. ⌘⇧V reads plain text through the clipboard plugin.
- **Highlight classes are fixed names** (`cm-md-*`) styled in `styles.css`.
  When one span carries several, CSS order decides, and `.cm-md-mark` (the
  dimmed control characters) is deliberately last.

## Checking changes in the running app

`tools/drive.py` posts real clicks and keys and screenshots the window. Run
`python3 tools/drive.py check` first; it needs Accessibility and Screen
Recording permission for the terminal.

**It can't work while the screen is locked**: input doesn't reach the app, and
WKWebView stops painting, so screenshots go stale. For that case there is a
debug-only hook: start the app with `BUNNY_EVAL` pointing at a file, and it
runs that file's JavaScript whenever the file changes. `tools/eval.py` wraps
this (`report(x)` prints back, `bunny` is the `App`):

```sh
BUNNY_EVAL=/tmp/eval.js npx tauri dev > /tmp/dev.log 2>&1 &
tools/eval.py --file /tmp/eval.js --log /tmp/dev.log 'report(bunny.session)'
```

For visual checks without the window, the frontend also runs in headless
Chrome against a fake backend injected as `window.__TAURI_INTERNALS__` (Vite
serves it on :1420); puppeteer-core can then type, click and screenshot.

## Gotchas

- **Trash uses NSFileManager**, not the `trash` crate's default of asking
  Finder, which would make macOS prompt for permission to control Finder.
- **`---` is always a rule** because setext headers are switched off in
  `markdown.ts`; likewise indented code and HTML blocks. Don't re-enable them
  without thinking about what typing does.
- **A `>>>` line is parsed by Lezer as three nested empty quotes.** The fenced
  quote styling comes from a separate text scan in `decorations.ts`, which
  also skips `cm-quote` on the fence lines.
- **Typing in front of a drawn bullet or checkbox is redirected** after it
  (`redirectTyping`, via an input handler in `editor.ts`), since text there
  would stop the line being a list item.
- **Clicks in the page margins are passed to the editor** as a synthetic
  mousedown at the nearest point of the text (`app.ts`), so CodeMirror's own
  drag selection takes over. The margins are padding on `#doc`, outside the
  editor, on purpose: CodeMirror draws selections across its content box's
  padding, so margins inside the editor would fill with selection colour.
- **Numbered lists renumber only after list commands, deletes, pastes and
  moves** (`renumberLists`), not while typing, so a list can start at any
  number.
- The dev app's settings live in
  `~/Library/Application Support/com.bunnywrite.app/config.json` (just the
  folder path). Delete it to see the first-run screen again. It is shared
  with the release app, so back it up before pointing the dev app at a test
  folder.
