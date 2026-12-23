/**
 * CMYK approximation, colour schemes and CSS named colours (unit-tested).
 * CMYK here is the simple device-independent formula, not a print profile.
 */
import { hslToRgb, rgbToHsl, type RGBA } from "./color";

export interface CMYK {
  c: number; // 0–100
  m: number;
  y: number;
  k: number;
}

export function rgbToCmyk({ r, g, b }: RGBA): CMYK {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const k = 1 - Math.max(R, G, B);
  if (k >= 1 - 1e-12) return { c: 0, m: 0, y: 0, k: 100 };
  const f = (x: number) => ((1 - x - k) / (1 - k)) * 100;
  return { c: f(R), m: f(G), y: f(B), k: k * 100 };
}

export function cmykToRgb({ c, m, y, k }: CMYK): RGBA {
  const K = 1 - k / 100;
  return { r: 255 * (1 - c / 100) * K, g: 255 * (1 - m / 100) * K, b: 255 * (1 - y / 100) * K, a: 1 };
}

export type Scheme = "complementary" | "analogous" | "triadic" | "splitComplementary" | "tetradic" | "monochromatic";
export const SCHEMES: Scheme[] = ["complementary", "analogous", "triadic", "splitComplementary", "tetradic", "monochromatic"];

const OFFSETS: Record<Exclude<Scheme, "monochromatic">, number[]> = {
  complementary: [0, 180],
  analogous: [-30, 0, 30],
  triadic: [0, 120, 240],
  splitComplementary: [0, 150, 210],
  tetradic: [0, 90, 180, 270],
};

/** Colours for a scheme, starting from the base colour (which is always included first). */
export function palette(base: RGBA, scheme: Scheme): RGBA[] {
  const hsl = rgbToHsl({ ...base, a: 1 });
  if (scheme === "monochromatic") {
    const ls = [hsl.l, ...[15, 30, 45, 60, 75, 90].filter((l) => Math.abs(l - hsl.l) >= 7.5)].slice(0, 6).sort((x, y) => x - y);
    return ls.map((l) => (l === hsl.l ? { ...base, a: 1 } : hslToRgb({ ...hsl, l })));
  }
  const offs = OFFSETS[scheme];
  const ordered = [0, ...offs.filter((o) => o !== 0)];
  return ordered.map((o) => (o === 0 ? { ...base, a: 1 } : hslToRgb({ ...hsl, h: (((hsl.h + o) % 360) + 360) % 360 })));
}

/** Tints (towards white) and shades (towards black) in `steps` even steps, base in the middle. */
export function tintsAndShades(base: RGBA, steps = 4): RGBA[] {
  const mix = (t: number, to: number) => ({ r: base.r + (to - base.r) * t, g: base.g + (to - base.g) * t, b: base.b + (to - base.b) * t, a: 1 });
  const out: RGBA[] = [];
  for (let i = steps; i >= 1; i--) out.push(mix(i / (steps + 1), 255));
  out.push({ ...base, a: 1 });
  for (let i = 1; i <= steps; i++) out.push(mix(i / (steps + 1), 0));
  return out;
}

