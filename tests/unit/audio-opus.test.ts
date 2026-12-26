import { describe, expect, it } from "vitest";
import { mixDown } from "@/tools/audio/compress";
import { oggCrc, opusHead, opusSamples, opusTags, writeOggOpus } from "@/tools/audio/ogg-opus";

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** Splits an Ogg stream into pages: header fields, packets (joined across lacing) and the CRC check. */
function pages(b: Uint8Array) {
  const out: { flags: number; granule: number; sequence: number; packets: Uint8Array[]; crcOk: boolean }[] = [];
  let at = 0;
  while (at < b.length) {
    expect(ascii(b, at, at + 4)).toBe("OggS");
    const v = new DataView(b.buffer, b.byteOffset + at);
    const segments = b[at + 26];
    const lacing = Array.from(b.subarray(at + 27, at + 27 + segments));
    const size = 27 + segments + lacing.reduce((n, x) => n + x, 0);
    const page = b.slice(at, at + size);
    const stored = new DataView(page.buffer).getUint32(22, true);
    page.fill(0, 22, 26);
    const packets: Uint8Array[] = [];
    let p = at + 27 + segments;
    let len = 0;
    for (const l of lacing) {
      len += l;
      if (l < 255) {
        packets.push(b.slice(p, p + len));
        p += len;
        len = 0;
      }
    }
    out.push({ flags: b[at + 5], granule: v.getUint32(6, true) + v.getUint32(10, true) * 2 ** 32, sequence: v.getUint32(18, true), packets, crcOk: oggCrc(page) === stored });
    at += size;
  }
  return out;
}

describe("Ogg Opus writer", () => {
  it("computes Ogg's CRC-32 (polynomial 0x04C11DB7, no reflection, no final XOR)", () => {
    // The CRC-32/POSIX check value 0x765E7680 without its final XOR.
    expect(oggCrc(new TextEncoder().encode("123456789"))).toBe(0x89a1897f);
    expect(oggCrc(new Uint8Array(0))).toBe(0);
  });

  it("reads how long Opus packets last from their TOC byte", () => {
    expect(opusSamples(Uint8Array.of(0xfc))).toBe(960); // CELT 20 ms, one frame
    expect(opusSamples(Uint8Array.of(0x78))).toBe(960); // Hybrid 20 ms, one frame
    expect(opusSamples(Uint8Array.of(0x0b * 8 + 1))).toBe(5760); // SILK 60 ms, two frames
    expect(opusSamples(Uint8Array.of((16 << 3) | 3, 4))).toBe(480); // CELT 2.5 ms, four frames
    expect(opusSamples(new Uint8Array(0))).toBe(0);
  });

  it("writes OpusHead and OpusTags as RFC 7845 lays them out", () => {
    const h = opusHead(2, 312, 44100);
    expect(ascii(h, 0, 8)).toBe("OpusHead");
    expect(Array.from(h.subarray(8, 19))).toEqual([1, 2, 0x38, 0x01, 0x44, 0xac, 0, 0, 0, 0, 0]);
    const t = opusTags("Tulyra", ["TITLE=Ä"]);
    expect(ascii(t, 0, 8)).toBe("OpusTags");
    const v = new DataView(t.buffer);
    expect(v.getUint32(8, true)).toBe(6);
    expect(v.getUint32(18, true)).toBe(1);
    expect(v.getUint32(22, true)).toBe(8);
  });

  it("pages the packets with correct flags, sequence numbers, granule positions and CRCs", async () => {
    const packet = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i === 0 ? 0xfc : i & 0xff));
    const packets = [packet(300), ...Array.from({ length: 120 }, () => packet(200)), packet(600)];
    const blob = writeOggOpus(packets, { channels: 2, preSkip: 312, inputRate: 48000, samples: 121 * 960 + 500, vendor: "Tulyra" });
    const all = pages(new Uint8Array(await blob.arrayBuffer()));
    expect(all.every((p) => p.crcOk)).toBe(true);
    expect(all.map((p) => p.sequence)).toEqual(all.map((_, i) => i));
    expect(all[0].flags).toBe(2);
    expect(ascii(all[0].packets[0], 0, 8)).toBe("OpusHead");
    expect(ascii(all[1].packets[0], 0, 8)).toBe("OpusTags");
    expect(all.at(-1)!.flags).toBe(4);
    // The last granule position is the pre-skip plus the sound's length: the padding is cut off.
    expect(all.at(-1)!.granule).toBe(312 + 121 * 960 + 500);
    const audio = all.slice(2).flatMap((p) => p.packets);
    expect(audio.map((p) => p.length)).toEqual(packets.map((p) => p.length));
    for (const [i, p] of all.slice(2, -1).entries()) {
      const before = all.slice(2, 2 + i + 1).reduce((n, q) => n + q.packets.length, 0);
      expect(p.granule).toBe(before * 960);
    }
  });

  it("mixes channels down for mono and folds 5.1 into stereo", () => {
    const one = Float32Array.of(1, 0.5);
    const two = Float32Array.of(0, -0.5);
    expect(Array.from(mixDown([one, two], 1)[0])).toEqual([0.5, 0]);
    expect(mixDown([one], 2)).toEqual([one, one]);
    const six = Array.from({ length: 6 }, (_, ch) => Float32Array.of(ch === 2 ? 1 : 0));
    const [l, r] = mixDown(six, 2);
    expect(l[0]).toBeCloseTo(0.7071 / (1 + 2 * 0.7071), 4);
    expect(r[0]).toBeCloseTo(l[0], 6);
  });
});
