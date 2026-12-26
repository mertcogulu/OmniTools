/**
 * Excel 97–2003 workbooks (.xls, BIFF8; BIFF5 from Excel 5/95 is read too): cell values of every
 * worksheet, and writing values back as a BIFF8 workbook. Own code, unit-tested.
 *
 * Reading gives the same row model as `readXlsx`: numbers in Excel's 15-digit text form, dates
 * and times as ISO text when their number format shows a date, TRUE/FALSE and error codes as
 * written. Formulas give their last calculated values (the stored result).
 */
import { ToolError } from "@/lib/validation/errors";
import { readCfb, writeCfb } from "./cfb";
import { asNumber, isDateFormat, isoToSerial, isTimeOnlyFormat, MAX_CELLS, numberText, serialToDuration, serialToIso, sheetName, type Sheet } from "./xlsx";

export interface XlsInfo {
  /** 8 for Excel 97–2003, 5 for Excel 5/95. */
  biff: 5 | 8;
  /** Formula cells read as their stored results. */
  formulas: number;
  /** Merged cell ranges (values stay in their top-left cell). */
  merged: number;
  /** Chart, macro and dialog sheets left out. */
  skippedSheets: number;
}

export interface XlsBook {
  sheets: Sheet[];
  info: XlsInfo;
}

const BUILTIN_DATES = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const BUILTIN_TIMES = new Set([18, 19, 20, 21, 45, 46, 47]);
const ERRORS: Record<number, string> = { 0x00: "#NULL!", 0x07: "#DIV/0!", 0x0f: "#VALUE!", 0x17: "#REF!", 0x1d: "#NAME?", 0x24: "#NUM!", 0x2a: "#N/A" };

interface Rec {
  type: number;
  data: Uint8Array;
  /** Offset of the record header in the stream. */
  at: number;
}

function* records(stream: Uint8Array, from = 0): Generator<Rec> {
  let at = from;
  while (at + 4 <= stream.length) {
    const type = stream[at]! | (stream[at + 1]! << 8);
    const len = stream[at + 2]! | (stream[at + 3]! << 8);
    if (at + 4 + len > stream.length) throw new ToolError("corrupt", { detail: `record ${type} past the end` });
    yield { type, data: stream.subarray(at + 4, at + 4 + len), at };
    at += 4 + len;
  }
}

const view = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const u16 = (d: Uint8Array, o: number) => d[o]! | (d[o + 1]! << 8);
const u32 = (d: Uint8Array, o: number) => view(d).getUint32(o, true);

