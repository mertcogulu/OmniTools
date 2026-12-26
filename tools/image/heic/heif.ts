/**
 * Reads the structure of a HEIF image file (ISO/IEC 23008-12) as phones and cameras write it:
 * the primary item, coded as one HEVC picture or as a 'grid' of HEVC tiles, its properties
 * (size, HEVC configuration, rotation, mirroring, clean aperture, colour) and an alpha item.
 * Pixels are decoded elsewhere; this module only finds the bytes and the layout.
 */

export interface HeifBox {
  type: string;
  /** Offset of the box's payload in the file. */
  start: number;
  payload: Uint8Array;
}

export type HeifTransform = { kind: "irot"; turns: number } | { kind: "imir"; axis: number } | { kind: "clap"; width: number; height: number; x: number; y: number };

export interface HeifPicture {
  /** HEVC tiles in row-major order (one for a plain picture). */
  tiles: Uint8Array[];
  rows: number;
  columns: number;
  /** Size of each tile and of the assembled picture before transforms. */
  tileWidth: number;
  tileHeight: number;
  width: number;
  height: number;
  /** hvcC payload shared by the tiles. */
  hvcC: Uint8Array;
}

export interface HeifImage {
  color: HeifPicture;
  alpha?: HeifPicture;
  /** In the order they apply. */
  transforms: HeifTransform[];
  nclx?: { primaries: number; transfer: number; matrix: number; fullRange: boolean };
  /** ICC profile of the colour, when the file gives one. */
  icc?: Uint8Array;
  /** Size after the transforms. */
  width: number;
  height: number;
}

export class HeifError extends Error {
  constructor(
    readonly reason: "not_heif" | "damaged" | "unsupported",
    detail: string,
  ) {
    super(detail);
  }
}

const ascii = (b: Uint8Array, at: number, n = 4) => String.fromCharCode(...b.subarray(at, at + n));
const u16 = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!;
const u32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
function uint(b: Uint8Array, at: number, size: number): number {
  let v = 0;
  for (let i = 0; i < size; i++) v = v * 256 + b[at + i]!;
  return v;
}

export function boxes(b: Uint8Array, base = 0): HeifBox[] {
  const out: HeifBox[] = [];
  for (let p = 0; p + 8 <= b.length; ) {
    let size = u32(b, p);
    let header = 8;
    if (size === 1) {
      if (p + 16 > b.length) break;
      size = uint(b, p + 8, 8);
      header = 16;
    } else if (size === 0) size = b.length - p;
    if (size < header || p + size > b.length) throw new HeifError("damaged", `box at ${base + p}`);
    out.push({ type: ascii(b, p + 4), start: base + p + header, payload: b.subarray(p + header, p + size) });
    p += size;
  }
  return out;
}

interface Item {
  id: number;
  type: string;
  extents: { offset: number; length: number }[];
  method: number;
  props: { box: HeifBox; essential: boolean }[];
}

const isHeifBrand = (x: string) => /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(x);

/** Whether the bytes start with a HEIF 'ftyp' that is not AVIF. */
export function isHeif(b: Uint8Array): boolean {
  if (b.length < 16 || ascii(b, 4) !== "ftyp") return false;
  const size = Math.min(u32(b, 0), b.length);
  const brands = [ascii(b, 8)];
  for (let p = 16; p + 4 <= size; p += 4) brands.push(ascii(b, p));
  if (brands.some((x) => x === "avif" || x === "avis")) return false;
  return brands.some(isHeifBrand);
}

