import { describe, expect, it } from "vitest";
import { digest, md5, sameHash, toBase64, toHex } from "@/tools/security/hash";

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("hashes", () => {
  it("MD5 matches the RFC 1321 test suite", () => {
    const suite: [string, string][] = [
      ["", "d41d8cd98f00b204e9800998ecf8427e"],
      ["a", "0cc175b9c0f1b6a831c399e269772661"],
      ["abc", "900150983cd24fb0d6963f7d28e17f72"],
      ["message digest", "f96b697d7cb7938d525a2f31aaf161d0"],
      ["abcdefghijklmnopqrstuvwxyz", "c3fcd3d76192e4007dfb496cca67e13b"],
      ["ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", "d174ab98d277d9f5a5611c2c9f419d9f"],
      ["12345678901234567890123456789012345678901234567890123456789012345678901234567890", "57edf4a22be3c955ac49da2e2107b67a"],
    ];
    for (const [input, hash] of suite) expect(toHex(md5(utf8(input))), input).toBe(hash);
  });

  it("MD5 handles block boundaries and UTF-8", () => {
    // 55, 56 and 64 bytes cross the padding boundary.
    expect(toHex(md5(utf8("a".repeat(55))))).toBe("ef1772b6dff9a122358552954ad0df65");
    expect(toHex(md5(utf8("a".repeat(56))))).toBe("3b0c8ac703f828b04c6c197006d17218");
    expect(toHex(md5(utf8("a".repeat(64))))).toBe("014842d480b571495a4a0363793f7367");
    expect(toHex(md5(utf8("şğüöçı")))).toBe(toHex(md5(new Uint8Array([0xc5, 0x9f, 0xc4, 0x9f, 0xc3, 0xbc, 0xc3, 0xb6, 0xc3, 0xa7, 0xc4, 0xb1]))));
  });

  it("SHA family matches known values", async () => {
    expect(toHex(await digest("SHA-1", utf8("abc")))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
    expect(toHex(await digest("SHA-256", utf8("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(toHex(await digest("SHA-512", utf8("abc")))).toBe(
      "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
    expect(toHex(await digest("MD5", utf8("abc")))).toBe("900150983cd24fb0d6963f7d28e17f72");
  });

  it("formats and compares hashes", async () => {
    const h = await digest("SHA-256", utf8("abc"));
    expect(toHex(h, true)).toMatch(/^BA7816BF/);
    expect(toBase64(h)).toBe("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=");
    expect(sameHash("BA7816BF 8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD", h)).toBe(true);
    expect(sameHash("sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", h)).toBe(true);
    expect(sameHash("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0", h)).toBe(true);
    expect(sameHash("ba7816bf", h)).toBe(false);
    expect(sameHash("", h)).toBe(false);
  });
});

describe("incremental MD5 and file hashing", () => {
  it("gives the same result for any chunking", async () => {
    const { Md5, hashBlob } = await import("@/tools/security/hash");
    const data = new Uint8Array(1000).map((_, i) => (i * 31) % 256);
    const whole = toHex(md5(data));
    for (const size of [1, 7, 55, 56, 63, 64, 65, 500]) {
      const h = new Md5();
      for (let i = 0; i < data.length; i += size) h.update(data.subarray(i, i + size));
      expect(toHex(h.digest()), `chunks of ${size}`).toBe(whole);
    }
    const blob = new Blob([data]);
    expect(toHex(await hashBlob("MD5", blob))).toBe(whole);
    expect(toHex(await hashBlob("SHA-256", blob))).toBe(toHex(await digest("SHA-256", data)));
  });
});
