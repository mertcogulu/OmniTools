/**
 * Decoders for what WebCodecs has no decoder for but old AVI files hold: Motion JPEG pictures
 * (decoded by the browser's image decoder, with the standard Huffman tables put back when the
 * camera left them out), PCM in any sample format, and IMA and Microsoft ADPCM sound (own code
 * from the IMA and Microsoft specifications). They stand in for VideoDecoder and AudioDecoder in
 * the encoder, under codec names starting "x-".
 */

export const isSoftCodec = (codec: string) => codec.startsWith("x-");

// ---------- Motion JPEG ----------

const hex = (s: string) => Uint8Array.from(s.trim().split(/\s+/).map((x) => parseInt(x, 16)));
/** The Huffman tables of ITU-T T.81 Annex K.3, as one DHT segment (marker included). */
export const STANDARD_DHT = (() => {
  const tables = [
    [0x00, "00 01 05 01 01 01 01 01 01 00 00 00 00 00 00 00", "00 01 02 03 04 05 06 07 08 09 0A 0B"],
    [0x01, "00 03 01 01 01 01 01 01 01 01 01 00 00 00 00 00", "00 01 02 03 04 05 06 07 08 09 0A 0B"],
    [
      0x10,
      "00 02 01 03 03 02 04 03 05 05 04 04 00 00 01 7D",
      "01 02 03 00 04 11 05 12 21 31 41 06 13 51 61 07 22 71 14 32 81 91 A1 08 23 42 B1 C1 15 52 D1 F0 24 33 62 72 82 09 0A 16 17 18 19 1A 25 26 27 28 29 2A 34 35 36 37 38 39 3A 43 44 45 46 47 48 49 4A 53 54 55 56 57 58 59 5A 63 64 65 66 67 68 69 6A 73 74 75 76 77 78 79 7A 83 84 85 86 87 88 89 8A 92 93 94 95 96 97 98 99 9A A2 A3 A4 A5 A6 A7 A8 A9 AA B2 B3 B4 B5 B6 B7 B8 B9 BA C2 C3 C4 C5 C6 C7 C8 C9 CA D2 D3 D4 D5 D6 D7 D8 D9 DA E1 E2 E3 E4 E5 E6 E7 E8 E9 EA F1 F2 F3 F4 F5 F6 F7 F8 F9 FA",
    ],
    [
      0x11,
      "00 02 01 02 04 04 03 04 07 05 04 04 00 01 02 77",
      "00 01 02 03 11 04 05 21 31 06 12 41 51 07 61 71 13 22 32 81 08 14 42 91 A1 B1 C1 09 23 33 52 F0 15 62 72 D1 0A 16 24 34 E1 25 F1 17 18 19 1A 26 27 28 29 2A 35 36 37 38 39 3A 43 44 45 46 47 48 49 4A 53 54 55 56 57 58 59 5A 63 64 65 66 67 68 69 6A 73 74 75 76 77 78 79 7A 82 83 84 85 86 87 88 89 8A 92 93 94 95 96 97 98 99 9A A2 A3 A4 A5 A6 A7 A8 A9 AA B2 B3 B4 B5 B6 B7 B8 B9 BA C2 C3 C4 C5 C6 C7 C8 C9 CA D2 D3 D4 D5 D6 D7 D8 D9 DA E2 E3 E4 E5 E6 E7 E8 E9 EA F2 F3 F4 F5 F6 F7 F8 F9 FA",
    ],
  ] as const;
  const body = tables.flatMap(([id, bits, vals]) => [id, ...hex(bits), ...hex(vals)]);
  return Uint8Array.from([0xff, 0xc4, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body]);
})();

/** A JPEG with Huffman tables: the picture as stored, or with the standard tables put before its scan. */
export function withHuffmanTables(jpeg: Uint8Array): Uint8Array {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return jpeg;
  for (let p = 2; p + 4 <= jpeg.length; ) {
    if (jpeg[p] !== 0xff) return jpeg;
    const marker = jpeg[p + 1];
    if (marker === 0xc4) return jpeg;
    if (marker === 0xda) {
      const out = new Uint8Array(jpeg.length + STANDARD_DHT.length);
      out.set(jpeg.subarray(0, p), 0);
      out.set(STANDARD_DHT, p);
      out.set(jpeg.subarray(p), p + STANDARD_DHT.length);
      return out;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      p += 2;
      continue;
    }
    p += 2 + ((jpeg[p + 2] << 8) | jpeg[p + 3]);
  }
  return jpeg;
}

type VideoInit = { output: (frame: VideoFrame) => void; error: (e: unknown) => void };
type AudioInit = { output: (data: AudioData) => void; error: (e: unknown) => void };