export function readHeif(file: Uint8Array): HeifImage {
  if (!isHeif(file)) throw new HeifError("not_heif", "no HEIF brand");
  const top = boxes(file);
  const meta = top.find((x) => x.type === "meta");
  if (!meta) throw new HeifError("damaged", "no meta box");
  const kids = boxes(meta.payload.subarray(4), meta.start + 4);
  const get = (type: string) => kids.find((x) => x.type === type);
  const pitm = get("pitm");
  const iinf = get("iinf");
  const iloc = get("iloc");
  if (!pitm || !iinf || !iloc) throw new HeifError("damaged", "missing pitm, iinf or iloc");
  const primaryId = pitm.payload[0] === 0 ? u16(pitm.payload, 4) : u32(pitm.payload, 4);

  // Items.
  const items = new Map<number, Item>();
  {
    const p = iinf.payload;
    const version = p[0]!;
    const entries = boxes(p.subarray(version === 0 ? 6 : 8), iinf.start + (version === 0 ? 6 : 8));
    for (const e of entries) {
      if (e.type !== "infe") continue;
      const v = e.payload[0]!;
      if (v < 2) continue;
      const id = v === 2 ? u16(e.payload, 4) : u32(e.payload, 4);
      const at = v === 2 ? 8 : 10;
      items.set(id, { id, type: ascii(e.payload, at), extents: [], method: 0, props: [] });
    }
  }
  // Locations.
  {
    const p = iloc.payload;
    const version = p[0]!;
    const offsetSize = p[4]! >> 4;
    const lengthSize = p[4]! & 15;
    const baseSize = p[5]! >> 4;
    const indexSize = version === 1 || version === 2 ? p[5]! & 15 : 0;
    let at = 6;
    const count = version < 2 ? u16(p, at) : u32(p, at);
    at += version < 2 ? 2 : 4;
    for (let i = 0; i < count; i++) {
      const id = version < 2 ? u16(p, at) : u32(p, at);
      at += version < 2 ? 2 : 4;
      let method = 0;
      if (version === 1 || version === 2) {
        method = u16(p, at) & 15;
        at += 2;
      }
      at += 2; // data_reference_index
      const base = uint(p, at, baseSize);
      at += baseSize;
      const extents = u16(p, at);
      at += 2;
      const list: { offset: number; length: number }[] = [];
      for (let k = 0; k < extents; k++) {
        at += indexSize;
        const offset = uint(p, at, offsetSize);
        at += offsetSize;
        const length = uint(p, at, lengthSize);
        at += lengthSize;
        list.push({ offset: base + offset, length });
      }
      const item = items.get(id);
      if (item) {
        item.extents = list;
        item.method = method;
      }
    }
  }
  // Properties.
  const iprp = get("iprp");
  if (iprp) {
    const parts = boxes(iprp.payload, iprp.start);
    const ipco = parts.find((x) => x.type === "ipco");
    const props = ipco ? boxes(ipco.payload, ipco.start) : [];
    for (const ipma of parts.filter((x) => x.type === "ipma")) {
      const p = ipma.payload;
      const version = p[0]!;
      const wide = (p[3]! & 1) === 1;
      let at = 8;
      const count = u32(p, 4);
      for (let i = 0; i < count; i++) {
        const id = version < 1 ? u16(p, at) : u32(p, at);
        at += version < 1 ? 2 : 4;
        const n = p[at++]!;
        for (let k = 0; k < n; k++) {
          const raw = wide ? u16(p, at) : p[at]!;
          at += wide ? 2 : 1;
          const essential = wide ? raw >> 15 === 1 : raw >> 7 === 1;
          const index = wide ? raw & 0x7fff : raw & 0x7f;
          const box = props[index - 1];
          if (box && items.has(id)) items.get(id)!.props.push({ box, essential });
        }
      }
    }
  }
  // References.
  const refs: { type: string; from: number; to: number[] }[] = [];
  const iref = get("iref");
  if (iref) {
    const version = iref.payload[0]!;
    for (const r of boxes(iref.payload.subarray(4), iref.start + 4)) {
      const p = r.payload;
      const size = version === 0 ? 2 : 4;
      const from = uint(p, 0, size);
      const n = u16(p, size);
      const to: number[] = [];
      for (let i = 0; i < n; i++) to.push(uint(p, size + 2 + i * size, size));
      refs.push({ type: r.type, from, to });
    }
  }
  const idat = get("idat");

  const dataOf = (item: Item): Uint8Array => {
    const src = item.method === 1 ? idat?.payload : file;
    if (!src || item.method > 1) throw new HeifError("unsupported", `construction method ${item.method}`);
    const total = item.extents.reduce((n, e) => n + e.length, 0);
    if (item.extents.length === 1) {
      const e = item.extents[0]!;
      if (e.offset + e.length > src.length) throw new HeifError("damaged", `item ${item.id} past the end`);
      return src.subarray(e.offset, e.offset + e.length);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const e of item.extents) {
      if (e.offset + e.length > src.length) throw new HeifError("damaged", `item ${item.id} past the end`);
      out.set(src.subarray(e.offset, e.offset + e.length), at);
      at += e.length;
    }
    return out;
  };
  const prop = (item: Item, type: string) => item.props.find((x) => x.box.type === type)?.box;
  const ispe = (item: Item) => {
    const b = prop(item, "ispe");
    return b ? { width: u32(b.payload, 4), height: u32(b.payload, 8) } : null;
  };

  const picture = (item: Item): HeifPicture => {
    if (item.type === "hvc1") {
      const hvcC = prop(item, "hvcC");
      const size = ispe(item);
      if (!hvcC || !size) throw new HeifError("damaged", `item ${item.id} has no hvcC or ispe`);
      return { tiles: [dataOf(item)], rows: 1, columns: 1, tileWidth: size.width, tileHeight: size.height, width: size.width, height: size.height, hvcC: hvcC.payload };
    }
    if (item.type === "grid") {
      const d = dataOf(item);
      const large = (d[1]! & 1) === 1;
      const rows = d[2]! + 1;
      const columns = d[3]! + 1;
      const width = large ? u32(d, 4) : u16(d, 4);
      const height = large ? u32(d, 8) : u16(d, 6);
      const ids = refs.find((r) => r.type === "dimg" && r.from === item.id)?.to ?? [];
      if (ids.length !== rows * columns) throw new HeifError("damaged", `grid has ${ids.length} tiles for ${rows}×${columns}`);
      const tiles = ids.map((id) => items.get(id));
      if (tiles.some((t) => !t || t.type !== "hvc1")) throw new HeifError("unsupported", "grid tiles that aren't HEVC");
      const first = tiles[0]!;
      const hvcC = prop(first, "hvcC");
      const size = ispe(first);
      if (!hvcC || !size) throw new HeifError("damaged", "tile without hvcC or ispe");
      if (size.width * columns < width || size.height * rows < height) throw new HeifError("damaged", "grid larger than its tiles");
      return { tiles: tiles.map((t) => dataOf(t!)), rows, columns, tileWidth: size.width, tileHeight: size.height, width, height, hvcC: hvcC.payload };
    }
    if (item.type === "av01") throw new HeifError("unsupported", "AV1 item");
    throw new HeifError("unsupported", `item type ${item.type}`);
  };

  const primary = items.get(primaryId);
  if (!primary) throw new HeifError("damaged", "primary item missing");
  const color = picture(primary);

  // Alpha: an auxiliary item whose auxC names alpha, referring to the primary.
  let alpha: HeifPicture | undefined;
  for (const r of refs) {
    if (r.type !== "auxl" || !r.to.includes(primaryId)) continue;
    const aux = items.get(r.from);
    const auxC = aux && prop(aux, "auxC");
    if (!aux || !auxC) continue;
    const urn = new TextDecoder().decode(auxC.payload.subarray(4)).split("\0")[0];
    if (urn === "urn:mpeg:hevc:2015:auxid:1" || urn === "urn:mpeg:mpegB:cicp:systems:auxiliary:alpha") {
      try {
        alpha = picture(aux);
      } catch {
        alpha = undefined;
      }
    }
  }

  const transforms: HeifTransform[] = [];
  let nclx: HeifImage["nclx"];
  let icc: Uint8Array | undefined;
  for (const { box, essential } of primary.props) {
    const p = box.payload;
    if (box.type === "irot") transforms.push({ kind: "irot", turns: p[0]! & 3 });
    else if (box.type === "imir") transforms.push({ kind: "imir", axis: p[0]! & 1 });
    else if (box.type === "clap") {
      const frac = (at: number) => {
        const n = u32(p, at) | 0;
        const d = u32(p, at + 4) | 0;
        return d ? n / d : 0;
      };
      transforms.push({ kind: "clap", width: frac(0), height: frac(8), x: frac(16), y: frac(24) });
    } else if (box.type === "colr") {
      const kind = ascii(p, 0);
      if (kind === "nclx") nclx = { primaries: u16(p, 4), transfer: u16(p, 6), matrix: u16(p, 8), fullRange: (p[10]! & 0x80) !== 0 };
      else if (kind === "prof" || kind === "rICC") icc = p.subarray(4);
    } else if (essential && !["hvcC", "ispe", "pixi", "colr", "auxC", "lsel", "a1op"].includes(box.type)) {
      throw new HeifError("unsupported", `essential property ${box.type}`);
    }
  }
  let { width, height } = color;
  for (const t of transforms) {
    if (t.kind === "irot" && t.turns % 2) [width, height] = [height, width];
    if (t.kind === "clap") [width, height] = [Math.max(1, Math.round(t.width)), Math.max(1, Math.round(t.height))];
  }
  return { color, alpha, transforms, nclx, icc, width, height };
}

/** The crop rectangle a 'clap' property keeps from a picture of this size (centre offsets as the spec gives them). */
export function clapRect(t: Extract<HeifTransform, { kind: "clap" }>, width: number, height: number): { x: number; y: number; width: number; height: number } {
  const w = Math.max(1, Math.round(t.width));
  const h = Math.max(1, Math.round(t.height));
  const x = Math.round((width - 1) / 2 + t.x - (w - 1) / 2);
  const y = Math.round((height - 1) / 2 + t.y - (h - 1) / 2);
  return { x: Math.min(Math.max(0, x), width - w), y: Math.min(Math.max(0, y), height - h), width: Math.min(w, width), height: Math.min(h, height) };
}
