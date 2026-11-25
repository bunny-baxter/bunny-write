// Wrapping selected text in italic, bold or code markers, and taking them off
// again: ⌘I, ⌘B, and typing "`" over a selection.

import { syntaxTree } from "@codemirror/language";
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type SelectionRange,
  type StateCommand,
} from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { inCodeBlock } from "./lists";

export type Style = "italic" | "bold" | "code";

/** The syntax node each style makes. */
const NODE: Record<Style, string> = {
  italic: "Emphasis",
  bold: "StrongEmphasis",
  code: "InlineCode",
};

/** What sits in front of a line's text: indent, quote markers, a header's
 * hashes, a list marker and its checkbox. Formatting skips over it, so
 * selecting whole list items formats just their text. */
const LINE_PREFIX = /^[ \t]*(?:>[ \t]?)*[ \t]*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;

const WORD_CHAR = /[\p{L}\p{N}]/u;

interface Span {
  from: number;
  to: number;
}

/** Toggles a style on each selection range. With text selected, wraps each
 * selected line's text in markers, or takes them off if it is all styled
 * already. With just a cursor, steps out of styled text when at its end,
 * takes the style off when inside it, and otherwise inserts an empty pair to
 * type into. Code selected across lines becomes a fenced code block. */
export function toggleStyle(style: Style): StateCommand {
  return ({ state, dispatch }) => {
    const update = state.changeByRange((range) => {
      if (inCodeBlock(state, range.from)) return { range };
      if (range.empty) return atCursor(state, range.head, style);
      if (style === "code" && spansLines(state, range)) return fence(state, range);
      return overRange(state, range, style);
    });
    dispatch(state.update(update, { scrollIntoView: true, userEvent: "input.format" }));
    return true;
  };
}

function overRange(state: EditorState, range: SelectionRange, style: Style) {
  const spans = lineSpans(state, range);
  if (spans.length === 0) return { range };
  const styled = spans.map((span) => enclosing(state, span.from, span.to, style));
  const first = spans[0].from;
  const last = spans[spans.length - 1].to;
  if (styled.every((node) => node !== null)) {
    const changes: ChangeSpec[] = [];
    const seen = new Set<number>();
    for (const node of styled as SyntaxNode[]) {
      if (seen.has(node.from)) continue;
      seen.add(node.from);
      changes.push(...unwrap(node));
    }
    const set = state.changes(changes);
    return {
      changes: set,
      range: EditorSelection.range(set.mapPos(first, 1), set.mapPos(last, -1)),
    };
  }
  const changes: ChangeSpec[] = [];
  const wrapped = spans.map((span, i) => {
    if (styled[i]) return null;
    const [open, close] = markers(state, span, style);
    // Italics or bold inside the span would nest; the new markers cover
    // them. Backticks inside code are just text.
    if (style !== "code") {
      syntaxTree(state).iterate({
        from: span.from,
        to: span.to,
        enter: (node) => {
          if (node.name === NODE[style] && node.from >= span.from && node.to <= span.to) {
            changes.push(...unwrap(node.node));
            return false;
          }
        },
      });
    }
    changes.push({ from: span.from, insert: open }, { from: span.to, insert: close });
    return { open, close };
  });
  const set = state.changes(changes);
  // Select the text inside the new markers. Mapping around them directly
  // goes wrong when an old marker at the same spot was deleted.
  const head = wrapped[0];
  const tail = wrapped[wrapped.length - 1];
  const firstNode = styled[0];
  const lastNode = styled[styled.length - 1];
  const from = head
    ? set.mapPos(first, -1) + head.open.length
    : set.mapPos(Math.max(first, content(firstNode!).contentFrom), 1);
  const to = tail
    ? set.mapPos(last, 1) - tail.close.length
    : set.mapPos(Math.min(last, content(lastNode!).contentTo), -1);
  return { changes: set, range: EditorSelection.range(from, to) };
}

function atCursor(state: EditorState, pos: number, style: Style) {
  const node = enclosing(state, pos, pos, style);
  if (node) {
    const { contentFrom, contentTo } = content(node);
    if (pos === contentTo) return { range: EditorSelection.cursor(node.to) };
    if (pos >= contentFrom && pos < contentTo) {
      const set = state.changes(unwrap(node));
      return { changes: set, range: EditorSelection.cursor(set.mapPos(pos)) };
    }
  }
  const pair = emptyPairAt(state, pos, style);
  if (pair) {
    return {
      changes: { from: pos - pair.length, to: pos + pair.length },
      range: EditorSelection.cursor(pos - pair.length),
    };
  }
  const [open, close] = markers(state, { from: pos, to: pos }, style);
  return {
    changes: { from: pos, insert: open + close },
    range: EditorSelection.cursor(pos + open.length),
  };
}

