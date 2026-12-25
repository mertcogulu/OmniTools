import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { crc16, crc8, encodeFlac, type PcmAudio } from "@/tools/audio/flac";
import { readPcmWav } from "@/tools/audio/wav-pcm";

/** A small FLAC decoder written from RFC 9639, used only to check the encoder. */
function decodeFlac(b: Uint8Array) {
  let pos = 0;
  let bit = 0;
  const read = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = v * 2 + ((b[pos]! >> (7 - bit)) & 1);
      if (++bit === 8) [bit, pos] = [0, pos + 1];
    }
    return v;
  };
  const signed = (n: number) => {
    const v = read(n);
    return n && v >= 2 ** (n - 1) ? v - 2 ** n : v;
  };
  expect(String.fromCharCode(...b.subarray(0, 4))).toBe("fLaC");
  pos = 4;
  let info = { rate: 0, channels: 0, bits: 0, total: 0, md5: new Uint8Array() };
  for (;;) {
    const last = read(1);
    const type = read(7);
    const len = read(24);
    if (type === 0) {
      const s = b.subarray(pos, pos + len);
      info = { rate: (s[10]! << 12) | (s[11]! << 4) | (s[12]! >> 4), channels: ((s[12]! >> 1) & 7) + 1, bits: (((s[12]! & 1) << 4) | (s[13]! >> 4)) + 1, total: (s[13]! & 15) * 2 ** 32 + ((s[14]! << 24) | (s[15]! << 16) | (s[16]! << 8) | s[17]!) >>> 0, md5: s.slice(18, 34) };
    }
    pos += len;
    if (last) break;
  }
  const out = Array.from({ length: info.channels }, () => [] as number[]);
  while (pos < b.length) {
    const start = pos;
    expect(read(15)).toBe(0x7ffc);
    read(1);
    const bsCode = read(4);
    const rateCode = read(4);
    const assign = read(4);
    read(3);
    read(1);
    let first = read(8);
    let extra = 0;
    while (first & 0x80) {
      first = (first << 1) & 0xff;
      extra++;
    }
    for (let i = 1; i < extra; i++) read(8);
    const n = bsCode === 12 ? 4096 : bsCode === 7 ? read(16) + 1 : NaN;
    if (rateCode === 12) read(8);
    else if (rateCode === 13 || rateCode === 14) read(16);
    expect(read(8)).toBe(crc8(b.subarray(start, pos - 1)));
    const chans: number[][] = [];
    const nch = assign < 8 ? assign + 1 : 2;
    for (let c = 0; c < nch; c++) {
      const bps = info.bits + ((assign === 8 && c === 1) || (assign === 9 && c === 0) || (assign === 10 && c === 1) ? 1 : 0);
      read(1);
      const t = read(6);
      expect(read(1)).toBe(0);
      const x: number[] = [];
      if (t === 0) {
        const v = signed(bps);
        for (let i = 0; i < n; i++) x.push(v);
      } else if (t === 1) for (let i = 0; i < n; i++) x.push(signed(bps));
      else {
        const lpc = t >= 32;
        const order = lpc ? t - 31 : t - 8;
        for (let i = 0; i < order; i++) x.push(signed(bps));
        let coefs: number[] = [];
        let shift = 0;
        if (lpc) {
          const prec = read(4) + 1;
          shift = read(5);
          for (let i = 0; i < order; i++) coefs.push(signed(prec));
        } else coefs = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]][order]!;
        const method = read(2);
        const porder = read(4);
        const res: number[] = [];
        for (let p = 0; p < 1 << porder; p++) {
          const k = read(method ? 5 : 4);
          const len = (n >> porder) - (p === 0 ? order : 0);
          for (let i = 0; i < len; i++) {
            let q = 0;
            while (read(1) === 0) q++;
            const u = q * 2 ** k + read(k);
            res.push(u % 2 ? -(u + 1) / 2 : u / 2);
          }
        }
        for (let i = order; i < n; i++) {
          let s = 0;
          for (let j = 0; j < order; j++) s += coefs[j]! * x[i - 1 - j]!;
          x.push(res[i - order]! + Math.floor(s / 2 ** shift));
        }
      }
      chans.push(x);
    }
    if (bit) [bit, pos] = [0, pos + 1];
    const crc = (b[pos]! << 8) | b[pos + 1]!;
    expect(crc).toBe(crc16(b.subarray(start, pos)));
    pos += 2;
    let [a, c] = [chans[0]!, chans[1]];
    if (assign === 8) c = a.map((v, i) => v - c![i]!);
    else if (assign === 9) a = c!.map((v, i) => v + a[i]!);
    else if (assign === 10) {
      const mid = a;
      const side = c!;
      a = mid.map((m, i) => ((m * 2) | (side[i]! & 1)) + side[i]! >> 1);
      c = mid.map((m, i) => ((m * 2) | (side[i]! & 1)) - side[i]! >> 1);
    }
    const all = assign >= 8 ? [a, c!] : chans;
    all.forEach((x, i) => out[i]!.push(...x));
  }
  return { ...info, channels: out };
}

