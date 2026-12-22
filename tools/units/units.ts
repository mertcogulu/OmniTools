/**
 * Unit conversion. Each unit is a factor to the quantity's base unit; every
 * factor is the exact legal definition (SI, NIST SP 811, international yard
 * and pound of 1959), except the few marked as measured or conventional.
 * Temperature is affine and handled separately.
 */
export type Quantity = "length" | "area" | "volume" | "mass" | "temperature" | "speed" | "pressure" | "energy" | "power" | "angle" | "data";

const FT = 0.3048;
const IN = 0.0254;
const LB = 0.45359237;
const G0 = 9.80665;
const US_GAL = 231 * IN ** 3;
const IMP_GAL = 0.00454609;
const BTU = 1055.05585262; // International Table BTU
const MMHG = 133.322387415; // conventional, as defined by 13.5951 g/cm³ × g0

/** Factors to the base unit, in display order. Base units: m, m², m³, kg, m/s, Pa, J, W, degree, bit. */
export const UNITS: Record<Exclude<Quantity, "temperature">, Record<string, number>> = {
  length: { km: 1000, m: 1, cm: 0.01, mm: 0.001, um: 1e-6, nm: 1e-9, mi: 1609.344, yd: 0.9144, ft: FT, in: IN, nmi: 1852 },
  area: { km2: 1e6, ha: 1e4, daa: 1000, m2: 1, cm2: 1e-4, mm2: 1e-6, mi2: 1609.344 ** 2, acre: 4046.8564224, yd2: 0.9144 ** 2, ft2: FT ** 2, in2: IN ** 2 },
  volume: {
    m3: 1,
    l: 0.001,
    ml: 1e-6,
    usgal: US_GAL,
    usqt: US_GAL / 4,
    uspt: US_GAL / 8,
    uscup: US_GAL / 16,
    usfloz: US_GAL / 128,
    tbsp: US_GAL / 256,
    tsp: US_GAL / 768,
    impgal: IMP_GAL,
    imppt: IMP_GAL / 8,
    impfloz: IMP_GAL / 160,
    ft3: FT ** 3,
    in3: IN ** 3,
  },
  mass: { t: 1000, kg: 1, g: 0.001, mg: 1e-6, ug: 1e-9, lb: LB, oz: LB / 16, st: LB * 14, ston: LB * 2000, lton: LB * 2240, ct: 0.0002 },
  speed: { ms: 1, kmh: 1 / 3.6, mph: 1609.344 / 3600, kn: 1852 / 3600, fts: FT },
  pressure: { pa: 1, kpa: 1e3, mpa: 1e6, bar: 1e5, mbar: 100, atm: 101325, psi: (LB * G0) / IN ** 2, mmhg: MMHG, torr: 101325 / 760, inhg: 3386.389 /* conventional, at 0 °C */ },
  energy: { j: 1, kj: 1e3, mj: 1e6, wh: 3600, kwh: 3.6e6, cal: 4.184, kcal: 4184, btu: BTU, ev: 1.602176634e-19, ftlbf: FT * LB * G0 },
  power: { w: 1, kw: 1e3, mw: 1e6, hp: 550 * FT * LB * G0, ps: 75 * G0, btuh: BTU / 3600 },
  angle: { deg: 1, rad: 180 / Math.PI, grad: 0.9, arcmin: 1 / 60, arcsec: 1 / 3600, turn: 360, mrad: 0.18 / Math.PI },
  data: {
    bit: 1,
    kbit: 1e3,
    mbit: 1e6,
    gbit: 1e9,
    byte: 8,
    kb: 8e3,
    mb: 8e6,
    gb: 8e9,
    tb: 8e12,
    pb: 8e15,
    kib: 8 * 2 ** 10,
    mib: 8 * 2 ** 20,
    gib: 8 * 2 ** 30,
    tib: 8 * 2 ** 40,
    pib: 8 * 2 ** 50,
  },
};

/** Temperature scales, converted through kelvin. */
const TEMPERATURE: Record<string, { toK: (x: number) => number; fromK: (k: number) => number }> = {
  c: { toK: (x) => x + 273.15, fromK: (k) => k - 273.15 },
  f: { toK: (x) => ((x + 459.67) * 5) / 9, fromK: (k) => (k * 9) / 5 - 459.67 },
  k: { toK: (x) => x, fromK: (k) => k },
  r: { toK: (x) => (x * 5) / 9, fromK: (k) => (k * 9) / 5 },
};

export function unitIds(q: Quantity): string[] {
  return Object.keys(q === "temperature" ? TEMPERATURE : UNITS[q]);
}

export function convert(q: Quantity, value: number, from: string, to: string): number {
  if (q === "temperature") return TEMPERATURE[to].fromK(TEMPERATURE[from].toK(value));
  const units = UNITS[q];
  if (from === to) return value;
  return (value * units[from]) / units[to];
}

/** Below absolute zero is not a temperature. */
export const belowAbsoluteZero = (q: Quantity, value: number, unit: string) => q === "temperature" && TEMPERATURE[unit].toK(value) < -1e-9;

const groupSeparators = new Map<string, string>();
function groupSeparator(locale: string): string {
  let sep = groupSeparators.get(locale);
  if (sep === undefined) {
    sep = new Intl.NumberFormat(locale).formatToParts(12345).find((p) => p.type === "group")?.value ?? "";
    groupSeparators.set(locale, sep);
  }
  return sep;
}

/**
 * Read a number typed in any of our locales: "1,5", "1.5", "1 234,5",
 * "1,234.5", "-2e3". With both "," and ".", the last one is the decimal
 * separator. With only one of them, it is read as the locale's thousands
 * separator when it is one and the digits come in exact groups of three
 * ("1.180" is 1180 in Turkish, "1,180" is 1180 in English); otherwise it is
 * the decimal separator ("1.5" and "1,5" are 1.5 everywhere).
 */
export function parseNumber(text: string, locale?: string): number {
  let t = text.trim().replace(/[\s  ']/g, "").replace(/^−/, "-");
  if (!t) return NaN;
  const comma = t.lastIndexOf(",");
  const dot = t.lastIndexOf(".");
  const only = comma >= 0 && dot < 0 ? "," : dot >= 0 && comma < 0 ? "." : null;
  const grouped = only === "," ? /^[-+]?\d{1,3}(,\d{3})+$/ : /^[-+]?\d{1,3}(\.\d{3})+$/;
  if (only && locale && groupSeparator(locale) === only && grouped.test(t)) t = t.split(only).join("");
  else if (comma > dot) t = t.replace(/\./g, "").replace(",", ".");
  else if (dot > comma && comma >= 0) t = t.replace(/,/g, "");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return NaN;
  return Number(t);
}

/** A result for people: 12 significant digits, scientific notation when very large or small. */
export function formatNumber(x: number, locale: string): string {
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "0";
  const abs = Math.abs(x);
  const scientific = abs >= 1e15 || abs < 1e-6;
  return new Intl.NumberFormat(locale, { maximumSignificantDigits: 12, notation: scientific ? "scientific" : "standard" }).format(x);
}

/** The same value as plain digits for copying (no grouping, "." decimal). */
export function plainNumber(x: number): string {
  return Number.isFinite(x) ? String(Number(x.toPrecision(12))) : "";
}