/** Code selected across lines: fences around the whole lines. */
function fence(state: EditorState, range: SelectionRange) {
  const first = state.doc.lineAt(range.from);
  const last = lastLine(state, range);
  const indent = /^[ \t]*/.exec(first.text)![0];
  const set = state.changes([
    { from: first.from, insert: `${indent}\`\`\`\n` },
    { from: last.to, insert: `\n${indent}\`\`\`` },
  ]);
  return {
    changes: set,
    range: EditorSelection.range(set.mapPos(first.from, 1), set.mapPos(last.to, -1)),
  };
}

function spansLines(state: EditorState, range: SelectionRange): boolean {
  return lastLine(state, range).number > state.doc.lineAt(range.from).number;
}

/** The selection's last line; one ending at the start of a line (as when
 * dragging over whole lines) doesn't include that line. */
function lastLine(state: EditorState, range: SelectionRange) {
  const end = state.doc.lineAt(range.to);
  const first = state.doc.lineAt(range.from);
  return range.to === end.from && end.number > first.number ? state.doc.line(end.number - 1) : end;
}

/** The selected text on each line, past the line's prefix and without
 * surrounding whitespace. Lines in code blocks and empty pieces are left out. */
export function lineSpans(state: EditorState, range: SelectionRange): Span[] {
  const spans: Span[] = [];
  const first = state.doc.lineAt(range.from).number;
  const last = state.doc.lineAt(range.to).number;
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n);
    const prefix = LINE_PREFIX.exec(line.text)![0].length;
    let from = Math.max(range.from, line.from + prefix);
    let to = Math.min(range.to, line.to);
    while (from < to && /\s/.test(state.sliceDoc(from, from + 1))) from++;
    while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to--;
    if (from < to && !inCodeBlock(state, line.from)) spans.push({ from, to });
  }
  return spans;
}

/** The innermost node of the style containing from–to, if any. */
function enclosing(state: EditorState, from: number, to: number, style: Style): SyntaxNode | null {
  const tree = syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(from, side); node; node = node.parent) {
      if (node.name === NODE[style] && node.from <= from && node.to >= to) return node;
    }
  }
  return null;
}

function content(node: SyntaxNode) {
  const open = node.firstChild ? node.firstChild.to - node.firstChild.from : 0;
  const close = node.lastChild ? node.lastChild.to - node.lastChild.from : 0;
  return { contentFrom: node.from + open, contentTo: node.to - close };
}

function unwrap(node: SyntaxNode): ChangeSpec[] {
  const { contentFrom, contentTo } = content(node);
  return [
    { from: node.from, to: contentFrom },
    { from: contentTo, to: node.to },
  ];
}

/** The markers to put around a span. Italics use "_", except inside a word,
 * where "_" doesn't work and "*" does. Code uses enough backticks to get
 * past any in the text. */
function markers(state: EditorState, span: Span, style: Style): [string, string] {
  if (style === "bold") return ["**", "**"];
  if (style === "italic") {
    const before = state.sliceDoc(span.from - 1, span.from);
    const after = state.sliceDoc(span.to, span.to + 1);
    const marker = WORD_CHAR.test(before) || WORD_CHAR.test(after) ? "*" : "_";
    return [marker, marker];
  }
  const text = state.sliceDoc(span.from, span.to);
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const ticks = "`".repeat(longest + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return [ticks + pad, pad + ticks];
}

/** The marker of an empty pair around the cursor, like `_|_`, if there is one. */
function emptyPairAt(state: EditorState, pos: number, style: Style): string | null {
  const candidates = { italic: ["_", "*"], bold: ["**", "__"], code: ["`"] }[style];
  for (const marker of candidates) {
    const n = marker.length;
    if (state.sliceDoc(pos - n, pos) !== marker || state.sliceDoc(pos, pos + n) !== marker) continue;
    // "**|**" is an empty bold pair, not an italic one.
    if (style === "italic" && state.sliceDoc(pos - 2, pos + 2) === `${marker.repeat(4)}`) continue;
    return marker;
  }
  return null;
}
