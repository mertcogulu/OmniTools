"use client";

import { makeCalculator } from "./Calculator";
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
