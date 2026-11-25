# Bunny Write — Spec V2

Changes after first use of V1. Everything in `SPEC_V1.md` still holds except
where this spec says otherwise. Like V1, this spec is frozen once built;
later changes go in `SPEC_V3.md`.

## Look

- **Peach and indigo.** Peach (`#ffb894`, the V1 date-header color) is the
  accent for things you act on or that mark structure: bullets, checkboxes,
  list numbers, date headers, the caret, buttons, the open document's name.
  Indigo is the chrome around the page: the sidebar, selections, menus, link
  and quote colors, the dimmed markers.
- **The page is the darkest surface.** The document background is darker than
  the sidebar (the reverse of V1).
- **Bigger sidebar text**, to sit better beside the 18px document text.

## Sidebar

- The ＋ button and its menu are replaced by two buttons under the search
  box: **＋ Document** and **＋ Journal**. ⌘N and ⌘⇧N still work.
- **All documents** runs **most recently edited first**, not most recently
  opened, so opening a document doesn't move it. "Edited" is the `edited`
  frontmatter time; a file without one uses its modification time. Renaming
  counts as an edit.
- Search results that match equally well also go most recently edited first.
- The app still remembers the last document opened, to reopen it at launch.

## Editor

### Headers

- A header with a blank line above it (or on the first line) gets less space
  on top, so leaving a blank line at the end of a section doesn't double the
  gap. Headers look about equally spaced either way.

### Bulleted lists

This is an exception to V1's "markers stay visible, dimmed":

- A bullet's `- ` (or `* `, `+ `) is drawn as a bold peach bullet once a
  space follows the dash. The shape follows the nesting depth: dot, ring,
  square, then dot again.
- No vertical guide lines beside nested lists. Each level is indented a
  little more instead (2em, up from 1.6em).
- The file still holds `- `, exactly as before.

### Checklists

- `- [ ] ` and `- [x] ` are drawn as a real checkbox in place of the whole
  marker, dash included. A checked box is filled peach with a check mark.
- Clicking the box or ⌘Enter toggles it, as before.
- A checked item's text is dimmed; its checkbox is not.
- After a number (`1. [ ] `), only the `[ ] ` becomes a checkbox.

### Numbered lists

- Numbers (`1.`) stay as text but show in peach, not dimmed, to match the
  bullets.

### Editing around bullets and checkboxes

- The cursor can't go inside a bullet or checkbox; it moves past it in one
  step.
- **Backspace** right after a bullet or checkbox removes it, leaving the text.
- Typing in front of a bullet or checkbox puts the text after it instead, so
  the line stays a list item. Typing straight after a bare `- [ ]` adds the
  space it needs.
- Clicking a bullet puts the cursor at the start of the item's text.
