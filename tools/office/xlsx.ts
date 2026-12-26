/**
 * Read and write Excel workbooks (XLSX, ECMA-376 SpreadsheetML) as tables of
 * text. Reading resolves shared strings, rich text, booleans, errors, cached
 * formula results and dates (built-in and custom date formats, 1900 and 1904
 * date systems). Writing makes a valid workbook with typed numbers, an
 * optional bold, frozen header row and fitted column widths. Own code;
 * fflate builds the ZIP package.
 */
import { zipSync } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { extractEntry, listZip, type ZipEntry } from "@/tools/archive/zip-reader";
import { ooxmlColor, styleKey, tidyStyle, tidyStyles, type CellStyle, type StyleGrid } from "./cell-style";
import { EDGES, ooxmlBorder, ooxmlBorderXml } from "./cell-border";
import { roundWidth, tidyWidths } from "./col-width";
import { parseRangeRef, rangeRef, tidyMerges, type MergedRange } from "./merges";
import { BUILTIN_DATE_FORMATS, BUILTIN_FORMATS, isPlainDateCode } from "./num-format";
import { shiftFormula } from "./sheet/formula";
import { elements, find, localName, parseXml, type XNode } from "./xml";

export interface Sheet {
  name: string;
  rows: string[][];
  /** With ReadOptions.formulas: each cell's formula ("=SUM(A1:A3)") or "", the same shape as rows. */
  formulas?: string[][];
  /**
   * With ReadOptions.widths: column widths in Excel's unit (see col-width.ts), 0 for a column with
   * the default width, none after the last set one. When writing, a set width is used as it is.
   */
  widths?: number[];
  /**
   * With ReadOptions.styles: each cell's formatting (see cell-style.ts) within the data, by row and
   * column. When writing, cells with a style are stored with it, empty ones too.
   */
  styles?: StyleGrid;
  /** With ReadOptions.merges: merged cell ranges (see merges.ts). When writing, they are stored as they are. */
  merges?: MergedRange[];
}

export interface XlsxBook {
  sheets: Sheet[];
}

const utf8 = new TextDecoder();
/** Largest number of cells read from one workbook (memory guard). */
export const MAX_CELLS = 5_000_000;

function resolve(base: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = base.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** "AB12" → zero-based column 27. */
export function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

export function columnName(index: number): string {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const children = (n: XNode | undefined, name: string) => (n ? elements(n).filter((c) => localName(c.name) === name) : []);
const first = (n: XNode | undefined, name: string) => (n ? elements(n).find((c) => localName(c.name) === name) : undefined);
/** Text of <t> elements, skipping phonetic runs (<rPh>). */
function richText(n: XNode): string {
  let s = "";
  for (const c of n.children) {
    if (typeof c === "string") continue;
    const name = localName(c.name);
    if (name === "t") s += c.children.filter((x) => typeof x === "string").join("");
    else if (name === "r") s += richText(c);
  }
  return s;
}

/** Built-in number formats that show dates or times (ECMA-376 §18.8.30). */
const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** Whether a custom number format code shows a date or time. */
export function isDateFormat(code: string): boolean {
  // Remove quoted text, escaped characters and [colour]/[condition] sections (but keep [h], [mm], [ss]).
  const plain = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[(?![hms]+\])[^\]]*\]/gi, "")
    .split(";")[0]!;
  return /[dmyhs]/i.test(plain) && !/^[#0.,%E+\-\s]*$/i.test(plain);
}

/** Built-in formats that show only a time or a duration. */
const BUILTIN_TIMES = new Set([18, 19, 20, 21, 45, 46, 47]);

