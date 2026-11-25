// How the editor looks. Colors come from CSS variables in styles.css.
//
// Markdown tags map to fixed class names (cm-md-*) styled in styles.css, where
// their order decides which wins when one span carries several — markers must
// beat the link or heading color around them. Code tokens use generated
// classes.

import { HighlightStyle } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { linkTarget } from "./markdown";

export const highlightStyle = HighlightStyle.define([
  { tag: t.heading, class: "cm-md-heading" },
  { tag: t.strong, class: "cm-md-strong" },
  { tag: t.emphasis, class: "cm-md-em" },
  { tag: t.strikethrough, class: "cm-md-strike" },
  { tag: t.monospace, class: "cm-md-code" },
  { tag: t.link, class: "cm-md-link" },
  { tag: t.url, class: "cm-md-url" },
  { tag: linkTarget, class: "cm-md-target" },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName, t.escape], class: "cm-md-mark" },

  // Inside fenced code blocks
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.modifier, t.definitionKeyword], color: "#c79bf2" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: "#b8d98c" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "#f4a27a" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "#6f6b85", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: "#8fb3ff" },
  { tag: [t.typeName, t.className, t.namespace], color: "#f2c879" },
  { tag: [t.propertyName, t.attributeName], color: "#86d0e0" },
  { tag: [t.tagName, t.angleBracket], color: "#f08a9a" },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: "#a7a3b8" },
  { tag: t.meta, color: "#8d89a0" },
  { tag: t.invalid, color: "#ff6b81" },
]);

export const editorTheme = EditorView.theme(
  {
    "&": {
      color: "var(--text)",
      backgroundColor: "transparent",
      fontSize: "var(--editor-size)",
    },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": {
      fontFamily: "var(--serif)",
      lineHeight: "1.65",
      overflow: "visible",
    },
    ".cm-content": {
      padding: "0 0 45vh",
      caretColor: "var(--caret)",
    },
    ".cm-line": { padding: "0" },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--caret)",
      borderLeftWidth: "2px",
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
      { backgroundColor: "var(--selection)" },
    ".cm-placeholder": { color: "var(--dim)", fontStyle: "italic" },

    ".cm-panels": {
      backgroundColor: "var(--panel)",
      color: "var(--text)",
      fontFamily: "var(--sans)",
    },
    ".cm-panels.cm-panels-top": {
      borderBottom: "1px solid var(--border)",
      borderRadius: "8px",
      marginBottom: "12px",
    },
    ".cm-search": { fontSize: "13px", padding: "8px 10px" },
    ".cm-search label": { color: "var(--text-muted)" },
    ".cm-textfield": {
      backgroundColor: "var(--field)",
      border: "1px solid var(--border)",
      borderRadius: "5px",
      color: "var(--text)",
      padding: "3px 6px",
    },
    ".cm-button": {
      backgroundImage: "none",
      backgroundColor: "var(--field)",
      border: "1px solid var(--border)",
      borderRadius: "5px",
      color: "var(--text)",
    },
    ".cm-panel.cm-search [name=close]": { color: "var(--text-muted)" },
    ".cm-searchMatch": { backgroundColor: "var(--match)", borderRadius: "2px" },
    ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "var(--match-strong)" },
  },
  { dark: true },
);
