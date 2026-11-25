// The markdown dialect the editor understands.

import { commonmarkLanguage, markdown } from "@codemirror/lang-markdown";
import type { LanguageDescription } from "@codemirror/language";
import { Tag, styleTags, tags } from "@lezer/highlight";
import { Autolink, type MarkdownConfig, Strikethrough, TaskList } from "@lezer/markdown";

/** The URL part of `[text](url)`, styled more quietly than a bare URL. */
export const linkTarget = Tag.define(tags.url);

const dialect: MarkdownConfig = {
  // Setext headers would turn a line above `---` into a header, indented code
  // would turn indented text into code, and HTML blocks would swallow lines
  // starting with `<`. None of those belong in these notes.
  remove: ["SetextHeading", "IndentedCode", "HTMLBlock"],
  props: [
    styleTags({
      "Link/URL Image/URL": linkTarget,
      // GFM tags checkboxes as atoms, which code highlighting colors; here they
      // are markers like any other.
      TaskMarker: tags.processingInstruction,
    }),
  ],
};

export function markdownSupport(codeLanguages?: readonly LanguageDescription[]) {
  return markdown({
    base: commonmarkLanguage,
    extensions: [Strikethrough, TaskList, Autolink, dialect],
    codeLanguages: codeLanguages ? [...codeLanguages] : undefined,
    addKeymap: false,
  });
}
