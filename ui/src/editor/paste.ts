// Turning pasted HTML into markdown, so text copied from Google Docs or a web
// page keeps its headers, lists, bold, italics, code and links.
//
// Google Docs describes formatting mostly through inline styles
// (`font-weight:700` on a span, not `<b>`), and wraps everything in a
// `<b style="font-weight:normal">`, so styles win over tags here. Each block
// becomes one line; a blank line goes where the source shows a gap: an empty
// paragraph, or a margin bigger than a heading's usual space below it.

/** How a stretch of text is styled. */
export interface Style {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  href: string | null;
}

export interface Run extends Style {
  text: string;
}

interface ListInfo {
  depth: number;
  ordered: boolean;
  checked: boolean | null;
}

type Block =
  | { kind: "text"; runs: Run[]; heading: number; list: ListInfo | null; quote: number }
  | { kind: "code"; text: string; quote: number }
  | { kind: "rule" }
  | { kind: "table"; rows: string[][]; quote: number }
  | { kind: "blank" };

interface Context {
  quote: number;
  listDepth: number;
  ordered: boolean;
  /** Inside a list item, nested paragraphs continue the item's line. */
  inItem: boolean;
  heading: number;
}

export const PLAIN: Style = { bold: false, italic: false, strike: false, code: false, href: null };

const MONOSPACE =
  /mono|courier|consolas|menlo|monaco|inconsolata|source code|fira code|jetbrains|cascadia|\bhack\b/i;

const SKIP = new Set([
  "head", "script", "style", "template", "noscript", "title", "meta", "link",
  "img", "svg", "picture", "video", "audio", "canvas", "iframe", "object",
  "button", "select", "textarea", "colgroup",
]);

/** Blocks that have space around them when no inline style says otherwise,
 * as in a browser's default stylesheet. */
const SPACED = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "table", "figure", "dl"]);

const BLOCK = new Set([
  ...SPACED, "div", "section", "article", "header", "footer", "main", "nav", "aside",
  "address", "dt", "dd", "figcaption", "details", "summary", "center", "body",
]);

/** Margins at or below this many pixels (a Google Docs heading's 6pt below
 * it) don't make a blank line. */
const GAP_PX = 8;

/** Converts HTML to markdown. Returns null when the HTML is better pasted as
 * its plain text: nothing to convert, or entirely in a monospace font, as
 * when copying from a code editor or terminal. */
export function htmlToMarkdown(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const converter = new Converter();
  converter.walk(doc.body, PLAIN, {
    quote: 0,
    listDepth: 0,
    ordered: false,
    inItem: false,
    heading: 0,
  });
  converter.close();
  let blocks = converter.blocks;
  while (blocks[0]?.kind === "blank") blocks = blocks.slice(1);
  while (blocks[blocks.length - 1]?.kind === "blank") blocks = blocks.slice(0, -1);
  const texts = blocks.flatMap((b) => (b.kind === "text" ? b.runs : [])).filter((r) => r.text.trim());
  const structural = blocks.some(
    (b) => (b.kind !== "text" && b.kind !== "blank") || (b.kind === "text" && (b.list || b.heading)),
  );
  if (texts.length === 0 && !structural) return null;
  if (!structural && texts.every((run) => run.code)) return null;
  const only = blocks.length === 1 ? blocks[0] : null;
  if (only?.kind === "text" && !only.list && !only.heading && !only.quote) {
    // Part of one paragraph, pasted into a line: keep its spaces at the ends.
    const text = renderRuns(only.runs, false);
    if (!text.includes("\n")) return text;
  }
  return render(blocks);
}

class Converter {
  readonly blocks: Block[] = [];
  private current: Extract<Block, { kind: "text" }> | null = null;
  /** A blank line is wanted before the next block. */
  private gap = false;

