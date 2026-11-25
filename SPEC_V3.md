# Bunny Write — Spec V3

Changes after using V2. Everything in `SPEC_V1.md` and `SPEC_V2.md` still
holds except where this spec says otherwise. Like them, this spec is frozen
once built; later changes go in `SPEC_V4.md`.

## Layout

- **The page fills the window.** The document is no longer held to a
  centred column; it runs the width of the window, with side margins that
  grow a little on big screens (40px up to 88px).
- **The sidebar is wider**: 304px, up from 272px.

## Formatting selected text

- **⌘I** wraps the selection in `_` to make it italic. Inside a word, where
  `_` doesn't work in markdown, it uses `*`.
- **⌘B** wraps the selection in `**` to make it bold.
- **Typing `` ` ``** with text selected wraps it in backticks to make it code,
  rather than replacing it. Text that already has backticks in it gets a
  longer run of them. Selected across several lines, it becomes a fenced
  code block instead.
- **Each one toggles.** On text that already has the style (selected with or
  without its markers, or part of it), the markers come off.
- **Spaces at the ends of a selection stay outside** the markers, since
  markdown doesn't allow them inside.
- **Several lines selected:** each line's text is styled on its own, past
  any list marker, checkbox, quote marker or header hashes. If some lines are
  styled already, the rest are styled to match; if all are, it comes off.
- **With no selection,** ⌘I and ⌘B put in an empty pair (`_|_`) to type
  into; pressed again straight away, they take it out. At the end of styled
  text they step the cursor past the closing marker, so typing carries on
  unstyled; inside styled text they take the style off.
- In a code block these do nothing (and `` ` `` types as usual).

## Pasting

- **Formatted text pastes as markdown.** Copying from Google Docs or a web
  page and pasting keeps:
  - headers (`#` to `######`; bold inside a header is dropped, as headers
    are bold already)
  - bulleted, numbered and check lists, nested with tabs
  - bold, italics, strikethrough, links, and inline code (text in a
    monospace font)
  - quotes, code blocks and tables (as `|` tables)
- **One line per paragraph.** A blank line goes where the source shows a gap:
  an empty paragraph, or space above or below a paragraph larger than
  Google Docs' usual space under a header. Paragraphs from a web page
  usually get a blank line between them.
- **Google's redirect links are unwrapped** to the real address. A link
  whose text is its own address is pasted as the bare address.
- Images are left out.
- **Plain text stays plain:** pasting into a code block, pasting text from a
  code editor or terminal (all monospace), and pasting anything without
  formatting go in as plain text, as before.
- **⌘⇧V pastes as plain text,** skipping any formatting, as in Google Docs.
- A paste is one step to undo, and numbered lists renumber after it as
  after any paste.
