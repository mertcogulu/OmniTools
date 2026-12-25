import { describe, expect, it } from "vitest";
import { emptyValues, imageSize, readTags, writeTags, type TagValues } from "@/tools/audio/tags";

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};
const be32 = (n: number) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const le32 = (n: number) => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
const ss = (n: number) => Uint8Array.of((n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127);

/** Two "MP3 frames" worth of bytes standing in for audio. */
const AUDIO = Uint8Array.from({ length: 834 }, (_, i) => (i % 417 === 0 ? 0xff : i % 417 === 1 ? 0xfb : i & 255));
const PNG = cat(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), be32(13), ascii("IHDR"), be32(64), be32(48), Uint8Array.of(8, 6, 0, 0, 0), be32(0));
const values = (v: Partial<TagValues>): TagValues => ({ ...emptyValues(), ...v });

function id3v23(frames: [string, Uint8Array][]) {
  const body = cat(...frames.map(([id, b]) => cat(ascii(id), be32(b.length), Uint8Array.of(0, 0), b)));
  return cat(ascii("ID3"), Uint8Array.of(3, 0, 0), ss(body.length), body);
}

describe("MP3 tags (ID3)", () => {
  it("reads ID3v2.3 text in Latin-1 and UTF-16, numeric genres, comments and the cover", () => {
    const utf16 = (s: string) => cat(Uint8Array.of(1, 0xff, 0xfe), Uint8Array.from(Array.from(s).flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])));
    const file = cat(
      id3v23([
        ["TIT2", cat(Uint8Array.of(0), ascii("Song"))],
        ["TPE1", utf16("Çağrı")],
        ["TCON", cat(Uint8Array.of(0), ascii("(17)"))],
        ["COMM", cat(Uint8Array.of(0), ascii("eng"), Uint8Array.of(0), ascii("Nice"))],
        ["APIC", cat(Uint8Array.of(0), ascii("image/png"), Uint8Array.of(0, 3, 0), PNG)],
      ]),
      AUDIO,
    );
    const t = readTags("mp3", file);
    expect(t.found).toEqual(["ID3v2.3"]);
    expect(t.values).toMatchObject({ title: "Song", artist: "Çağrı", genre: "Rock", comment: "Nice" });
    expect(t.cover?.mime).toBe("image/png");
    expect(t.cover?.data).toEqual(PNG);
  });

  it("reads ID3v1 when there is no ID3v2", () => {
    const v1 = new Uint8Array(128);
    v1.set(ascii("TAG"));
    v1.set(ascii("Old title"), 3);
    v1.set(ascii("1999"), 93);
    v1[126] = 7;
    v1[127] = 8;
    const t = readTags("mp3", cat(AUDIO, v1));
    expect(t.found).toEqual(["ID3v1"]);
    expect(t.values).toMatchObject({ title: "Old title", year: "1999", track: "7", genre: "Jazz" });
  });

  it("writes tags that read back, keeps the audio and other frames, and drops ID3v1", () => {
    const v1 = new Uint8Array(128);
    v1.set(ascii("TAG"));
    const lyrics = cat(Uint8Array.of(0), ascii("eng"), Uint8Array.of(0), ascii("la la"));
    const file = cat(id3v23([["TIT2", cat(Uint8Array.of(0), ascii("Old"))], ["USLT", lyrics]]), AUDIO, v1);
    const v = values({ title: "Новая песня", artist: "Ayşe", album: "Live", year: "2024", track: "3/12", genre: "Pop", comment: "Recorded at home" });
    const out = writeTags("mp3", file, v, { mime: "image/png", data: PNG });
    const t = readTags("mp3", out);
    expect(t.found).toEqual(["ID3v2.3"]);
    expect(t.values).toEqual(v);
    expect(t.cover?.data).toEqual(PNG);
    expect(out.subarray(out.length - AUDIO.length)).toEqual(AUDIO);
    expect(new TextDecoder("latin1").decode(out)).toContain("USLT");
    // Clearing everything leaves the bare audio (and the kept lyrics frame).
    const bare = writeTags("mp3", writeTags("mp3", AUDIO, v, null), emptyValues(), null);
    expect(bare).toEqual(AUDIO);
  });

  it("keeps an ID3v2.4 tag in version 2.4 with UTF-8 text", () => {
    const body = cat(ascii("TIT2"), ss(4), Uint8Array.of(0, 0), Uint8Array.of(3), ascii("Old"));
    const file = cat(ascii("ID3"), Uint8Array.of(4, 0, 0), ss(body.length), body, AUDIO);
    const out = writeTags("mp3", file, values({ title: "Ünlü", year: "2001-05" }), null);
    expect(out[3]).toBe(4);
    expect(readTags("mp3", out).values).toMatchObject({ title: "Ünlü", year: "2001-05" });
    expect(new TextDecoder("latin1").decode(out)).toContain("TDRC");
  });
});

