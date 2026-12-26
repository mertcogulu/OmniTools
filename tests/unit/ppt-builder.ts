/**
 * A PowerPoint 97–2003 deck (.ppt) written from the [MS-PPT] and [MS-ODRAW] specifications for
 * tests: a document with fonts, a picture store and a hyperlink; a main master with a colour
 * scheme, title and body text styles, a footer bar and a background; and three slides: a title
 * slide whose placeholder text lives in the outline, a slide with a styled text box, a numbered
 * list, a shape with scheme colours and text, a rotated ellipse, a cropped picture, an arrow, a
 * group, a freeform and speaker notes, and a hidden slide with its own background.
 */
import { writeCfb } from "@/tools/office/cfb";
import { RED_PNG } from "./pptx-builder";

type Bytes = Uint8Array;
const cat = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const U8 = (...v: number[]): Bytes => Uint8Array.from(v.map((x) => x & 0xff));
const U16 = (v: number): Bytes => U8(v, v >> 8);
const U32 = (v: number): Bytes => U8(v, v >> 8, v >> 16, v >>> 24);
const utf16 = (s: string): Bytes => cat(...[...s].map((c) => U16(c.charCodeAt(0))));
const latin1 = (s: string): Bytes => U8(...[...s].map((c) => c.charCodeAt(0)));

/** A record: version, instance, type, length, body. */
const rec = (type: number, body: Bytes, instance = 0, ver = 0): Bytes => cat(U16(ver | (instance << 4)), U16(type), U32(body.length), body);
const box = (type: number, children: Bytes[], instance = 0): Bytes => rec(type, cat(...children), instance, 0xf);

// --- Text ------------------------------------------------------------------------------------------
const header = (textType: number) => rec(0x0f9f, U32(textType));
const chars = (text: string) => rec(0x0fa0, utf16(text));
const bytesAtom = (text: string) => rec(0x0fa8, latin1(text));
/** Paragraph run: character count (with its end), indent level, masks and the fields they announce, in order. */
const pf = (count: number, level: number, masks: number, ...fields: Bytes[]) => cat(U32(count), U16(level), U32(masks), ...fields);
const cf = (count: number, masks: number, ...fields: Bytes[]) => cat(U32(count), U32(masks), ...fields);
const styles = (pfs: Bytes[], cfs: Bytes[]) => rec(0x0fa1, cat(...pfs, ...cfs));
/** A colour of the scheme (0–7) or RGB. */
const schemeIndex = (i: number) => U8(0, 0, 0, i);
const rgb = (r: number, g: number, b: number) => U8(r, g, b, 0xfe);

// --- Office Art -------------------------------------------------------------------------------------
type Prop = [number, number, Bytes?];
/** Shape properties: id, value and, for complex ones, their data. */
function fopt(props: Prop[]): Bytes {
  const table = props.map(([id, v, data]) => cat(U16(id | (data ? 0x8000 : 0)), U32(data ? data.length : v)));
  return rec(0xf00b, cat(...table, ...props.flatMap(([, , d]) => (d ? [d] : []))), props.length, 3);
}
const fsp = (type: number, spid: number, flags: number) => rec(0xf00a, cat(U32(spid), U32(flags | 0x800)), type, 2);
/** Anchor on the slide in master units (576 per inch): top, left, right, bottom. */
const anchor = (x: number, y: number, w: number, h: number) => rec(0xf010, cat(U16(y), U16(x), U16(x + w), U16(y + h)));
const childAnchor = (x: number, y: number, w: number, h: number) => rec(0xf00f, cat(U32(x), U32(y), U32(x + w), U32(y + h)));
const placeholder = (type: number, position = 0) => box(0xf011, [rec(0x0bc3, cat(U32(position), U8(type, 0), U16(0)))]);
const textbox = (...children: Bytes[]) => box(0xf00d, children);
const sp = (...children: Bytes[]) => box(0xf004, children);
const FILLED = 0x00100010;
const NOT_FILLED = 0x00100000;
const LINED = 0x00080008;
const NOT_LINED = 0x00080000;
const scheme = (i: number) => 0x08000000 | i;
const colour = (r: number, g: number, b: number) => r | (g << 8) | (b << 16);
const EMU = 12700;

