import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesReader, readVideoInfo } from "@/tools/video/container";
import { ascii, u16, u32 } from "@/tools/video/remux/bytes";
import { demuxIso, presentation, RemuxError, type IsoMovie } from "@/tools/video/remux/iso-demux";
import { convertIso, matrixRotation, muteIso, planIsoCut, rotateIso, rotationMatrix, trimIso } from "@/tools/video/remux/iso-ops";
import { demuxMkv } from "@/tools/video/remux/mkv";
import { mute, plan, rotate, trim } from "@/tools/video/remux/run";

const bytes = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/video/${name}`));
const fileOf = (name: string) => new File([bytes(name)], name);
const demux = (b: Uint8Array) => demuxIso(bytesReader(b), b.length);
const out = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const topBoxes = (b: Uint8Array) => {
  const list: string[] = [];
  for (let p = 0; p + 8 <= b.length; p += u32(b, p)) list.push(ascii(b, p + 4, 4));
  return list;
};
/** Every sample of `track` in `a` has exactly the same bytes as in `b`. */
function sameSamples(a: Uint8Array, am: IsoMovie, b: Uint8Array, bm: IsoMovie, kind: "video" | "audio", from = 0) {
  const ta = am.tracks.find((t) => t.kind === kind)!;
  const tb = bm.tracks.find((t) => t.kind === kind)!;
  for (let i = 0; i < tb.samples.count; i++) {
    const x = a.subarray(ta.samples.offset[i + from], ta.samples.offset[i + from] + ta.samples.size[i + from]);
    const y = b.subarray(tb.samples.offset[i], tb.samples.offset[i] + tb.samples.size[i]);
    expect(y).toEqual(x);
  }
}

describe("MP4 / MOV demuxer", () => {
  it("reads progressive, QuickTime and fragmented sample tables alike", async () => {
    for (const name of ["clip-h264-aac.mp4", "clip-h264-aac.mov", "clip-recorded.mp4"]) {
      const m = await demux(bytes(name));
      expect(m.tracks.map((t) => [t.kind, t.format, t.samples.count])).toEqual([
        ["video", "avc1", 62],
        ["audio", "mp4a", 95],
      ]);
      expect(m.fragmented).toBe(name === "clip-recorded.mp4");
    }
  });

  it("reads B-frame composition offsets, keyframes and the edit list", async () => {
    const m = await demux(bytes("clip-gop.mp4"));
    const v = m.tracks[0];
    expect(v.mediaStart).toBe(40);
    expect(Math.max(...v.samples.cto)).toBeGreaterThan(0);
    const keys = [];
    for (let i = 0; i < v.samples.count; i++) if (v.samples.key[i]) keys.push(Math.round(presentation(v, i) * 1000));
    expect(keys).toEqual([0, 512, 1010, 1445, 1878]);
    expect(m.tracks[1].presentEnd).toBeCloseTo(1.98, 3);
  });
});

describe("MP4 / MOV edits", () => {
  it("mutes by leaving out the sound; the picture bytes are unchanged and the index comes first", async () => {
    for (const name of ["clip-h264-aac.mp4", "clip-recorded.mp4"]) {
      const src = bytes(name);
      const m = await demux(src);
      const r = muteIso(new Blob([src]), m, "mp4", true);
      const o = await out(r.blob);
      const om = await demux(o);
      expect(om.tracks.map((t) => t.kind)).toEqual(["video"]);
      expect(om.fragmented).toBe(false);
      expect(topBoxes(o).slice(0, 3)).toEqual(["ftyp", "moov", "mdat"]);
      sameSamples(src, m, o, om, "video");
      expect(o.length).toBeLessThan(src.length);
    }
    const muted = await out(muteIso(new Blob([bytes("clip-h264-aac.mp4")]), await demux(bytes("clip-h264-aac.mp4")), "mp4", true).blob);
    expect(() => muteIso(new Blob([muted]), {} as IsoMovie, "mp4", true)).toThrow();
    await expect(demux(muted).then((m) => muteIso(new Blob([muted]), m, "mp4", true))).rejects.toThrow(RemuxError);
  });

  it("cuts at the keyframe before the start, keeps B-frame order and shows the keyframe first", async () => {
    const src = bytes("clip-gop.mp4");
    const m = await demux(src);
    expect(planIsoCut(m, 0.7, 1.6).start).toBeCloseTo(0.5117, 3);
    const r = trimIso(new Blob([src]), m, "mp4", 0.7, 1.6, true);
    const o = await out(r.blob);
    const om = await demux(o);
    const v = om.tracks.find((t) => t.kind === "video")!;
    expect(v.samples.key[0]).toBe(1);
    expect(presentation(v, 0)).toBeCloseTo(0, 6);
    const presented = Array.from({ length: v.samples.count }, (_, i) => presentation(v, i)).filter((p) => p >= 0 && p < 1.0883);
    expect(Math.min(...presented)).toBeCloseTo(0, 6);
    sameSamples(src, m, o, om, "video", 15);
    const info = await readVideoInfo(bytesReader(o), o.length);
    expect(info.duration).toBeCloseTo(1.088, 2);
  });

  it("moves MOV to MP4 with an ISO sound entry, and MP4 to MOV with QuickTime's", async () => {
    const mov = bytes("clip-tagged.mov");
    const toMp4 = await out(convertIso(new Blob([mov]), await demux(mov), "mp4", true).blob);
    expect(ascii(toMp4, 8, 4)).toBe("isom");
    const am = (await demux(toMp4)).tracks.find((t) => t.kind === "audio")!;
    expect(u16(am.stsd, 32)).toBe(0); // sound description version 0
    expect(ascii(am.stsd, 16 + 36 + 4, 4)).toBe("esds");
    const tagged = await readVideoInfo(bytesReader(toMp4), toMp4.length);
    expect(tagged.location).toMatchObject({ lat: 41.0082, lon: 28.9784 });
    const bare = await out(convertIso(new Blob([mov]), await demux(mov), "mp4", false).blob);
    const bareInfo = await readVideoInfo(bytesReader(bare), bare.length);
    expect(bareInfo.location).toBeUndefined();
    expect(bareInfo.model).toBeUndefined();
    expect(bareInfo.created).toBeUndefined();

    const mp4 = bytes("clip-h264-aac.mp4");
    const toMov = await out(convertIso(new Blob([mp4]), await demux(mp4), "mov", true).blob);
    expect(ascii(toMov, 8, 4)).toBe("qt  ");
    const qm = (await demux(toMov)).tracks.find((t) => t.kind === "audio")!;
    expect(u16(qm.stsd, 32)).toBe(1);
    expect(ascii(qm.stsd, 16 + 52 + 4, 4)).toBe("wave");
    sameSamples(mp4, await demux(mp4), toMov, await demux(toMov), "audio");
  });

  it("rotates by rewriting only the 36-byte matrix", async () => {
    const src = bytes("clip-h264-aac.mp4");
    const m = await demux(src);
    const o = await out(rotateIso(new Blob([src]), m, 90, "mp4"));
    expect(o.length).toBe(src.length);
    let changed = 0;
    for (let i = 0; i < src.length; i++) if (src[i] !== o[i]) changed++;
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThanOrEqual(36);
    const v = (await demux(o)).tracks.find((t) => t.kind === "video")!;
    expect(matrixRotation(v.tkhd.matrix)).toBe(90);
    expect((await readVideoInfo(bytesReader(o), o.length)).tracks[0].rotation).toBe(90);
    for (const deg of [0, 90, 180, 270]) expect(matrixRotation(rotationMatrix(deg, 160, 120))).toBe(deg);
    const back = await out(rotateIso(new Blob([o]), await demux(o), 270, "mp4"));
    expect(back).toEqual(src);
  });
});

describe("Matroska / WebM edits", () => {
  it("scans live-recorded WebM (unknown sizes) and MKV block by block", async () => {
    const webm = bytes("clip-keys.webm");
    const f = await demuxMkv(bytesReader(webm), webm.length);
    expect(f.doc).toBe("webm");
    expect(f.tracks.map((t) => [t.kind, t.codec])).toEqual([
      ["video", "V_VP8"],
      ["audio", "A_OPUS"],
    ]);
    expect(f.blocks).toHaveLength(95);
    expect(f.blocks.filter((b) => b.track === 1 && b.key).map((b) => b.time)).toEqual([0, 504, 1037, 1537]);
    const mkv = bytes("clip-h264.mkv");
    expect((await demuxMkv(bytesReader(mkv), mkv.length)).doc).toBe("matroska");
  });

  it("mutes WebM: same video blocks, a real duration and Cues so it can be seeked", async () => {
    const r = await mute({ file: fileOf("clip-vp8-opus.webm"), keepTags: true });
    expect(r.removed).toEqual(["A_OPUS"]);
    const o = await out(r.blob!);
    const f = await demuxMkv(bytesReader(o), o.length);
    expect(f.tracks.map((t) => t.kind)).toEqual(["video"]);
    expect(f.blocks).toHaveLength(62);
    const info = await readVideoInfo(bytesReader(o), o.length);
    expect(info.durationEstimated).toBeFalsy();
    expect(info.duration).toBeCloseTo(2.07, 1);
    // Cues element (1C 53 BB 6B) at the end, listed in the seek head.
    const text = Array.from(o.subarray(0, 200), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(text).toContain("53ab841c53bb6b");
    const src = bytes("clip-vp8-opus.webm");
    const sf = await demuxMkv(bytesReader(src), src.length);
    const sv = sf.blocks.filter((b) => b.track === 1);
    f.blocks.forEach((b, i) => expect(o.subarray(b.start, b.end)).toEqual(src.subarray(sv[i].start, sv[i].end)));
    expect((await mute({ file: new File([o], "m.webm"), keepTags: true })).error).toBe("no_audio");
  });

  it("cuts WebM at the keyframe before the start, rebasing the first cluster's times", async () => {
    const file = fileOf("clip-keys.webm");
    const p = await plan({ file, start: 0.7, end: 1.6 });
    expect(p.start).toBeCloseTo(0.504, 3);
    expect(p.keyframes).toEqual([0, 0.504, 1.037, 1.537]);
    const r = await trim({ file, start: 0.7, end: 1.6, keepTags: true });
    const o = await out(r.blob!);
    const f = await demuxMkv(bytesReader(o), o.length);
    const video = f.blocks.filter((b) => b.track === 1);
    expect(video[0]).toMatchObject({ time: 0, key: true });
    expect(Math.max(...f.blocks.map((b) => b.time))).toBeLessThan(1096);
    expect(f.blocks.every((b) => b.time >= 0)).toBe(true);
    const info = await readVideoInfo(bytesReader(o), o.length);
    expect(info.duration).toBeCloseTo(1.096, 2);
    expect((await trim({ file, start: 0, end: 0, keepTags: true })).error).toBe("empty_range");
  });

  it("refuses to rotate formats without a rotation flag, and damaged files", async () => {
    expect((await rotate({ file: fileOf("clip-vp8-opus.webm"), deg: 90 })).error).toBe("not_supported");
    const cut = bytes("clip-h264-aac.mp4").slice(0, 2000);
    expect((await mute({ file: new File([cut], "cut.mp4"), keepTags: true })).error).toBe("damaged");
  });
});
