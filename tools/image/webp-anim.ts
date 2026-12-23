/**
 * Animated WebP container writer in our own code (unit-tested). Each frame
 * is a still WebP made by the browser's encoder; its image chunks (VP8 or
 * VP8L, with ALPH when present) are wrapped in ANMF chunks under VP8X + ANIM.
 */

export class WebpError extends Error {}

export interface FrameData {
  /** Image chunks to put in the ANMF payload: ALPH? + VP8, or VP8L. */
  chunks: Uint8Array;
  alpha: boolean;
  width: number;
  height: number;
}

const tag = (b: Uint8Array, o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const u24 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16);

function put24(b: Uint8Array, o: number, v: number) {
  b[o] = v & 255;
  b[o + 1] = (v >> 8) & 255;
  b[o + 2] = (v >> 16) & 255;
}
function put32(b: Uint8Array, o: number, v: number) {
  put24(b, o, v);
  b[o + 3] = (v >>> 24) & 255;
}

/** Size of a still image from its VP8 or VP8L chunk payload. */
function bitstreamSize(fourcc: string, d: Uint8Array): { width: number; height: number } {
  if (fourcc === "VP8L") {
    if (d[0] !== 0x2f) throw new WebpError("bad VP8L");
    const bits = u32(d, 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) throw new WebpError("bad VP8");
  return { width: (d[6]! | (d[7]! << 8)) & 0x3fff, height: (d[8]! | (d[9]! << 8)) & 0x3fff };
}

/** Pull the image chunks out of a still WebP file. */
export function extractFrame(file: Uint8Array): FrameData {
  if (file.length < 20 || tag(file, 0) !== "RIFF" || tag(file, 8) !== "WEBP") throw new WebpError("not a WebP");
  const keep: Uint8Array[] = [];
  let alpha = false;
  let size: { width: number; height: number } | null = null;
  for (let o = 12; o + 8 <= file.length; ) {
    const fourcc = tag(file, o);
    const len = u32(file, o + 4);
    const end = o + 8 + len + (len & 1);
    if (o + 8 + len > file.length) throw new WebpError("truncated");
    if (fourcc === "ANIM" || fourcc === "ANMF") throw new WebpError("already animated");
    if (fourcc === "ALPH" || fourcc === "VP8 " || fourcc === "VP8L") {
      keep.push(file.subarray(o, Math.min(end, file.length)));
      if (fourcc === "ALPH") alpha = true;
      else {
        size = bitstreamSize(fourcc, file.subarray(o + 8, o + 8 + len));
        // VP8L carries its own alpha flag.
        if (fourcc === "VP8L" && (u32(file, o + 9) >>> 28) & 1) alpha = true;
      }
    }
    o = end;
  }
  if (!size) throw new WebpError("no image data");
  const total = keep.reduce((s, k) => s + k.length, 0);
  const chunks = new Uint8Array(total);
  let at = 0;
  for (const k of keep) {
    chunks.set(k, at);
    at += k.length;
  }
  return { chunks, alpha, ...size };
}

function chunk(fourcc: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length + (payload.length & 1));
  for (let i = 0; i < 4; i++) out[i] = fourcc.charCodeAt(i);
  put32(out, 4, payload.length);
  out.set(payload, 8);
  return out;
}

export interface AnimFrame extends FrameData {
  /** Milliseconds, 1 to 16,777,215. */
  duration: number;
}

/**
 * Write an animated WebP: full-canvas frames at (0, 0), drawn without
 * blending and not disposed, so each frame replaces the previous one exactly.
 */
export function writeAnimatedWebp(width: number, height: number, frames: AnimFrame[], loops: number): Uint8Array {
  if (!frames.length) throw new WebpError("no frames");
  if (width < 1 || height < 1 || width > 16384 || height > 16384) throw new WebpError("bad size");
  const alpha = frames.some((f) => f.alpha);
  const vp8x = new Uint8Array(10);
  vp8x[0] = 0x02 | (alpha ? 0x10 : 0);
  put24(vp8x, 4, width - 1);
  put24(vp8x, 7, height - 1);
  const anim = new Uint8Array(6);
  anim[4] = Math.max(0, Math.min(65535, loops)) & 255;
  anim[5] = (Math.max(0, Math.min(65535, loops)) >> 8) & 255;
  const parts: Uint8Array[] = [chunk("VP8X", vp8x), chunk("ANIM", anim)];
  for (const f of frames) {
    if (f.width !== width || f.height !== height) throw new WebpError("frame size");
    const head = new Uint8Array(16);
    put24(head, 6, f.width - 1);
    put24(head, 9, f.height - 1);
    put24(head, 12, Math.max(1, Math.min(0xffffff, Math.round(f.duration))));
    head[15] = 0x02; // do not blend, no disposal
    const payload = new Uint8Array(16 + f.chunks.length);
    payload.set(head);
    payload.set(f.chunks, 16);
    parts.push(chunk("ANMF", payload));
  }
  const body = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(12 + body);
  out.set([0x52, 0x49, 0x46, 0x46], 0);
  put32(out, 4, 4 + body);
  out.set([0x57, 0x45, 0x42, 0x50], 8);
  let o = 12;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Frames and loop count of an animated WebP we wrote (for tests and the summary). */
export function readAnimation(file: Uint8Array): { width: number; height: number; loops: number; durations: number[] } {
  if (tag(file, 0) !== "RIFF" || tag(file, 8) !== "WEBP" || tag(file, 12) !== "VP8X") throw new WebpError("not an animated WebP");
  const width = u24(file, 24) + 1;
  const height = u24(file, 27) + 1;
  let loops = 0;
  const durations: number[] = [];
  for (let o = 30; o + 8 <= file.length; ) {
    const fourcc = tag(file, o);
    const len = u32(file, o + 4);
    if (fourcc === "ANIM") loops = file[o + 12]! | (file[o + 13]! << 8);
    if (fourcc === "ANMF") durations.push(u24(file, o + 8 + 12));
    o += 8 + len + (len & 1);
  }
  return { width, height, loops, durations };
}
