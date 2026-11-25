// Journal date headers: "Tuesday, November 24, 2026".
//
// Dates are plain local calendar days. They are written with English names
// rather than the system locale so files read the same everywhere and parse
// back reliably.

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const DATE = new RegExp(
  `^(?:${DAYS.join("|")}),\\s+(${MONTHS.join("|")})\\s+(\\d{1,2}),\\s+(\\d{4})$`,
);

/** A calendar day, at local midnight. */
export function day(year: number, month: number, date: number): Date {
  return new Date(year, month, date);
}

export function startOfDay(d: Date): Date {
  return day(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return day(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getTime() === b.getTime();
}

export function formatJournalDate(d: Date): string {
  return `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** The day a header's text names, or null. The weekday is not checked
 * against the date, so a typo there doesn't stop it counting. */
export function parseJournalDate(text: string): Date | null {
  const m = DATE.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]);
  const date = parseInt(m[2], 10);
  const result = day(parseInt(m[3], 10), month, date);
  return result.getMonth() === month && result.getDate() === date ? result : null;
}

/** The text of an ATX header line, without its #s, or null. */
export function headerText(line: string): string | null {
  const m = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
  return m ? (m[1] ?? "") : null;
}

export interface DateHeader {
  date: Date;
  /** Offset of the start of the header line. */
  from: number;
}

/** Every date header in a journal's text, top to bottom. */
export function dateHeaders(text: string): DateHeader[] {
  const found: DateHeader[] = [];
  let from = 0;
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const fenceMark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length) fence = null;
    } else if (fenceMark) {
      fence = fenceMark;
    } else {
      const header = headerText(line);
      const date = header === null ? null : parseJournalDate(header);
      if (date) found.push({ date, from });
    }
    from += line.length + 1;
  }
  return found;
}

/** The day the add-day button adds: the day after the newest date, or today
 * if every date is in the past. */
export function nextJournalDay(dates: Date[], today: Date): Date {
  const start = startOfDay(today);
  const newest = dates.reduce<Date | null>((a, b) => (a === null || b > a ? b : a), null);
  if (newest === null || newest < start) return start;
  return addDays(newest, 1);
}

export function addDayLabel(next: Date, today: Date): string {
  const start = startOfDay(today);
  if (sameDay(next, start)) return "Add today";
  if (sameDay(next, addDays(start, 1))) return "Add tomorrow";
  const sameYear = next.getFullYear() === start.getFullYear();
  const name = `${DAYS[next.getDay()]}, ${MONTHS[next.getMonth()]} ${next.getDate()}`;
  return `Add ${sameYear ? name : `${name}, ${next.getFullYear()}`}`;
}

export interface AddDay {
  from: number;
  insert: string;
  /** Where the cursor goes, as an offset into the text after the insert. */
  cursor: number;
}

/** The edit that adds a new date section above the others. */
export function addDayEdit(text: string, today: Date): AddDay {
  const headers = dateHeaders(text);
  const next = nextJournalDay(headers.map((h) => h.date), today);
  const header = `# ${formatJournalDate(next)}\n`;

  // Above the first date header, or at the top if there are none yet.
  const from = headers.length ? Math.min(...headers.map((h) => h.from)) : 0;
  const followed = text.slice(from).trim() !== "";
  const insert = followed ? `${header}\n\n` : header;
  return { from, insert, cursor: from + header.length };
}
