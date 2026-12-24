/**
 * Flashcard decks and multiple-choice quizzes (own code, unit-tested).
 * Decks use the plain formats other apps import and export: tab- or comma-separated
 * "front, back" rows (Anki, Quizlet), plus JSON. Quizzes read and write the Aiken text
 * format (Moodle) and JSON.
 */

export interface Card {
  front: string;
  back: string;
}

export const MAX_CARDS = 2000;
export const MAX_FIELD = 2000;

export type Separator = "tab" | "comma" | "semicolon";
const SEP: Record<Separator, string> = { tab: "\t", comma: ",", semicolon: ";" };

/** Splits delimited text into rows of fields, honouring double quotes (embedded separators, quotes and newlines). */
export function splitDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let i = 0;
  const s = text.replace(/^﻿/, "");
  while (i < s.length) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else field += c;
      i++;
      continue;
    }
    if (c === '"' && field === "") quoted = true;
    else if (c === sep) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
    i++;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Picks the separator used by most non-empty lines. */
export function detectSeparator(text: string): Separator {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 50);
  const score = (ch: string) => lines.filter((l) => l.includes(ch)).length;
  const t = score("\t"),
    sc = score(";"),
    c = score(",");
  if (t >= Math.max(sc, c) && t > 0) return "tab";
  return sc > c ? "semicolon" : "comma";
}

/** Anki exports start with "#separator:tab", "#html:true" and similar header lines. */
const ANKI_HEADER = /^#[a-z ]+:/i;

export interface ParsedDeck {
  cards: Card[];
  /** Lines that didn't have both a front and a back. */
  skipped: number;
  /** Cards beyond MAX_CARDS that were left out. */
  truncated: number;
}

const clip = (s: string) => s.slice(0, MAX_FIELD);

/** Reads a deck from JSON ({cards:[{front,back}]} or [[front, back]]) or delimited text. */
export function parseDeck(text: string, sep?: Separator): ParsedDeck {
  const trimmed = text.trim();
  if (!trimmed) return { cards: [], skipped: 0, truncated: 0 };
  if (/^[[{]/.test(trimmed)) {
    try {
      const data: unknown = JSON.parse(trimmed);
      const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { cards?: unknown }).cards) ? (data as { cards: unknown[] }).cards : null;
      if (list) {
        const cards: Card[] = [];
        let skipped = 0;
        for (const item of list) {
          const pair = Array.isArray(item) ? item : item && typeof item === "object" ? [(item as Record<string, unknown>).front, (item as Record<string, unknown>).back] : [];
          const [f, b] = pair.map((x: unknown) => (typeof x === "string" || typeof x === "number" ? String(x).trim() : ""));
          if (f && b) cards.push({ front: clip(f), back: clip(b) });
          else skipped++;
        }
        return { cards: cards.slice(0, MAX_CARDS), skipped, truncated: Math.max(0, cards.length - MAX_CARDS) };
      }
    } catch {
      // Not JSON after all: read it as text.
    }
  }
  const lines = trimmed.split(/\r?\n/);
  const body = lines.filter((l, i) => !(i < 6 && ANKI_HEADER.test(l))).join("\n");
  const rows = splitDelimited(body, SEP[sep ?? detectSeparator(body)]);
  const cards: Card[] = [];
  let skipped = 0;
  for (const r of rows) {
    if (r.every((f) => !f.trim())) continue;
    const front = (r[0] ?? "").trim();
    const back = r
      .slice(1)
      .map((x) => x.trim())
      .filter(Boolean)
      .join(" · ");
    if (front && back) cards.push({ front: clip(front), back: clip(back) });
    else skipped++;
  }
  return { cards: cards.slice(0, MAX_CARDS), skipped, truncated: Math.max(0, cards.length - MAX_CARDS) };
}

