/**
 * The PDF Standard security handler (ISO 32000-2, 7.6.4): password checks,
 * file keys and the encryption of strings and streams, for revisions 2–6
 * (RC4 40–128-bit, AES-128 and AES-256). Unit-tested against files encrypted
 * by macOS and checked with PDF.js.
 */
import { PDFArray, PDFBool, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFObject } from "pdf-lib";
import { aesCbcDecrypt, aesCbcEncrypt, concat, md5, randomBytes, rc4, sha } from "./primitives";

export type CryptMethod = "none" | "rc4" | "aesv2" | "aesv3";

export interface SecurityInfo {
  v: number;
  r: number;
  /** File key length in bytes. */
  length: number;
  o: Uint8Array;
  u: Uint8Array;
  oe: Uint8Array;
  ue: Uint8Array;
  p: number;
  encryptMetadata: boolean;
  stream: CryptMethod;
  string: CryptMethod;
  id0: Uint8Array;
}

/** The 32-byte padding string of Algorithm 2. */
const PAD = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

/** The bytes of a literal string, with every escape of 7.3.4.2 resolved. */
export function literalBytes(raw: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    let c = raw.charCodeAt(i);
    if (c === 13) {
      // An unescaped end of line is a single line feed.
      if (raw.charCodeAt(i + 1) === 10) i++;
      out.push(10);
      continue;
    }
    if (c !== 92) {
      out.push(c & 255);
      continue;
    }
    c = raw.charCodeAt(++i);
    if (Number.isNaN(c)) break;
    const simple: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12, 40: 40, 41: 41, 92: 92 };
    if (c in simple) out.push(simple[c]);
    else if (c === 13) {
      if (raw.charCodeAt(i + 1) === 10) i++;
    } else if (c === 10) {
      // Line continuation.
    } else if (c >= 48 && c <= 55) {
      let v = c - 48;
      for (let k = 0; k < 2 && raw.charCodeAt(i + 1) >= 48 && raw.charCodeAt(i + 1) <= 55; k++) v = v * 8 + raw.charCodeAt(++i) - 48;
      out.push(v & 255);
    } else out.push(c & 255);
  }
  return new Uint8Array(out);
}

