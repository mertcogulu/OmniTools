/** How much silence an AAC encoder puts in front of the sound, shared by the video and audio tools. */

const bytesOf = (b: AllowSharedBufferSource) => (ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : new Uint8Array(b)).slice();

/** Samples an AAC encoder adds in front (its priming), measured: a tone burst in, found again out. */
export async function aacPriming(config: AudioEncoderConfig): Promise<number> {
  const rate = config.sampleRate;
  const channels = config.numberOfChannels;
  const start = 8192;
  const total = start + 8192;
  const chunks: EncodedAudioChunk[] = [];
  let description: Uint8Array | undefined;
  const enc = new AudioEncoder({ output: (c, m) => (chunks.push(c), m?.decoderConfig?.description && !description && (description = bytesOf(m.decoderConfig.description))), error: () => {} });
  enc.configure(config);
  for (let at = 0; at < total; at += 4096) {
    const d = new Float32Array(4096 * channels);
    for (let i = 0; i < 4096; i++) {
      const k = at + i;
      const v = k >= start ? 0.5 * Math.sin(((k - start) * 2 * Math.PI * 1000) / rate) : 0;
      for (let ch = 0; ch < channels; ch++) d[ch * 4096 + i] = v;
    }
    enc.encode(new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: 4096, numberOfChannels: channels, timestamp: Math.round((at / rate) * 1e6), data: d }));
  }
  await enc.flush();
  enc.close();
  const out: number[] = [];
  const dec = new AudioDecoder({
    output: (a) => {
      const d = new Float32Array(a.numberOfFrames);
      a.copyTo(d, { planeIndex: 0, format: "f32-planar" });
      out.push(...d);
      a.close();
    },
    error: () => {},
  });
  dec.configure({ codec: config.codec, sampleRate: rate, numberOfChannels: channels, description });
  for (const c of chunks) dec.decode(c);
  await dec.flush();
  dec.close();
  const at = out.findIndex((x) => Math.abs(x) > 0.25);
  if (at < 0) return 2112;
  const delay = at - start;
  // Encoders use a handful of known values; the threshold lands a few samples into the burst.
  for (const known of [0, 1024, 2048, 2112]) if (Math.abs(delay - known) <= 48) return known;
  return Math.max(0, delay);
}
