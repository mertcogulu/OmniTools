/**
 * Everyday money maths. Amounts are plain numbers in any currency; results
 * that people pay are rounded to cents only where stated.
 */

/** Round half away from zero to 2 decimals, avoiding binary artefacts (1.005 → 1.01). */
export const roundCents = (x: number) => Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100;

export function discount(price: number, percent: number, extraPercent = 0) {
  const final = price * (1 - percent / 100) * (1 - extraPercent / 100);
  return { final, saved: price - final, effectivePercent: price ? ((price - final) / price) * 100 : NaN };
}

export function vat(amount: number, rate: number, mode: "add" | "remove") {
  if (mode === "add") return { net: amount, tax: (amount * rate) / 100, gross: amount * (1 + rate / 100) };
  const net = amount / (1 + rate / 100);
  return { net, tax: amount - net, gross: amount };
}

export function tip(bill: number, percent: number, people: number, roundUp: boolean) {
  let total = bill * (1 + percent / 100);
  let perPerson = total / people;
  if (roundUp) {
    perPerson = Math.ceil(perPerson - 1e-9);
    total = perPerson * people;
  }
  return { tip: total - bill, total, perPerson, effectivePercent: bill ? ((total - bill) / bill) * 100 : NaN };
}

/**
 * Split a total into `people` shares that add up exactly to the cent: everyone
 * pays the same, and the leftover cents go one each to the first people.
 */
export function splitBill(total: number, people: number): number[] {
  const cents = Math.round(total * 100);
  const base = Math.trunc(cents / people);
  const extra = cents - base * people;
  return Array.from({ length: people }, (_, i) => (base + (i < Math.abs(extra) ? Math.sign(extra) : 0)) / 100);
}

export interface AmortizationRow {
  period: number;
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}

/** Monthly payment of a fixed-rate loan (annuity). Zero interest is a plain division. */
export function monthlyPayment(principal: number, annualRate: number, months: number): number {
  const r = annualRate / 100 / 12;
  return r === 0 ? principal / months : (principal * r) / (1 - (1 + r) ** -months);
}

/** Month-by-month schedule; the last payment absorbs rounding so the balance ends at zero. */
export function amortization(principal: number, annualRate: number, months: number): AmortizationRow[] {
  const r = annualRate / 100 / 12;
  const payment = monthlyPayment(principal, annualRate, months);
  const rows: AmortizationRow[] = [];
  let balance = principal;
  for (let period = 1; period <= months; period++) {
    const interest = balance * r;
    let principalPart = payment - interest;
    if (period === months) principalPart = balance;
    balance -= principalPart;
    rows.push({ period, payment: principalPart + interest, interest, principal: principalPart, balance: Math.abs(balance) < 1e-7 ? 0 : balance });
  }
  return rows;
}

export type Compounding = 1 | 4 | 12 | 365;

export interface GrowthRow {
  year: number;
  contributions: number;
  interest: number;
  balance: number;
}

/**
 * Compound growth with optional monthly contributions (paid at the end of
 * each month). Interest compounds `n` times a year at the nominal annual rate.
 */
export function compound(principal: number, annualRate: number, years: number, n: Compounding, monthly: number): GrowthRow[] {
  const rows: GrowthRow[] = [];
  let balance = principal;
  let contributions = principal;
  const months = Math.round(years * 12);
  const monthlyFactor = (1 + annualRate / 100 / n) ** (n / 12);
  for (let m = 1; m <= months; m++) {
    balance = balance * monthlyFactor + monthly;
    contributions += monthly;
    if (m % 12 === 0 || m === months) rows.push({ year: m / 12, contributions, interest: balance - contributions, balance });
  }
  return rows;
}

/** Plain formatted money: grouping and exactly two decimals, no currency assumed. */
export const formatMoney = (x: number, locale: string) =>
  Number.isFinite(x) ? new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(roundCents(x)) : "—";
