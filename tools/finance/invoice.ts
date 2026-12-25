/**
 * Invoice arithmetic (own code, unit-tested). Amounts are exact: quantities, prices and rates are
 * read as decimals into scaled BigInts, and money is rounded half away from zero to the currency's
 * minor unit at the line level (net) and once per tax rate (tax), as most VAT rules expect.
 */
import { parseNumber } from "@/tools/units/units";

export interface InvoiceItem {
  description: string;
  quantity: string;
  unitPrice: string;
  /** Tax rate in percent, e.g. "20". */
  taxRate: string;
}

export interface Invoice {
  number: string;
  issueDate: string;
  dueDate: string;
  currency: string;
  seller: string;
  client: string;
  items: InvoiceItem[];
  /** Discount on every line, in percent. */
  discount: string;
  taxLabel: string;
  notes: string;
  payment: string;
}

const SCALE = 6; // decimal places kept for inputs
const TEN = BigInt(10);
const pow10 = (n: number) => TEN ** BigInt(n);

/** Parses a decimal typed in the page locale into a BigInt scaled by 10^6, or null. */
export function toScaled(text: string, locale: string): bigint | null {
  if (!text.trim()) return null;
  const n = parseNumber(text, locale);
  if (!Number.isFinite(n)) return null;
  const s = String(n);
  if (/e/i.test(s)) return null;
  const neg = s.startsWith("-");
  const [int, frac = ""] = s.replace(/^-/, "").split(".");
  if (frac.length > SCALE) return null;
  const v = BigInt(int!) * pow10(SCALE) + BigInt((frac + "0".repeat(SCALE)).slice(0, SCALE));
  return neg ? -v : v;
}

/** Divides with rounding half away from zero. */
function divRound(a: bigint, b: bigint): bigint {
  const neg = a < BigInt(0) !== b < BigInt(0);
  const aa = a < BigInt(0) ? -a : a;
  const bb = b < BigInt(0) ? -b : b;
  const q = (aa * BigInt(2) + bb) / (BigInt(2) * bb);
  return neg ? -q : q;
}

/** Fraction digits of a currency (2 for EUR, 0 for JPY, 3 for KWD). */
export function currencyDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export interface LineResult {
  /** Net after discount, in minor units; null when the line is incomplete or invalid. */
  net: bigint | null;
  error: "quantity" | "price" | "tax" | null;
}

export interface Totals {
  lines: LineResult[];
  /** Sum of line amounts before discount. */
  gross: bigint;
  discount: bigint;
  net: bigint;
  /** Tax per rate (percent scaled by 10^6 as a string key) with its taxable base. */
  taxes: { rate: bigint; base: bigint; tax: bigint }[];
  total: bigint;
  digits: number;
  discountError: boolean;
}

/** Computes line nets, discount, tax per rate and the total in minor units. */
export function computeInvoice(items: InvoiceItem[], discountText: string, currency: string, locale: string): Totals {
  const digits = currencyDigits(currency);
  const minor = pow10(digits);
  const discountScaled = discountText.trim() ? toScaled(discountText, locale) : BigInt(0);
  const discountError = discountScaled === null || discountScaled < BigInt(0) || discountScaled > BigInt(100) * pow10(SCALE);
  const disc = discountError ? BigInt(0) : discountScaled!;
  let gross = BigInt(0);
  let net = BigInt(0);
  const byRate = new Map<bigint, bigint>();
  const lines: LineResult[] = items.map((it) => {
    if (!it.description.trim() && !it.quantity.trim() && !it.unitPrice.trim()) return { net: null, error: null };
    const q = toScaled(it.quantity || "1", locale);
    if (q === null || q < BigInt(0)) return { net: null, error: "quantity" };
    const p = toScaled(it.unitPrice, locale);
    if (p === null) return { net: null, error: "price" };
    const r = it.taxRate.trim() ? toScaled(it.taxRate, locale) : BigInt(0);
    if (r === null || r < BigInt(0) || r > BigInt(100) * pow10(SCALE)) return { net: null, error: "tax" };
    // q·p is scaled by 10^12; bring it to minor units.
    const amount = divRound(q * p * minor, pow10(2 * SCALE));
    const after = divRound(amount * (BigInt(100) * pow10(SCALE) - disc), BigInt(100) * pow10(SCALE));
    gross += amount;
    net += after;
    byRate.set(r, (byRate.get(r) ?? BigInt(0)) + after);
    return { net: after, error: null };
  });
  const taxes = [...byRate.entries()]
    .filter(([rate]) => rate > BigInt(0))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([rate, base]) => ({ rate, base, tax: divRound(base * rate, BigInt(100) * pow10(SCALE)) }));
  const total = net + taxes.reduce((s, t) => s + t.tax, BigInt(0));
  return { lines, gross, discount: gross - net, net, taxes, total, digits, discountError };
}

/** Formats minor units as money in the locale. Exact for amounts up to about 9×10^15 minor units. */
export function formatMoney(minorUnits: bigint, digits: number, currency: string, locale: string): string {
  const value = Number(minorUnits) / 10 ** digits;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  } catch {
    return `${value.toFixed(digits)} ${currency}`;
  }
}

/** A rate scaled by 10^6 as a short locale number ("20", "8,5"). */
export function formatRate(rate: bigint, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }).format(Number(rate) / 1e6);
}

export function emptyInvoice(): Invoice {
  return { number: "", issueDate: "", dueDate: "", currency: "EUR", seller: "", client: "", items: [{ description: "", quantity: "1", unitPrice: "", taxRate: "" }], discount: "", taxLabel: "", notes: "", payment: "" };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Reads an invoice saved by this tool. Unknown fields are ignored; returns null if it isn't one. */
export function parseInvoiceJson(text: string): Invoice | null {
  try {
    const d = JSON.parse(text) as Record<string, unknown>;
    if (!d || typeof d !== "object" || !Array.isArray(d.items)) return null;
    const base = emptyInvoice();
    const inv: Invoice = {
      number: str(d.number, 60),
      issueDate: str(d.issueDate, 10),
      dueDate: str(d.dueDate, 10),
      currency: /^[A-Z]{3}$/.test(str(d.currency, 3)) ? str(d.currency, 3) : base.currency,
      seller: str(d.seller, 1000),
      client: str(d.client, 1000),
      items: (d.items as unknown[]).slice(0, 200).map((x) => {
        const r = (x ?? {}) as Record<string, unknown>;
        return { description: str(r.description, 500), quantity: str(r.quantity, 20), unitPrice: str(r.unitPrice, 20), taxRate: str(r.taxRate, 10) };
      }),
      discount: str(d.discount, 10),
      taxLabel: str(d.taxLabel, 20),
      notes: str(d.notes, 2000),
      payment: str(d.payment, 1000),
    };
    if (!inv.items.length) inv.items = base.items;
    return inv;
  } catch {
    return null;
  }
}
