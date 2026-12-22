/**
 * Text transforms shared by the case and line tools. Pure functions; the UI
 * runs them on the main thread (they are linear in the text size).
 */

export type CaseMode = "upper" | "lower" | "title" | "sentence";
export type LineMode = "dedupe" | "sort" | "reverse" | "shuffle" | "remove-empty" | "normalize";
export type TransformMode = CaseMode | LineMode;

export interface TransformOptions {
  /** Language rules for letter case and sorting, e.g. "tr" turns i into İ. */
  locale: string;
  /** Title/sentence case: leave words written in capitals (NASA, PDF) as they are. */
  keepCapitals: boolean;
  /** Dedupe/sort: treat "Apple" and "apple" as the same. */
  ignoreCase: boolean;
  /** Dedupe: ignore spaces at the start and end of lines when comparing. */
  trimCompare: boolean;
  /** Sort: Z–A instead of A–Z. */
  descending: boolean;
  /** Sort: 2 before 10. */
  numeric: boolean;
  /** Remove empty lines: lines with only spaces count as empty. */
  whitespaceIsEmpty: boolean;
  /** Normalize: keep at most this many blank lines in a row. */
  maxBlankLines: number;
  /** Shuffle: random source; tests pass a fixed one. */
  random?: (n: number) => number;
}

export const DEFAULT_OPTIONS: TransformOptions = {
  locale: "en",
  keepCapitals: true,
  ignoreCase: false,
  trimCompare: true,
  descending: false,
  numeric: true,
  whitespaceIsEmpty: true,
  maxBlankLines: 1,
};

export interface TransformResult {
  text: string;
  linesBefore: number;
  linesAfter: number;
}

interface Lines {
  lines: string[];
  eol: string;
  trailing: boolean;
}

/** Split into lines, remembering Windows line endings and a final line break. */
export function splitLines(text: string): Lines {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const trailing = /(\r\n|\r|\n)$/.test(text);
  const body = trailing ? text.replace(/(\r\n|\r|\n)$/, "") : text;
  return { lines: text === "" ? [] : body.split(/\r\n|\r|\n/), eol, trailing };
}

function joinLines({ lines, eol, trailing }: Lines): string {
  return lines.join(eol) + (trailing && lines.length ? eol : "");
}

const isBlank = (line: string) => line.trim() === "";

