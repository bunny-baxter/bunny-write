import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { type Style, toggleStyle } from "./format";
import { markdownSupport } from "./markdown";

/** Applies a style to text where "|" marks the cursor, or "<" and ">" a
 * selection, and returns the result marked the same way. */
function format(style: Style, marked: string): string {
  let text = marked;
  let selection: EditorSelection;
  if (text.includes("|")) {
    const at = text.indexOf("|");
    text = text.replace("|", "");
    selection = EditorSelection.single(at);
  } else {
    const from = text.indexOf("<");
    text = text.replace("<", "");
    const to = text.indexOf(">");
    text = text.replace(">", "");
    selection = EditorSelection.single(from, to);
  }
  let state = EditorState.create({ doc: text, selection, extensions: [markdownSupport()] });
  toggleStyle(style)({ state, dispatch: (tr) => (state = tr.state) });
  const { from, to } = state.selection.main;
  const doc = state.doc.toString();
  if (from === to) return `${doc.slice(0, from)}|${doc.slice(from)}`;
  return `${doc.slice(0, from)}<${doc.slice(from, to)}>${doc.slice(to)}`;
}

describe("styling a selection", () => {
  it("wraps it, keeping the text selected so it can be toggled back", () => {
    expect(format("italic", "a <word> b")).toBe("a _<word>_ b");
    expect(format("bold", "a <word> b")).toBe("a **<word>** b");
    expect(format("code", "run <npm test> now")).toBe("run `<npm test>` now");
  });

  it("takes the style off when it is already there", () => {
    expect(format("italic", "a _<word>_ b")).toBe("a <word> b");
    expect(format("italic", "a <_word_> b")).toBe("a <word> b");
    expect(format("italic", "a *<word>* b")).toBe("a <word> b");
    expect(format("bold", "a **<word>** b")).toBe("a <word> b");
    expect(format("code", "run `<npm test>` now")).toBe("run <npm test> now");
  });

  it("removes the style from the whole run when part of it is selected", () => {
    expect(format("italic", "_a <few> words_")).toBe("a <few> words");
  });

  it("tells italics and bold apart", () => {
    expect(format("italic", "**<word>**")).toBe("**_<word>_**");
    expect(format("bold", "_<word>_")).toBe("_**<word>**_");
  });

  it("uses * for italics inside a word, where _ doesn't work", () => {
    expect(format("italic", "un<believ>able")).toBe("un*<believ>*able");
  });

  it("leaves surrounding spaces outside the markers", () => {
    expect(format("italic", "a< word >b")).toBe("a _<word>_ b");
  });

  it("merges styled pieces inside the selection into one run", () => {
    expect(format("italic", "<_a_ b>")).toBe("_<a b>_");
  });

  it("styles each selected line's text, past list markers and hashes", () => {
    expect(format("italic", "- <one\n\t- two>")).toBe("- _<one_\n\t- _two>_");
    expect(format("bold", "<# Title>")).toBe("# **<Title>**");
    expect(format("bold", "- [ ] <buy milk>")).toBe("- [ ] **<buy milk>**");
    expect(format("italic", "<one\n\ntwo>")).toBe("_<one_\n\n_two>_");
  });

  it("styles all the lines when only some are styled already", () => {
    expect(format("bold", "<**one**\ntwo>")).toBe("**<one**\n**two>**");
    expect(format("bold", "<**one**\n**two**>")).toBe("<one\ntwo>");
  });

  it("uses longer backtick runs around code that contains backticks", () => {
    expect(format("code", "<a`b>")).toBe("``<a`b>``");
    expect(format("code", "<say `hi`>")).toBe("`` <say `hi`> ``");
    expect(format("code", "<`tick`>")).toBe("<tick>");
  });

  it("fences code selected across lines", () => {
    expect(format("code", "<one\ntwo>")).toBe("```\n<one\ntwo>\n```");
    expect(format("code", "<one\ntwo\n>three")).toBe("```\n<one\ntwo>\n```\nthree");
  });

  it("does nothing inside a code block", () => {
    expect(format("bold", "```\n<x>\n```")).toBe("```\n<x>\n```");
  });
});

describe("styling at the cursor", () => {
  it("inserts an empty pair to type into, and takes it out again", () => {
    expect(format("italic", "a | b")).toBe("a _|_ b");
    expect(format("italic", "a _|_ b")).toBe("a | b");
    expect(format("bold", "a | b")).toBe("a **|** b");
    expect(format("bold", "a **|** b")).toBe("a | b");
    expect(format("italic", "word|")).toBe("word*|*");
  });

  it("steps out of styled text when at its end", () => {
    expect(format("italic", "_word|_ more")).toBe("_word_| more");
    expect(format("bold", "**word|** more")).toBe("**word**| more");
  });

  it("takes the style off when inside styled text", () => {
    expect(format("italic", "a _wo|rd_ b")).toBe("a wo|rd b");
    expect(format("bold", "a **|word** b")).toBe("a |word b");
  });
});
