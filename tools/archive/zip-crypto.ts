/**
 * Password-protected ZIP files (own code, unit-tested):
 *
 * - WinZip AES (AE-1/AE-2, the format 7-Zip, WinRAR, WinZip and Keka use): PBKDF2-HMAC-SHA1 with
 *   1000 iterations and HMAC-SHA1 authentication come from Web Crypto. AES itself is implemented
 *   here, because WinZip's counter mode increments a little-endian counter, which Web Crypto's
 *   AES-CTR can't do.
 * - Traditional PKWARE encryption ("ZipCrypto"), which is weak but the only kind Windows Explorer
 *   opens. It is offered for creation only with a warning, and read for extraction.
 *
 * Archives are written without ZIP64, so the tool keeps input well below 4 GB.
 */
import { deflateSync, Inflate } from "fflate";
import { crc32 } from "./zip-reader";
import { archivePaths, isPrecompressed } from "./zip-writer";

/* ---------- AES block cipher (FIPS-197), encryption direction only ---------- */

const SBOX = new Uint8Array(256);
const T0 = new Uint32Array(256),
  T1 = new Uint32Array(256),
  T2 = new Uint32Array(256),
  T3 = new Uint32Array(256);
(() => {
  // Build the S-box from multiplicative inverses in GF(2^8), then the round tables.
  const exp = new Uint8Array(256),
    log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x ^= (x << 1) ^ (x & 0x80 ? 0x1b : 0);
    x &= 0xff;
  }
  for (let i = 0; i < 256; i++) {
    let s = i === 0 ? 0 : exp[(255 - log[i]!) % 255]!;
    s = s ^ ((s << 1) | (s >> 7)) ^ ((s << 2) | (s >> 6)) ^ ((s << 3) | (s >> 5)) ^ ((s << 4) | (s >> 4)) ^ 0x63;
    SBOX[i] = s & 0xff;
  }
  for (let i = 0; i < 256; i++) {
    const s = SBOX[i]!;
    const s2 = ((s << 1) ^ (s & 0x80 ? 0x1b : 0)) & 0xff;
    const s3 = s2 ^ s;
    const t = ((s2 << 24) | (s << 16) | (s << 8) | s3) >>> 0;
    T0[i] = t;
    T1[i] = ((t >>> 8) | (t << 24)) >>> 0;
    T2[i] = ((t >>> 16) | (t << 16)) >>> 0;
    T3[i] = ((t >>> 24) | (t << 8)) >>> 0;
  }
})();

export interface AesKey {
  rk: Uint32Array;
  rounds: number;
}

export function aesKey(key: Uint8Array): AesKey {
  const nk = key.length / 4;
  if (![4, 6, 8].includes(nk)) throw new Error("AES key must be 16, 24 or 32 bytes");
  const rounds = nk + 6;
  const w = new Uint32Array(4 * (rounds + 1));
  for (let i = 0; i < nk; i++) w[i] = ((key[4 * i]! << 24) | (key[4 * i + 1]! << 16) | (key[4 * i + 2]! << 8) | key[4 * i + 3]!) >>> 0;
  let rcon = 1;
  const sub = (t: number) => ((SBOX[t >>> 24]! << 24) | (SBOX[(t >>> 16) & 255]! << 16) | (SBOX[(t >>> 8) & 255]! << 8) | SBOX[t & 255]!) >>> 0;
  for (let i = nk; i < w.length; i++) {
    let t = w[i - 1]!;
    if (i % nk === 0) {
      t = (sub(((t << 8) | (t >>> 24)) >>> 0) ^ (rcon << 24)) >>> 0;
      rcon = ((rcon << 1) ^ (rcon & 0x80 ? 0x1b : 0)) & 0xff;
    } else if (nk > 6 && i % nk === 4) t = sub(t);
    w[i] = (w[i - nk]! ^ t) >>> 0;
  }
  return { rk: w, rounds };
}

