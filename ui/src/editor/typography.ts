// Typing "--" makes an em dash.

/** Whether typing `typed` after `before` (the line up to the cursor) should
 * first turn the "--" at its end into an em dash. It happens on the next
 * character, as in Google Docs, so "---" (a rule) and arrows ("-->", "<--")
 * can still be typed. Inside inline code it doesn't. */
export function dashBefore(before: string, typed: string): boolean {
  if (!before.endsWith("--") || typed === "") return false;
  if (typed[0] === "-" || typed[0] === ">") return false;
  const prior = before.charAt(before.length - 3);
  if (prior === "-" || prior === "<" || prior === "!") return false;
  // An odd number of backticks means an inline code span is open.
  return (before.match(/`/g) ?? []).length % 2 === 0;
}
