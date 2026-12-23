/**
 * Sales tax, inflation, trip cost settlement, unit prices and kitchen maths (unit-tested).
 */
import { roundCents } from "./finance";

/** Price with stacked sales-tax rates (e.g. state + county + city), or the pre-tax price when `mode` is "remove". */
export function salesTax(amount: number, rates: number[], quantity: number, mode: "add" | "remove") {
  const rate = rates.reduce((s, r) => s + r, 0);
  const total = amount * quantity;
  const net = mode === "add" ? total : total / (1 + rate / 100);
  const gross = mode === "add" ? total * (1 + rate / 100) : total;
  return { rate, net: roundCents(net), tax: roundCents(gross - net), gross: roundCents(gross) };
}

export interface InflationRow {
  year: number;
  price: number;
  /** What the original amount buys, in today's money. */
  power: number;
}

/** Year-by-year price of `amount` growing at `rate`% a year, and the purchasing power of the same amount. */
export function inflation(amount: number, rate: number, years: number): InflationRow[] {
  const rows: InflationRow[] = [];
  for (let y = 0; y <= years; y++) {
    const f = (1 + rate / 100) ** y;
    rows.push({ year: y, price: amount * f, power: amount / f });
  }
  return rows;
}

export interface Payment {
  from: number;
  to: number;
  amount: number;
}

/**
 * Who pays whom so everyone ends up having paid the same share (or the given weights).
 * Greedy: the largest debtor pays the largest creditor; at most n − 1 payments, in cents.
 */
export function settle(paid: number[], weights?: number[]): { share: number[]; balance: number[]; payments: Payment[]; total: number } {
  const w = weights ?? paid.map(() => 1);
  const wSum = w.reduce((s, x) => s + x, 0);
  const totalCents = Math.round(paid.reduce((s, x) => s + x, 0) * 100);
  // Shares in whole cents; leftover cents go to the people with the largest remainders.
  const exact = w.map((x) => (wSum ? (totalCents * x) / wSum : 0));
  const share = exact.map(Math.floor);
  let left = totalCents - share.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    share[i]!++;
    left--;
  }
  const balance = paid.map((p, i) => Math.round(p * 100) - share[i]!);
  const debt = balance.map((b, i) => ({ i, b })).filter((x) => x.b < 0);
  const cred = balance.map((b, i) => ({ i, b })).filter((x) => x.b > 0);
  const payments: Payment[] = [];
  while (debt.length && cred.length) {
    debt.sort((a, b) => a.b - b.b);
    cred.sort((a, b) => b.b - a.b);
    const d = debt[0]!;
    const c = cred[0]!;
    const amt = Math.min(-d.b, c.b);
    payments.push({ from: d.i, to: c.i, amount: amt / 100 });
    d.b += amt;
    c.b -= amt;
    if (d.b === 0) debt.shift();
    if (c.b === 0) cred.shift();
  }
  return { share: share.map((x) => x / 100), balance: balance.map((x) => x / 100), payments, total: totalCents / 100 };
}

/** Units grouped by what they measure; factors convert to the group's base (g, ml, piece, m). */
export const UNIT_GROUPS = {
  mass: { g: 1, kg: 1000, mg: 0.001, oz: 28.349523125, lb: 453.59237 },
  volume: { ml: 1, l: 1000, cl: 10, "fl oz": 29.5735295625, "pt (US)": 473.176473, "gal (US)": 3785.411784 },
  count: { piece: 1, dozen: 12 },
  length: { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, yd: 0.9144 },
} as const;
export type UnitGroup = keyof typeof UNIT_GROUPS;

export function groupOf(unit: string): UnitGroup | null {
  for (const [g, units] of Object.entries(UNIT_GROUPS)) if (unit in units) return g as UnitGroup;
  return null;
}

/** Price per base unit (per g, ml, piece or m); null for impossible input. */
export function unitPrice(price: number, quantity: number, unit: string, packs = 1): number | null {
  const g = groupOf(unit);
  if (!g || !(price >= 0) || !(quantity > 0) || !(packs > 0)) return null;
  const factor = (UNIT_GROUPS[g] as Record<string, number>)[unit]!;
  return price / (quantity * packs * factor);
}

/* ---------- kitchen ---------- */

const FRACTIONS: Record<string, number> = { "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅕": 0.2, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875 };

export interface Ingredient {
  /** null when the line has no leading amount (e.g. "salt to taste"). */
  amount: number | null;
  /** Upper end for ranges like "2-3 eggs". */
  amountTo?: number;
  rest: string;
}

