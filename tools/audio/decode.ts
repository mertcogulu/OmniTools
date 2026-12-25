/**
 * Browser side of the audio tools: decode a file with the Web Audio API at
 * its own sample rate, and resample with an OfflineAudioContext. Main thread
 * only (OfflineAudioContext isn't available in workers).
 */
import { ToolError } from "@/lib/validation/errors";
import { MAX_SAMPLES, resampledFrames, type Audio } from "./audio";
import { id3Size, readAudioInfo, type AudioInfo, type AudioKind } from "./audio-info";

const HEAD = 64 * 1024;
/** Rates every browser's OfflineAudioContext accepts. */
const MIN_RATE = 8000;
const MAX_RATE = 96000;
const clampRate = (r: number) => Math.min(MAX_RATE, Math.max(MIN_RATE, r));

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** Header facts, reading only the start (and for Ogg the end) of the file. */
export async function probeAudio(file: File, kind: AudioKind): Promise<AudioInfo> {
  let head = await bytesOf(file.slice(0, HEAD));
  let size = file.size;
  if (kind === "mp3") {
    const skip = id3Size(head);
    if (skip > 0) {
      head = await bytesOf(file.slice(skip, skip + HEAD));
      size -= skip;
    }
  }
  const tail = kind === "ogg" ? await bytesOf(file.slice(Math.max(0, file.size - HEAD))) : undefined;
  return readAudioInfo(kind, head, size, tail);
}

/**
 * Decode at the file's own sample rate when the header gives it (browsers
 * otherwise resample to the context's rate). Refuses audio too long for the
 * browser's memory, before decoding when the header says so.
 */
export async function decodeAudio(file: File, kind: AudioKind): Promise<{ audio: Audio; info: AudioInfo }> {
  const info = await probeAudio(file, kind);
  if (info.frames !== null && info.frames * (info.channels ?? 2) > MAX_SAMPLES) throw new ToolError("output_too_large", { detail: "audio too long" });
  const rate = clampRate(info.sampleRate ?? 48000);
  const ctx = new OfflineAudioContext(1, 1, rate);
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch (err) {
    if (err instanceof RangeError) throw ToolError.from(err);
    throw new ToolError("corrupt", { detail: String(err) });
  }
  if (buffer.length * buffer.numberOfChannels > MAX_SAMPLES * 1.05) throw new ToolError("output_too_large", { detail: "audio too long" });
  if (!buffer.length) throw new ToolError("corrupt", { detail: "no audio" });
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  return { audio: { channels, sampleRate: buffer.sampleRate }, info };
}

/** Resample with the browser's own (high-quality) resampler. */
export async function resample(audio: Audio, to: number): Promise<Audio> {
  const n = audio.channels[0]!.length;
  if (to === audio.sampleRate) return { sampleRate: to, channels: audio.channels.map((c) => c.slice()) };
  const ch = audio.channels.length;
  const ctx = new OfflineAudioContext(ch, Math.max(1, resampledFrames(n, audio.sampleRate, to)), to);
  const buffer = ctx.createBuffer(ch, n, audio.sampleRate);
  audio.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  const out = await ctx.startRendering();
  return { sampleRate: to, channels: Array.from({ length: ch }, (_, c) => out.getChannelData(c)) };
}

/**
 * Play audio faster or slower, like changing a tape's speed: pitch moves with
 * speed. Uses the browser's resampler through the source's playback rate.
 */
export async function varispeed(audio: Audio, speed: number): Promise<Audio> {
  const n = audio.channels[0]!.length;
  const ch = audio.channels.length;
  const ctx = new OfflineAudioContext(ch, Math.max(1, Math.round(n / speed)), audio.sampleRate);
  const buffer = ctx.createBuffer(ch, n, audio.sampleRate);
  audio.channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = speed;
  source.connect(ctx.destination);
  source.start();
  const out = await ctx.startRendering();
  return { sampleRate: audio.sampleRate, channels: Array.from({ length: ch }, (_, c) => out.getChannelData(c)) };
}
