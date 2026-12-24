/**
 * APA 7, MLA 9 and Chicago 17 (bibliography) citations, bibliography sorting, meeting agendas and
 * weighted decision matrices (unit-tested).
 */

/* ---------- citations ---------- */

export type SourceType = "book" | "article" | "website" | "chapter";
export type CitationStyle = "apa" | "mla" | "chicago";

export interface Person {
  last: string;
  first: string;
}

export interface Source {
  type: SourceType;
  authors: Person[];
  /** Organisation as author when there are no people (e.g. "World Health Organization"). */
  organization: string;
  title: string;
  /** Journal, website or book (for chapters) name. */
  container: string;
  editors: Person[];
  publisher: string;
  city: string;
  edition: string;
  volume: string;
  issue: string;
  pages: string;
  year: string;
  month: string;
  day: string;
  doi: string;
  url: string;
  accessed: string;
}

export const emptySource = (type: SourceType = "book"): Source => ({
  type,
  authors: [],
  organization: "",
  title: "",
  container: "",
  editors: [],
  publisher: "",
  city: "",
  edition: "",
  volume: "",
  issue: "",
  pages: "",
  year: "",
  month: "",
  day: "",
  doi: "",
  url: "",
  accessed: "",
});

/** A run of text, italic or not. */
export type Run = { text: string; italic?: boolean };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MLA_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

/** "Ada Lovelace", "Lovelace, Ada", "Lovelace, A. B." → { last, first }. */
export function parsePerson(s: string): Person | null {
  const t = s.trim().replace(/\s+/g, " ");
  if (!t) return null;
  if (t.includes(",")) {
    const [last, ...rest] = t.split(",");
    return { last: last!.trim(), first: rest.join(",").trim() };
  }
  const parts = t.split(" ");
  if (parts.length === 1) return { last: parts[0]!, first: "" };
  // Keep particles with the surname: "Ludwig van Beethoven" → van Beethoven.
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|der|den|de|del|della|di|da|du|la|le|bin|ibn|al)$/i.test(parts[i - 1]!)) i--;
  return { last: parts.slice(i).join(" "), first: parts.slice(0, i).join(" ") };
}

export const parsePeople = (text: string) => text.split(/\n|;/).map(parsePerson).filter((p): p is Person => !!p);

/** "Ada Byron" → "A. B."; hyphenated names keep the hyphen: "Jean-Paul" → "J.-P." */
export const initials = (first: string) =>
  first
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w
        .split("-")
        .map((p) => (/^[A-Z]\.$/i.test(p) ? p.toUpperCase() : p ? `${[...p][0]!.toUpperCase()}.` : ""))
        .join("-"),
    )
    .join(" ");

const full = (p: Person) => (p.first ? `${p.first} ${p.last}` : p.last);
const inverted = (p: Person) => (p.first ? `${p.last}, ${p.first}` : p.last);
const apaName = (p: Person) => (p.first ? `${p.last}, ${initials(p.first)}` : p.last);
const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);
const pagesRange = (p: string) => p.trim().replace(/\s*[-–—]+\s*/g, "–");
const doiUrl = (doi: string) => {
  const d = doi.trim().replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
  return d ? `https://doi.org/${d}` : "";
};

function apaAuthors(a: Person[]): string {
  const n = a.map(apaName);
  if (n.length === 1) return n[0]!;
  if (n.length === 2) return `${n[0]}, & ${n[1]}`;
  if (n.length <= 20) return `${n.slice(0, -1).join(", ")}, & ${n[n.length - 1]}`;
  return `${n.slice(0, 19).join(", ")}, . . . ${n[n.length - 1]}`;
}

function mlaAuthors(a: Person[]): string {
  if (a.length === 1) return inverted(a[0]!);
  if (a.length === 2) return `${inverted(a[0]!)}, and ${full(a[1]!)}`;
  return `${inverted(a[0]!)}, et al`;
}