/** A drawing: the group of all shapes, its own shapes, and a background shape. */
function drawing(id: number, shapes: Bytes[], background?: number): Bytes {
  const patriarch = sp(rec(0xf009, cat(U32(0), U32(0), U32(0), U32(0)), 0, 1), fsp(0, id * 1024, 0x005));
  const bg = background === undefined ? [] : [sp(fsp(1, id * 1024 + 1, 0x400 | 0x200), fopt([[0x0181, background], [0x01bf, FILLED], [0x01ff, NOT_LINED]]))];
  return box(0x040c, [box(0xf002, [rec(0xf008, cat(U32(shapes.length + 1), U32(id * 1024 + 50)), id), box(0xf003, [patriarch, ...shapes]), ...bg])]);
}
/** Layout 0 is a title slide (centred title and subtitle), 1 a title and body. */
const slideAtom = (layout: number, master: number, notes: number, flags: number, placeholders = layout === 0 ? [0x0f, 0x10] : master ? [0x0d, 0x0e] : []) =>
  rec(0x03ef, cat(U32(layout), U8(...placeholders, ...new Array<number>(8 - placeholders.length).fill(0)), U32(master), U32(notes), U16(flags), U16(0)), 0, 2);
const colourScheme = (colours: number[]) => rec(0x07f0, cat(...colours.map(U32)), 1);
const persistAtom = (persist: number, slideId: number, texts = 0) => rec(0x03f3, cat(U32(persist), U32(texts ? 0 : 0x4), U32(texts), U32(slideId), U32(0)));

/**
 * `incremental` adds a second save that replaces slide 3 ("Backup, revised"), as PowerPoint's fast
 * save does: a new object, a persist directory for it and a user edit pointing back at the first.
 */
