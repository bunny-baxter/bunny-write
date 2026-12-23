// List editing: Tab and Shift+Tab, Enter that continues a list, checkboxes,
// and numbered lists that renumber themselves.
//
// Everything here works on lines of text plus the syntax tree's idea of where
// code blocks are, and is written as StateCommands so it tests without a view.

import {
  Annotation,
  type ChangeSpec,
  EditorSelection,
  EditorState,
  Facet,
  type Line,
  type StateCommand,
  type Text,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";

export interface ListItem {
  /** Leading whitespace. */
  indent: string;
  /** Visual width of the indent, with tabs to the next multiple of 4. */
  cols: number;
  bullet: string | null;
  number: number | null;
  delimiter: string;
  /** " " or "x" for a checklist item. */
  task: string | null;
  /** Offset within the line of the "[" of a checkbox. */
  taskAt: number;
  /** Offset within the line where the item's text starts. */
  markerEnd: number;
}

const ITEM =
  /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))(?=[ \t]|$)[ \t]*(?:(\[([ xX])\])(?=[ \t]|$)[ \t]?)?/;

export const TAB_COLS = 4;

/** What one level of list indentation is written as: a tab in notes, or in an
 * external file whatever it uses already. */
export const listIndent = Facet.define<string, string>({ combine: (values) => values[0] ?? "\t" });

/** Set for external files. Their numbered lists are only renumbered if every
 * list was in order to begin with, so an edit in one place can't rewrite
 * lists elsewhere that are numbered "1. 1. 1." on purpose. */
export const keepNumbering = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

/** The list indentation a file uses: tabs, or its narrowest run of spaces.
 * Two spaces if it has no nested lists to go by. */
export function detectIndent(text: string): string {
  let narrowest = "";
  for (const line of text.split("\n")) {
    const indent = parseItem(line)?.indent;
    if (!indent) continue;
    if (indent.startsWith("\t")) return "\t";
    if (!narrowest || indent.length < narrowest.length) narrowest = indent;
  }
  return " ".repeat(Math.min(narrowest.length, TAB_COLS)) || "  ";
}

/** Where the text of the list item on the line at `pos` starts, past its
 * marker and checkbox; null if the line isn't a list item. */
export function listTextStart(state: EditorState, pos: number): number | null {
  const line = state.doc.lineAt(pos);
  const item = parseItem(line.text);
  if (!item || inCodeBlock(state, line.from)) return null;
  return line.from + item.markerEnd;
}

export function parseItem(text: string): ListItem | null {
  const m = ITEM.exec(text);
  if (!m) return null;
  const indent = m[1];
  const task = m[6] === undefined ? null : m[6] === " " ? " " : "x";
  return {
    indent,
    cols: columns(indent),
    bullet: m[2] ?? null,
    number: m[3] === undefined ? null : parseInt(m[3], 10),
    delimiter: m[4] ?? "",
    task,
    taskAt: task === null ? -1 : m[0].lastIndexOf("["),
    markerEnd: m[0].length,
  };
}

/** The part of an item's marker the editor draws as a widget, as offsets
 * within the line: the whole `- ` of a bullet (once a space follows it), the
 * whole `- [ ] ` of a checklist item, or just the `[ ] ` after a number.
 * Numbers stay as text. */
export function markerWidget(item: ListItem, text: string): { from: number; to: number } | null {
  const start = item.indent.length;
  if (item.task !== null) return { from: item.number === null ? start : item.taskAt, to: item.markerEnd };
  if (item.bullet !== null && /^[ \t]/.test(text.slice(start + 1))) return { from: start, to: item.markerEnd };
  return null;
}

/** Where text typed at `offset` should go instead, if anywhere. A marker
 * drawn as a widget can't be typed into, and typing in front of it would stop
 * the line being a list item, so the text goes to the start of the item's
 * text, after a space if the marker doesn't end with one yet. */
