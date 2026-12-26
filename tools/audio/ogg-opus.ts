/**
 * Ogg Opus files (RFC 7845): an identification header (OpusHead), a comment header (OpusTags) and
 * Opus packets, carried in Ogg pages (RFC 3533) whose granule positions count 48 kHz samples.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

/** Ogg's CRC-32: polynomial 0x04C11DB7, not reflected, starting at 0, no final XOR. */
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return crc >>> 0;
}

/** Samples (at 48 kHz) an Opus packet decodes to, from its TOC byte (RFC 6716 §3.1). */
export function opusSamples(packet: Uint8Array): number {
  if (!packet.length) return 0;
  const toc = packet[0];
  const config = toc >> 3;
  const size = config < 12 ? [480, 960, 1920, 2880][config & 3] : config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3];
  const code = toc & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : packet.length > 1 ? packet[1] & 0x3f : 0;
  return size * frames;
}

/** OpusHead: version 1, channel count, pre-skip, the input's sample rate, no gain, mapping family 0. */
export function opusHead(channels: number, preSkip: number, inputRate: number): Uint8Array {
  const b = new Uint8Array(19);
  b.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);
  const v = new DataView(b.buffer);
  b[8] = 1;
  b[9] = channels;
  v.setUint16(10, preSkip, true);
  v.setUint32(12, inputRate, true);
  v.setInt16(16, 0, true);
  b[18] = 0;
  return b;
}

/** OpusTags with a vendor string and `KEY=value` comments. */
export function opusTags(vendor: string, comments: string[] = []): Uint8Array {
  const enc = new TextEncoder();
  const parts = [enc.encode(vendor), ...comments.map((c) => enc.encode(c))];
  const b = new Uint8Array(8 + 4 + parts[0].length + 4 + parts.slice(1).reduce((n, p) => n + 4 + p.length, 0));
  const v = new DataView(b.buffer);
  b.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0);
  let at = 8;
  v.setUint32(at, parts[0].length, true);
  b.set(parts[0], at + 4);
  at += 4 + parts[0].length;
  v.setUint32(at, comments.length, true);
  at += 4;
  for (const p of parts.slice(1)) {
    v.setUint32(at, p.length, true);
    b.set(p, at + 4);
    at += 4 + p.length;
  }
  return b;
}

function page(packets: Uint8Array[], flags: number, granule: number, serial: number, sequence: number, continued: boolean): Uint8Array {
  const lacing: number[] = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) {
      lacing.push(255);
      n -= 255;
    }
    lacing.push(n);
  }
  const body = packets.reduce((n, p) => n + p.length, 0);
  const b = new Uint8Array(27 + lacing.length + body);
  const v = new DataView(b.buffer);
  b.set([0x4f, 0x67, 0x67, 0x53], 0);
  b[4] = 0;
  b[5] = flags | (continued ? 1 : 0);
  // Granule position: a 64-bit little-endian count (-1 when no packet ends on the page).
  const lo = granule < 0 ? 0xffffffff : granule % 0x100000000;
  const hi = granule < 0 ? 0xffffffff : Math.floor(granule / 0x100000000);
  v.setUint32(6, lo, true);
  v.setUint32(10, hi, true);
  v.setUint32(14, serial, true);
  v.setUint32(18, sequence, true);
  b[26] = lacing.length;
  b.set(lacing, 27);
  let at = 27 + lacing.length;
  for (const p of packets) {
    b.set(p, at);
    at += p.length;
  }
  v.setUint32(22, oggCrc(b), true);
  return b;
}

/**
 * The whole file. `samples` is how many 48 kHz samples the sound lasts (without the pre-skip):
 * the last page's granule position cuts the encoder's padding off at exactly that length.
 */
export function writeOggOpus(packets: Uint8Array[], o: { channels: number; preSkip: number; inputRate: number; samples: number; vendor: string; comments?: string[]; serial?: number }): Blob {
  const serial = o.serial ?? 0x5475_6c79;
  const pages: Uint8Array[] = [];
  let sequence = 0;
  pages.push(page([opusHead(o.channels, o.preSkip, o.inputRate)], 0x02, 0, serial, sequence++, false));
  pages.push(page([opusTags(o.vendor, o.comments)], 0, 0, serial, sequence++, false));
  // Granule positions count every decoded sample from 0, the pre-skip included (RFC 7845 §4).
  const end = o.preSkip + o.samples;
  let granule = 0;
  let batch: Uint8Array[] = [];
  let segments = 0;
  let bytes = 0;
  packets.forEach((p, i) => {
    const need = Math.floor(p.length / 255) + 1;
    if (batch.length && (segments + need > 255 || bytes + p.length > 8000)) {
      pages.push(page(batch, 0, Math.min(granule, end), serial, sequence++, false));
      batch = [];
      segments = 0;
      bytes = 0;
    }
    batch.push(p);
    segments += need;
    bytes += p.length;
    granule += opusSamples(p);
    if (i === packets.length - 1) pages.push(page(batch, 0x04, end, serial, sequence++, false));
  });
  if (!packets.length) pages.push(page([], 0x04, end, serial, sequence++, false));
  return new Blob(pages as BlobPart[], { type: "audio/ogg" });
}
