// Copying markdown as formatted text, for pasting into Slack or Google Docs.
//
// Both read HTML from the clipboard, but neither documents what it accepts,
// so this keeps to the HTML that Google Docs itself puts there. Its nested
// lists are the notable part: an inner <ul> goes straight inside the outer
// one, after the <li> it belongs to, not inside that <li>. Slack is reported
// to flatten the usual form.
//
// As in the editor, every line is a paragraph of its own. The plain text that
// goes along with the HTML is for whatever can't take the HTML; Slack's uses
// its own markup, for people who have it set to format messages that way.

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";
import { fencedQuotes, normalizeUrl } from "./decorations";
import { headerText } from "./journal";
import { columns, leadingWhitespace, parseItem } from "./lists";
import { PLAIN, type Run, type Style, sameStyle } from "./paste";

export interface Clip {
  html: string;
  text: string;
}

interface List {
  /** 1 for the outermost list. */
  depth: number;
  /** Null for a bullet. */
  number: number | null;
  checked: boolean | null;
}

type Block =
  | { kind: "text"; runs: Run[]; heading: number; list: List | null; quote: number }
  | { kind: "code"; lines: string[] }
  | { kind: "table"; rows: Run[][][] }
  | { kind: "rule" }
  | { kind: "blank" };

type TextBlock = Extract<Block, { kind: "text" }>;

const QUOTE = /^(?: {0,3}> ?)+/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;

// ---------------------------------------------------------------------------
// Reading the markdown

/** The blocks in part of a document. Part of a single line comes out as bare
 * text; otherwise the first line keeps its bullet or header even when the
 * selection starts after it, as the cursor can't be put before a bullet. */
function read(state: EditorState, from: number, to: number): Block[] {
  const { doc } = state;
  const tree = ensureSyntaxTree(state, doc.length, 2000) ?? syntaxTree(state);
  const quotes = fencedQuotes(doc);
  const blocks: Block[] = [];
  const first = doc.lineAt(from).number;
  let last = doc.lineAt(to).number;
  if (last > first && doc.line(last).from === to) last--;
  // The columns of the list items the current one is inside, itself included.
  let levels: number[] = [];

  for (let n = first; n <= last; n++) {
    const line = doc.line(n);
    const end = Math.min(to, line.to);

    const quoteMark = QUOTE.exec(line.text)?.[0] ?? "";
    const text = line.text.slice(quoteMark.length);
    const base = line.from + quoteMark.length;
    const item = parseItem(text);
    const indent = leadingWhitespace(text).length;

    const code = fencedCodeAt(tree, base + (item?.markerEnd ?? indent));
    if (code) {
      const start = doc.lineAt(code.from);
      const close = code.lastChild?.name === "CodeMark" && code.lastChild.from > start.to;
      const stop = doc.lineAt(code.to).number;
      if (first === last && n > start.number && !(close && n === stop)) {
        blocks.push(textBlock([{ ...PLAIN, code: true, text: state.sliceDoc(from, end) }]));
        continue;
      }
      const lines: string[] = [];
      for (; n <= Math.min(stop, last); n++) {
        if (n === start.number || (close && n === stop)) continue;
        const { from: lineFrom, to: lineTo, text: raw } = doc.line(n);
        // Code inside a quote or list item has the marker or indent in front.
        const inset = Math.min(code.from - start.from, (QUOTE.exec(raw)?.[0] ?? leadingWhitespace(raw)).length);
        lines.push(state.sliceDoc(Math.max(from, lineFrom + inset), Math.min(to, lineTo)));
      }
      n--;
      if (lines.length) blocks.push({ kind: "code", lines });
      levels = [];
      continue;
    }

    if (quotes.fences.has(n)) continue;
    const quote = quoteMark.replace(/[^>]/g, "").length + (quotes.inside.has(n) ? 1 : 0);
    if (!text.trim()) {
      blocks.push({ kind: "blank" });
      continue;
    }
    if (/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(text)) {
      blocks.push({ kind: "rule" });
      levels = [];
      continue;
    }
    if (TABLE_ROW.test(text) && n < last && TABLE_RULE.test(doc.line(n + 1).text.slice(quoteMark.length))) {
      const rows: Run[][][] = [];
      for (; n <= last && TABLE_ROW.test(doc.line(n).text.slice(quoteMark.length)); n++) {
        const row = doc.line(n);
        if (n !== line.number + 1) rows.push(cells(state, tree, row.from + quoteMark.length, row.to));
      }
      n--;
      blocks.push({ kind: "table", rows });
      levels = [];
      continue;
    }

    const hashes = headerText(text) === null ? null : /^ *(#+)\s*/.exec(text)!;
    const heading = hashes?.[1].length ?? 0;
    const marker = item?.markerEnd ?? hashes?.[0].length ?? indent;
    const runs = inline(state, tree, Math.max(from, base + marker), end);
    if (first === last && from > base + indent) {
      blocks.push(textBlock(runs));
      continue;
    }

    let list: List | null = null;
    if (item) {
      while (levels.length && levels[levels.length - 1] >= item.cols) levels.pop();
      levels.push(item.cols);
      list = { depth: levels.length, number: item.number, checked: item.task === null ? null : item.task === "x" };
    } else {
      const previous = blocks[blocks.length - 1];
      if (columns(text.slice(0, indent)) > 0 && previous?.kind === "text" && previous.list) {
        // An indented line under an item is the rest of the item's text.
        previous.runs.push({ ...PLAIN, text: " " }, ...runs);
        continue;
      }
      levels = [];
    }
    blocks.push({ ...textBlock(runs), heading, list, quote });
  }
  while (blocks[0]?.kind === "blank") blocks.shift();
  while (blocks[blocks.length - 1]?.kind === "blank") blocks.pop();
  return blocks;
}

function textBlock(runs: Run[]): TextBlock {
  return { kind: "text", runs, heading: 0, list: null, quote: 0 };
}

/** The fenced code block at a position, if there is one. */
function fencedCodeAt(tree: Tree, pos: number): SyntaxNode | null {
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === "FencedCode") return node;
    }
  }
  return null;
}

