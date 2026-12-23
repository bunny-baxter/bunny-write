import { EditorSelection, EditorState, type Extension, type StateCommand, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  checkboxFromBracket,
  continueList,
  deleteIndent,
  detectIndent,
  indentList,
  keepNumbering,
  listIndent,
  listTextStart,
  markerWidget,
  outdentList,
  parseItem,
  redirectTyping,
  renumber,
  renumberLists,
  toggleTask,
} from "./lists";
import { markdownSupport } from "./markdown";

/** Builds a state from text where "|" marks the cursor, or "<" and ">" a
 * selection. */
function stateOf(marked: string, extra: Extension = []): EditorState {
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
  return EditorState.create({ doc: text, selection, extensions: [markdownSupport(), renumberLists, extra] });
}

/** Runs a command and returns the text with "|" at the cursor. */
function run(command: StateCommand, marked: string, extra: Extension = []): string {
  let state = stateOf(marked, extra);
  const handled = command({ state, dispatch: (tr) => (state = tr.state) });
  if (!handled) return "(not handled)";
  const head = state.selection.main.head;
  const text = state.doc.toString();
  return state.selection.main.empty ? text.slice(0, head) + "|" + text.slice(head) : text;
}

describe("parseItem", () => {
  it("reads bullets, numbers and checkboxes", () => {
    expect(parseItem("- one")).toMatchObject({ bullet: "-", markerEnd: 2, task: null });
    expect(parseItem("\t\t12. two")).toMatchObject({ number: 12, delimiter: ".", cols: 8, markerEnd: 6 });
    expect(parseItem("  - [x] done")).toMatchObject({ task: "x", taskAt: 4, markerEnd: 8 });
    expect(parseItem("- [ ]")).toMatchObject({ task: " ", markerEnd: 5 });
    expect(parseItem("-")).toMatchObject({ bullet: "-", markerEnd: 1 });
  });

  it("ignores things that only look like lists", () => {
    expect(parseItem("---")).toBeNull();
    expect(parseItem("-dash")).toBeNull();
    expect(parseItem("**bold**")).toBeNull();
    expect(parseItem("2026 was")).toBeNull();
    expect(parseItem("- [ ]text")).toMatchObject({ task: null, markerEnd: 2 });
  });
});

describe("Tab", () => {
  it("turns a plain line into a bullet", () => {
    expect(run(indentList, "buy |milk")).toBe("- buy |milk");
    expect(run(indentList, "|")).toBe("- |");
  });

  it("bullets each line of a selection, skipping blanks and headers", () => {
    expect(run(indentList, "<# Head\none\n\ntwo>")).toBe("# Head\n- one\n\n- two");
  });

  it("indents an item and its children one level", () => {
    expect(run(indentList, "- a\n- b|\n\t- c\n- d")).toBe("- a\n\t- b|\n\t\t- c\n- d");
  });

  it("never indents more than one level below the item above", () => {
    expect(run(indentList, "- a\n\t- b|")).toBe("- a\n\t- b|");
    expect(run(indentList, "- first|")).toBe("- first|");
    expect(run(indentList, "Intro\n- first|")).toBe("Intro\n- first|");
  });

  it("indents checklist and numbered items too", () => {
    expect(run(indentList, "- [ ] a\n- [ ] b|")).toBe("- [ ] a\n\t- [ ] b|");
    expect(run(indentList, "1. a\n2. b|")).toBe("1. a\n\t2. b|");
  });

  it("inserts a tab inside code blocks", () => {
    expect(run(indentList, "```\nx|\n```")).toBe("```\nx\t|\n```");
  });
});

describe("Shift+Tab", () => {
  it("outdents an item and its children", () => {
    expect(run(outdentList, "- a\n\t- b|\n\t\t- c\n- d")).toBe("- a\n- b|\n\t- c\n- d");
  });

  it("removes the bullet at the top level", () => {
    expect(run(outdentList, "- a|")).toBe("a|");
    expect(run(outdentList, "- [ ] task|")).toBe("task|");
  });

  it("outdents space-indented lists by their own step", () => {
    expect(run(outdentList, "- a\n  - b|\n    - c")).toBe("- a\n- b|\n  - c");
  });
});

