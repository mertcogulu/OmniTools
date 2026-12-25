import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesReader } from "@/tools/video/container";
import { aacCodec, av1Codec, hevcCodec, vp9Codec } from "@/tools/video/remux/codec-string";
import * as C from "@/tools/video/remux/codecs";
import { readIso, readMkv } from "@/tools/video/remux/cross";
import { demuxIso, presentation } from "@/tools/video/remux/iso-demux";
import { demuxMkv } from "@/tools/video/remux/mkv";
import { writeMkv, writeMp4, type Frame, type Track } from "@/tools/video/remux/tracks";
import { cueText, place, wrap } from "@/tools/video/transcode/paint";
import { Resampler } from "@/tools/video/transcode/resample";
import { TimeStretcher } from "@/tools/video/transcode/stretch";
import { parseSubtitles } from "@/tools/video/transcode/subtitles";
import { avcLevel, candidates, drawMatrix, geometry, padded, untouched, videoBitrate, vp9Level } from "@/tools/video/transcode/choose";

const bytes = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/video/${name}`));
const tracksOf = async (name: string) => {
  const b = bytes(name);
  const read = bytesReader(b);
  const src = name.endsWith(".mp4") || name.endsWith(".mov") ? await readIso(read, await demuxIso(read, b.length)) : await readMkv(read, await demuxMkv(read, b.length));
  return src.items.filter((x): x is Track => !("reason" in x));
};
const apply = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]].map((v) => Math.round(v * 1000) / 1000);

describe("What the decoders are told", () => {
  it("builds WebCodecs codec strings and passes the WebM colour description on", async () => {
    const [vp8, opus] = await tracksOf("clip-vp8-opus.webm");
    expect(vp8.decode?.codec).toBe("vp8");
    // MediaRecorder's WebM says BT.709, full range, sRGB: without it the colours come out wrong.
    expect(vp8.decode?.colorSpace).toEqual({ primaries: "bt709", transfer: "iec61966-2-1", matrix: "bt709", fullRange: true });
    expect(opus.decode?.codec).toBe("opus");
    expect(C.opusPreSkip(opus.decode!.description!)).toBe(opus.decode!.description![10] | (opus.decode!.description![11] << 8));
    const [vp9] = await tracksOf("clip-vp9-opus.webm");
    expect(vp9.decode?.codec).toBe("vp09.00.10.08");
    // Chrome's H.264 in MKV has no CodecPrivate: the decoder gets start codes and no description.
    const [h264] = await tracksOf("clip-h264.mkv");
    expect(h264.decode).toMatchObject({ codec: "avc1.42C00C" });
    expect(h264.decode?.description).toBeUndefined();
    const [v, a] = await tracksOf("clip-h264-aac.mp4");
    expect(v.decode?.codec).toBe("avc1.42C00C");
    expect(v.decode?.description?.[0]).toBe(1);
    expect(a.decode?.codec).toBe("mp4a.40.2");
  });

  it("formats HEVC, AV1, VP9 and AAC codec strings as RFC 6381 says", () => {
    // hvcC of a Main profile, level 3.1 stream: general_profile_compatibility_flags 0x60000000.
    const hvcC = Uint8Array.of(1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93);
    expect(hevcCodec(hvcC)).toBe("hvc1.1.6.L93.90");
    expect(av1Codec(Uint8Array.of(0x81, 0x08, 0x0c, 0))).toBe("av01.0.08M.08");
    expect(vp9Codec(Uint8Array.of(1, 0, 0, 0, 2, 31, 0xa2, 1, 1, 1))).toBe("vp09.02.31.10");
    expect(aacCodec(Uint8Array.of(0x12, 0x10))).toBe("mp4a.40.2");
    expect(aacCodec(Uint8Array.of(0x2b, 0x92))).toBe("mp4a.40.5");
  });

  it("reads colour descriptions from colr and vpcC boxes", () => {
    const nclx = Uint8Array.of(...[0x6e, 0x63, 0x6c, 0x78], 0, 1, 0, 1, 0, 1, 0x80);
    expect(C.colourFromColr(nclx)).toEqual({ primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: true });
    const nclc = Uint8Array.of(...[0x6e, 0x63, 0x6c, 0x63], 0, 6, 0, 6, 0, 6);
    expect(C.colourFromColr(nclc)).toEqual({ primaries: "smpte170m", transfer: "smpte170m", matrix: "smpte170m" });
    expect(C.colourFromVpcc(Uint8Array.of(1, 0, 0, 0, 0, 10, 0x82, 2, 2, 2))).toEqual({ fullRange: false });
    expect(C.colourOf(2, 2, 2)).toBeUndefined();
  });
});

describe("Encoder choices", () => {
  it("picks the H.264 and VP9 level the picture needs", () => {
    expect(avcLevel(1280, 720, 30)).toBe(31);
    expect(avcLevel(1920, 1080, 30)).toBe(40);
    expect(avcLevel(1920, 1080, 60)).toBe(42);
    expect(avcLevel(3840, 2160, 30)).toBe(51);
    expect(avcLevel(3840, 2160, 60)).toBe(52);
    expect(vp9Level(1920, 1080)).toBe(40);
    expect(candidates("avc", 1920, 1080, 30)).toEqual(["avc1.640028", "avc1.4d0028", "avc1.42e028"]);
    expect(candidates("vp9", 640, 360, 30)).toEqual(["vp09.00.21.08"]);
  });

  it("never asks a preset for more bits than the source had, and keeps 'keep' near the source", () => {
    const source = 400_000;
    expect(videoBitrate("avc", "high", 1280, 720, 30, source)).toBeLessThanOrEqual(source * 0.9);
    expect(videoBitrate("avc", "small", 1280, 720, 30, source)).toBeLessThan(videoBitrate("avc", "high", 1280, 720, 30, source));
    expect(videoBitrate("avc", "keep", 1280, 720, 30, 2_000_000)).toBe(2_000_000);
    // Bounds: a starved source still gets a usable rate, a huge one is capped.
    expect(videoBitrate("avc", "keep", 1280, 720, 30, 10_000)).toBeGreaterThan(1_000_000);
    expect(videoBitrate("avc", "keep", 1280, 720, 30, 100_000_000)).toBeLessThan(10_000_000);
    expect(videoBitrate("vp9", "balanced", 1280, 720, 30, 0)).toBeLessThan(videoBitrate("avc", "balanced", 1280, 720, 30, 0));
  });

  it("turns, crops, flips and scales with one canvas transform", () => {
    // A phone video: 160 × 120 stored, shown turned 90° clockwise.
    const g = geometry({ shownWidth: 160, shownHeight: 120, rotation: 90 });
    expect([g.width, g.height]).toEqual([120, 160]);
    const m = drawMatrix(g);
    expect(apply(m, 0, 0)).toEqual([120, 0]); // top-left goes to the top-right
    expect(apply(m, 160, 120)).toEqual([0, 160]);
    const mirrored = drawMatrix(geometry({ shownWidth: 160, shownHeight: 120, rotation: 0, flipH: true }));
    expect(apply(mirrored, 0, 0)).toEqual([160, 0]);
    expect(apply(mirrored, 160, 120)).toEqual([0, 120]);
    const both = drawMatrix(geometry({ shownWidth: 160, shownHeight: 120, rotation: 0, flipH: true, flipV: true }));
    expect(apply(both, 0, 0)).toEqual([160, 120]);
    // Crop the middle and halve it: the crop's corners land on the output's corners.
    const c = geometry({ shownWidth: 160, shownHeight: 120, rotation: 0, crop: { x: 40, y: 20, width: 80, height: 60 }, fit: { width: 40, height: 40 } });
    expect([c.width, c.height]).toEqual([40, 30]);
    expect(apply(drawMatrix(c), 40, 20)).toEqual([0, 0]);
    expect(apply(drawMatrix(c), 120, 80)).toEqual([40, 30]);
    // Sizes are even, as 4:2:0 video needs, and a fit box never scales up.
    expect(geometry({ shownWidth: 161, shownHeight: 91, rotation: 0 }).width).toBe(162);
    expect(geometry({ shownWidth: 160, shownHeight: 120, rotation: 0, fit: { width: 999, height: 999 } }).width).toBe(160);
    expect(untouched(geometry({ shownWidth: 160, shownHeight: 120, rotation: 0 }), 160, 120)).toBe(true);
    expect(untouched(geometry({ shownWidth: 160, shownHeight: 120, rotation: 0, flipV: true }), 160, 120)).toBe(false);
    expect(untouched(geometry({ shownWidth: 160, shownHeight: 90, rotation: 0 }), 120, 90)).toBe(false); // non-square pixels
  });

  it("fits the picture into a padded output, centred between black bars", () => {
    // 160 × 120 into 9:16 at the same short side: 120 × 214, the picture 120 × 90 in the middle.
    const g = geometry({ shownWidth: 160, shownHeight: 120, rotation: 0, pad: { width: 120, height: 213.3 } });
    expect([g.width, g.height]).toEqual([120, 214]);
    expect(g.place).toEqual({ x: 0, y: 62, width: 120, height: 90 });
    expect(padded(g)).toBe(true);
    expect(untouched(g, 160, 120)).toBe(false);
    const m = drawMatrix(g);
    expect(apply(m, 0, 0)).toEqual([0, 62]);
    expect(apply(m, 160, 120)).toEqual([120, 152]);
    // Bars at the sides for a wider target; a phone video is turned first.
    const wide = geometry({ shownWidth: 160, shownHeight: 120, rotation: 90, pad: { width: 214, height: 120 } });
    expect(wide.place).toEqual({ x: 62, y: 0, width: 90, height: 120 });
    expect(apply(drawMatrix(wide), 0, 0)).toEqual([152, 0]);
    expect(padded(geometry({ shownWidth: 160, shownHeight: 120, rotation: 0 }))).toBe(false);
  });
});

describe("Writing newly encoded frames", () => {
  const frames = (n: number, step: number, shift = 0, size = 10): Frame[] =>
    Array.from({ length: n }, (_, k) => {
      const data = new Uint8Array(size + (k % 3)).fill(k + 1);
      return { pts: k * step - shift, dts: k * step - shift, dur: step, key: k % 5 === 0, size: data.length, data };
    });
  const base = { language: "und", width: 0, height: 0, displayWidth: 0, displayHeight: 0, rate: 0, channels: 0, bits: 0, precision: 0 };
  const video = (): Track => ({
    ...base,
    kind: "video",
    name: "H.264",
    frames: frames(25, 0.04),
    timescale: 90000,
    width: 160,
    height: 120,
    displayWidth: 160,
    displayHeight: 120,
    mp4: { entry: C.visualEntry("avc1", 160, 120, [C.box("avcC", Uint8Array.of(1, 0x42, 0xc0, 0x0c, 0xff, 0xe0, 0))]), format: "avc1" },
    mkv: { codec: "V_MPEG4/ISO/AVC", codecPrivate: Uint8Array.of(1, 0x42, 0xc0, 0x0c, 0xff, 0xe0, 0) },
  });
  // AAC frames from an encoder: 1024 samples each, the first 2112 samples are its priming.
  const aac = (): Track => ({
    ...base,
    kind: "audio",
    name: "AAC",
    frames: frames(50, 1024 / 48000, 2112 / 48000),
    timescale: 48000,
    rate: 48000,
    channels: 1,
    presentEnd: 1,
    mp4: { entry: C.audioEntry("mp4a", 1, 16, 48000, [C.esdsBox(0x40, Uint8Array.of(0x11, 0x88))]), format: "mp4a" },
    mkv: { codec: "A_AAC", codecPrivate: Uint8Array.of(0x11, 0x88) },
  });

  it("puts them in an MP4 with the priming hidden by an edit and the padding cut at the end", async () => {
    const v = video();
    const a = aac();
    const out = new Uint8Array(await writeMp4(new Blob([]), [v, a], { created: 0, keepTags: false }).arrayBuffer());
    const m = await demuxIso(bytesReader(out), out.length);
    const [mv, ma] = m.tracks;
    expect(mv.samples.count).toBe(25);
    expect(Array.from(out.subarray(mv.samples.offset[3], mv.samples.offset[3] + mv.samples.size[3]))).toEqual(Array.from(v.frames[3].data as Uint8Array));
    expect(mv.samples.key[5]).toBe(1);
    expect(mv.samples.key[6]).toBe(0);
    expect(presentation(mv, 24)).toBeCloseTo(0.96, 6);
    expect(ma.samples.count).toBe(50);
    expect(presentation(ma, 0)).toBeCloseTo(-2112 / 48000, 6);
    expect(ma.mediaStart).toBe(2112);
    expect(ma.presentEnd).toBeCloseTo(1, 3);
  });

  it("puts them in a WebM whose blocks carry the same bytes and times", async () => {
    const v = video();
    v.mkv = { codec: "V_VP9" };
    const out = new Uint8Array(await writeMkv(new Blob([]), [v], { doc: "webm", created: 0, keepTags: false }).arrayBuffer());
    expect(new TextDecoder().decode(out.subarray(0, 64))).toContain("webm");
    const f = await demuxMkv(bytesReader(out), out.length);
    const blocks = f.blocks.filter((b) => b.track === 1);
    expect(blocks.map((b) => b.time)).toEqual(v.frames.map((fr) => Math.round(fr.pts * 1000)));
    expect(blocks.filter((b) => b.key).length).toBe(5);
    expect(Array.from(out.subarray(blocks[7].data!, blocks[7].dataEnd!))).toEqual(Array.from(v.frames[7].data as Uint8Array));
  });
});

describe("Changing the speed of sound without changing its pitch", () => {
  const rate = 48000;
  const run = (speed: number, seconds: number) => {
    const total = rate * seconds;
    const s = new TimeStretcher(speed, rate, 2);
    const parts: Float32Array[][] = [];
    for (let at = 0; at < total; at += 4096) {
      const m = Math.min(4096, total - at);
      const l = new Float32Array(m);
      const r = new Float32Array(m);
      for (let i = 0; i < m; i++) {
        l[i] = 0.5 * Math.sin((2 * Math.PI * 440 * (at + i)) / rate);
        r[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * (at + i)) / rate);
      }
      parts.push(s.push([l, r]));
    }
    parts.push(s.finish());
    const join = (ch: number) => {
      const out = new Float32Array(parts.reduce((n, p) => n + p[ch].length, 0));
      let at = 0;
      for (const p of parts) out.set(p[ch], (at += p[ch].length) - p[ch].length);
      return out;
    };
    return [join(0), join(1)];
  };
  /** Frequency from upward zero crossings in the middle half. */
  const pitch = (a: Float32Array) => {
    const mid = a.subarray(a.length / 4, (3 * a.length) / 4);
    let n = 0;
    for (let i = 1; i < mid.length; i++) if (mid[i - 1] < 0 && mid[i] >= 0) n++;
    return n / (mid.length / rate);
  };
  const rms = (a: Float32Array) => Math.sqrt(a.subarray(4800, -4800).reduce((x, v) => x + v * v, 0) / (a.length - 9600));

  it.each([0.25, 0.5, 0.75, 1.5, 2, 4])("at %s× the length is divided and the tones and loudness stay", (speed) => {
    const [l, r] = run(speed, 4);
    expect(l.length).toBe(Math.round((rate * 4) / speed));
    expect(r.length).toBe(l.length);
    expect(Math.abs(pitch(l) - 440)).toBeLessThan(3);
    expect(Math.abs(pitch(r) - 1000)).toBeLessThan(3);
    expect(rms(l)).toBeCloseTo(0.5 / Math.SQRT2, 2);
    // No fade in at the start.
    expect(Math.abs(l[12] - 0.5 * Math.sin((2 * Math.PI * 440 * 12) / rate))).toBeLessThan(1e-6);
  });
});

describe("Subtitles and watermarks", () => {
  it("reads SubRip with styling tags, entities and a byte-order mark", () => {
    const srt = "\ufeff1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i> &amp; welcome\r\n{\\an8}second line\r\n\r\n2\r\n00:01:02,250 --> 00:01:04,000\r\nMerhaba dünya\r\n\r\n3\r\n00:00:05,000 --> 00:00:04,000\r\nbackwards, dropped\r\n";
    expect(parseSubtitles(srt)).toEqual([
      { start: 1.5, end: 3, text: "Hello & welcome\nsecond line" },
      { start: 62.25, end: 64, text: "Merhaba dünya" },
    ]);
  });

  it("reads WebVTT with short times, cue settings, identifiers and notes", () => {
    const vtt = "WEBVTT - demo\n\nNOTE made by hand\n\nintro\n00:01.000 --> 00:02.500 align:start line:10%\n<v Ana>Привет</v>\n\n01:00:00.000 --> 01:00:01.000\n<c.yellow>late</c> &#x1F600;\n";
    expect(parseSubtitles(vtt)).toEqual([
      { start: 1, end: 2.5, text: "Привет" },
      { start: 3600, end: 3601, text: "late 😀" },
    ]);
    expect(parseSubtitles("not subtitles at all")).toEqual([]);
  });

  it("shows every cue running at a moment, and wraps long lines", () => {
    const cues = [{ start: 0, end: 2, text: "a" }, { start: 1, end: 3, text: "b" }];
    expect(cueText(cues, 0.5)).toBe("a");
    expect(cueText(cues, 1.5)).toBe("a\nb");
    expect(cueText(cues, 2)).toBe("b");
    expect(cueText(cues, 3)).toBe("");
    const ctx = { measureText: (t: string) => ({ width: t.length * 10 }) } as unknown as CanvasRenderingContext2D;
    expect(wrap(ctx, "one two three four", 100)).toEqual(["one two", "three four"]);
    expect(wrap(ctx, "short\nsupercalifragilistic", 100)).toEqual(["short", "supercalifragilistic"]);
  });

  it("places a watermark in each of the nine spots, inside the margin", () => {
    expect(place("tl", 1000, 500, 100, 50, 20)).toEqual({ x: 20, y: 20 });
    expect(place("mc", 1000, 500, 100, 50, 20)).toEqual({ x: 450, y: 225 });
    expect(place("br", 1000, 500, 100, 50, 20)).toEqual({ x: 880, y: 430 });
    expect(place("tc", 1000, 500, 100, 50, 20)).toEqual({ x: 450, y: 20 });
    expect(place("ml", 1000, 500, 100, 50, 20)).toEqual({ x: 20, y: 225 });
  });
});

describe("Resampler (merging clips with different sample rates)", () => {
  const tone = (rate: number, hz: number, secs: number) => Float32Array.from({ length: Math.round(rate * secs) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
  const run = (from: number, to: number, input: Float32Array, block = 1000) => {
    const r = new Resampler(from, to, 1);
    const parts: Float32Array[] = [];
    for (let i = 0; i < input.length; i += block) parts.push(r.push([input.subarray(i, i + block)])[0]);
    parts.push(r.finish()[0]);
    const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };
  const crossings = (p: Float32Array, rate: number) => {
    let z = 0;
    for (let i = 1; i < p.length; i++) if (p[i - 1] < 0 && p[i] >= 0) z++;
    return (z * rate) / p.length;
  };
  const rms = (p: Float32Array) => Math.sqrt(p.reduce((s, v) => s + v * v, 0) / p.length);

  it.each([
    [44100, 48000, 1000],
    [48000, 44100, 1000],
    [22050, 48000, 440],
    [48000, 16000, 440],
  ])("%i Hz to %i Hz keeps a %i Hz tone, its loudness and the exact length", (from, to, hz) => {
    const input = tone(from, hz, 2);
    const out = run(from, to, input);
    expect(out.length).toBe(Math.round((input.length * to) / from));
    const mid = out.subarray(Math.round(to * 0.2), Math.round(to * 1.8));
    expect(Math.abs(crossings(mid, to) - hz)).toBeLessThan(2);
    expect(rms(mid)).toBeCloseTo(rms(input), 2);
  });

  it("filters out what the lower rate can't hold instead of folding it back", () => {
    const out = run(48000, 16000, tone(48000, 12000, 1));
    expect(rms(out.subarray(1600, 14400))).toBeLessThan(0.005);
  });

  it("gives the same result whatever the block sizes", () => {
    const input = tone(44100, 700, 0.5);
    const a = run(44100, 48000, input, 64);
    const b = run(44100, 48000, input, 5000);
    expect(a.length).toBe(b.length);
    expect(Math.max(...a.map((v, i) => Math.abs(v - b[i])))).toBeLessThan(1e-5);
  });
});
