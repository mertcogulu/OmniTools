import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesReader, readVideoInfo } from "@/tools/video/container";
import { ascii, u32 } from "@/tools/video/remux/bytes";
import { readEntry } from "@/tools/video/remux/codecs";
import { mkvToMp4, mp4ToMkv } from "@/tools/video/remux/cross";
import { demuxIso, presentation, type IsoMovie } from "@/tools/video/remux/iso-demux";
import { rotateIso } from "@/tools/video/remux/iso-ops";
import { demuxMkv, laceOf, type MkvFile } from "@/tools/video/remux/mkv";
import { convert } from "@/tools/video/remux/run";

const bytes = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/video/${name}`));
const out = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const iso = (b: Uint8Array) => demuxIso(bytesReader(b), b.length);
const mkv = (b: Uint8Array) => demuxMkv(bytesReader(b), b.length);
const toMp4 = async (b: Uint8Array<ArrayBuffer>, keepTags = true) => out((await mkvToMp4(new Blob([b]), bytesReader(b), await mkv(b), keepTags)).blob);
const toMkv = async (b: Uint8Array<ArrayBuffer>, keepTags = true) => mp4ToMkv(new Blob([b]), bytesReader(b), await iso(b), keepTags);
/** Coded frames of a Matroska track, in file order. */
const mkvFrames = (b: Uint8Array, f: MkvFile, track: number) => f.blocks.filter((x) => x.track === track).map((x) => b.subarray(x.data!, x.dataEnd!));
const isoFrames = (b: Uint8Array, m: IsoMovie, kind: string) => {
  const t = m.tracks.find((x) => x.kind === kind)!;
  return Array.from({ length: t.samples.count }, (_, i) => b.subarray(t.samples.offset[i], t.samples.offset[i] + t.samples.size[i]));
};
const infoHas = (f: MkvFile, id: number[]) => f.info.join(",").includes(id.join(","));

describe("MKV / WebM to MP4", () => {
  it("moves VP9 and Opus across unchanged, with their MP4 configuration boxes", async () => {
    const src = bytes("clip-vp9-opus.webm");
    const f = await mkv(src);
    const o = await toMp4(src);
    expect(ascii(o, 4, 4)).toBe("ftyp");
    const m = await iso(o);
    expect(m.tracks.map((t) => t.format)).toEqual(["vp09", "Opus"]);
    expect(isoFrames(o, m, "video")).toEqual(mkvFrames(src, f, 1));
    expect(isoFrames(o, m, "audio")).toEqual(mkvFrames(src, f, 2));
    const v = readEntry(m.tracks[0].stsd, "video");
    expect([v.width, v.height]).toEqual([160, 120]);
    // Profile 0, level 1, 8-bit 4:2:0, full range (as the recorder's keyframe header says).
    expect(Array.from(v.children.get("vpcC")!.subarray(4, 7))).toEqual([0, 10, 0x83]);
    const a = readEntry(m.tracks[1].stsd, "audio");
    expect(Array.from(a.children.get("dOps")!.subarray(0, 8))).toEqual([0, 2, 0, 0, 0, 0, 0xbb, 0x80]);
    // The sound starts when it starts in the recording: an empty edit, not a shifted timeline.
    expect(m.tracks[1].emptyStart).toBeCloseTo(0.073, 3);
    const info = await readVideoInfo(bytesReader(o), o.length);
    expect(info.duration).toBeCloseTo(2.073, 2);
  });

  it("rewrites Chrome's start-code H.264 into length-prefixed NAL units with an avcC", async () => {
    const src = bytes("clip-h264.mkv");
    const f = await mkv(src);
    const o = await toMp4(src);
    const m = await iso(o);
    const v = m.tracks[0];
    expect(v.format).toBe("avc1");
    const avcC = readEntry(v.stsd, "video").children.get("avcC")!;
    expect(Array.from(avcC.subarray(0, 2))).toEqual([1, 0x42]); // version 1, Baseline profile
    const source = mkvFrames(src, f, 1);
    isoFrames(o, m, "video").forEach((sample, i) => {
      const types: number[] = [];
      let p = 0;
      while (p < sample.length) {
        const n = u32(sample, p);
        const nal = sample.subarray(p + 4, p + 4 + n);
        types.push(nal[0] & 0x1f);
        // Every NAL unit is the source's, byte for byte, without its start code.
        const at = source[i].join(",").indexOf(nal.slice(0, 16).join(","));
        expect(at).toBeGreaterThanOrEqual(0);
        p += 4 + n;
      }
      expect(p).toBe(sample.length);
      expect(types.some((t) => t === 7 || t === 8)).toBe(false); // parameter sets live in avcC
      if (v.samples.key[i]) expect(types).toContain(5);
    });
  });

  it("refuses VP8, which MP4 cannot hold", async () => {
    const r = await convert({ file: new File([bytes("clip-vp8-opus.webm")], "a.webm"), target: "mp4", keepTags: true });
    expect(r.error).toBe("codec");
    expect(r.detail).toBe("VP8");
  });
});

describe("MP4 / MOV to MKV", () => {
  it("keeps B-frame presentation times, the codec configuration and the last frame's duration", async () => {
    const src = bytes("clip-gop.mp4");
    const m = await iso(src);
    const r = await toMkv(src);
    expect(r.left).toEqual([]);
    const o = await out(r.blob);
    const f = await mkv(o);
    expect(f.tracks.map((t) => t.codec)).toEqual(["V_MPEG4/ISO/AVC", "A_AAC"]);
    const v = m.tracks[0];
    const times = f.blocks.filter((b) => b.track === 1).map((b) => b.time);
    expect(times).toEqual(Array.from({ length: v.samples.count }, (_, i) => Math.round(presentation(v, i) * 1000)));
    expect(mkvFrames(o, f, 1)).toEqual(isoFrames(src, m, "video"));
    const avcC = readEntry(v.stsd, "video").children.get("avcC")!;
    expect(f.tracks[0].raw.join(",")).toContain(avcC.join(","));
    // The last frame by time sits in a BlockGroup that states its duration.
    const last = f.blocks.filter((b) => b.track === 1).reduce((a, b) => (b.time > a.time ? b : a));
    expect(last.duration).toBeGreaterThan(0);
    expect(f.clusters.length).toBeGreaterThan(0);
    const info = await readVideoInfo(bytesReader(o), o.length);
    expect(info.durationEstimated).toBeFalsy();
    expect(info.duration).toBeCloseTo(2.076, 2);
  });

  it("survives the round trip MP4 to MKV to MP4: same frames, times and keyframes", async () => {
    const src = bytes("clip-gop.mp4");
    const m = await iso(src);
    const back = await toMp4(await out((await toMkv(src)).blob));
    const bm = await iso(back);
    expect(isoFrames(back, bm, "video")).toEqual(isoFrames(src, m, "video"));
    // Matroska has no edit lists: the AAC padding frames the MP4 edit hides at the end stay behind.
    const a = m.tracks[1];
    const shown = Array.from({ length: a.samples.count }, (_, i) => i).filter((i) => presentation(a, i) < a.presentEnd!);
    expect(a.samples.count - shown.length).toBe(2);
    expect(isoFrames(back, bm, "audio")).toEqual(isoFrames(src, m, "audio").slice(0, shown.length));
    const [v, bv] = [m.tracks[0], bm.tracks[0]];
    for (let i = 0; i < v.samples.count; i++) {
      expect(presentation(bv, i)).toBeCloseTo(presentation(v, i), 2);
      expect(bv.samples.key[i]).toBe(v.samples.key[i]);
    }
  });

  it("carries Opus with its pre-skip as CodecDelay", async () => {
    const webm = bytes("clip-vp9-opus.webm");
    const head = (await mkv(webm)).tracks[1].raw;
    const viaMp4 = await out((await toMkv(await toMp4(webm))).blob);
    const f = await mkv(viaMp4);
    expect(f.tracks.map((t) => t.codec)).toEqual(["V_VP9", "A_OPUS"]);
    const opusHead = (raw: Uint8Array) => raw.subarray(raw.indexOf(0x4f), raw.indexOf(0x4f) + 19).join(",");
    expect(opusHead(f.tracks[1].raw)).toBe(opusHead(head));
  });

  it("warns about a rotation MKV cannot carry, and keeps the date only when asked", async () => {
    const src = bytes("clip-h264-aac.mp4");
    const turned = await out(rotateIso(new Blob([src]), await iso(src), 90, "mp4"));
    expect((await toMkv(turned)).rotation).toBe(90);
    expect((await toMkv(src)).rotation).toBeUndefined();
    const tagged = bytes("clip-tagged.mov");
    const kept = await mkv(await out((await toMkv(tagged, true)).blob));
    const dropped = await mkv(await out((await toMkv(tagged, false)).blob));
    expect(infoHas(kept, [0x44, 0x61, 0x88])).toBe(true);
    expect(infoHas(dropped, [0x44, 0x61, 0x88])).toBe(false);
    const keptInfo = await readVideoInfo(bytesReader(await out((await toMkv(tagged, true)).blob)), 1e9);
    expect(keptInfo.created?.getUTCFullYear()).toBe((await readVideoInfo(bytesReader(tagged), tagged.length)).created?.getUTCFullYear());
  });
});

describe("Matroska lacing", () => {
  it("splits Xiph, EBML and fixed-size laced blocks into frames", () => {
    // Three frames of 300, 2 and 5 bytes after the lace header.
    const xiph = Uint8Array.of(2, 255, 45, 2);
    expect(laceOf(xiph, 0x02, 1000, 1000 + 4 + 307)).toEqual({ data: 1004, lace: [300, 2, 5] });
    // EBML: first size 300 (2-byte vint), then the difference -298 as a signed 2-byte vint.
    const diff = -298 + (2 ** 13 - 1);
    const ebml = Uint8Array.of(2, 0x41, 0x2c, 0x40 | (diff >> 8), diff & 0xff);
    expect(laceOf(ebml, 0x06, 0, 5 + 307)).toEqual({ data: 5, lace: [300, 2, 5] });
    expect(laceOf(Uint8Array.of(3), 0x04, 10, 10 + 1 + 400)).toEqual({ data: 11, lace: [100, 100, 100, 100] });
    expect(() => laceOf(Uint8Array.of(2), 0x04, 0, 11)).toThrow();
  });
});
