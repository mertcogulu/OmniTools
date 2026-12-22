/**
 * Focused counters (unit-tested): characters in every unit that limits are
 * measured in (graphemes, code points, UTF-16, UTF-8 bytes, SMS segments),
 * sentences and paragraphs with their lengths, and reading time at a chosen
 * speed. The plain overview of all counts stays in the word counter (D-019).
 */

const graphemes = new Map<string, Intl.Segmenter>();
const wordSegs = new Map<string, Intl.Segmenter>();
function grapheme(locale: string) {
  let s = graphemes.get(locale);
  if (!s) graphemes.set(locale, (s = new Intl.Segmenter(locale, { granularity: "grapheme" })));
  return s;
}
function wordSeg(locale: string) {
  let s = wordSegs.get(locale);
  if (!s) wordSegs.set(locale, (s = new Intl.Segmenter(locale, { granularity: "word" })));
  return s;
}

export function countWords(text: string, locale = "en"): number {
  let n = 0;
  for (const s of wordSeg(locale).segment(text)) if (s.isWordLike) n++;
  return n;
}

/* ------------------------------- Characters ------------------------------- */

/** GSM 03.38 default alphabet; the extension table costs two septets. */
const GSM_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM_EXTENDED = new Set("^{}\\[~]|€\f");

export interface Sms {
  encoding: "gsm7" | "ucs2";
  /** Septets (GSM-7) or UTF-16 code units (UCS-2). */
  units: number;
  segments: number;
  perSegment: number;
  /** Units left before another segment is needed. */
  remaining: number;
  /** Characters that force UCS-2, in order of first appearance (at most 10). */
  nonGsm: string[];
}

export function smsInfo(text: string): Sms {
  let septets = 0;
  const nonGsm = new Set<string>();
  for (const ch of text) {
    if (GSM_BASIC.has(ch)) septets += 1;
    else if (GSM_EXTENDED.has(ch)) septets += 2;
    // Variation selectors, joiners and combining marks are listed with nothing visible; skip them.
    else if (!/^[\p{M}\u200D\uFE0E\uFE0F]$/u.test(ch)) nonGsm.add(ch);
    else nonGsm.add("");
  }
  const gsm = nonGsm.size === 0;
  const units = gsm ? septets : text.length;
  const single = gsm ? 160 : 70;
  const multi = gsm ? 153 : 67;
  const segments = units === 0 ? 0 : units <= single ? 1 : Math.ceil(units / multi);
  const perSegment = segments > 1 ? multi : single;
  const remaining = segments === 0 ? single : segments * perSegment - units;
  return { encoding: gsm ? "gsm7" : "ucs2", units, segments, perSegment, remaining, nonGsm: [...nonGsm].filter(Boolean).slice(0, 10) };
}

export interface CharStats {
  graphemes: number;
  noSpaces: number;
  codePoints: number;
  utf16: number;
  utf8Bytes: number;
  letters: number;
  digits: number;
  spaces: number;
  punctuation: number;
  emoji: number;
  /** Line breaks (CRLF counts once). */
  lineBreaks: number;
}

export function charStats(text: string, locale = "en"): CharStats {
  let g = 0;
  let noSpaces = 0;
  let letters = 0;
  let digits = 0;
  let spaces = 0;
  let punctuation = 0;
  let emoji = 0;
  for (const { segment } of grapheme(locale).segment(text)) {
    g++;
    if (/^\s+$/u.test(segment)) {
      spaces++;
      continue;
    }
    noSpaces++;
    if (/^\p{L}/u.test(segment)) letters++;
    else if (/^\p{N}/u.test(segment)) digits++;
    else if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(segment)) emoji++;
    else if (/^[\p{P}\p{S}]/u.test(segment)) punctuation++;
  }
  return {
    graphemes: g,
    noSpaces,
    codePoints: [...text].length,
    utf16: text.length,
    utf8Bytes: new TextEncoder().encode(text).length,
    letters,
    digits,
    spaces,
    punctuation,
    emoji,
    lineBreaks: (text.match(/\r\n|\r|\n/g) ?? []).length,
  };
}

/* -------------------------- Sentences, paragraphs -------------------------- */

export interface Piece {
  text: string;
  words: number;
}

/**
 * Titles and abbreviations that end with a dot but not a sentence (EN, TR, RU),
 * plus single-letter initials. Browsers' sentence rules split after them.
 */
const ABBREVIATION = /(?:^|[\s(])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|no|inc|ltd|co|fig|approx|doç|av|sn|vb|vs|örn|bkz|yy|г|гг|ул|им|т\.е|т\.д|т\.п|др|проф|\p{Lu})\.$/iu;

/** Sentences via Intl.Segmenter; fragments without letters or digits are dropped. */
export function sentences(text: string, locale = "en"): Piece[] {
  const seg = new Intl.Segmenter(locale, { granularity: "sentence" });
  const parts: string[] = [];
  let carry = "";
  for (const { segment } of seg.segment(text)) {
    // A line break inside a paragraph (a list item, a heading) also ends a sentence.
    const lines = (carry + segment).split(/\n+/);
    carry = "";
    const last = lines.pop() ?? "";
    parts.push(...lines);
    if (ABBREVIATION.test(last.trimEnd())) carry = last;
    else parts.push(last);
  }
  if (carry) parts.push(carry);
  const out: Piece[] = [];
  for (const part of parts) {
    const t = part.trim();
    if (/[\p{L}\p{N}]/u.test(t)) out.push({ text: t, words: countWords(t, locale) });
  }
  return out;
}

export function paragraphs(text: string, locale = "en"): (Piece & { sentences: number })[] {
  return text
    .split(/\r?\n[ \t]*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => /[\p{L}\p{N}]/u.test(p))
    .map((p) => ({ text: p, words: countWords(p, locale), sentences: sentences(p, locale).length }));
}

export interface LengthSummary {
  count: number;
  totalWords: number;
  average: number;
  median: number;
  longest: number;
  /** Indexes of pieces over the limit. */
  over: number[];
}

export function summarize(pieces: Piece[], limit: number): LengthSummary {
  const w = pieces.map((p) => p.words);
  const sorted = [...w].sort((a, b) => a - b);
  const total = w.reduce((a, b) => a + b, 0);
  const mid = sorted.length >> 1;
  return {
    count: pieces.length,
    totalWords: total,
    average: pieces.length ? total / pieces.length : 0,
    median: sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
    longest: sorted.length ? sorted[sorted.length - 1] : 0,
    over: w.flatMap((n, i) => (n > limit ? [i] : [])),
  };
}

/* ------------------------------- Reading time ------------------------------ */

export const WPM_PRESETS = { slow: 180, average: 230, fast: 300, skim: 450, speaking: 140, presentation: 120 } as const;
export type WpmPreset = keyof typeof WPM_PRESETS;

/** Whole seconds needed for `words` at `wpm` (rounded up; 0 for no words). */
export function readingSeconds(words: number, wpm: number): number {
  if (words <= 0 || !(wpm > 0)) return 0;
  return Math.ceil((words / wpm) * 60);
}

/** "1:05:09" style split. */
export function splitDuration(seconds: number): { h: number; m: number; s: number } {
  return { h: Math.floor(seconds / 3600), m: Math.floor((seconds % 3600) / 60), s: seconds % 60 };
}
