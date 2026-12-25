/**
 * Read the integer samples of a PCM WAV file directly, without the browser's
 * decoder, so conversions such as WAV to FLAC are bit-exact. Float WAV is read
 * too and quantized to 24-bit (FLAC stores integers only).
 */
import { ToolError } from "@/lib/validation/errors";
import type { PcmAudio } from "./flac";

export interface WavPcm extends PcmAudio {
  /** The file's own sample format, e.g. 16 (int) or 32 (float). */
  sourceBits: number;
  float: boolean;
}

const EXTENSIBLE = 0xfffe;

export function readPcmWav(b: Uint8Array): WavPcm {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);
  if (b.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new ToolError("wrong_format");
  let fmt: { format: number; channels: number; rate: number; bits: number; align: number } | null = null;
  let data: Uint8Array | null = null;
  let o = 12;
  while (o + 8 <= b.length) {
    const id = tag(o);
    let len = dv.getUint32(o + 4, true);
    // Some writers leave the data size at 0 or too large while streaming: use the rest of the file.
    if (id === "data" && (len === 0 || o + 8 + len > b.length)) len = b.length - o - 8;
    if (id === "fmt " && len >= 16) {
      let format = dv.getUint16(o + 8, true);
      if (format === EXTENSIBLE && len >= 40) format = dv.getUint16(o + 8 + 24, true);
      fmt = { format, channels: dv.getUint16(o + 10, true), rate: dv.getUint32(o + 12, true), align: dv.getUint16(o + 20, true), bits: dv.getUint16(o + 22, true) };
    } else if (id === "data") data = b.subarray(o + 8, o + 8 + len);
    o += 8 + len + (len & 1);
  }
  if (!fmt || !data) throw new ToolError("corrupt");
  const { format, channels: ch, rate, bits, align } = fmt;
  const float = format === 3;
  if ((format !== 1 && !float) || ch < 1 || ch > 8 || !rate) throw new ToolError("unsupported_output");
  if (float ? bits !== 32 && bits !== 64 : ![8, 16, 24, 32].includes(bits)) throw new ToolError("unsupported_output");
  const step = align || (ch * bits) / 8;
  const n = Math.floor(data.length / step);
  // 32-bit integer and float input become 24-bit; the rest keep their depth.
  const outBits = bits === 8 ? 8 : bits === 16 && !float ? 16 : 24;
  const channels = Array.from({ length: ch }, () => new Int32Array(n));
  const ddv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const bytes = bits / 8;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const p = i * step + c * bytes;
      let v: number;
      if (float) {
        const f = bits === 32 ? ddv.getFloat32(p, true) : ddv.getFloat64(p, true);
        v = Math.max(-8388608, Math.min(8388607, Math.round(f * 8388608)));
      } else if (bits === 8) v = data[p]! - 128;
      else if (bits === 16) v = ddv.getInt16(p, true);
      else if (bits === 24) v = ((data[p]! | (data[p + 1]! << 8) | (data[p + 2]! << 16)) << 8) >> 8;
      else v = Math.round(ddv.getInt32(p, true) / 256);
      channels[c]![i] = bits === 32 && !float ? Math.min(8388607, v) : v;
    }
  }
  return { sampleRate: rate, bits: outBits, channels, sourceBits: bits, float };
}