function quote(field: string, sep: string): string {
  return field.includes(sep) || /["\r\n]/.test(field) || field !== field.trim() ? `"${field.replace(/"/g, '""')}"` : field;
}

export type DeckFormat = "tsv" | "csv" | "json" | "md";

/** Writes a deck. TSV imports into Anki and Quizlet; CSV opens in spreadsheets. */
export function serializeDeck(cards: Card[], format: DeckFormat, title = ""): string {
  if (format === "json") return JSON.stringify({ title: title || undefined, cards }, null, 2) + "\n";
  if (format === "md") {
    const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
    return `${title ? `# ${title}\n\n` : ""}| # | Front | Back |\n| --: | --- | --- |\n${cards.map((c, i) => `| ${i + 1} | ${esc(c.front)} | ${esc(c.back)} |`).join("\n")}\n`;
  }
  const sep = format === "tsv" ? "\t" : ",";
  return cards.map((c) => `${quote(c.front, sep)}${sep}${quote(c.back, sep)}`).join("\r\n") + "\r\n";
}

/* ---------- study session ---------- */

/** Fisher–Yates shuffle with an injectable random source (0 ≤ r < 1). */
export function shuffle<T>(list: readonly T[], random: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export interface Session {
  /** Card indexes still to show, in order. */
  queue: number[];
  /** Cards answered correctly at the first attempt. */
  firstTry: number[];
  /** Cards missed at least once. */
  missed: number[];
  /** Total answers given. */
  answers: number;
}

export function startSession(count: number, order: number[] = Array.from({ length: count }, (_, i) => i)): Session {
  return { queue: order, firstTry: [], missed: [], answers: 0 };
}

/** How many cards later a missed card comes back. */
export const AGAIN_GAP = 3;

/** Records an answer to the card at the head of the queue. A missed card returns a few cards later until it's known. */
export function answer(s: Session, known: boolean): Session {
  const [card, ...rest] = s.queue;
  if (card === undefined) return s;
  if (known) {
    const firstTry = s.missed.includes(card) ? s.firstTry : [...s.firstTry, card];
    return { queue: rest, firstTry, missed: s.missed, answers: s.answers + 1 };
  }
  const queue = [...rest];
  queue.splice(Math.min(AGAIN_GAP, queue.length), 0, card);
  return { queue, firstTry: s.firstTry, missed: s.missed.includes(card) ? s.missed : [...s.missed, card], answers: s.answers + 1 };
}

/** Lower-cases, strips accents, punctuation and extra spaces, for lenient typed answers. */
export function normalizeAnswer(s: string, locale = "en"): string {
  return s
    .toLocaleLowerCase(locale)
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ı/g, "i")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** "exact" after normalizing, "close" for one typo in answers of 5+ characters, otherwise "wrong". */
export function checkTyped(given: string, expected: string, locale = "en"): "exact" | "close" | "wrong" {
  const g = normalizeAnswer(given, locale);
  if (!g) return "wrong";
  const options = expected.split(/\s*[;/·]\s*/).map((e) => normalizeAnswer(e, locale));
  options.push(normalizeAnswer(expected, locale));
  if (options.includes(g)) return "exact";
  return options.some((e) => e.length >= 5 && distance(g, e) <= 1) ? "close" : "wrong";
}

/* ---------- multiple-choice quizzes ---------- */

export interface Question {
  text: string;
  options: string[];
  /** Indexes of correct options (at least one). */
  correct: number[];
}

export const MAX_QUESTIONS = 500;
export const MAX_OPTIONS = 8;

export interface QuizIssue {
  question: number;
  code: "no_text" | "few_options" | "empty_option" | "no_correct" | "duplicate_option";
}

export function validateQuiz(qs: Question[]): QuizIssue[] {
  const out: QuizIssue[] = [];
  qs.forEach((q, i) => {
    if (!q.text.trim()) out.push({ question: i, code: "no_text" });
    if (q.options.length < 2) out.push({ question: i, code: "few_options" });
    if (q.options.some((o) => !o.trim())) out.push({ question: i, code: "empty_option" });
    const norm = q.options.map((o) => o.trim().toLowerCase()).filter(Boolean);
    if (new Set(norm).size !== norm.length) out.push({ question: i, code: "duplicate_option" });
    if (!q.correct.some((c) => c >= 0 && c < q.options.length)) out.push({ question: i, code: "no_correct" });
  });
  return out;
}

const LETTERS = "ABCDEFGH";

/**
 * Aiken format: question line, options "A." or "A)" one per line, then "ANSWER: X".
 * Blank lines separate questions. Questions without a valid answer are skipped.
 */
export function parseAiken(text: string): { questions: Question[]; skipped: number } {
  const blocks: string[][] = [];
  let cur: string[] = [];
  for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) {
      if (cur.length) blocks.push(cur);
      cur = [];
      continue;
    }
    cur.push(line);
    if (/^ANSWER\s*:/i.test(line)) {
      blocks.push(cur);
      cur = [];
    }
  }
  if (cur.length) blocks.push(cur);
  const questions: Question[] = [];
  let skipped = 0;
  for (const b of blocks) {
    const ans = b.findIndex((l) => /^ANSWER\s*:/i.test(l));
    const opts: string[] = [];
    const letters: string[] = [];
    const textLines: string[] = [];
    for (const l of b.slice(0, ans < 0 ? b.length : ans)) {
      const m = /^([A-H])\s*[.)]\s+(.*)$/.exec(l);
      if (m && (opts.length || textLines.length) && m[1] === LETTERS[opts.length]) {
        letters.push(m[1]!);
        opts.push(m[2]!.trim());
      } else if (!opts.length) textLines.push(l);
      else opts[opts.length - 1] += ` ${l}`;
    }
    const letter = ans >= 0 ? b[ans]!.replace(/^ANSWER\s*:\s*/i, "").trim().toUpperCase().slice(0, 1) : "";
    const idx = letters.indexOf(letter);
    if (!textLines.length || opts.length < 2 || idx < 0) {
      skipped++;
      continue;
    }
    questions.push({ text: textLines.join(" ").slice(0, MAX_FIELD), options: opts.map(clip), correct: [idx] });
  }
  return { questions: questions.slice(0, MAX_QUESTIONS), skipped };
}

