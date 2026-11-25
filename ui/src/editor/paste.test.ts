// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "./paste";

// Google Docs puts every run of text in a span with its full style, wraps
// the lot in a normal-weight <b>, and marks list nesting with aria-level.
const SPAN =
  "font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;" +
  "font-variant:normal;vertical-align:baseline;white-space:pre;white-space:pre-wrap;";
const span = (text: string, extra = "font-weight:400;font-style:normal;text-decoration:none;") =>
  `<span style="${SPAN}${extra}">${text}</span>`;
const bold = (text: string) => span(text, "font-weight:700;font-style:normal;text-decoration:none;");
const italic = (text: string) => span(text, "font-weight:400;font-style:italic;text-decoration:none;");
const mono = (text: string) =>
  `<span style="font-size:11pt;font-family:'Courier New',monospace;font-weight:400;">${text}</span>`;
const para = (inner: string) =>
  `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">${inner}</p>`;
const heading = (level: number, text: string) =>
  `<h${level} dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;">${span(text)}</h${level}>`;
const item = (level: number, inner: string, type = "disc", attrs = "") =>
  `<li dir="ltr" style="list-style-type:${type};font-size:11pt;font-weight:400;" aria-level="${level}"${attrs}>` +
  `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation">${inner}</p></li>`;
const list = (tag: "ul" | "ol", inner: string) =>
  `<${tag} style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${inner}</${tag}>`;
const docs = (inner: string) =>
  `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c4d-7fff-0000">${inner}</b>`;

describe("pasting from Google Docs", () => {
  it("keeps bold and italics from span styles, not the wrapping <b>", () => {
    const html = docs(para(span("Book the ") + bold("train") + span(", and ") + italic("maybe") + span(" a car.")));
    expect(htmlToMarkdown(html)).toBe("Book the **train**, and _maybe_ a car.");
  });

  it("makes headers, one line per paragraph, and blank lines from empty paragraphs", () => {
    const html = docs(
      heading(1, "Trip notes") + para(span("First line.")) + para(span("Second line.")) + "<br>" +
        heading(2, "Next") + para(span("More.")),
    );
    expect(htmlToMarkdown(html)).toBe(
      "# Trip notes\nFirst line.\nSecond line.\n\n## Next\nMore.",
    );
  });

  it("puts a blank line before a header that has space above it", () => {
    const html = docs(para(span("Intro.")) + heading(1, "Section") + para(span("Body.")));
    expect(htmlToMarkdown(html)).toBe("Intro.\n\n# Section\nBody.");
  });

  it("nests bulleted and numbered lists by aria-level", () => {
    const html = docs(
      list(
        "ul",
        item(1, span("Lisbon")) +
          list("ul", item(2, span("Alfama"), "circle") + item(2, bold("Belém"), "circle")) +
          item(1, span("Porto")),
      ) +
        "<br>" +
        list("ol", item(1, span("Pack"), "decimal") + item(1, span("Go"), "decimal")),
    );
    expect(htmlToMarkdown(html)).toBe(
      "- Lisbon\n\t- Alfama\n\t- **Belém**\n- Porto\n\n1. Pack\n2. Go",
    );
  });

  it("makes checklist items checkboxes", () => {
    const html = docs(
      list(
        "ul",
        item(1, span("Buy tickets"), "none", ' role="checkbox" aria-checked="true"') +
          item(1, span("Pack"), "none", ' role="checkbox" aria-checked="false"'),
      ),
    );
    expect(htmlToMarkdown(html)).toBe("- [x] Buy tickets\n- [ ] Pack");
  });

  it("unwraps Google's redirect links, and keeps plain URLs bare", () => {
    const redirect =
      "https://www.google.com/url?q=https://www.cp.pt/trains&amp;sa=D&amp;source=editors&amp;ust=1&amp;usg=x";
    const link = (href: string, text: string) =>
      `<a href="${href}" style="text-decoration:none;">${span(text, "color:#1155cc;text-decoration:underline;")}</a>`;
    const html = docs(
      para(span("See ") + link(redirect, "CP trains") + span(" or ") + link("https://example.com/", "https://example.com/")),
    );
    expect(htmlToMarkdown(html)).toBe("See [CP trains](https://www.cp.pt/trains) or https://example.com/");
  });

  it("makes monospace text code", () => {
    const html = docs(para(span("Run ") + mono("npm test") + span(" first.")));
    expect(htmlToMarkdown(html)).toBe("Run `npm test` first.");
  });

  it("drops bold inside headers, which are bold already", () => {
    const html = docs(`<h2 style="margin-top:18pt;margin-bottom:6pt;">${bold("Plan")}</h2>`);
    expect(htmlToMarkdown(html)).toBe("## Plan");
  });

  it("keeps spaces at the ends of part of a paragraph", () => {
    expect(htmlToMarkdown(docs(span(" and ") + bold("this") + span(" ")))).toBe(" and **this** ");
  });

  it("uses * for italics inside a word", () => {
    expect(htmlToMarkdown(docs(para(span("un") + italic("believ") + span("able"))))).toBe("un*believ*able");
  });
});

describe("pasting other HTML", () => {
  it("converts tags, with blank lines between paragraphs", () => {
    const html =
      "<h1>Title</h1>\n<p>Some <strong>bold</strong>, <em>italic</em>, <del>gone</del> and <code>x = 1</code>.</p>\n" +
      "<p>Second <a href='https://example.com'>link</a>.</p>\n<blockquote><p>Quoted</p></blockquote>\n" +
      "<ul><li>One</li><li>Two<ul><li>Two a</li></ul></li></ul>";
    expect(htmlToMarkdown(html)).toBe(
      "# Title\n\nSome **bold**, _italic_, ~~gone~~ and `x = 1`.\n\nSecond [link](https://example.com).\n\n" +
        "> Quoted\n\n- One\n- Two\n\t- Two a",
    );
  });

  it("fences preformatted code", () => {
    const html = "<p>Before</p><pre><code>let a = 1;\n  let b = 2;\n</code></pre><p>After</p>";
    expect(htmlToMarkdown(html)).toBe("Before\n\n```\nlet a = 1;\n  let b = 2;\n```\n\nAfter");
  });

  it("turns tables into pipe tables", () => {
    const html = "<table><tr><th>Day</th><th>Plan</th></tr><tr><td>Mon</td><td><b>Lisbon</b></td></tr></table>";
    expect(htmlToMarkdown(html)).toBe("| Day | Plan |\n| --- | --- |\n| Mon | **Lisbon** |");
  });

  it("keeps task list checkboxes", () => {
    const html =
      '<ul><li><input type="checkbox" checked disabled> Done</li><li><input type="checkbox" disabled> Not yet</li></ul>';
    expect(htmlToMarkdown(html)).toBe("- [x] Done\n- [ ] Not yet");
  });

  it("merges neighbouring runs with the same style", () => {
    expect(htmlToMarkdown("<p><b>one</b><b> two</b></p>")).toBe("**one two**");
  });

  it("leaves code from an editor or terminal as plain text", () => {
    const vscode =
      '<meta charset="utf-8"><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Menlo, Monaco, \'Courier New\', monospace;white-space: pre;">' +
      '<div><span style="color: #569cd6;">const</span><span style="color: #d4d4d4;"> a = </span><span style="color: #b5cea8;">1</span>;</div></div>';
    expect(htmlToMarkdown(vscode)).toBeNull();
  });

  it("gives up on HTML with no text", () => {
    expect(htmlToMarkdown('<img src="x.png">')).toBeNull();
  });
});
