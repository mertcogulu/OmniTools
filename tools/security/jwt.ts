/**
 * JSON Web Tokens (RFC 7519): decoding a compact token, reading its time
 * claims and verifying a JWS signature (RFC 7515/7518) with Web Crypto.
 * Nothing is fetched: "jku" and "x5u" key URLs are reported, never followed.
 */
import { decodeBase64, decodeHex, equalBytes, hmac, type HmacAlgorithm } from "./hmac";

export type JwtError = "empty" | "parts" | "header_b64" | "header_json" | "payload_b64";
export type JsonObject = Record<string, unknown>;

export interface DecodedJwt {
  kind: "jws" | "jwe";
  header: JsonObject;
  /** The payload as an object when it is JSON (it is for a JWT), else null. */
  payload: JsonObject | null;
  payloadText: string;
  signature: Uint8Array;
  /** The bytes that are signed: "header.payload" exactly as written. */
  signingInput: string;
  segments: string[];
}

const B64URL = /^[A-Za-z0-9_-]*$/;

/** Strict Base64url as JWS uses it: no padding, no "+" or "/". */
export function base64UrlDecode(segment: string): Uint8Array | null {
  if (!B64URL.test(segment) || segment.length % 4 === 1) return null;
  return decodeBase64(segment);
}

function parseObject(bytes: Uint8Array): JsonObject | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : null;
  } catch {
    return null;
  }
}

