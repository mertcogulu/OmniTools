/**
 * Text transforms shared by the case and line tools. Pure functions; the UI
 * runs them on the main thread (they are linear in the text size).
 */

export type CaseMode = "upper" | "lower" | "title" | "sentence";
export type LineMode = "dedupe" | "sort" | "reverse" | "shuffle" | "remove-empty" | "normalize";
export type CleanMode = "strip-html" | "strip-accents" | "unicode-normalize" | "number-lines" | "find-replace";
export type CodecMode = "base64-encode" | "base64-decode" | "url-encode" | "url-decode" | "html-encode" | "html-decode";
export type TransformMode = CaseMode | LineMode | CleanMode | CodecMode;
export type TransformError = "bad_base64" | "not_utf8" | "bad_percent" | "bad_text";
export type NormalForm = "NFC" | "NFD" | "NFKC" | "NFKD";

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
  /** Remove HTML: start a new line after paragraphs, list items, <br> and similar. */
  htmlBreaks: boolean;
  /** Remove HTML: turn &amp; and &#233; into & and é. */
  decodeEntities: boolean;
  /** Strip accents: also replace letters that have no accent to remove (ı → i, ß → ss). */
  specialLetters: boolean;
  normalForm: NormalForm;
  numberStart: number;
  numberSeparator: string;
  /** Number lines: leave empty lines without a number. */
  numberSkipEmpty: boolean;
  /** Number lines: pad numbers with zeros to the same width. */
  numberPad: boolean;
  find: string;
  replace: string;
  matchCase: boolean;
  wholeWord: boolean;
  /** Base64: URL-safe alphabet (- and _), no padding. */
  base64UrlSafe: boolean;
  /** URL encode: a whole address (keeps : / ? & = #) instead of one value. */
  urlWhole: boolean;
  /** URL encode: spaces as + (HTML form encoding). */
  urlForm: boolean;
  /** URL decode: + means a space, as in query strings. */
  urlPlusIsSpace: boolean;
  /** HTML encode: also write every non-ASCII character as &#x…; */
  htmlEncodeAll: boolean;
  /** HTML decode: the decoder; the app passes the browser's, which knows every named entity. */
  htmlDecoder?: (s: string) => string;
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
  htmlBreaks: true,
  decodeEntities: true,
  specialLetters: true,
  normalForm: "NFC",
  numberStart: 1,
  numberSeparator: ". ",
  numberSkipEmpty: false,
  numberPad: false,
  find: "",
  replace: "",
  matchCase: false,
  wholeWord: false,
  base64UrlSafe: false,
  urlWhole: false,
  urlForm: false,
  urlPlusIsSpace: true,
  htmlEncodeAll: false,
};

export interface TransformResult {
  text: string;
  linesBefore: number;
  linesAfter: number;
  /** Find and replace: how many matches were replaced. */
  replacements?: number;
  /** The input could not be decoded; `text` is empty. */
  error?: TransformError;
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

// ---- HTML to text -------------------------------------------------------

// The entities people meet in practice; others are left as written.
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»",
  euro: "€", pound: "£", yen: "¥", cent: "¢", sect: "§", para: "¶", deg: "°", plusmn: "±", times: "×", divide: "÷",
  middot: "·", bull: "•", shy: "\u00ad", iexcl: "¡", iquest: "¿", zwj: "\u200d", zwnj: "\u200c",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

const BLOCK = "address|article|aside|blockquote|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul";

/**
 * Turn HTML into plain text with string rules only: nothing is parsed into a
 * document, so no script runs and nothing is loaded.
 */
function stripHtml(html: string, o: TransformOptions): string {
  let s = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style|template|noscript|head)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<!doctype[^>]*>/gi, "");
  if (o.htmlBreaks) {
    // Source line breaks are just spaces in HTML. Then mark breaks: \u0001 for a
    // paragraph end, \u0002 for <br>, \u0003 for other block edges.
    s = s.replace(/[ \t]*\r?\n[ \t]*/g, " ");
    s = s
      .replace(/<\/(?:p|h[1-6]|blockquote|pre|table|ul|ol|dl)\s*>|<hr\b[^>]*>/gi, "\u0001")
      .replace(/<br\b[^>]*>/gi, "\u0002")
      .replace(new RegExp(`</?(?:${BLOCK})\\b[^>]*>`, "gi"), "\u0003");
  }
  s = s.replace(/<\/?[a-z][^>]*>/gi, "");
  if (o.htmlBreaks) {
    // A run of marks becomes one break, or a blank line after a paragraph or two <br>.
    s = s.replace(/[ \t]*[\u0001-\u0003][\u0001-\u0003 \t]*/g, (run) =>
      run.includes("\u0001") || (run.match(/\u0002/g)?.length ?? 0) >= 2 ? "\n\n" : "\n",
    );
  }
  if (o.decodeEntities) s = decodeEntities(s);
  if (o.htmlBreaks) {
    s = s
      .split("\n")
      .map((l) => l.replace(/ {2,}/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^\n+|\n+$/g, "");
  }
  return s;
}

// ---- accents --------------------------------------------------------------

// Letters with no combining mark to remove, written the plain Latin way.
const SPECIAL: Record<string, string> = {
  ı: "i", ß: "ss", ẞ: "SS", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ð: "d", Ð: "D", þ: "th", Þ: "Th",
  æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ħ: "h", Ħ: "H", ŧ: "t", Ŧ: "T", ŀ: "l", Ŀ: "L",
};

