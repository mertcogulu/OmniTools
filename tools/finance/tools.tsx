"use client";

import { makeCalculator } from "./Calculator";
import { balanceAfter, depositForGoal, downloadSeconds, fuelCost, monthsToGoal, payPeriods, type Economy, type PayPeriod, type SizeUnit, type SpeedUnit } from "./everyday";
import { amortization, compound, discount, splitBill, tip, vat, type Compounding } from "./finance";

const n = (v: number | string | boolean) => v as number;

export const DiscountTool = makeCalculator(
  [
    { id: "price", kind: "money", default: "200", min: 0 },
    { id: "percent", kind: "percent", default: "25", min: 0, max: 100 },
    { id: "extra", kind: "percent", default: "0", min: 0, max: 100 },
  ],
  (v) => {
    const r = discount(n(v.price), n(v.percent), n(v.extra));
    return {
      outputs: [
        { id: "final", value: r.final, kind: "money", main: true },
        { id: "saved", value: r.saved, kind: "money", main: true },
        { id: "effective", value: r.effectivePercent, kind: "percent" },
      ],
    };
  },
);

export const VatTool = makeCalculator(
  [
    { id: "amount", kind: "money", default: "100", min: 0 },
    { id: "rate", kind: "percent", default: "20", min: 0, max: 100 },
    { id: "mode", kind: "choice", options: ["add", "remove"], default: "add" },
  ],
  (v) => {
    const r = vat(n(v.amount), n(v.rate), v.mode as "add" | "remove");
    return {
      outputs: [
        { id: v.mode === "add" ? "gross" : "net", value: v.mode === "add" ? r.gross : r.net, kind: "money", main: true },
        { id: "tax", value: r.tax, kind: "money", main: true },
        { id: v.mode === "add" ? "net" : "gross", value: v.mode === "add" ? r.net : r.gross, kind: "money" },
      ],
    };
  },
);

export const TipTool = makeCalculator(
  [
    { id: "bill", kind: "money", default: "84.60", min: 0 },
    { id: "percent", kind: "percent", default: "15", min: 0, max: 100 },
    { id: "people", kind: "count", default: "1", min: 1, max: 1000, integer: true },
    { id: "roundUp", kind: "toggle", default: false },
  ],
  (v) => {
    const r = tip(n(v.bill), n(v.percent), n(v.people), v.roundUp as boolean);
    return {
      outputs: [
        { id: "perPerson", value: r.perPerson, kind: "money", main: true },
        { id: "tip", value: r.tip, kind: "money", main: true },
        { id: "total", value: r.total, kind: "money" },
        { id: "effective", value: r.effectivePercent, kind: "percent" },
      ],
    };
  },
);

export const BillSplitterTool = makeCalculator(
  [
    { id: "total", kind: "money", default: "100", min: 0, max: 1e12 },
    { id: "people", kind: "count", default: "3", min: 1, max: 1000, integer: true },
  ],
  (v) => {
    const shares = splitBill(n(v.total), n(v.people));
    return {
      outputs: [
        { id: "each", value: shares[shares.length - 1], kind: "money", main: true },
        { id: "check", value: shares.reduce((a, b) => a + b, 0), kind: "money" },
      ],
      shares,
    };
  },
);

export const LoanTool = makeCalculator(
  [
    { id: "amount", kind: "money", default: "200000", min: 0, max: 1e12 },
    { id: "rate", kind: "percent", default: "6", min: 0, max: 100 },
    { id: "months", kind: "count", default: "360", min: 1, max: 600, integer: true },
  ],
  (v) => {
    const rows = amortization(n(v.amount), n(v.rate), n(v.months));
    const totalPaid = rows.reduce((s, r) => s + r.payment, 0);
    return {
      outputs: [
        { id: "payment", value: rows[0]?.payment ?? NaN, kind: "money", main: true },
        { id: "totalInterest", value: totalPaid - n(v.amount), kind: "money", main: true },
        { id: "totalPaid", value: totalPaid, kind: "money" },
      ],
      table: { columns: ["period", "payment", "interest", "principal", "balance"], rows: rows.map((r) => [r.period, r.payment, r.interest, r.principal, r.balance]), fileName: "loan-schedule" },
    };
  },
);