describe("Enter", () => {
  it("continues bullets, checklists and numbers", () => {
    expect(run(continueList, "- one|")).toBe("- one\n- |");
    expect(run(continueList, "\t* one|")).toBe("\t* one\n\t* |");
    expect(run(continueList, "- [x] done|")).toBe("- [x] done\n- [ ] |");
    expect(run(continueList, "3) three|")).toBe("3) three\n4) |");
  });

  it("splits an item at the cursor", () => {
    expect(run(continueList, "- one |two")).toBe("- one \n- |two");
  });

  it("renumbers the items below", () => {
    expect(run(continueList, "1. a|\n2. b\n3. c")).toBe("1. a\n2. |\n3. b\n4. c");
  });

  it("outdents an empty nested item, then ends the list", () => {
    expect(run(continueList, "- a\n\t- |")).toBe("- a\n- |");
    expect(run(continueList, "- a\n- |")).toBe("- a\n|");
    expect(run(continueList, "- a\n- [ ] |")).toBe("- a\n|");
  });

  it("leaves other lines to the default", () => {
    expect(run(continueList, "plain|")).toBe("(not handled)");
    expect(run(continueList, "```\n- x|\n```")).toBe("(not handled)");
    expect(run(continueList, "|- x")).toBe("(not handled)");
  });
});

describe("Backspace after indentation", () => {
  it("removes one level", () => {
    expect(run(deleteIndent, "\t\t|- x")).toBe("\t|- x");
    expect(run(deleteIndent, "\t\t- |x")).toBe("(not handled)");
  });
});

describe("checkboxes", () => {
  it("toggles with ⌘Enter", () => {
    expect(run(toggleTask, "- [ ] a|")).toBe("- [x] a|");
    expect(run(toggleTask, "\t- [x] a|")).toBe("\t- [ ] a|");
    expect(run(toggleTask, "<- [ ] a\n- b\n- [x] c>")).toBe("- [x] a\n- b\n- [ ] c");
  });

  it("are made by typing [ ] at the start of a line", () => {
    expect(checkboxFromBracket("[ ")).toBe("- [ ]");
    expect(checkboxFromBracket("\t[")).toBe("\t- [ ]");
    expect(checkboxFromBracket("[X")).toBe("- [x]");
    expect(checkboxFromBracket("- [ ")).toBeNull();
    expect(checkboxFromBracket("text [ ")).toBeNull();
  });
});

describe("renumbering", () => {
  function apply(text: string): string {
    const doc = Text.of(text.split("\n"));
    return EditorState.create({ doc }).update({ changes: renumber(doc) }).state.doc.toString();
  }

  it("numbers each list from its first item", () => {
    expect(apply("1. a\n1. b\n7. c")).toBe("1. a\n2. b\n3. c");
    expect(apply("5. a\n9. b")).toBe("5. a\n6. b");
  });

  it("numbers nested lists separately and resumes the outer one", () => {
    expect(apply("1. a\n\t1. x\n\t5. y\n4. b")).toBe("1. a\n\t1. x\n\t2. y\n2. b");
  });

  it("starts over after other text, and skips code", () => {
    expect(apply("1. a\n\n3. b\nPara\n4. c\n```\n9. z\n```")).toBe("1. a\n\n2. b\nPara\n4. c\n```\n9. z\n```");
  });

  it("happens when a line is deleted", () => {
    let state = stateOf("1. a\n2. b\n3. c|");
    const line = state.doc.line(2);
    state = state.update({ changes: { from: line.from, to: line.to + 1 }, userEvent: "delete" }).state;
    expect(state.doc.toString()).toBe("1. a\n2. c");
  });
});

