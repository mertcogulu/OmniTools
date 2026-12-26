/**
 * Pictures of QR codes and barcodes for tests: a module grid drawn with a quiet zone, then turned, tilted in
 * perspective, lit unevenly, inverted, mirrored or made noisy, as a luminance array or a PNG.
 */
import { deflateSync } from "node:zlib";

export interface Picture {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface Shot {
  /** Pixels per module. */
  scale?: number;
  /** Modules of light margin. */
  quiet?: number;
  /** Degrees, clockwise. */
  rotate?: number;
  /** Narrows the top edge by this share of the width, in true perspective (a tilt away from the camera). */
  keystone?: number;
  /** Random noise of ± this many levels (seeded). */
  noise?: number;
  /** Box blur radius in pixels, as an out-of-focus camera gives. */
  blur?: number;
  /** Light falls from this level at the left to the light level at the right. */
  shade?: number;
  invert?: boolean;
  mirror?: boolean;
  dark?: number;
  light?: number;
  seed?: number;
}

/** The 3×3 homography (row-major, last entry 1) taking four points to four others. */
function homography(src: number[][], dst: number[][]): number[] {
  const a: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]!;
    const [X, Y] = dst[i]!;
    a.push([x!, y!, 1, 0, 0, 0, -x! * X!, -y! * X!, X!], [0, 0, 0, x!, y!, 1, -x! * Y!, -y! * Y!, Y!]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    [a[c], a[p]] = [a[p]!, a[c]!];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = a[r]![c]! / a[c]![c]!;
      for (let k = c; k < 9; k++) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  return [...a.map((row, i) => row[8]! / row[i]!), 1];
}

/** Draws `dark(x, y)` for a size×size grid as it would appear in a photo, sampling 3×3 per pixel. */
export function photograph(size: number, dark: (x: number, y: number) => boolean, o: Shot = {}): Picture {
  return photographGrid(size, size, dark, o);
}

/** Draws `dark(x, y)` for a cols×rows grid (a barcode is one row of modules, drawn tall). */
export function photographGrid(cols: number, rows: number, dark: (x: number, y: number) => boolean, o: Shot = {}): Picture {
  const scale = o.scale ?? 4;
  const quiet = o.quiet ?? 4;
  const sideX = (cols + 2 * quiet) * scale;
  const sideY = (rows + 2 * quiet) * scale;
  const angle = ((o.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const outW = Math.ceil(sideX * Math.abs(cos) + sideY * Math.abs(sin)) + 2 * scale;
  const outH = Math.ceil(sideX * Math.abs(sin) + sideY * Math.abs(cos)) + 2 * scale;
  const k = o.keystone ?? 0;
  // From the photo back to the code: a trapezoid (top narrowed) onto the rectangle.
  const hx = sideX / 2;
  const hy = sideY / 2;
  const back = homography(
    [
      [-hx * (1 - k), -hy],
      [hx * (1 - k), -hy],
      [hx, hy],
      [-hx, hy],
    ],
    [
      [-hx, -hy],
      [hx, -hy],
      [hx, hy],
      [-hx, hy],
    ],
  );
  const lo = o.dark ?? 25;
  const hi = o.light ?? 230;
  let seed = o.seed ?? 12345;
  const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32) * 2 - 1;
  const value = new Float64Array(outW * outH);
  for (let py = 0; py < outH; py++)
    for (let px = 0; px < outW; px++) {
      let sum = 0;
      for (let sy = 0; sy < 3; sy++)
        for (let sx = 0; sx < 3; sx++) {
          // Undo the rotation about the centre, then the keystone, to find the point on the code.
          const cx = px + (sx + 0.5) / 3 - outW / 2;
          const cy = py + (sy + 0.5) / 3 - outH / 2;
          const ru = cos * cx + sin * cy;
          const rv = -sin * cx + cos * cy;
          const z = back[6]! * ru + back[7]! * rv + 1;
          const u = (back[0]! * ru + back[1]! * rv + back[2]!) / z;
          const v = (back[3]! * ru + back[4]! * rv + back[5]!) / z;
          const mx = Math.floor((u + hx) / scale) - quiet;
          const my = Math.floor((v + hy) / scale) - quiet;
          const xx = o.mirror ? cols - 1 - mx : mx;
          const isDark = mx >= 0 && my >= 0 && mx < cols && my < rows && dark(xx, my);
          sum += isDark !== !!o.invert ? lo : hi;
        }
      value[py * outW + px] = sum / 9;
    }
  if (o.blur) boxBlur(value, outW, outH, o.blur);
  const data = new Uint8Array(outW * outH);
  for (let py = 0; py < outH; py++)
    for (let px = 0; px < outW; px++) {
      let v = value[py * outW + px]!;
      if (o.shade !== undefined) v = (v * (o.shade + ((hi - o.shade) * px) / outW)) / hi;
      if (o.noise) v += rand() * o.noise;
      data[py * outW + px] = Math.max(0, Math.min(255, Math.round(v)));
    }
  return { width: outW, height: outH, data };
}

/** A box blur of the given radius, across and then down. */
function boxBlur(v: Float64Array, w: number, h: number, r: number) {
  const line = new Float64Array(Math.max(w, h));
  for (const [n, count, at] of [
    [w, h, (a: number, b: number) => b * w + a],
    [h, w, (a: number, b: number) => a * w + b],
  ] as const)
    for (let b = 0; b < count; b++) {
      for (let a = 0; a < n; a++) line[a] = v[at(a, b)]!;
      for (let a = 0; a < n; a++) {
        let s = 0;
        let c = 0;
        for (let d = -r; d <= r; d++) {
          const x = a + d;
          if (x >= 0 && x < n) {
            s += line[x]!;
            c++;
          }
        }
        v[at(a, b)] = s / c;
      }
    }
}

/** RGBA pixels of a grey picture, as canvases give them. */
export const rgba = (p: Picture) => {
  const out = new Uint8Array(p.width * p.height * 4);
  for (let i = 0; i < p.data.length; i++) out.set([p.data[i]!, p.data[i]!, p.data[i]!, 255], i * 4);
  return out;
};

/** A greyscale PNG of the picture. */
export function png(p: Picture): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(p.width, 0);
  ihdr.writeUInt32BE(p.height, 4);
  ihdr.set([8, 0, 0, 0, 0], 8);
  const raw = Buffer.alloc((p.width + 1) * p.height);
  for (let y = 0; y < p.height; y++) raw.set(p.data.subarray(y * p.width, (y + 1) * p.width), y * (p.width + 1) + 1);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