describe("FLAC tags", () => {
  const streaminfo = new Uint8Array(34).fill(7);
  const vorbis = (vendor: string, comments: string[]) => cat(le32(vendor.length), ascii(vendor), le32(comments.length), ...comments.flatMap((c) => [le32(new TextEncoder().encode(c).length), new TextEncoder().encode(c)]));
  const block = (type: number, data: Uint8Array, last = false) => cat(Uint8Array.of((last ? 0x80 : 0) | type, data.length >> 16, (data.length >> 8) & 255, data.length & 255), data);
  const flac = cat(ascii("fLaC"), block(0, streaminfo), block(4, vorbis("ref", ["TITLE=Old", "REPLAYGAIN_TRACK_GAIN=-3 dB", "DESCRIPTION=desc"])), block(1, new Uint8Array(10), true), AUDIO);

  it("reads Vorbis comments, including DESCRIPTION as the comment", () => {
    expect(readTags("flac", flac)).toMatchObject({ found: ["Vorbis comment"], values: { title: "Old", comment: "desc" }, cover: null });
  });

  it("writes comments and a cover, keeping other comments, STREAMINFO first and the audio", () => {
    const v = values({ title: "Şarkı", artist: "Band", track: "1", comment: "new" });
    const out = writeTags("flac", flac, v, { mime: "image/png", data: PNG });
    const t = readTags("flac", out);
    expect(t.values).toEqual(v);
    expect(t.cover?.data).toEqual(PNG);
    expect(out[4]! & 0x7f).toBe(0);
    expect(out.subarray(8, 42)).toEqual(streaminfo);
    expect(out.subarray(out.length - AUDIO.length)).toEqual(AUDIO);
    const text = new TextDecoder().decode(out);
    expect(text).toContain("REPLAYGAIN_TRACK_GAIN=-3 dB");
    expect(text).toContain("ref"); // vendor string kept
    expect(text).not.toContain("DESCRIPTION=desc");
    // The picture block records the image size.
    const at = new TextDecoder("latin1").decode(out).indexOf("image/png");
    expect([...out.subarray(at + 13, at + 21)]).toEqual([...be32(64), ...be32(48)]);
  });
});

describe("WAV tags", () => {
  const fmt = cat(ascii("fmt "), le32(16), Uint8Array.of(1, 0, 1, 0), le32(8000), le32(16000), Uint8Array.of(2, 0, 16, 0));
  const data = cat(ascii("data"), le32(4), Uint8Array.of(1, 2, 3, 4));
  const wav = (...chunks: Uint8Array[]) => {
    const rest = cat(...chunks);
    return cat(ascii("RIFF"), le32(4 + rest.length), ascii("WAVE"), rest);
  };

  it("writes and reads LIST/INFO, keeping other entries and the audio", () => {
    const info = cat(ascii("INFO"), ascii("ISFT"), le32(4), ascii("Rec\0"), ascii("INAM"), le32(3), ascii("Ol\0"), Uint8Array.of(0));
    const file = wav(fmt, data, cat(ascii("LIST"), le32(info.length), info));
    expect(readTags("wav", file).values.title).toBe("Ol");
    const v = values({ title: "Kayıt", artist: "Me", year: "2025", comment: "odd" });
    const out = writeTags("wav", file, v, null);
    expect(readTags("wav", out)).toMatchObject({ found: ["LIST/INFO"], values: v });
    const view = new DataView(out.buffer);
    expect(view.getUint32(4, true)).toBe(out.length - 8);
    expect(new TextDecoder().decode(out)).toContain("ISFT");
    expect(out.subarray(12, 12 + fmt.length + data.length)).toEqual(cat(fmt, data));
  });
});

describe("image size", () => {
  it("reads PNG and JPEG dimensions", () => {
    expect(imageSize(PNG)).toEqual({ width: 64, height: 48 });
    const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 30, 0, 40, 3, 0, 0, 0);
    expect(imageSize(jpeg)).toEqual({ width: 40, height: 30 });
  });
});