export function redirectTyping(text: string, offset: number, typed: string): { offset: number; prefix: string } | null {
  const item = parseItem(text);
  if (!item) return null;
  const widget = markerWidget(item, text);
  if (!widget) return null;
  const guardFrom = item.number === null ? 0 : widget.from;
  const endsInSpace = /[ \t]$/.test(text.slice(0, item.markerEnd));
  const needsSpace = !endsInSpace && !/^[ \t]/.test(typed);
  if (offset >= guardFrom && offset < item.markerEnd) return { offset: item.markerEnd, prefix: needsSpace ? " " : "" };
  if (offset === item.markerEnd && needsSpace) return { offset, prefix: " " };
  return null;
}

export function leadingWhitespace(text: string): string {
  return /^[ \t]*/.exec(text)![0];
}

export function columns(whitespace: string): number {
  let cols = 0;
  for (const c of whitespace) cols = c === "\t" ? cols + TAB_COLS - (cols % TAB_COLS) : cols + 1;
  return cols;
}

function isBlank(line: Line): boolean {
  return line.text.trim() === "";
}

function isHeader(text: string): boolean {
  return /^#{1,6}(\s|$)/.test(text);
}

/** Whether a position is inside a fenced code block. */
export function inCodeBlock(state: EditorState, pos: number): boolean {
  const tree = ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state);
  for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "CodeBlock") return true;
  }
  return false;
}

/** Marks transactions whose numbered lists should be renumbered. */
export const listEdit = Annotation.define<boolean>();

/** The lines a selection range touches. A range that ends at the very start of
 * a line does not include that line. */
function selectedLines(state: EditorState): Line[] {
  const { from, to } = state.selection.main;
  const first = state.doc.lineAt(from);
  let last = state.doc.lineAt(to);
  if (to > from && to === last.from && last.number > first.number) last = state.doc.line(last.number - 1);
  const lines = [];
  for (let n = first.number; n <= last.number; n++) lines.push(state.doc.line(n));
  return lines;
}

/** The given lines plus the lines after them that are nested deeper than the
 * shallowest of them: the children of the items being moved. */
function withChildren(doc: Text, lines: Line[]): Line[] {
  const filled = lines.filter((l) => !isBlank(l));
  if (filled.length === 0) return lines;
  const base = Math.min(...filled.map((l) => columns(leadingWhitespace(l.text))));
  const result = [...lines];
  for (let n = lines[lines.length - 1].number + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (isBlank(line)) continue;
    if (columns(leadingWhitespace(line.text)) <= base) break;
    result.push(line);
  }
  return result;
}

/** The nearest item above a line in the same list, if there is one. */
function itemAbove(doc: Text, lineNumber: number): ListItem | null {
  for (let n = lineNumber - 1; n >= 1; n--) {
    const line = doc.line(n);
    if (isBlank(line)) continue;
    const item = parseItem(line.text);
    if (item) return item;
    if (columns(leadingWhitespace(line.text)) > 0) continue; // text inside an item
    return null;
  }
  return null;
}

/** Removes `cols` columns of leading whitespace from a line. */
function dedent(line: Line, cols: number): ChangeSpec | null {
  let removed = 0;
  let length = 0;
  for (const c of line.text) {
    if (removed >= cols || (c !== " " && c !== "\t")) break;
    removed = c === "\t" ? removed + TAB_COLS - (removed % TAB_COLS) : removed + 1;
    length++;
  }
  return length ? { from: line.from, to: line.from + length } : null;
}

/** The width one outdent removes, judged by the first indented line. */
function outdentWidth(state: EditorState, lines: Line[]): number {
  for (const line of lines) {
    const ws = leadingWhitespace(line.text);
    if (ws.startsWith("\t")) return TAB_COLS;
    if (ws.length) return Math.min(spacesPerLevel(state), /^ */.exec(ws)![0].length) || TAB_COLS;
  }
  return TAB_COLS;
}

/** How many leading spaces count as one level. */
function spacesPerLevel(state: EditorState): number {
  return columns(state.facet(listIndent));
}

function apply(state: EditorState, dispatch: (tr: Transaction) => void, changes: ChangeSpec[], extra: TransactionSpec = {}) {
  if (changes.length === 0) return;
  const set = state.changes(changes);
  dispatch(
    state.update({
      changes: set,
      selection: state.selection.map(set, 1),
      scrollIntoView: true,
      userEvent: "input",
      annotations: listEdit.of(true),
      ...extra,
    }),
  );
}

