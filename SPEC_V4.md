# Bunny Write — Spec V4

Small changes after using V3. Everything in `SPEC_V1.md` to `SPEC_V3.md`
still holds except where this spec says otherwise. Like them, this spec is
frozen once built; later changes go in `SPEC_V5.md`.

## Em dashes

- **`--` becomes a real em dash (`—`)** when the next character is typed, as
  in Google Docs. `word--word` gives `word—word`, and `a -- b` gives
  `a — b`.
- It doesn't happen where the dashes mean something else: `---` (a rule),
  arrows (`-->`, `<--`), `<!--`, inline code, and code blocks.
- ⌘Z straight after gives back the `--`.

## Going to the start of a list line

- On a line with a bullet, number or checkbox, **⌘←, Home and Ctrl+A** go
  to the start of the item's text, not in front of the marker.
- In an item that wraps over several rows, ⌘← and Home first go to the start
  of the current row, as on other lines.
- **⇧⌘←** (and ⇧Home, ⇧Ctrl+A) selects back to the start of the text;
  pressed again, it carries on over the marker to the start of the line.
- Lines that aren't list items behave as before.

## Selecting with the mouse

- **Dragging from the page margins selects.** A press in the margin beside
  the text acts as a press at the nearest point of the text, so dragging from
  there makes a selection, as it would starting on the text.
- **Selected text can't be dragged to move it.** Pressing inside a selection
  and dragging makes a new selection from that point instead.

## Title

- A title too long for the window wraps onto more lines, and re-wraps as the
  window is resized.
