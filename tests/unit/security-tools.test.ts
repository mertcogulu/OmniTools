import { describe, expect, it } from "vitest";
import {
  buildCsp,
  buildPermissionsPolicy,
  crackSeconds,
  cspSnippets,
  decryptFile,
  encryptFile,
  entropyBits,
  HEADER_BYTES,
  humanDuration,
  isEncrypted,
  parseCsp,
  passwordStrength,
  poolOf,
  validSource,
} from "@/tools/security/security";

describe("AES-GCM files", () => {
  it("round-trips data and the file name, and rejects wrong passwords", async () => {
    const data = new TextEncoder().encode("secret report ✓");
    const enc = await encryptFile(data, "report ✓.txt", "correct horse", 1000);
    expect(isEncrypted(enc)).toBe(true);
    expect(enc.length).toBe(HEADER_BYTES + 2 + new TextEncoder().encode("report ✓.txt").length + data.length + 16);
    expect([...enc.slice(0, 5)]).toEqual([0x54, 0x4c, 0x59, 0x41, 1]);
    const dec = await decryptFile(enc, "correct horse");
    expect(dec.ok && dec.name).toBe("report ✓.txt");
    expect(dec.ok && new TextDecoder().decode(dec.data)).toBe("secret report ✓");
    expect(await decryptFile(enc, "wrong")).toEqual({ ok: false, error: "wrong_password" });
    const tampered = enc.slice();
    tampered[tampered.length - 1]! ^= 1;
    expect(await decryptFile(tampered, "correct horse")).toEqual({ ok: false, error: "wrong_password" });
    expect(await decryptFile(new Uint8Array(100), "x")).toEqual({ ok: false, error: "not_ours" });
    const v2 = enc.slice();
    v2[4] = 2;
    expect(await decryptFile(v2, "correct horse")).toEqual({ ok: false, error: "version" });
    // Two encryptions of the same data differ (random salt and IV).
    const again = await encryptFile(data, "report ✓.txt", "correct horse", 1000);
    expect(Buffer.from(again).equals(Buffer.from(enc))).toBe(false);
  });
});

describe("entropy", () => {
  it("computes pools, bits and times", () => {
    expect(poolOf("abc")).toEqual({ classes: ["lower"], pool: 26, other: false });
    expect(poolOf("aB3!").pool).toBe(95);
    expect(poolOf("şifre").other).toBe(true);
    expect(entropyBits(12, 95)).toBeCloseTo(78.84, 2);
    expect(entropyBits(0, 95)).toBe(0);
    expect(crackSeconds(10, 1)).toBe(512);
    expect(humanDuration(0.5)).toEqual([0, "instant"]);
    expect(humanDuration(90)).toEqual([1, "minutes"]);
    expect(humanDuration(3 * 86400)).toEqual([3, "days"]);
    expect(humanDuration(1e12)).toEqual([316, "centuries"]);
  });
});

describe("password strength", () => {
  it("sees through common passwords, leetspeak, keyboard runs and years", () => {
    const p = passwordStrength("password");
    expect(p.findings).toContain("common");
    expect(p.score).toBe(0);
    expect(p.bits).toBeLessThan(5);
    expect(passwordStrength("P@ssw0rd").findings).toContain("common");
    expect(passwordStrength("P@ssw0rd").bits).toBeLessThan(15);
    expect(passwordStrength("qwerty123").score).toBe(0);
    expect(passwordStrength("asdfghjkl").findings).toContain("keyboard");
    expect(passwordStrength("abcdefgh").findings).toContain("sequence");
    expect(passwordStrength("aaaaaaaaaa").findings).toContain("repeat");
    expect(passwordStrength("monkey1987").findings).toEqual(expect.arrayContaining(["common", "year"]));
    expect(passwordStrength("abc").findings).toContain("short");
  });
  it("rates random-looking passwords by their pool, never above it", () => {
    const r = passwordStrength("t7#Kq9!vZp2@wL");
    expect(r.findings).toEqual([]);
    expect(r.bits).toBeCloseTo(r.naiveBits, 5);
    expect(r.score).toBe(4);
    expect(passwordStrength("").bits).toBe(0);
    const s = passwordStrength("correcthorsebatterystaple");
    expect(s.bits).toBeLessThanOrEqual(s.naiveBits);
  });
});

describe("CSP", () => {
  it("builds a policy with warnings and invalid sources", () => {
    const r = buildCsp({
      directives: { "default-src": ["'self'"], "script-src": ["'self'", "'unsafe-inline'", "https://cdn.example.com", "bad source"], "img-src": ["'self'", "data:"], "object-src": ["'none'"], "frame-ancestors": ["'none'"] },
      upgradeInsecure: true,
      reportUri: "/csp-report",
    });
    expect(r.header).toBe("default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.example.com; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests; report-uri /csp-report");
    expect(r.invalid).toEqual(["bad source"]);
    expect(r.warnings).toEqual(expect.arrayContaining(["unsafe_inline_script", "no_base_uri", "meta_ignored"]));
    expect(r.warnings).not.toContain("no_object_src");
    expect(buildCsp({ directives: { "default-src": ["'none'", "'self'"] }, upgradeInsecure: false, reportUri: "" })).toMatchObject({ header: "default-src 'none'", warnings: expect.arrayContaining(["none_mixed"]) });
    expect(["'nonce-abc123=='", "'sha256-AbC+/='", "*.example.com", "https://a.b:8443/path", "wss:"].every(validSource)).toBe(true);
    expect(["'selff'", "http://", "a b"].some(validSource)).toBe(false);
  });
  it("parses policies and writes snippets", () => {
    const p = parseCsp("Content-Security-Policy: default-src 'self'; script-src 'self' https://x.com; upgrade-insecure-requests; report-uri /r; unknown-thing x");
    expect(p).toEqual({ directives: { "default-src": ["'self'"], "script-src": ["'self'", "https://x.com"] }, upgradeInsecure: true, reportUri: "/r" });
    const s = cspSnippets("default-src 'self'; frame-ancestors 'none'; report-uri /r");
    expect(s.meta).toBe(`<meta http-equiv="Content-Security-Policy" content="default-src 'self'">`);
    expect(s.nginx).toBe(`add_header Content-Security-Policy "default-src 'self'; frame-ancestors 'none'; report-uri /r" always;`);
  });
});

describe("Permissions-Policy", () => {
  it("builds header and iframe allow values", () => {
    const r = buildPermissionsPolicy({
      camera: { allow: "none", self: false, origins: [] },
      geolocation: { allow: "self", self: true, origins: [] },
      fullscreen: { allow: "all", self: false, origins: [] },
      payment: { allow: "origins", self: true, origins: ["https://pay.example.com/", "nope"] },
    });
    expect(r.value).toBe('camera=(), fullscreen=*, geolocation=(self), payment=(self "https://pay.example.com")');
    expect(r.iframe).toBe("allow=\"camera 'none'; fullscreen *; geolocation 'self'; payment 'self' https://pay.example.com\"");
    expect(r.invalid).toEqual(["nope"]);
    expect(r.nginx).toBe('add_header Permissions-Policy "camera=(), fullscreen=*, geolocation=(self), payment=(self \\"https://pay.example.com\\")" always;');
  });
});
