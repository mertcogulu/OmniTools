import { createHmac, createSign, generateKeyPairSync, sign as edSign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkMac, decodeBase64, decodeHex, hmac, macEncodings, toBase64Url } from "@/tools/security/hmac";
import { base64UrlDecode, cleanToken, decodeJwt, parsePublicKey, pkcs1ToSpki, timeClaims, validity, verifyJwt, warnings } from "@/tools/security/jwt";

const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const b64u = (v: string | Buffer) => Buffer.from(v).toString("base64url");

function token(header: object, payload: object | string, signer: (input: string) => Buffer): string {
  const input = `${b64u(JSON.stringify(header))}.${b64u(typeof payload === "string" ? payload : JSON.stringify(payload))}`;
  return `${input}.${b64u(signer(input))}`;
}

describe("HMAC", () => {
  it("matches RFC 4231 test case 2 for every algorithm", async () => {
    const key = enc("Jefe");
    const msg = enc("what do ya want for nothing?");
    expect(hex(await hmac("SHA-256", key, msg))).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    expect(hex(await hmac("SHA-384", key, msg))).toBe("af45d2e376484031617f78d2b58a6b1b9c7ef464f5a01b47e42ec3736322445e8e2240ca5e69e2c78b3239ecfab21649");
    expect(hex(await hmac("SHA-512", key, msg))).toBe(
      "164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737",
    );
    expect(hex(await hmac("SHA-1", key, msg))).toBe("effcdf6ae5eb2fa2d27416d5f184df9c259a7c79");
  });

  it("handles keys longer than the block and empty keys", async () => {
    const long = new Uint8Array(131).fill(0xaa);
    expect(hex(await hmac("SHA-256", long, enc("Test Using Larger Than Block-Size Key - Hash Key First")))).toBe("60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54");
    expect(hex(await hmac("SHA-256", new Uint8Array(0), new Uint8Array(0)))).toBe("b613679a0814d9ec772f95d778c35fc5ff1697c493715653c6c712144292c5ad");
    expect(hex(await hmac("SHA-384", new Uint8Array(0), enc("abc")))).toBe("948f7c5caa500c31d7d4a0f52f3e3da7e33c8a9fe6ef528b8a9ac3e4adc4e24d908e6f40b737510e82354759dc5e9f06");
  });

  it("agrees with Node on random keys and messages", async () => {
    for (let i = 0; i < 40; i++) {
      const key = crypto.getRandomValues(new Uint8Array(i * 7));
      const msg = crypto.getRandomValues(new Uint8Array(i * 13));
      for (const [alg, node] of [["SHA-256", "sha256"], ["SHA-512", "sha512"]] as const) {
        expect(hex(await hmac(alg, key, msg))).toBe(createHmac(node, key).update(msg).digest("hex"));
      }
    }
  });

  it("decodes hex and Base64 leniently but rejects junk", () => {
    expect(Array.from(decodeHex("0xDE:ad be")!)).toEqual([0xde, 0xad, 0xbe]);
    expect(decodeHex("abc")).toBeNull();
    expect(decodeHex("zz")).toBeNull();
    expect(Array.from(decodeBase64("-_8")!)).toEqual([0xfb, 0xff]);
    expect(Array.from(decodeBase64("+/8=")!)).toEqual([0xfb, 0xff]);
    expect(decodeBase64("a")).toBeNull();
    expect(decodeBase64("ab=c")).toBeNull();
    expect(toBase64Url(new Uint8Array([0xfb, 0xff]))).toBe("-_8");
  });

  it("checks an expected MAC in hex or Base64", async () => {
    const mac = await hmac("SHA-256", enc("Jefe"), enc("what do ya want for nothing?"));
    const e = macEncodings(mac);
    expect(e.base64).toBe("W9zBRr9gdU5qBCQmCJV1x1oAPwidJzmDnexYuWTsOEM=");
    expect(checkMac(e.hex.toUpperCase(), mac)).toEqual({ status: "match", format: "hex" });
    expect(checkMac(e.base64, mac)).toEqual({ status: "match", format: "base64" });
    expect(checkMac(e.base64url, mac)).toEqual({ status: "match", format: "base64" });
    expect(checkMac(e.hex.replace(/^5/, "6"), mac)).toEqual({ status: "mismatch", format: "hex" });
    expect(checkMac("abcd", mac)).toEqual({ status: "length", got: 2, want: 32 });
    expect(checkMac("not a mac!", mac)).toEqual({ status: "unreadable" });
    expect(checkMac("  ", mac)).toEqual({ status: "empty" });
  });
});