/** Encrypts the 16-byte block at `inp[io]` into `out[oo]`. */
export function aesEncryptBlock(k: AesKey, inp: Uint8Array, io: number, out: Uint8Array, oo: number): void {
  const rk = k.rk;
  let s0 = ((inp[io]! << 24) | (inp[io + 1]! << 16) | (inp[io + 2]! << 8) | inp[io + 3]!) ^ rk[0]!;
  let s1 = ((inp[io + 4]! << 24) | (inp[io + 5]! << 16) | (inp[io + 6]! << 8) | inp[io + 7]!) ^ rk[1]!;
  let s2 = ((inp[io + 8]! << 24) | (inp[io + 9]! << 16) | (inp[io + 10]! << 8) | inp[io + 11]!) ^ rk[2]!;
  let s3 = ((inp[io + 12]! << 24) | (inp[io + 13]! << 16) | (inp[io + 14]! << 8) | inp[io + 15]!) ^ rk[3]!;
  let r = 4;
  for (let round = 1; round < k.rounds; round++, r += 4) {
    const t0 = T0[s0 >>> 24]! ^ T1[(s1 >>> 16) & 255]! ^ T2[(s2 >>> 8) & 255]! ^ T3[s3 & 255]! ^ rk[r]!;
    const t1 = T0[s1 >>> 24]! ^ T1[(s2 >>> 16) & 255]! ^ T2[(s3 >>> 8) & 255]! ^ T3[s0 & 255]! ^ rk[r + 1]!;
    const t2 = T0[s2 >>> 24]! ^ T1[(s3 >>> 16) & 255]! ^ T2[(s0 >>> 8) & 255]! ^ T3[s1 & 255]! ^ rk[r + 2]!;
    const t3 = T0[s3 >>> 24]! ^ T1[(s0 >>> 16) & 255]! ^ T2[(s1 >>> 8) & 255]! ^ T3[s2 & 255]! ^ rk[r + 3]!;
    s0 = t0;
    s1 = t1;
    s2 = t2;
    s3 = t3;
  }
  const last = (a: number, b: number, c: number, d: number, key: number) => ((SBOX[a >>> 24]! << 24) | (SBOX[(b >>> 16) & 255]! << 16) | (SBOX[(c >>> 8) & 255]! << 8) | SBOX[d & 255]!) ^ key;
  const o = [last(s0, s1, s2, s3, rk[r]!), last(s1, s2, s3, s0, rk[r + 1]!), last(s2, s3, s0, s1, rk[r + 2]!), last(s3, s0, s1, s2, rk[r + 3]!)];
  for (let i = 0; i < 4; i++) {
    out[oo + 4 * i] = o[i]! >>> 24;
    out[oo + 4 * i + 1] = (o[i]! >>> 16) & 255;
    out[oo + 4 * i + 2] = (o[i]! >>> 8) & 255;
    out[oo + 4 * i + 3] = o[i]! & 255;
  }
}

/** WinZip AES counter mode: a 16-byte little-endian counter starting at 1. Encrypts or decrypts in place. */
export function winzipCtr(k: AesKey, data: Uint8Array, onProgress?: (done: number) => void): void {
  const counter = new Uint8Array(16);
  const stream = new Uint8Array(16);
  for (let at = 0; at < data.length; at += 16) {
    for (let j = 0; j < 8 && ++counter[j]! === 256; j++) counter[j] = 0;
    aesEncryptBlock(k, counter, 0, stream, 0);
    const end = Math.min(16, data.length - at);
    for (let i = 0; i < end; i++) data[at + i]! ^= stream[i]!;
    if (onProgress && (at & 0xfffff) === 0) onProgress(at);
  }
}

/* ---------- key derivation and authentication (Web Crypto) ---------- */

export type AesStrength = 1 | 2 | 3;
const KEY_LEN: Record<AesStrength, number> = { 1: 16, 2: 24, 3: 32 };
const SALT_LEN: Record<AesStrength, number> = { 1: 8, 2: 12, 3: 16 };

async function deriveKeys(password: string, salt: Uint8Array, strength: AesStrength) {
  const n = KEY_LEN[strength];
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-1", salt: salt as Uint8Array<ArrayBuffer>, iterations: 1000 }, base, (2 * n + 2) * 8));
  const hmac = await crypto.subtle.importKey("raw", bits.slice(n, 2 * n), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  return { aes: aesKey(bits.subarray(0, n)), hmac, verifier: bits.subarray(2 * n, 2 * n + 2) };
}

async function authCode(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, data as Uint8Array<ArrayBuffer>)).subarray(0, 10);
}

/* ---------- traditional PKWARE encryption ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

class ZipCrypto {
  private k0 = 0x12345678;
  private k1 = 0x23456789;
  private k2 = 0x34567890;
  constructor(password: Uint8Array) {
    for (const b of password) this.update(b);
  }
  private update(b: number) {
    this.k0 = (this.k0 >>> 8) ^ CRC_TABLE[(this.k0 ^ b) & 0xff]!;
    this.k1 = (Math.imul((this.k1 + (this.k0 & 0xff)) >>> 0, 134775813) + 1) >>> 0;
    this.k2 = (this.k2 >>> 8) ^ CRC_TABLE[(this.k2 ^ (this.k1 >>> 24)) & 0xff]!;
  }
  private stream() {
    const t = (this.k2 | 2) & 0xffff;
    return (Math.imul(t, t ^ 1) >>> 8) & 0xff;
  }
  encrypt(data: Uint8Array) {
    for (let i = 0; i < data.length; i++) {
      const p = data[i]!;
      data[i] = p ^ this.stream();
      this.update(p);
    }
  }
  decrypt(data: Uint8Array) {
    for (let i = 0; i < data.length; i++) {
      const p = data[i]! ^ this.stream();
      data[i] = p;
      this.update(p);
    }
  }
}

/**
 * Bytes of the password for ZipCrypto. The format predates Unicode; 7-Zip and Info-ZIP use the
 * raw UTF-8 bytes for non-ASCII passwords, so we do the same.
 */