/** Whether a date/time format shows only a time or duration (no year, month or day). */
export function isTimeOnlyFormat(code: string): boolean {
  const plain = code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/\[([hms]+)\]/gi, "$1")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/am\/pm|a\/p/gi, "")
    .split(";")[0]!
    .toLowerCase();
  const runs = plain.match(/y+|m+|d+|h+|s+/g) ?? [];
  if (runs.some((r) => r[0] === "y" || r[0] === "d")) return false;
  // "m" right after hours or right before seconds is minutes; any other "m" is a month.
  if (runs.some((r, i) => r[0] === "m" && runs[i - 1]?.[0] !== "h" && runs[i + 1]?.[0] !== "s")) return false;
  return runs.some((r) => r[0] === "h" || r[0] === "s");
}

/** Serial days → elapsed "HH:MM:SS" (hours may pass 24). */
export function serialToDuration(serial: number): string {
  const total = Math.round(Math.abs(serial) * 86400);
  return `${serial < 0 ? "-" : ""}${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

function pad(n: number, w = 2) {
  return String(n).padStart(w, "0");
}

/** Excel serial date → ISO text ("2024-03-01", "2024-03-01 14:30:00" or "14:30:00"). */
export function serialToIso(serial: number, date1904: boolean): string {
  // Excel's day 60 is the non-existent 1900-02-29; days before it are one off.
  const days = date1904 ? serial + 1462 : serial < 60 ? serial + 1 : serial;
  const ms = Math.round((days - 25569) * 86_400_000);
  const d = new Date(ms);
  const time = Math.round((((serial % 1) + 1) % 1) * 86400) % 86400;
  const hh = Math.floor(time / 3600);
  const mm = Math.floor((time % 3600) / 60);
  const ss = time % 60;
  const t = `${pad(hh)}:${pad(mm)}:${pad(ss)}`;
  if (serial >= 0 && serial < 1) return t;
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return time ? `${date} ${t}` : date;
}

/** Shortest text for a stored number, at Excel's 15 significant digits. */
export function numberText(raw: string): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return raw;
  const r = Number(n.toPrecision(15));
  // Plain notation for ordinary magnitudes.
  if (Math.abs(r) >= 1e-6 && Math.abs(r) < 1e21) return r.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 15 });
  return String(r);
}

export interface ReadOptions {
  /** Show dates as ISO text (default) or as Excel serial numbers. */
  dates?: "iso" | "serial";
  /** Also return each cell's formula (shared formulas expanded to every cell). */
  formulas?: boolean;
  /** Also return the sheets' column widths. */
  widths?: boolean;
  /** Also return the cells' formatting (bold, italic, underline, strikethrough, colours, alignment). */
  styles?: boolean;
  /** Also return the sheets' merged cells. */
  merges?: boolean;
}

export function readXlsx(data: Uint8Array, o: ReadOptions = {}): XlsxBook {
  let entries: ZipEntry[];
  try {
    entries = listZip(data, { maxEntries: 50_000 }).entries;
  } catch {
    // Password-protected workbooks are OLE files, not ZIP packages.
    if (data[0] === 0xd0 && data[1] === 0xcf) throw new ToolError("encrypted");
    throw new ToolError("wrong_format");
  }
  const byName = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
  const read = (path: string) => {
    const e = byName.get(path.toLowerCase());
    if (!e || e.dir) return null;
    if (e.encrypted) throw new ToolError("encrypted");
    return extractEntry(data, e);
  };
  const xml = (path: string) => {
    const b = read(path);
    return b ? parseXml(utf8.decode(b)) : null;
  };
  const rels = (part: string) => {
    const doc = xml(resolve(part, `_rels/${part.split("/").pop()}.rels`));
    const map = new Map<string, string>();
    for (const r of doc ? children(first(doc, "Relationships") ?? doc, "Relationship") : []) map.set(r.attrs.Id ?? "", resolve(part, r.attrs.Target ?? ""));
    return map;
  };
  const pkgRels = xml("_rels/.rels");
  const wbTarget = children(first(pkgRels ?? undefined, "Relationships"), "Relationship").find((r) => (r.attrs.Type ?? "").endsWith("/officeDocument"))?.attrs.Target;
  const workbookPath = wbTarget ? resolve("", wbTarget) : "xl/workbook.xml";
  const wb = xml(workbookPath);
  const wbRoot = wb && first(wb, "workbook");
  if (!wbRoot) throw new ToolError("wrong_format");
  const date1904 = ["1", "true"].includes(first(wbRoot, "workbookPr")?.attrs.date1904 ?? "");
  const wbRels = rels(workbookPath);

  // Shared strings.
  const strings: string[] = [];
  const sstPath = [...wbRels.entries()].find(([, t]) => /sharedStrings\.xml$/i.test(t))?.[1] ?? "xl/sharedStrings.xml";
  const sst = xml(sstPath);
  for (const si of sst ? children(first(sst, "sst"), "si") : []) strings.push(richText(si));

  // Styles: which cell formats show dates, and which of those only a time or duration.
  const dateStyle: boolean[] = [];
  const timeStyle: boolean[] = [];
  // With o.styles: each cell format's look, one shared object per format.
  const xfStyle: (CellStyle | undefined)[] = [];
  const stylesPath = [...wbRels.entries()].find(([, t]) => /styles\.xml$/i.test(t))?.[1] ?? "xl/styles.xml";
  const styles = xml(stylesPath);
  if (styles) {
    const root = first(styles, "styleSheet");
    const custom = new Map<number, string>();
    for (const f of children(first(root, "numFmts"), "numFmt")) custom.set(Number(f.attrs.numFmtId), f.attrs.formatCode ?? "");
    for (const xf of children(first(root, "cellXfs"), "xf")) {
      const id = Number(xf.attrs.numFmtId ?? 0);
      const isDate = custom.has(id) ? isDateFormat(custom.get(id)!) : BUILTIN_DATES.has(id);
      dateStyle.push(isDate);
      timeStyle.push(isDate && (custom.has(id) ? isTimeOnlyFormat(custom.get(id)!) : BUILTIN_TIMES.has(id)));
    }
    if (o.styles) {
      // Theme colours in the order dk1 lt1 dk2 lt2 accent1–6 hlink folHlink.
      const themePath = [...wbRels.values()].find((t) => /theme\d*\.xml$/i.test(t));
      const themeDoc = themePath ? xml(themePath) : null;
      const scheme = themeDoc ? find(themeDoc, "a:clrScheme") : undefined;
      const theme = (scheme ? elements(scheme) : []).map((c) => {
        const v = elements(c)[0];
        const hex = v?.attrs.lastClr ?? v?.attrs.val ?? "";
        return /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : "";
      });
      const fonts = children(first(root, "fonts"), "font").map((f): CellStyle => {
        const on = (name: string) => {
          const e = first(f, name);
          return !!e && !["0", "false"].includes(e.attrs.val ?? "");
        };
        const u = first(f, "u");
        const color = ooxmlColor(first(f, "color")?.attrs, theme);
        return {
          bold: on("b") || undefined,
          italic: on("i") || undefined,
          underline: (!!u && u.attrs.val !== "none") || undefined,
          strike: on("strike") || undefined,
          // Black is the automatic colour.
          color: color && color !== "000000" ? color : undefined,
        };
      });
      const borders = children(first(root, "borders"), "border").map((bd): CellStyle => {
        const edge = (...names: string[]) => {
          for (const name of names) {
            const e = first(bd, name);
            const line = e && ooxmlBorder(e.attrs.style, ooxmlColor(first(e, "color")?.attrs, theme));
            if (line) return line;
          }
          return undefined;
        };
        return { borderTop: edge("top"), borderBottom: edge("bottom"), borderLeft: edge("left", "start"), borderRight: edge("right", "end") };
      });
      const fills = children(first(root, "fills"), "fill").map((f) => {
        const p = first(f, "patternFill");
        return p && p.attrs.patternType === "solid" ? ooxmlColor(first(p, "fgColor")?.attrs, theme) : null;
      });
      children(first(root, "cellXfs"), "xf").forEach((xf, i) => {
        const h = first(xf, "alignment")?.attrs.horizontal;
        const align = h === "left" || h === "right" ? h : h === "center" || h === "centerContinuous" ? "center" : undefined;
        // Number, date and time formats; none for text (@) or for dates shown as their cells are
        // anyway (year-month-day, as the cells are read).
        const id = Number(xf.attrs.numFmtId ?? 0);
        const own = custom.get(id) ?? (dateStyle[i] ? BUILTIN_DATE_FORMATS[id] : BUILTIN_FORMATS[id]);
        const code = own && own !== "@" && !(dateStyle[i] && isPlainDateCode(own)) ? own : undefined;
        xfStyle.push(tidyStyle({ ...fonts[Number(xf.attrs.fontId ?? 0)], ...borders[Number(xf.attrs.borderId ?? 0)], fill: fills[Number(xf.attrs.fillId ?? 0)] ?? undefined, align, numFmt: code && code !== "@" ? code : undefined }));
      });
    }
  }

  let cells = 0;
  const sheets: Sheet[] = [];
  for (const s of children(first(wbRoot, "sheets"), "sheet")) {
    const rid = s.attrs["r:id"] ?? Object.entries(s.attrs).find(([k]) => k.endsWith(":id"))?.[1] ?? "";
    const path = wbRels.get(rid);
    const doc = path ? xml(path) : null;
    if (!doc) continue; // chartsheets and missing parts
    const data = find(doc, "sheetData") ?? find(doc, "x:sheetData");
    const rows: string[][] = [];
    const formulas: string[][] = [];
    const shared = new Map<string, { text: string; row: number; col: number }>();
    // With o.styles: the format of each cell the file lists, and of formatted rows' other cells.
    const cellXf = new Map<number, number[]>();
    const rowXf = new Map<number, number>();
    let rowCount = 0;
    for (const row of data ? children(data, "row") : []) {
      const r = row.attrs.r ? Number(row.attrs.r) - 1 : rowCount;
      if (!(r >= 0) || r > 1_048_575) continue;
      rowCount = r + 1;
      const out: string[] = [];
      const fout: string[] = [];
      const xfs: number[] = [];
      if (o.styles && ["1", "true"].includes(row.attrs.customFormat ?? "") && row.attrs.s) rowXf.set(r, Number(row.attrs.s));
      let next = 0;
      for (const c of children(row, "c")) {
        const col = c.attrs.r ? columnIndex(c.attrs.r) : next;
        next = col + 1;
        if (col < 0 || col > 16_383) continue;
        if (o.styles) xfs[col] = Number(c.attrs.s ?? 0);
        const t = c.attrs.t ?? "n";
        const v = first(c, "v");
        const raw = v ? v.children.filter((x) => typeof x === "string").join("") : "";
        let text = "";
        if (t === "s") text = strings[Number(raw)] ?? "";
        else if (t === "inlineStr") text = first(c, "is") ? richText(first(c, "is")!) : "";
        else if (t === "str" || t === "e" || t === "d") text = raw;
        else if (t === "b") text = raw === "1" ? "TRUE" : raw ? "FALSE" : "";
        else if (raw !== "") {
          const style = Number(c.attrs.s ?? 0);
          const v = Number(raw);
          text = dateStyle[style] && o.dates !== "serial" && Number.isFinite(v) ? (timeStyle[style] ? serialToDuration(v) : serialToIso(v, date1904)) : numberText(raw);
        }
        let formula = "";
        const f = o.formulas ? first(c, "f") : undefined;
        if (f && f.attrs.t !== "dataTable") {
          const body = f.children.filter((x) => typeof x === "string").join("");
          if (body) {
            formula = "=" + body;
            if (f.attrs.t === "shared" && f.attrs.si !== undefined) shared.set(f.attrs.si, { text: formula, row: r, col });
          } else if (f.attrs.t === "shared" && f.attrs.si !== undefined) {
            const master = shared.get(f.attrs.si);
            if (master) formula = shiftFormula(master.text, r - master.row, col - master.col);
          }
        }
        if (text !== "" || formula) {
          while (out.length < col) out.push("");
          out[col] = text;
          if (formula) {
            while (fout.length < col) fout.push("");
            fout[col] = formula;
          }
          if (++cells > MAX_CELLS) throw new ToolError("output_too_large");
        }
      }
      while (rows.length < r) rows.push([]);
      rows[r] = out;
      if (o.styles && xfs.length) cellXf.set(r, xfs);
      if (o.formulas) {
        while (formulas.length < r) formulas.push([]);
        formulas[r] = fout;
      }
    }
    // Drop trailing empty rows and give every row the same width.
    while (rows.length && rows[rows.length - 1]!.every((x) => x === "")) rows.pop();
    const width = rows.reduce((w, row) => Math.max(w, row.length), 0);
    for (const row of rows) while (row.length < width) row.push("");
    const sheet: Sheet = { name: s.attrs.name ?? `Sheet${sheets.length + 1}`, rows };
    if (o.formulas) {
      formulas.length = Math.min(formulas.length, rows.length);
      while (formulas.length < rows.length) formulas.push([]);
      for (const row of formulas) while (row.length < width) row.push("");
      sheet.formulas = formulas;
    }
    if (o.widths) {
      // Ranges such as min="1" max="16384" are cut a little past the data.
      const cap = Math.max(width, 64);
      const widths: number[] = [];
      for (const col of children(find(doc, "cols") ?? find(doc, "x:cols"), "col")) {
        const w = Number(col.attrs.width);
        const min = Number(col.attrs.min);
        const max = Number(col.attrs.max);
        if (!(w > 0) || !(min >= 1) || !(max >= min)) continue;
        for (let c = min - 1; c < Math.min(max, cap); c++) widths[c] = roundWidth(w);
      }
      const tidy = tidyWidths(widths);
      if (tidy) sheet.widths = tidy;
    }
    if (o.styles && xfStyle.some(Boolean)) {
      // Within the data: a cell's own format, else its row's, else its column's.
      const colXf: number[] = [];
      for (const col of children(find(doc, "cols") ?? find(doc, "x:cols"), "col")) {
        const min = Number(col.attrs.min);
        const max = Number(col.attrs.max);
        if (!col.attrs.style || !(min >= 1) || !(max >= min)) continue;
        for (let c = min - 1; c < Math.min(max, width); c++) colXf[c] = Number(col.attrs.style);
      }
      const grid: StyleGrid = rows.map((_, r) => {
        const own = cellXf.get(r);
        const line: (CellStyle | undefined)[] = [];
        for (let c = 0; c < width; c++) line.push(xfStyle[own?.[c] ?? rowXf.get(r) ?? colXf[c] ?? 0]);
        return line;
      });
      const tidy = tidyStyles(grid);
      if (tidy) sheet.styles = tidy;
    }
    if (o.merges) {
      const list = children(find(doc, "mergeCells") ?? find(doc, "x:mergeCells"), "mergeCell").flatMap((m) => parseRangeRef(m.attrs.ref ?? "") ?? []);
      const merges = tidyMerges(list, 1_048_576, 16_384);
      if (merges) sheet.merges = merges;
    }
    sheets.push(sheet);
  }
  if (!sheets.length) throw new ToolError("wrong_format");
  return { sheets };
}

/* ---------- writing ---------- */

export interface WriteXlsxOptions {
  /** Store number-looking cells as numbers (leading zeros and very long digit strings stay text). */
  numbers: boolean;
  /** Bold, frozen first row. */
  header: boolean;
  /** Store ISO dates ("2024-03-01", "2024-03-01 14:30:00") and times ("14:30:00") as date cells. */
  dates?: boolean;
  /** Store TRUE and FALSE as logical cells. */
  booleans?: boolean;
  /**
   * How a particular non-empty cell is stored instead of the default: a formula (text without the
   * "=") with its computed value, or text that stays text even if it looks like a number. Null
   * keeps the default. Workbooks with formulas are recalculated by Excel when opened.
   */
  cell?: (sheet: number, row: number, col: number) => XlsxCell | null;
}

export type XlsxCell = { formula: string; value: number | string | boolean | { error: string } | null } | { text: string };

const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const ISO_TIME_ONLY = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/;

/** ISO date/time text → Excel serial and style (2 date, 3 date-time, 4 time); null if not a real date. */
export function isoToSerial(s: string): { serial: number; style: 2 | 3 | 4 } | null {
  const d = ISO_DATE_TIME.exec(s);
  if (d) {
    const [y, mo, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
    const ms = Date.UTC(y, mo - 1, day);
    const dt = new Date(ms);
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== day || y < 1900) return null;
    const [h, mi, se] = [Number(d[4] ?? 0), Number(d[5] ?? 0), Number(d[6] ?? 0)];
    if (h > 23 || mi > 59 || se > 59) return null;
    let days = ms / 86_400_000 + 25569;
    // Excel counts the non-existent 1900-02-29 (serial 60).
    if (days < 61) days -= 1;
    return { serial: days + (h * 3600 + mi * 60 + se) / 86400, style: d[4] ? 3 : 2 };
  }
  const t = ISO_TIME_ONLY.exec(s);
  if (t && Number(t[2]) < 60 && Number(t[3] ?? 0) < 60) return { serial: (Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3] ?? 0)) / 86400, style: 4 };
  return null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Whether text is stored as a number: plain decimal notation that survives a round trip. */
export function asNumber(s: string): number | null {
  if (!NUMBER.test(s) || s.replace(/[-.]|e.*$/gi, "").length > 15) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** A sheet name Excel accepts: at most 31 characters, none of []:*?/\, unique in the workbook. */
export function sheetName(name: string, used: Set<string>): string {
  let base = clean(name).replace(/[[\]:*?/\\]/g, "_").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Sheet";
  if (base.toLowerCase() === "history") base = "History_";
  let candidate = base;
  for (let i = 2; used.has(candidate.toLowerCase()); i++) candidate = `${base.slice(0, 31 - String(i).length - 1)}_${i}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export function writeXlsx(sheets: Sheet[], o: WriteXlsxOptions): Uint8Array {
  const strings: string[] = [];
  const index = new Map<string, number>();
  const sharedIndex = (s: string) => {
    let i = index.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      index.set(s, i);
    }
    return i;
  };
  const used = new Set<string>();
  const names = sheets.map((s) => sheetName(s.name, used));
  let anyFormula = false;

  // Cell formats: the five fixed ones (0 plain, 1 bold header, 2–4 dates and times), then one for
  // each number format and cell style used together, with the fonts and fills they need.
  const fontXml: string[] = [];
  const fontIndex = new Map<string, number>();
  const fillXml: string[] = [];
  const fillIndex = new Map<string, number>();
  const borderXml: string[] = [];
  const borderIndex = new Map<string, number>();
  const xfXml: string[] = [];
  const xfIndex = new Map<string, number>();
  // Number formats: built-in codes by their id, others from 167 on (164–166 are the date formats).
  const builtinId = new Map(Object.entries({ ...BUILTIN_FORMATS, ...BUILTIN_DATE_FORMATS }).map(([id, code]) => [code, Number(id)]));
  const numFmtXml: string[] = [];
  const numFmtIndex = new Map<string, number>();
  const numFmtId = (code: string) => {
    const known = builtinId.get(code) ?? numFmtIndex.get(code);
    if (known !== undefined) return known;
    const id = 167 + numFmtXml.length;
    numFmtIndex.set(code, id);
    numFmtXml.push(`<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`);
    return id;
  };
  const xfFor = (base: number, style: CellStyle | undefined): number => {
    if (!style) return base;
    const st: CellStyle = base === 1 ? { ...style, bold: true } : style;
    const key = `${base}|${styleKey(st)}`;
    const known = xfIndex.get(key);
    if (known !== undefined) return known;
    const fontKey = [st.bold, st.italic, st.underline, st.strike, st.color].map((x) => x ?? "").join("|");
    let font = fontKey === "||||" ? 0 : fontKey === "true||||" ? 1 : fontIndex.get(fontKey);
    if (font === undefined) {
      font = 2 + fontXml.length;
      fontIndex.set(fontKey, font);
      fontXml.push(`<font>${st.bold ? "<b/>" : ""}${st.italic ? "<i/>" : ""}${st.strike ? "<strike/>" : ""}${st.underline ? "<u/>" : ""}<sz val="11"/>${st.color ? `<color rgb="FF${st.color}"/>` : ""}<name val="Calibri"/><family val="2"/></font>`);
    }
    let fill = 0;
    if (st.fill) {
      fill = fillIndex.get(st.fill) ?? 2 + fillXml.length;
      if (!fillIndex.has(st.fill)) {
        fillIndex.set(st.fill, fill);
        fillXml.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${st.fill}"/><bgColor indexed="64"/></patternFill></fill>`);
      }
    }
    const borderKey = EDGES.map((e) => st[e] ?? "").join("|");
    let border = 0;
    if (borderKey !== "|||") {
      border = borderIndex.get(borderKey) ?? 1 + borderXml.length;
      if (!borderIndex.has(borderKey)) {
        borderIndex.set(borderKey, border);
        borderXml.push(`<border>${ooxmlBorderXml("left", st.borderLeft)}${ooxmlBorderXml("right", st.borderRight)}${ooxmlBorderXml("top", st.borderTop)}${ooxmlBorderXml("bottom", st.borderBottom)}<diagonal/></border>`);
      }
    }
    // The style's format, else a date's year-month-day.
    const numFmt = st.numFmt ? numFmtId(st.numFmt) : base >= 2 ? ([0, 0, 164, 165, 166][base] ?? 0) : 0;
    const i = 5 + xfXml.length;
    xfIndex.set(key, i);
    const apply = `${numFmt ? ' applyNumberFormat="1"' : ""}${font ? ' applyFont="1"' : ""}${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}`;
    xfXml.push(`<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${apply}${st.align ? ` applyAlignment="1"><alignment horizontal="${st.align}"/></xf>` : "/>"}`);
    return i;
  };
  const sAttr = (base: number, style: CellStyle | undefined) => {
    const i = xfFor(base, style);
    return i ? ` s="${i}"` : "";
  };

  const sheetXml = sheets.map((sheet, sheetIndex) => {
    const widths: number[] = [];
    const rowsXml: string[] = [];
    const styleRows = sheet.styles ?? [];
    for (let r = 0; r < Math.max(sheet.rows.length, styleRows.length); r++) {
      const row = sheet.rows[r] ?? [];
      const rowStyles = styleRows[r] ?? [];
      const cells: string[] = [];
      const put = (c: number) => {
        const st = rowStyles[c];
        const value = clean(row[c] ?? "");
        const ref = `${columnName(c)}${r + 1}`;
        if (value === "") {
          // An empty cell is stored only for its formatting.
          if (st) cells.push(`<c r="${ref}"${sAttr(0, st)}/>`);
          return;
        }
        widths[c] = Math.max(widths[c] ?? 0, Math.min(60, [...value].length));
        const custom = o.cell ? o.cell(sheetIndex, r, c) : null;
        if (custom && "text" in custom) {
          const text = clean(custom.text);
          if (text !== "") cells.push(`<c r="${ref}"${sAttr(0, st)} t="s"><v>${sharedIndex(text)}</v></c>`);
          else if (st) cells.push(`<c r="${ref}"${sAttr(0, st)}/>`);
          return;
        }
        if (custom) {
          anyFormula = true;
          const f = `<f>${esc(clean(custom.formula))}</f>`;
          const v = custom.value;
          const sa = sAttr(0, st);
          if (typeof v === "number" && Number.isFinite(v)) cells.push(`<c r="${ref}"${sa}>${f}<v>${v}</v></c>`);
          else if (typeof v === "string") cells.push(`<c r="${ref}"${sa} t="str">${f}<v>${esc(clean(v))}</v></c>`);
          else if (typeof v === "boolean") cells.push(`<c r="${ref}"${sa} t="b">${f}<v>${v ? 1 : 0}</v></c>`);
          else if (v && typeof v === "object" && /^#(DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!)$/.test(v.error)) cells.push(`<c r="${ref}"${sa} t="e">${f}<v>${esc(v.error)}</v></c>`);
          else cells.push(`<c r="${ref}"${sa}>${f}</c>`);
          return;
        }
        const header = o.header && r === 0;
        const n = o.numbers && !header ? asNumber(value) : null;
        const date = n === null && o.dates && !header ? isoToSerial(value) : null;
        const style = sAttr(date ? date.style : header ? 1 : 0, st);
        if (n !== null) cells.push(`<c r="${ref}"${style}><v>${n}</v></c>`);
        else if (date) cells.push(`<c r="${ref}"${style}><v>${Number(date.serial.toFixed(10))}</v></c>`);
        else if (o.booleans && !header && (value === "TRUE" || value === "FALSE")) cells.push(`<c r="${ref}"${style} t="b"><v>${value === "TRUE" ? 1 : 0}</v></c>`);
        else cells.push(`<c r="${ref}"${style} t="s"><v>${sharedIndex(value)}</v></c>`);
      };
      for (let c = 0; c < Math.max(row.length, rowStyles.length); c++) put(c);
      if (cells.length) rowsXml.push(`<row r="${r + 1}">${cells.join("")}</row>`);
    }
    // A width the sheet sets is kept; other columns with text are fitted to it.
    const set = sheet.widths ?? [];
    const colXml: string[] = [];
    for (let i = 0; i < Math.max(widths.length, set.length); i++) {
      const w = set[i] ? roundWidth(set[i]!) : widths[i] !== undefined ? Math.max(8, Math.min(60, widths[i]! + 2)) : 0;
      if (w) colXml.push(`<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`);
    }
    const cols = colXml.length ? `<cols>${colXml.join("")}</cols>` : "";
    const views = o.header && sheet.rows.length > 1 ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    const mergeXml = sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${rangeRef(m)}"/>`).join("")}</mergeCells>` : "";
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${views}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rowsXml.join("")}</sheetData>${mergeXml}</worksheet>`;
  });
  const enc = new TextEncoder();
  const files: Record<string, string> = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${anyFormula ? '<calcPr calcId="191029" fullCalcOnLoad="1"/>' : ""}</workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${3 + numFmtXml.length}"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm:ss"/><numFmt numFmtId="166" formatCode="[hh]:mm:ss"/>${numFmtXml.join("")}</numFmts><fonts count="${2 + fontXml.length}"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>${fontXml.join("")}</fonts><fills count="${2 + fillXml.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fillXml.join("")}</fills><borders count="${1 + borderXml.length}"><border><left/><right/><top/><bottom/><diagonal/></border>${borderXml.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${5 + xfXml.length}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>${xfXml.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  // Built last: the shared strings are collected while writing the sheets.
  files["xl/sharedStrings.xml"] = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t${/^\s|\s$|\n/.test(s) ? ' xml:space="preserve"' : ""}>${esc(s)}</t></si>`).join("")}</sst>`;
  sheetXml.forEach((x, i) => (files[`xl/worksheets/sheet${i + 1}.xml`] = x));
  const mtime = new Date(2020, 0, 1);
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [enc.encode(v), { mtime }]])), { level: 6 });
}