export function hexBytes(raw: string): Uint8Array {
  const hex = raw.replace(/[^0-9a-fA-F]/g, "");
  const even = hex.length % 2 ? `${hex}0` : hex;
  const out = new Uint8Array(even.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(even.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export const stringBytes = (o: PDFObject | undefined): Uint8Array =>
  o instanceof PDFHexString ? hexBytes(o.asString()) : o instanceof PDFString ? literalBytes(o.asString()) : new Uint8Array();

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const hexString = (b: Uint8Array) => PDFHexString.of(toHex(b));

/** Reads the Encrypt dictionary; null when the handler or method is not supported. */
export function readSecurity(enc: PDFDict, id0: Uint8Array): SecurityInfo | null {
  if (enc.lookup(PDFName.of("Filter")) !== PDFName.of("Standard")) return null;
  const num = (k: string, d: number) => {
    const v = enc.lookup(PDFName.of(k));
    return v instanceof PDFNumber ? v.asNumber() : d;
  };
  const v = num("V", 0);
  const r = num("R", 2);
  const bits = num("Length", 40);
  let stream: CryptMethod = "rc4";
  let string: CryptMethod = "rc4";
  let length = v === 1 ? 5 : Math.max(5, Math.min(16, Math.floor(bits / 8)));
  if (v === 4 || v === 5) {
    const cf = enc.lookup(PDFName.of("CF"));
    const method = (key: "StmF" | "StrF"): CryptMethod | null => {
      const name = enc.lookup(PDFName.of(key));
      if (!(name instanceof PDFName) || name === PDFName.of("Identity")) return "none";
      const filter = cf instanceof PDFDict ? cf.lookup(name) : undefined;
      if (!(filter instanceof PDFDict)) return null;
      const cfm = filter.lookup(PDFName.of("CFM"));
      if (cfm === PDFName.of("V2")) return "rc4";
      if (cfm === PDFName.of("AESV2")) return "aesv2";
      if (cfm === PDFName.of("AESV3")) return "aesv3";
      if (cfm === undefined || cfm === PDFName.of("None")) return "none";
      return null;
    };
    const s = method("StmF");
    const t = method("StrF");
    if (s === null || t === null) return null;
    stream = s;
    string = t;
    if (v === 4) length = 16;
  }
  if (v === 5) length = 32;
  if (![1, 2, 4, 5].includes(v) || r < 2 || r > 6) return null;
  const meta = enc.lookup(PDFName.of("EncryptMetadata"));
  return {
    v,
    r,
    length,
    o: stringBytes(enc.lookup(PDFName.of("O"))),
    u: stringBytes(enc.lookup(PDFName.of("U"))),
    oe: stringBytes(enc.lookup(PDFName.of("OE"))),
    ue: stringBytes(enc.lookup(PDFName.of("UE"))),
    p: num("P", -1) | 0,
    encryptMetadata: meta instanceof PDFBool ? meta.asBoolean() : true,
    stream,
    string,
    id0,
  };
}

/** Password bytes for revisions 2–4: PDFDocEncoding, which is Latin-1 for the usual characters. */
function legacyPassword(password: string): Uint8Array[] {
  const latin = Array.from(password.normalize("NFC"), (ch) => ch.charCodeAt(0));
  const candidates = [new TextEncoder().encode(password)];
  if (latin.every((c) => c < 256)) candidates.unshift(new Uint8Array(latin));
  return candidates.map((b) => b.subarray(0, 32));
}

const padPassword = (pw: Uint8Array) => concat(pw.subarray(0, 32), PAD.subarray(0, 32 - Math.min(32, pw.length)));

/** Algorithm 2: the file key from a (user) password, revisions 2–4. */
function legacyKey(s: SecurityInfo, pw: Uint8Array): Uint8Array {
  const p = new Uint8Array(4);
  new DataView(p.buffer).setInt32(0, s.p, true);
  let h = md5(concat(padPassword(pw), s.o.subarray(0, 32), p, s.id0, s.r >= 4 && !s.encryptMetadata ? new Uint8Array([255, 255, 255, 255]) : new Uint8Array()));
  if (s.r >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, s.length));
  return h.subarray(0, s.r === 2 ? 5 : s.length);
}

/** Algorithms 4 and 5: the /U value a file key produces. */
function legacyU(s: SecurityInfo, key: Uint8Array): Uint8Array {
  if (s.r === 2) return rc4(key, PAD);
  let x = rc4(key, md5(concat(PAD, s.id0)));
  for (let i = 1; i <= 19; i++)
    x = rc4(
      key.map((b) => b ^ i),
      x,
    );
  return x;
}

const sameBytes = (a: Uint8Array, b: Uint8Array, n: number) => a.length >= n && b.length >= n && a.subarray(0, n).every((x, i) => x === b[i]);

function legacyUserKey(s: SecurityInfo, pw: Uint8Array): Uint8Array | null {
  const key = legacyKey(s, pw);
  return sameBytes(legacyU(s, key), s.u, s.r === 2 ? 32 : 16) ? key : null;
}

/** Algorithm 7: the owner password reveals the user password, which gives the key. */
function legacyOwnerKey(s: SecurityInfo, pw: Uint8Array): Uint8Array | null {
  let h = md5(padPassword(pw));
  if (s.r >= 3) for (let i = 0; i < 50; i++) h = md5(h);
  const rk = h.subarray(0, s.r === 2 ? 5 : s.length);
  let user = s.o.subarray(0, 32);
  if (s.r === 2) user = rc4(rk, user);
  else
    for (let i = 19; i >= 0; i--)
      user = rc4(
        rk.map((b) => b ^ i),
        user,
      );
  return legacyUserKey(s, user);
}

/** Algorithm 2.B (revision 6), or plain SHA-256 for revision 5. */
async function hash6(s: { r: number }, pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Promise<Uint8Array> {
  let k = await sha(256, concat(pw, salt, udata));
  if (s.r === 5) return k;
  for (let round = 0; ; round++) {
    const block = concat(pw, k, udata);
    const k1 = new Uint8Array(block.length * 64);
    for (let i = 0; i < 64; i++) k1.set(block, i * block.length);
    const e = await aesCbcEncrypt(k.subarray(0, 16), k.subarray(16, 32), k1, false);
    let mod = 0;
    for (let i = 0; i < 16; i++) mod += e[i];
    k = await sha(([256, 384, 512] as const)[mod % 3], e);
    if (round >= 63 && e[e.length - 1] <= round + 1 - 32) break;
  }
  return k.subarray(0, 32);
}

const utf8Password = (password: string) => new TextEncoder().encode(password.normalize("NFKC")).subarray(0, 127);

async function aes256Key(s: SecurityInfo, password: string, owner: boolean): Promise<Uint8Array | null> {
  const pw = utf8Password(password);
  const u48 = s.u.subarray(0, 48);
  const ref = owner ? s.o : s.u;
  if (ref.length < 48) return null;
  const extra = owner ? u48 : new Uint8Array();
  const check = await hash6(s, pw, ref.subarray(32, 40), extra);
  if (!sameBytes(check, ref, 32)) return null;
  const ik = await hash6(s, pw, ref.subarray(40, 48), extra);
  const wrapped = owner ? s.oe : s.ue;
  if (wrapped.length < 32) return null;
  return aesCbcDecrypt(ik, new Uint8Array(16), wrapped.subarray(0, 32), false);
}

export interface Authenticated {
  key: Uint8Array;
  /** The password was the owner (permissions) password. */
  owner: boolean;
}

/** Checks a password as owner password first, then as user password. */
export async function authenticate(s: SecurityInfo, password: string): Promise<Authenticated | null> {
  if (s.r >= 5) {
    const ownerKey = await aes256Key(s, password, true);
    if (ownerKey) return { key: ownerKey, owner: true };
    const userKey = await aes256Key(s, password, false);
    return userKey ? { key: userKey, owner: false } : null;
  }
  for (const pw of legacyPassword(password)) {
    const ownerKey = legacyOwnerKey(s, pw);
    if (ownerKey) return { key: ownerKey, owner: true };
  }
  for (const pw of legacyPassword(password)) {
    const userKey = legacyUserKey(s, pw);
    if (userKey) return { key: userKey, owner: false };
  }
  return null;
}

/** Permission bits (Table 22) that "all allowed" needs; bit 10 (accessibility) is not counted. */
const PERMISSION_BITS = [3, 4, 5, 6, 9, 11, 12];
export function allPermissionsGranted(s: SecurityInfo): boolean {
  const bits = s.r === 2 ? [3, 4, 5, 6] : PERMISSION_BITS;
  return bits.every((b) => s.p & (1 << (b - 1)));
}

function objectKey(s: SecurityInfo, key: Uint8Array, method: CryptMethod, num: number, gen: number): Uint8Array {
  if (method === "aesv3") return key;
  const salt = method === "aesv2" ? new Uint8Array([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array();
  const h = md5(concat(key, new Uint8Array([num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255]), salt));
  return h.subarray(0, Math.min(key.length + 5, 16));
}

/** Decrypts the bytes of one string or stream of object `num gen`. */
export async function decryptBytes(s: SecurityInfo, key: Uint8Array, method: CryptMethod, num: number, gen: number, data: Uint8Array): Promise<Uint8Array> {
  if (method === "none") return data;
  const k = objectKey(s, key, method, num, gen);
  if (method === "rc4") return rc4(k, data);
  if (data.length < 32 || data.length % 16) return data.length <= 16 ? new Uint8Array() : data;
  return aesCbcDecrypt(k, data.subarray(0, 16), data.subarray(16), true);
}

/** AES-256 encryption of one string or stream: a random IV, then the padded ciphertext. */
export async function encryptAes256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const iv = randomBytes(16);
  return concat(iv, await aesCbcEncrypt(key, iv, data, true));
}

/**
 * Algorithms 8–10: a revision 6 (AES-256) Encrypt dictionary for the given
 * passwords and permission value.
 */
export async function newAes256Security(userPassword: string, ownerPassword: string, p: number): Promise<{ key: Uint8Array; o: Uint8Array; u: Uint8Array; oe: Uint8Array; ue: Uint8Array; perms: Uint8Array }> {
  const key = randomBytes(32);
  const r6 = { r: 6 };
  const upw = utf8Password(userPassword);
  const opw = utf8Password(ownerPassword);
  const uSalts = randomBytes(16);
  const u = concat(await hash6(r6, upw, uSalts.subarray(0, 8), new Uint8Array()), uSalts);
  const ue = await aesCbcEncrypt(await hash6(r6, upw, uSalts.subarray(8, 16), new Uint8Array()), new Uint8Array(16), key, false);
  const oSalts = randomBytes(16);
  const o = concat(await hash6(r6, opw, oSalts.subarray(0, 8), u), oSalts);
  const oe = await aesCbcEncrypt(await hash6(r6, opw, oSalts.subarray(8, 16), u), new Uint8Array(16), key, false);
  const permsPlain = new Uint8Array(16);
  const dv = new DataView(permsPlain.buffer);
  dv.setInt32(0, p, true);
  dv.setUint32(4, 0xffffffff, true);
  permsPlain.set([0x54, 0x61, 0x64, 0x62], 8); // "T" (metadata encrypted), then "adb"
  permsPlain.set(randomBytes(4), 12);
  const perms = await aesCbcEncrypt(key, new Uint8Array(16), permsPlain, false);
  return { key, o, u, oe, ue, perms };
}

/** Replaces every string inside a dictionary or array (not inside streams), in place. */
export async function mapStrings(o: PDFObject, fn: (b: Uint8Array) => Promise<Uint8Array>, skip?: (dict: PDFDict, key: PDFName) => boolean): Promise<PDFObject> {
  if (o instanceof PDFString || o instanceof PDFHexString) return hexString(await fn(stringBytes(o)));
  if (o instanceof PDFDict) {
    for (const [k, v] of o.entries()) if (!skip?.(o, k)) o.set(k, await mapStrings(v, fn, skip));
  } else if (o instanceof PDFArray) {
    for (let i = 0; i < o.size(); i++) o.set(i, await mapStrings(o.get(i), fn, skip));
  }
  return o;
}

/** The Contents of a signature dictionary is never encrypted. */
export const isSignatureContents = (dict: PDFDict, key: PDFName) => key === PDFName.of("Contents") && (dict.lookup(PDFName.of("Type")) === PDFName.of("Sig") || dict.has(PDFName.of("ByteRange")));
