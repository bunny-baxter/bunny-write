// Line-level styling the highlighter can't do on its own: header sizes,
// journal date headers, quotes and `>>>` fenced quotes, code blocks, rules, and
// list items whose wrapped lines hang under their text. Bullets and checkboxes
// are the one place markdown markers are swapped for drawn widgets.

import { syntaxTree } from "@codemirror/language";
import { Facet, type Range, RangeSet, StateEffect, type Text } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { headerText, parseJournalDate } from "./journal";
import { type ListItem, TAB_COLS, markerWidget, parseItem, toggleTaskChange } from "./lists";

/** Whether the open document is a journal, so date headers count. */
export const isJournal = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});

/** Asks for list markers to be measured again, e.g. once fonts load. */
const remeasure = StateEffect.define<null>();

/** How wide one column of list indentation is drawn; a tab is four. */
const EM_PER_COL = 0.5;

/** How wide a bullet or checkbox widget is, including the gap before the
 * item's text. */
const MARKER_EM = 1.2;

/** List indentation, drawn at a fixed width so wrapped lines can hang
 * exactly under the item's text. */
class IndentWidget extends WidgetType {
  constructor(readonly cols: number) {
    super();
  }
  eq(other: IndentWidget) {
    return other.cols === this.cols;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-list-indent";
    span.style.width = `${this.cols * EM_PER_COL}em`;
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

/** A bullet in place of `- `, `* ` or `+ `. Its shape follows the nesting
 * depth, cycling dot, ring, square. */
class BulletWidget extends WidgetType {
  constructor(readonly depth: number) {
    super();
  }
  eq(other: BulletWidget) {
    return other.depth === this.depth;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = `cm-bullet cm-bullet-${this.depth % 3}`;
    span.setAttribute("aria-hidden", "true");
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

const CHECK_SVG = `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.6 6.3 5 8.6l4.4-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** A checkbox in place of `- [ ] ` or `- [x] `. Clicking it toggles the
 * item (see `editorClicks`). */
class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = this.checked ? "cm-checkbox cm-checked" : "cm-checkbox";
    span.setAttribute("role", "checkbox");
    span.setAttribute("aria-checked", String(this.checked));
    const box = document.createElement("span");
    box.className = "cm-checkbox-box";
    if (this.checked) box.innerHTML = CHECK_SVG;
    span.append(box);
    return span;
  }
  ignoreEvent() {
    return false;
  }
}

/** How many lists a list item sits inside, counting from 0, from the syntax
 * tree; falls back to its indentation while the tree is incomplete. */
function listDepth(tree: ReturnType<typeof syntaxTree>, pos: number, item: ListItem): number {
  let depth = -1;
  for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, 1); node; node = node.parent) {
    if (node.name === "ListItem") depth++;
  }
  return depth >= 0 ? depth : Math.floor(item.cols / TAB_COLS);
}

/** Measures text in the editor's font, caching by font and text. */
class TextMeasure {
  private span: HTMLSpanElement | null = null;
  private font = "";
  private cache = new Map<string, number>();

  setFont(view: EditorView) {
    const style = getComputedStyle(view.contentDOM);
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if (font === this.font) return;
    this.font = font;
    this.cache.clear();
    if (!this.span) {
      this.span = document.createElement("span");
      this.span.setAttribute("aria-hidden", "true");
      Object.assign(this.span.style, {
        position: "absolute",
        visibility: "hidden",
        whiteSpace: "pre",
        left: "-9999px",
        top: "0",
      });
      document.body.appendChild(this.span);
    }
    Object.assign(this.span.style, {
      fontStyle: style.fontStyle,
      fontWeight: style.fontWeight,
      fontSize: style.fontSize,
      fontFamily: style.fontFamily,
      letterSpacing: style.letterSpacing,
    });
  }

  width(text: string): number {
    let width = this.cache.get(text);
    if (width === undefined) {
      this.span!.textContent = text;
      width = this.span!.getBoundingClientRect().width;
      this.cache.set(text, width);
    }
    return width;
  }

  clear() {
    this.font = "";
  }
}

const measure = new TextMeasure();

const lineDeco = (cls: string) => Decoration.line({ class: cls });
const sectionHeader = lineDeco("cm-section-header");
const dateHeader = lineDeco("cm-date-header");
// A blank line already separates a header from the section above it, so the
// header itself needs less space on top. So does a header on the first line.
const sectionHeaderAfterBlank = lineDeco("cm-section-header cm-after-blank");
const dateHeaderAfterBlank = lineDeco("cm-date-header cm-after-blank");
const listNumber = Decoration.mark({ class: "cm-list-number" });
const doneText = Decoration.mark({ class: "cm-task-done-text" });
const quoteLine = lineDeco("cm-quote");
const fenceLine = lineDeco("cm-fquote-fence");
const fencedQuoteLine = lineDeco("cm-fquote");
const ruleLine = lineDeco("cm-hr");

function isQuoteFence(text: string): boolean {
  return text.trimEnd() === ">>>";
}

/** Line numbers inside `>>>` fenced quotes, and of the fences themselves,
 * for a whole document. Cached per document version. */
const fencedQuoteCache = new WeakMap<Text, { fences: Set<number>; inside: Set<number> }>();

export function fencedQuotes(doc: Text) {
  let found = fencedQuoteCache.get(doc);
  if (found) return found;
  found = { fences: new Set(), inside: new Set() };
  let open = false;
  let codeFence: string | null = null;
  let n = 0;
  for (const text of doc.iterLines()) {
    n++;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (codeFence !== null) {
      if (mark && mark[0] === codeFence[0] && mark.length >= codeFence.length) codeFence = null;
      if (open) found.inside.add(n);
      continue;
    }
    if (mark) {
      codeFence = mark;
      if (open) found.inside.add(n);
      continue;
    }
    if (isQuoteFence(text)) {
      found.fences.add(n);
      open = !open;
    } else if (open) {
      found.inside.add(n);
    }
  }
  fencedQuoteCache.set(doc, found);
  return found;
}

interface Built {
  decorations: DecorationSet;
  atomic: RangeSet<Decoration>;
}

function build(view: EditorView): Built {
  const { state } = view;
  const doc = state.doc;
  const journal = state.facet(isJournal);
  const tree = syntaxTree(state);
  const decos: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const codeLines = new Set<number>();
  const quotes = fencedQuotes(doc);
  measure.setFont(view);

  const eachLine = (from: number, to: number, visible: { from: number; to: number }, f: (n: number) => void) => {
    const first = doc.lineAt(Math.max(from, visible.from)).number;
    const last = doc.lineAt(Math.min(to, visible.to)).number;
    for (let n = first; n <= last; n++) f(n);
  };

  for (const visible of view.visibleRanges) {
    tree.iterate({
      from: visible.from,
      to: visible.to,
      enter(node) {
        const name = node.name;
        if (name.startsWith("ATXHeading")) {
          const line = doc.lineAt(node.from);
          const text = headerText(line.text) ?? "";
          const afterBlank = line.number === 1 || doc.line(line.number - 1).text.trim() === "";
          const deco =
            journal && parseJournalDate(text)
              ? afterBlank
                ? dateHeaderAfterBlank
                : dateHeader
              : afterBlank
                ? sectionHeaderAfterBlank
                : sectionHeader;
          decos.push(deco.range(line.from));
          return false;
        }
        if (name === "FencedCode") {
          const firstLine = doc.lineAt(node.from).number;
          const lastLine = doc.lineAt(node.to).number;
          eachLine(node.from, node.to, visible, (n) => {
            codeLines.add(n);
            let cls = "cm-codeblock";
            if (n === firstLine) cls += " cm-codeblock-first";
            if (n === lastLine) cls += " cm-codeblock-last";
            decos.push(lineDeco(cls).range(doc.line(n).from));
          });
          return false;
        }
        if (name === "Blockquote") {
          eachLine(node.from, node.to, visible, (n) => {
            if (!quotes.fences.has(n)) decos.push(quoteLine.range(doc.line(n).from));
          });
          return false;
        }
        if (name === "HorizontalRule") {
          decos.push(ruleLine.range(doc.lineAt(node.from).from));
          return false;
        }
        return undefined;
      },
    });

    eachLine(visible.from, visible.to, visible, (n) => {
      const line = doc.line(n);
      if (quotes.fences.has(n)) decos.push(fenceLine.range(line.from));
      else if (quotes.inside.has(n)) decos.push(fencedQuoteLine.range(line.from));
      if (codeLines.has(n)) return;

      const item = parseItem(line.text);
      if (!item) return;
      const start = item.indent.length;
      const widget = markerWidget(item, line.text);
      // What's left of the marker as text: a number, or a lone "-" not yet
      // followed by a space.
      const textMarker = line.text.slice(start, widget ? widget.from : item.markerEnd);
      const em = item.cols * EM_PER_COL + (widget ? MARKER_EM : 0);
      const px = textMarker ? measure.width(textMarker) : 0;
      const hang = `calc(${em.toFixed(2)}em + ${px.toFixed(1)}px)`;
      decos.push(
        Decoration.line({
          class: item.task === "x" ? "cm-list-line cm-task-done" : "cm-list-line",
          attributes: { style: `padding-left: ${hang}; text-indent: calc(-1 * ${hang})` },
        }).range(line.from),
      );
      if (start) {
        const indent = Decoration.replace({ widget: new IndentWidget(item.cols) });
        const range = indent.range(line.from, line.from + start);
        decos.push(range);
        atomic.push(range);
      }
      if (item.number !== null) {
        const end = start + String(item.number).length + item.delimiter.length;
        decos.push(listNumber.range(line.from + start, line.from + end));
      }
      if (widget) {
        const drawn =
          item.task === null ? new BulletWidget(listDepth(tree, line.from + start, item)) : new CheckboxWidget(item.task === "x");
        const range = Decoration.replace({ widget: drawn }).range(line.from + widget.from, line.from + widget.to);
        decos.push(range);
        atomic.push(range);
      }
      if (item.task === "x" && item.markerEnd < line.length) {
        decos.push(doneText.range(line.from + item.markerEnd, line.to));
      }
    });
  }

  return { decorations: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) };
}

export const blockStyles = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    atomic: RangeSet<Decoration>;

    constructor(view: EditorView) {
      ({ decorations: this.decorations, atomic: this.atomic } = build(view));
    }

    update(update: ViewUpdate) {
      const rebuild =
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        update.startState.facet(isJournal) !== update.state.facet(isJournal) ||
        update.transactions.some((tr) => tr.effects.some((e) => e.is(remeasure)));
      if (rebuild) ({ decorations: this.decorations, atomic: this.atomic } = build(update.view));
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? RangeSet.empty),
  },
);

/** Re-measures list markers once web fonts settle. */
export function remeasureWhenFontsLoad(view: EditorView) {
  document.fonts?.ready.then(() => {
    measure.clear();
    view.dispatch({ effects: remeasure.of(null) });
  });
}

/** The URL a position sits on: a bare URL, `<url>`, or the target of
 * `[text](url)` when clicking anywhere on the link. */
export function urlAt(view: EditorView, pos: number): string | null {
  const tree = syntaxTree(view.state);
  for (const side of [1, -1] as const) {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === "URL") return normalizeUrl(view.state.sliceDoc(node.from, node.to));
      if (node.name === "Link" || node.name === "Autolink") {
        const url = node.getChild("URL");
        return url ? normalizeUrl(view.state.sliceDoc(url.from, url.to)) : null;
      }
    }
  }
  return null;
}

export function normalizeUrl(raw: string): string | null {
  const url = raw.trim().replace(/^<|>$/g, "");
  if (/^(https?|mailto):/i.test(url)) return url;
  if (/^www\./i.test(url)) return `https://${url}`;
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return null;
  return /^[\w-]+(\.[\w-]+)+(\/|$)/.test(url) ? `https://${url}` : null;
}

/** Clicking a checkbox toggles it, clicking a bullet puts the cursor at the
 * start of its text, and ⌘-clicking a link opens it. */
export function editorClicks(openUrl: (url: string) => void) {
  return EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button !== 0) return false;
      const target = event.target as HTMLElement | null;
      const box = target?.closest?.(".cm-checkbox");
      if (box && !event.metaKey && !event.shiftKey) {
        const line = view.state.doc.lineAt(view.posAtDOM(box));
        const change = toggleTaskChange(line);
        if (change) {
          view.dispatch({ changes: change, userEvent: "input" });
          event.preventDefault();
          return true;
        }
      }
      const bullet = target?.closest?.(".cm-bullet");
      if (bullet && !event.metaKey && !event.shiftKey) {
        const line = view.state.doc.lineAt(view.posAtDOM(bullet));
        const item = parseItem(line.text);
        if (item) {
          view.dispatch({ selection: { anchor: line.from + item.markerEnd } });
          view.focus();
          event.preventDefault();
          return true;
        }
      }
      if (event.metaKey) {
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const url = pos === null ? null : urlAt(view, pos);
        if (url) {
          openUrl(url);
          event.preventDefault();
          return true;
        }
      }
      return false;
    },
  });
}
