# Bunny Write — Spec V5

Changes after using V4, released as version 0.2.0. Everything in `SPEC_V1.md`
to `SPEC_V4.md` still holds except where this spec says otherwise. Like them,
this spec is frozen once built; later changes go in `SPEC_V6.md`.

## Copying for other apps

- **Edit > Copy for Slack (⇧⌘C)** and **Edit > Copy for Google Docs (⌥⌘C)**
  copy the selection as formatted text rather than markdown. With nothing
  selected they copy the whole document, without its title. A message says
  what was copied.
- Bulleted and numbered lists become real lists, nested ones included. Bold,
  italics, strikethrough, code, links and quotes keep their formatting.
- Every line stays a line of its own, as it looks in the editor.
- **Checkboxes become ☐ and ☑** at the start of a bullet.
- **Slack** has no headers, rules or tables. Headers become bold lines, rules
  a short line of dashes, and tables lined-up text in a code block.
- **Google Docs** gets real headers and tables. Blank lines beside a header
  are dropped, as its headers have space around them.
- A selection over several lines that starts at a bullet's text includes the
  bullet. A selection within one line is copied as just its text.
- Links that only work beside the file (`./other.md`) become plain text.
- ⌘C still copies markdown.

## Selecting with the mouse

- A click hits the line it looks like it hits, however many date headers are
  above it.
- The selection highlight fills the whole height of each line, so it covers
  what a click would hit.

## Version

- **Bunny Write > About** shows the version, starting from 0.2.0 with this
  spec. It goes up with every round of changes, so two computers can be
  compared.

## External files

- **File > Open External File… (⌘O)** opens a markdown file from outside the
  notes folder. Until one is open, nothing in the window is different.
- Open ones are listed under **External files** in the sidebar, between Pinned
  and All documents, each with the folder it is in and an **x** that closes
  it. Closing doesn't touch the file. Right-clicking offers Show in Finder and
  Close.
- They stay on the list after quitting. The list is kept on this computer, not
  in the notes folder. The app still starts on the last note.
- **The file is left as it is except for your edits.** The whole file is shown,
  frontmatter included, and nothing is added to it. Its name is shown as the
  title but can't be changed here. Line endings are kept.
- List commands follow the file's own style: Tab indents the way the file does,
  and numbered lists are only renumbered if they were all in order already.
- Saving, and picking up changes made outside the app, work as for notes. A
  file that is deleted leaves the list.
- Search doesn't cover external files, and they can't be pinned, renamed or
  deleted.
- Choosing a file that is in the notes folder opens it as the note it is.
- The editor's markdown is the same as in notes, so tables, underlined headers,
  indented code and raw HTML show as plain text, and `>>>` as a quote fence.