export const CompoundInterestTool = makeCalculator(
  [
    { id: "principal", kind: "money", default: "1000", min: 0, max: 1e12 },
    { id: "rate", kind: "percent", default: "5", min: -100, max: 100 },
    { id: "years", kind: "years", default: "10", min: 0.1, max: 100 },
    { id: "compounding", kind: "choice", options: ["12", "1", "4", "365"], default: "12" },
    { id: "monthly", kind: "money", default: "0", min: 0, max: 1e9 },
  ],
  (v) => {
    const rows = compound(n(v.principal), n(v.rate), n(v.years), Number(v.compounding) as Compounding, n(v.monthly));
    const last = rows[rows.length - 1];
    return {
      outputs: [
        { id: "final", value: last?.balance ?? NaN, kind: "money", main: true },
        { id: "interest", value: last?.interest ?? NaN, kind: "money", main: true },
        { id: "contributions", value: last?.contributions ?? NaN, kind: "money" },
      ],
      table: { columns: ["year", "contributions", "interest", "balance"], rows: rows.map((r) => [r.year, r.contributions, r.interest, r.balance]), fileName: "compound-interest" },
    };
  },
);

/* ---- Everyday calculators (D-032) ---- */

const r2 = (x: number) => Math.round(x * 100) / 100;

export const SavingsGoalTool = makeCalculator(
  [
    { id: "goal", kind: "money", default: "10000", min: 0 },
    { id: "start", kind: "money", default: "1000", min: 0 },
    { id: "mode", kind: "choice", options: ["time", "deposit"], default: "time" },
    { id: "deposit", kind: "money", default: "200", min: 0, showIf: (r) => r.mode === "time" },
    { id: "months", kind: "count", default: "36", min: 1, max: 1200, integer: true, showIf: (r) => r.mode === "deposit" },
    { id: "rate", kind: "percent", default: "3", min: 0, max: 100 },
  ],
  (v) => {
    const [goal, start, rate] = [n(v.goal), n(v.start), n(v.rate)];
    if (v.mode === "time") {
      const deposit = n(v.deposit);
      const months = monthsToGoal(goal, start, deposit, rate);
      const finalBalance = Number.isFinite(months) ? balanceAfter(start, deposit, months, rate) : NaN;
      return {
        outputs: [
          { id: "time", value: months, kind: "months", main: true },
          { id: "totalDeposits", value: Number.isFinite(months) ? start + deposit * months : NaN, kind: "money" },
          { id: "interest", value: Number.isFinite(months) ? finalBalance - start - deposit * months : NaN, kind: "money" },
          { id: "finalBalance", value: finalBalance, kind: "money" },
        ],
      };
    }
    const months = n(v.months);
    const deposit = depositForGoal(goal, start, months, rate);
    return {
      outputs: [
        { id: "monthlyDeposit", value: deposit, kind: "money", main: true },
        { id: "totalDeposits", value: start + deposit * months, kind: "money" },
        { id: "interest", value: balanceAfter(start, deposit, months, rate) - start - deposit * months, kind: "money" },
      ],
    };
  },
);