  walk(node: Node, style: Style, ctx: Context) {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE) this.text((child as Text).data, style, ctx);
      else if (child.nodeType === Node.ELEMENT_NODE) this.element(child as HTMLElement, style, ctx);
    }
  }

  private element(el: HTMLElement, parent: Style, ctx: Context) {
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag) || el.getAttribute("aria-hidden") === "true") return;
    if (css(el, "display") === "none") return;
    // Chrome marks copied text that ends a line with this; it isn't content.
    if (el.classList.contains("Apple-interchange-newline")) return;
    if (tag === "input") {
      const item = this.current?.list;
      if (item && el.getAttribute("type") === "checkbox") item.checked = el.hasAttribute("checked");
      return;
    }
    const style = styleOf(el, parent);
    if (tag === "br") return this.lineBreak(ctx);
    if (tag === "hr") {
      this.close();
      this.push({ kind: "rule" });
      return;
    }
    if (tag === "pre") return this.pre(el, ctx);
    if (tag === "table") return this.table(el, ctx);
    if (tag === "ul" || tag === "ol") {
      const spaced = ctx.listDepth === 0 && margin(el, "top", true);
      if (spaced) this.wantGap();
      this.walk(el, style, { ...ctx, listDepth: ctx.listDepth + 1, ordered: tag === "ol" });
      if (ctx.listDepth === 0) this.close();
      if (spaced) this.wantGap();
      return;
    }
    if (tag === "li") return this.item(el, style, ctx);
    if (tag === "blockquote") {
      this.close();
      this.wantGap();
      this.walk(el, style, { ...ctx, quote: ctx.quote + 1 });
      this.close();
      this.wantGap();
      return;
    }
    const heading = /^h([1-6])$/.exec(tag);
    if (heading || BLOCK.has(tag)) {
      if (ctx.inItem) {
        // A paragraph inside a list item carries on the item's line.
        this.text(" ", style, ctx);
        this.walk(el, style, ctx);
        return;
      }
      const spaced = SPACED.has(tag);
      this.close();
      if (margin(el, "top", spaced)) this.wantGap();
      const level = heading ? Number(heading[1]) : ctx.heading;
      this.walk(el, style, { ...ctx, heading: level });
      if (this.current === null && tag === "p") this.push({ kind: "blank" });
      this.close();
      if (margin(el, "bottom", spaced)) this.wantGap();
      return;
    }
    this.walk(el, style, ctx);
  }

  private item(el: HTMLElement, style: Style, ctx: Context) {
    this.close();
    const level = Number(el.getAttribute("aria-level"));
    const type = css(el, "list-style-type");
    const ordered = type ? !/^(disc|circle|square|none)$/.test(type) : ctx.ordered;
    const role = el.getAttribute("role");
    const checked = role === "checkbox" ? el.getAttribute("aria-checked") === "true" : null;
    this.current = {
      kind: "text",
      runs: [],
      heading: 0,
      list: { depth: level > 0 ? level : Math.max(1, ctx.listDepth), ordered, checked },
      quote: ctx.quote,
    };
    this.push(this.current);
    // Nested lists start their own items; text after them would otherwise
    // join the nested item, so it gets an item-less line of its own.
    this.walk(el, style, { ...ctx, inItem: true });
    this.close();
  }

  private pre(el: HTMLElement, ctx: Context) {
    this.close();
    this.wantGap();
    const text = (el.textContent ?? "").replace(/\n$/, "");
    this.push({ kind: "code", text, quote: ctx.quote });
    this.wantGap();
  }

  private table(el: HTMLElement, ctx: Context) {
    this.close();
    const rows: string[][] = [];
    for (const row of el.querySelectorAll("tr")) {
      if (row.closest("table") !== el) continue;
      const cells = [...row.children].filter((cell) => /^t[dh]$/i.test(cell.tagName));
      rows.push(cells.map((cell) => inlineMarkdown(cell as HTMLElement)));
    }
    if (rows.length === 0) return;
    this.wantGap();
    this.push({ kind: "table", rows, quote: ctx.quote });
    this.wantGap();
  }

  private text(data: string, style: Style, ctx: Context) {
    const text = data.replace(/\s+/g, " ");
    if (!text) return;
    if (this.current === null) {
      if (!text.trim()) return;
      this.current = { kind: "text", runs: [], heading: ctx.heading, list: null, quote: ctx.quote };
      this.push(this.current);
    }
    this.current.runs.push({ ...style, text });
  }

  private lineBreak(ctx: Context) {
    // Between blocks (as Google Docs marks an empty paragraph): a blank line.
    if (this.current === null) {
      this.push({ kind: "blank" });
      return;
    }
    if (this.current.list || this.current.heading) this.text(" ", PLAIN, ctx);
    else this.current.runs.push({ ...PLAIN, text: "\n" });
  }

  private push(block: Block) {
    if (this.gap && block.kind !== "blank") this.blocks.push({ kind: "blank" });
    this.gap = false;
    this.blocks.push(block);
  }

  private wantGap() {
    if (this.blocks.length > 0) this.gap = true;
  }

  close() {
    if (this.current && !this.current.list && this.current.runs.every((r) => !r.text.trim())) {
      this.blocks.splice(this.blocks.indexOf(this.current), 1);
    }
    this.current = null;
  }
}

