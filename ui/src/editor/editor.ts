// The CodeMirror editor for one document at a time.

import {
  defaultKeymap,
  history,
  historyKeymap,
  insertNewline,
  isolateHistory,
} from "@codemirror/commands";
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { indentUnit, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { search, searchKeymap } from "@codemirror/search";
import {
  Annotation,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type SelectionRange,
  type StateCommand,
  Transaction,
} from "@codemirror/state";
import {
  type Command,
  EditorView,
  drawSelection,
  highlightSpecialChars,
  keymap,
  placeholder,
} from "@codemirror/view";
import { type Clip, clipForDocs, clipForSlack } from "./copy";
import { blockStyles, editorClicks, isJournal, remeasureWhenFontsLoad } from "./decorations";
import { toggleStyle } from "./format";
import { addDayEdit } from "./journal";
import {
  checkboxFromBracket,
  continueList,
  deleteIndent,
  detectIndent,
  inCodeBlock,
  indentList,
  keepNumbering,
  listIndent,
  listTextStart,
  outdentList,
  redirectTyping,
  renumberLists,
  toggleTask,
} from "./lists";
import { markdownSupport } from "./markdown";
import { htmlToMarkdown } from "./paste";
import { selectedRows } from "./selection";
import { dashBefore } from "./typography";
import { editorTheme, highlightStyle } from "./theme";

/** Marks changes that came from disk rather than from typing. */
const fromDisk = Annotation.define<boolean>();

/** Enter on a `>>>` fence line starts a plain line inside the quote, rather
 * than continuing three levels of `>` quoting. */
const enterAfterFence: StateCommand = (target) => {
  const { state } = target;
  const range = state.selection.main;
  if (!range.empty) return false;
  const line = state.doc.lineAt(range.head);
  if (line.text.trimEnd() !== ">>>" || range.head !== line.to) return false;
  return insertNewline(target);
};

/** Typing "]" after "[ " at the start of a line makes a checkbox. */
const checkboxInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== "]" || from !== to) return false;
  const line = view.state.doc.lineAt(from);
  const replacement = checkboxFromBracket(line.text.slice(0, from - line.from));
  if (replacement === null || inCodeBlock(view.state, line.from)) return false;
  view.dispatch({
    changes: { from: line.from, to: from, insert: replacement },
    selection: EditorSelection.cursor(line.from + replacement.length),
    userEvent: "input.type",
  });
  return true;
});

/** Typing in front of a bullet or checkbox goes after it instead. */
const markerInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to) return false;
  const line = view.state.doc.lineAt(from);
  const target = redirectTyping(line.text, from - line.from, text);
  if (!target || inCodeBlock(view.state, line.from)) return false;
  const at = line.from + target.offset;
  const insert = target.prefix + text;
  view.dispatch({
    changes: { from: at, insert },
    selection: EditorSelection.cursor(at + insert.length),
    userEvent: "input.type",
  });
  return true;
});

/** Typing "`" over selected text makes it code instead of replacing it. */
const codeInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== "`" || from === to) return false;
  const { state } = view;
  if (state.selection.ranges.some((range) => range.empty || inCodeBlock(state, range.from))) return false;
  return toggleStyle("code")(view);
});

/** "--" becomes an em dash when the next character is typed. The dash is an
 * undo step of its own, so ⌘Z straight after gives back "--". */
const dashInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to) return false;
  const line = view.state.doc.lineAt(from);
  if (!dashBefore(line.text.slice(0, from - line.from), text)) return false;
  if (inCodeBlock(view.state, line.from)) return false;
  view.dispatch({
    changes: { from, insert: text },
    selection: EditorSelection.cursor(from + text.length),
    userEvent: "input.type",
  });
  view.dispatch({
    changes: { from: from - 2, to: from, insert: "—" },
    annotations: isolateHistory.of("full"),
    userEvent: "input.type",
  });
  return true;
});