/** Accepts the token alone or with a "Bearer " prefix, quotes or line breaks. */
export function cleanToken(text: string): string {
  return text.trim().replace(/^(?:authorization:\s*)?bearer\s+/i, "").replace(/^["']|["']$/g, "").replace(/\s+/g, "");
}

export function decodeJwt(text: string): { ok: true; jwt: DecodedJwt } | { ok: false; error: JwtError } {
  const token = cleanToken(text);
  if (!token) return { ok: false, error: "empty" };
  const segments = token.split(".");
  if (segments.length !== 3 && segments.length !== 5) return { ok: false, error: "parts" };
  const headerBytes = base64UrlDecode(segments[0]);
  if (!headerBytes) return { ok: false, error: "header_b64" };
  const header = parseObject(headerBytes);
  if (!header) return { ok: false, error: "header_json" };
  if (segments.length === 5) {
    return { ok: true, jwt: { kind: "jwe", header, payload: null, payloadText: "", signature: new Uint8Array(0), signingInput: "", segments } };
  }
  const payloadBytes = base64UrlDecode(segments[1]);
  const signature = base64UrlDecode(segments[2]);
  if (!payloadBytes || !signature) return { ok: false, error: "payload_b64" };
  const payloadText = new TextDecoder().decode(payloadBytes);
  return { ok: true, jwt: { kind: "jws", header, payload: parseObject(payloadBytes), payloadText, signature, signingInput: `${segments[0]}.${segments[1]}`, segments } };
}

export type TimeClaim = "exp" | "nbf" | "iat";
export type TokenTime = { claim: TimeClaim; seconds: number; ms: number } | { claim: TimeClaim; invalid: true };

/** NumericDate claims (seconds since 1970, fractions allowed). */
export function timeClaims(payload: JsonObject | null): TokenTime[] {
  if (!payload) return [];
  const out: TokenTime[] = [];
  for (const claim of ["iat", "nbf", "exp"] as const) {
    if (!(claim in payload)) continue;
    const v = payload[claim];
    if (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 8.64e12) out.push({ claim, seconds: v, ms: v * 1000 });
    else out.push({ claim, invalid: true });
  }
  return out;
}

export type Validity = "valid" | "expired" | "not_yet" | "no_exp";

/** Whether the token is inside its exp/nbf window at `now` (ms), with an optional leeway in seconds. */
export function validity(payload: JsonObject | null, now: number, leeway = 0): Validity {
  const times = timeClaims(payload);
  const get = (c: TimeClaim) => times.find((t): t is Extract<TokenTime, { ms: number }> => t.claim === c && "ms" in t);
  const nbf = get("nbf");
  if (nbf && now < nbf.ms - leeway * 1000) return "not_yet";
  const exp = get("exp");
  if (!exp) return "no_exp";
  return now >= exp.ms + leeway * 1000 ? "expired" : "valid";
}

export type Warning = "alg_none" | "no_alg" | "jwe" | "external_key" | "crit" | "payload_not_json" | "bad_time";

export function warnings(jwt: DecodedJwt): Warning[] {
  const w: Warning[] = [];
  const alg = jwt.header.alg;
  if (jwt.kind === "jwe") w.push("jwe");
  if (typeof alg !== "string") w.push("no_alg");
  else if (alg.toLowerCase() === "none") w.push("alg_none");
  if ("jku" in jwt.header || "x5u" in jwt.header) w.push("external_key");
  if ("crit" in jwt.header) w.push("crit");
  if (jwt.kind === "jws" && !jwt.payload) w.push("payload_not_json");
  if (timeClaims(jwt.payload).some((t) => "invalid" in t)) w.push("bad_time");
  return w;
}

// ---------------------------------------------------------------- verification

type Family = "HS" | "RS" | "PS" | "ES" | "EdDSA";
interface AlgInfo {
  family: Family;
  hash: HmacAlgorithm;
  curve?: "P-256" | "P-384" | "P-521";
  /** JWS signature length for ECDSA (r || s) */
  size?: number;
}

export const SUPPORTED_ALGS = ["HS256", "HS384", "HS512", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"] as const;

export function algInfo(alg: unknown): AlgInfo | null {
  if (alg === "EdDSA" || alg === "Ed25519") return { family: "EdDSA", hash: "SHA-512" };
  const m = typeof alg === "string" ? /^(HS|RS|PS|ES)(256|384|512)$/.exec(alg) : null;
  if (!m) return null;
  const bits = m[2] as "256" | "384" | "512";
  const hash = `SHA-${bits}` as HmacAlgorithm;
  if (m[1] === "ES") return { family: "ES", hash, curve: bits === "256" ? "P-256" : bits === "384" ? "P-384" : "P-521", size: bits === "256" ? 64 : bits === "384" ? 96 : 132 };
  return { family: m[1] as Family, hash };
}

export type SecretFormat = "text" | "base64" | "hex";

export type VerifyResult =
  | { status: "valid" | "invalid"; keyType: "secret" | "jwk" | "spki" | "pkcs1"; kid?: string }
  | { status: "error"; error: VerifyError };

export type VerifyError =
  | "not_jws"
  | "alg_none"
  | "unsupported_alg"
  | "no_key"
  | "bad_secret"
  | "key_unreadable"
  | "private_key"
  | "certificate"
  | "key_mismatch"
  | "no_matching_jwk"
  | "unsupported_in_browser";

// DER helpers for wrapping a PKCS#1 RSA public key into SubjectPublicKeyInfo.
function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return [0x80 | bytes.length, ...bytes];
}
function der(tag: number, body: Uint8Array): Uint8Array {
  const len = derLength(body.length);
  const out = new Uint8Array(1 + len.length + body.length);
  out[0] = tag;
  out.set(len, 1);
  out.set(body, 1 + len.length);
  return out;
}
const RSA_ALG_ID = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);

export function pkcs1ToSpki(pkcs1: Uint8Array): Uint8Array {
  const bitString = der(0x03, new Uint8Array([0, ...pkcs1]));
  const body = new Uint8Array(RSA_ALG_ID.length + bitString.length);
  body.set(RSA_ALG_ID);
  body.set(bitString, RSA_ALG_ID.length);
  return der(0x30, body);
}

type ParsedKey = { type: "jwk"; jwk: JsonWebKey & { kid?: string; alg?: string } } | { type: "spki" | "pkcs1"; der: Uint8Array } | { type: "error"; error: VerifyError };

/** Reads a PEM block, a JWK or a JWK Set; picks the JWK by "kid" when there are several. */
export function parsePublicKey(text: string, kid?: string): ParsedKey {
  const s = text.trim();
  const pem = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(s);
  if (pem) {
    const label = pem[1];
    if (/PRIVATE KEY/.test(label)) return { type: "error", error: "private_key" };
    if (/CERTIFICATE/.test(label)) return { type: "error", error: "certificate" };
    const bytes = decodeBase64(pem[2].replace(/^[A-Za-z-]+:.*$/gm, ""));
    if (!bytes || !bytes.length) return { type: "error", error: "key_unreadable" };
    if (label === "PUBLIC KEY") return { type: "spki", der: bytes };
    if (label === "RSA PUBLIC KEY") return { type: "pkcs1", der: bytes };
    return { type: "error", error: "key_unreadable" };
  }
  let value: unknown;
  try {
    value = JSON.parse(s);
  } catch {
    return { type: "error", error: "key_unreadable" };
  }
  if (!value || typeof value !== "object") return { type: "error", error: "key_unreadable" };
  const keys = Array.isArray((value as { keys?: unknown }).keys) ? ((value as { keys: unknown[] }).keys as JsonObject[]) : [value as JsonObject];
  const pick = (kid ? keys.find((k) => k && k.kid === kid) : undefined) ?? (keys.length === 1 ? keys[0] : kid ? undefined : keys[0]);
  if (!pick || typeof pick !== "object" || typeof pick.kty !== "string") return { type: "error", error: keys.length > 1 ? "no_matching_jwk" : "key_unreadable" };
  if ("d" in pick) return { type: "error", error: "private_key" };
  return { type: "jwk", jwk: pick as JsonWebKey & { kid?: string } };
}

function keyAlgorithm(info: AlgInfo): RsaHashedImportParams | EcKeyImportParams | Algorithm {
  if (info.family === "RS") return { name: "RSASSA-PKCS1-v1_5", hash: info.hash };
  if (info.family === "PS") return { name: "RSA-PSS", hash: info.hash };
  if (info.family === "ES") return { name: "ECDSA", namedCurve: info.curve! };
  return { name: "Ed25519" };
}

function verifyAlgorithm(info: AlgInfo): Algorithm | RsaPssParams | EcdsaParams {
  if (info.family === "RS") return { name: "RSASSA-PKCS1-v1_5" };
  if (info.family === "PS") return { name: "RSA-PSS", saltLength: Number(info.hash.slice(4)) / 8 };
  if (info.family === "ES") return { name: "ECDSA", hash: info.hash };
  return { name: "Ed25519" };
}

const KTY: Record<Exclude<Family, "HS">, string> = { RS: "RSA", PS: "RSA", ES: "EC", EdDSA: "OKP" };

/** Verifies a decoded JWS with a shared secret (HS*) or a public key (RS*, PS*, ES*, EdDSA). */
export async function verifyJwt(jwt: DecodedJwt, key: string, secretFormat: SecretFormat = "text"): Promise<VerifyResult> {
  if (jwt.kind !== "jws") return { status: "error", error: "not_jws" };
  const alg = jwt.header.alg;
  if (typeof alg === "string" && alg.toLowerCase() === "none") return { status: "error", error: "alg_none" };
  const info = algInfo(alg);
  if (!info) return { status: "error", error: "unsupported_alg" };
  if (!key.trim() && info.family !== "HS") return { status: "error", error: "no_key" };
  const data = new TextEncoder().encode(jwt.signingInput);

  if (info.family === "HS") {
    if (!key) return { status: "error", error: "no_key" };
    const secret = secretFormat === "text" ? new TextEncoder().encode(key) : secretFormat === "hex" ? decodeHex(key) : decodeBase64(key);
    if (!secret) return { status: "error", error: "bad_secret" };
    const mac = await hmac(info.hash, secret, data);
    return { status: equalBytes(mac, jwt.signature) ? "valid" : "invalid", keyType: "secret" };
  }

  const headerKid = typeof jwt.header.kid === "string" ? jwt.header.kid : undefined;
  const parsed = parsePublicKey(key, headerKid);
  if (parsed.type === "error") return { status: "error", error: parsed.error };
  // The kid is reported only when it chose the key (a JWK); a PEM key ignores it.
  const kid = parsed.type === "jwk" ? parsed.jwk.kid : undefined;
  if (parsed.type === "jwk") {
    const { jwk } = parsed;
    if (jwk.kty !== KTY[info.family] || (info.curve && jwk.crv !== info.curve) || (info.family === "EdDSA" && jwk.crv !== "Ed25519")) return { status: "error", error: "key_mismatch" };
    if (jwk.alg && jwk.alg !== alg) return { status: "error", error: "key_mismatch" };
  }
  if (info.family === "ES" && jwt.signature.length !== info.size) return { status: "invalid", keyType: parsed.type, kid };

  let cryptoKey: CryptoKey;
  try {
    if (parsed.type === "jwk") {
      // Only the public members, without "use"/"key_ops"/"alg" that could clash with the import.
      const { kty, n, e, crv, x, y } = parsed.jwk;
      const clean = Object.fromEntries(Object.entries({ kty, n, e, crv, x, y }).filter(([, v]) => v !== undefined)) as JsonWebKey;
      cryptoKey = await crypto.subtle.importKey("jwk", clean, keyAlgorithm(info), false, ["verify"]);
    } else {
      const spki = parsed.type === "pkcs1" ? pkcs1ToSpki(parsed.der) : parsed.der;
      cryptoKey = await crypto.subtle.importKey("spki", spki as BufferSource, keyAlgorithm(info), false, ["verify"]);
    }
  } catch (e) {
    if (info.family === "EdDSA" && e instanceof Error && e.name === "NotSupportedError") return { status: "error", error: "unsupported_in_browser" };
    return { status: "error", error: parsed.type === "jwk" ? "key_unreadable" : "key_mismatch" };
  }
  try {
    const ok = await crypto.subtle.verify(verifyAlgorithm(info), cryptoKey, jwt.signature as BufferSource, data as BufferSource);
    return { status: ok ? "valid" : "invalid", keyType: parsed.type, kid };
  } catch {
    return { status: "invalid", keyType: parsed.type, kid };
  }
}
