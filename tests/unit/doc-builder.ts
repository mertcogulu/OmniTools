import { writeCfb } from "../../tools/office/cfb";

/* A small Word 97 file writer for the tests, following MS-DOC: FIB, piece table, formatted disk
   pages for character and paragraph properties, style sheet, lists, pictures and summary. */

export type Bytes = number[];
export const le16 = (v: number) => [v & 255, (v >> 8) & 255];
export const le32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
export const sp = (id: number, ...operand: number[]) => [...le16(id), ...operand];
export const utf16le = (s: string) => Array.from(s).flatMap((c) => le16(c.charCodeAt(0)));
const CP1252_BACK = new Map(Array.from(new TextDecoder("windows-1252").decode(new Uint8Array(256).map((_, i) => i))).map((c, i) => [c, i]));

export const BOLD = sp(0x0835, 1);
export const ITALIC = sp(0x0836, 1);
export const IN_TABLE = [...sp(0x2416, 1), ...sp(0x6649, ...le32(1))];
export const depth = (n: number) => [...sp(0x2416, 1), ...sp(0x6649, ...le32(n))];

export interface TP {
  runs: (string | [string, Bytes])[];
  mark?: number;
  istd?: number;
  papx?: Bytes;
}
interface TS {
  sti: number;
  stk: 1 | 2;
  base?: number;
  name: string;
  papx?: Bytes;
  chpx?: Bytes;
}
export interface TDoc {
  paras: TP[];
  /** Piece boundaries (CPs) and whether each piece is 8-bit; pieces are stored last first. */
  pieces?: { from: number; compressed: boolean }[];
  styles?: (TS | null)[];
  lists?: { lsid: number; simple?: boolean; nfcs: number[] }[];
  lfos?: number[];
  data?: Bytes;
  /** Extra bytes at the end of the document stream (for pictures stored there), and its offset. */
  tail?: (at: number) => Bytes;
  spa?: { cp: number; spid: number }[];
  dgg?: (tailAt: number) => Bytes;
  nFib?: number;
  flags?: number;
  /** Point the pieces past the end of the document stream. */
  badPieces?: boolean;
  title?: string;
  extraStreams?: { name: string; data: Uint8Array }[];
}

const DEFAULT_STYLES: (TS | null)[] = [
  { sti: 0, stk: 1, name: "Normal" },
  { sti: 1, stk: 1, base: 0, name: "heading 1", papx: sp(0x2640, 0), chpx: BOLD },
  { sti: 2, stk: 1, base: 0, name: "heading 2", papx: sp(0x2640, 1), chpx: BOLD },
  null,
  null,
  null,
  null,
  null,
  null,
  null,
  { sti: 65, stk: 2, name: "Default Paragraph Font" },
  { sti: 0xffe, stk: 1, base: 0, name: "Quote", chpx: ITALIC },
  { sti: 0xffe, stk: 2, base: 10, name: "Strong", chpx: BOLD },
  { sti: 0xffe, stk: 1, base: 1, name: "Chapter" },
];

function styleSheet(styles: (TS | null)[]): Bytes {
  const out = [...le16(18), ...le16(styles.length), ...le16(10), ...le16(1), ...le16(0x5b), ...le16(15), ...le16(0), 0, 0, 0, 0, 0, 0];
  for (const s of styles) {
    if (!s) {
      out.push(...le16(0));
      continue;
    }
    const std = [...le16(s.sti), ...le16(s.stk | ((s.base ?? 0xfff) << 4)), ...le16((s.stk === 1 ? 2 : 1) | (0 << 4)), ...le16(0), ...le16(0)];
    std.push(...le16(s.name.length), ...utf16le(s.name), 0, 0);
    const upx = (g: Bytes) => {
      if (std.length & 1) std.push(0);
      std.push(...le16(g.length), ...g);
    };
    if (s.stk === 1) upx([...le16(0), ...(s.papx ?? [])]);
    upx(s.chpx ?? []);
    if (std.length & 1) std.push(0);
    out.push(...le16(std.length), ...std);
  }
  return out;
}

