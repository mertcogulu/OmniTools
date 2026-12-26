/**
 * Writes an AVIF file (HEIF image file format with AV1 items, ISO/IEC 23008-12 and the AV1 Image
 * File Format): one primary colour item and, for images with transparency, an alpha item that
 * refers to it as its auxiliary image. Colour is described by an nclx 'colr' property.
 */

export interface AvifItem {
  /** AV1 OBUs of one key frame (no temporal delimiter). */
  data: Uint8Array;
  /** av1C configuration record. */
  config: Uint8Array;
}

export interface AvifImage {
  width: number;
  height: number;
  color: AvifItem;
  alpha?: AvifItem;
  /** nclx colour description of the colour item. */
  nclx: { primaries: number; transfer: number; matrix: number; fullRange: boolean };
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const u16 = (v: number) => [(v >> 8) & 0xff, v & 0xff];
const u32 = (v: number) => [(v >>> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];

function box(type: string, ...parts: (number[] | Uint8Array)[]): number[] {
  const body: number[] = [];
  for (const p of parts) for (const b of p) body.push(b);
  return [...u32(8 + body.length), ...ascii(type), ...body];
}
const fullBox = (type: string, version: number, flags: number, ...parts: (number[] | Uint8Array)[]) => box(type, [version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff], ...parts);

const ALPHA_URN = "urn:mpeg:mpegB:cicp:systems:auxiliary:alpha";

export function writeAvif(img: AvifImage): Uint8Array {
  const items = img.alpha ? [img.color, img.alpha] : [img.color];
  const ftyp = box("ftyp", ascii("avif"), u32(0), ascii("avif"), ascii("mif1"), ascii("miaf"));
  const hdlr = fullBox("hdlr", 0, 0, u32(0), ascii("pict"), u32(0), u32(0), u32(0), [0]);
  const pitm = fullBox("pitm", 0, 0, u16(1));
  const iinf = fullBox("iinf", 0, 0, u16(items.length), ...items.map((_, i) => fullBox("infe", 2, 0, u16(i + 1), u16(0), ascii("av01"), [0])));
  const iref = img.alpha ? fullBox("iref", 0, 0, box("auxl", u16(2), u16(1), u16(1))) : [];
  // Properties: 1 ispe, 2 pixi (3 channels), 3 av1C colour, 4 colr, then for alpha 5 pixi (1 channel), 6 av1C alpha, 7 auxC.
  const n = img.nclx;
  const props = [
    fullBox("ispe", 0, 0, u32(img.width), u32(img.height)),
    fullBox("pixi", 0, 0, [3, 8, 8, 8]),
    box("av1C", img.color.config),
    box("colr", ascii("nclx"), u16(n.primaries), u16(n.transfer), u16(n.matrix), [n.fullRange ? 0x80 : 0]),
  ];
  if (img.alpha) props.push(fullBox("pixi", 0, 0, [1, 8]), box("av1C", img.alpha.config), fullBox("auxC", 0, 0, ascii(ALPHA_URN), [0]));
  const ipco = box("ipco", ...props);
  const assoc = (id: number, list: [number, boolean][]) => [...u16(id), list.length, ...list.map(([index, essential]) => (essential ? 0x80 : 0) | index)];
  const ipma = fullBox(
    "ipma",
    0,
    0,
    u32(items.length),
    assoc(1, [
      [1, false],
      [2, false],
      [3, true],
      [4, false],
    ]),
    img.alpha
      ? assoc(2, [
          [1, false],
          [5, false],
          [6, true],
          [7, true],
        ])
      : [],
  );
  const iprp = box("iprp", ipco, ipma);
  // The item locations point into mdat, which follows meta: their offsets depend on meta's size,
  // which does not depend on them (32-bit fields).
  const iloc = (offsets: number[]) => fullBox("iloc", 0, 0, [0x44, 0x00], u16(items.length), ...items.map((it, i) => [...u16(i + 1), ...u16(0), ...u16(1), ...u32(offsets[i]!), ...u32(it.data.length)]));
  const meta = (offsets: number[]) => fullBox("meta", 0, 0, hdlr, pitm, iloc(offsets), iinf, iref, iprp);
  const metaSize = meta(items.map(() => 0)).length;
  const mdatStart = ftyp.length + metaSize + 8;
  const offsets: number[] = [];
  let at = mdatStart;
  for (const it of items) {
    offsets.push(at);
    at += it.data.length;
  }
  const head = [...ftyp, ...meta(offsets)];
  const mdatSize = 8 + items.reduce((s, it) => s + it.data.length, 0);
  const out = new Uint8Array(head.length + mdatSize);
  out.set(head, 0);
  out.set([...u32(mdatSize), ...ascii("mdat")], head.length);
  let p = head.length + 8;
  for (const it of items) {
    out.set(it.data, p);
    p += it.data.length;
  }
  return out;
}