/** Uniform random integer in [0, n) from the platform's cryptographic source. */
export function cryptoRandom(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

function isAllCaps(word: string, locale: string): boolean {
  return [...word].length > 1 && word === word.toLocaleUpperCase(locale) && word !== word.toLocaleLowerCase(locale);
}

const graphemeSegmenters = new Map<string, Intl.Segmenter>();
function graphemes(locale: string): Intl.Segmenter {
  let seg = graphemeSegmenters.get(locale);
  if (!seg) graphemeSegmenters.set(locale, (seg = new Intl.Segmenter(locale, { granularity: "grapheme" })));
  return seg;
}

function capitalise(word: string, locale: string): string {
  // First user-perceived character, so "éclair" with a combining accent stays intact.
  const first = graphemes(locale).segment(word)[Symbol.iterator]().next().value?.segment ?? "";
  return first.toLocaleUpperCase(locale) + word.slice(first.length).toLocaleLowerCase(locale);
}

/**
 * "Keep words in capitals" protects acronyms in normal text. When most words
 * are in capitals the text is shouting, and keeping them would change nothing.
 */
function keepsCapitals(text: string, o: TransformOptions): boolean {
  if (!o.keepCapitals) return false;
  let words = 0;
  let caps = 0;
  for (const s of new Intl.Segmenter(o.locale, { granularity: "word" }).segment(text)) {
    if (!s.isWordLike) continue;
    words++;
    if (isAllCaps(s.segment, o.locale)) caps++;
  }
  return caps * 2 <= words;
}

function titleCase(text: string, o: TransformOptions): string {
  const keep = keepsCapitals(text, o);
  let out = "";
  for (const s of new Intl.Segmenter(o.locale, { granularity: "word" }).segment(text)) {
    if (!s.isWordLike) out += s.segment;
    else if (keep && isAllCaps(s.segment, o.locale)) out += s.segment;
    else out += capitalise(s.segment, o.locale);
  }
  return out;
}

/**
 * A sentence starts at the beginning, after . ! ? … (or 。！？) and a space or
 * line break, and after a blank line. Intl's sentence rules are not used: they
 * don't start a sentence after a full stop followed by a lowercase word, which
 * is exactly the text this tool has to fix.
 */
function sentenceCase(text: string, o: TransformOptions): string {
  const keep = keepsCapitals(text, o);
  let out = "";
  let start = true;
  let afterStop = false;
  let newlines = 0;
  for (const w of new Intl.Segmenter(o.locale, { granularity: "word" }).segment(text)) {
    const s = w.segment;
    if (w.isWordLike) {
      if (keep && isAllCaps(s, o.locale)) out += s;
      else out += start ? capitalise(s, o.locale) : s.toLocaleLowerCase(o.locale);
      start = afterStop = false;
      newlines = 0;
      continue;
    }
    out += s;
    if (/[.!?…。！？]/.test(s)) afterStop = true;
    if (/\s/.test(s) && afterStop) start = true;
    for (const c of s) if (c === "\n") newlines++;
    if (newlines >= 2) start = true;
  }
  return out;
}

// Spaces other than the ordinary one: no-break, en/em and other typographic spaces, ideographic.
const ODD_SPACES = /[   -   　]/g;
// Invisible characters that only cause trouble in plain text. U+200D (joiner) is kept: emoji need it.
const INVISIBLE = /[​⁠﻿­]/g;

function normalize(lines: string[], max: number): string[] {
  const out: string[] = [];
  let blanks = 0;
  for (const raw of lines) {
    const line = raw.replace(INVISIBLE, "").replace(ODD_SPACES, " ").replace(/[ \t]+/g, " ").trim();
    if (line === "") {
      blanks++;
      if (out.length === 0 || blanks > max) continue;
    } else blanks = 0;
    out.push(line);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

function transformLines(mode: LineMode, lines: string[], o: TransformOptions): string[] {
  switch (mode) {
    case "reverse":
      return [...lines].reverse();
    case "shuffle": {
      const out = [...lines];
      const rnd = o.random ?? cryptoRandom;
      for (let i = out.length - 1; i > 0; i--) {
        const j = rnd(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
    case "remove-empty":
      return lines.filter((l) => (o.whitespaceIsEmpty ? !isBlank(l) : l !== ""));
    case "normalize":
      return normalize(lines, o.maxBlankLines);
    case "dedupe": {
      const seen = new Set<string>();
      return lines.filter((l) => {
        if (isBlank(l)) return true; // blank lines keep paragraphs apart; they are never "duplicates"
        let key = o.trimCompare ? l.trim() : l;
        if (o.ignoreCase) key = key.toLocaleLowerCase(o.locale);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    case "sort": {
      const collator = new Intl.Collator(o.locale, { numeric: o.numeric, sensitivity: o.ignoreCase ? "accent" : "variant" });
      const filled = lines.filter((l) => !isBlank(l));
      const blank = lines.filter(isBlank);
      // Array.prototype.sort is stable, so equal lines keep their order.
      filled.sort((a, b) => (o.descending ? -1 : 1) * collator.compare(a, b));
      return [...filled, ...blank];
    }
  }
}

export function transformText(text: string, mode: TransformMode, options: Partial<TransformOptions> = {}): TransformResult {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const parts = splitLines(text);
  const before = parts.lines.length;
  if (mode === "upper" || mode === "lower" || mode === "title" || mode === "sentence") {
    const out =
      mode === "upper" ? text.toLocaleUpperCase(o.locale) : mode === "lower" ? text.toLocaleLowerCase(o.locale) : mode === "title" ? titleCase(text, o) : sentenceCase(text, o);
    return { text: out, linesBefore: before, linesAfter: before };
  }
  const lines = transformLines(mode, parts.lines, o);
  return { text: joinLines({ ...parts, lines }), linesBefore: before, linesAfter: lines.length };
}
