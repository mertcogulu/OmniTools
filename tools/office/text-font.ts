/**
 * Fonts in documents (unit-tested): a run's font is a family name as files write it ("Times New
 * Roman"). Like sizes, the body font, the font most of the text has, becomes the document's own
 * font and is taken off those runs (see liftBody in text-size.ts), so only text in other fonts keeps
 * a font of its own.
 */

/** What the editor's font menu writes (<font face="inherit">) for "the document's font". */
export const DOCUMENT_FONT = "inherit";

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|emoji|math|inherit|initial|unset|revert|-apple-system|blinkmacsystemfont)$/i;

/**
 * A font family name, from the first name of a list ("'Liberation Serif', serif"), without
 * quotes; undefined for generic and system names, CSS words and anything that isn't a name.
 */
export function tidyFont(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const first = name.split(",")[0]!.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
  if (!first || first.length > 64 || GENERIC.test(first) || /[<>{}();"\\]/.test(first)) return undefined;
  return first;
}

/** A DOCX run's font from its w:rFonts: the Latin font, or the theme's major or minor font it names. */
export function rFontsFamily(attrs: Record<string, string> | undefined, theme: { major?: string; minor?: string }): string | undefined {
  if (!attrs) return undefined;
  const own = tidyFont(attrs["w:ascii"] ?? attrs["w:hAnsi"]);
  if (own) return own;
  const t = attrs["w:asciiTheme"] ?? attrs["w:hAnsiTheme"];
  return t ? tidyFont(t.startsWith("major") ? theme.major : t.startsWith("minor") ? theme.minor : undefined) : undefined;
}
