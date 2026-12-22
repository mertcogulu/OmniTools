import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, fixture, recordRequests } from "./helpers";

test.describe("Hash tools", () => {
  test("SHA-256 of text, live, with compare", async ({ page }) => {
    await page.goto("/en/tools/sha-256-text-hash/");
    await page.getByTestId("hash-text").fill("abc");
    await expect(page.getByTestId("hash-hex")).toHaveText("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    await expect(page.getByTestId("hash-base64")).toHaveText("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=");
    await page.getByTestId("hash-compare").fill("BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD");
    await expect(page.getByTestId("hash-match")).toHaveText(/Match/);
    await page.getByTestId("hash-text").fill("abd");
    await expect(page.getByTestId("hash-match")).toHaveText(/No match/);
  });

  test("hashes files in a worker, matching Node's crypto, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const path = fixture("photo-large.jpg");
    const bytes = await readFile(path);
    for (const [slug, alg] of [
      ["md5-legacy-checksum", "md5"],
      ["sha-512-text-hash", "sha512"],
    ] as const) {
      await page.goto(`/en/tools/${slug}/`);
      await page.getByRole("button", { name: "File", exact: true }).click();
      await page.getByTestId("hash-file-input").setInputFiles(path);
      await expect(page.getByTestId("hash-file-name")).toContainText("photo-large.jpg");
      await expect(page.getByTestId("hash-hex")).toHaveText(createHash(alg).update(bytes).digest("hex"));
    }
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("MD5 and SHA-1 pages warn against security use", async ({ page }) => {
    await page.goto("/en/tools/sha-1-legacy-checksum/");
    await expect(page.getByTestId("hash-note")).toContainText("broken for security");
    await page.getByTestId("hash-text").fill("abc");
    await expect(page.getByTestId("hash-hex")).toHaveText("a9993e364706816aba3e25717850c26c9cd0d89d");
    await page.goto("/tr/tools/md5-legacy-checksum/");
    await expect(page.getByTestId("hash-note")).toContainText("güvenlik açısından kırılmıştır");
  });
});
