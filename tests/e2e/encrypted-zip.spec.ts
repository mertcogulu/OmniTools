import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { decryptEntry, encryptionOf } from "../../tools/archive/zip-crypto";
import { listZip } from "../../tools/archive/zip-reader";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

test.describe("Encrypted ZIP", () => {
  test("creates an AES-256 ZIP that decrypts with the password, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/create-encrypted-zip/");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("folder/a.txt")]);
    await expect(page.getByTestId("ez-count")).toContainText("Files: 2");
    await expect(page.getByTestId("ez-run")).toBeDisabled();
    await page.getByTestId("ez-password").fill("correct horse");
    await page.getByTestId("ez-confirm").fill("correct hors");
    await expect(page.getByTestId("ez-mismatch")).toBeVisible();
    await expect(page.getByTestId("ez-run")).toBeDisabled();
    await page.getByTestId("ez-confirm").fill("correct horse");
    await page.getByTestId("ez-name").fill("secret files");
    await page.getByTestId("ez-run").click();
    await expect(page.getByTestId("result-summary")).toBeVisible();
    const out = await downloadResult(page, "enc.zip");
    expect(out.name).toBe("secret files.zip");
    const zip = new Uint8Array(readFileSync(out.path));
    const entries = listZip(zip).entries;
    expect(entries.map((e) => e.path).sort()).toEqual(["a.txt", "photo-landscape.jpg"]);
    for (const e of entries) {
      expect(encryptionOf(zip, e)).toMatchObject({ kind: "aes", strength: 3 });
      expect((await decryptEntry(zip, e, "correct horse")).ok).toBe(true);
      expect((await decryptEntry(zip, e, "correct")).ok).toBe(false);
    }
    const txt = entries.find((e) => e.path === "a.txt")!;
    const r = await decryptEntry(zip, txt, "correct horse");
    expect(r.ok && Buffer.from(r.data).equals(readFileSync(fixture("folder/a.txt")))).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("creates a ZipCrypto ZIP when asked", async ({ page }) => {
    await page.goto("/en/tools/create-encrypted-zip/");
    await page.getByTestId("file-input").setInputFiles(fixture("folder/a.txt"));
    await page.getByTestId("ez-zipcrypto").check();
    await page.getByTestId("ez-password").fill("pw");
    await page.getByTestId("ez-confirm").fill("pw");
    await page.getByTestId("ez-run").click();
    const out = await downloadResult(page, "zc.zip");
    expect(out.name).toBe("a.zip");
    const zip = new Uint8Array(readFileSync(out.path));
    const [e] = listZip(zip).entries;
    expect(encryptionOf(zip, e!)).toEqual({ kind: "zipcrypto" });
    expect((await decryptEntry(zip, e!, "pw")).ok).toBe(true);
  });

  for (const name of ["7zip-aes256.zip", "7zip-zipcrypto.zip"]) {
    test(`extracts ${name} made by 7-Zip, rejecting a wrong password`, async ({ page }) => {
      await page.goto("/en/tools/extract-encrypted-zip-with-password/");
      await page.getByTestId("file-input").setInputFiles(fixture(name));
      await expect(page.getByTestId("dz-summary")).toHaveText("Files: 2 · encrypted: 2");
      await expect(page.getByTestId("dz-files")).toContainText(name.includes("aes") ? "AES-256" : "ZipCrypto");
      await page.getByTestId("dz-password").fill("wrong");
      await page.getByTestId("dz-unlock").click();
      await expect(page.getByTestId("dz-error")).toHaveText("Wrong password.");
      await page.getByTestId("dz-password").fill("Secret123");
      await page.getByTestId("dz-password").press("Enter");
      await expect(page.getByTestId("dz-unlocked")).toHaveText("Unlocked: 2 files.");
      const all = await downloadResult(page, "all.zip");
      expect(all.name).toBe(`${name.replace(/\.zip$/, "")}-unlocked.zip`);
      const files = unzipSync(readFileSync(all.path));
      expect(new TextDecoder().decode(files["small.txt"])).toBe("ok");
      expect(new TextDecoder().decode(files["docs/report.txt"])).toBe("Quarterly report. ".repeat(200));
      const [one] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download small.txt" }).click()]);
      expect(one.suggestedFilename()).toBe("small.txt");
    });
  }

  test("is localized in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/extract-encrypted-zip-with-password/");
    await page.getByTestId("file-input").setInputFiles(fixture("7zip-aes256.zip"));
    await page.getByTestId("dz-password").fill("x");
    await page.getByTestId("dz-unlock").click();
    await expect(page.getByTestId("dz-error")).toHaveText("Yanlış parola.");
  });
});
