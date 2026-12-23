/**
 * GIF decoder in our own code (unit-tested): reads every frame of an
 * animated GIF and composites it onto the full canvas, following the
 * disposal methods, transparency and interlacing. Pure; no DOM.
 */

export interface GifFrame {
  /** Full-canvas RGBA after this frame is drawn. */
  rgba: Uint8ClampedArray;
  /** Display time in milliseconds, as browsers show it. */
  delay: number;
}

export interface GifInfo {
  width: number;
  height: number;
  frameCount: number;
  /** 0 = forever; otherwise how many times the animation plays in total (1 without a loop extension). */
  loops: number;
}

export class GifError extends Error {}

/** Browsers show delays of 0 or 10 ms as 100 ms; GIF stores hundredths of a second. */
export const displayDelay = (hundredths: number) => (hundredths <= 1 ? 100 : hundredths * 10);

interface RawFrame {
  x: number;
  y: number;
  w: number;
  h: number;
  interlaced: boolean;
  palette: Uint8Array;
  transparent: number;
  disposal: number;
  delay: number;
  minCode: number;
  data: Uint8Array;
}

class Reader {
  o = 0;
  constructor(readonly b: Uint8Array) {}
  u8() {
    if (this.o >= this.b.length) throw new GifError("truncated");
    return this.b[this.o++]!;
  }
  u16() {
    return this.u8() | (this.u8() << 8);
  }
  bytes(n: number) {
    if (this.o + n > this.b.length) throw new GifError("truncated");
    const out = this.b.subarray(this.o, this.o + n);
    this.o += n;
    return out;
  }
  /** Concatenated data sub-blocks. */
  blocks(): Uint8Array {
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let n = this.u8(); n; n = this.u8()) {
      const p = this.bytes(n);
      parts.push(p);
      total += n;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
  skipBlocks() {
    for (let n = this.u8(); n; n = this.u8()) this.bytes(n);
  }
}

/** Parse the structure of a GIF without decoding pixels. */
function parse(bytes: Uint8Array, maxFrames: number): { info: GifInfo; frames: RawFrame[]; background: number; global: Uint8Array | null } {
  const r = new Reader(bytes);
  const sig = String.fromCharCode(...r.bytes(6));
  if (sig !== "GIF87a" && sig !== "GIF89a") throw new GifError("not a GIF");
  const width = r.u16();
  const height = r.u16();
  const flags = r.u8();
  const background = r.u8();
  r.u8(); // aspect
  if (!width || !height) throw new GifError("empty");
  const global = flags & 0x80 ? r.bytes(3 * (1 << ((flags & 7) + 1))) : null;
  const frames: RawFrame[] = [];
  let loops = 1;
  let gce = { disposal: 0, delay: 0, transparent: -1 };
  for (;;) {
    if (r.o >= bytes.length) break; // missing trailer: keep what was read
    const block = r.u8();
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = r.u8();
      if (label === 0xf9) {
        const d = r.blocks();
        if (d.length >= 4) gce = { disposal: (d[0]! >> 2) & 7, delay: d[1]! | (d[2]! << 8), transparent: d[0]! & 1 ? d[3]! : -1 };
      } else if (label === 0xff) {
        const d = r.blocks();
        const app = String.fromCharCode(...d.subarray(0, 11));
        if ((app === "NETSCAPE2.0" || app === "ANIMEXTS1.0") && d.length >= 14 && d[11] === 1) {
          // The GIF value counts repeats after the first play (0 = forever); browsers play it n + 1 times.
          const n = d[12]! | (d[13]! << 8);
          loops = n === 0 ? 0 : Math.min(65535, n + 1);
        }
      } else r.skipBlocks();
    } else if (block === 0x2c) {
      const x = r.u16(), y = r.u16(), w = r.u16(), h = r.u16();
      const f = r.u8();
      const local = f & 0x80 ? r.bytes(3 * (1 << ((f & 7) + 1))) : null;
      const minCode = r.u8();
      const data = r.blocks();
      const palette = local ?? global;
      if (!palette) throw new GifError("no palette");
      if (minCode < 2 || minCode > 11) throw new GifError("bad code size");
      frames.push({ x, y, w, h, interlaced: !!(f & 0x40), palette, minCode, data, ...gce });
      gce = { disposal: 0, delay: 0, transparent: -1 };
      if (frames.length >= maxFrames) break;
    } else throw new GifError("bad block");
  }
  if (!frames.length) throw new GifError("no frames");
  return { info: { width, height, frameCount: frames.length, loops }, frames, background, global };
}

