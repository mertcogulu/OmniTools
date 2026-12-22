/** Savings goals, pay periods, fuel cost and download time. */

/**
 * Months to reach `goal` from `start`, depositing `deposit` at the end of each
 * month, with interest at `annualRate`% compounded monthly. Infinity if never.
 */
export function monthsToGoal(goal: number, start: number, deposit: number, annualRate: number): number {
  if (start >= goal) return 0;
  const r = annualRate / 100 / 12;
  if (r === 0) return deposit > 0 ? Math.ceil((goal - start) / deposit - 1e-9) : Infinity;
  if (deposit <= 0 && start <= 0) return Infinity;
  const n = Math.log((goal * r + deposit) / (start * r + deposit)) / Math.log(1 + r);
  return Math.ceil(n - 1e-9);
}

/** Monthly deposit that reaches `goal` in `months` months. */
export function depositForGoal(goal: number, start: number, months: number, annualRate: number): number {
  const r = annualRate / 100 / 12;
  const growth = (1 + r) ** months;
  const remaining = goal - start * growth;
  if (remaining <= 0) return 0;
  return r === 0 ? remaining / months : (remaining * r) / (growth - 1);
}

/** Balance after `months` months (deposits at month end, monthly compounding). */
export function balanceAfter(start: number, deposit: number, months: number, annualRate: number): number {
  const r = annualRate / 100 / 12;
  const growth = (1 + r) ** months;
  return start * growth + (r === 0 ? deposit * months : (deposit * (growth - 1)) / r);
}

export type PayPeriod = "hourly" | "daily" | "weekly" | "monthly" | "yearly";

/** One pay amount expressed per hour, day, week, month and year. */
export function payPeriods(amount: number, period: PayPeriod, hoursPerWeek: number, daysPerWeek: number, weeksPerYear: number): Record<PayPeriod, number> {
  const hoursPerYear = hoursPerWeek * weeksPerYear;
  const perYear: Record<PayPeriod, number> = {
    hourly: hoursPerYear,
    daily: daysPerWeek * weeksPerYear,
    weekly: weeksPerYear,
    monthly: 12,
    yearly: 1,
  };
  const yearly = amount * perYear[period];
  return {
    hourly: yearly / perYear.hourly,
    daily: yearly / perYear.daily,
    weekly: yearly / perYear.weekly,
    monthly: yearly / 12,
    yearly,
  };
}

export type Economy = "l100km" | "kmpl" | "mpgUs" | "mpgUk";
export const LITRES_PER_US_GALLON = 3.785411784;
export const LITRES_PER_UK_GALLON = 4.54609;
export const KM_PER_MILE = 1.609344;

/**
 * Fuel used and its cost. Distance is in km for l100km/kmpl and in miles for
 * mpg; the price is per litre, or per (US or UK) gallon for mpg.
 */
export function fuelCost(distance: number, economy: number, kind: Economy, price: number) {
  let fuel: number; // litres, or gallons for mpg
  if (kind === "l100km") fuel = (distance * economy) / 100;
  else if (kind === "kmpl") fuel = distance / economy;
  else fuel = distance / economy;
  return { fuel, cost: fuel * price };
}

export type SizeUnit = "KB" | "MB" | "GB" | "TB" | "KiB" | "MiB" | "GiB" | "TiB";
export type SpeedUnit = "kbps" | "Mbps" | "Gbps" | "MBps";
const SIZE_BYTES: Record<SizeUnit, number> = { KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 };
const SPEED_BITS: Record<SpeedUnit, number> = { kbps: 1e3, Mbps: 1e6, Gbps: 1e9, MBps: 8e6 };

/** Seconds to transfer `size` at `speed`, when `overhead`% of the line is lost to protocols and other traffic. */
export function downloadSeconds(size: number, sizeUnit: SizeUnit, speed: number, speedUnit: SpeedUnit, overhead: number): number {
  const bits = size * SIZE_BYTES[sizeUnit] * 8;
  const effective = speed * SPEED_BITS[speedUnit] * (1 - overhead / 100);
  return effective > 0 ? bits / effective : Infinity;
}