/** Read the leading amount of a recipe line: 2, 1.5, 1,5, 1/2, 1 1/2, ½, 1½, 2-3. */
export function parseIngredient(line: string): Ingredient {
  const s = line.trim();
  const num = String.raw`(?:\d+\s+\d+/\d+|\d+/\d+|\d+(?:[.,]\d+)?\s*[½⅓⅔¼¾⅕⅛⅜⅝⅞]?|[½⅓⅔¼¾⅕⅛⅜⅝⅞])`;
  const m = new RegExp(`^(${num})(?:\\s*[-–]\\s*(${num}))?\\s*(.*)$`).exec(s);
  if (!m) return { amount: null, rest: s };
  const val = (t: string) => {
    t = t.trim();
    let total = 0;
    const frac = /[½⅓⅔¼¾⅕⅛⅜⅝⅞]$/.exec(t);
    if (frac) {
      total += FRACTIONS[frac[0]]!;
      t = t.slice(0, -1).trim();
    }
    if (!t) return total;
    const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t);
    if (mixed) return total + Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    const f = /^(\d+)\/(\d+)$/.exec(t);
    if (f) return Number(f[2]) ? total + Number(f[1]) / Number(f[2]) : NaN;
    return total + Number(t.replace(",", "."));
  };
  const a = val(m[1]!);
  if (!Number.isFinite(a)) return { amount: null, rest: s };
  const b = m[2] ? val(m[2]) : undefined;
  return { amount: a, ...(b !== undefined && Number.isFinite(b) ? { amountTo: b } : {}), rest: m[3]! };
}

const NICE: [number, string][] = [
  [0.125, "⅛"],
  [0.25, "¼"],
  [1 / 3, "⅓"],
  [0.5, "½"],
  [2 / 3, "⅔"],
  [0.75, "¾"],
];

/** A kitchen-friendly amount: common fractions when close (1¼, ⅓), otherwise up to 2 decimals. */
export function niceAmount(x: number, decimalSep = "."): string {
  if (!(x > 0)) return "0";
  const whole = Math.floor(x + 1e-9);
  const frac = x - whole;
  if (frac < 0.03) return String(whole);
  for (const [v, sym] of NICE) if (Math.abs(frac - v) < 0.03) return whole ? `${whole}${sym}` : sym;
  if (frac > 0.97) return String(whole + 1);
  return String(Number(x.toFixed(x < 10 ? 2 : 1))).replace(".", decimalSep);
}

/** Scale each line of a recipe from `from` servings to `to` servings. */
export function scaleRecipe(text: string, from: number, to: number, decimalSep = "."): string[] {
  const f = to / from;
  return text.split(/\r?\n/).map((line) => {
    if (!line.trim()) return "";
    const p = parseIngredient(line);
    if (p.amount === null) return line.trim();
    const a = niceAmount(p.amount * f, decimalSep);
    const amt = p.amountTo !== undefined ? `${a}–${niceAmount(p.amountTo * f, decimalSep)}` : a;
    return p.rest ? `${amt} ${p.rest}` : amt;
  });
}

/** Kitchen volume units in millilitres (US customary cups and spoons; metric cup 250 ml). */
export const KITCHEN_VOLUME: Record<string, number> = {
  ml: 1,
  l: 1000,
  tsp: 4.92892159375,
  tbsp: 14.78676478125,
  "fl oz": 29.5735295625,
  cup: 236.5882365,
  metricCup: 250,
  pint: 473.176473,
};
export const KITCHEN_MASS: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };

/** Approximate densities in g/ml for converting cups to grams (typical spooned-and-levelled values). */
export const DENSITIES: Record<string, number> = {
  water: 1,
  milk: 1.03,
  flour: 0.53,
  sugar: 0.85,
  brownSugar: 0.93,
  powderedSugar: 0.51,
  butter: 0.96,
  oil: 0.92,
  honey: 1.42,
  rice: 0.85,
  oats: 0.38,
  cocoa: 0.42,
  salt: 1.2,
};

/** Convert an amount between kitchen units; mass ↔ volume uses the ingredient's density. */
export function convertKitchen(amount: number, from: string, to: string, ingredient: string): number | null {
  if (!(amount >= 0)) return null;
  if (from in KITCHEN_MASS && to in KITCHEN_MASS) return (amount * KITCHEN_MASS[from]!) / KITCHEN_MASS[to]!;
  const density = DENSITIES[ingredient];
  const toMl = (x: number, u: string) => (u in KITCHEN_VOLUME ? x * KITCHEN_VOLUME[u]! : u in KITCHEN_MASS && density ? (x * KITCHEN_MASS[u]!) / density : null);
  const ml = toMl(amount, from);
  if (ml === null) return null;
  if (to in KITCHEN_VOLUME) return ml / KITCHEN_VOLUME[to]!;
  if (to in KITCHEN_MASS && density) return (ml * density) / KITCHEN_MASS[to]!;
  return null;
}
