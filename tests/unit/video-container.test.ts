import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bytesReader, detectVideoContainer, parseIso6709, readVideoInfo, VideoFormatError, type VideoInfo } from "@/tools/video/container";

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/video/${name}`));
const info = (b: Uint8Array) => readVideoInfo(bytesReader(b), b.length);

// --- tiny writers for hand-built files ---------------------------------------------------------
const cat = (...parts: (Uint8Array | number[])[]) => {
  const arrays = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) out.set(a, (o += a.length) - a.length);
  return out;
};
const be = (n: number, len: number) => Array.from({ length: len }, (_, i) => Math.floor(n / 256 ** (len - 1 - i)) % 256);
const le = (n: number, len: number) => Array.from({ length: len }, (_, i) => Math.floor(n / 256 ** i) % 256);
const txt = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const box = (type: string, ...body: (Uint8Array | number[])[]) => {
  const payload = cat(...body);
  return cat(be(payload.length + 8, 4), txt(type), payload);
};
const full = (type: string, version: number, ...body: (Uint8Array | number[])[]) => box(type, [version, 0, 0, 0], ...body);

/** MP4 with one rotated H.264 track (version-1 boxes, pasp) and its index after the media data. */
function handMp4(): Uint8Array {
  const matrix90 = [...be(0, 4), ...be(0x10000, 4), ...be(0, 4), ...be(0xffff0000, 4), ...be(0, 4), ...be(0, 4), ...be(0, 4), ...be(0, 4), ...be(0x40000000, 4)];
  const avc1 = box(
    "avc1",
    new Array(6).fill(0),
    be(1, 2),
    new Array(16).fill(0),
    be(1920, 2),
    be(1080, 2),
    be(0x480000, 4),
    be(0x480000, 4),
    be(0, 4),
    be(1, 2),
    new Array(32).fill(0),
    be(24, 2),
    be(0xffff, 2),
    box("avcC", [1, 100, 0, 40, 0xff, 0xe0, 0]),
    box("pasp", be(4, 4), be(3, 4)),
  );
  const stsd = full("stsd", 0, be(1, 4), avc1);
  // 50 frames of 1/25 s, then 10 of 2/25 s: variable rate, 70 ticks of 25 per second.
  const stts = full("stts", 0, be(2, 4), be(50, 4), be(1000, 4), be(10, 4), be(2000, 4));
  const stsz = full("stsz", 0, be(1000, 4), be(60, 4));
  const minf = box("minf", box("stbl", stsd, stts, stsz));
  const lang = (("deu".charCodeAt(0) - 0x60) << 10) | (("deu".charCodeAt(1) - 0x60) << 5) | ("deu".charCodeAt(2) - 0x60);
  const mdhd = full("mdhd", 1, be(0, 8), be(0, 8), be(25000, 4), be(70000, 8), be(lang, 2), be(0, 2));
  const hdlr = full("hdlr", 0, be(0, 4), txt("vide"), new Array(12).fill(0), txt("Camera\0"));
  const tkhd = full("tkhd", 1, be(0, 8), be(0, 8), be(1, 4), be(0, 4), be(2800, 8), new Array(8).fill(0), be(0, 2), be(0, 2), be(0, 2), be(0, 2), matrix90, be(1920 << 16, 4), be(1080 << 16, 4));
  const created = Math.round((Date.UTC(2026, 4, 2, 10, 0, 0) - Date.UTC(1904, 0, 1)) / 1000);
  const mvhd = full("mvhd", 0, be(created, 4), be(created, 4), be(1000, 4), be(2800, 4), new Array(80).fill(0));
  const udta = box("udta", box("©xyz", be(18, 2), be(0x15c7, 2), txt("-33.8688+151.2093/")), box("©too", be(12, 2), be(0, 2), txt("Lavf60.3.100")));
  return cat(box("ftyp", txt("isom"), be(512, 4), txt("isomavc1")), box("mdat", new Array(64).fill(0)), box("moov", mvhd, box("trak", tkhd, box("mdia", mdhd, hdlr, minf)), udta));
}

// EBML: ids keep their marker bits; sizes as 8-byte VINTs (or "unknown").
const ebml = (id: number, ...body: (Uint8Array | number[])[]) => {
  const payload = cat(...body);
  const idBytes = be(id, id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1);
  return cat(idBytes, [0x01, ...be(payload.length, 7)], payload);
};
const eUint = (id: number, n: number) => ebml(id, be(n, 4));
const eStr = (id: number, s: string) => ebml(id, new TextEncoder().encode(s));
const eF64 = (id: number, x: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x);
  return ebml(id, b);
};

/** A Matroska file without Duration (written live) whose Tags sit after the clusters, found through the seek table. */
function handMkv(): Uint8Array {
  const header = ebml(0x1a45dfa3, eStr(0x4282, "matroska"));
  const info = ebml(0x1549a966, eUint(0x2ad7b1, 1_000_000), eStr(0x7ba9, "Holiday"), eStr(0x4d80, "libebml"), eStr(0x5741, "HandBrake 1.8"));
  const video = ebml(0xae, eUint(0xd7, 1), eUint(0x83, 1), eStr(0x86, "V_MPEGH/ISO/HEVC"), eUint(0x23e383, 41_708_333), eStr(0x22b59c, "jpn"), ebml(0xe0, eUint(0xb0, 3840), eUint(0xba, 2160)));
  const audio = ebml(0xae, eUint(0xd7, 2), eUint(0x83, 2), eStr(0x86, "A_FLAC"), eUint(0x88, 0), ebml(0xe1, eF64(0xb5, 96000), eUint(0x9f, 6), eUint(0x6264, 24)));
  const subs = ebml(0xae, eUint(0xd7, 3), eUint(0x83, 17), eStr(0x86, "S_TEXT/UTF8"), eStr(0x536e, "Commentary"));
  const tracks = ebml(0x1654ae6b, video, audio, subs);
  // Two clusters: 0 ms and 5000 ms, the second with blocks at +0 and +1960 ms.
  const block = (rel: number) => ebml(0xa3, [0x81, ...be(rel, 2), 0x80, 0, 0]);
  const cluster = (ts: number, ...blocks: Uint8Array[]) => ebml(0x1f43b675, eUint(0xe7, ts), ...blocks);
  const clusters = cat(cluster(0, block(0)), cluster(5000, block(0), block(1960)));
  const tags = ebml(0x1254c367, ebml(0x7373, ebml(0x67c8, eStr(0x45a3, "ENCODER"), eStr(0x4487, "x265")), ebml(0x67c8, eStr(0x45a3, "COMMENT"), eStr(0x4487, "Shot on the beach"))));
  const seekFor = (id: number, pos: number) => ebml(0x4dbb, ebml(0x53ab, be(id, 4)), eUint(0x53ac, pos));
  // Seek positions are relative to the segment's data; the seek head is 2 × 30 bytes long.
  const seekLen = seekFor(0, 0).length * 2 + 12;
  const tagsPos = seekLen + info.length + tracks.length + clusters.length;
  const seekHead = ebml(0x114d9b74, seekFor(0x1549a966, seekLen), seekFor(0x1254c367, tagsPos));
  expect(seekHead.length).toBe(seekLen);
  return cat(header, ebml(0x18538067, seekHead, info, tracks, clusters, tags));
}

/** AVI with Xvid video and MP3 audio. */
function handAvi(): Uint8Array {
  const chunk = (id: string, ...body: (Uint8Array | number[])[]) => {
    const p = cat(...body);
    return cat(txt(id), le(p.length, 4), p, p.length & 1 ? [0] : []);
  };
  const list = (type: string, ...body: Uint8Array[]) => chunk("LIST", txt(type), ...body);
  const avih = chunk("avih", le(40_000, 4), le(0, 4), le(0, 4), le(0x10, 4), le(250, 4), le(0, 4), le(2, 4), le(0, 4), le(640, 4), le(480, 4), new Array(16).fill(0));
  const strhV = chunk("strh", txt("vids"), txt("XVID"), le(0, 4), le(0, 2), le(0, 2), le(0, 4), le(1, 4), le(25, 4), le(0, 4), le(250, 4), new Array(20).fill(0));
  const strfV = chunk("strf", le(40, 4), le(640, 4), le(480, 4), le(1, 2), le(24, 2), txt("XVID"), new Array(20).fill(0));
  const strhA = chunk("strh", txt("auds"), le(0, 4), le(0, 4), le(0, 2), le(0, 2), le(0, 4), le(1152, 4), le(44100, 4), le(0, 4), le(383, 4), new Array(20).fill(0));
  const strfA = chunk("strf", le(0x55, 2), le(2, 2), le(44100, 4), le(16000, 4), le(1, 2), le(0, 2));
  const info = list("INFO", chunk("ISFT", txt("VirtualDub\0")), chunk("INAM", txt("Old tape\0")));
  const body = cat(txt("AVI "), list("hdrl", avih, list("strl", strhV, strfV), list("strl", strhA, strfA)), info, list("movi", chunk("00dc", [0, 0])));
  return cat(txt("RIFF"), le(body.length, 4), body);
}

const track = (i: VideoInfo, kind: string) => i.tracks.find((t) => t.kind === kind)!;

describe("detectVideoContainer", () => {
  it("tells the containers apart and leaves image files that share ISO-BMFF alone", () => {
    expect(detectVideoContainer(fixture("clip-h264-aac.mp4"))).toBe("mp4");
    expect(detectVideoContainer(fixture("clip-h264-aac.mov"))).toBe("mov");
    expect(detectVideoContainer(fixture("clip-vp8-opus.webm"))).toBe("webm");
    expect(detectVideoContainer(fixture("clip-h264.mkv"))).toBe("mkv");
    expect(detectVideoContainer(handAvi())).toBe("avi");
    expect(detectVideoContainer(box("ftyp", txt("heic"), be(0, 4), txt("mif1heic")))).toBeNull();
    expect(detectVideoContainer(box("ftyp", txt("avif"), be(0, 4), txt("avifmif1")))).toBeNull();
    expect(detectVideoContainer(cat(txt("RIFF"), le(4, 4), txt("WAVE")))).toBeNull();
    expect(detectVideoContainer(box("moov", box("mvhd", new Array(100).fill(0))))).toBe("mov");
  });
});

describe("readVideoInfo on files written by browsers and AVFoundation", () => {
  it("reads a progressive MP4", async () => {
    const i = await info(fixture("clip-h264-aac.mp4"));
    expect(i).toMatchObject({ container: "mp4", format: "mp42", fastStart: true });
    expect(i.duration).toBeGreaterThan(1.9);
    expect(i.duration).toBeLessThan(2.3);
    expect(track(i, "video")).toMatchObject({ codec: "H.264 (AVC) Baseline@L1.2", mime: "avc1.42C00C", width: 160, height: 120 });
    expect(track(i, "video").frameRate).toBeGreaterThan(20);
    expect(track(i, "audio")).toMatchObject({ codec: "AAC-LC", mime: "mp4a.40.2", channels: 2, sampleRate: 48000 });
    expect(track(i, "audio").bitrate).toBeGreaterThan(5000);
  });

  it("reads the QuickTime tags a phone leaves: device, software, capture date, title and GPS", async () => {
    const i = await info(fixture("clip-tagged.mov"));
    expect(i).toMatchObject({ container: "mov", make: "Apple", model: "iPhone 15 Pro", software: ["18.2"], title: "Fixture clip", location: { lat: 41.0082, lon: 28.9784, alt: 39 } });
    expect(i.created?.toISOString()).toBe("2026-06-01T11:30:00.000Z");
    expect(i.tracks.map((t) => t.name)).toEqual([undefined, undefined]);
  });

  it("reads a fragmented MP4 without inventing per-track numbers", async () => {
    const i = await info(fixture("clip-recorded.mp4"));
    expect(i.fragmented).toBe(true);
    expect(track(i, "video").frameRate).toBeUndefined();
    expect(track(i, "video").duration).toBeUndefined();
    expect(i.duration).toBeGreaterThan(1.9);
  });

  it("reads WebM and Matroska from MediaRecorder", async () => {
    const w = await info(fixture("clip-vp8-opus.webm"));
    expect(w).toMatchObject({ container: "webm", format: "webm", software: ["Chrome"] });
    expect(w.duration).toBeGreaterThan(1.8);
    expect(track(w, "video")).toMatchObject({ codec: "VP8", mime: "vp8", width: 160, height: 120 });
    expect(track(w, "audio")).toMatchObject({ codec: "Opus", sampleRate: 48000, channels: 2 });
    expect(track(w, "audio").bitDepth).toBeUndefined();
    expect(track(w, "audio").language).toBeUndefined();
    const m = await info(fixture("clip-h264.mkv"));
    expect(m).toMatchObject({ container: "mkv", format: "matroska" });
    expect(track(m, "video").codec).toBe("H.264 (AVC)");
  });
});

describe("readVideoInfo on hand-built files", () => {
  it("MP4: rotation, pixel aspect, version-1 boxes, variable frame rate, index at the end, QuickTime user data", async () => {
    const i = await info(handMp4());
    expect(i).toMatchObject({ container: "mp4", format: "isom", duration: 2.8, fastStart: false, location: { lat: -33.8688, lon: 151.2093 }, software: ["Lavf60.3.100"] });
    expect(i.created?.toISOString()).toBe("2026-05-02T10:00:00.000Z");
    const v = track(i, "video");
    expect(v).toMatchObject({ codec: "H.264 (AVC) High@L4.0", mime: "avc1.640028", width: 1920, height: 1080, displayWidth: 2560, displayHeight: 1080, rotation: 90, language: "deu", name: "Camera", duration: 2.8, frames: 60, variableFrameRate: true });
    expect(v.frameRate).toBeCloseTo(60 / 2.8, 3);
    expect(v.bitrate).toBe(Math.round((60_000 * 8) / 2.8));
  });

  it("Matroska: seek table to Tags after the clusters, length estimated from the last cluster, track details", async () => {
    const i = await info(handMkv());
    expect(i).toMatchObject({ container: "mkv", title: "Holiday", durationEstimated: true, duration: 6.96 });
    expect(i.software).toEqual(["libebml", "HandBrake 1.8", "x265"]);
    expect(i.tags).toEqual([{ key: "COMMENT", value: "Shot on the beach" }]);
    expect(track(i, "video")).toMatchObject({ codec: "H.265 (HEVC)", width: 3840, height: 2160, frameRate: 23.976, language: "jpn" });
    expect(track(i, "audio")).toMatchObject({ codec: "FLAC", sampleRate: 96000, channels: 6, bitDepth: 24, isDefault: false });
    expect(track(i, "subtitle")).toMatchObject({ codec: "Plain text subtitles", name: "Commentary" });
  });

  it("AVI: stream headers, codecs and INFO tags", async () => {
    const i = await info(handAvi());
    expect(i).toMatchObject({ container: "avi", duration: 10, title: "Old tape", software: ["VirtualDub"] });
    expect(track(i, "video")).toMatchObject({ codec: "MPEG-4 Part 2 (Xvid)", width: 640, height: 480, frameRate: 25, frames: 250 });
    expect(track(i, "audio")).toMatchObject({ codec: "MP3", channels: 2, sampleRate: 44100, bitrate: 128000 });
  });

  it("refuses what isn't a video and survives a truncated index", async () => {
    await expect(info(cat(txt("%PDF-1.7"), new Array(60).fill(32)))).rejects.toThrow();
    const whole = handMp4();
    await expect(info(whole.subarray(0, whole.length - 40))).rejects.toThrow(VideoFormatError);
  });
});

describe("parseIso6709", () => {
  it("reads signed degrees with optional altitude and rejects nonsense", () => {
    expect(parseIso6709("+41.0082+028.9784+039.000/")).toEqual({ lat: 41.0082, lon: 28.9784, alt: 39 });
    expect(parseIso6709("-33.8688+151.2093/")).toEqual({ lat: -33.8688, lon: 151.2093 });
    expect(parseIso6709("+91.0+000.0/")).toBeUndefined();
    expect(parseIso6709("hello")).toBeUndefined();
  });
});

describe("detectFileKind for videos (home page drop and input checks)", () => {
  const ftyp = (...brands: string[]) => {
    const b = new Uint8Array(8 + brands.length * 4 + 4);
    new DataView(b.buffer).setUint32(0, b.length);
    b.set(new TextEncoder().encode("ftyp"), 4);
    b.set(new TextEncoder().encode(brands[0]!), 8);
    brands.slice(1).forEach((x, i) => b.set(new TextEncoder().encode(x), 16 + i * 4));
    return b;
  };
  it("names each fixture's container", async () => {
    const { detectFileKind } = await import("@/lib/validation/signatures");
    expect(detectFileKind(fixture("clip-vp8-opus.webm"))).toBe("webm");
    expect(detectFileKind(fixture("clip-h264.mkv"))).toBe("mkv");
    expect(detectFileKind(fixture("clip-h264-aac.mp4"))).toBe("mp4");
    expect(detectFileKind(fixture("clip-recorded.mp4"))).toBe("mp4");
    expect(detectFileKind(fixture("clip-h264-aac.mov"))).toBe("mov");
  });
  it("leaves still images and audio-only MP4 to their own kinds", async () => {
    const { detectFileKind } = await import("@/lib/validation/signatures");
    expect(detectFileKind(ftyp("heic", "mif1", "heic"))).toBe("heic");
    expect(detectFileKind(ftyp("mif1", "mif1", "heic"))).toBe("heic");
    expect(detectFileKind(ftyp("M4A ", "M4A ", "isom"))).toBeNull();
    expect(detectFileKind(ftyp("avif", "avif", "mif1"))).toBe("avif");
    expect(detectFileKind(ftyp("isom", "isom", "avc1"))).toBe("mp4");
    expect(detectFileKind(ftyp("qt  ", "qt  "))).toBe("mov");
  });
});