/** A table row's cells. */
function cells(state: EditorState, tree: Tree, from: number, to: number): Run[][] {
  const text = state.sliceDoc(from, to);
  const bars = [...text.matchAll(/(?<!\\)\|/g)].map((match) => from + match.index);
  return bars.slice(1).map((bar, i) => trim(inline(state, tree, bars[i] + 1, bar)));
}

function trim(runs: Run[]): Run[] {
  if (runs.length === 0) return runs;
  runs[0].text = runs[0].text.trimStart();
  runs[runs.length - 1].text = runs[runs.length - 1].text.trimEnd();
  return runs.filter((run) => run.text);
}

const STYLES: Record<string, Partial<Style>> = {
  Emphasis: { italic: true },
  StrongEmphasis: { bold: true },
  Strikethrough: { strike: true },
};

const MARKS = new Set(["EmphasisMark", "StrikethroughMark", "HeaderMark", "QuoteMark", "HardBreak"]);

/** The text between two positions on one line, without its markdown markers. */
function inline(state: EditorState, tree: Tree, from: number, to: number): Run[] {
  const runs: Run[] = [];
  const emit = (start: number, end: number, style: Style) => {
    const text = state.sliceDoc(Math.max(start, from), Math.max(start, from, Math.min(end, to)));
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && sameStyle(last, style)) last.text += text;
    else runs.push({ ...style, text });
  };

  const walk = (node: SyntaxNode, style: Style) => {
    let at = Math.max(node.from, from);
    for (let child = node.childAfter(from); child && child.from < to; child = child.nextSibling) {
      emit(at, child.from, style);
      at = child.to;
      if (MARKS.has(child.name)) continue;
      if (child.name === "Escape") {
        emit(child.from + 1, child.to, style);
      } else if (child.name === "InlineCode") {
        let start = child.firstChild!.to;
        let end = child.lastChild!.from;
        const code = state.sliceDoc(start, end);
        // Code that starts or ends with a backtick is padded with spaces.
        if (/^ .* $/.test(code) && code.trim()) {
          start++;
          end--;
        }
        emit(start, end, { ...style, code: true });
      } else if (child.name === "URL") {
        emit(child.from, child.to, { ...style, href: normalizeUrl(state.sliceDoc(child.from, child.to)) });
      } else if (child.name === "Link" || child.name === "Image" || child.name === "Autolink") {
        link(child, style);
      } else {
        walk(child, { ...style, ...STYLES[child.name] });
      }
    }
    emit(at, node.to, style);
  };

  const link = (node: SyntaxNode, style: Style) => {
    const url = node.getChild("URL");
    if (!url) {
      // `[text]` that points nowhere is just text in brackets.
      emit(node.from, node.to, style);
      return;
    }
    const target = { ...style, href: normalizeUrl(state.sliceDoc(url.from, url.to)) };
    if (node.name === "Autolink") {
      emit(url.from, url.to, target);
      return;
    }
    const [open, close] = node.getChildren("LinkMark");
    let at = open.to;
    for (let child = open.nextSibling; child && child.from < close.from; child = child.nextSibling) {
      emit(at, child.from, target);
      if (child.name === "InlineCode") emit(child.firstChild!.to, child.lastChild!.from, { ...target, code: true });
      else if (STYLES[child.name]) walk(child, { ...target, ...STYLES[child.name] });
      else if (!MARKS.has(child.name)) emit(child.from, child.to, target);
      at = child.to;
    }
    emit(at, close.from, target);
  };

  walk(tree.topNode, PLAIN);
  const last = runs[runs.length - 1];
  if (last && !last.code && to === state.doc.lineAt(to).to) last.text = last.text.trimEnd();
  return runs.filter((run) => run.text);
}