/** Aiken supports one correct answer per question; others are left out and counted. */
export function toAiken(qs: Question[]): { text: string; left: number } {
  const ok = qs.filter((q) => q.correct.length === 1 && q.options.length <= MAX_OPTIONS);
  const flat = (s: string) => s.replace(/\s*\r?\n\s*/g, " ").trim();
  const text = ok.map((q) => `${flat(q.text)}\n${q.options.map((o, i) => `${LETTERS[i]}. ${flat(o)}`).join("\n")}\nANSWER: ${LETTERS[q.correct[0]!]}`).join("\n\n");
  return { text: text ? text + "\n" : "", left: qs.length - ok.length };
}

export function parseQuizJson(text: string): Question[] | null {
  try {
    const data: unknown = JSON.parse(text);
    const list = Array.isArray(data) ? data : (data as { questions?: unknown })?.questions;
    if (!Array.isArray(list)) return null;
    const out: Question[] = [];
    for (const q of list.slice(0, MAX_QUESTIONS)) {
      if (!q || typeof q !== "object") continue;
      const r = q as Record<string, unknown>;
      const options = Array.isArray(r.options) ? r.options.filter((o): o is string => typeof o === "string").slice(0, MAX_OPTIONS).map(clip) : [];
      const correct = (Array.isArray(r.correct) ? r.correct : [r.correct]).filter((c): c is number => Number.isInteger(c) && (c as number) >= 0 && (c as number) < options.length);
      if (typeof r.text === "string" && options.length >= 2 && correct.length) out.push({ text: clip(r.text), options, correct: [...new Set(correct)].sort((a, b) => a - b) });
    }
    return out;
  } catch {
    return null;
  }
}

/** Printable quiz with an answer key at the end. */
export function quizMarkdown(qs: Question[], title: string, keyLabel: string): string {
  const head = title ? `# ${title}\n\n` : "";
  const body = qs.map((q, i) => `${i + 1}. ${q.text}\n${q.options.map((o, j) => `   - ${LETTERS[j]}) ${o}`).join("\n")}`).join("\n\n");
  const key = qs.map((q, i) => `${i + 1}. ${q.correct.map((c) => LETTERS[c]).join(", ")}`).join("\n");
  return `${head}${body}\n\n---\n\n## ${keyLabel}\n\n${key}\n`;
}

/** Scores answers: a question counts as right only when exactly the correct options are chosen. */
export function scoreQuiz(qs: Question[], chosen: number[][]): { right: number; wrong: number[] } {
  const wrong: number[] = [];
  qs.forEach((q, i) => {
    const c = [...(chosen[i] ?? [])].sort((a, b) => a - b);
    if (c.length !== q.correct.length || c.some((x, k) => x !== q.correct[k])) wrong.push(i);
  });
  return { right: qs.length - wrong.length, wrong };
}

export const optionLetter = (i: number) => LETTERS[i] ?? String(i + 1);