/** Tab: in a code block, a tab character. On plain lines, make them bullets.
 * On list items, indent them and their children one level, never more than
 * one level below the item above. */
export const indentList: StateCommand = ({ state, dispatch }) => {
  const lines = selectedLines(state);
  if (inCodeBlock(state, lines[0].from)) {
    dispatch(state.update(state.replaceSelection("\t"), { scrollIntoView: true, userEvent: "input" }));
    return true;
  }

  const items = lines.map((l) => parseItem(l.text));
  const firstItem = items.findIndex((item) => item !== null);

  if (firstItem < 0) {
    const changes: ChangeSpec[] = [];
    for (const line of lines) {
      if (isHeader(line.text) || (lines.length > 1 && isBlank(line))) continue;
      changes.push({ from: line.from + leadingWhitespace(line.text).length, insert: "- " });
    }
    apply(state, dispatch, changes);
    return true;
  }

  const above = itemAbove(state.doc, lines[firstItem].number);
  if (above === null || items[firstItem]!.cols > above.cols) return true;
  let indent = state.facet(listIndent);
  // Under "1. ", markdown needs three spaces to nest.
  if (indent === "  " && above.number !== null) indent = "   ";

  const changes = withChildren(state.doc, lines)
    .filter((line) => !isBlank(line))
    .map((line) => ({ from: line.from, insert: indent }));
  apply(state, dispatch, changes);
  return true;
};

/** Shift+Tab: outdent the selected items and their children one level. A
 * top-level item loses its bullet instead. */
export const outdentList: StateCommand = ({ state, dispatch }) => {
  const lines = selectedLines(state);
  if (inCodeBlock(state, lines[0].from)) {
    const changes = lines.map((line) => dedent(line, TAB_COLS)).filter((c) => c !== null);
    apply(state, dispatch, changes, { annotations: [] });
    return true;
  }
  apply(state, dispatch, outdentChanges(state, lines));
  return true;
};

function outdentChanges(state: EditorState, lines: Line[]): ChangeSpec[] {
  const selected = new Set(lines.map((l) => l.number));
  const block = withChildren(state.doc, lines).filter((line) => !isBlank(line));
  const width = outdentWidth(state, block);
  const changes: ChangeSpec[] = [];
  for (const line of block) {
    if (leadingWhitespace(line.text).length > 0) {
      const change = dedent(line, width);
      if (change) changes.push(change);
    } else if (selected.has(line.number)) {
      const item = parseItem(line.text);
      if (item) changes.push({ from: line.from, to: line.from + item.markerEnd });
    }
  }
  return changes;
}

/** The marker for the item after this one. */
function nextMarker(item: ListItem): string {
  const box = item.task === null ? "" : "[ ] ";
  if (item.number !== null) return `${item.number + 1}${item.delimiter} ${box}`;
  return `${item.bullet} ${box}`;
}

/** Enter on a list item: start the next item. On an empty item, outdent it,
 * or at the top level, end the list. */
export const continueList: StateCommand = ({ state, dispatch }) => {
  if (state.selection.ranges.length > 1 || !state.selection.main.empty) return false;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const item = parseItem(line.text);
  if (!item || head - line.from < item.markerEnd || inCodeBlock(state, line.from)) return false;

  if (line.text.slice(item.markerEnd).trim() === "") {
    if (item.cols > 0) {
      apply(state, dispatch, outdentChanges(state, [line]));
    } else {
      apply(state, dispatch, [{ from: line.from, to: line.to }], {
        selection: EditorSelection.cursor(line.from),
      });
    }
    return true;
  }

  const rest = line.text.slice(head - line.from);
  const skip = rest.length - rest.trimStart().length;
  const insert = "\n" + item.indent + nextMarker(item);
  apply(state, dispatch, [{ from: head, to: head + skip, insert }], {
    selection: EditorSelection.cursor(head + insert.length),
  });
  return true;
};

