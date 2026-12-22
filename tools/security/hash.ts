/**
 * Hashes for text and files. SHA-1/256/512 come from Web Crypto; MD5 is not
 * in Web Crypto (it is broken for security use), so it is implemented here
 * from RFC 1321 for checksums only.
 */
import { Sha256 } from "./sha256";

export type HashAlgorithm = "MD5" | "SHA-1" | "SHA-256" | "SHA-512";

// Per-round shift amounts and constants. K[i] = floor(abs(sin(i + 1)) * 2^32), written out
// because Math.sin is not guaranteed to be exact to the last bit in every browser.
const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

/** Incremental MD5: feed any number of chunks, memory stays constant. */
export class Md5 {
  private state = new Uint32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]);
  private tail = new Uint8Array(64);
  private tailLength = 0;
  private total = 0;
  private m = new Uint32Array(16);

  update(data: Uint8Array): this {
    this.total += data.length;
    let off = 0;
    if (this.tailLength) {
      const take = Math.min(64 - this.tailLength, data.length);
      this.tail.set(data.subarray(0, take), this.tailLength);
      this.tailLength += take;
      off = take;
      if (this.tailLength < 64) return this;
      this.block(new DataView(this.tail.buffer), 0);
      this.tailLength = 0;
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (; off + 64 <= data.length; off += 64) this.block(view, off);
    this.tail.set(data.subarray(off));
    this.tailLength = data.length - off;
    return this;
  }

  digest(): Uint8Array {
    const bits = this.total * 8;
    const pad = new Uint8Array((this.tailLength < 56 ? 56 : 120) - this.tailLength + 8);
    pad[0] = 0x80;
    const pv = new DataView(pad.buffer);
    pv.setUint32(pad.length - 8, bits >>> 0, true);
    pv.setUint32(pad.length - 4, Math.floor(bits / 0x1_0000_0000), true);
    this.update(pad);
    const out = new Uint8Array(16);
    const ov = new DataView(out.buffer);
    this.state.forEach((w, i) => ov.setUint32(i * 4, w, true));
    return out;
  }

  private block(view: DataView, off: number) {
    const m = this.m;
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(off + i * 4, true);
    let [a, b, c, d] = this.state;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + K[i] + m[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << S[i]) | (sum >>> (32 - S[i])))) >>> 0;
    }
    this.state[0] += a;
    this.state[1] += b;
    this.state[2] += c;
    this.state[3] += d;
  }
}

export function md5(data: Uint8Array): Uint8Array {
  return new Md5().update(data).digest();
}

/** Largest file hashed with SHA-1 or SHA-512: Web Crypto needs the whole file in memory at once. */
export const MAX_HASH_FILE_BYTES = 1024 * 1024 * 1024;
const SLICE = 8 * 1024 * 1024;
/** SHA-256 files above this size are streamed through our own implementation. */
const STREAM_SHA256_ABOVE = 64 * 1024 * 1024;

/** Hashes that work on files of any size, read in slices with constant memory. */
export const STREAMING_ALGORITHMS: readonly HashAlgorithm[] = ["MD5", "SHA-256"];

/**
 * Hash a file. MD5 and large SHA-256 files stream in slices; SHA-1, SHA-512 and
 * small SHA-256 files are read whole into Web Crypto, which is faster.
 */
export async function hashBlob(algorithm: HashAlgorithm, blob: Blob, progress?: (done: number, total: number) => void): Promise<Uint8Array> {
  if (algorithm === "SHA-256" && blob.size > STREAM_SHA256_ABOVE) {
    const h = new Sha256();
    for (let off = 0; off < blob.size; off += SLICE) {
      h.update(new Uint8Array(await blob.slice(off, off + SLICE).arrayBuffer()));
      progress?.(Math.min(off + SLICE, blob.size), blob.size);
    }
    return h.digest();
  }
  if (algorithm !== "MD5") {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    progress?.(blob.size, blob.size);
    return digest(algorithm, bytes);
  }
  const h = new Md5();
  for (let off = 0; off < blob.size; off += SLICE) {
    h.update(new Uint8Array(await blob.slice(off, off + SLICE).arrayBuffer()));
    progress?.(Math.min(off + SLICE, blob.size), blob.size);
  }
  return h.digest();
}

export async function digest(algorithm: HashAlgorithm, data: Uint8Array): Promise<Uint8Array> {
  if (algorithm === "MD5") return md5(data);
  return new Uint8Array(await crypto.subtle.digest(algorithm, data as Uint8Array<ArrayBuffer>));
}

export const toHex = (bytes: Uint8Array, upper = false) => {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return upper ? hex.toUpperCase() : hex;
};

export function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

/**
 * Compare a pasted hash with the result, ignoring case, spaces and a
 * "sha256:" style prefix; hex and Base64 are both accepted.
 */
export function sameHash(expected: string, bytes: Uint8Array): boolean {
  const e = expected.trim().replace(/^[a-z0-9-]+:/i, "").replace(/\s+/g, "");
  if (!e) return false;
  if (/^[0-9a-f]+$/i.test(e)) return e.toLowerCase() === toHex(bytes);
  return e.replace(/=+$/, "") === toBase64(bytes).replace(/=+$/, "");
}
