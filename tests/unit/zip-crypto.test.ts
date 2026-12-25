import { writeFileSync } from "node:fs";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { aesEncryptBlock, aesKey, createEncryptedZip, decryptEntry, encryptionOf, winzipCtr } from "@/tools/archive/zip-crypto";
import { listZip } from "@/tools/archive/zip-reader";

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)));
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

describe("AES block cipher (FIPS-197 appendix C)", () => {
  const pt = hex("00112233445566778899aabbccddeeff");
  for (const [key, ct] of [
    ["000102030405060708090a0b0c0d0e0f", "69c4e0d86a7b0430d8cdb78070b4c55a"],
    ["000102030405060708090a0b0c0d0e0f1011121314151617", "dda97ca4864cdfe06eaf70a0ec0d7191"],
    ["000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "8ea2b7ca516745bfeafc49904b496089"],
  ] as const) {
    it(`encrypts with a ${key.length * 4}-bit key`, () => {
      const out = new Uint8Array(16);
      aesEncryptBlock(aesKey(hex(key)), pt, 0, out, 0);
      expect(toHex(out)).toBe(ct);
    });
  }

  it("runs the WinZip little-endian counter and is its own inverse", () => {
    const k = aesKey(hex("000102030405060708090a0b0c0d0e0f"));
    const data = new Uint8Array(40);
    winzipCtr(k, data);
    // Keystream block 1 is AES(01 00 … 00).
    const ctr = new Uint8Array(16);
    ctr[0] = 1;
    const ks = new Uint8Array(16);
    aesEncryptBlock(k, ctr, 0, ks, 0);
    expect(toHex(data.subarray(0, 16))).toBe(toHex(ks));
    winzipCtr(k, data);
    expect(data.every((b) => b === 0)).toBe(true);
  });
});

const files = [
  { path: "notes/readme.txt", data: new TextEncoder().encode("Hello, encrypted world! ".repeat(50)), lastModified: Date.UTC(2026, 11, 25, 10, 30) },
  { path: "tiny.txt", data: new TextEncoder().encode("hi"), lastModified: Date.UTC(2026, 11, 25) },
  { path: "photo.jpg", data: Uint8Array.from({ length: 3000 }, (_, i) => (i * 37) & 255), lastModified: Date.UTC(2026, 0, 1) },
  { path: "empty.bin", data: new Uint8Array(0), lastModified: Date.UTC(2026, 0, 1) },
];

describe("encrypted ZIP", () => {
  for (const encryption of ["aes256", "zipcrypto"] as const) {
    it(`round-trips ${encryption}, rejects wrong passwords and lists normally`, async () => {
      const zip = await createEncryptedZip(files, "şifre-ÄÖ 123", { encryption, level: 6 });
      if (process.env.WRITE_ZIP_FIXTURES) writeFileSync(`/private/tmp/claude-501/s/179224409462/scratchpad/${encryption}.zip`, zip);
      const { entries } = listZip(zip);
      expect(entries.map((e) => e.path)).toEqual(files.map((f) => f.path));
      expect(entries.every((e) => e.encrypted)).toBe(true);
      for (const [i, e] of entries.entries()) {
        const kind = encryptionOf(zip, e);
        expect(kind.kind).toBe(encryption === "aes256" ? "aes" : "zipcrypto");
        const r = await decryptEntry(zip, e, "şifre-ÄÖ 123");
        expect(r.ok).toBe(true);
        if (r.ok) expect(toHex(r.data)).toBe(toHex(files[i]!.data));
        const bad = await decryptEntry(zip, e, "wrong");
        expect(bad).toEqual({ ok: false, reason: "wrong_password" });
      }
      if (encryption === "aes256") {
        const big = entries[0]!;
        expect(big.method).toBe(99);
        expect(big.crc).not.toBe(0); // AE-1
        expect(entries[1]!.crc).toBe(0); // AE-2 for tiny files
        expect(big.compressedSize).toBeLessThan(files[0]!.data.length); // deflated before encryption
        // Flipping one ciphertext byte fails authentication.
        const t = zip.slice();
        t[big.offset + 30 + "notes/readme.txt".length + 11 + 20] ^= 1;
        expect(await decryptEntry(t, big, "şifre-ÄÖ 123")).toEqual({ ok: false, reason: "tampered" });
      }
      // The JPEG is stored, not deflated.
      expect(entries[2]!.compressedSize).toBeGreaterThanOrEqual(3000);
    });
  }

  it("reads plain entries too", async () => {
    const zip = zipSync({ "a.txt": new TextEncoder().encode("plain") });
    const [e] = listZip(zip).entries;
    expect(encryptionOf(zip, e!)).toEqual({ kind: "none" });
    const r = await decryptEntry(zip, e!, "");
    expect(r.ok && new TextDecoder().decode(r.data)).toBe("plain");
  });
});

describe("archives made by 7-Zip", () => {
  for (const name of ["7zip-aes256.zip", "7zip-zipcrypto.zip"]) {
    it(`opens ${name}`, async () => {
      const { readFileSync } = await import("node:fs");
      const zip = new Uint8Array(readFileSync(`tests/fixtures/${name}`));
      const files = listZip(zip).entries.filter((e) => !e.dir);
      expect(files.map((e) => e.path).sort()).toEqual(["docs/report.txt", "small.txt"]);
      for (const e of files) {
        expect(encryptionOf(zip, e).kind).toBe(name.includes("aes") ? "aes" : "zipcrypto");
        const r = await decryptEntry(zip, e, "Secret123");
        expect(r.ok).toBe(true);
        if (r.ok) expect(new TextDecoder().decode(r.data)).toBe(e.path === "small.txt" ? "ok" : "Quarterly report. ".repeat(200));
        expect((await decryptEntry(zip, e, "secret123")).ok).toBe(false);
      }
    });
  }
});
