import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY } from "@/lib/privacy/csp";

describe("content security policy", () => {
  it("only allows network connections to the site itself", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("connect-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/https?:\/\//);
  });

  it("is kept in sync with public/_headers", () => {
    const headers = readFileSync("public/_headers", "utf8");
    const line = headers.split("\n").find((l) => l.trim().startsWith("Content-Security-Policy:"))!;
    const fromFile = line.split(":").slice(1).join(":").trim();
    expect(fromFile).toBe(`${CONTENT_SECURITY_POLICY}; frame-ancestors 'none'`);
  });
});