interface FkpRun {
  start: number;
  end: number;
  g: Bytes;
  istd?: number;
}
/** Formatted disk pages (10 runs each) for runs in stream order; gaps get empty runs. */
function fkpPages(runs: FkpRun[], para: boolean): { pages: Uint8Array[]; fcs: number[] } {
  const filled: FkpRun[] = [];
  for (const r of runs.sort((a, b) => a.start - b.start)) {
    const last = filled[filled.length - 1];
    if (last && last.end < r.start) filled.push({ start: last.end, end: r.start, g: [], istd: 0 });
    filled.push(r);
  }
  const pages: Uint8Array[] = [];
  const fcs: number[] = [];
  for (let k = 0; k < filled.length; k += 10) {
    const chunk = filled.slice(k, k + 10);
    const page = new Uint8Array(512);
    const crun = chunk.length;
    page.set(chunk.flatMap((r) => le32(r.start)).concat(le32(chunk[crun - 1].end)), 0);
    let free = 510;
    chunk.forEach((r, i) => {
      let body: Bytes;
      if (para) {
        const grp = [...le16(r.istd ?? 0), ...r.g];
        body = grp.length & 1 ? [(grp.length + 1) / 2, ...grp] : [0, grp.length / 2, ...grp];
      } else body = r.g.length ? [r.g.length, ...r.g] : [];
      if (body.length) {
        free -= body.length;
        free &= ~1;
        page.set(body, free);
      }
      page[(crun + 1) * 4 + i * (para ? 13 : 1)] = body.length ? free / 2 : 0;
    });
    page[511] = crun;
    pages.push(page);
    fcs.push(chunk[0].start);
  }
  fcs.push(filled[filled.length - 1].end);
  return { pages, fcs };
}