/** A stand-in for VideoDecoder that decodes Motion JPEG frames with the browser's image decoder. */
class JpegDecoder extends EventTarget {
  state: "unconfigured" | "configured" | "closed" = "unconfigured";
  decodeQueueSize = 0;
  private chain: Promise<void> = Promise.resolve();
  constructor(private init: VideoInit) {
    super();
  }
  configure() {
    this.state = "configured";
  }
  decode(chunk: EncodedVideoChunk) {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    const { timestamp, duration } = chunk;
    this.decodeQueueSize++;
    this.chain = this.chain.then(async () => {
      try {
        if (this.state === "closed") return;
        const bitmap = await createImageBitmap(new Blob([withHuffmanTables(data) as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }));
        const frame = new VideoFrame(bitmap, { timestamp, duration: duration ?? undefined });
        bitmap.close();
        this.init.output(frame);
      } catch (e) {
        this.init.error(e);
      } finally {
        this.decodeQueueSize--;
        this.dispatchEvent(new Event("dequeue"));
      }
    });
  }
  flush() {
    return this.chain;
  }
  close() {
    this.state = "closed";
  }
}

// ---------- PCM and ADPCM ----------

const IMA_STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
  1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const clamp16 = (v: number) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);

/** IMA ADPCM blocks (WAVE format 0x11) into interleaved 16-bit samples. */
export function decodeImaAdpcm(data: Uint8Array, channels: number, blockAlign: number): Int16Array {
  const perBlock = ((blockAlign - 4 * channels) * 8) / (4 * channels) + 1;
  const blocks = Math.floor(data.length / blockAlign);
  const out = new Int16Array(blocks * perBlock * channels);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let k = 0; k < blocks; k++) {
    const base = k * blockAlign;
    for (let ch = 0; ch < channels; ch++) {
      let pred = view.getInt16(base + ch * 4, true);
      let index = Math.min(88, data[base + ch * 4 + 2]);
      let o = (k * perBlock) * channels + ch;
      out[o] = pred;
      o += channels;
      // Data words alternate between channels, 8 samples (4 bytes) at a time, low nibble first.
      for (let g = 0; g * 8 < perBlock - 1; g++) {
        const at = base + 4 * channels + (g * channels + ch) * 4;
        for (let n = 0; n < 8 && g * 8 + n < perBlock - 1; n++) {
          const byte = data[at + (n >> 1)] ?? 0;
          const nib = n & 1 ? byte >> 4 : byte & 15;
          const step = IMA_STEPS[index]!;
          let diff = step >> 3;
          if (nib & 4) diff += step;
          if (nib & 2) diff += step >> 1;
          if (nib & 1) diff += step >> 2;
          pred = clamp16(nib & 8 ? pred - diff : pred + diff);
          index = Math.max(0, Math.min(88, index + IMA_INDEX[nib & 7]!));
          out[o] = pred;
          o += channels;
        }
      }
    }
  }
  return out;
}

const MS_ADAPT = [230, 230, 230, 230, 307, 409, 512, 614, 768, 614, 512, 409, 307, 230, 230, 230];
const MS_COEFS: [number, number][] = [
  [256, 0],
  [512, -256],
  [0, 0],
  [192, 64],
  [240, 0],
  [460, -208],
  [392, -232],
];

/** The coefficient pairs of a Microsoft ADPCM format (its WAVEFORMATEX extra bytes), or the standard seven. */
export function msAdpcmCoefficients(format: Uint8Array): [number, number][] {
  if (format.length < 22) return MS_COEFS;
  const view = new DataView(format.buffer, format.byteOffset, format.byteLength);
  const n = view.getUint16(20, true);
  const out: [number, number][] = [];
  for (let i = 0; i < n && 22 + i * 4 + 4 <= format.length; i++) out.push([view.getInt16(22 + i * 4, true), view.getInt16(24 + i * 4, true)]);
  return out.length ? out : MS_COEFS;
}

/** Microsoft ADPCM blocks (WAVE format 0x02) into interleaved 16-bit samples. */
export function decodeMsAdpcm(data: Uint8Array, channels: number, blockAlign: number, coefs: [number, number][]): Int16Array {
  const perBlock = ((blockAlign - 7 * channels) * 8) / (4 * channels) + 2;
  const blocks = Math.floor(data.length / blockAlign);
  const out = new Int16Array(blocks * perBlock * channels);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const c1 = new Int32Array(channels);
  const c2 = new Int32Array(channels);
  const delta = new Int32Array(channels);
  const s1 = new Int32Array(channels);
  const s2 = new Int32Array(channels);
  for (let k = 0; k < blocks; k++) {
    const base = k * blockAlign;
    let p = base;
    for (let ch = 0; ch < channels; ch++) {
      const [a, b] = coefs[Math.min(coefs.length - 1, data[p++]!)]!;
      c1[ch] = a;
      c2[ch] = b;
    }
    for (let ch = 0; ch < channels; ch++, p += 2) delta[ch] = view.getInt16(p, true);
    for (let ch = 0; ch < channels; ch++, p += 2) s1[ch] = view.getInt16(p, true);
    for (let ch = 0; ch < channels; ch++, p += 2) s2[ch] = view.getInt16(p, true);
    let o = k * perBlock * channels;
    for (let ch = 0; ch < channels; ch++) out[o++] = s2[ch]!;
    for (let ch = 0; ch < channels; ch++) out[o++] = s1[ch]!;
    const nibbles = (perBlock - 2) * channels;
    for (let n = 0; n < nibbles; n++) {
      const byte = data[p + (n >> 1)] ?? 0;
      const nib = n & 1 ? byte & 15 : byte >> 4;
      const ch = n % channels;
      const signed = nib & 8 ? nib - 16 : nib;
      const pred = (s1[ch]! * c1[ch]! + s2[ch]! * c2[ch]!) >> 8;
      const v = clamp16(pred + signed * delta[ch]!);
      s2[ch] = s1[ch]!;
      s1[ch] = v;
      delta[ch] = Math.max(16, (MS_ADAPT[nib]! * delta[ch]!) >> 8);
      out[o++] = v;
    }
  }
  return out;
}

