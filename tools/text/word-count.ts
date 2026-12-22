/**
 * Word, character, sentence and paragraph counts (unit-tested). Uses
 * Intl.Segmenter, so words are found correctly in every language, including
 * ones without spaces (Chinese, Japanese, Thai), and an emoji or an accented
 * letter counts as one character, as people see it.
 */

export interface TextStats {
  words: number;
  characters: number;
  charactersNoSpaces: number;
  sentences: number;
  paragraphs: number;
  lines: number;
  /** Minutes, at 230 words per minute (silent reading). */
  readingMinutes: number;
  /** Minutes, at 140 words per minute (reading aloud). */
  speakingMinutes: number;
}

export const READING_WPM = 230;
export const SPEAKING_WPM = 140;

const segmenters = new Map<string, { grapheme: Intl.Segmenter; word: Intl.Segmenter; sentence: Intl.Segmenter }>();
function segmentersFor(locale: string) {
  let s = segmenters.get(locale);
  if (!s) {
    s = {
      grapheme: new Intl.Segmenter(locale, { granularity: "grapheme" }),
      word: new Intl.Segmenter(locale, { granularity: "word" }),
      sentence: new Intl.Segmenter(locale, { granularity: "sentence" }),
    };
    segmenters.set(locale, s);
  }
  return s;
}

function count<T>(it: Iterable<T>, keep: (x: T) => boolean = () => true): number {
  let n = 0;
  for (const x of it) if (keep(x)) n++;
  return n;
}

export function textStats(text: string, locale = "en"): TextStats {
  const seg = segmentersFor(locale);
  const words = count(seg.word.segment(text), (s) => !!s.isWordLike);
  const characters = count(seg.grapheme.segment(text));
  const charactersNoSpaces = count(seg.grapheme.segment(text), (s) => !/^\s+$/u.test(s.segment));
  const sentences = count(seg.sentence.segment(text), (s) => /[\p{L}\p{N}]/u.test(s.segment));
  const paragraphs = text.split(/\n\s*\n/).filter((p) => p.trim()).length;
  const lines = text ? text.split(/\r\n|\r|\n/).length : 0;
  return {
    words,
    characters,
    charactersNoSpaces,
    sentences,
    paragraphs,
    lines,
    readingMinutes: words / READING_WPM,
    speakingMinutes: words / SPEAKING_WPM,
  };
}