export const SalaryTool = makeCalculator(
  [
    { id: "amount", kind: "money", default: "25", min: 0 },
    { id: "period", kind: "choice", options: ["hourly", "daily", "weekly", "monthly", "yearly"], default: "hourly" },
    { id: "hours", kind: "number", default: "40", min: 1, max: 168 },
    { id: "days", kind: "number", default: "5", min: 1, max: 7 },
    { id: "weeks", kind: "number", default: "52", min: 1, max: 53 },
  ],
  (v) => {
    const p = payPeriods(n(v.amount), v.period as PayPeriod, n(v.hours), n(v.days), n(v.weeks));
    return {
      outputs: [
        { id: "yearly", value: p.yearly, kind: "money", main: true },
        { id: "monthly", value: p.monthly, kind: "money", main: true },
        { id: "weekly", value: p.weekly, kind: "money" },
        { id: "daily", value: p.daily, kind: "money" },
        { id: "hourly", value: p.hourly, kind: "money" },
      ],
    };
  },
);

const metric = (r: Record<string, string | boolean>) => r.system === "l100km" || r.system === "kmpl";

export const FuelCostTool = makeCalculator(
  [
    { id: "system", kind: "choice", options: ["l100km", "kmpl", "mpgUs", "mpgUk"], default: "l100km" },
    { id: "distanceKm", kind: "number", default: "500", min: 0, showIf: metric },
    { id: "distanceMi", kind: "number", default: "300", min: 0, showIf: (r) => !metric(r) },
    { id: "l100km", kind: "number", default: "6.5", min: 0.1, max: 100, showIf: (r) => r.system === "l100km" },
    { id: "kmpl", kind: "number", default: "15", min: 0.1, max: 200, showIf: (r) => r.system === "kmpl" },
    { id: "mpg", kind: "number", default: "35", min: 0.1, max: 500, showIf: (r) => !metric(r) },
    { id: "priceLitre", kind: "money", default: "1.80", min: 0, showIf: metric },
    { id: "priceGallon", kind: "money", default: "3.50", min: 0, showIf: (r) => !metric(r) },
    { id: "people", kind: "count", default: "1", min: 1, max: 100, integer: true },
    { id: "roundTrip", kind: "toggle", default: false },
  ],
  (v) => {
    const isMetric = v.system === "l100km" || v.system === "kmpl";
    const distance = (isMetric ? n(v.distanceKm) : n(v.distanceMi)) * (v.roundTrip ? 2 : 1);
    const economy = v.system === "l100km" ? n(v.l100km) : v.system === "kmpl" ? n(v.kmpl) : n(v.mpg);
    const r = fuelCost(distance, economy, v.system as Economy, isMetric ? n(v.priceLitre) : n(v.priceGallon));
    return {
      outputs: [
        { id: "cost", value: r.cost, kind: "money", main: true },
        { id: "perPerson", value: r.cost / n(v.people), kind: "money", main: true },
        { id: isMetric ? "fuelLitres" : "fuelGallons", value: r2(r.fuel), kind: "number" },
        { id: isMetric ? "perKm" : "perMile", value: distance > 0 ? r.cost / distance : NaN, kind: "money" },
        { id: isMetric ? "totalKm" : "totalMiles", value: distance, kind: "number" },
      ],
    };
  },
);

export const DownloadTimeTool = makeCalculator(
  [
    { id: "size", kind: "number", default: "4.7", min: 0 },
    { id: "sizeUnit", kind: "choice", options: ["KB", "MB", "GB", "TB", "KiB", "MiB", "GiB", "TiB"], default: "GB" },
    { id: "speed", kind: "number", default: "100", min: 0 },
    { id: "speedUnit", kind: "choice", options: ["kbps", "Mbps", "Gbps", "MBps"], default: "Mbps" },
    { id: "overhead", kind: "percent", default: "10", min: 0, max: 99 },
  ],
  (v) => {
    const args = [n(v.size), v.sizeUnit as SizeUnit, n(v.speed), v.speedUnit as SpeedUnit] as const;
    return {
      outputs: [
        { id: "time", value: downloadSeconds(...args, n(v.overhead)), kind: "duration", main: true },
        { id: "ideal", value: downloadSeconds(...args, 0), kind: "duration" },
        { id: "seconds", value: r2(downloadSeconds(...args, n(v.overhead))), kind: "number" },
      ],
    };
  },
);