const md5Of = (pcm: PcmAudio) => {
  const bytes = pcm.bits / 8;
  const buf = Buffer.alloc(pcm.channels[0]!.length * pcm.channels.length * bytes);
  let o = 0;
  for (let i = 0; i < pcm.channels[0]!.length; i++) for (const c of pcm.channels) {
    buf.writeIntLE(c[i]!, o, bytes);
    o += bytes;
  }
  return new Uint8Array(createHash("md5").update(buf).digest());
};

function noise(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff - 0.5;
  };
}

async function roundTrip(pcm: PcmAudio, maxLpcOrder?: number) {
  const out = await encodeFlac(pcm, { maxLpcOrder });
  const d = decodeFlac(out);
  expect(d.rate).toBe(pcm.sampleRate);
  expect(d.bits).toBe(pcm.bits);
  expect(d.total).toBe(pcm.channels[0]!.length);
  expect(d.channels.length).toBe(pcm.channels.length);
  d.channels.forEach((c, i) => expect(c).toEqual(Array.from(pcm.channels[i]!)));
  expect(d.md5).toEqual(md5Of(pcm));
  return out;
}

describe("FLAC encoder", () => {
  it("uses the FLAC CRC-8 and CRC-16 polynomials", () => {
    const check = new TextEncoder().encode("123456789");
    expect(crc8(check)).toBe(0xf4);
    expect(crc16(check)).toBe(0xfee8);
  });

  it("round-trips correlated stereo exactly and compresses it", async () => {
    const r = noise(1);
    const n = 4096 * 3 + 1000;
    const l = Int32Array.from({ length: n }, (_, i) => Math.round(9000 * Math.sin(i / 9) + 400 * r()));
    const rt = Int32Array.from(l, (v, i) => Math.round(0.9 * v + 2000 * Math.sin(i / 17)));
    const out = await roundTrip({ sampleRate: 44100, bits: 16, channels: [l, rt] });
    expect(out.length).toBeLessThan(n * 4 * 0.6);
  });

  it("round-trips 24-bit, 8-bit, silence, full-scale extremes and odd rates", async () => {
    const r = noise(2);
    await roundTrip({ sampleRate: 96000, bits: 24, channels: [Int32Array.from({ length: 5000 }, () => Math.round(r() * 16_000_000))] }, 12);
    await roundTrip({ sampleRate: 11025, bits: 8, channels: [Int32Array.from({ length: 3000 }, (_, i) => Math.round(100 * Math.sin(i / 5)))] });
    await roundTrip({ sampleRate: 44100, bits: 16, channels: [new Int32Array(9000), new Int32Array(9000)] });
    await roundTrip({ sampleRate: 22050, bits: 16, channels: [Int32Array.from({ length: 4200 }, (_, i) => (i % 2 ? 32767 : -32768)), Int32Array.from({ length: 4200 }, (_, i) => (i % 3 ? -32768 : 32767))] });
    await roundTrip({ sampleRate: 37800, bits: 16, channels: [Int32Array.from({ length: 100 }, (_, i) => i * 300 - 15000)] });
    await roundTrip({ sampleRate: 192000, bits: 24, channels: [Int32Array.of(1, -1, 5)] });
  });

  it("round-trips more than two channels", async () => {
    const r = noise(3);
    await roundTrip({ sampleRate: 48000, bits: 16, channels: Array.from({ length: 6 }, (_, c) => Int32Array.from({ length: 4500 }, (_, i) => Math.round(3000 * Math.sin(i / (5 + c)) + 50 * r()))) });
  });

  it("refuses unsupported formats", async () => {
    await expect(encodeFlac({ sampleRate: 44100, bits: 32, channels: [new Int32Array(10)] })).rejects.toThrow();
    await expect(encodeFlac({ sampleRate: 44100, bits: 16, channels: Array.from({ length: 9 }, () => new Int32Array(10)) })).rejects.toThrow();
  });
});