/** ⌘← and Home (`wrap`, which stop at each wrapped row's start first) and
 * Ctrl+A on a list line go to the start of the item's text, not in front of
 * its bullet, number or checkbox. Other lines behave as usual. Selecting
 * (with Shift) from the text start goes on to the line start, so the marker
 * can be selected too. */
function toLineStart(wrap: boolean, extend: boolean): Command {
  return (view) => {
    const { state } = view;
    const ranges = state.selection.ranges;
    if (ranges.every((range) => listTextStart(state, range.head) === null)) return false;
    const target = (range: SelectionRange) => {
      let moved = view.moveToLineBoundary(range, false, wrap);
      const line = state.doc.lineAt(range.head);
      if (wrap && moved.head === range.head && moved.head !== line.from) {
        moved = view.moveToLineBoundary(range, false, false);
      }
      const textStart = listTextStart(state, range.head);
      if (textStart === null) return moved.head;
      if (extend && range.head === textStart) return line.from;
      return Math.max(moved.head, textStart);
    };
    const selection = EditorSelection.create(
      ranges.map((range) =>
        extend ? EditorSelection.range(range.anchor, target(range)) : EditorSelection.cursor(target(range)),
      ),
      state.selection.mainIndex,
    );
    view.dispatch({ selection, scrollIntoView: true, userEvent: "select" });
    return true;
  };
}

/** A click inside selected text starts a new selection there, rather than
 * picking the text up to drag it somewhere else. */
const noDragMove = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || event.detail > 1) return false;
    if (event.shiftKey || event.metaKey || event.altKey || event.ctrlKey) return false;
    const { main } = view.state.selection;
    if (main.empty) return false;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null || pos < main.from || pos > main.to) return false;
    // CodeMirror decides whether to drag from the selection at the time of
    // the click; with it gone, the click selects as usual.
    view.dispatch({ selection: EditorSelection.cursor(pos) });
    return false;
  },
});

/** Pastes formatted text (from Google Docs, a web page) as markdown. Plain
 * text, pastes into code blocks, and code copied from an editor go in as
 * they are. */
const richPaste = EditorView.domEventHandlers({
  paste(event, view) {
    const html = event.clipboardData?.getData("text/html");
    if (!html) return false;
    const { state } = view;
    if (state.selection.ranges.some((range) => inCodeBlock(state, range.from))) return false;
    const markdown = htmlToMarkdown(html);
    if (markdown === null) return false;
    event.preventDefault();
    insertPasted(view, markdown);
    return true;
  },
});

function insertPasted(view: EditorView, text: string) {
  view.dispatch(
    view.state.update(view.state.replaceSelection(text), {
      scrollIntoView: true,
      userEvent: "input.paste",
    }),
  );
}

/** ⌘⇧V: paste the clipboard's plain text, skipping any formatting. */
function pastePlain(view: EditorView): boolean {
  readText()
    .then((text) => {
      if (text) insertPasted(view, text.replace(/\r\n?/g, "\n"));
    })
    .catch(() => {});
  return true;
}

export interface EditorHooks {
  /** The text changed through editing (not through `replaceFromDisk`). */
  onChange(): void;
  openUrl(url: string): void;
}

export interface DocumentOptions {
  journal?: boolean;
  /** From outside the notes folder: list commands keep to the file's own
   * indentation and numbering. */
  external?: boolean;
}

export class Editor {
  readonly view: EditorView;
  private readonly extensions: Extension[];

