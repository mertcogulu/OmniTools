/**
 * HMAC (RFC 2104) with Web Crypto, plus the byte decoding the HMAC and JWT
 * tools share: keys and MACs may be given as text, hex or Base64/Base64url.
 */
import { toBase64, toHex } from "./hash";

export type HmacAlgorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
export type ByteFormat = "text" | "hex" | "base64";

export const HMAC_ALGORITHMS: HmacAlgorithm[] = ["SHA-256", "SHA-384", "SHA-512", "SHA-1"];
const BLOCK: Record<HmacAlgorithm, number> = { "SHA-1": 64, "SHA-256": 64, "SHA-384": 128, "SHA-512": 128 };
export const MAC_LENGTH: Record<HmacAlgorithm, number> = { "SHA-1": 20, "SHA-256": 32, "SHA-384": 48, "SHA-512": 64 };

/** Hex with optional 0x prefix and whitespace or colons between bytes. */
export function decodeHex(text: string): Uint8Array | null {
  const s = text.replace(/^\s*0x/i, "").replace(/[\s:]/g, "");
  if (s.length % 2 || !/^[0-9a-f]*$/i.test(s)) return null;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Standard or URL-safe Base64, padding optional, whitespace ignored. */
export function decodeBase64(text: string): Uint8Array | null {
  const s = text.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const body = s.replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(body) || body.length % 4 === 1 || s.length - body.length > 2) return null;
  try {
    const bin = atob(body + "=".repeat((4 - (body.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeBytes(text: string, format: ByteFormat): Uint8Array | null {
  if (format === "text") return new TextEncoder().encode(text);
  return format === "hex" ? decodeHex(text) : decodeBase64(text);
}

/**
 * Web Crypto refuses an empty HMAC key. HMAC pads the key with zeros to the
 * block size, so an empty key gives exactly the same MAC as a block of zeros.
 */
export function hmacKeyBytes(algorithm: HmacAlgorithm, key: Uint8Array): Uint8Array {
  return key.length ? key : new Uint8Array(BLOCK[algorithm]);
}

export async function importHmacKey(algorithm: HmacAlgorithm, key: Uint8Array, usage: "sign" | "verify"): Promise<CryptoKey> {
  const raw = hmacKeyBytes(algorithm, key);
  return crypto.subtle.importKey("raw", raw as BufferSource, { name: "HMAC", hash: algorithm }, false, [usage]);
}

export async function hmac(algorithm: HmacAlgorithm, key: Uint8Array, message: Uint8Array): Promise<Uint8Array> {
  const k = await importHmacKey(algorithm, key, "sign");
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, message as BufferSource));
}

/** Compares without stopping at the first difference. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export type MacCheck = { status: "empty" } | { status: "unreadable" } | { status: "length"; got: number; want: number } | { status: "match" | "mismatch"; format: "hex" | "base64" };

/**
 * Checks an expected MAC given as hex or Base64. A string of the right hex
 * length is read as hex first (hex text is also valid Base64).
 */
export function checkMac(expected: string, computed: Uint8Array): MacCheck {
  const s = expected.trim();
  if (!s) return { status: "empty" };
  const hex = decodeHex(s);
  if (hex && hex.length === computed.length) return { status: equalBytes(hex, computed) ? "match" : "mismatch", format: "hex" };
  const b64 = decodeBase64(s);
  if (b64 && b64.length === computed.length) return { status: equalBytes(b64, computed) ? "match" : "mismatch", format: "base64" };
  const got = hex?.length ?? b64?.length;
  if (got !== undefined) return { status: "length", got, want: computed.length };
  return { status: "unreadable" };
}

export function macEncodings(mac: Uint8Array) {
  return { hex: toHex(mac), base64: toBase64(mac), base64url: toBase64Url(mac) };
}