describe("PCM WAV reader", () => {
  const wav = (format: number, bits: number, ch: number, data: Buffer, extensible = false) => {
    const fmt = Buffer.alloc(extensible ? 40 : 16);
    fmt.writeUInt16LE(extensible ? 0xfffe : format, 0);
    fmt.writeUInt16LE(ch, 2);
    fmt.writeUInt32LE(8000, 4);
    fmt.writeUInt32LE((8000 * ch * bits) / 8, 8);
    fmt.writeUInt16LE((ch * bits) / 8, 12);
    fmt.writeUInt16LE(bits, 14);
    if (extensible) fmt.writeUInt16LE(format, 24);
    const body = Buffer.concat([Buffer.from("WAVEfmt "), Buffer.from([fmt.length, 0, 0, 0]), fmt, Buffer.from("data"), Buffer.from([data.length & 255, data.length >> 8, 0, 0]), data]);
    return new Uint8Array(Buffer.concat([Buffer.from("RIFF"), Buffer.from([body.length & 255, body.length >> 8, 0, 0]), body]));
  };

  it("reads 8, 16 and 24-bit integer samples exactly", () => {
    expect(readPcmWav(wav(1, 8, 1, Buffer.from([0, 128, 255]))).channels[0]).toEqual(Int32Array.of(-128, 0, 127));
    const d16 = Buffer.alloc(8);
    [1, -2, 32767, -32768].forEach((v, i) => d16.writeInt16LE(v, i * 2));
    const s16 = readPcmWav(wav(1, 16, 2, d16, true));
    expect(s16).toMatchObject({ bits: 16, sourceBits: 16, float: false });
    expect([s16.channels[0], s16.channels[1]]).toEqual([Int32Array.of(1, 32767), Int32Array.of(-2, -32768)]);
    const d24 = Buffer.alloc(6);
    d24.writeIntLE(-8388608, 0, 3);
    d24.writeIntLE(1234567, 3, 3);
    expect(readPcmWav(wav(1, 24, 1, d24)).channels[0]).toEqual(Int32Array.of(-8388608, 1234567));
  });

  it("turns float and 32-bit integer samples into 24-bit", () => {
    const f = Buffer.alloc(8);
    f.writeFloatLE(0.5, 0);
    f.writeFloatLE(-1, 4);
    expect(readPcmWav(wav(3, 32, 1, f))).toMatchObject({ bits: 24, float: true, channels: [Int32Array.of(4194304, -8388608)] });
    const i32 = Buffer.alloc(4);
    i32.writeInt32LE(256 * 1000, 0);
    expect(readPcmWav(wav(1, 32, 1, i32)).channels[0]).toEqual(Int32Array.of(1000));
  });

  it("refuses compressed WAV and non-WAV data", () => {
    expect(() => readPcmWav(wav(2, 4, 1, Buffer.alloc(4)))).toThrow();
    expect(() => readPcmWav(new TextEncoder().encode("not a wav file at all"))).toThrow();
  });
});
