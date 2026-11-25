import { describe, expect, it } from "vitest";
import {
  addDayEdit,
  addDayLabel,
  dateHeaders,
  day,
  formatJournalDate,
  headerText,
  nextJournalDay,
  parseJournalDate,
} from "./journal";

const today = day(2026, 10, 24); // Tuesday, November 24, 2026

describe("journal dates", () => {
  it("formats and parses the header style", () => {
    expect(formatJournalDate(today)).toBe("Tuesday, November 24, 2026");
    expect(parseJournalDate("Tuesday, November 24, 2026")).toEqual(today);
    expect(parseJournalDate("  Tuesday,  November 24,  2026 ")).toEqual(today);
  });

  it("rejects other text and impossible days", () => {
    expect(parseJournalDate("Groceries")).toBeNull();
    expect(parseJournalDate("2026-11-24")).toBeNull();
    expect(parseJournalDate("Monday, February 30, 2026")).toBeNull();
  });

  it("reads header text", () => {
    expect(headerText("# Title")).toBe("Title");
    expect(headerText("### Deep ##")).toBe("Deep");
    expect(headerText("#")).toBe("");
    expect(headerText("#hashtag")).toBeNull();
    expect(headerText("plain")).toBeNull();
  });

  it("finds date headers outside code blocks", () => {
    const text = [
      "# Wednesday, November 25, 2026",
      "## Work",
      "```",
      "# Monday, November 23, 2026",
      "```",
      "### Tuesday, November 24, 2026",
    ].join("\n");
    const found = dateHeaders(text);
    expect(found.map((h) => formatJournalDate(h.date))).toEqual([
      "Wednesday, November 25, 2026",
      "Tuesday, November 24, 2026",
    ]);
    expect(found[1].from).toBe(text.indexOf("### Tuesday"));
  });
});

describe("the add-day button", () => {
  it("adds today, then tomorrow, then the day after the newest", () => {
    expect(nextJournalDay([], today)).toEqual(today);
    expect(nextJournalDay([day(2026, 10, 20)], today)).toEqual(today);
    expect(nextJournalDay([today], today)).toEqual(day(2026, 10, 25));
    expect(nextJournalDay([day(2026, 10, 25), today], today)).toEqual(day(2026, 10, 26));
  });

  it("labels the day it will add", () => {
    expect(addDayLabel(today, today)).toBe("Add today");
    expect(addDayLabel(day(2026, 10, 25), today)).toBe("Add tomorrow");
    expect(addDayLabel(day(2026, 10, 26), today)).toBe("Add Thursday, November 26");
    expect(addDayLabel(day(2027, 0, 1), today)).toBe("Add Friday, January 1, 2027");
  });

  it("puts the new section above the newest and the cursor under it", () => {
    const text = "Preamble\n\n# Monday, November 23, 2026\nold";
    const edit = addDayEdit(text, today);
    const result = text.slice(0, edit.from) + edit.insert + text.slice(edit.from);
    expect(result).toBe("Preamble\n\n# Tuesday, November 24, 2026\n\n\n# Monday, November 23, 2026\nold");
    expect(result.slice(0, edit.cursor)).toBe("Preamble\n\n# Tuesday, November 24, 2026\n");
  });

  it("starts an empty journal with today", () => {
    const edit = addDayEdit("", today);
    expect(edit).toEqual({ from: 0, insert: "# Tuesday, November 24, 2026\n", cursor: 29 });
  });
});