/** LZW-decode `count` palette indices. Missing or corrupt data leaves zeros, as browsers do. */
export function lzwDecode(data: Uint8Array, minCode: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minCode;
  const eoi = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < clear; i++) {
    suffix[i] = i;
    first[i] = i;
    length[i] = 1;
    prefix[i] = -1;
  }
  let size = minCode + 1;
  let next = eoi + 1;
  let prev = -1;
  let bits = 0;
  let acc = 0;
  let p = 0;
  let o = 0;
  /** Write the string for `c` at o; returns its length. */
  const emit = (c: number) => {
    const len = length[c]!;
    let at = o + len - 1;
    for (let k = c; k >= 0 && at >= o; k = prefix[k]!, at--) if (at < count) out[at] = suffix[k]!;
    o += len;
  };
  while (o < count) {
    while (bits < size) {
      if (p >= data.length) return out;
      acc |= data[p++]! << bits;
      bits += 8;
    }
    const code = acc & ((1 << size) - 1);
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCode + 1;
      next = eoi + 1;
      prev = -1;
      continue;
    }
    if (code === eoi) break;
    if (prev < 0) {
      if (code >= clear) break;
      emit(code);
      prev = code;
      continue;
    }
    let head: number;
    if (code < next) {
      emit(code);
      head = first[code]!;
    } else if (code === next) {
      head = first[prev]!;
      emit(prev);
      if (o < count) out[o] = head;
      o++;
    } else break;
    if (next < 4096) {
      prefix[next] = prev;
      suffix[next] = head;
      first[next] = first[prev]!;
      length[next] = length[prev]! + 1;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    prev = code;
  }
  return out;
}

/** Rows of an interlaced image in storage order. */
function interlacedRows(h: number): number[] {
  const rows: number[] = [];
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]] as const) for (let y = start; y < h; y += step) rows.push(y);
  return rows;
}

/** Read basic facts without decoding pixels. */
export function gifInfo(bytes: Uint8Array): GifInfo {
  return parse(bytes, 10_000).info;
}

/**
 * Decode frames one at a time, each composited onto the full canvas. The RGBA
 * buffer yielded is reused for the next frame; copy it to keep it.
 */
export function* gifFrames(bytes: Uint8Array, maxFrames = 10_000): Generator<GifFrame & { index: number }, GifInfo> {
  const { info, frames } = parse(bytes, maxFrames);
  const { width: W, height: H } = info;
  const canvas = new Uint8ClampedArray(W * H * 4); // starts transparent, as browsers draw it
  let saved: Uint8ClampedArray | null = null;
  for (let index = 0; index < frames.length; index++) {
    const f = frames[index]!;
    if (f.disposal === 3) saved = canvas.slice();
    const pixels = lzwDecode(f.data, f.minCode, f.w * f.h);
    const rows = f.interlaced ? interlacedRows(f.h) : null;
    const colours = f.palette.length / 3;
    for (let row = 0; row < f.h; row++) {
      const y = f.y + (rows ? rows[row]! : row);
      if (y >= H) continue;
      for (let col = 0; col < f.w; col++) {
        const x = f.x + col;
        if (x >= W) continue;
        const idx = pixels[row * f.w + col]!;
        if (idx === f.transparent || idx >= colours) continue;
        const o = (y * W + x) * 4;
        canvas[o] = f.palette[idx * 3]!;
        canvas[o + 1] = f.palette[idx * 3 + 1]!;
        canvas[o + 2] = f.palette[idx * 3 + 2]!;
        canvas[o + 3] = 255;
      }
    }
    yield { rgba: canvas, delay: displayDelay(f.delay), index };
    if (f.disposal === 2) {
      // Restore to background: browsers clear the frame's area to transparent.
      for (let y = f.y; y < Math.min(H, f.y + f.h); y++) canvas.fill(0, (y * W + f.x) * 4, (y * W + Math.min(W, f.x + f.w)) * 4);
    } else if (f.disposal === 3 && saved) {
      canvas.set(saved);
      saved = null;
    }
  }
  return info;
}

/** Decode every frame, calling `onFrame` with each (the buffer is reused). */
export function decodeGif(bytes: Uint8Array, onFrame: (frame: GifFrame, index: number) => void, maxFrames = 10_000): GifInfo {
  const it = gifFrames(bytes, maxFrames);
  for (let r = it.next(); ; r = it.next()) {
    if (r.done) return r.value;
    onFrame(r.value, r.value.index);
  }
}
