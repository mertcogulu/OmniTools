/**
 * Compound File Binary format (MS-CFB, "OLE2"), the container of Excel 97–2003 workbooks and
 * other legacy Office files: reading streams by path and writing a file of root-level streams.
 * Own code, unit-tested; every sector chain is bounds- and loop-checked.
 */
import { ToolError } from "@/lib/validation/errors";

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREESECT = 0xffffffff;
const ENDOFCHAIN = 0xfffffffe;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const NOSTREAM = 0xffffffff;

export const isCfb = (data: Uint8Array) => data.length >= 512 && SIGNATURE.every((b, i) => data[i] === b);

export interface CfbEntry {
  /** Path from the root, "/"-separated ("Workbook", "Storage/Stream"). */
  path: string;
  /** 1 storage, 2 stream. */
  type: number;
  size: number;
}

export interface CfbFile {
  entries: CfbEntry[];
  /** The stream at `path` (case-insensitive, as in the format), or null. */
  read: (path: string) => Uint8Array | null;
}

export function readCfb(data: Uint8Array): CfbFile {
  if (!isCfb(data)) throw new ToolError("wrong_format", { detail: "not a compound file" });
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u32 = (o: number) => view.getUint32(o, true);
  const shift = view.getUint16(0x1e, true);
  const miniShift = view.getUint16(0x20, true);
  if ((shift !== 9 && shift !== 12) || miniShift !== 6) throw new ToolError("corrupt", { detail: "sector size" });
  const size = 1 << shift;
  const perSector = size / 4;
  const sectors = Math.floor((data.length - size) / size) + (data.length % size ? 1 : 0);
  const sectorAt = (n: number) => {
    if (n >= sectors) throw new ToolError("corrupt", { detail: `sector ${n} out of range` });
    const start = (n + 1) * size;
    return data.subarray(start, Math.min(data.length, start + size));
  };
  const word = (n: number, i: number) => {
    const s = sectorAt(n);
    return i * 4 + 4 <= s.length ? new DataView(s.buffer, s.byteOffset, s.byteLength).getUint32(i * 4, true) : FREESECT;
  };
  // DIFAT: 109 entries in the header, then a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = u32(0x4c + i * 4);
    if (s < DIFSECT) fatSectors.push(s);
  }
  let difat = u32(0x44);
  for (let guard = 0; difat < DIFSECT; guard++) {
    if (guard > sectors) throw new ToolError("corrupt", { detail: "DIFAT loop" });
    for (let i = 0; i < perSector - 1; i++) {
      const s = word(difat, i);
      if (s < DIFSECT) fatSectors.push(s);
    }
    difat = word(difat, perSector - 1);
  }
  const fat = new Uint32Array(fatSectors.length * perSector);
  fatSectors.forEach((s, k) => {
    const bytes = sectorAt(s);
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < perSector && i * 4 + 4 <= bytes.length; i++) fat[k * perSector + i] = v.getUint32(i * 4, true);
  });
  const chain = (start: number, table: Uint32Array, limit: number) => {
    const out: number[] = [];
    for (let s = start; s < DIFSECT; s = table[s] ?? ENDOFCHAIN) {
      if (out.length > limit || s >= table.length || s >= limit) throw new ToolError("corrupt", { detail: "sector chain" });
      out.push(s);
    }
    return out;
  };
  const readChain = (start: number, length: number) => {
    const list = chain(start, fat, sectors);
    const out = new Uint8Array(Math.min(length, list.length * size));
    let at = 0;
    for (const s of list) {
      if (at >= out.length) break;
      const part = sectorAt(s).subarray(0, out.length - at);
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
  // Directory entries: 128 bytes each.
  const dir = readChain(u32(0x30), sectors * size);
  const count = Math.floor(dir.length / 128);
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  type Raw = { name: string; type: number; left: number; right: number; child: number; start: number; size: number };
  const raw: Raw[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * 128;
    const nameLen = Math.min(64, dv.getUint16(o + 0x40, true));
    let name = "";
    for (let k = 0; k + 2 < nameLen; k += 2) name += String.fromCharCode(dv.getUint16(o + k, true));
    const lo = dv.getUint32(o + 0x78, true);
    const hi = shift === 12 ? dv.getUint32(o + 0x7c, true) : 0;
    raw.push({ name, type: dir[o + 0x42]!, left: dv.getUint32(o + 0x44, true), right: dv.getUint32(o + 0x48, true), child: dv.getUint32(o + 0x4c, true), start: dv.getUint32(o + 0x74, true), size: hi ? Number.MAX_SAFE_INTEGER : lo });
  }
  const root = raw[0];
  if (!root || root.type !== 5) throw new ToolError("corrupt", { detail: "no root entry" });
  const cutoff = u32(0x38) || 4096;
  let mini: { stream: Uint8Array; fat: Uint32Array } | null = null;
  const miniData = () => {
    if (!mini) {
      const stream = readChain(root.start, root.size);
      const mf = readChain(u32(0x3c), u32(0x40) * size);
      const table = new Uint32Array(Math.floor(mf.length / 4));
      const v = new DataView(mf.buffer, mf.byteOffset, mf.byteLength);
      for (let i = 0; i < table.length; i++) table[i] = v.getUint32(i * 4, true);
      mini = { stream, fat: table };
    }
    return mini;
  };
  // Walk the red-black trees of each storage; a visited set stops loops.
  const entries: (CfbEntry & { index: number })[] = [];
  const seen = new Set<number>();
  const walk = (i: number, prefix: string) => {
    if (i === NOSTREAM || i >= raw.length || seen.has(i)) return;
    seen.add(i);
    const e = raw[i]!;
    walk(e.left, prefix);
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.type === 1 || e.type === 2) entries.push({ path, type: e.type, size: e.size, index: i });
    if (e.type === 1) walk(e.child, path);
    walk(e.right, prefix);
  };
  walk(root.child, "");
  const read = (path: string) => {
    const e = entries.find((x) => x.type === 2 && x.path.toLowerCase() === path.toLowerCase());
    if (!e) return null;
    const r = raw[e.index]!;
    if (r.size > data.length * 2 + 1024) throw new ToolError("corrupt", { detail: "stream size" });
    if (r.size >= cutoff) return readChain(r.start, r.size);
    const m = miniData();
    const list = chain(r.start, m.fat, Math.floor(m.stream.length / 64) + 1);
    const out = new Uint8Array(r.size);
    let at = 0;
    for (const s of list) {
      if (at >= out.length) break;
      const part = m.stream.subarray(s * 64, s * 64 + Math.min(64, out.length - at));
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
  return { entries: entries.map(({ path, type, size: sz }) => ({ path, type, size: sz })), read };
}

/** CFB name order: shorter names first, then by upper-cased UTF-16 code units. */
function compareNames(a: string, b: string) {
  if (a.length !== b.length) return a.length - b.length;
  const ua = a.toUpperCase();
  const ub = b.toUpperCase();
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

/** A version 3 compound file (512-byte sectors) holding the given streams at the root. */
export function writeCfb(streams: { name: string; data: Uint8Array }[]): Uint8Array {
  const SIZE = 512;
  const PER = SIZE / 4;
  const CUTOFF = 4096;
  const small = streams.filter((s) => s.data.length < CUTOFF);
  const big = streams.filter((s) => s.data.length >= CUTOFF);
  // Mini stream: small streams in 64-byte mini sectors.
  const miniStarts = new Map<string, number>();
  const miniFat: number[] = [];
  for (const s of small) {
    const n = Math.ceil(s.data.length / 64);
    if (!n) continue;
    miniStarts.set(s.name, miniFat.length);
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? ENDOFCHAIN : miniFat.length + 1);
  }
  const miniBytes = miniFat.length * 64;
  const dirSectors = Math.ceil(((streams.length + 1) * 128) / SIZE);
  const miniFatSectors = Math.ceil((miniFat.length * 4) / SIZE);
  const miniStreamSectors = Math.ceil(miniBytes / SIZE);
  const bigSectors = big.map((s) => Math.ceil(s.data.length / SIZE));
  const dataSectors = dirSectors + miniFatSectors + miniStreamSectors + bigSectors.reduce((a, b) => a + b, 0);
  let fatCount = 1;
  let difatCount = 0;
  for (;;) {
    difatCount = fatCount > 109 ? Math.ceil((fatCount - 109) / (PER - 1)) : 0;
    if (fatCount * PER >= dataSectors + fatCount + difatCount) break;
    fatCount++;
  }
  const total = fatCount + difatCount + dataSectors;
  const fat = new Uint32Array(fatCount * PER).fill(FREESECT);
  let next = 0;
  const fatAt: number[] = [];
  for (let i = 0; i < fatCount; i++) {
    fat[next] = FATSECT;
    fatAt.push(next++);
  }
  const difatAt: number[] = [];
  for (let i = 0; i < difatCount; i++) {
    fat[next] = DIFSECT;
    difatAt.push(next++);
  }
  const run = (n: number) => {
    if (!n) return ENDOFCHAIN;
    const start = next;
    for (let i = 0; i < n; i++) fat[next + i] = i === n - 1 ? ENDOFCHAIN : next + i + 1;
    next += n;
    return start;
  };
  const dirStart = run(dirSectors);
  const miniFatStart = run(miniFatSectors);
  const miniStreamStart = run(miniStreamSectors);
  const bigStarts = bigSectors.map((n) => run(n));
  const out = new Uint8Array((total + 1) * SIZE);
  const v = new DataView(out.buffer);
  out.set(SIGNATURE, 0);
  v.setUint16(0x18, 0x3e, true);
  v.setUint16(0x1a, 3, true);
  v.setUint16(0x1c, 0xfffe, true);
  v.setUint16(0x1e, 9, true);
  v.setUint16(0x20, 6, true);
  v.setUint32(0x2c, fatCount, true);
  v.setUint32(0x30, dirStart, true);
  v.setUint32(0x38, CUTOFF, true);
  v.setUint32(0x3c, miniFatSectors ? miniFatStart : ENDOFCHAIN, true);
  v.setUint32(0x40, miniFatSectors, true);
  v.setUint32(0x44, difatCount ? difatAt[0]! : ENDOFCHAIN, true);
  v.setUint32(0x48, difatCount, true);
  for (let i = 0; i < 109; i++) v.setUint32(0x4c + i * 4, fatAt[i] ?? FREESECT, true);
  const sector = (n: number) => (n + 1) * SIZE;
  // DIFAT sectors list the FAT sectors past the first 109.
  difatAt.forEach((s, k) => {
    for (let i = 0; i < PER - 1; i++) v.setUint32(sector(s) + i * 4, fatAt[109 + k * (PER - 1) + i] ?? FREESECT, true);
    v.setUint32(sector(s) + (PER - 1) * 4, difatAt[k + 1] ?? ENDOFCHAIN, true);
  });
  fatAt.forEach((s, k) => {
    for (let i = 0; i < PER; i++) v.setUint32(sector(s) + i * 4, fat[k * PER + i]!, true);
  });
  // Directory: root, then the streams as a balanced binary tree in name order (all black).
  const order = streams.map((s, i) => ({ s, id: i + 1 })).sort((a, b) => compareNames(a.s.name, b.s.name));
  const links = new Map<number, { left: number; right: number }>();
  const build = (lo: number, hi: number): number => {
    if (lo > hi) return NOSTREAM;
    const mid = (lo + hi) >> 1;
    links.set(order[mid]!.id, { left: build(lo, mid - 1), right: build(mid + 1, hi) });
    return order[mid]!.id;
  };
  const top = build(0, order.length - 1);
  const entry = (i: number, name: string, type: number, left: number, right: number, child: number, start: number, size: number) => {
    const o = sector(dirStart) + i * 128;
    const units = name.slice(0, 31);
    for (let k = 0; k < units.length; k++) v.setUint16(o + k * 2, units.charCodeAt(k), true);
    v.setUint16(o + 0x40, units.length ? (units.length + 1) * 2 : 0, true);
    out[o + 0x42] = type;
    out[o + 0x43] = 1;
    v.setUint32(o + 0x44, left, true);
    v.setUint32(o + 0x48, right, true);
    v.setUint32(o + 0x4c, child, true);
    v.setUint32(o + 0x74, start, true);
    v.setUint32(o + 0x78, size, true);
  };
  for (let i = 0; i < dirSectors * 4; i++) entry(i, "", 0, NOSTREAM, NOSTREAM, NOSTREAM, 0, 0);
  entry(0, "Root Entry", 5, NOSTREAM, NOSTREAM, top, miniBytes ? miniStreamStart : ENDOFCHAIN, miniBytes);
  streams.forEach((s, i) => {
    const l = links.get(i + 1)!;
    const isBig = s.data.length >= CUTOFF;
    const start = isBig ? bigStarts[big.indexOf(s)]! : (miniStarts.get(s.name) ?? ENDOFCHAIN);
    entry(i + 1, s.name, 2, l.left, l.right, NOSTREAM, start, s.data.length);
  });
  miniFat.forEach((x, i) => v.setUint32(sector(miniFatStart) + i * 4, x, true));
  for (let i = miniFat.length; i < miniFatSectors * PER; i++) v.setUint32(sector(miniFatStart) + i * 4, FREESECT, true);
  // Mini sectors are contiguous inside the mini stream's run of sectors.
  for (const s of small) {
    const at = miniStarts.get(s.name);
    if (at !== undefined) out.set(s.data, sector(miniStreamStart) + at * 64);
  }
  big.forEach((s, i) => out.set(s.data, sector(bigStarts[i]!)));
  return out;
}
