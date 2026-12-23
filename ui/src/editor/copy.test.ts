// @vitest-environment jsdom

import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { clipForDocs, clipForSlack } from "./copy";
import { markdownSupport } from "./markdown";
import { htmlToMarkdown } from "./paste";

/** The document's text and the part of it between "«" and "»", or all of it. */
function select(marked: string): [EditorState, number, number] {
  const from = Math.max(0, marked.indexOf("«"));
  const text = marked.replace("«", "");
  const to = text.includes("»") ? text.indexOf("»") : text.length;
  const doc = text.replace("»", "");
  return [EditorState.create({ doc, extensions: [markdownSupport()] }), from, to];
}

const slack = (marked: string) => clipForSlack(...select(marked));
const docs = (marked: string) => clipForDocs(...select(marked));

const P = `<p style="margin-top:0pt;margin-bottom:0pt">`;

describe("lists", () => {
  it("become real lists, with an inner list beside the item it belongs to", () => {
    const html =
      `<ul><li aria-level="1">one</li><ul><li aria-level="2">inner</li></ul><li aria-level="1">two</li></ul>`;
    expect(slack("- one\n\t- inner\n- two").html).toBe(html);
    expect(docs("* one\n  * inner\n* two").html).toBe(html);
  });

  it("keep their numbers", () => {
    expect(slack("3. a\n4. b").html).toBe(`<ol start="3"><li aria-level="1">a</li><li aria-level="1">b</li></ol>`);
    expect(docs("1. a\n\n2. b").html).toBe(`<ol><li aria-level="1">a</li><li aria-level="1">b</li></ol>`);
  });

  it("stay apart when a blank line separates bullets", () => {
    expect(docs("- a\n\n- b").html).toBe(`<ul><li aria-level="1">a</li></ul><br><ul><li aria-level="1">b</li></ul>`);
  });

  it("show checkboxes as characters", () => {
    expect(slack("- [ ] a\n- [x] b").html).toBe(
      `<ul><li aria-level="1">☐ a</li><li aria-level="1">☑ b</li></ul>`,
    );
  });

  it("join an item's wrapped lines", () => {
    expect(docs("- one\n  more\n- two").html).toBe(
      `<ul><li aria-level="1">one more</li><li aria-level="1">two</li></ul>`,
    );
  });
});

describe("text styles", () => {
  it("lose their markers", () => {
    expect(slack("a **b** _c_ ~~d~~ `e`").html).toBe("a <b>b</b> <i>c</i> <s>d</s> <code>e</code>");
    expect(slack("**_both_** \\*not\\*").html).toBe("<b><i>both</i></b> *not*");
    expect(slack("`` a`b `` x").html).toBe("<code>a`b</code> x");
  });

  it("cover links, but only ones that work elsewhere", () => {
    expect(slack("[a **b**](https://x.com/?a=1&b=2)").html).toBe(
      `<a href="https://x.com/?a=1&amp;b=2">a </a><a href="https://x.com/?a=1&amp;b=2"><b>b</b></a>`,
    );
    expect(slack("see https://x.com and <https://y.com>").html).toBe(
      `see <a href="https://x.com">https://x.com</a> and <a href="https://y.com">https://y.com</a>`,
    );
    expect(slack("[a](./other.md) [todo]").html).toBe("a [todo]");
  });

  it("escape HTML", () => {
    expect(docs("a <b> & c").html).toBe(`${P}a &lt;b&gt; &amp; c</p>`);
  });
});

describe("part of a document", () => {
  it("keeps the first bullet when the selection starts at its text", () => {
    expect(slack("- «one\n- two»").html).toBe(`<ul><li aria-level="1">one</li><li aria-level="1">two</li></ul>`);
  });

  it("is just text within one line", () => {
    expect(slack("- some «words» here").html).toBe("words");
    expect(slack("# A «header»").html).toBe("header");
    expect(slack("**all «bold» text**").html).toBe("<b>bold</b>");
    expect(slack("```\nlet «x» = 1\n```").html).toBe("<code>x</code>");
  });

  it("leaves out a last line that is only touched", () => {
    expect(slack("«- one\n»- two").html).toBe(`<ul><li aria-level="1">one</li></ul>`);
  });
});

describe("Slack", () => {
  it("gets lines, blank lines, and headers in bold", () => {
    expect(slack("# Plan\nFirst\nSecond\n\nThird").html).toBe("<b>Plan</b><br>First<br>Second<br><br>Third");
  });

  it("gets quotes and code blocks", () => {
    expect(slack("> a\n> b\n\n>>>\nc\n>>>").html).toBe("<blockquote>a<br>b</blockquote><br><blockquote>c</blockquote>");
    expect(slack("```js\nif (a < b) {\n  c\n}\n```").html).toBe("<pre>if (a &lt; b) {\n  c\n}</pre>");
    expect(slack("- a\n\t```\n\tx\n\t```\n- b").html).toBe(
      `<ul><li aria-level="1">a</li></ul><pre>x</pre><ul><li aria-level="1">b</li></ul>`,
    );
  });

  it("gets a table as lined-up text", () => {
    expect(slack("| a | b |\n| --- | --- |\n| long | c |").html).toBe("<pre>a     b\nlong  c</pre>");
  });

  it("has its own markup in the plain text", () => {
    expect(slack("# Plan\n- **a** [b](https://x.com)\n\t1. ~~c~~\n> d").text).toBe(
      "*Plan*\n• *a* b (https://x.com)\n    1. ~c~\n> d",
    );
  });
});

describe("Google Docs", () => {
  it("gets headers, without the blank lines around them", () => {
    expect(docs("Intro\n\n  ## Plan ##\n\nText").html).toBe(`${P}Intro</p><h2>Plan</h2>${P}Text</p>`);
  });

  it("gets tables", () => {
    const { html } = docs("| a | b |\n| --- | --- |\n| `c` | d\\|e |");
    const table = new DOMParser().parseFromString(html, "text/html").querySelector("table")!;
    expect([...table.rows].map((row) => [...row.cells].map((cell) => cell.textContent))).toEqual([
      ["a", "b"],
      ["c", "d|e"],
    ]);
  });

  it("has unmarked plain text", () => {
    expect(docs("- **a**\n- [x] b").text).toBe("• a\n• ☑ b");
  });

  it("reads back as the same markdown when pasted here", () => {
    const text = [
      "First line with **bold**, _italic_ and `code`.",
      "Second line, with a [link](https://example.com/a).",
      "",
      "- one",
      "\t- inner",
      "\t\t1. deep",
      "\t\t2. deeper",
      "- two",
      "",
      "1. first",
      "2. second",
      "",
      "---",
      "Done.",
    ].join("\n");
    expect(htmlToMarkdown(docs(text).html)).toBe(text);
  });
});