/** What a soft audio codec name stands for: "x-pcm-s16", "x-pcm-u8", "x-pcm-s24", "x-pcm-s32", "x-pcm-f32", "x-pcm-f64", "x-ima-adpcm", "x-ms-adpcm". */
function decodeSamples(codec: string, data: Uint8Array, channels: number, format: Uint8Array | undefined): { format: AudioSampleFormat; data: ArrayBufferView; frames: number } {
  const blockAlign = format && format.length >= 14 ? format[12]! | (format[13]! << 8) : 0;
  switch (codec) {
    case "x-pcm-u8":
      return { format: "u8", data: data.slice(), frames: Math.floor(data.length / channels) };
    case "x-pcm-s16": {
      const n = Math.floor(data.length / 2 / channels) * channels;
      return { format: "s16", data: new Int16Array(data.slice(0, n * 2).buffer), frames: n / channels };
    }
    case "x-pcm-s24": {
      const n = Math.floor(data.length / 3 / channels) * channels;
      const out = new Int32Array(n);
      for (let i = 0; i < n; i++) out[i] = (data[i * 3]! << 8) | (data[i * 3 + 1]! << 16) | (data[i * 3 + 2]! << 24);
      return { format: "s32", data: out, frames: n / channels };
    }
    case "x-pcm-s32": {
      const n = Math.floor(data.length / 4 / channels) * channels;
      return { format: "s32", data: new Int32Array(data.slice(0, n * 4).buffer), frames: n / channels };
    }
    case "x-pcm-f32": {
      const n = Math.floor(data.length / 4 / channels) * channels;
      return { format: "f32", data: new Float32Array(data.slice(0, n * 4).buffer), frames: n / channels };
    }
    case "x-pcm-f64": {
      const n = Math.floor(data.length / 8 / channels) * channels;
      const src = new Float64Array(data.slice(0, n * 8).buffer);
      return { format: "f32", data: Float32Array.from(src), frames: n / channels };
    }
    case "x-ima-adpcm": {
      const out = decodeImaAdpcm(data, channels, blockAlign);
      return { format: "s16", data: out, frames: out.length / channels };
    }
    case "x-ms-adpcm": {
      const out = decodeMsAdpcm(data, channels, blockAlign, msAdpcmCoefficients(format ?? new Uint8Array(0)));
      return { format: "s16", data: out, frames: out.length / channels };
    }
  }
  throw new Error(`no decoder for ${codec}`);
}

/** A stand-in for AudioDecoder over PCM and ADPCM; the description is the WAVEFORMATEX. */
class SampleDecoder extends EventTarget {
  state: "unconfigured" | "configured" | "closed" = "unconfigured";
  readonly decodeQueueSize = 0;
  private config: AudioDecoderConfig | null = null;
  constructor(private init: AudioInit) {
    super();
  }
  configure(config: AudioDecoderConfig) {
    this.config = config;
    this.state = "configured";
  }
  decode(chunk: EncodedAudioChunk) {
    const c = this.config;
    if (!c || this.state === "closed") return;
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    try {
      const description = c.description ? new Uint8Array(ArrayBuffer.isView(c.description) ? c.description.buffer.slice(c.description.byteOffset, c.description.byteOffset + c.description.byteLength) : c.description) : undefined;
      const s = decodeSamples(c.codec, bytes, c.numberOfChannels, description);
      if (!s.frames) return;
      this.init.output(new AudioData({ format: s.format, sampleRate: c.sampleRate, numberOfFrames: s.frames, numberOfChannels: c.numberOfChannels, timestamp: chunk.timestamp, data: s.data as unknown as BufferSource }));
    } catch (e) {
      this.init.error(e);
    }
  }
  flush() {
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
  }
}

/** A VideoDecoder, or the Motion JPEG stand-in for "x-mjpeg". */
export function makeVideoDecoder(codec: string, init: VideoInit): VideoDecoder {
  return codec === "x-mjpeg" ? (new JpegDecoder(init) as unknown as VideoDecoder) : new VideoDecoder(init);
}

/** An AudioDecoder, or the PCM and ADPCM stand-in for "x-" codecs. */
export function makeAudioDecoder(codec: string, init: AudioInit): AudioDecoder {
  return isSoftCodec(codec) ? (new SampleDecoder(init) as unknown as AudioDecoder) : new AudioDecoder(init);
}
