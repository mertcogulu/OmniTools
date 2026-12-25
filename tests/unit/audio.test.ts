import { describe, expect, it } from "vitest";
import { detectFileKind } from "@/lib/validation/signatures";
import { id3Size, lastOggGranule, readAudioInfo } from "@/tools/audio/audio-info";
import { encodeWav, fade, fadeGain, formatTime, normalize, parseTime, peak, reverse, toDb, toMono, trim, waveform, type Audio } from "@/tools/audio/audio";

const tone = (n: number, sampleRate = 8000, channels = 2): Audio => ({
  sampleRate,
  channels: Array.from({ length: channels }, (_, c) => Float32Array.from({ length: n }, (_, i) => (c ? -0.5 : 0.5) * Math.sin(i / 10))),
});
const bytes = (...parts: (number[] | string)[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? Array.from(p, (ch) => ch.charCodeAt(0)) : p)));
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

describe("audio signatures", () => {
  it("recognizes WAV, FLAC, Ogg and MP3 by content", () => {
    expect(detectFileKind(bytes("RIFF", le32(36), "WAVE"))).toBe("wav");
    expect(detectFileKind(bytes("fLaC", [0, 0, 0, 34]))).toBe("flac");
    expect(detectFileKind(bytes("OggS", [0]))).toBe("ogg");
    expect(detectFileKind(bytes("ID3", [3, 0, 0, 0, 0, 0, 0]))).toBe("mp3");
    expect(detectFileKind(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe("mp3"); // MPEG-1 layer III, 128 kbps, 44.1 kHz
    expect(detectFileKind(bytes([0xff, 0xf1, 0x50, 0x80]))).toBeNull(); // AAC (ADTS) is not MP3
    expect(detectFileKind(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
  });
});

describe("readAudioInfo", () => {
  it("reads WAV format and exact length", () => {
    const wav = encodeWav(tone(1234, 22050), "pcm24");
    expect(readAudioInfo("wav", wav, wav.length)).toEqual({ kind: "wav", sampleRate: 22050, channels: 2, frames: 1234 });
  });

  it("reads FLAC STREAMINFO", () => {
    // Sample rate 44100 (0x0AC44), 2 channels, 16 bits, 441000 frames.
    const info = [0x10, 0x00, 0x10, 0x00, 0, 0, 0, 0, 0, 0, 0x0a, 0xc4, 0x42, 0xf0, ...[0x00, 0x06, 0xba, 0xa8], ...new Array(16).fill(0)];
    const flac = bytes("fLaC", [0x80, 0, 0, 34], info);
    expect(readAudioInfo("flac", flac, flac.length)).toEqual({ kind: "flac", sampleRate: 44100, channels: 2, frames: 441000 });
  });

  it("estimates MP3 length from a Xing frame count, or from the bitrate", () => {
    const header = [0xff, 0xfb, 0x90, 0x44]; // MPEG-1 layer III, 128 kbps, 44.1 kHz, joint stereo
    const side = new Array(32).fill(0);
    const xing = bytes(header, side, "Xing", [0, 0, 0, 1], [0, 0, 0x03, 0xe8]); // 1000 frames
    expect(readAudioInfo("mp3", xing, 400_000)).toEqual({ kind: "mp3", sampleRate: 44100, channels: 2, frames: 1_152_000 });
    const cbr = bytes(header, side, new Array(20).fill(0));
    // 160 000 bytes at 128 kbps = 10 s.
    expect(readAudioInfo("mp3", cbr, 160_000)).toMatchObject({ sampleRate: 44100, frames: 441_000 });
    const tagged = bytes("ID3", [4, 0, 0, 0, 0, 0, 10], new Array(10).fill(0), header, side, new Array(8).fill(0));
    expect(id3Size(tagged)).toBe(20);
    expect(readAudioInfo("mp3", tagged, tagged.length)).toMatchObject({ sampleRate: 44100, channels: 2 });
  });

  it("reads Ogg Vorbis and Opus headers and the length from the last page", () => {
    const page = (granule: number, packet: number[]) => bytes("OggS", [0, 0], le32(granule), le32(0), new Array(12).fill(0), [1, packet.length], packet);
    const vorbis = page(0, [1, ...Array.from("vorbis", (c) => c.charCodeAt(0)), 0, 0, 0, 0, 2, ...le32(44100), ...new Array(8).fill(0)]);
    const last = page(88200, [0]);
    expect(lastOggGranule(last)).toBe(88200);
    expect(readAudioInfo("ogg", vorbis, 1000, last)).toEqual({ kind: "ogg", sampleRate: 44100, channels: 2, frames: 88200 });
    const opus = page(0, [...Array.from("OpusHead", (c) => c.charCodeAt(0)), 1, 1, 0x38, 0x01, ...le32(44100), 0, 0, 0]);
    expect(readAudioInfo("ogg", opus, 1000, page(48312, [0]))).toEqual({ kind: "ogg", sampleRate: 48000, channels: 1, frames: 48000 });
  });
});

describe("encodeWav", () => {
  it("writes 16-bit, 24-bit and float WAVs that read back", () => {
    const a: Audio = { sampleRate: 8000, channels: [Float32Array.of(0, 1, -1, 0.5), Float32Array.of(0, -1, 1, -0.5)] };
    const w16 = encodeWav(a, "pcm16");
    expect(w16.length).toBe(44 + 16);
    const v = new DataView(w16.buffer);
    expect([v.getInt16(48, true), v.getInt16(50, true), v.getInt16(52, true), v.getInt16(54, true)]).toEqual([32767, -32768, -32768, 32767]);
    const w24 = encodeWav(a, "pcm24");
    expect(w24.length).toBe(44 + 24);
    expect(Array.from(w24.subarray(50, 53))).toEqual([0xff, 0xff, 0x7f]); // +1 → 0x7FFFFF
    const wf = encodeWav(a, "float32");
    expect(new DataView(wf.buffer).getUint16(20, true)).toBe(3);
    expect(new DataView(wf.buffer).getFloat32(58 + 12, true)).toBe(-1);
    expect(readAudioInfo("wav", wf, wf.length)).toMatchObject({ channels: 2, frames: 4 });
    // Integer samples decoded the way Chromium does (x / 32767 above zero, x / 32768 below) come back unchanged.
    const ints = [-32768, -16384, -1, 0, 1, 12345, 16384, 32767];
    const round = new DataView(encodeWav({ sampleRate: 8000, channels: [Float32Array.from(ints, (x) => (x < 0 ? x / 32768 : x / 32767))] }).buffer);
    expect(ints.map((_, i) => round.getInt16(44 + 2 * i, true))).toEqual(ints);
  });
});

describe("edits", () => {
  it("trims, reverses and mixes down", () => {
    const a = tone(8000);
    expect(trim(a, 0.25, 0.5).channels[0].length).toBe(2000);
    expect(trim(a, 0.9, 5).channels[0].length).toBe(800);
    expect(trim(a, 0.5, 0.2).channels[0].length).toBe(0);
    const r = reverse(a);
    expect(r.channels[1][0]).toBe(a.channels[1][7999]);
    const m = toMono(a);
    expect(m.channels).toHaveLength(1);
    expect(Math.max(...m.channels[0].map(Math.abs))).toBeCloseTo(0, 6); // opposite channels cancel
    expect(toMono(tone(10, 8000, 1)).channels[0]).toEqual(tone(10, 8000, 1).channels[0]);
  });

  it("fades in and out with linear and smooth curves", () => {
    const a: Audio = { sampleRate: 100, channels: [new Float32Array(1000).fill(1)] };
    const f = fade(a, 1, 2, "linear");
    expect(f.channels[0][0]).toBe(0);
    expect(f.channels[0][50]).toBeCloseTo(0.5);
    expect(f.channels[0][500]).toBe(1);
    expect(f.channels[0][999]).toBe(0);
    expect(f.channels[0][899]).toBeCloseTo(0.5);
    expect(fadeGain(0.5, "smooth")).toBeCloseTo(0.5);
    expect(fadeGain(0.1, "smooth")).toBeLessThan(0.1);
    expect(a.channels[0][0]).toBe(1); // input untouched
  });

  it("normalizes the peak to a target in dBFS", () => {
    const a = tone(4000);
    expect(toDb(peak(a))).toBeCloseTo(-6.02, 1);
    const { audio, gainDb } = normalize(a, -1);
    expect(toDb(peak(audio))).toBeCloseTo(-1, 5);
    expect(gainDb).toBeCloseTo(5.02, 1);
    expect(normalize({ sampleRate: 8000, channels: [new Float32Array(10)] }, -1).gainDb).toBe(0);
  });

  it("summarizes a waveform per bucket", () => {
    const w = waveform([Float32Array.of(0.1, -0.2, 0.3, -0.4)], 2);
    expect(Array.from(w.max).map((x) => +x.toFixed(2))).toEqual([0.1, 0.3]);
    expect(Array.from(w.min).map((x) => +x.toFixed(2))).toEqual([-0.2, -0.4]);
  });
});

describe("times", () => {
  it("parses seconds and m:ss and formats back", () => {
    expect(parseTime("75.5")).toBe(75.5);
    expect(parseTime("1:15,5")).toBe(75.5);
    expect(parseTime("1:02:03")).toBe(3723);
    expect(parseTime(".5")).toBe(0.5);
    expect(parseTime("1:75")).toBeNull();
    expect(parseTime("abc")).toBeNull();
    expect(parseTime("")).toBeNull();
    expect(formatTime(75.54)).toBe("1:15.5");
    expect(formatTime(59.96)).toBe("1:00.0");
    expect(formatTime(3723)).toBe("1:02:03.0");
  });
});
