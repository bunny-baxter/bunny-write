import { describe, expect, it } from "vitest";
import { dashBefore } from "./typography";

describe("em dashes", () => {
  it("come from -- once the next character is typed", () => {
    expect(dashBefore("word--", "w")).toBe(true);
    expect(dashBefore("word --", " ")).toBe(true);
    expect(dashBefore("--", " ")).toBe(true);
    expect(dashBefore("word-", "w")).toBe(false);
  });

  it("leave rules, arrows and comments alone", () => {
    expect(dashBefore("--", "-")).toBe(false);
    expect(dashBefore("---", " ")).toBe(false);
    expect(dashBefore("a --", ">")).toBe(false);
    expect(dashBefore("a <--", " ")).toBe(false);
    expect(dashBefore("<!--", " ")).toBe(false);
  });

  it("leave inline code alone", () => {
    expect(dashBefore("run `git --", "f")).toBe(false);
    expect(dashBefore("run `git` --", " ")).toBe(true);
  });
});