  constructor(parent: HTMLElement, hooks: EditorHooks) {
    this.extensions = [
      Prec.high(
        keymap.of([
          { key: "Enter", run: continueList },
          { key: "Enter", run: enterAfterFence },
          { key: "Tab", run: indentList, shift: outdentList },
          { key: "Backspace", run: deleteIndent },
          { key: "Mod-Enter", run: toggleTask },
          { key: "Mod-i", run: toggleStyle("italic") },
          { key: "Mod-b", run: toggleStyle("bold") },
          { key: "Mod-Shift-v", run: pastePlain },
          { mac: "Cmd-ArrowLeft", run: toLineStart(true, false), shift: toLineStart(true, true) },
          { key: "Home", run: toLineStart(true, false), shift: toLineStart(true, true) },
          { mac: "Ctrl-a", run: toLineStart(false, false), shift: toLineStart(false, true) },
        ]),
      ),
      keymap.of([
        { key: "Enter", run: insertNewlineContinueMarkup },
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
      ]),
      history(),
      drawSelection(),
      selectedRows,
      highlightSpecialChars(),
      EditorView.lineWrapping,
      EditorState.tabSize.of(4),
      indentUnit.of("\t"),
      markdownSupport(languages),
      syntaxHighlighting(highlightStyle),
      editorTheme,
      blockStyles,
      editorClicks(hooks.openUrl),
      checkboxInput,
      markerInput,
      codeInput,
      dashInput,
      richPaste,
      noDragMove,
      renumberLists,
      search({ top: true }),
      placeholder("Start writing…"),
      EditorView.contentAttributes.of({
        spellcheck: "true",
        autocorrect: "off",
        autocapitalize: "off",
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && update.transactions.some((tr) => !tr.annotation(fromDisk))) {
          hooks.onChange();
        }
      }),
    ];
    this.view = new EditorView({ parent, state: this.createState("", {}) });
    remeasureWhenFontsLoad(this.view);
  }

  private createState(text: string, { journal = false, external = false }: DocumentOptions): EditorState {
    const own = external ? [keepNumbering.of(true), listIndent.of(detectIndent(text))] : [];
    return EditorState.create({
      doc: text,
      extensions: [this.extensions, isJournal.of(journal), own],
    });
  }

  /** Shows a different document, with fresh undo history. */
  load(text: string, options: DocumentOptions) {
    this.view.setState(this.createState(text, options));
  }

  /** The selection, or with nothing selected the whole document, formatted
   * for another app. */
  clip(target: "slack" | "docs"): Clip {
    const { state } = this.view;
    const { main } = state.selection;
    const [from, to] = main.empty ? [0, state.doc.length] : [main.from, main.to];
    return (target === "slack" ? clipForSlack : clipForDocs)(state, from, to);
  }

  get hasSelection(): boolean {
    return !this.view.state.selection.main.empty;
  }

  get text(): string {
    return this.view.state.doc.toString();
  }

  /** Swaps in text that changed on disk, touching only the part that differs
   * so the cursor stays put. Not an undoable edit, and not reported as one. */
  replaceFromDisk(text: string) {
    const old = this.text;
    if (old === text) return;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let oldEnd = old.length;
    let newEnd = text.length;
    while (oldEnd > start && newEnd > start && old[oldEnd - 1] === text[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    this.view.dispatch({
      changes: { from: start, to: oldEnd, insert: text.slice(start, newEnd) },
      annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)],
    });
  }

  /** Selects a range and scrolls it to the middle of the window. */
  select(from: number, to: number) {
    const length = this.view.state.doc.length;
    const range = EditorSelection.range(Math.min(from, length), Math.min(to, length));
    this.view.dispatch({
      selection: range,
      effects: EditorView.scrollIntoView(range, { y: "center" }),
    });
  }

  focus() {
    this.view.focus();
  }

  focusEnd() {
    this.view.dispatch({ selection: EditorSelection.cursor(this.view.state.doc.length) });
    this.view.focus();
  }

  /** Adds the journal's next date section and puts the cursor in it. */
  addDay(today: Date) {
    const edit = addDayEdit(this.text, today);
    this.view.dispatch({
      changes: { from: edit.from, insert: edit.insert },
      selection: EditorSelection.cursor(edit.cursor),
      effects: EditorView.scrollIntoView(edit.cursor, { y: "center" }),
      userEvent: "input",
    });
    this.view.focus();
  }
}