describe("JWT decoding", () => {
  const secret = "tulyra-example-secret";
  const hs = (alg: "sha256" | "sha384" | "sha512") => (input: string) => createHmac(alg, secret).update(input).digest();

  it("decodes header, payload and signature", () => {
    const t = token({ alg: "HS256", typ: "JWT" }, { sub: "42", name: "Ada", iat: 1_700_000_000 }, hs("sha256"));
    const r = decodeJwt(`Bearer ${t}\n`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.jwt.header).toEqual({ alg: "HS256", typ: "JWT" });
    expect(r.jwt.payload).toEqual({ sub: "42", name: "Ada", iat: 1_700_000_000 });
    expect(r.jwt.signature.length).toBe(32);
    expect(cleanToken(`"${t}"`)).toBe(t);
  });

  it("reports structural errors", () => {
    expect(decodeJwt("")).toEqual({ ok: false, error: "empty" });
    expect(decodeJwt("a.b")).toEqual({ ok: false, error: "parts" });
    expect(decodeJwt("@@.e30.")).toEqual({ ok: false, error: "header_b64" });
    expect(decodeJwt(`${b64u("[1]")}.e30.`)).toEqual({ ok: false, error: "header_json" });
    expect(decodeJwt(`${b64u('{"alg":"HS256"}')}.e30=.`)).toEqual({ ok: false, error: "payload_b64" });
    expect(base64UrlDecode("ab+c")).toBeNull();
  });

  it("recognizes JWE and non-JSON payloads", () => {
    const jwe = decodeJwt(`${b64u('{"alg":"RSA-OAEP","enc":"A256GCM"}')}.a.b.c.d`);
    expect(jwe.ok && jwe.jwt.kind).toBe("jwe");
    if (jwe.ok) expect(warnings(jwe.jwt)).toContain("jwe");
    const raw = decodeJwt(`${b64u('{"alg":"HS256"}')}.${b64u("hello")}.`);
    expect(raw.ok && raw.jwt.payloadText).toBe("hello");
    if (raw.ok) expect(warnings(raw.jwt)).toContain("payload_not_json");
  });

  it("reads time claims and validity", () => {
    const payload = { iat: 1000, nbf: 1000, exp: 2000.5 };
    expect(timeClaims(payload)).toEqual([
      { claim: "iat", seconds: 1000, ms: 1_000_000 },
      { claim: "nbf", seconds: 1000, ms: 1_000_000 },
      { claim: "exp", seconds: 2000.5, ms: 2_000_500 },
    ]);
    expect(validity(payload, 999_000)).toBe("not_yet");
    expect(validity(payload, 1_500_000)).toBe("valid");
    expect(validity(payload, 2_000_500)).toBe("expired");
    expect(validity(payload, 2_000_500, 60)).toBe("valid");
    expect(validity({ iat: 1 }, 5)).toBe("no_exp");
    expect(timeClaims({ exp: "soon" })).toEqual([{ claim: "exp", invalid: true }]);
  });

  it("warns about alg none, external keys and crit", () => {
    const r = decodeJwt(`${b64u('{"alg":"none","jku":"https://x.test/k","crit":["b64"]}')}.${b64u('{"exp":"x"}')}.`);
    expect(r.ok).toBe(true);
    if (r.ok) expect(warnings(r.jwt)).toEqual(["alg_none", "external_key", "crit", "bad_time"]);
  });
});