describe("bullets and checkboxes drawn as widgets", () => {
  const widget = (text: string) => markerWidget(parseItem(text)!, text);

  it("covers a bullet once a space follows it", () => {
    expect(widget("- milk")).toEqual({ from: 0, to: 2 });
    expect(widget("\t*   milk")).toEqual({ from: 1, to: 5 });
    expect(widget("-")).toBeNull();
  });

  it("covers the whole checklist marker, or just the box after a number", () => {
    expect(widget("- [ ] call")).toEqual({ from: 0, to: 6 });
    expect(widget("\t- [x]")).toEqual({ from: 1, to: 6 });
    expect(widget("1. [ ] call")).toEqual({ from: 3, to: 7 });
    expect(widget("1. call")).toBeNull();
  });

  it("sends typing in front of a widget to the item's text", () => {
    expect(redirectTyping("- milk", 0, "x")).toEqual({ offset: 2, prefix: "" });
    expect(redirectTyping("\t- milk", 1, "x")).toEqual({ offset: 3, prefix: "" });
    expect(redirectTyping("- milk", 2, "x")).toBeNull();
    expect(redirectTyping("1. milk", 0, "x")).toBeNull();
    expect(redirectTyping("1. [ ] milk", 0, "x")).toBeNull();
    expect(redirectTyping("1. [ ] milk", 3, "x")).toEqual({ offset: 7, prefix: "" });
  });

  it("adds the space a bare checkbox needs before its text", () => {
    expect(redirectTyping("- [ ]", 5, "c")).toEqual({ offset: 5, prefix: " " });
    expect(redirectTyping("- [ ]", 5, " ")).toBeNull();
    expect(redirectTyping("- [ ]", 0, "c")).toEqual({ offset: 5, prefix: " " });
  });
});

describe("where a list line's text starts", () => {
  const start = (text: string) => listTextStart(EditorState.create({ doc: text, extensions: [markdownSupport()] }), 0);
  it("is past the bullet, number or checkbox", () => {
    expect(start("- item")).toBe(2);
    expect(start("\t\t* item")).toBe(4);
    expect(start("12. item")).toBe(4);
    expect(start("- [ ] task")).toBe(6);
    expect(start("3) [x] task")).toBe(7);
  });

  it("is null off a list line", () => {
    expect(start("plain")).toBeNull();
    expect(start("\tindented")).toBeNull();
    expect(start("```\n- in code\n```".split("\n")[0])).toBeNull();
  });
});

describe("external files", () => {
  const spaces = (n: number) => listIndent.of(" ".repeat(n));

  it("finds the indentation a file uses", () => {
    expect(detectIndent("- a\n    - c\n  - b")).toBe("  ");
    expect(detectIndent("1. a\n   - b")).toBe("   ");
    expect(detectIndent("- a\n\t- b")).toBe("\t");
    expect(detectIndent("- a\n- b\n\n    not a list")).toBe("  ");
  });

  it("indents and outdents one level in the file's own style", () => {
    expect(run(indentList, "- a\n- b|", spaces(2))).toBe("- a\n  - b|");
    expect(run(indentList, "- a\n  - b|", spaces(2))).toBe("- a\n  - b|");
    expect(run(outdentList, "- a\n  - b\n    - c|", spaces(2))).toBe("- a\n  - b\n  - c|");
    expect(run(deleteIndent, "- a\n  - b\n    |- c", spaces(2))).toBe("- a\n  - b\n  |- c");
  });

  it("nests far enough under a numbered item", () => {
    expect(run(indentList, "1. a\n- b|", spaces(2))).toBe("1. a\n   - b|");
  });

  it("leaves numbering alone in a file that isn't numbered in order", () => {
    const remove = (text: string, line: number) => {
      const state = stateOf(`${text}|`, keepNumbering.of(true));
      const { from, to } = state.doc.line(line);
      return state.update({ changes: { from, to: to + 1 }, userEvent: "delete" }).state.doc.toString();
    };
    expect(remove("1. a\n1. b\n\nText\nMore", 4)).toBe("1. a\n1. b\n\nMore");
    expect(remove("1. a\n2. b\n3. c", 2)).toBe("1. a\n2. c");
  });
});