/** The inline style of an element, given its parent's. */
function styleOf(el: HTMLElement, parent: Style): Style {
  const style = { ...parent };
  const tag = el.tagName.toLowerCase();
  if (tag === "b" || tag === "strong") style.bold = true;
  if (tag === "i" || tag === "em" || tag === "cite") style.italic = true;
  if (tag === "s" || tag === "del" || tag === "strike") style.strike = true;
  if (tag === "code" || tag === "kbd" || tag === "samp" || tag === "tt") style.code = true;
  if (tag === "a") {
    const href = linkTarget(el.getAttribute("href"));
    if (href) style.href = href;
  }
  const weight = css(el, "font-weight");
  if (weight) style.bold = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
  const fontStyle = css(el, "font-style");
  if (fontStyle) style.italic = fontStyle === "italic" || fontStyle === "oblique";
  const decoration = css(el, "text-decoration-line") || css(el, "text-decoration");
  if (decoration.includes("line-through")) style.strike = true;
  else if (decoration === "none") style.strike = false;
  const family = css(el, "font-family");
  if (family) style.code = MONOSPACE.test(family);
  return style;
}

/** An inline style property, or "" if not set. */
function css(el: HTMLElement, property: string): string {
  return el.style.getPropertyValue(property).trim().toLowerCase();
}

/** A link's real target: Google's redirect links are unwrapped, and script
 * and in-page links are dropped. */
function linkTarget(href: string | null): string | null {
  if (!href || href.startsWith("#") || /^javascript:/i.test(href)) return null;
  try {
    const url = new URL(href);
    if (/(^|\.)google\.com$/.test(url.hostname) && url.pathname === "/url") {
      return url.searchParams.get("q") ?? href;
    }
  } catch {
    return null;
  }
  return href;
}

/** Whether an element has a margin worth a blank line on one side. Without
 * an inline margin, `fallback` says whether it has one by default. */
function margin(el: HTMLElement, side: "top" | "bottom", fallback: boolean): boolean {
  const value =
    side === "top"
      ? css(el, "margin-top") || css(el, "margin-block-start")
      : css(el, "margin-bottom") || css(el, "margin-block-end");
  if (!value) return fallback;
  return pixels(value) > GAP_PX;
}

function pixels(value: string): number {
  const number = Number.parseFloat(value);
  if (Number.isNaN(number)) return 0;
  if (value.endsWith("pt")) return (number * 4) / 3;
  if (value.endsWith("em") || value.endsWith("rem")) return number * 16;
  return number;
}

/** An element's content as one line of inline markdown, for table cells. */
function inlineMarkdown(el: HTMLElement): string {
  const converter = new Converter();
  converter.walk(el, styleOf(el, PLAIN), {
    quote: 0,
    listDepth: 0,
    ordered: false,
    inItem: true,
    heading: 0,
  });
  converter.close();
  const runs = converter.blocks.flatMap((b) => (b.kind === "text" ? b.runs : []));
  return renderRuns(runs, false).replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|").trim();
}