// ---------------------------------------------------------------------------
// Writing HTML

function escape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "    ")
    .replace(/ {2}/g, " &nbsp;");
}

const DOCS_MONO = `<span style="font-family:'Courier New',monospace">`;

function runHtml(run: Run, slack: boolean): string {
  let html = escape(run.text);
  if (run.code) html = slack ? `<code>${html}</code>` : `${DOCS_MONO}${html}</span>`;
  if (run.strike) html = `<s>${html}</s>`;
  if (run.italic) html = `<i>${html}</i>`;
  if (run.bold) html = `<b>${html}</b>`;
  if (run.href) html = `<a href="${escape(run.href)}">${html}</a>`;
  return html;
}

const runsHtml = (runs: Run[], slack: boolean) => runs.map((run) => runHtml(run, slack)).join("");

/** A checkbox as text: neither app is known to take a real one. */
const box = (list: List | null) => (list === null || list.checked === null ? "" : list.checked ? "☑ " : "☐ ");

/** One run of list items, as nested lists. */
function listHtml(items: TextBlock[], slack: boolean): string {
  let html = "";
  const open: string[] = [];
  const close = () => (html += `</${open.pop()}>`);
  for (const { list, runs } of items) {
    const { depth, number } = list!;
    const tag = number === null ? "ul" : "ol";
    while (open.length > depth) close();
    if (open.length === depth && open[depth - 1] !== tag) close();
    while (open.length < depth) {
      open.push(tag);
      html += number !== null && number !== 1 ? `<ol start="${number}">` : `<${tag}>`;
    }
    html += `<li aria-level="${depth}">${box(list)}${runsHtml(runs, slack)}</li>`;
  }
  while (open.length) close();
  return html;
}

/** Splits off the list starting at `at`: its items, and the index after it.
 * A blank line ends a bulleted list, but not one whose numbers carry on. */
function takeList(blocks: Block[], at: number): { items: TextBlock[]; next: number } {
  const items: TextBlock[] = [];
  let next = at;
  for (let i = at; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind === "blank") continue;
    if (block.kind !== "text" || !block.list || block.quote !== (blocks[at] as TextBlock).quote) break;
    const afterBlank = i > next;
    if (afterBlank && block.list.depth === 1 && (block.list.number ?? 1) === 1) break;
    items.push(block);
    next = i + 1;
  }
  return { items, next };
}

/** Slack has no headers, rules or tables: headers become bold lines, and
 * tables lined-up text in a code block. */
function slackHtml(blocks: Block[]): string {
  let html = "";
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind === "blank") {
      html += "<br>";
    } else if (block.kind === "rule") {
      html += "———<br>";
    } else if (block.kind === "code" || block.kind === "table") {
      const lines = block.kind === "code" ? block.lines : tableLines(block.rows);
      html += `<pre>${escapePre(lines.join("\n"))}</pre>`;
    } else if (block.list) {
      const { items, next } = takeList(blocks, i);
      const list = listHtml(items, true);
      html += block.quote ? `<blockquote>${list}</blockquote>` : list;
      i = next - 1;
    } else if (block.quote) {
      const lines = [];
      for (let quoted = blocks[i]; quoted?.kind === "text" && quoted.quote && !quoted.list; quoted = blocks[++i]) {
        lines.push(runsHtml(quoted.heading ? bold(quoted.runs) : quoted.runs, true));
      }
      i--;
      html += `<blockquote>${lines.join("<br>")}</blockquote>`;
    } else {
      html += `${runsHtml(block.heading ? bold(block.runs) : block.runs, true)}<br>`;
    }
  }
  return html.replace(/<br>$/, "");
}

