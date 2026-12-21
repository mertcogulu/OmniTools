/**
 * Fold text for matching across languages: lowercases, removes diacritics
 * (ş→s, ğ→g, ü→u, ё→е, é→e) and maps Turkish dotless/dotted i, so "Birleştir",
 * "birlestir" and "BİRLEŞTİR" all match.
 */
export function normalizeForSearch(input: string): string {
  return input
    .replace(/İ/g, "i")
    .replace(/I/g, "i")
    .replace(/ı/g, "i")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function tokenize(input: string): string[] {
  const n = normalizeForSearch(input);
  return n ? n.split(" ") : [];
}
