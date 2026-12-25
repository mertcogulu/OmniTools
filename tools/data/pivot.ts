/** Pivot tables and charts from CSV columns (own code, unit-tested). */
import { toNumber } from "./csv-ops";

export type Aggregate = "count" | "sum" | "avg" | "min" | "max" | "distinct";
export const AGGREGATES: Aggregate[] = ["sum", "count", "avg", "min", "max", "distinct"];

export interface PivotOptions {
  /** Columns whose values become row groups (outer first). */
  rows: number[];
  /** Column whose values become columns, or null for one value column. */
  column: number | null;
  /** Column to aggregate; ignored for count. */
  value: number | null;
  aggregate: Aggregate;
  /** Most distinct column values kept; the rest are reported. */
  maxColumns?: number;
}

export interface PivotResult {
  rowKeys: string[][];
  colKeys: string[];
  /** cells[r][c]: null when no row falls in that cell. */
  cells: (number | null)[][];
  rowTotals: (number | null)[];
  colTotals: (number | null)[];
  grand: number | null;
  /** Values in the value column that aren't numbers (skipped for sum, avg, min and max). */
  nonNumeric: number;
  /** Distinct column values beyond maxColumns. */
  droppedColumns: number;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const SEP = "\u0000";

class Acc {
  n = 0;
  sum = 0;
  min = Infinity;
  max = -Infinity;
  seen: Set<string> | null = null;
  add(raw: string, num: number | null, agg: Aggregate) {
    if (agg === "count") this.n++;
    else if (agg === "distinct") (this.seen ??= new Set()).add(raw.trim());
    else if (num !== null) {
      this.n++;
      this.sum += num;
      if (num < this.min) this.min = num;
      if (num > this.max) this.max = num;
    }
  }
  value(agg: Aggregate): number | null {
    switch (agg) {
      case "count":
        return this.n;
      case "distinct":
        return this.seen ? this.seen.size : 0;
      case "sum":
        return this.n ? this.sum : null;
      case "avg":
        return this.n ? this.sum / this.n : null;
      case "min":
        return this.n ? this.min : null;
      case "max":
        return this.n ? this.max : null;
    }
  }
}

export function pivot(body: string[][], o: PivotOptions): PivotResult {
  const agg = o.aggregate;
  const maxCols = o.maxColumns ?? 100;
  const valueCol = agg === "count" ? null : o.value;
  // Column keys in natural order, capped.
  const allCols = o.column === null ? [""] : [...new Set(body.map((r) => (r[o.column!] ?? "").trim()))].sort(collator.compare);
  const colKeys = allCols.slice(0, maxCols);
  const colIndex = new Map(colKeys.map((k, i) => [k, i]));
  const groups = new Map<string, { key: string[]; cells: (Acc | null)[]; total: Acc }>();
  const colAcc = colKeys.map(() => new Acc());
  const grand = new Acc();
  let nonNumeric = 0;
  for (const r of body) {
    const key = o.rows.map((c) => (r[c] ?? "").trim());
    const k = key.join(SEP);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { key, cells: colKeys.map(() => null), total: new Acc() }));
    const raw = valueCol === null ? "" : (r[valueCol] ?? "");
    const num = valueCol === null ? null : toNumber(raw);
    if ((agg === "sum" || agg === "avg" || agg === "min" || agg === "max") && num === null && raw.trim() !== "") nonNumeric++;
    const ci = o.column === null ? 0 : colIndex.get((r[o.column] ?? "").trim());
    if (ci !== undefined) {
      (g.cells[ci] ??= new Acc()).add(raw, num, agg);
      colAcc[ci]!.add(raw, num, agg);
    }
    g.total.add(raw, num, agg);
    grand.add(raw, num, agg);
  }
  const sorted = [...groups.values()].sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) {
      const d = collator.compare(a.key[i]!, b.key[i]!);
      if (d) return d;
    }
    return 0;
  });
  return {
    rowKeys: sorted.map((g) => g.key),
    colKeys,
    cells: sorted.map((g) => g.cells.map((c) => (c ? c.value(agg) : null))),
    rowTotals: sorted.map((g) => g.total.value(agg)),
    colTotals: colAcc.map((c) => c.value(agg)),
    grand: grand.value(agg),
    nonNumeric,
    droppedColumns: allCols.length - colKeys.length,
  };
}

/** The pivot as rows of text, for CSV: header, data rows, totals row. */
export function pivotRows(p: PivotResult, rowNames: string[], totalLabel: string, fmt: (n: number | null) => string, columnLabel: (k: string) => string = (k) => k): string[][] {
  const single = p.colKeys.length === 1 && p.colKeys[0] === "";
  const header = [...rowNames, ...(single ? [] : p.colKeys.map(columnLabel)), totalLabel];
  const rows = p.rowKeys.map((k, r) => [...k, ...(single ? [] : p.cells[r]!.map(fmt)), fmt(p.rowTotals[r]!)]);
  const totals = [totalLabel, ...rowNames.slice(1).map(() => ""), ...(single ? [] : p.colTotals.map(fmt)), fmt(p.grand)];
  return [header, ...rows, totals];
}

