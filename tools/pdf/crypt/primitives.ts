/**
 * Cryptographic building blocks of the PDF Standard security handler.
 *
 * MD5 and RC4 are written out here because Web Crypto deliberately does not
 * offer them (both are broken; PDF still needs them to open older files).
 * SHA-2 and AES come from Web Crypto. Nothing here is used for anything but
 * reading and writing PDF encryption.
 */

/** MD5 (RFC 1321). */
export function md5(data: Uint8Array): Uint8Array {
  const K = new Int32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0;
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const len = data.length;
  const padded = new Uint8Array(((len + 8) >> 6) * 64 + 64);
  padded.set(data);
  padded[len] = 0x80;
  const bits = len * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bits >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301 | 0;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476 | 0;
  const M = new Int32Array(16);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = view.getInt32(off + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      const s = S[(i >> 4) * 4 + (i & 3)];
      const x = (a + f + K[i] + M[g]) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setInt32(i * 4, v, true));
  return out;
}

/** RC4: encryption and decryption are the same operation. */
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

export const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

const buf = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;
const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error("Web Crypto is not available");
  return globalThis.crypto.subtle;
};

export async function sha(bits: 256 | 384 | 512, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle().digest(`SHA-${bits}`, buf(data)));
}

const aesKey = (key: Uint8Array, usage: "encrypt" | "decrypt") => subtle().importKey("raw", buf(key), "AES-CBC", false, [usage]);

/** AES-CBC encryption; without padding the input must be whole blocks. */
export async function aesCbcEncrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, pad: boolean): Promise<Uint8Array> {
  const out = new Uint8Array(await subtle().encrypt({ name: "AES-CBC", iv: buf(iv) }, await aesKey(key, "encrypt"), buf(data)));
  // Web Crypto always pads; on whole blocks that adds one block, which is dropped.
  return pad ? out : out.subarray(0, data.length);
}

/**
 * AES-CBC decryption. With `pad`, PKCS #5 padding is removed when it is valid
 * and kept otherwise (some PDF writers pad wrongly); without it the data is
 * returned whole.
 */
export async function aesCbcDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array, pad: boolean): Promise<Uint8Array> {
  if (!data.length || data.length % 16) return new Uint8Array();
  const k = await aesKey(key, "decrypt");
  // Web Crypto insists on valid padding, so a block that decrypts to sixteen
  // 0x10 bytes is added: E = AES(0x10… XOR last ciphertext block), made with
  // one-block CBC encryption.
  const last = data.subarray(data.length - 16);
  const extra = (await aesCbcEncrypt(key, last, new Uint8Array(16).fill(16), false)).subarray(0, 16);
  const plain = new Uint8Array(await subtle().decrypt({ name: "AES-CBC", iv: buf(iv) }, k, buf(concat(data, extra))));
  if (!pad) return plain;
  const n = plain[plain.length - 1];
  if (n < 1 || n > 16 || n > plain.length || !plain.subarray(plain.length - n).every((b) => b === n)) return plain;
  return plain.subarray(0, plain.length - n);
}
