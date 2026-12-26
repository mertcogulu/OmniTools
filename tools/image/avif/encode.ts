/**
 * Encodes pixels as AVIF with the browser's AV1 encoder (WebCodecs): the colour as 8-bit 4:2:0
 * (BT.601 matrix, full range, sRGB), and transparency, when the image has any, as a second
 * picture whose brightness is the alpha. Each picture is one key frame at a fixed quantizer.
 */
import { ToolError } from "@/lib/validation/errors";
import { itemOf } from "./av1";
import { writeAvif, type AvifItem } from "./avif-write";

/** AV1 levels (seq_level_idx) by largest picture: samples, width, height. */
const LEVELS: [number, number, number, number][] = [
  [0, 147456, 2048, 1152],
  [1, 278784, 2816, 1584],
  [4, 665856, 4352, 2448],
  [5, 1065024, 5504, 3096],
  [8, 2359296, 6144, 3456],
  [12, 8912896, 8192, 4352],
  [16, 35651584, 16384, 8704],
];

export function av1Level(width: number, height: number): number {
  for (const [idx, samples, w, h] of LEVELS) if (width * height <= samples && width <= w && height <= h) return idx;
  return 31;
}

/** Quality 0–1 as the AV1 quantizer 0–63 (as libavif maps its quality). */
export const quantizerOf = (quality: number) => Math.round((1 - Math.min(1, Math.max(0, quality))) * 63);

/** RGBA to I420 planes (coded size rounded up to even), BT.601 full range. */
export function rgbaToI420(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): { data: Uint8Array; codedWidth: number; codedHeight: number } {
  const cw = width + (width & 1);
  const ch = height + (height & 1);
  const out = new Uint8Array(cw * ch + 2 * (cw / 2) * (ch / 2));
  const uAt = cw * ch;
  const vAt = uAt + (cw / 2) * (ch / 2);
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let y = 0; y < ch; y++) {
    const sy = Math.min(y, height - 1);
    for (let x = 0; x < cw; x++) {
      const i = (sy * width + Math.min(x, width - 1)) * 4;
      out[y * cw + x] = clamp(0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!);
    }
  }
  for (let y = 0; y < ch / 2; y++) {
    for (let x = 0; x < cw / 2; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const i = (Math.min(2 * y + dy!, height - 1) * width + Math.min(2 * x + dx!, width - 1)) * 4;
        r += rgba[i]!;
        g += rgba[i + 1]!;
        b += rgba[i + 2]!;
      }
      r /= 4;
      g /= 4;
      b /= 4;
      out[uAt + y * (cw / 2) + x] = clamp(128 - 0.168736 * r - 0.331264 * g + 0.5 * b);
      out[vAt + y * (cw / 2) + x] = clamp(128 + 0.5 * r - 0.418688 * g - 0.081312 * b);
    }
  }
  return { data: out, codedWidth: cw, codedHeight: ch };
}

/** The alpha channel as I420 (alpha as brightness, neutral colour), or null when fully opaque. */
export function alphaToI420(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): { data: Uint8Array; codedWidth: number; codedHeight: number } | null {
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4)
    if (rgba[i] !== 255) {
      opaque = false;
      break;
    }
  if (opaque) return null;
  const cw = width + (width & 1);
  const ch = height + (height & 1);
  const out = new Uint8Array(cw * ch + 2 * (cw / 2) * (ch / 2)).fill(128);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) out[y * cw + x] = rgba[(Math.min(y, height - 1) * width + Math.min(x, width - 1)) * 4 + 3]!;
  return { data: out, codedWidth: cw, codedHeight: ch };
}

const COLOR_SPACE: VideoColorSpaceInit = { primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt470bg", fullRange: true };

/** The encoder settings this browser takes for a picture of this size, or null. */
async function settings(width: number, height: number, quantizer: number): Promise<{ config: VideoEncoderConfig; quantizer: boolean } | null> {
  if (typeof VideoEncoder === "undefined") return null;
  for (const level of [av1Level(width, height), 31]) {
    const codec = `av01.0.${String(level).padStart(2, "0")}M.08`;
    const base: VideoEncoderConfig = { codec, width, height, latencyMode: "quality", hardwareAcceleration: "no-preference" };
    const withQ = { ...base, bitrateMode: "quantizer" } as VideoEncoderConfig;
    try {
      if ((await VideoEncoder.isConfigSupported(withQ)).supported) return { config: withQ, quantizer: true };
      // Without a quantizer mode, a bitrate for one picture a second at about the same quality.
      const bitrate = Math.round(width * height * (0.15 + ((63 - quantizer) / 63) * 2.5));
      const withRate = { ...base, bitrate, framerate: 1 };
      if ((await VideoEncoder.isConfigSupported(withRate)).supported) return { config: withRate, quantizer: false };
    } catch {
      // An invalid string for this browser: try the next level.
    }
  }
  return null;
}

async function encodePicture(planes: { data: Uint8Array; codedWidth: number; codedHeight: number }, width: number, height: number, quantizer: number): Promise<AvifItem> {
  const s = await settings(width, height, quantizer);
  if (!s) throw new ToolError("unsupported_output", { detail: "AV1 encoder" });
  let chunk: Uint8Array | null = null;
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (c) => {
      if (chunk) return;
      chunk = new Uint8Array(c.byteLength);
      c.copyTo(chunk);
    },
    error: (e) => (failure ??= e),
  });
  try {
    encoder.configure(s.config);
    const frame = new VideoFrame(planes.data, { format: "I420", codedWidth: planes.codedWidth, codedHeight: planes.codedHeight, visibleRect: { x: 0, y: 0, width, height }, timestamp: 0, colorSpace: COLOR_SPACE });
    const options = (s.quantizer ? { keyFrame: true, av1: { quantizer } } : { keyFrame: true }) as VideoEncoderEncodeOptions;
    encoder.encode(frame, options);
    frame.close();
    await encoder.flush();
  } catch (e) {
    failure ??= e;
  } finally {
    if (encoder.state !== "closed") encoder.close();
  }
  if (failure || !chunk) throw new ToolError("unsupported_output", { detail: failure instanceof Error ? failure.message : "no AV1 frame" });
  return itemOf(chunk);
}

/** An AVIF file of the pixels; `quality` 0–1. */
export async function encodeAvif(pixels: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }, quality: number): Promise<Uint8Array> {
  const { width, height, data } = pixels;
  const color = await encodePicture(rgbaToI420(data, width, height), width, height, quantizerOf(quality));
  const alphaPlanes = alphaToI420(data, width, height);
  // Transparency is kept nearly exactly: edges show any loss there more than in the colour.
  const alpha = alphaPlanes ? await encodePicture(alphaPlanes, width, height, Math.min(4, quantizerOf(quality))) : undefined;
  return writeAvif({ width, height, color, alpha, nclx: { primaries: 1, transfer: 13, matrix: 6, fullRange: true } });
}

/** Whether this browser can write AVIF here (an AV1 encoder for a small picture). */
export async function canEncodeAvif(): Promise<boolean> {
  return (await settings(64, 64, 20)) !== null;
}