function render(blocks: Block[]): string {
  const lines: string[] = [];
  const blank = () => {
    if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
  };
  // Numbered-list counters by depth; a bullet list holds -1, so switching
  // between kinds starts the count again.
  let counters: number[] = [];
  for (const block of blocks) {
    if (block.kind === "blank") {
      blank();
      continue;
    }
    if (block.kind !== "text" || !block.list) counters = [];
    const quote = "quote" in block ? "> ".repeat(block.quote) : "";
    switch (block.kind) {
      case "rule":
        lines.push("---");
        break;
      case "code":
        lines.push(`${quote}\`\`\``, ...block.text.split("\n").map((l) => quote + l), `${quote}\`\`\``);
        break;
      case "table": {
        const width = Math.max(...block.rows.map((row) => row.length));
        const row = (cells: string[]) =>
          `${quote}| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
        lines.push(row(block.rows[0]), row(Array(width).fill("---")), ...block.rows.slice(1).map(row));
        break;
      }
      case "text": {
        const text = renderRuns(block.runs, block.heading > 0);
        if (block.list) {
          const { depth, ordered, checked } = block.list;
          counters = counters.slice(0, depth);
          const previous = counters[depth - 1] ?? 0;
          counters[depth - 1] = ordered ? Math.max(previous, 0) + 1 : -1;
          const marker = ordered ? `${counters[depth - 1]}.` : "-";
          const box = checked === null ? "" : checked ? "[x] " : "[ ] ";
          const indent = "\t".repeat(depth - 1);
          lines.push(`${quote}${indent}${marker} ${box}${text.replace(/\s*\n\s*/g, " ").trim()}`);
        } else if (block.heading > 0) {
          lines.push(`${quote}${"#".repeat(block.heading)} ${text.replace(/\s*\n\s*/g, " ").trim()}`);
        } else {
          for (const line of text.split("\n")) lines.push(quote + line.trim());
        }
        break;
      }
    }
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

export function sameStyle(a: Style, b: Style): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.strike === b.strike &&
    a.code === b.code &&
    a.href === b.href
  );
}

/** Renders runs of text as inline markdown. Headings are bold already, so
 * bold inside them is dropped. */
function renderRuns(input: Run[], heading: boolean): string {
  // Merge neighbours styled the same way, so "**a****b**" comes out "**ab**".
  const runs: Run[] = [];
  for (const run of input) {
    const last = runs[runs.length - 1];
    if (last && run.text !== "\n" && last.text !== "\n" && sameStyle(last, run)) {
      last.text += run.text;
    } else {
      runs.push({ ...run });
    }
  }
  let out = "";
  let i = 0;
  while (i < runs.length) {
    const href = runs[i].href;
    if (href === null || runs[i].text === "\n") {
      out += styled(runs[i], out.slice(-1), runs[i + 1]?.text[0] ?? "", heading);
      i++;
      continue;
    }
    // Runs with the same link target make up one link.
    let j = i;
    let inner = "";
    while (j < runs.length && runs[j].href === href && runs[j].text !== "\n") {
      inner += styled(runs[j], inner.slice(-1), runs[j + 1]?.text[0] ?? "", heading);
      j++;
    }
    const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
    if (body === href || `${body}/` === href) out += lead + href + trail;
    else if (body) out += `${lead}[${body}](${href.replace(/[()\s]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)})${trail}`;
    else out += inner;
    i = j;
  }
  return out;
}

const WORD = /[\p{L}\p{N}]/u;

/** One run with its markers, keeping spaces at its ends outside them. */
function styled(run: Run, before: string, after: string, heading: boolean): string {
  if (run.text === "\n") return "\n";
  const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(run.text)!;
  if (!body) return run.text;
  let text = body;
  if (run.code) {
    const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((ticks) => ticks.length));
    const ticks = "`".repeat(longest + 1);
    const pad = body.startsWith("`") || body.endsWith("`") ? " " : "";
    text = ticks + pad + body + pad + ticks;
  } else {
    if (run.strike) text = `~~${text}~~`;
    if (run.italic) {
      // "_" doesn't work inside a word; "*" does.
      const inWord = (!lead && WORD.test(before)) || (!trail && WORD.test(after));
      const marker = inWord ? "*" : "_";
      text = marker + text + marker;
    }
    if (run.bold && !heading) text = `**${text}**`;
  }
  return lead + text + trail;
}
