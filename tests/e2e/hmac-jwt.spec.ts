import { createHmac, createSign, generateKeyPairSync } from "node:crypto";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const b64u = (v: string | Buffer) => Buffer.from(v).toString("base64url");
function token(header: object, payload: object, sign: (input: string) => Buffer): string {
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
  return `${input}.${b64u(sign(input))}`;
}

// Expected MACs come from Node's crypto (and RFC 4231 test case 2).
test.describe("HMAC and JWT tools", () => {
  test("HMAC generator: algorithms, key formats and bad keys", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/hmac-generator/");
    await page.getByTestId("hmac-message").fill("what do ya want for nothing?");
    await page.getByTestId("hmac-key").fill("Jefe");
    await expect(page.getByTestId("hmac-hex")).toHaveText("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    await expect(page.getByTestId("hmac-base64")).toHaveText("W9zBRr9gdU5qBCQmCJV1x1oAPwidJzmDnexYuWTsOEM=");
    await page.getByTestId("hmac-alg").selectOption("SHA-512");
    await expect(page.getByTestId("hmac-hex")).toHaveText(createHmac("sha512", "Jefe").update("what do ya want for nothing?").digest("hex"));
    // The same key given as hex gives the same result.
    await page.getByTestId("hmac-key-format").selectOption("hex");
    await page.getByTestId("hmac-key").fill("4a 65 66 65");
    await expect(page.getByTestId("hmac-hex")).toHaveText(createHmac("sha512", "Jefe").update("what do ya want for nothing?").digest("hex"));
    await page.getByTestId("hmac-key").fill("4a6");
    await expect(page.getByTestId("hmac-key-note")).toHaveText(/not valid hex/);
    await expect(page.getByTestId("hmac-hex")).toHaveCount(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
    expect(requests.some((r) => r.url().includes("Jefe") || r.url().includes("4a6"))).toBe(false);
  });

  test("HMAC verifier: match in hex and Base64, mismatch and wrong length", async ({ page }) => {
    await page.goto("/en/tools/hmac-verifier/");
    await page.getByTestId("hmac-message").fill('{"event":"paid"}');
    await page.getByTestId("hmac-key").fill("whsec_test");
    const mac = createHmac("sha256", "whsec_test").update('{"event":"paid"}').digest();
    await page.getByTestId("hmac-expected").fill(mac.toString("hex").toUpperCase());
    await expect(page.getByTestId("hmac-result")).toHaveText("Match: the HMAC is correct (Hex).");
    await page.getByTestId("hmac-expected").fill(mac.toString("base64"));
    await expect(page.getByTestId("hmac-result")).toHaveText("Match: the HMAC is correct (Base64).");
    await page.getByTestId("hmac-message").fill('{"event":"paid" }');
    await expect(page.getByTestId("hmac-result")).toHaveText(/No match/);
    await page.getByTestId("hmac-expected").fill("abcd");
    await expect(page.getByTestId("hmac-result")).toHaveText(/Wrong length: this value has 2 bytes/);
    await page.goto("/tr/tools/hmac-verifier/");
    await page.getByTestId("hmac-key").fill("k");
    await page.getByTestId("hmac-expected").fill(createHmac("sha256", "k").update("").digest("hex"));
    await expect(page.getByTestId("hmac-result")).toHaveText(/Eşleşiyor/);
  });

  test("JWT inspector shows the example, claims, expiry and warnings", async ({ page }) => {
    await page.goto("/en/tools/jwt-inspector/");
    await expect(page.getByTestId("jwt-header")).toContainText('"alg": "HS256"');
    await expect(page.getByTestId("jwt-payload")).toContainText('"name": "Ada Lovelace"');
    await expect(page.getByTestId("jwt-claim-exp")).toContainText("1893456000 · 2030-01-01T00:00:00.000Z");
    await expect(page.getByTestId("jwt-status")).toHaveText(/expires in/);
    await expect(page.getByTestId("jwt-summary")).toHaveText("Signed with HS256; signature 32 B.");
    const expired = token({ alg: "none" }, { sub: "x", exp: 1_000_000_000, jku: 1 }, () => Buffer.alloc(0));
    await page.getByTestId("jwt-input").fill(`Bearer ${expired}`);
    await expect(page.getByTestId("jwt-status")).toHaveText(/Expired .*ago/);
    await expect(page.getByTestId("jwt-warnings")).toContainText("not signed");
    await page.getByTestId("jwt-input").fill("abc.def");
    await expect(page.getByTestId("jwt-error")).toHaveText(/three parts/);
    await page.goto("/ru/tools/jwt-inspector/");
    await expect(page.getByTestId("jwt-claim-iat")).toContainText("Время выдачи");
  });

  test("JWT verifier: HS256 example, RS256 with PEM and JWK, refusals", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/jwt-signature-verifier/");
    await expect(page.getByTestId("jwt-verify-result")).toHaveText("Signature valid (HS256).");
    await page.getByTestId("jwt-key").fill("wrong secret");
    await expect(page.getByTestId("jwt-verify-result")).toHaveText(/Signature invalid/);

    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const rs = token({ alg: "RS256", kid: "main" }, { sub: "1", exp }, (i) => createSign("RSA-SHA256").update(i).sign(rsa.privateKey));
    await page.getByTestId("jwt-input").fill(rs);
    await expect(page.getByTestId("jwt-alg")).toHaveText("Algorithm: RS256 (RSA PKCS#1 v1.5)");
    await page.getByTestId("jwt-key").fill(rsa.publicKey.export({ type: "spki", format: "pem" }).toString());
    await expect(page.getByTestId("jwt-verify-result")).toHaveText("Signature valid (RS256).");
    await expect(page.getByTestId("jwt-status")).toHaveText(/expires in/);
    await page.getByTestId("jwt-key").fill(JSON.stringify({ keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: "main" }] }));
    await expect(page.getByTestId("jwt-verify-result")).toHaveText("Signature valid (RS256). (kid: main)");
    await page.getByTestId("jwt-key").fill(rsa.privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    await expect(page.getByTestId("jwt-verify-result")).toHaveText(/This is a private key/);

    const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const es = token({ alg: "ES256" }, { sub: "1" }, (i) => createSign("SHA256").update(i).sign({ key: ec.privateKey, dsaEncoding: "ieee-p1363" }));
    await page.getByTestId("jwt-input").fill(es);
    await page.getByTestId("jwt-key").fill(ec.publicKey.export({ type: "spki", format: "pem" }).toString());
    await expect(page.getByTestId("jwt-verify-result")).toHaveText("Signature valid (ES256).");
    await expect(page.getByTestId("jwt-status")).toHaveText(/No expiry/);

    await page.getByTestId("jwt-input").fill(token({ alg: "none" }, { sub: "1" }, () => Buffer.alloc(0)));
    await expect(page.getByTestId("jwt-verify-result")).toHaveText(/Not verifiable: alg is “none”/);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });
});