const escapePre = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const bold = (runs: Run[]) => runs.map((run) => ({ ...run, bold: true }));

/** Paragraphs carry their spacing, as Google Docs would otherwise add its own
 * on top of the blank lines. Its headers have space around them already, so
 * blank lines beside one are dropped. */
function docsHtml(blocks: Block[]): string {
  const paragraph = (inner: string, indent = 0) => {
    const margin = indent ? `;margin-left:${36 * indent}pt` : "";
    return `<p style="margin-top:0pt;margin-bottom:0pt${margin}">${inner}</p>`;
  };
  const isHeading = (block: Block | undefined) => block?.kind === "text" && block.heading > 0;
  let html = "";
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind === "blank") {
      if (!isHeading(blocks[i - 1]) && !isHeading(blocks[i + 1])) html += "<br>";
    } else if (block.kind === "rule") {
      html += "<hr>";
    } else if (block.kind === "code") {
      html += paragraph(block.lines.map((line) => `${DOCS_MONO}${escape(line).replace(/^ /, "&nbsp;")}</span>`).join("<br>"));
    } else if (block.kind === "table") {
      const row = (cellsOf: Run[][], header: boolean) =>
        cellsOf
          .map((cell) => {
            const inner = runsHtml(header ? bold(cell) : cell, false);
            return `<td style="border:1px solid #000000;padding:5pt">${paragraph(inner)}</td>`;
          })
          .join("");
      const rows = block.rows.map((cellsOf, n) => `<tr>${row(cellsOf, n === 0)}</tr>`).join("");
      html += `<table style="border-collapse:collapse">${rows}</table>`;
    } else if (block.list) {
      const { items, next } = takeList(blocks, i);
      html += listHtml(items, false);
      i = next - 1;
    } else if (block.heading) {
      html += `<h${block.heading}>${runsHtml(block.runs, false)}</h${block.heading}>`;
    } else {
      html += paragraph(runsHtml(block.runs, false), block.quote);
    }
  }
  return html;
}

// ---------------------------------------------------------------------------
// Writing plain text

const plain = (runs: Run[]) => runs.map((run) => run.text).join("");

/** A table's rows as text, with the columns lined up. */
function tableLines(rows: Run[][][]): string[] {
  const text = rows.map((row) => row.map(plain));
  const widths = text[0].map((_, i) => Math.max(...text.map((row) => row[i]?.length ?? 0)));
  return text.map((row) => row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join("  ").trimEnd());
}

/** Text with Slack's markup, or with none. */
function toText(blocks: Block[], slack: boolean): string {
  const run = (r: Run) => {
    const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.text)!;
    if (!body) return r.text;
    let text = body;
    if (slack && r.code) text = `\`${text}\``;
    if (slack && r.strike) text = `~${text}~`;
    if (slack && r.italic) text = `_${text}_`;
    if (slack && r.bold) text = `*${text}*`;
    if (r.href && normalizeUrl(body) !== r.href) text += ` (${r.href})`;
    return lead + text + trail;
  };
  const lines: string[] = [];
  for (const block of blocks) {
    if (block.kind === "blank") lines.push("");
    else if (block.kind === "rule") lines.push("———");
    else if (block.kind === "code" || block.kind === "table") {
      const content = block.kind === "code" ? block.lines : tableLines(block.rows);
      lines.push(...(slack ? ["```", ...content, "```"] : content));
    } else {
      const text = (block.heading ? bold(block.runs) : block.runs).map(run).join("");
      const { list } = block;
      const marker = list ? `${"    ".repeat(list.depth - 1)}${list.number === null ? "•" : `${list.number}.`} ${box(list)}` : "";
      lines.push("> ".repeat(block.quote) + marker + text);
    }
  }
  return lines.join("\n");
}

export function clipForSlack(state: EditorState, from: number, to: number): Clip {
  const blocks = read(state, from, to);
  return { html: slackHtml(blocks), text: toText(blocks, true) };
}

export function clipForDocs(state: EditorState, from: number, to: number): Clip {
  const blocks = read(state, from, to);
  return { html: docsHtml(blocks), text: toText(blocks, false) };
}