/* ---------- charts ---------- */

export type ChartType = "bar" | "line" | "pie" | "scatter";

/** Okabe–Ito palette: distinguishable with common colour-vision deficiencies. */
export const PALETTE = ["#0072B2", "#E69F00", "#009E73", "#D55E00", "#56B4E9", "#CC79A7", "#F0E442", "#000000"];

/** About `count` round tick values covering [min, max] (1, 2 or 5 × 10ⁿ steps). */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    const d = Math.abs(min) || 1;
    min -= d / 2;
    max += d / 2;
  }
  const raw = (max - min) / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export interface ChartSeries {
  name: string;
  values: (number | null)[];
}

export interface ChartSpec {
  type: ChartType;
  title: string;
  labels: string[];
  series: ChartSeries[];
  /** For scatter: x values (the labels column read as numbers). */
  x?: (number | null)[];
  width: number;
  height: number;
  fmt: (n: number) => string;
  xTitle?: string;
  yTitle?: string;
  background: string;
  textColor: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const r1 = (n: number) => Math.round(n * 10) / 10;
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** A standalone SVG chart. */
export function chartSvg(s: ChartSpec): string {
  const { width: W, height: H } = s;
  const parts: string[] = [];
  const top = s.title ? 44 : 16;
  const legend = s.type !== "pie" && s.series.length > 1;
  const bottomLegend = legend ? 28 : 0;
  parts.push(`<rect width="${W}" height="${H}" fill="${s.background}"/>`);
  if (s.title) parts.push(`<text x="${W / 2}" y="28" text-anchor="middle" font-size="18" font-weight="600" fill="${s.textColor}">${esc(s.title)}</text>`);

  if (s.type === "pie") {
    const vals = (s.series[0]?.values ?? []).map((v) => (v !== null && v > 0 ? v : 0));
    const total = vals.reduce((a, b) => a + b, 0);
    const cx = W * 0.38,
      cy = top + (H - top) / 2,
      rad = Math.max(10, Math.min(W * 0.3, (H - top) / 2 - 16));
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      if (!v || !total) return;
      const a1 = a0 + (v / total) * Math.PI * 2;
      const color = PALETTE[i % PALETTE.length]!;
      const label = `${esc(s.labels[i] ?? "")}: ${esc(s.fmt(v))} (${esc(s.fmt(Math.round((v / total) * 1000) / 10))}%)`;
      if (v === total) parts.push(`<circle cx="${r1(cx)}" cy="${r1(cy)}" r="${r1(rad)}" fill="${color}"><title>${label}</title></circle>`);
      else {
        const large = a1 - a0 > Math.PI ? 1 : 0;
        parts.push(
          `<path d="M${r1(cx)},${r1(cy)} L${r1(cx + rad * Math.cos(a0))},${r1(cy + rad * Math.sin(a0))} A${r1(rad)},${r1(rad)} 0 ${large} 1 ${r1(cx + rad * Math.cos(a1))},${r1(cy + rad * Math.sin(a1))} Z" fill="${color}" stroke="${s.background}" stroke-width="1.5"><title>${label}</title></path>`,
        );
      }
      a0 = a1;
    });
    // Legend on the right.
    const lx = W * 0.72;
    vals.forEach((v, i) => {
      if (i >= 16) return;
      const y = top + 10 + i * 22;
      parts.push(`<rect x="${r1(lx)}" y="${y}" width="12" height="12" rx="2" fill="${PALETTE[i % PALETTE.length]}"/>`);
      parts.push(`<text x="${r1(lx + 18)}" y="${y + 10}" font-size="12" fill="${s.textColor}">${esc((s.labels[i] ?? "").slice(0, 28))} · ${esc(total ? s.fmt(Math.round((v / total) * 1000) / 10) : "0")}%</text>`);
    });
    return wrap(W, H, s.title, parts, s.series.map((se) => se.name).filter(Boolean).join(", ") || s.type);
  }

  // Cartesian charts.
  const all = s.series.flatMap((se) => se.values.filter((v): v is number => v !== null));
  let yMin = Math.min(0, ...all),
    yMax = Math.max(0, ...all);
  if (!all.length) yMax = 1;
  if (s.type !== "bar" && all.length) {
    yMin = Math.min(...all);
    yMax = Math.max(...all);
  }
  const yt = niceTicks(yMin, yMax, 5);
  const y0 = yt[0]!,
    y1 = yt[yt.length - 1]!;
  const tickW = Math.max(...yt.map((t) => s.fmt(t).length)) * 7 + 12;
  const left = 16 + tickW + (s.yTitle ? 18 : 0);
  const bottom = 44 + bottomLegend + (s.xTitle ? 18 : 0);
  const pw = W - left - 20,
    ph = H - top - bottom;
  const Y = (v: number) => top + ph - ((v - y0) / (y1 - y0 || 1)) * ph;
  for (const t of yt) {
    parts.push(`<line x1="${left}" x2="${left + pw}" y1="${r1(Y(t))}" y2="${r1(Y(t))}" stroke="${s.textColor}" stroke-opacity="${t === 0 ? 0.5 : 0.12}"/>`);
    parts.push(`<text x="${left - 8}" y="${r1(Y(t) + 4)}" text-anchor="end" font-size="12" fill="${s.textColor}">${esc(s.fmt(t))}</text>`);
  }
  if (s.yTitle) parts.push(`<text transform="translate(16 ${r1(top + ph / 2)}) rotate(-90)" text-anchor="middle" font-size="12" fill="${s.textColor}">${esc(s.yTitle)}</text>`);
  if (s.xTitle) parts.push(`<text x="${r1(left + pw / 2)}" y="${H - 10 - bottomLegend}" text-anchor="middle" font-size="12" fill="${s.textColor}">${esc(s.xTitle)}</text>`);

  if (s.type === "scatter") {
    const xs = (s.x ?? []).filter((v): v is number => v !== null);
    const xt = niceTicks(Math.min(...xs), Math.max(...xs), 6);
    const x0 = xt[0]!,
      x1 = xt[xt.length - 1]!;
    const X = (v: number) => left + ((v - x0) / (x1 - x0 || 1)) * pw;
    for (const t of xt) parts.push(`<text x="${r1(X(t))}" y="${top + ph + 18}" text-anchor="middle" font-size="12" fill="${s.textColor}">${esc(s.fmt(t))}</text>`);
    s.series.forEach((se, k) => {
      const color = PALETTE[k % PALETTE.length]!;
      se.values.forEach((v, i) => {
        const x = s.x?.[i];
        if (v === null || x === null || x === undefined) return;
        parts.push(`<circle cx="${r1(X(x))}" cy="${r1(Y(v))}" r="4" fill="${color}" fill-opacity="0.8"><title>${esc(se.name)}: ${esc(s.fmt(x))}, ${esc(s.fmt(v))}</title></circle>`);
      });
    });
  } else {
    const n = Math.max(1, s.labels.length);
    const band = pw / n;
    const every = Math.max(1, Math.ceil((n * 7 * 6) / pw));
    s.labels.forEach((l, i) => {
      if (i % every) return;
      const text = l.length > 14 ? `${l.slice(0, 13)}…` : l;
      parts.push(`<text x="${r1(left + band * (i + 0.5))}" y="${top + ph + 18}" text-anchor="middle" font-size="12" fill="${s.textColor}">${esc(text)}</text>`);
    });
    if (s.type === "bar") {
      const k = s.series.length;
      const gap = band * 0.2;
      const bw = (band - gap) / k;
      s.series.forEach((se, si) => {
        const color = PALETTE[si % PALETTE.length]!;
        se.values.forEach((v, i) => {
          if (v === null) return;
          const x = left + band * i + gap / 2 + bw * si;
          const ya = Y(Math.max(v, 0)),
            yb = Y(Math.min(v, 0));
          parts.push(`<rect x="${r1(x)}" y="${r1(ya)}" width="${r1(Math.max(1, bw - 1))}" height="${r1(Math.max(0.5, yb - ya))}" fill="${color}"><title>${esc(s.labels[i] ?? "")} · ${esc(se.name)}: ${esc(s.fmt(v))}</title></rect>`);
        });
      });
    } else {
      s.series.forEach((se, si) => {
        const color = PALETTE[si % PALETTE.length]!;
        let d = "";
        se.values.forEach((v, i) => {
          if (v === null) {
            d += " ";
            return;
          }
          const x = r1(left + band * (i + 0.5)),
            y = r1(Y(v));
          d += `${d.endsWith(" ") || !d ? "M" : "L"}${x},${y}`;
          parts.push(`<circle cx="${x}" cy="${y}" r="3" fill="${color}"><title>${esc(s.labels[i] ?? "")} · ${esc(se.name)}: ${esc(s.fmt(v))}</title></circle>`);
        });
        parts.push(`<path d="${d.trim().replace(/ +/g, " ")}" fill="none" stroke="${color}" stroke-width="2"/>`);
      });
    }
  }
  if (legend) {
    let x = left;
    const y = H - 18;
    s.series.forEach((se, i) => {
      parts.push(`<rect x="${r1(x)}" y="${y - 10}" width="12" height="12" rx="2" fill="${PALETTE[i % PALETTE.length]}"/>`);
      parts.push(`<text x="${r1(x + 18)}" y="${y}" font-size="12" fill="${s.textColor}">${esc(se.name.slice(0, 24))}</text>`);
      x += 30 + Math.min(24, se.name.length) * 7;
    });
  }
  return wrap(W, H, s.title, parts, s.series.map((se) => se.name).filter(Boolean).join(", ") || s.type);
}

/** Wraps the chart; an untitled chart is named after its series so it always has a text alternative. */
function wrap(W: number, H: number, title: string, parts: string[], fallback = ""): string {
  const name = title || fallback;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}" role="img"${name ? ` aria-label="${esc(name)}"` : ""}>${title ? `<title>${esc(title)}</title>` : ""}${parts.join("")}</svg>`;
}
