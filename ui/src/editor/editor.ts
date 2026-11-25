// The CodeMirror editor for one document at a time.

import { defaultKeymap, history, historyKeymap, insertNewline } from "@codemirror/commands";
import { insertNewlineContinueMarkup } from "@codemirror/lang-markdown";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { indentUnit, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { search, searchKeymap } from "@codemirror/search";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  type StateCommand,
  Transaction,
} from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightSpecialChars,
  keymap,
  placeholder,
} from "@codemirror/view";
import { blockStyles, editorClicks, isJournal, remeasureWhenFontsLoad } from "./decorations";
import { toggleStyle } from "./format";
import { addDayEdit } from "./journal";
import {
  checkboxFromBracket,
  continueList,
  deleteIndent,
  inCodeBlock,
  indentList,
  outdentList,
  redirectTyping,
  renumberLists,
  toggleTask,
} from "./lists";
import { markdownSupport } from "./markdown";
import { htmlToMarkdown } from "./paste";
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

export class Editor {
  readonly view: EditorView;
  private readonly journal = new Compartment();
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
      richPaste,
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
    this.view = new EditorView({ parent, state: this.createState("", false) });
    remeasureWhenFontsLoad(this.view);
  }

  private createState(text: string, journal: boolean): EditorState {
    return EditorState.create({
      doc: text,
      extensions: [this.extensions, this.journal.of(isJournal.of(journal))],
    });
  }

  /** Shows a different document, with fresh undo history. */
  load(text: string, journal: boolean) {
    this.view.setState(this.createState(text, journal));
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