export function buildDoc(d: TDoc): Uint8Array {
  // Characters, with the character properties and the paragraph each belongs to.
  const chars: { code: number; chpx: Bytes; para: number }[] = [];
  d.paras.forEach((p, i) => {
    for (const r of p.runs) {
      const [text, chpx] = typeof r === "string" ? [r, []] : r;
      for (const c of text) chars.push({ code: c.charCodeAt(0), chpx, para: i });
    }
    chars.push({ code: p.mark ?? 0x0d, chpx: [], para: i });
  });
  const n = chars.length;
  const pieces = (d.pieces ?? [{ from: 0, compressed: false }]).map((p, k, all) => ({ ...p, to: all[k + 1]?.from ?? n, fc: 0 }));
  // Stored last piece first, from offset 1024.
  let at = 1024;
  const text: Bytes = [];
  for (const p of [...pieces].reverse()) {
    p.fc = at;
    for (let c = p.from; c < p.to; c++) {
      const ch = String.fromCharCode(chars[c].code);
      const bytes = p.compressed ? [CP1252_BACK.get(ch) ?? chars[c].code] : le16(chars[c].code);
      text.push(...bytes);
      at += bytes.length;
    }
  }
  const fcOf = (cp: number) => {
    const p = pieces.find((x) => cp >= x.from && cp < x.to)!;
    return p.fc + (cp - p.from) * (p.compressed ? 1 : 2);
  };
  const width = (cp: number) => (pieces.find((x) => cp >= x.from && cp < x.to)!.compressed ? 1 : 2);
  const chpxRuns: FkpRun[] = [];
  const papxRuns: FkpRun[] = [];
  for (let c = 0; c < n; c++) {
    const fc = fcOf(c);
    const end = fc + width(c);
    const lastC = chpxRuns[chpxRuns.length - 1];
    if (lastC && lastC.end === fc && JSON.stringify(lastC.g) === JSON.stringify(chars[c].chpx)) lastC.end = end;
    else chpxRuns.push({ start: fc, end, g: chars[c].chpx });
    const p = d.paras[chars[c].para];
    const lastP = papxRuns[papxRuns.length - 1];
    if (lastP && lastP.end === fc && (lastP as FkpRun & { para: number }).para === chars[c].para) lastP.end = end;
    else papxRuns.push(Object.assign({ start: fc, end, g: p.papx ?? [], istd: p.istd ?? 0 }, { para: chars[c].para }));
  }
  const textEnd = 1024 + text.length;
  const pageStart = Math.ceil(textEnd / 512) * 512;
  const ch = fkpPages(chpxRuns, false);
  const pa = fkpPages(papxRuns, true);
  const tailAt = pageStart + (ch.pages.length + pa.pages.length) * 512;
  const tail = d.tail ? d.tail(tailAt) : [];

  // Table stream.
  const table: Bytes = [];
  const pairs = new Map<number, [number, number]>();
  const put = (k: number, bytes: Bytes) => {
    pairs.set(k, [table.length, bytes.length]);
    table.push(...bytes);
  };
  put(1, styleSheet(d.styles ?? DEFAULT_STYLES));
  const bte = (fcs: number[], first: number, count: number) => [...fcs.flatMap(le32), ...Array.from({ length: count }, (_, k) => le32(first + k)).flat()];
  put(12, bte(ch.fcs, pageStart / 512, ch.pages.length));
  put(13, bte(pa.fcs, pageStart / 512 + ch.pages.length, pa.pages.length));
  const cps = [...pieces.map((p) => p.from), n];
  const pcds = pieces.flatMap((p) => [0, 0, ...le32(d.badPieces ? 0x3fffff00 : p.compressed ? (p.fc * 2) | 0x40000000 : p.fc), 0, 0]);
  put(33, [2, ...le32(cps.length * 4 + pcds.length), ...cps.flatMap(le32), ...pcds]);
  if (d.spa) put(40, [...d.spa.map((s) => s.cp).flatMap(le32), ...le32(n + 1), ...d.spa.flatMap((s) => [...le32(s.spid), ...new Array(22).fill(0)])]);
  if (d.dgg) put(50, d.dgg(tailAt));
  if (d.lists) {
    const lst: Bytes = [...le16(d.lists.length)];
    for (const l of d.lists) lst.push(...le32(l.lsid), ...le32(0), ...new Array(18).fill(0xff), l.simple ? 1 : 0, 0);
    for (const l of d.lists)
      for (const nfc of l.nfcs) {
        const papx = sp(0x840f, ...le16(720));
        const lvlf = [...le32(1), nfc, 0, ...new Array(9).fill(0), 0, ...le32(0), ...le32(0), 0, papx.length, 0, 0];
        lst.push(...lvlf, ...papx, ...le16(2), ...utf16le("\u0000."));
      }
    put(73, lst);
    put(74, [...le32(d.lfos!.length), ...d.lfos!.flatMap((lsid) => [...le32(lsid), ...new Array(12).fill(0)]), ...d.lfos!.flatMap(() => le32(0xffffffff))]);
  }

  // FIB.
  const fib = new Uint8Array(898 + 2);
  fib.set([...le16(0xa5ec), ...le16(d.nFib ?? 0xc1), ...le16(0), ...le16(0x409), ...le16(0), ...le16(d.flags ?? 0x1200), ...le16(0xbf)], 0);
  fib.set(le16(14), 32);
  fib.set(le16(22), 62);
  fib.set(le32(textEnd), 64);
  fib.set(le32(n), 64 + 12);
  fib.set(le16(93), 152);
  for (const [k, [fc, lcb]] of pairs) fib.set([...le32(fc), ...le32(lcb)], 154 + k * 8);
  const wd = new Uint8Array(tailAt + tail.length);
  wd.set(fib, 0);
  wd.set(text, 1024);
  [...ch.pages, ...pa.pages].forEach((page, k) => wd.set(page, pageStart + k * 512));
  wd.set(tail, tailAt);

  const streams: { name: string; data: Uint8Array }[] = [
    { name: "WordDocument", data: wd },
    { name: "1Table", data: new Uint8Array(table) },
  ];
  if (d.data) streams.push({ name: "Data", data: new Uint8Array(d.data) });
  if (d.title !== undefined) {
    const title = [...new TextEncoder().encode(d.title), 0];
    const section = [...le32(0), ...le32(2), ...le32(1), ...le32(24), ...le32(2), ...le32(32), ...le32(2), ...le16(65001), 0, 0, ...le32(0x1e), ...le32(title.length), ...title];
    section.splice(0, 4, ...le32(section.length));
    const fmtid = [0xe0, 0x85, 0x9f, 0xf2, 0xf9, 0x4f, 0x68, 0x10, 0xab, 0x91, 0x08, 0x00, 0x2b, 0x27, 0xb3, 0xd9];
    streams.push({ name: "\u0005SummaryInformation", data: new Uint8Array([...le16(0xfffe), ...le16(0), ...le32(0x20006), ...new Array(16).fill(0), ...le32(1), ...fmtid, ...le32(48), ...section]) });
  }
  streams.push(...(d.extraStreams ?? []));
  return writeCfb(streams);
}