/**
 * Remove accents from Latin and Greek letters only: in Cyrillic, й and ё are
 * letters of their own, so they stay.
 */
function stripAccents(text: string, o: TransformOptions): string {
  const out = text
    .normalize("NFD")
    .replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1")
    .normalize("NFC");
  return o.specialLetters ? out.replace(/[ıßẞøØłŁđĐðÐþÞæÆœŒħĦŧŦŀĿ]/g, (c) => SPECIAL[c]) : out;
}

// ---- find and replace -----------------------------------------------------

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Plain-text find and replace. The search text is escaped, so the pattern has
 * no backtracking that could freeze the page; whole words use Unicode-aware
 * boundaries (letters, digits, underscore).
 */
function findReplace(text: string, o: TransformOptions): { text: string; count: number } {
  if (!o.find) return { text, count: 0 };
  let source = escapeRegExp(o.find);
  if (o.wholeWord) source = `(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])`;
  const re = new RegExp(source, o.matchCase ? "gu" : "giu");
  let count = 0;
  // A function replacement, so "$&" in the replacement text is inserted literally.
  const out = text.replace(re, () => {
    count++;
    return o.replace;
  });
  return { text: out, count };
}

// ---- encoders and decoders ---------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

type Codec = { ok: true; text: string } | { ok: false; error: TransformError };

function base64Decode(input: string): Codec {
  let s = input.trim().replace(/^data:[^,]*;base64,/i, "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.replace(/=+$/, "").length % 4 === 1) return { ok: false, error: "bad_base64" };
  s = s.replace(/=+$/, "");
  s += "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, error: "not_utf8" };
  }
}

function codec(mode: CodecMode, text: string, o: TransformOptions): Codec {
  try {
    switch (mode) {
      case "base64-encode": {
        const b = bytesToBase64(new TextEncoder().encode(text));
        return { ok: true, text: o.base64UrlSafe ? b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : b };
      }
      case "base64-decode":
        return base64Decode(text);
      case "url-encode": {
        if (text.isWellFormed && !text.isWellFormed()) return { ok: false, error: "bad_text" };
        const out = o.urlWhole ? encodeURI(text) : encodeURIComponent(text);
        return { ok: true, text: o.urlForm && !o.urlWhole ? out.replace(/%20/g, "+") : out };
      }
      case "url-decode":
        return { ok: true, text: decodeURIComponent(o.urlPlusIsSpace ? text.replace(/\+/g, " ") : text) };
      case "html-encode": {
        const out = text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
        return { ok: true, text: o.htmlEncodeAll ? out.replace(/[^\x00-\x7e]/gu, (c) => `&#x${c.codePointAt(0)!.toString(16).toUpperCase()};`) : out };
      }
      case "html-decode":
        return { ok: true, text: (o.htmlDecoder ?? decodeEntities)(text) };
    }
  } catch {
    return { ok: false, error: mode === "url-decode" ? "bad_percent" : "bad_text" };
  }
}

const CODECS = new Set<TransformMode>(["base64-encode", "base64-decode", "url-encode", "url-decode", "html-encode", "html-decode"]);
const isCodec = (m: TransformMode): m is CodecMode => CODECS.has(m);

export function transformText(text: string, mode: TransformMode, options: Partial<TransformOptions> = {}): TransformResult {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const parts = splitLines(text);
  const before = parts.lines.length;
  if (mode === "upper" || mode === "lower" || mode === "title" || mode === "sentence") {
    const out =
      mode === "upper" ? text.toLocaleUpperCase(o.locale) : mode === "lower" ? text.toLocaleLowerCase(o.locale) : mode === "title" ? titleCase(text, o) : sentenceCase(text, o);
    return { text: out, linesBefore: before, linesAfter: before };
  }
  if (isCodec(mode)) {
    const r = codec(mode, text, o);
    return r.ok ? { text: r.text, linesBefore: before, linesAfter: splitLines(r.text).lines.length } : { text: "", linesBefore: before, linesAfter: 0, error: r.error };
  }
  if (mode === "strip-html") {
    const out = stripHtml(text, o);
    return { text: out, linesBefore: before, linesAfter: splitLines(out).lines.length };
  }
  if (mode === "strip-accents") return { text: stripAccents(text, o), linesBefore: before, linesAfter: before };
  if (mode === "unicode-normalize") return { text: text.normalize(o.normalForm), linesBefore: before, linesAfter: before };
  if (mode === "find-replace") {
    const r = findReplace(text, o);
    return { text: r.text, linesBefore: before, linesAfter: splitLines(r.text).lines.length, replacements: r.count };
  }
  if (mode === "number-lines") {
    const counted = o.numberSkipEmpty ? parts.lines.filter((l) => !isBlank(l)).length : parts.lines.length;
    const width = o.numberPad ? String(o.numberStart + Math.max(0, counted - 1)).length : 0;
    let n = o.numberStart;
    const lines = parts.lines.map((l) => (o.numberSkipEmpty && isBlank(l) ? l : String(n++).padStart(width, "0") + o.numberSeparator + l));
    return { text: joinLines({ ...parts, lines }), linesBefore: before, linesAfter: before };
  }
  const lines = transformLines(mode, parts.lines, o);
  return { text: joinLines({ ...parts, lines }), linesBefore: before, linesAfter: lines.length };
}