const pwBytes = (password: string) => new TextEncoder().encode(password);

/* ---------- writing ---------- */

export type ZipEncryption = "aes256" | "zipcrypto";

export interface EncryptInput {
  data: Uint8Array;
  path: string;
  lastModified: number;
}

function dosDateTime(ms: number): [time: number, date: number] {
  const d = new Date(Math.max(ms || Date.now(), Date.UTC(1980, 0, 2)));
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return [time, date];
}

export async function createEncryptedZip(inputs: readonly EncryptInput[], password: string, o: { encryption: ZipEncryption; level: 0 | 6 | 9 }, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
  if (!password) throw new Error("empty password");
  const enc = new TextEncoder();
  const total = inputs.reduce((n, f) => n + f.data.length, 0);
  const paths = archivePaths(inputs.map((f) => f.path));
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  let done = 0;
  for (const [i, input] of inputs.entries()) {
    const name = enc.encode(paths[i]!);
    const crc = crc32(input.data);
    const deflate = o.level > 0 && !isPrecompressed(paths[i]!) && input.data.length > 0;
    let body = deflate ? deflateSync(input.data, { level: o.level }) : input.data;
    let method = deflate ? 8 : 0;
    if (deflate && body.length >= input.data.length) {
      body = input.data;
      method = 0;
    }
    const [time, date] = dosDateTime(input.lastModified);
    let payload: Uint8Array;
    let extra = new Uint8Array(0);
    let storedMethod = method;
    let storedCrc = crc;
    let version = 20;
    if (o.encryption === "aes256") {
      const salt = crypto.getRandomValues(new Uint8Array(SALT_LEN[3]));
      const keys = await deriveKeys(password, salt, 3);
      const cipher = body.slice();
      winzipCtr(keys.aes, cipher, (d) => onProgress?.(done + d, total));
      const mac = await authCode(keys.hmac, cipher);
      payload = new Uint8Array(salt.length + 2 + cipher.length + 10);
      payload.set(salt, 0);
      payload.set(keys.verifier, salt.length);
      payload.set(cipher, salt.length + 2);
      payload.set(mac, salt.length + 2 + cipher.length);
      // AE-2 (no CRC) for tiny files, where a CRC would reveal too much; AE-1 otherwise.
      const ae = input.data.length < 20 ? 2 : 1;
      if (ae === 2) storedCrc = 0;
      extra = new Uint8Array([0x01, 0x99, 7, 0, ae, 0, 0x41, 0x45, 3, method & 255, method >> 8]);
      storedMethod = 99;
      version = 51;
    } else {
      const zc = new ZipCrypto(pwBytes(password));
      const header = crypto.getRandomValues(new Uint8Array(12));
      header[11] = crc >>> 24;
      payload = new Uint8Array(12 + body.length);
      payload.set(header, 0);
      payload.set(body, 12);
      zc.encrypt(payload);
    }
    const flags = 0x0001 | 0x0800;
    const local = new Uint8Array(30 + name.length + extra.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, version, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, storedMethod, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, storedCrc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, input.data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, extra.length, true);
    local.set(name, 30);
    local.set(extra, 30 + name.length);
    const central = new Uint8Array(46 + name.length + extra.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 63, true);
    cv.setUint16(6, version, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, storedMethod, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, storedCrc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, input.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    central.set(extra, 46 + name.length);
    locals.push(local, payload);
    centrals.push(central);
    offset += local.length + payload.length;
    if (offset > 0xffffffff - 1) throw new Error("archive too large");
    done += input.data.length;
    onProgress?.(done, total);
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, inputs.length, true);
  ev.setUint16(10, inputs.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const part of [...locals, ...centrals, eocd]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/* ---------- reading ---------- */

export interface EncryptedEntryInfo {
  path: string;
  size: number;
  offset: number;
  compressedSize: number;
  crc: number;
  method: number;
  flags?: number;
}

export type DecryptResult = { ok: true; data: Uint8Array } | { ok: false; reason: "wrong_password" | "tampered" | "unsupported" | "corrupt" };

export type EncryptionKind = { kind: "none" } | { kind: "zipcrypto" } | { kind: "aes"; strength: AesStrength; ae: number; method: number } | { kind: "other" };

function localHeader(data: Uint8Array, e: EncryptedEntryInfo) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const h = e.offset;
  if (h + 30 > data.length || v.getUint32(h, true) !== 0x04034b50) return null;
  const flags = v.getUint16(h + 6, true);
  const method = v.getUint16(h + 8, true);
  const time = v.getUint16(h + 10, true);
  const nameLen = v.getUint16(h + 26, true);
  const extraLen = v.getUint16(h + 28, true);
  const extraStart = h + 30 + nameLen;
  const start = extraStart + extraLen;
  if (start + e.compressedSize > data.length) return null;
  let aes: { strength: AesStrength; ae: number; method: number } | null = null;
  for (let p = extraStart; p + 4 <= start; ) {
    const id = v.getUint16(p, true);
    const len = v.getUint16(p + 2, true);
    if (id === 0x9901 && len >= 7) {
      const s = data[p + 8]!;
      if (s >= 1 && s <= 3) aes = { ae: v.getUint16(p + 4, true), strength: s as AesStrength, method: v.getUint16(p + 9, true) };
    }
    p += 4 + len;
  }
  return { flags, method, time, start, aes };
}

export function encryptionOf(data: Uint8Array, e: EncryptedEntryInfo): EncryptionKind {
  const h = localHeader(data, e);
  if (!h) return { kind: "other" };
  if (!(h.flags & 1)) return { kind: "none" };
  if (h.method === 99 && h.aes) return { kind: "aes", ...h.aes };
  if (h.flags & 0x40) return { kind: "other" }; // strong encryption (PKWARE SES)
  return { kind: "zipcrypto" };
}

function inflateTo(raw: Uint8Array, size: number): Uint8Array | null {
  const out = new Uint8Array(size);
  let written = 0;
  let ok = true;
  const inflater = new Inflate((chunk) => {
    if (written + chunk.length > size) {
      ok = false;
      return;
    }
    out.set(chunk, written);
    written += chunk.length;
  });
  try {
    inflater.push(raw, true);
  } catch {
    return null;
  }
  return ok && written === size ? out : null;
}

function decompress(method: number, raw: Uint8Array, size: number): Uint8Array | null | "unsupported" {
  if (method === 0) return raw.length === size ? raw : null;
  if (method === 8) return inflateTo(raw, size);
  return "unsupported";
}

/** Decrypts and decompresses one entry. A wrong password is reported, not thrown. */
export async function decryptEntry(data: Uint8Array, e: EncryptedEntryInfo, password: string, onProgress?: (done: number) => void): Promise<DecryptResult> {
  const h = localHeader(data, e);
  if (!h) return { ok: false, reason: "corrupt" };
  const raw = data.subarray(h.start, h.start + e.compressedSize);
  if (!(h.flags & 1)) {
    const out = decompress(h.method, raw.slice(), e.size);
    if (out === "unsupported") return { ok: false, reason: "unsupported" };
    if (!out || crc32(out) !== e.crc) return { ok: false, reason: "corrupt" };
    return { ok: true, data: out };
  }
  if (h.method === 99 && h.aes) {
    const saltLen = SALT_LEN[h.aes.strength];
    if (raw.length < saltLen + 12) return { ok: false, reason: "corrupt" };
    const salt = raw.subarray(0, saltLen);
    const verifier = raw.subarray(saltLen, saltLen + 2);
    const cipher = raw.slice(saltLen + 2, raw.length - 10);
    const mac = raw.subarray(raw.length - 10);
    const keys = await deriveKeys(password, salt, h.aes.strength);
    if (keys.verifier[0] !== verifier[0] || keys.verifier[1] !== verifier[1]) return { ok: false, reason: "wrong_password" };
    const expect = await authCode(keys.hmac, cipher);
    if (expect.some((b, i) => b !== mac[i])) return { ok: false, reason: "tampered" };
    winzipCtr(keys.aes, cipher, onProgress);
    const out = decompress(h.aes.method, cipher, e.size);
    if (out === "unsupported") return { ok: false, reason: "unsupported" };
    if (!out) return { ok: false, reason: "corrupt" };
    if (h.aes.ae === 1 && e.crc !== 0 && crc32(out) !== e.crc) return { ok: false, reason: "corrupt" };
    return { ok: true, data: out };
  }
  if (h.flags & 0x40) return { ok: false, reason: "unsupported" };
  // ZipCrypto: the 12th header byte must match the CRC's (or, with a data descriptor, the time's) high byte.
  if (raw.length < 12) return { ok: false, reason: "corrupt" };
  const buf = raw.slice();
  new ZipCrypto(pwBytes(password)).decrypt(buf);
  const check = h.flags & 0x08 ? h.time >>> 8 : e.crc >>> 24;
  if (buf[11] !== check) return { ok: false, reason: "wrong_password" };
  const out = decompress(h.method, buf.subarray(12), e.size);
  if (out === "unsupported") return { ok: false, reason: "unsupported" };
  // One wrong password in 256 passes the header check; the CRC catches it.
  if (!out || crc32(out) !== e.crc) return { ok: false, reason: "wrong_password" };
  return { ok: true, data: out };
}