describe("JWT signature verification", () => {
  const secret = "tulyra-example-secret";

  it("verifies HS256/384/512 with text, Base64 and hex secrets", async () => {
    for (const [alg, node] of [["HS256", "sha256"], ["HS384", "sha384"], ["HS512", "sha512"]] as const) {
      const t = token({ alg }, { sub: "1" }, (i) => createHmac(node, secret).update(i).digest());
      const d = decodeJwt(t);
      if (!d.ok) throw new Error("decode");
      expect(await verifyJwt(d.jwt, secret)).toEqual({ status: "valid", keyType: "secret" });
      expect(await verifyJwt(d.jwt, Buffer.from(secret).toString("base64"), "base64")).toEqual({ status: "valid", keyType: "secret" });
      expect(await verifyJwt(d.jwt, Buffer.from(secret).toString("hex"), "hex")).toEqual({ status: "valid", keyType: "secret" });
      expect((await verifyJwt(d.jwt, "wrong")).status).toBe("invalid");
    }
  });

  it("detects a changed payload", async () => {
    const t = token({ alg: "HS256" }, { admin: false }, (i) => createHmac("sha256", secret).update(i).digest());
    const [h, , s] = t.split(".");
    const forged = decodeJwt(`${h}.${b64u('{"admin":true}')}.${s}`);
    if (!forged.ok) throw new Error("decode");
    expect((await verifyJwt(forged.jwt, secret)).status).toBe("invalid");
  });

  it("refuses alg none and unknown algorithms", async () => {
    const none = decodeJwt(`${b64u('{"alg":"none"}')}.e30.`);
    if (!none.ok) throw new Error("decode");
    expect(await verifyJwt(none.jwt, secret)).toEqual({ status: "error", error: "alg_none" });
    const odd = decodeJwt(`${b64u('{"alg":"HS999"}')}.e30.`);
    if (!odd.ok) throw new Error("decode");
    expect(await verifyJwt(odd.jwt, secret)).toEqual({ status: "error", error: "unsupported_alg" });
  });

  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = (k: KeyObject, type: "spki" | "pkcs1") => k.export({ type, format: "pem" }).toString();

  it("verifies RS256 and PS256 with SPKI PEM, PKCS#1 PEM and JWK", async () => {
    const rs = token({ alg: "RS256", kid: "k1" }, { sub: "1" }, (i) => createSign("RSA-SHA256").update(i).sign(rsa.privateKey));
    const ps = token({ alg: "PS384" }, { sub: "1" }, (i) =>
      createSign("RSA-SHA384").update(i).sign({ key: rsa.privateKey, padding: 6 /* RSA_PKCS1_PSS_PADDING */, saltLength: 48 }),
    );
    const jwk = rsa.publicKey.export({ format: "jwk" });
    for (const t of [rs, ps]) {
      const d = decodeJwt(t);
      if (!d.ok) throw new Error("decode");
      expect((await verifyJwt(d.jwt, pem(rsa.publicKey, "spki"))).status).toBe("valid");
      expect((await verifyJwt(d.jwt, pem(rsa.publicKey, "pkcs1"))).status).toBe("valid");
      expect((await verifyJwt(d.jwt, JSON.stringify(jwk))).status).toBe("valid");
    }
    const d = decodeJwt(rs);
    if (!d.ok) throw new Error("decode");
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
    expect((await verifyJwt(d.jwt, pem(other.publicKey, "spki"))).status).toBe("invalid");
    // A JWK Set: the key is chosen by kid.
    const set = { keys: [{ ...other.publicKey.export({ format: "jwk" }), kid: "k0" }, { ...jwk, kid: "k1" }] };
    expect(await verifyJwt(d.jwt, JSON.stringify(set))).toEqual({ status: "valid", keyType: "jwk", kid: "k1" });
    expect(await verifyJwt(d.jwt, JSON.stringify({ keys: [{ ...jwk, kid: "zz" }, { ...jwk, kid: "yy" }] }))).toEqual({ status: "error", error: "no_matching_jwk" });
  });

  it("builds the same SPKI from PKCS#1 as Node", () => {
    const pkcs1 = rsa.publicKey.export({ type: "pkcs1", format: "der" });
    const spki = rsa.publicKey.export({ type: "spki", format: "der" });
    expect(Buffer.from(pkcs1ToSpki(new Uint8Array(pkcs1))).equals(spki)).toBe(true);
  });

  it("verifies ES256/384/512 (raw r||s signatures)", async () => {
    for (const [alg, curve, hash] of [["ES256", "P-256", "SHA256"], ["ES384", "P-384", "SHA384"], ["ES512", "P-521", "SHA512"]] as const) {
      const ec = generateKeyPairSync("ec", { namedCurve: curve });
      const t = token({ alg }, { sub: "1" }, (i) => createSign(hash).update(i).sign({ key: ec.privateKey, dsaEncoding: "ieee-p1363" }));
      const d = decodeJwt(t);
      if (!d.ok) throw new Error("decode");
      expect((await verifyJwt(d.jwt, pem(ec.publicKey, "spki"))).status).toBe("valid");
      expect((await verifyJwt(d.jwt, JSON.stringify(ec.publicKey.export({ format: "jwk" })))).status).toBe("valid");
      // An RSA key for an EC token is a mismatch, not a crash.
      expect(await verifyJwt(d.jwt, JSON.stringify(rsa.publicKey.export({ format: "jwk" })))).toEqual({ status: "error", error: "key_mismatch" });
    }
  });

  it("verifies EdDSA (Ed25519)", async () => {
    const ed = generateKeyPairSync("ed25519");
    const t = token({ alg: "EdDSA" }, { sub: "1" }, (i) => edSign(null, Buffer.from(i), ed.privateKey));
    const d = decodeJwt(t);
    if (!d.ok) throw new Error("decode");
    expect((await verifyJwt(d.jwt, pem(ed.publicKey, "spki"))).status).toBe("valid");
    expect((await verifyJwt(d.jwt, JSON.stringify(ed.publicKey.export({ format: "jwk" })))).status).toBe("valid");
  });

  it("refuses private keys and certificates, and explains unreadable keys", () => {
    expect(parsePublicKey(rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString())).toEqual({ type: "error", error: "private_key" });
    expect(parsePublicKey(JSON.stringify(rsa.privateKey.export({ format: "jwk" })))).toEqual({ type: "error", error: "private_key" });
    expect(parsePublicKey("-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----")).toEqual({ type: "error", error: "certificate" });
    expect(parsePublicKey("hello")).toEqual({ type: "error", error: "key_unreadable" });
  });
});