export function buildSamplePpt(o: { encrypted?: boolean; incremental?: boolean } = {}): Uint8Array {
  // The scheme: background, text, shadow, title, fill, accent, hyperlink accent, followed accent.
  const SCHEME = [colour(255, 255, 255), colour(0, 0, 0), colour(128, 128, 128), colour(31, 73, 125), colour(79, 129, 189), colour(192, 80, 77), colour(0, 0, 255), colour(128, 0, 128)];

  // Main master: text styles for titles (44 pt, title colour, centred) and bodies (bullets by level).
  const titleStyle = rec(
    0x0fa3,
    cat(
      U16(1),
      cat(U32(0x0800), U16(1)), // centred
      cat(U32(0x20000 | 0x40000 | 0x10000), U16(0), U16(44), schemeIndex(3)),
    ),
    0,
  );
  const bodyLevel = (size: number, char: string, margin: number) =>
    cat(cat(U32(0x0f | 0x80 | 0x10 | 0x100 | 0x400), U16(0x1), U16(char.charCodeAt(0)), U16(0), U16(margin), U16(margin - 216)), cat(U32(0x20000 | 0x40000 | 0x10000), U16(0), U16(size), schemeIndex(1)));
  const bodyStyle = rec(0x0fa3, cat(U16(3), bodyLevel(32, "•", 216), bodyLevel(28, "–", 576), bodyLevel(24, "•", 936)), 1);
  const masterShapes = [
    // Title and body placeholders: their text is a prompt, never shown.
    sp(fsp(1, 2049, 0x200 | 0x20), anchor(288, 216, 5184, 720), placeholder(1), textbox(header(0), chars("Click to edit Master title style"))),
    sp(fsp(1, 2050, 0x200 | 0x20), anchor(288, 1008, 5184, 2880), placeholder(2, 1), textbox(header(1), chars("Click to edit Master text styles"))),
    // A footer bar drawn on every slide.
    sp(fsp(1, 2051, 0x200), fopt([[0x0181, scheme(4)], [0x01bf, FILLED], [0x01ff, NOT_LINED]]), anchor(0, 4032, 5760, 288)),
  ];
  const emptyStyle = (instance: number) => rec(0x0fa3, instance === 2 || instance === 4 ? cat(U16(1), U32(0), U32(0)) : U16(0), instance);
  const master = box(0x03f8, [slideAtom(1, 0, 0, 0), drawing(2, masterShapes, scheme(0)), colourScheme(SCHEME), titleStyle, bodyStyle, ...[2, 4, 5, 6, 7, 8].map(emptyStyle)]);

  // Slide 1: title and subtitle placeholders whose text is in the slide list.
  const slide1 = box(0x03ee, [
    slideAtom(0, 0x80000000, 0, 0x7),
    drawing(3, [
      sp(fsp(1, 3073, 0x200 | 0x20), anchor(432, 1344, 4896, 864), placeholder(15), textbox(rec(0x0f9e, U32(0)))),
      sp(fsp(1, 3074, 0x200 | 0x20), anchor(864, 2448, 4032, 720), placeholder(16, 1), textbox(rec(0x0f9e, U32(1)))),
    ]),
    colourScheme(SCHEME),
  ]);

  // Slide 2: shapes of every kind.
  const styled = sp(
    fsp(202, 4097, 0x200),
    fopt([[0x0081, 91440], [0x0082, 45720], [0x0083, 91440], [0x0084, 45720], [0x01bf, NOT_FILLED], [0x01ff, NOT_LINED]]),
    anchor(288, 1008, 2880, 864),
    textbox(
      header(4),
      chars("Revenue rose 12%\rİki yeni pazar: details"),
      styles(
        [pf(17, 0, 0), pf(24, 0, 0x0800, U16(2))],
        [
          cf(8, 0x1 | 0x20000 | 0x40000, U16(0x1), U16(28), rgb(0xc0, 0x50, 0x4d)),
          cf(9, 0x2 | 0x10000, U16(0x2), U16(1)),
          cf(16, 0x4 | 0x10000, U16(0x4), U16(1)),
          cf(8, 0x80000, U16(30)),
        ],
      ),
      // "details" links to a web page.
      box(0x0ff2, [rec(0x0ff3, cat(U32(0), U32(1), U8(4, 0, 0, 0), U8(8, 0, 0, 0)))]),
      rec(0x0fdf, cat(U32(33), U32(40))),
    ),
  );
  // A numbered list: the numbering is in the PowerPoint 2000 extension of the shape.
  const pp9 = box(0x1388, [box(0x138a, [rec(0x0fba, utf16("___PPT9")), box(0x138b, [rec(0x0fac, cat(U32(0x03000000), U16(1), U16(3), U16(2), U32(0), U32(0)))])])]);
  const numbered = sp(
    fsp(202, 4098, 0x200),
    fopt([[0x01bf, NOT_FILLED], [0x01ff, NOT_LINED]]),
    anchor(288, 1944, 2880, 576),
    box(0xf011, [pp9]),
    textbox(header(4), bytesAtom("Plan\rBuild"), styles([pf(11, 0, 0x1 | 0x100 | 0x400, U16(1), U16(288), U16(0))], [cf(11, 0x3c00 | 0x20000, U16(0), U16(20))])),
  );
  const badge = sp(
    fsp(2, 4099, 0x200),
    fopt([[0x0181, scheme(5)], [0x01bf, FILLED], [0x01c0, colour(0, 0, 0)], [0x01cb, 2 * EMU], [0x01ff, LINED], [0x0087, 1]]),
    anchor(3456, 1008, 1728, 576),
    textbox(header(4), chars("Ahead"), styles([pf(6, 0, 0x0800, U16(1))], [cf(6, 0x40000, schemeIndex(0))])),
  );
  // Rotated by 90°: PowerPoint stores the box turned too, so its width and height swap.
  const ellipse = sp(fsp(3, 4100, 0x200), fopt([[0x0004, 90 << 16], [0x0181, colour(0x9b, 0xbb, 0x59)], [0x01bf, FILLED], [0x01ff, NOT_LINED]]), anchor(3888, 2448, 288, 576));
  const picture = sp(fsp(75, 4101, 0x200), fopt([[0x4104, 1], [0x0100, 0x4000], [0x0103, 0x2000]]), anchor(4320, 2880, 1152, 864));
  const arrow = sp(fsp(20, 4102, 0x200 | 0x80), fopt([[0x01c0, colour(0, 0, 0)], [0x01cb, EMU], [0x01d1, 1], [0x01ff, LINED]]), anchor(1440, 2880, 1152, 288));
  const group = box(0xf003, [
    sp(rec(0xf009, cat(U32(0), U32(0), U32(200), U32(100)), 0, 1), fsp(0, 4103, 0x200 | 0x1), anchor(288, 2880, 1152, 576)),
    sp(fsp(1, 4104, 0x200 | 0x2), fopt([[0x0181, colour(0xf7, 0x96, 0x46)], [0x01bf, FILLED], [0x01ff, NOT_LINED]]), childAnchor(0, 0, 100, 100)),
    sp(fsp(3, 4105, 0x200 | 0x2), fopt([[0x0181, colour(0x4b, 0xac, 0xc6)], [0x01bf, FILLED], [0x01ff, NOT_LINED]]), childAnchor(100, 0, 100, 100)),
  ]);
  // A freeform: a triangle with a curved side, in its own 400 × 300 grid.
  const vertices = cat(U16(5), U16(5), U16(0xfff0), ...[[0, 300], [200, 0], [300, 0], [400, 150], [400, 300]].map(([x, y]) => cat(U16(x!), U16(y!))));
  const segments = cat(U16(5), U16(5), U16(2), U16(0x4000), U16(0x0001), U16(0x2001), U16(0x6001), U16(0x8000));
  const freeform = sp(
    fsp(0, 4106, 0x200),
    fopt([[0x0142, 400], [0x0143, 300], [0x0145, 0, vertices], [0x0146, 0, segments], [0x0181, colour(0xc0, 0x50, 0x4d)], [0x01bf, FILLED], [0x01ff, NOT_LINED]]),
    anchor(5040, 1872, 576, 432),
  );
  const slide2 = box(0x03ee, [slideAtom(1, 0x80000000, 0x100, 0x7), drawing(4, [styled, numbered, badge, ellipse, picture, arrow, group, freeform]), colourScheme(SCHEME)]);

  // Slide 3: hidden, with its own background and without the master's shapes.
  // The box's own ruler: one level, a default tab, text at 1/4 inch and the first line at the margin.
  const ruler = rec(0x0fa6, cat(U32(0x1 | 0x2 | 0x8 | 0x100), U16(1), U16(576), U16(144), U16(0)));
  const backup = (text: string) =>
    box(0x03ee, [
      slideAtom(1, 0x80000000, 0, 0x2),
      rec(0x03f9, cat(U32(0), U32(0), U8(0, 0), U16(0x4), U8(0, 0, 0, 0))),
      drawing(5, [sp(fsp(202, 5121, 0x200), fopt([[0x01bf, NOT_FILLED], [0x01ff, NOT_LINED]]), anchor(288, 288, 2880, 576), textbox(header(4), chars(text), ruler))], colour(0xdc, 0xe6, 0xf2)),
      colourScheme(SCHEME),
    ]);
  const slide3 = backup("Backup");

  // Notes of slide 2.
  const notes = box(0x03f0, [
    rec(0x03f1, cat(U32(257), U16(0), U16(0))),
    drawing(6, [sp(fsp(1, 6145, 0x200 | 0x20), anchor(432, 2880, 4896, 2592), placeholder(12), textbox(header(2), chars("Mention the new office in İzmir")))]),
    colourScheme(SCHEME),
  ]);
  const notesMaster = box(0x03f0, [rec(0x03f1, cat(U32(0), U16(0), U16(0))), drawing(7, [sp(fsp(1, 7169, 0x200 | 0x20), anchor(432, 2880, 4896, 2592), placeholder(6), textbox(header(2), chars("Notes")))]), colourScheme(SCHEME)]);

  // The document: size, fonts, picture store, hyperlink and slide lists (slide 1's text is here).
  const font = (i: number, name: string) => rec(0x0fb7, cat(utf16(name.padEnd(32, "\0")), U8(0, 0, 0, 0x22)), i);
  const blip = rec(0xf01e, cat(new Uint8Array(16).fill(7), U8(0xff), RED_PNG), 0x6e0);
  const fbse = rec(0xf007, cat(U8(6, 6), new Uint8Array(16).fill(7), U16(0xff), U32(blip.length), U32(1), U32(0), U8(0, 0, 0, 0)), 6, 2);
  const dgg = box(0x040b, [box(0xf000, [rec(0xf006, cat(U32(7000), U32(1), U32(20), U32(5))), box(0xf001, [fbse], 1), fopt([[0x0181, scheme(4)], [0x01c0, scheme(1)]])])]);
  const link = box(0x0fd7, [rec(0x0fd3, U32(1)), rec(0x0fba, utf16("details"), 0), rec(0x0fba, utf16("https://example.com/details"), 1)]);
  const slideList = box(
    0x0ff0,
    [
      persistAtom(3, 256, 2),
      header(6),
      chars("Quarterly review"),
      header(5),
      chars("Prepared by the orchard team"),
      styles([pf(29, 0, 0)], [cf(29, 0x2, U16(0x2))]),
      persistAtom(4, 257),
      persistAtom(5, 258),
    ],
    0,
  );
  const documentAtom = rec(0x03e9, cat(U32(5760), U32(4320), U32(4320), U32(5760), U32(1), U32(2), U32(7), U32(0), U16(1), U16(0), U8(0, 0, 0, 0)), 0, 1);
  const document = box(0x03e8, [
    documentAtom,
    box(0x03f2, [
      box(0x07d5, [font(0, "Arial"), font(1, "Georgia")]),
      rec(0x0fa4, cat(U32(0x10000 | 0x20000 | 0x40000), U16(0), U16(18), schemeIndex(1))),
      rec(0x0fa5, cat(U16(0), U32(0))),
      rec(0x0fa9, U32(0)),
      rec(0x0fa3, cat(U16(1), U32(0), U32(0x10000 | 0x20000), U16(0), U16(18)), 4),
    ]),
    dgg,
    box(0x0409, [rec(0x040a, U32(2)), link]),
    box(0x0ff0, [persistAtom(2, 0x80000000)], 1),
    slideList,
    box(0x0ff0, [persistAtom(6, 0x100)], 2),
    rec(0x03ea, new Uint8Array(0)),
  ]);

  // The stream: persist objects, their directory and the edit that points at it.
  const objects = [document, master, slide1, slide2, slide3, notes, notesMaster];
  const offsets: number[] = [];
  let at = 0;
  for (const obj of objects) {
    offsets.push(at);
    at += obj.length;
  }
  const directory = rec(0x1772, cat(U32(1 | (objects.length << 20)), ...offsets.map(U32)));
  const directoryAt = at;
  const editAt = at + directory.length;
  const edit = rec(0x0ff5, cat(U32(258), U16(0), U8(0, 3), U32(0), U32(directoryAt), U32(1), U32(objects.length + 1), U16(1), U16(0)));
  let stream = cat(...objects, directory, edit);
  let lastEdit = editAt;
  if (o.incremental) {
    const revised = backup("Backup, revised");
    const revisedAt = stream.length;
    const directory2 = rec(0x1772, cat(U32(5 | (1 << 20)), U32(revisedAt)));
    const edit2 = rec(0x0ff5, cat(U32(258), U16(0), U8(0, 3), U32(editAt), U32(revisedAt + revised.length), U32(1), U32(objects.length + 1), U16(1), U16(0)));
    lastEdit = revisedAt + revised.length + directory2.length;
    stream = cat(stream, revised, directory2, edit2);
  }
  const user = rec(0x0ff6, cat(U32(0x14), U32(o.encrypted ? 0xf3d1c4df : 0xe391c05f), U32(lastEdit), U16(4), U16(0x03f4), U8(3, 0), U16(0), latin1("Test"), U32(8)));
  return writeCfb([
    { name: "Current User", data: user },
    { name: "PowerPoint Document", data: stream },
    { name: "Pictures", data: blip },
  ]);
}
