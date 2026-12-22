/**
 * URL slugs. Letters are transliterated to ASCII (Turkish, Cyrillic, common Latin ligatures and
 * accented letters); everything that isn't a letter or digit becomes the separator.
 */

export interface SlugOptions {
  separator: "-" | "_";
  lowercase: boolean;
  /** Keep letters of any script instead of converting to ASCII. */
  unicode: boolean;
  /** Maximum length; cut at a separator when possible. 0 means no limit. */
  maxLength: number;
}

export const DEFAULT_SLUG: SlugOptions = { separator: "-", lowercase: true, unicode: false, maxLength: 0 };

// Cyrillic: a simplified BGN/PCGN-style romanisation, the form most sites use in URLs.
const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p",
  р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  і: "i", ї: "yi", є: "ye", ґ: "g", ў: "u",
};
// Letters that Unicode decomposition does not turn into ASCII.
const SPECIAL: Record<string, string> = {
  ı: "i", ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", þ: "th", ł: "l", ŋ: "n", ħ: "h", ŧ: "t", ĸ: "k", ſ: "s",
};

function transliterateChar(ch: string): string {
  const lower = ch.toLowerCase();
  const isUpper = lower !== ch;
  const mapped = CYRILLIC[lower] ?? SPECIAL[lower];
  if (mapped === undefined) return ch;
  // Keep the case of the first letter so "Щука" → "Shchuka" when not lower-casing.
  return isUpper && mapped ? mapped[0].toUpperCase() + mapped.slice(1) : mapped;
}

export interface SlugResult {
  slug: string;
  /** Letters or digits that had no ASCII form and were dropped. */
  dropped: number;
}

export function slugify(text: string, o: SlugOptions = DEFAULT_SLUG): SlugResult {
  // İ (Turkish capital dotted I) lower-cases to "i̇" with a combining dot; map it first.
  let s = text.replace(/İ/g, "I").replace(/['’ʼ`]/g, "");
  let dropped = 0;
  if (!o.unicode) {
    s = Array.from(s, transliterateChar).join("");
    s = s.normalize("NFKD").replace(/\p{M}/gu, "");
    s = s.replace(/[\p{L}\p{N}]/gu, (c) => {
      if (/[A-Za-z0-9]/.test(c)) return c;
      dropped++;
      return " ";
    });
  } else {
    s = s.normalize("NFC");
  }
  if (o.lowercase) s = s.toLowerCase();
  const sep = o.separator;
  let slug = s
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(sep);
  if (o.maxLength > 0 && slug.length > o.maxLength) {
    const cut = slug.slice(0, o.maxLength + 1);
    const at = cut.lastIndexOf(sep);
    slug = (at > 0 ? cut.slice(0, at) : slug.slice(0, o.maxLength)).replace(new RegExp(`\\${sep}+$`), "");
  }
  return { slug, dropped };
}