/** Backspace just after a list item's indentation removes one level of it,
 * rather than all of it at once. */
export const deleteIndent: StateCommand = ({ state, dispatch }) => {
  const range = state.selection.main;
  if (state.selection.ranges.length > 1 || !range.empty) return false;
  const line = state.doc.lineAt(range.head);
  const item = parseItem(line.text);
  if (!item || item.indent.length === 0 || range.head - line.from !== item.indent.length) return false;
  const width = item.indent.endsWith("\t") ? 1 : Math.min(spacesPerLevel(state), /( *)$/.exec(item.indent)![1].length) || 1;
  const from = line.from + item.indent.length - width;
  apply(state, dispatch, [{ from, to: from + width }], { userEvent: "delete.backward" });
  return true;
};

/** The change that checks or unchecks a line's checkbox, if it has one. */
export function toggleTaskChange(line: Line): ChangeSpec | null {
  const item = parseItem(line.text);
  if (!item || item.task === null) return null;
  const at = line.from + item.taskAt + 1;
  return { from: at, to: at + 1, insert: item.task === " " ? "x" : " " };
}

/** ⌘Enter: toggle the checkboxes on the selected lines. */
export const toggleTask: StateCommand = ({ state, dispatch }) => {
  const changes = selectedLines(state)
    .map(toggleTaskChange)
    .filter((c) => c !== null);
  if (changes.length) {
    dispatch(state.update({ changes, userEvent: "input" }));
  }
  return true;
};

/** What typing "]" should turn a line's start into, if it makes a checkbox:
 * "[ " or "[" at the start of a line becomes "- [ ]". */
export function checkboxFromBracket(before: string): string | null {
  const m = /^([ \t]*)\[([ xX]?)$/.exec(before);
  if (!m) return null;
  const mark = m[2] === "" ? " " : m[2].toLowerCase();
  return `${m[1]}- [${mark}]`;
}

/** Changes that renumber every numbered list in a document so each item is
 * one more than the item before it. A list's first number is kept. */
export function renumber(doc: Text): ChangeSpec[] {
  const changes: ChangeSpec[] = [];
  const stack: { cols: number; ordered: boolean; next: number }[] = [];
  let fence: string | null = null;

  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const fenceMark = /^ {0,3}(`{3,}|~{3,})/.exec(line.text)?.[1];
    if (fence !== null) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length) fence = null;
      continue;
    }
    if (fenceMark) {
      fence = fenceMark;
      continue;
    }
    if (isBlank(line)) continue;

    const item = parseItem(line.text);
    const cols = item ? item.cols : columns(leadingWhitespace(line.text));
    while (stack.length && stack[stack.length - 1].cols > cols) stack.pop();
    if (!item) {
      while (stack.length && stack[stack.length - 1].cols >= cols) stack.pop();
      continue;
    }

    const top = stack[stack.length - 1];
    const sameLevel = top !== undefined && top.cols === cols;
    if (item.number === null) {
      if (sameLevel) stack.pop();
      stack.push({ cols, ordered: false, next: 0 });
    } else if (sameLevel && top.ordered) {
      if (item.number !== top.next) {
        const from = line.from + item.indent.length;
        changes.push({ from, to: from + String(item.number).length, insert: String(top.next) });
      }
      top.next++;
    } else {
      if (sameLevel) stack.pop();
      stack.push({ cols, ordered: true, next: item.number + 1 });
    }
  }
  return changes;
}

/** Renumbers lists after list commands, deletions, pastes and moves, folding
 * the fix into the same transaction so it undoes in one step. Plain typing is
 * left alone so a list can be started at any number. */
export const renumberLists = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  const relevant =
    tr.annotation(listEdit) ||
    tr.isUserEvent("delete") ||
    tr.isUserEvent("input.paste") ||
    tr.isUserEvent("input.drop") ||
    tr.isUserEvent("move");
  if (!relevant) return tr;
  if (tr.startState.facet(keepNumbering) && renumber(tr.startState.doc).length > 0) return tr;
  const changes = renumber(tr.newDoc);
  if (changes.length === 0) return tr;
  return [tr, { changes, sequential: true }];
});