function utf16(d: Uint8Array, o: number, chars: number) {
  let s = "";
  for (let i = 0; i < chars && o + i * 2 + 1 < d.length; i++) s += String.fromCharCode(u16(d, o + i * 2));
  return s;
}
function latin(d: Uint8Array, o: number, chars: number, decoder: TextDecoder | null) {
  const bytes = d.subarray(o, Math.min(d.length, o + chars));
  if (decoder) return decoder.decode(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

/** BIFF8 unicode string at `o`: count of `lenBytes` bytes, option flags, characters. */
function biff8String(d: Uint8Array, o: number, lenBytes: 1 | 2): { text: string; end: number } {
  const cch = lenBytes === 1 ? d[o]! : u16(d, o);
  let p = o + lenBytes;
  const flags = d[p++] ?? 0;
  const runs = flags & 0x08 ? u16(d, p) : 0;
  if (flags & 0x08) p += 2;
  const ext = flags & 0x04 ? u32(d, p) : 0;
  if (flags & 0x04) p += 4;
  const text = flags & 0x01 ? utf16(d, p, cch) : latin(d, p, cch, null);
  p += cch * (flags & 0x01 ? 2 : 1);
  return { text, end: p + runs * 4 + ext };
}

/** Reads the shared string table, whose strings may continue across CONTINUE records. */
function readSst(parts: Uint8Array[]): string[] {
  const out: string[] = [];
  let part = 0;
  let p = 8;
  const total = u32(parts[0]!, 4);
  const ensure = () => {
    while (part < parts.length && p >= parts[part]!.length) {
      part++;
      p = 0;
    }
    return part < parts.length;
  };
  const byte = () => (ensure() ? parts[part]![p++]! : 0);
  const word = () => byte() | (byte() << 8);
  const skip = (n: number) => {
    while (n > 0 && ensure()) {
      const take = Math.min(n, parts[part]!.length - p);
      p += take;
      n -= take;
    }
  };
  for (let i = 0; i < total && ensure(); i++) {
    const cch = word();
    const flags = byte();
    const runs = flags & 0x08 ? word() : 0;
    const ext = flags & 0x04 ? word() | (word() << 16) : 0;
    let high = flags & 0x01;
    let s = "";
    let left = cch;
    while (left > 0) {
      if (p >= parts[part]!.length) {
        // A string split across records goes on with a new option byte.
        part++;
        p = 0;
        if (part >= parts.length) break;
        high = parts[part]![p++]! & 0x01;
      }
      const d = parts[part]!;
      const n = Math.min(left, Math.floor((d.length - p) / (high ? 2 : 1)));
      s += high ? utf16(d, p, n) : latin(d, p, n, null);
      p += n * (high ? 2 : 1);
      left -= n;
      if (n === 0 && p < d.length) p = d.length;
    }
    out.push(s);
    skip(runs * 4 + ext);
  }
  return out;
}

/** RK number: a 30-bit integer or the top 30 bits of a double, optionally divided by 100. */
function rk(v: number): number {
  let n: number;
  if (v & 2) n = (v | 0) >> 2;
  else {
    const dv = new DataView(new ArrayBuffer(8));
    dv.setUint32(4, (v & 0xfffffffc) >>> 0, true);
    n = dv.getFloat64(0, true);
  }
  return v & 1 ? n / 100 : n;
}

export function readXls(data: Uint8Array): XlsBook {
  const cfb = readCfb(data);
  if (cfb.read("EncryptedPackage")) throw new ToolError("encrypted");
  const stream = cfb.read("Workbook") ?? cfb.read("Book");
  if (!stream) throw new ToolError("wrong_format", { detail: "no Workbook stream" });
  const it = records(stream);
  const first = it.next().value as Rec | undefined;
  if (!first || (first.type & 0xff) !== 0x09) throw new ToolError("wrong_format", { detail: "no BOF" });
  const version = u16(first.data, 0);
  const biff: 5 | 8 = version === 0x0600 ? 8 : version === 0x0500 ? 5 : (0 as 5);
  if (!biff) throw new ToolError("wrong_format", { detail: `BIFF version ${version.toString(16)}` });
  let decoder: TextDecoder | null = null;
  let date1904 = false;
  const formats = new Map<number, string>();
  const xfFormat: number[] = [];
  const sheetsAt: { name: string; at: number; type: number }[] = [];
  let sst: string[] = [];
  let sstParts: Uint8Array[] | null = null;
  for (const r of records(stream, first.at + 4 + first.data.length)) {
    if (sstParts && r.type === 0x003c) {
      sstParts.push(r.data);
      continue;
    }
    if (sstParts) {
      sst = readSst(sstParts);
      sstParts = null;
    }
    const d = r.data;
    if (r.type === 0x000a) break;
    else if (r.type === 0x002f) throw new ToolError("encrypted");
    else if (r.type === 0x0042) {
      const cp = u16(d, 0);
      if (biff === 5 && cp !== 1200 && cp !== 0x8000 && cp !== 0x8001) {
        try {
          decoder = new TextDecoder(cp === 367 ? "ascii" : `windows-${cp}`);
        } catch {
          decoder = null;
        }
      }
    } else if (r.type === 0x0022) date1904 = u16(d, 0) === 1;
    else if (r.type === 0x041e) formats.set(u16(d, 0), biff === 8 ? biff8String(d, 2, 2).text : latin(d, 3, d[2]!, decoder));
    else if (r.type === 0x00e0) xfFormat.push(u16(d, 2));
    else if (r.type === 0x0085) {
      const name = biff === 8 ? biff8String(d, 6, 1).text : latin(d, 7, d[6]!, decoder);
      sheetsAt.push({ name, at: u32(d, 0), type: d[5]! });
    } else if (r.type === 0x00fc) sstParts = [d];
  }
  if (sstParts) sst = readSst(sstParts);
  const dateKind = (xf: number): "date" | "time" | null => {
    const id = xfFormat[xf] ?? 0;
    const code = formats.get(id);
    const isDate = code !== undefined ? isDateFormat(code) : BUILTIN_DATES.has(id);
    if (!isDate) return null;
    return (code !== undefined ? isTimeOnlyFormat(code) : BUILTIN_TIMES.has(id)) ? "time" : "date";
  };
  const numberCell = (v: number, xf: number) => {
    const kind = Number.isFinite(v) ? dateKind(xf) : null;
    return kind === "time" ? serialToDuration(v) : kind === "date" ? serialToIso(v, date1904) : numberText(String(v));
  };
  const info: XlsInfo = { biff, formulas: 0, merged: 0, skippedSheets: 0 };
  const sheets: Sheet[] = [];
  let cells = 0;
  for (const s of sheetsAt) {
    if (s.type !== 0 || s.at >= stream.length) {
      info.skippedSheets++;
      continue;
    }
    const rows: string[][] = [];
    const put = (row: number, col: number, text: string) => {
      if (text === "" || col > 255) return;
      while (rows.length <= row) rows.push([]);
      const out = rows[row]!;
      while (out.length < col) out.push("");
      out[col] = text;
      if (++cells > MAX_CELLS) throw new ToolError("output_too_large");
    };
    let pendingString: { row: number; col: number } | null = null;
    let started = false;
    for (const r of records(stream, s.at)) {
      const d = r.data;
      if (!started) {
        // A worksheet starts with its own BOF; chart and macro sheets are left out.
        if ((r.type & 0xff) !== 0x09) break;
        const dt = u16(d, 2);
        if (dt !== 0x0010) {
          info.skippedSheets++;
          break;
        }
        started = true;
        continue;
      }
      if (r.type === 0x000a) break;
      if (pendingString && r.type !== 0x0207 && r.type !== 0x04bc && r.type !== 0x0221) pendingString = null;
      if (d.length < 6 && r.type !== 0x00e5) continue;
      const row = u16(d, 0);
      const col = u16(d, 2);
      const xf = u16(d, 4);
      switch (r.type) {
        case 0x00fd:
          put(row, col, sst[u32(d, 6)] ?? "");
          break;
        case 0x0204:
        case 0x00d6:
          put(row, col, biff === 8 ? biff8String(d, 6, 2).text : latin(d, 8, u16(d, 6), decoder));
          break;
        case 0x0203:
          put(row, col, numberCell(view(d).getFloat64(6, true), xf));
          break;
        case 0x027e:
          put(row, col, numberCell(rk(u32(d, 6)), xf));
          break;
        case 0x00bd: {
          const last = u16(d, d.length - 2);
          for (let c = col, o = 4; c <= last && o + 6 <= d.length - 2; c++, o += 6) put(row, c, numberCell(rk(u32(d, o + 2)), u16(d, o)));
          break;
        }
        case 0x0205:
          put(row, col, d[7] ? (ERRORS[d[6]!] ?? "#N/A") : d[6] ? "TRUE" : "FALSE");
          break;
        case 0x0006: {
          info.formulas++;
          if (u16(d, 12) === 0xffff) {
            const kind = d[6];
            if (kind === 0) pendingString = { row, col };
            else if (kind === 1) put(row, col, d[8] ? "TRUE" : "FALSE");
            else if (kind === 2) put(row, col, ERRORS[d[8]!] ?? "#N/A");
          } else put(row, col, numberCell(view(d).getFloat64(6, true), xf));
          break;
        }
        case 0x0207:
          if (pendingString) put(pendingString.row, pendingString.col, biff === 8 ? biff8String(d, 0, 2).text : latin(d, 2, u16(d, 0), decoder));
          pendingString = null;
          break;
        case 0x00e5:
          info.merged += u16(d, 0);
          break;
      }
    }
    while (rows.length && rows[rows.length - 1]!.every((x) => x === "")) rows.pop();
    const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
    for (const r of rows) while (r.length < width) r.push("");
    sheets.push({ name: s.name || `Sheet${sheets.length + 1}`, rows });
  }
  if (!sheets.length) throw new ToolError("wrong_format", { detail: "no worksheets" });
  return { sheets, info };
}

/* ---------- writing ---------- */

export interface WriteXlsOptions {
  /** Store numbers, ISO dates and times, and TRUE/FALSE as typed cells. */
  types: boolean;
  /** Bold, frozen first row. */
  header: boolean;
}

export interface XlsLimits {
  /** Rows past 65,536 left out. */
  rows: number;
  /** Columns past 256 left out. */
  columns: number;
  /** Cells cut to 32,767 characters. */
  longText: number;
}

export const XLS_MAX_ROWS = 65_536;
export const XLS_MAX_COLS = 256;
const MAX_TEXT = 32_767;
const MAX_RECORD = 8224;

/** What `writeXls` will have to leave out or shorten for these sheets. */
export function xlsLimits(sheets: Sheet[]): XlsLimits {
  const l: XlsLimits = { rows: 0, columns: 0, longText: 0 };
  for (const s of sheets) {
    l.rows += Math.max(0, s.rows.length - XLS_MAX_ROWS);
    for (const r of s.rows.slice(0, XLS_MAX_ROWS)) {
      l.columns = Math.max(l.columns, r.length - XLS_MAX_COLS);
      for (const c of r.slice(0, XLS_MAX_COLS)) if (c.length > MAX_TEXT) l.longText++;
    }
  }
  return l;
}

class Out {
  private chunks: Uint8Array[] = [];
  length = 0;
  push(b: Uint8Array) {
    this.chunks.push(b);
    this.length += b.length;
  }
  record(type: number, body: Uint8Array) {
    const h = new Uint8Array(4);
    h[0] = type & 0xff;
    h[1] = type >> 8;
    h[2] = body.length & 0xff;
    h[3] = body.length >> 8;
    this.push(h);
    this.push(body);
  }
  bytes() {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

/** Little-endian field builder. */
function fields(spec: (["u8" | "u16" | "u32" | "f64", number] | Uint8Array)[]): Uint8Array {
  const size = spec.reduce((n, f) => n + (f instanceof Uint8Array ? f.length : { u8: 1, u16: 2, u32: 4, f64: 8 }[f[0]]), 0);
  const out = new Uint8Array(size);
  const v = view(out);
  let at = 0;
  for (const f of spec) {
    if (f instanceof Uint8Array) {
      out.set(f, at);
      at += f.length;
    } else if (f[0] === "u8") out[at++] = f[1];
    else if (f[0] === "u16") {
      v.setUint16(at, f[1], true);
      at += 2;
    } else if (f[0] === "u32") {
      v.setUint32(at, f[1] >>> 0, true);
      at += 4;
    } else {
      v.setFloat64(at, f[1], true);
      at += 8;
    }
  }
  return out;
}

const compressible = (s: string) => /^[\u0000-\u00ff]*$/.test(s);
function chars(s: string, high: boolean): Uint8Array {
  const out = new Uint8Array(s.length * (high ? 2 : 1));
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (high) {
      out[i * 2] = c & 0xff;
      out[i * 2 + 1] = c >> 8;
    } else out[i] = c;
  }
  return out;
}
/** XLUnicodeString with a 1- or 2-byte count. */
function xlString(s: string, lenBytes: 1 | 2): Uint8Array {
  const high = !compressible(s);
  return fields([[lenBytes === 1 ? "u8" : "u16", s.length], ["u8", high ? 1 : 0], chars(s, high)]);
}

const XF_STYLE = (font: number, used: number) => fields([["u16", font], ["u16", 0], ["u16", 0xfff5], ["u8", 0x20], ["u8", 0], ["u8", 0], ["u8", used], ["u32", 0], ["u32", 0], ["u16", 0x20c0]]);
const XF_CELL = (font: number, fmt: number, used: number) => fields([["u16", font], ["u16", fmt], ["u16", 0x0001], ["u8", 0x20], ["u8", 0], ["u8", 0], ["u8", used], ["u32", 0], ["u32", 0], ["u16", 0x20c0]]);
// Cell formats: 15 default, 16 date, 17 date and time, 18 elapsed time, 19 bold.
const XF_DATE: Record<2 | 3 | 4, number> = { 2: 16, 3: 17, 4: 18 };
const XF_BOLD = 19;

/** Writes the sheets as an Excel 97–2003 workbook (BIFF8 in a compound file). */
export function writeXls(input: Sheet[], o: WriteXlsOptions): Uint8Array {
  const used = new Set<string>();
  const sheets = (input.length ? input : [{ name: "Sheet1", rows: [] }]).map((s) => ({ name: sheetName(s.name, used), rows: s.rows.slice(0, XLS_MAX_ROWS).map((r) => r.slice(0, XLS_MAX_COLS)) }));
  const strings: string[] = [];
  const index = new Map<string, number>();
  let total = 0;
  const shared = (s: string) => {
    total++;
    let i = index.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      index.set(s, i);
    }
    return i;
  };
  // Sheet substreams first, to collect the shared strings.
  const bodies = sheets.map((sheet, si) => {
    const b = new Out();
    b.record(0x0809, fields([["u16", 0x0600], ["u16", 0x0010], ["u16", 0x0dbb], ["u16", 0x07cc], ["u32", 0], ["u32", 6]]));
    const width = sheet.rows.reduce((w, r) => Math.max(w, r.length), 0);
    b.record(0x0200, fields([["u32", 0], ["u32", sheet.rows.length], ["u16", 0], ["u16", width], ["u16", 0]]));
    sheet.rows.forEach((row, r) => {
      row.forEach((raw, c) => {
        const value = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, MAX_TEXT);
        if (value === "") return;
        const head = o.header && r === 0;
        const typed = o.types && !head;
        const n = typed ? asNumber(value) : null;
        const date = n === null && typed ? isoToSerial(value) : null;
        if (n !== null) b.record(0x0203, fields([["u16", r], ["u16", c], ["u16", 15], ["f64", n]]));
        else if (date) b.record(0x0203, fields([["u16", r], ["u16", c], ["u16", XF_DATE[date.style]], ["f64", date.serial]]));
        else if (typed && (value === "TRUE" || value === "FALSE")) b.record(0x0205, fields([["u16", r], ["u16", c], ["u16", 15], ["u8", value === "TRUE" ? 1 : 0], ["u8", 0]]));
        else b.record(0x00fd, fields([["u16", r], ["u16", c], ["u16", head ? XF_BOLD : 15], ["u32", shared(value)]]));
      });
    });
    const frozen = o.header && sheet.rows.length > 1;
    b.record(0x023e, fields([["u16", (si === 0 ? 0x0600 : 0) | 0x00b6 | (frozen ? 0x0108 : 0)], ["u16", 0], ["u16", 0], ["u16", 0x40], ["u16", 0], ["u16", 0], ["u16", 0], ["u32", 0]]));
    if (frozen) b.record(0x0041, fields([["u16", 0], ["u16", 1], ["u16", 1], ["u16", 0], ["u8", 2], ["u8", 0]]));
    b.record(0x000a, new Uint8Array(0));
    return b.bytes();
  });

  const g = new Out();
  g.record(0x0809, fields([["u16", 0x0600], ["u16", 0x0005], ["u16", 0x0dbb], ["u16", 0x07cc], ["u32", 0], ["u32", 6]]));
  g.record(0x0042, fields([["u16", 1200]]));
  g.record(0x003d, fields([["u16", 0], ["u16", 0], ["u16", 0x3a5c], ["u16", 0x23be], ["u16", 0x0038], ["u16", 0], ["u16", 0], ["u16", 1], ["u16", 0x0258]]));
  g.record(0x0022, fields([["u16", 0]]));
  const font = (bold: boolean) => fields([["u16", 200], ["u16", 0], ["u16", 0x7fff], ["u16", bold ? 700 : 400], ["u16", 0], ["u8", 0], ["u8", 0], ["u8", 0], ["u8", 0], xlString("Arial", 1)]);
  // Font index 4 doesn't exist in BIFF, so the fifth FONT record is index 5 (bold).
  for (let i = 0; i < 4; i++) g.record(0x0031, font(false));
  g.record(0x0031, font(true));
  // Elapsed times use the built-in format 46 ("[h]:mm:ss"), which every reader knows.
  const FORMATS: [number, string][] = [[164, "yyyy\\-mm\\-dd"], [165, "yyyy\\-mm\\-dd\\ hh:mm:ss"]];
  for (const [id, code] of FORMATS) g.record(0x041e, fields([["u16", id], xlString(code, 2)]));
  g.record(0x00e0, XF_STYLE(0, 0x00));
  for (let i = 1; i < 15; i++) g.record(0x00e0, XF_STYLE(0, 0xf4));
  g.record(0x00e0, XF_CELL(0, 0, 0x00));
  g.record(0x00e0, XF_CELL(0, 164, 0x04));
  g.record(0x00e0, XF_CELL(0, 165, 0x04));
  g.record(0x00e0, XF_CELL(0, 46, 0x04));
  g.record(0x00e0, XF_CELL(5, 0, 0x08));
  g.record(0x0293, fields([["u16", 0x8000], ["u8", 0], ["u8", 0xff]]));
  // BOUNDSHEET records point at the sheet substreams; their offsets are known once the globals are laid out.
  const boundAt: number[] = [];
  for (const s of sheets) {
    boundAt.push(g.length + 4);
    g.record(0x0085, fields([["u32", 0], ["u8", 0], ["u8", 0], xlString(s.name, 1)]));
  }
  writeSst(g, strings, total);
  g.record(0x000a, new Uint8Array(0));
  const globals = g.bytes();
  const gv = view(globals);
  let at = globals.length;
  bodies.forEach((b, i) => {
    gv.setUint32(boundAt[i]!, at, true);
    at += b.length;
  });
  const stream = new Uint8Array(at);
  stream.set(globals, 0);
  let p = globals.length;
  for (const b of bodies) {
    stream.set(b, p);
    p += b.length;
  }
  return writeCfb([{ name: "Workbook", data: stream }]);
}

/** SST with CONTINUE records (strings split between records restart with an option byte), then EXTSST. */
function writeSst(g: Out, strings: string[], total: number) {
  const records: Uint8Array[] = [];
  let cur: number[] = [];
  const header = fields([["u32", total], ["u32", strings.length]]);
  cur.push(...header);
  const buckets: { ib: number; cb: number }[] = [];
  const sstStart = g.length;
  const offsetOf = (recordIndex: number, inRecord: number) => {
    let off = sstStart;
    for (let i = 0; i < recordIndex; i++) off += 4 + records[i]!.length;
    return off + 4 + inRecord;
  };
  const flush = () => {
    records.push(Uint8Array.from(cur));
    cur = [];
  };
  strings.forEach((s, i) => {
    const high = !compressible(s);
    const unit = high ? 2 : 1;
    // A string header plus its first character never splits.
    if (cur.length + 3 + unit > MAX_RECORD) flush();
    if (i % 8 === 0) buckets.push({ ib: offsetOf(records.length, cur.length), cb: 4 + cur.length });
    cur.push(s.length & 0xff, s.length >> 8, high ? 1 : 0);
    const body = chars(s, high);
    let k = 0;
    while (k < body.length) {
      const room = Math.floor((MAX_RECORD - cur.length) / unit) * unit;
      if (room <= 0) {
        flush();
        cur.push(high ? 1 : 0);
        continue;
      }
      const take = Math.min(room, body.length - k);
      for (let j = 0; j < take; j++) cur.push(body[k + j]!);
      k += take;
    }
  });
  flush();
  records.forEach((r, i) => g.record(i === 0 ? 0x00fc : 0x003c, r));
  g.record(0x00ff, fields([["u16", 8], ...buckets.flatMap((b) => [["u32", b.ib], ["u16", b.cb], ["u16", 0]] as ["u32" | "u16", number][])]));
}
