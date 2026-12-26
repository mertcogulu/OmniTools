/** Byte helpers for the remuxers: big-endian readers and a growable writer with ISO box helpers. */

export const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
export const u24 = (b: Uint8Array, i: number) => (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
export const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
export const s32 = (b: Uint8Array, i: number) => (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
export const u64 = (b: Uint8Array, i: number) => u32(b, i) * 2 ** 32 + u32(b, i + 4);
/** Signed 64-bit; exact for the values a media file can hold (below 2^53). */
export const s64 = (b: Uint8Array, i: number) => s32(b, i) * 2 ** 32 + u32(b, i + 4);
export const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, Math.min(b.length, i + n)));

export class Writer {
  private buf = new Uint8Array(4096);
  length = 0;

  private room(n: number) {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  u8(v: number) {
    this.room(1);
    this.buf[this.length++] = v & 0xff;
    return this;
  }
  u16(v: number) {
    this.room(2);
    this.buf[this.length++] = (v >>> 8) & 0xff;
    this.buf[this.length++] = v & 0xff;
    return this;
  }
  u24(v: number) {
    return this.u8(v >>> 16).u16(v & 0xffff);
  }
  u32(v: number) {
    this.room(4);
    const b = this.buf;
    const n = v >>> 0;
    b[this.length++] = n >>> 24;
    b[this.length++] = (n >>> 16) & 0xff;
    b[this.length++] = (n >>> 8) & 0xff;
    b[this.length++] = n & 0xff;
    return this;
  }
  u64(v: number) {
    return this.u32(Math.floor(v / 2 ** 32)).u32(v % 2 ** 32);
  }
  /** Signed 64-bit (two's complement) for values below 2^53. */
  s64(v: number) {
    if (v >= 0) return this.u64(v);
    const hi = Math.floor(v / 2 ** 32);
    return this.u32(hi >>> 0).u32((v - hi * 2 ** 32) >>> 0);
  }
  bytes(b: Uint8Array) {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }
  ascii(s: string) {
    for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i));
    return this;
  }
  zeros(n: number) {
    this.room(n);
    this.buf.fill(0, this.length, this.length + n);
    this.length += n;
    return this;
  }
  patch32(at: number, v: number) {
    const n = v >>> 0;
    this.buf[at] = n >>> 24;
    this.buf[at + 1] = (n >>> 16) & 0xff;
    this.buf[at + 2] = (n >>> 8) & 0xff;
    this.buf[at + 3] = n & 0xff;
  }
  /** An ISO box: size, type, then whatever `body` writes. */
  box(type: string, body: () => void) {
    const start = this.length;
    this.u32(0).ascii(type);
    body();
    this.patch32(start, this.length - start);
    return this;
  }
  full(type: string, version: number, flags: number, body: () => void) {
    return this.box(type, () => {
      this.u8(version).u24(flags);
      body();
    });
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

/** Contiguous byte ranges of the source, merged where they touch, ready to become Blob parts. */
export class Ranges {
  readonly list: [number, number][] = [];
  total = 0;
  add(start: number, end: number) {
    if (end <= start) return;
    const last = this.list[this.list.length - 1];
    if (last && last[1] === start) last[1] = end;
    else this.list.push([start, end]);
    this.total += end - start;
  }
}

/** Output bytes made of source ranges (merged where they touch) with new bytes between them. */
export class Pieces {
  private items: ([number, number] | Uint8Array)[] = [];
  total = 0;
  range(start: number, end: number) {
    if (end <= start) return;
    const last = this.items[this.items.length - 1];
    if (last && !(last instanceof Uint8Array) && last[1] === start) last[1] = end;
    else this.items.push([start, end]);
    this.total += end - start;
  }
  bytes(b: Uint8Array) {
    this.items.push(b);
    this.total += b.length;
  }
  parts(source: Blob): (Blob | Uint8Array)[] {
    return this.items.map((x) => (x instanceof Uint8Array ? x : source.slice(x[0], x[1])));
  }
}

/** Blob parts are capped so a single Blob never holds hundreds of thousands of pieces. */
export function blobOf(parts: (Blob | Uint8Array)[], type: string): Blob {
  const groups: Blob[] = [];
  for (let i = 0; i < parts.length; i += 4096) groups.push(new Blob(parts.slice(i, i + 4096) as BlobPart[]));
  return new Blob(groups, { type });
}
