import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesReader } from "@/tools/video/container";
import { adtsConfig, frameHeader, splitFrames } from "@/tools/video/avi/audio-frames";
import { demuxAvi, fourcc, u32le } from "@/tools/video/avi/avi-read";
import { aviSource } from "@/tools/video/avi/avi-tracks";
import { bitmapInfo, waveFormat, writeAvi, type OutChunk, type OutStream } from "@/tools/video/avi/avi-write";
import { annexBParameterSets, aviToMp4, mp4ToAvi, rational } from "@/tools/video/avi/convert";
import { assignTimes, mpeg4DisplayOrder, timeIncrementBits } from "@/tools/video/avi/order";
import { decodeImaAdpcm, decodeMsAdpcm, msAdpcmCoefficients, STANDARD_DHT, withHuffmanTables } from "@/tools/video/avi/soft-decode";
import { readEntry } from "@/tools/video/remux/codecs";
import { demuxIso, presentation, type IsoMovie } from "@/tools/video/remux/iso-demux";
import type { Track } from "@/tools/video/remux/tracks";

const bytes = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/video/${name}`));
const out = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const iso = (b: Uint8Array) => demuxIso(bytesReader(b), b.length);
const avi = (b: Uint8Array) => demuxAvi(bytesReader(b), b.length);
const isoFrames = (b: Uint8Array, m: IsoMovie, kind: string) => {
  const t = m.tracks.find((x) => x.kind === kind)!;
  return Array.from({ length: t.samples.count }, (_, i) => b.subarray(t.samples.offset[i], t.samples.offset[i] + t.samples.size[i]));
};
const chunkData = (b: Uint8Array, c: { offset: number; size: number }) => b.subarray(c.offset, c.offset + c.size);
const tracksOf = (items: unknown[]) => items.filter((x): x is Track => !(x as { reason?: string }).reason);

/** Positions of the top-level chunks and lists of a RIFF file, as "id" or "LIST:type". */
function riffOutline(b: Uint8Array) {
  const out: string[] = [];
  const walk = (start: number, end: number, depth: number) => {
    for (let p = start; p + 8 <= end; ) {
      const id = fourcc(b, p);
      const len = u32le(b, p + 4);
      if (id === "RIFF" || id === "LIST") {
        out.push(`${"  ".repeat(depth)}${id}:${fourcc(b, p + 8)}`);
        if (fourcc(b, p + 8) !== "movi") walk(p + 12, p + 8 + len, depth + 1);
        else out.push(`${"  ".repeat(depth + 1)}…`);
      } else out.push(`${"  ".repeat(depth)}${id}`);
      p += 8 + len + (len & 1);
    }
  };
  walk(0, b.length, 0);
  return out;
}

class BitWriter {
  private bits: number[] = [];
  put(v: number, n: number) {
    for (let i = n - 1; i >= 0; i--) this.bits.push((v >> i) & 1);
    return this;
  }
  done() {
    // Stuffing to a byte boundary: a zero, then ones.
    for (let first = true; this.bits.length % 8; first = false) this.bits.push(first ? 0 : 1);
    const out = new Uint8Array(this.bits.length / 8);
    this.bits.forEach((b, k) => (out[k >> 3] |= b << (7 - (k & 7))));
    return out;
  }
}
const join = (...a: Uint8Array[]) => {
  const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0));
  let p = 0;
  for (const x of a) {
    out.set(x, p);
    p += x.length;
  }
  return out;
};

describe("MP4 to AVI", () => {
  it("copies H.264 as Annex B and AAC as it is, with OpenDML and legacy indexes", async () => {
    const src = bytes("clip-gop.mp4");
    const m = await iso(src);
    const r = await mp4ToAvi(new Blob([src]), { pcm: false });
    expect(r.left).toEqual([]);
    expect(r.video).toMatchObject({ codec: "H.264", copied: true, width: 160, height: 120 });
    expect(r.audio).toEqual([{ codec: "AAC", copied: true }]);
    expect(r.dropped).toBe(0);
    const o = await out(r.blob);
    expect(riffOutline(o)).toEqual([
      "RIFF:AVI ",
      "  LIST:hdrl",
      "    avih",
      "    LIST:strl",
      "      strh",
      "      strf",
      "      indx",
      "    LIST:strl",
      "      strh",
      "      strf",
      "      indx",
      "    LIST:odml",
      "      dmlh",
      "  LIST:movi",
      "    …",
      "  idx1",
    ]);
    const f = await avi(o);
    expect(f.indexed).toBe(true);
    expect(f.streams.map((s) => [s.type, s.handler])).toEqual([
      ["vids", "H264"],
      ["auds", ""],
    ]);
    const v = m.tracks[0];
    const order = Array.from({ length: v.samples.count }, (_, k) => k);
    expect(f.streams[0].chunks).toHaveLength(v.samples.count);
    // Every frame starts with a start code; keyframes carry the parameter sets first.
    const avcC = readEntry(v.stsd, "video").children.get("avcC")!;
    const params = annexBParameterSets(avcC);
    f.streams[0].chunks.forEach((c, k) => {
      const d = chunkData(o, c);
      expect(Array.from(d.subarray(0, 4))).toEqual([0, 0, 0, 1]);
      expect(c.key).toBe(!!v.samples.key[order[k]]);
      if (c.key) expect(d.subarray(0, params.length)).toEqual(params);
    });
    // The AAC frames are the MP4's, one per chunk, and the format carries the decoder configuration.
    expect(f.streams[1].chunks.map((c) => chunkData(o, c))).toEqual(isoFrames(src, m, "audio"));
    const wf = f.streams[1].format;
    expect(wf[0] | (wf[1] << 8)).toBe(0xff);
    expect(f.streams[1].sampleSize).toBe(0);
    expect(f.streams[1].scale).toBe(1024);
  });

  it("reads the same chunks through the OpenDML index, idx1 alone, or a walk through the data", async () => {
    const o = await out((await mp4ToAvi(new Blob([bytes("clip-gop.mp4")]), { pcm: false })).blob);
    const want = (await avi(o)).streams.map((s) => s.chunks.map((c) => [c.offset, c.size]));
    // Without super indexes (entry counts zeroed) the idx1 index is read.
    const noIndx = o.slice();
    for (let p = 0; p + 4 < 4096; p++) if (fourcc(noIndx, p) === "indx") noIndx.fill(0, p + 12, p + 16);
    const a = await avi(noIndx);
    expect(a.indexed).toBe(true);
    expect(a.streams.map((s) => s.chunks.map((c) => [c.offset, c.size]))).toEqual(want);
    // Without either, the movi list is walked.
    const none = noIndx.slice();
    for (let p = none.length - 8; p > 0; p--)
      if (fourcc(none, p) === "idx1") {
        none.set([74, 85, 78, 75], p);
        break;
      }
    const w = await avi(none);
    expect(w.indexed).toBe(false);
    expect(w.streams.map((s) => s.chunks.map((c) => [c.offset, c.size]))).toEqual(want);
  });

  it("starts AVIX parts when a RIFF would pass its size limit, with an index in each", async () => {
    const payload = (n: number, k: number) => Uint8Array.from({ length: n }, (_, j) => (j + k) & 0xff);
    const streams: OutStream[] = [
      { type: "vids", handler: "H264", scale: 1, rate: 25, sampleSize: 0, format: bitmapInfo(64, 48, "H264"), width: 64, height: 48 },
      { type: "auds", handler: "", scale: 1, rate: 8000, sampleSize: 2, format: waveFormat(1, 1, 8000, 16000, 2, 16) },
    ];
    const chunks: OutChunk[] = [];
    for (let k = 0; k < 60; k++) {
      chunks.push({ stream: 0, size: 3001 + k, key: k % 10 === 0, duration: 1, parts: [payload(3001 + k, k)] });
      chunks.push({ stream: 1, size: 640, key: true, duration: 320, parts: [payload(640, k + 7)] });
    }
    const o = await out(writeAvi(new Blob([]), streams, chunks, 40000, 64 * 1024));
    const outline = riffOutline(o).filter((x) => !x.startsWith(" "));
    expect(outline[0]).toBe("RIFF:AVI ");
    expect(outline.filter((x) => x === "RIFF:AVIX").length).toBeGreaterThan(1);
    const f = await avi(o);
    expect(f.indexed).toBe(true);
    const got = f.streams.map((s) => s.chunks.map((c) => chunkData(o, c)));
    expect(got[0]).toEqual(chunks.filter((c) => c.stream === 0).map((c) => c.parts[0]));
    expect(got[1]).toEqual(chunks.filter((c) => c.stream === 1).map((c) => c.parts[0]));
    expect(f.streams[0].chunks.map((c) => c.key)).toEqual(chunks.filter((c) => c.stream === 0).map((c) => c.key));
    // Each RIFF stays under the limit; strh lengths count every part.
    for (let p = 0; p < o.length; p += 8 + u32le(o, p + 4)) expect(u32le(o, p + 4) + 8).toBeLessThanOrEqual(64 * 1024);
    expect(f.streams[0].length).toBe(60);
    expect(f.streams[1].length).toBe(60 * 320);
  });

  it("frame rates as AVI rates", () => {
    expect(rational(1001 / 30000, 30000)).toEqual({ rate: 30000, scale: 1001 });
    expect(rational(1 / 25, 12800)).toEqual({ rate: 25, scale: 1 });
    expect(rational(1 / 30, 90000)).toEqual({ rate: 30, scale: 1 });
  });
});

describe("AVI to MP4", () => {
  it("gives H.264 frames back their B-frame display times from the picture order counts", async () => {
    const src = bytes("clip-gop.mp4");
    const m = await iso(src);
    const a = await out((await mp4ToAvi(new Blob([src]), { pcm: false })).blob);
    const r = await aviToMp4(new Blob([a]));
    expect(r.left).toEqual([]);
    expect(r.indexed).toBe(true);
    expect(r.video).toMatchObject({ codec: "H.264", copied: true });
    expect(r.audio).toEqual([{ codec: "AAC", copied: true }]);
    const o = await out(r.blob);
    const bm = await iso(o);
    expect(bm.tracks.map((t) => t.format)).toEqual(["avc1", "mp4a"]);
    // The parameter sets go back into the sample entry; the frames are the source's.
    expect(isoFrames(o, bm, "video")).toEqual(isoFrames(src, m, "video"));
    const [v, bv] = [m.tracks[0], bm.tracks[0]];
    const shown = (t: typeof v) => Array.from({ length: t.samples.count }, (_, k) => presentation(t, k));
    // AVI has one frame rate: the recorder's jittery times land on its 30 fps grid, in the same order.
    const s0 = Math.min(...shown(v));
    const b0 = Math.min(...shown(bv));
    const rank = (t: number[]) => t.map((x) => t.filter((y) => y < x).length);
    expect(rank(shown(bv))).toEqual(rank(shown(v)));
    shown(v).forEach((t, k) => expect(Math.abs(shown(bv)[k] - b0 - (t - s0))).toBeLessThan(1 / 60));
    shown(bv).forEach((t) => expect(Math.abs(t * 30 - Math.round(t * 30))).toBeLessThan(1e-3));
    expect(bv.samples.key).toEqual(v.samples.key);
    expect(isoFrames(o, bm, "audio")).toEqual(isoFrames(src, m, "audio"));
  });

  it("describes Motion JPEG and PCM for encoding, and lists what MP4 cannot take", async () => {
    const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, 0xff, 0xda, 0, 2, 0xff, 0xd9);
    const streams: OutStream[] = [
      { type: "vids", handler: "MJPG", scale: 1, rate: 10, sampleSize: 0, format: bitmapInfo(16, 16, "MJPG"), width: 16, height: 16 },
      { type: "auds", handler: "", scale: 1, rate: 8000, sampleSize: 2, format: waveFormat(1, 1, 8000, 16000, 2, 16) },
      { type: "auds", handler: "", scale: 1, rate: 8000, sampleSize: 33, format: waveFormat(0x31, 1, 8000, 1625, 65, 0) },
    ];
    const chunks: OutChunk[] = [];
    for (let k = 0; k < 5; k++) {
      chunks.push({ stream: 0, size: jpeg.length, key: true, duration: 1, parts: [jpeg] });
      chunks.push({ stream: 1, size: 1600, key: true, duration: 800, parts: [new Uint8Array(1600)] });
      chunks.push({ stream: 2, size: 65, key: true, duration: 1, parts: [new Uint8Array(65)] });
    }
    const o = await out(writeAvi(new Blob([]), streams, chunks, 100000));
    const src = await aviSource(bytesReader(o), await avi(o));
    const [v, pcm] = tracksOf(src.items);
    expect(v).toMatchObject({ name: "Motion JPEG", mp4: null, decode: { codec: "x-mjpeg" }, width: 16, height: 16 });
    expect(v.frames.map((f) => f.pts)).toEqual([0, 0.1, 0.2, 0.30000000000000004, 0.4]);
    expect(pcm).toMatchObject({ name: "PCM", mp4: null, rate: 8000, channels: 1, decode: { codec: "x-pcm-s16" } });
    expect(pcm.frames.map((f) => f.pts)).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
    expect(src.items[2]).toEqual({ kind: "audio", codec: "GSM 6.10", reason: "codec" });
  });

  it("splits a packed MPEG-4 Part 2 chunk and shows its B-VOP before the P-VOP", async () => {
    // A video object layer with vop_time_increment_resolution 25 (5-bit increments).
    const vol = join(
      Uint8Array.of(0, 0, 1, 0xb0, 1, 0, 0, 1, 0xb5, 9, 0, 0, 1, 0, 0, 0, 1, 0x20),
      new BitWriter().put(0, 1).put(1, 8).put(0, 1).put(1, 4).put(0, 1).put(0, 2).put(1, 1).put(25, 16).put(1, 1).put(0, 1).put(1, 1).put(160, 13).put(1, 1).put(120, 13).put(1, 1).done(),
    );
    expect(timeIncrementBits(vol)).toBe(5);
    const vop = (type: number, inc: number, coded: number, payload: number) => join(Uint8Array.of(0, 0, 1, 0xb6), new BitWriter().put(type, 2).put(0, 1).put(1, 1).put(inc, 5).put(1, 1).put(coded, 1).done(), new Uint8Array(payload).fill(type + 1));
    const I = vop(0, 0, 1, 40);
    const P = vop(1, 2, 1, 20);
    const B = vop(2, 1, 1, 10);
    const N = vop(1, 2, 0, 0);
    const P2 = vop(1, 3, 1, 20);
    const frames = [join(vol, I), join(P, B), N, P2];
    const streams: OutStream[] = [{ type: "vids", handler: "XVID", scale: 1, rate: 25, sampleSize: 0, format: bitmapInfo(160, 120, "XVID"), width: 160, height: 120 }];
    const o = await out(writeAvi(new Blob([]), streams, frames.map((d, k) => ({ stream: 0, size: d.length, key: k === 0, duration: 1, parts: [d] })), 40000));
    const f = await avi(o);
    const [t] = tracksOf((await aviSource(bytesReader(o), f)).items);
    expect(t.name).toBe("MPEG-4 Part 2");
    expect(t.mp4?.format).toBe("mp4v");
    const data = t.frames.map((fr) => {
      const [s, e] = fr.data as [number, number];
      return o.subarray(s, e);
    });
    expect(data).toEqual([join(vol, I), P, B, P2]);
    expect(t.frames.map((fr) => Math.round(fr.pts * 25))).toEqual([0, 2, 1, 3]);
    expect(t.frames.map((fr) => fr.key)).toEqual([true, false, false, false]);
    expect(mpeg4DisplayOrder([0, 1, 2, 2, 1, 2])).toEqual([0, 2, 3, 1, 5, 4]);
    expect(assignTimes([0, 2, 1], [0, 1, 2])).toEqual([0, 2, 1]);
  });

  it("cuts MP3, AC-3 and ADTS sound into frames across chunk boundaries", async () => {
    // MPEG-1 layer III, 128 kbit/s, 44.1 kHz: 417 or 418 bytes a frame.
    const mp3 = (pad: number) => join(Uint8Array.of(0xff, 0xfb, 0x90 | (pad << 1), 0x44), new Uint8Array(413 + pad).fill(0x11));
    const stream = join(mp3(0), mp3(1), mp3(0), mp3(1), mp3(0));
    expect(frameHeader(stream, 0, "mpeg")).toMatchObject({ length: 417, samples: 1152, rate: 44100, channels: 2, layer: 3 });
    // Chunks of 300 bytes, each after an 8-byte chunk header.
    const parts: Uint8Array[] = [];
    const chunks: { offset: number; size: number; key: boolean }[] = [];
    for (let p = 0; p < stream.length; p += 300) {
      parts.push(new Uint8Array(8), stream.subarray(p, p + 300));
    }
    const laid = join(...parts);
    for (let p = 0, at = 8; p < stream.length; p += 300, at += 308) chunks.push({ offset: at, size: Math.min(300, stream.length - p), key: true });
    const r = await splitFrames(bytesReader(laid), chunks, "mpeg");
    expect(r.frames.map((x) => x.size)).toEqual([417, 418, 417, 418, 417]);
    const back = r.frames.map((x) => join(...x.parts.map(([s, e]) => laid.subarray(s, e))));
    expect(back).toEqual([mp3(0), mp3(1), mp3(0), mp3(1), mp3(0)]);
    expect([r.rate, r.channels, r.layer]).toEqual([44100, 2, 3]);

    // AC-3: 48 kHz, frmsizecod 8 (256 bytes), bsid 8, 2/0.
    const ac3 = join(Uint8Array.of(0x0b, 0x77, 0, 0, 0x08, 0x40, 0x40), new Uint8Array(249));
    const a = await splitFrames(bytesReader(join(ac3, ac3, ac3)), [{ offset: 0, size: 500, key: true }, { offset: 500, size: 268, key: true }], "ac3");
    expect(a.frames.map((x) => [x.size, x.samples])).toEqual([
      [256, 1536],
      [256, 1536],
      [256, 1536],
    ]);
    expect(a.rate).toBe(48000);

    // ADTS: the 7-byte header is left out of each frame.
    const adts = (n: number) => join(Uint8Array.of(0xff, 0xf1, 0x50, 0x80, (n >> 3) & 0xff, ((n & 7) << 5) | 0x1f, 0xfc), new Uint8Array(n - 7).fill(5));
    const d = await splitFrames(bytesReader(join(adts(100), adts(120))), [{ offset: 0, size: 220, key: true }], "adts");
    expect(d.frames.map((x) => x.parts)).toEqual([[[7, 100]], [[107, 220]]]);
    expect(Array.from(adtsConfig(adts(100)))).toEqual([0x12, 0x10]);
  });
});

describe("Sound framing of large chunks", () => {
  it("reads a sound chunk larger than the read window", async () => {
    const frame = join(Uint8Array.of(0xff, 0xfb, 0x90, 0x44), new Uint8Array(413).fill(0x22));
    const count = 22000;
    const big = new Uint8Array(frame.length * count + 8);
    for (let k = 0; k < count; k++) big.set(frame, 8 + k * frame.length);
    const r = await splitFrames(bytesReader(big), [{ offset: 8, size: frame.length * count, key: true }], "mpeg");
    expect(r.frames).toHaveLength(count);
    expect(r.frames[count - 1].parts).toEqual([[8 + (count - 1) * 417, 8 + count * 417]]);
  });
});

describe("Sound and picture decoders for AVI", () => {
  const sine = (n: number, amp = 12000) => Int16Array.from({ length: n }, (_, k) => Math.round(amp * Math.sin((2 * Math.PI * 440 * k) / 8000)));
  const snr = (a: Int16Array, b: Int16Array) => {
    let sig = 0;
    let err = 0;
    for (let k = 0; k < a.length; k++) {
      sig += a[k] ** 2;
      err += (a[k] - b[k]) ** 2;
    }
    return 10 * Math.log10(sig / Math.max(1, err));
  };
  const STEPS = [
    7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
    1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
  ];
  const INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];

  it("decodes IMA ADPCM blocks (mono, 256-byte blocks of 505 samples)", () => {
    const x = sine(505 * 3);
    const block = 256;
    const enc = new Uint8Array(block * 3);
    const made = new Int16Array(505 * 3);
    let index = 0;
    for (let b = 0; b < 3; b++) {
      let pred = x[b * 505];
      made[b * 505] = pred;
      const o = b * block;
      enc[o] = pred & 0xff;
      enc[o + 1] = (pred >> 8) & 0xff;
      enc[o + 2] = index;
      for (let k = 1; k < 505; k++) {
        const step = STEPS[index];
        let diff = x[b * 505 + k] - pred;
        let nib = 0;
        if (diff < 0) {
          nib = 8;
          diff = -diff;
        }
        let vpdiff = step >> 3;
        if (diff >= step) {
          nib |= 4;
          diff -= step;
          vpdiff += step;
        }
        if (diff >= step >> 1) {
          nib |= 2;
          diff -= step >> 1;
          vpdiff += step >> 1;
        }
        if (diff >= step >> 2) {
          nib |= 1;
          vpdiff += step >> 2;
        }
        pred = Math.max(-32768, Math.min(32767, nib & 8 ? pred - vpdiff : pred + vpdiff));
        index = Math.max(0, Math.min(88, index + INDEX[nib & 7]));
        made[b * 505 + k] = pred;
        const at = o + 4 + ((k - 1) >> 1);
        enc[at] |= (k - 1) & 1 ? nib << 4 : nib;
      }
    }
    const y = decodeImaAdpcm(enc, 1, block);
    expect(y).toEqual(made);
    expect(snr(x, y)).toBeGreaterThan(15);
  });

  it("decodes Microsoft ADPCM blocks with the format's coefficients", () => {
    const coefs = msAdpcmCoefficients(waveFormat(2, 1, 8000, 4096, 256, 4, new Uint8Array(32)));
    expect(coefs[1]).toEqual([512, -256]);
    const x = sine(500 * 2);
    const block = 256;
    const per = (block - 7) * 2 + 2;
    expect(per).toBe(500);
    const ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];
    const enc = new Uint8Array(block * 2);
    const made = new Int16Array(per * 2);
    for (let b = 0; b < 2; b++) {
      made[b * per] = x[b * per];
      made[b * per + 1] = x[b * per + 1];
      const o = b * block;
      const [c1, c2] = coefs[1];
      let delta = 64;
      let s2 = x[b * per];
      let s1 = x[b * per + 1];
      const v = new DataView(enc.buffer);
      enc[o] = 1;
      v.setInt16(o + 1, delta, true);
      v.setInt16(o + 3, s1, true);
      v.setInt16(o + 5, s2, true);
      for (let k = 2; k < per; k++) {
        const pred = (s1 * c1 + s2 * c2) >> 8;
        const nib = Math.max(-8, Math.min(7, Math.round((x[b * per + k] - pred) / delta)));
        const value = Math.max(-32768, Math.min(32767, pred + nib * delta));
        s2 = s1;
        s1 = value;
        made[b * per + k] = value;
        delta = Math.max(16, (ADAPT[nib & 15] * delta) >> 8);
        const at = o + 7 + ((k - 2) >> 1);
        enc[at] |= (k - 2) & 1 ? nib & 15 : (nib & 15) << 4;
      }
    }
    const y = decodeMsAdpcm(enc, 1, block, coefs);
    expect(y).toEqual(made);
    expect(snr(x, y)).toBeGreaterThan(20);
  });

  it("puts the standard Huffman tables into Motion JPEG frames that leave them out", () => {
    const sos = Uint8Array.of(0xff, 0xda, 0, 2);
    const noTables = join(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0x41, 0x56), sos, Uint8Array.of(1, 2, 0xff, 0xd9));
    const fixed = withHuffmanTables(noTables);
    expect(fixed.length).toBe(noTables.length + STANDARD_DHT.length);
    expect(fixed.subarray(8, 8 + STANDARD_DHT.length)).toEqual(STANDARD_DHT);
    expect(fixed.subarray(8 + STANDARD_DHT.length)).toEqual(noTables.subarray(8));
    // 4 tables: 2 × (1 + 16 + 12) for DC, 2 × (1 + 16 + 162) for AC, plus the marker and length.
    expect(STANDARD_DHT.length).toBe(4 + 2 * 29 + 2 * 179);
    const withTables = join(Uint8Array.of(0xff, 0xd8), STANDARD_DHT, sos, Uint8Array.of(0xff, 0xd9));
    expect(withHuffmanTables(withTables)).toBe(withTables);
  });
});