function chicagoAuthors(a: Person[]): string {
  const list = a.length > 10 ? a.slice(0, 7) : a;
  const names = list.map((p, i) => (i === 0 ? inverted(p) : full(p)));
  if (a.length > 10) return `${names.join(", ")}, et al`;
  if (names.length === 1) return names[0]!;
  if (names.length === 2) return `${names[0]}, and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

const editorsList = (e: Person[], f: (p: Person) => string) => (e.length <= 2 ? e.map(f).join(" and ") : `${e.slice(0, -1).map(f).join(", ")}, and ${f(e[e.length - 1]!)}`);

function monthName(m: string, list: string[]): string {
  const n = Number(m);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? list[n - 1]! : m.trim();
}

/** Clean up runs: drop empties, merge neighbours with the same style. */
function tidy(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const last = out[out.length - 1];
    if (last && !!last.italic === !!r.italic) last.text += r.text;
    else out.push({ ...r });
  }
  return out;
}

export function cite(s: Source, style: CitationStyle): Run[] {
  const title = s.title.trim();
  const container = s.container.trim();
  const people = s.authors;
  const org = s.organization.trim();
  const year = s.year.trim();
  const link = doiUrl(s.doi) || s.url.trim();
  const pages = pagesRange(s.pages);
  const r: Run[] = [];
  const t = (text: string) => r.push({ text });
  const i = (text: string) => r.push({ text, italic: true });

  if (style === "apa") {
    const who = people.length ? apaAuthors(people) : org;
    const date = s.type === "website" && year && s.month ? `${year}, ${monthName(s.month, MONTHS)}${s.day ? ` ${Number(s.day) || s.day}` : ""}` : year || "n.d.";
    if (who) t(`${end(who)} (${date}). `);
    else {
      // No author: the title moves to the author position.
      if (s.type === "book" || s.type === "website") i(end(title));
      else t(end(title));
      t(` (${date}). `);
    }
    if (who) {
      if (s.type === "book" || s.type === "website") i(title);
      else t(title);
    }
    if (s.type === "book") {
      if (s.edition) t(` (${s.edition} ed.)`);
      if (who) t(". ");
      if (s.publisher) t(`${end(s.publisher)} `);
    } else if (s.type === "article") {
      if (who) t(". ");
      if (container) {
        i(container);
        if (s.volume) {
          t(", ");
          i(s.volume);
        }
        if (s.issue) t(`(${s.issue})`);
        if (pages) t(`, ${pages}`);
        t(". ");
      }
    } else if (s.type === "website") {
      if (who) t(". ");
      if (container && container !== who) t(`${end(container)} `);
    } else {
      if (who) t(". ");
      if (container) {
        t("In ");
        if (s.editors.length) t(`${editorsList(s.editors, (p) => (p.first ? `${initials(p.first)} ${p.last}` : p.last))} (${s.editors.length > 1 ? "Eds." : "Ed."}), `);
        i(container);
        if (pages) t(` (pp. ${pages})`);
        t(". ");
      }
      if (s.publisher) t(`${end(s.publisher)} `);
    }
    if (link) t(link);
  } else if (style === "mla") {
    const who = people.length ? mlaAuthors(people) : org;
    if (who) t(`${end(who)} `);
    const quoted = s.type !== "book";
    if (quoted) t(`“${end(title)}” `);
    else {
      i(title);
      t(". ");
    }
    const parts: Run[][] = [];
    if (s.type === "chapter" && container) parts.push([{ text: container, italic: true }]);
    if (s.type !== "book" && s.type !== "chapter" && container) parts.push([{ text: container, italic: true }]);
    if (s.type === "chapter" && s.editors.length) parts.push([{ text: `edited by ${editorsList(s.editors, full)}` }]);
    if (s.edition) parts.push([{ text: `${s.edition} ed.` }]);
    if (s.volume) parts.push([{ text: `vol. ${s.volume}` }]);
    if (s.issue) parts.push([{ text: `no. ${s.issue}` }]);
    if (s.publisher && !(s.type === "website" && s.publisher === container)) parts.push([{ text: s.publisher }]);
    const date = [s.day && s.type === "website" ? String(Number(s.day) || s.day) : "", s.month && s.type !== "book" ? monthName(s.month, MLA_MONTHS) : "", year].filter(Boolean).join(" ");
    if (date) parts.push([{ text: date }]);
    if (pages) parts.push([{ text: `${pages.includes("–") ? "pp." : "p."} ${pages}` }]);
    if (link) parts.push([{ text: link.replace(/^https?:\/\//, s.doi ? "https://" : "") }]);
    parts.forEach((p, k) => {
      r.push(...p);
      t(k < parts.length - 1 ? ", " : ".");
    });
    if (s.type === "website" && s.accessed) t(` Accessed ${formatAccess(s.accessed, "mla")}.`);
  } else {
    const who = people.length ? chicagoAuthors(people) : org;
    if (who) t(`${end(who)} `);
    if (s.type === "book") {
      i(end(title));
      t(" ");
      if (s.edition) t(`${s.edition} ed. `);
      const place = [s.city.trim(), s.publisher.trim()].filter(Boolean).join(": ");
      t(`${[place, year].filter(Boolean).join(", ")}${place || year ? ". " : ""}`);
    } else if (s.type === "article") {
      t(`“${end(title)}” `);
      if (container) i(container);
      if (s.volume) t(` ${s.volume}`);
      if (s.issue) t(`, no. ${s.issue}`);
      if (year) t(` (${s.month ? `${monthName(s.month, MONTHS)} ` : ""}${year})`);
      t(pages ? `: ${pages}. ` : ". ");
    } else if (s.type === "website") {
      t(`“${end(title)}” `);
      if (container) t(`${end(container)} `);
      if (year) t(`${s.month ? `${monthName(s.month, MONTHS)} ${s.day ? `${Number(s.day) || s.day}, ` : ""}` : ""}${year}. `);
      else if (s.accessed) t(`Accessed ${formatAccess(s.accessed, "chicago")}. `);
    } else {
      t(`“${end(title)}” In `);
      if (container) i(container);
      if (s.editors.length) t(`, edited by ${editorsList(s.editors, full)}`);
      t(pages ? `, ${pages}. ` : ". ");
      const place = [s.city.trim(), s.publisher.trim()].filter(Boolean).join(": ");
      t(`${[place, year].filter(Boolean).join(", ")}${place || year ? ". " : ""}`);
    }
    if (link) t(`${link}.`);
  }
  const out = tidy(r);
  const last = out[out.length - 1];
  if (last) last.text = last.text.replace(/\s+$/, "").replace(/\.\.$/, ".");
  return out;
}

/** "2024-03-05" → "5 Mar. 2024" (MLA) or "March 5, 2024" (Chicago); other text is kept. */
export function formatAccess(iso: string, style: "mla" | "chicago"): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso.trim();
  const d = Number(m[3]);
  const mo = Number(m[2]);
  return style === "mla" ? `${d} ${MLA_MONTHS[mo - 1]} ${m[1]}` : `${MONTHS[mo - 1]} ${d}, ${m[1]}`;
}

export const runsToText = (runs: Run[]) => runs.map((r) => r.text).join("");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const runsToHtml = (runs: Run[]) => runs.map((r) => (r.italic ? `<i>${esc(r.text)}</i>` : esc(r.text))).join("");
export const runsToMarkdown = (runs: Run[]) => runs.map((r) => (r.italic ? `*${r.text.replace(/\*/g, "\\*")}*` : r.text.replace(/\*/g, "\\*"))).join("");

/* ---------- bibliography sorter ---------- */

export interface SortOptions {
  /** Entries separated by blank lines instead of one per line. */
  blankLineSeparated: boolean;
  dedupe: boolean;
  ignoreArticles: boolean;
  numbering: "none" | "numbers" | "brackets";
  locale: string;
}

const ARTICLES = /^(?:the|a|an|der|die|das|le|la|les|el|los|las|il|lo)\s+/i;

/** Text an entry is sorted by: punctuation and quotes removed, leading articles optionally skipped. */
export function sortKey(entry: string, ignoreArticles: boolean): string {
  let k = entry
    .trim()
    .replace(/^\[?\d+[.)\]]\s*/, "")
    .replace(/^[“”"'‘’*_(]+/, "");
  if (ignoreArticles) k = k.replace(ARTICLES, "");
  return k;
}

export function sortBibliography(text: string, o: SortOptions): { entries: string[]; removed: number } {
  const raw = (o.blankLineSeparated ? text.split(/\n\s*\n/) : text.split(/\n/)).map((e) => e.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  // Strip any existing numbering so re-sorting a numbered list works.
  const cleaned = raw.map((e) => e.replace(/^\[\d+\]\s*|^\d+[.)]\s+/, ""));
  const coll = new Intl.Collator(o.locale, { sensitivity: "base", numeric: true, ignorePunctuation: true });
  let list = cleaned;
  let removed = 0;
  if (o.dedupe) {
    const seen = new Set<string>();
    list = cleaned.filter((e) => {
      const k = e.toLocaleLowerCase(o.locale).replace(/\s+/g, " ");
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    removed = cleaned.length - list.length;
  }
  const sorted = list
    .map((e, i) => ({ e, i, k: sortKey(e, o.ignoreArticles) }))
    .sort((a, b) => coll.compare(a.k, b.k) || a.i - b.i)
    .map((x) => x.e);
  const entries = sorted.map((e, i) => (o.numbering === "numbers" ? `${i + 1}. ${e}` : o.numbering === "brackets" ? `[${i + 1}] ${e}` : e));
  return { entries, removed };
}

/* ---------- meeting agenda ---------- */

export interface AgendaItem {
  topic: string;
  owner: string;
  minutes: number;
}

export interface TimedItem extends AgendaItem {
  start: string;
  end: string;
}

const hm = (mins: number) => {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** Start and end times for each item from a start time "HH:MM"; null when the time is invalid. */
export function scheduleAgenda(start: string, items: AgendaItem[]): { items: TimedItem[]; total: number; end: string } | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(start.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  let at = Number(m[1]) * 60 + Number(m[2]);
  const out: TimedItem[] = [];
  for (const it of items) {
    const mins = Math.max(0, it.minutes || 0);
    out.push({ ...it, minutes: mins, start: hm(at), end: hm(at + mins) });
    at += mins;
  }
  const total = out.reduce((s, x) => s + x.minutes, 0);
  return { items: out, total, end: hm(Number(m[1]) * 60 + Number(m[2]) + total) };
}

export interface AgendaText {
  title: string;
  date: string;
  location: string;
  attendees: string;
  goal: string;
  labels: { date: string; location: string; attendees: string; goal: string; total: string; minutes: string; notes: string };
}

export function agendaMarkdown(a: AgendaText, s: NonNullable<ReturnType<typeof scheduleAgenda>>, withNotes: boolean): string {
  const lines = [`# ${a.title.trim() || "Agenda"}`, ""];
  const meta: [string, string][] = [
    [a.labels.date, a.date.trim()],
    [a.labels.location, a.location.trim()],
    [a.labels.attendees, a.attendees.trim()],
    [a.labels.goal, a.goal.trim()],
  ];
  for (const [k, v] of meta) if (v) lines.push(`**${k}:** ${v}  `);
  if (meta.some(([, v]) => v)) lines.push("");
  s.items.forEach((it, i) => {
    const owner = it.owner.trim() ? ` — ${it.owner.trim()}` : "";
    lines.push(`${i + 1}. **${it.start}–${it.end}** ${it.topic.trim() || "—"}${owner} (${it.minutes} ${a.labels.minutes})`);
    if (withNotes) lines.push(`   - ${a.labels.notes}: `);
  });
  lines.push("", `${a.labels.total}: ${s.total} ${a.labels.minutes} (${s.items[0]?.start ?? ""}–${s.end})`, "");
  return lines.join("\n");
}

/* ---------- decision matrix ---------- */

export interface MatrixResult {
  totals: number[];
  /** Totals as a percentage of the best possible score. */
  percent: number[];
  /** Rank per option (1 = best; ties share a rank). */
  rank: number[];
  weightShare: number[];
}

/** Weighted sum per option: Σ weight × score; scores and weights must be ≥ 0. */
export function decisionMatrix(weights: number[], scores: number[][], maxScore: number): MatrixResult {
  const wSum = weights.reduce((s, w) => s + Math.max(0, w), 0);
  const totals = scores.map((row) => row.reduce((s, x, j) => s + Math.max(0, weights[j] ?? 0) * Math.max(0, x), 0));
  const best = wSum * maxScore;
  const percent = totals.map((t) => (best ? (t / best) * 100 : 0));
  const rank = totals.map((t) => 1 + totals.filter((u) => u > t + 1e-9).length);
  return { totals, percent, rank, weightShare: weights.map((w) => (wSum ? (Math.max(0, w) / wSum) * 100 : 0)) };
}