/** The 148 named colours of CSS Color Level 4 (gray and grey spellings both listed). */
export const CSS_NAMED_COLORS: Record<string, string> = {
  aliceblue: "f0f8ff", antiquewhite: "faebd7", aqua: "00ffff", aquamarine: "7fffd4", azure: "f0ffff", beige: "f5f5dc", bisque: "ffe4c4", black: "000000",
  blanchedalmond: "ffebcd", blue: "0000ff", blueviolet: "8a2be2", brown: "a52a2a", burlywood: "deb887", cadetblue: "5f9ea0", chartreuse: "7fff00", chocolate: "d2691e",
  coral: "ff7f50", cornflowerblue: "6495ed", cornsilk: "fff8dc", crimson: "dc143c", cyan: "00ffff", darkblue: "00008b", darkcyan: "008b8b", darkgoldenrod: "b8860b",
  darkgray: "a9a9a9", darkgreen: "006400", darkgrey: "a9a9a9", darkkhaki: "bdb76b", darkmagenta: "8b008b", darkolivegreen: "556b2f", darkorange: "ff8c00", darkorchid: "9932cc",
  darkred: "8b0000", darksalmon: "e9967a", darkseagreen: "8fbc8f", darkslateblue: "483d8b", darkslategray: "2f4f4f", darkslategrey: "2f4f4f", darkturquoise: "00ced1", darkviolet: "9400d3",
  deeppink: "ff1493", deepskyblue: "00bfff", dimgray: "696969", dimgrey: "696969", dodgerblue: "1e90ff", firebrick: "b22222", floralwhite: "fffaf0", forestgreen: "228b22",
  fuchsia: "ff00ff", gainsboro: "dcdcdc", ghostwhite: "f8f8ff", gold: "ffd700", goldenrod: "daa520", gray: "808080", green: "008000", greenyellow: "adff2f",
  grey: "808080", honeydew: "f0fff0", hotpink: "ff69b4", indianred: "cd5c5c", indigo: "4b0082", ivory: "fffff0", khaki: "f0e68c", lavender: "e6e6fa",
  lavenderblush: "fff0f5", lawngreen: "7cfc00", lemonchiffon: "fffacd", lightblue: "add8e6", lightcoral: "f08080", lightcyan: "e0ffff", lightgoldenrodyellow: "fafad2", lightgray: "d3d3d3",
  lightgreen: "90ee90", lightgrey: "d3d3d3", lightpink: "ffb6c1", lightsalmon: "ffa07a", lightseagreen: "20b2aa", lightskyblue: "87cefa", lightslategray: "778899", lightslategrey: "778899",
  lightsteelblue: "b0c4de", lightyellow: "ffffe0", lime: "00ff00", limegreen: "32cd32", linen: "faf0e6", magenta: "ff00ff", maroon: "800000", mediumaquamarine: "66cdaa",
  mediumblue: "0000cd", mediumorchid: "ba55d3", mediumpurple: "9370db", mediumseagreen: "3cb371", mediumslateblue: "7b68ee", mediumspringgreen: "00fa9a", mediumturquoise: "48d1cc", mediumvioletred: "c71585",
  midnightblue: "191970", mintcream: "f5fffa", mistyrose: "ffe4e1", moccasin: "ffe4b5", navajowhite: "ffdead", navy: "000080", oldlace: "fdf5e6", olive: "808000",
  olivedrab: "6b8e23", orange: "ffa500", orangered: "ff4500", orchid: "da70d6", palegoldenrod: "eee8aa", palegreen: "98fb98", paleturquoise: "afeeee", palevioletred: "db7093",
  papayawhip: "ffefd5", peachpuff: "ffdab9", peru: "cd853f", pink: "ffc0cb", plum: "dda0dd", powderblue: "b0e0e6", purple: "800080", rebeccapurple: "663399",
  red: "ff0000", rosybrown: "bc8f8f", royalblue: "4169e1", saddlebrown: "8b4513", salmon: "fa8072", sandybrown: "f4a460", seagreen: "2e8b57", seashell: "fff5ee",
  sienna: "a0522d", silver: "c0c0c0", skyblue: "87ceeb", slateblue: "6a5acd", slategray: "708090", slategrey: "708090", snow: "fffafa", springgreen: "00ff7f",
  steelblue: "4682b4", tan: "d2b48c", teal: "008080", thistle: "d8bfd8", tomato: "ff6347", turquoise: "40e0d0", violet: "ee82ee", wheat: "f5deb3",
  white: "ffffff", whitesmoke: "f5f5f5", yellow: "ffff00", yellowgreen: "9acd32",
};

const lin = (c: number) => {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};

/** OKLab coordinates (Björn Ottosson, 2020) for perceptual distance. */
export function oklab({ r, g, b }: RGBA): [number, number, number] {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

const hexToRgb = (h: string): RGBA => ({ r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 });

export interface NamedMatch {
  name: string;
  hex: string;
  /** OKLab distance ×100; 0 is an exact match, under about 2 is hard to tell apart. */
  distance: number;
}

/** The closest CSS named colours; for duplicates (gray/grey, aqua/cyan …) the first spelling wins. */
export function nearestNamed(color: RGBA, count = 5): NamedMatch[] {
  const target = oklab(color);
  const seen = new Set<string>();
  const list: NamedMatch[] = [];
  for (const [name, hex] of Object.entries(CSS_NAMED_COLORS)) {
    if (seen.has(hex)) continue;
    seen.add(hex);
    const [L, A, B] = oklab(hexToRgb(hex));
    list.push({ name, hex: `#${hex}`, distance: Math.hypot(L - target[0], A - target[1], B - target[2]) * 100 });
  }
  return list.sort((a, b) => a.distance - b.distance).slice(0, count);
}

/** Look up a CSS colour name (case and spaces ignored). */
export function namedColor(name: string): RGBA | null {
  const hex = CSS_NAMED_COLORS[name.toLowerCase().replace(/\s+/g, "")];
  return hex ? hexToRgb(hex) : null;
}
