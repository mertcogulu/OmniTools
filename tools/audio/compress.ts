/**
 * Encodes decoded sound with the browser's own encoders (WebCodecs): Opus in an Ogg file, or AAC
 * in an M4A (MP4) file. Runs on the page; the encoder works on its own thread.
 */
import * as C from "@/tools/video/remux/codecs";
import { writeMp4, type Track } from "@/tools/video/remux/tracks";
import { aacPriming } from "@/tools/video/transcode/priming";
import { Resampler } from "@/tools/video/transcode/resample";
import type { Audio } from "./audio";
import { writeOggOpus } from "./ogg-opus";

export type SoundCodec = "opus" | "aac";

export interface CompressOptions {
  codec: SoundCodec;
  /** Bits per second for the whole stream. */
  bitrate: number;
  /** 1 mixes down to mono; 2 keeps stereo (more channels are folded down). */
  channels: 1 | 2;
}

export interface Compressed {
  blob: Blob;
  codec: SoundCodec;
  sampleRate: number;
  channels: number;
}

export const encodersAvailable = () => typeof AudioEncoder !== "undefined";

/** The rates AAC encoders take; others are resampled to 48 kHz. */
const AAC_RATES = [44100, 48000];

export async function supports(codec: SoundCodec, channels: number, rate = 48000): Promise<boolean> {
  if (!encodersAvailable()) return false;
  const config: AudioEncoderConfig = codec === "opus" ? { codec: "opus", sampleRate: 48000, numberOfChannels: channels, bitrate: 96_000 } : { codec: "mp4a.40.2", sampleRate: AAC_RATES.includes(rate) ? rate : 48000, numberOfChannels: channels, bitrate: 128_000 };
  try {
    return !!(await AudioEncoder.isConfigSupported(config)).supported;
  } catch {
    return false;
  }
}

/** Mixes to `channels`: the average for mono; 5.1 folded down with the usual -3 dB for stereo. */
export function mixDown(planes: Float32Array[], channels: 1 | 2): Float32Array[] {
  const n = planes[0]?.length ?? 0;
  if (planes.length === channels) return planes;
  if (channels === 2 && planes.length === 1) return [planes[0], planes[0]];
  if (channels === 1) {
    const out = new Float32Array(n);
    for (const p of planes) for (let i = 0; i < n; i++) out[i] += p[i] / planes.length;
    return [out];
  }
  if (planes.length < 6) return planes.slice(0, 2);
  const w = 0.7071;
  const norm = 1 / (1 + 2 * w);
  const [L, R, Cn, , Ls, Rs] = planes;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = (L[i] + w * Cn[i] + w * Ls[i]) * norm;
    r[i] = (R[i] + w * Cn[i] + w * Rs[i]) * norm;
  }
  return [l, r];
}

const bytesOf = (b: AllowSharedBufferSource) => (ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b)).slice();

/** Encodes the sound; `progress` gets the share done, 0–1. */
export async function compressAudio(audio: Audio, o: CompressOptions, progress?: (share: number) => void): Promise<Compressed> {
  const planes = mixDown(audio.channels, o.channels);
  const channels = planes.length;
  const n = planes[0].length;
  const rate = o.codec === "opus" ? 48000 : AAC_RATES.includes(audio.sampleRate) ? audio.sampleRate : 48000;
  const config: AudioEncoderConfig = o.codec === "opus" ? { codec: "opus", sampleRate: 48000, numberOfChannels: channels, bitrate: o.bitrate } : { codec: "mp4a.40.2", sampleRate: rate, numberOfChannels: channels, bitrate: o.bitrate };
  const packets: Uint8Array[] = [];
  let description: Uint8Array | undefined;
  let failure: unknown = null;
  const encoder = new AudioEncoder({
    output: (c, m) => {
      if (m?.decoderConfig?.description && !description) description = bytesOf(m.decoderConfig.description);
      const d = new Uint8Array(c.byteLength);
      c.copyTo(d);
      packets.push(d);
    },
    error: (e) => (failure ??= e),
  });
  encoder.configure(config);
  const resampler = rate !== audio.sampleRate ? new Resampler(audio.sampleRate, rate, channels) : null;
  let written = 0;
  const feed = async (block: Float32Array[]) => {
    const m = block[0]?.length ?? 0;
    if (!m || failure) return;
    while (encoder.encodeQueueSize > 8 && !failure) await new Promise<void>((r) => encoder.addEventListener("dequeue", () => r(), { once: true }));
    const data = new Float32Array(m * channels);
    block.forEach((p, ch) => data.set(p, ch * m));
    encoder.encode(new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: m, numberOfChannels: channels, timestamp: Math.round((written * 1e6) / rate), data }));
    written += m;
  };
  const step = audio.sampleRate;
  for (let at = 0; at < n && !failure; at += step) {
    const block = planes.map((p) => p.subarray(at, Math.min(n, at + step)));
    await feed(resampler ? resampler.push(block) : block);
    progress?.(Math.min(1, (at + step) / n) * 0.95);
  }
  if (resampler && !failure) await feed(resampler.finish());
  // Opus encoders hold back their look-ahead (the pre-skip) until more sound comes: feed silence
  // so the last of the sound is encoded too; the last page's granule position cuts it off again.
  if (o.codec === "opus" && !failure) await feed(Array.from({ length: channels }, () => new Float32Array(1920)));
  if (!failure) await encoder.flush().catch((e) => (failure ??= e));
  if (encoder.state !== "closed") encoder.close();
  if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  progress?.(1);
  const samples = Math.round((n * rate) / audio.sampleRate);
  if (o.codec === "opus") {
    const preSkip = description && description.length >= 12 ? description[10] | (description[11] << 8) : 312;
    return { blob: writeOggOpus(packets, { channels, preSkip, inputRate: audio.sampleRate, samples, vendor: "Tulyra" }), codec: "opus", sampleRate: 48000, channels };
  }
  const priming = await aacPriming(config);
  const dsi = description ?? C.aacConfig(2, rate, channels);
  const frames = packets.map((d, i) => {
    const pts = (i * 1024 - priming) / rate;
    return { pts, dts: pts, dur: 1024 / rate, key: true, size: d.length, data: d };
  });
  const track: Track = { kind: "audio", name: "AAC", frames, timescale: rate, precision: 0, presentEnd: samples / rate, language: "und", width: 0, height: 0, displayWidth: 0, displayHeight: 0, rate, channels, bits: 0, mp4: { entry: C.audioEntry("mp4a", channels, 16, rate, [C.esdsBox(0x40, dsi)]), format: "mp4a" }, mkv: { codec: "A_AAC", codecPrivate: dsi } };
  const blob = writeMp4(new Blob([]), [track], { created: 0, keepTags: false });
  return { blob: new Blob([blob], { type: "audio/mp4" }), codec: "aac", sampleRate: rate, channels };
}
