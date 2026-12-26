import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";
import { expect, test, type Page } from "@playwright/test";
import { tree } from "../helpers/sevenzip-files";
import { assertNoFileUpload, fixture, recordRequests } from "./helpers";

async function saveDownload(page: Page, click: () => Promise<void>, as: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), click()]);
  const path = test.info().outputPath(as);
  await download.saveAs(path);
  return { bytes: await readFile(path), name: download.suggestedFilename() };
}

/** The files of a ZIP, as the fixture tree lists them (folders don't come with it). */
function zipTree(bytes: Buffer) {
  const files = unzipSync(new Uint8Array(bytes));
  return new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)]));
}
const wantFiles = () => new Map([...tree()].filter(([, v]) => v !== null).map(([k, v]) => [k, Buffer.from(v!)]));

test.describe("Extract 7Z", () => {
  test("lists a solid LZMA2 archive, extracts a file and repacks all as ZIP, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/extract-7z/");
    await page.getByTestId("file-input").setInputFiles(fixture("7z/lzma2-solid.7z"));
    await expect(page.getByTestId("archive-summary")).toContainText("4 files");
    await expect(page.getByTestId("archive-summary")).toContainText("LZMA2");
    await expect(page.getByTestId("sevenzip-entry")).toHaveCount(8);
    await expect(page.getByTestId("entry-list")).toContainText("Türkçe ğüşıöç.txt");
    const one = await saveDownload(page, () => page.getByRole("button", { name: "Download docs/report.txt" }).click(), "report.txt");
    expect(one.name).toBe("report.txt");
    expect(one.bytes.equals(Buffer.from(tree().get("docs/report.txt")!))).toBe(true);
    const zip = await saveDownload(page, () => page.getByTestId("zip-all").click(), "all.zip");
    expect(zip.name).toBe("lzma2-solid.zip");
    expect(zipTree(zip.bytes)).toEqual(wantFiles());
    await expect(page.getByTestId("saved-note")).toHaveText("ZIP ready: check your downloads.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("asks for the password when the file list is encrypted, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/extract-7z/");
    await page.getByTestId("file-input").setInputFiles(fixture("7z/aes-header.7z"));
    await expect(page.getByTestId("sevenzip-locked")).toContainText("bu arşivin dosya listesi şifreli");
    await page.getByTestId("sevenzip-password").fill("yanlis");
    await page.getByRole("button", { name: "Parolayı kullan" }).click();
    await expect(page.getByTestId("sevenzip-password-error")).toHaveText("Parola yanlış ya da arşiv hasarlı.");
    await page.getByTestId("sevenzip-password").fill("Secret123");
    await page.getByRole("button", { name: "Parolayı kullan" }).click();
    await expect(page.getByTestId("archive-summary")).toContainText("LZMA2 + 7zAES");
    const zip = await saveDownload(page, () => page.getByTestId("zip-all").click(), "tr.zip");
    expect(zipTree(zip.bytes)).toEqual(wantFiles());
  });

  test("extracts password-protected files once the password is typed", async ({ page }) => {
    await page.goto("/en/tools/extract-7z/");
    await page.getByTestId("file-input").setInputFiles(fixture("7z/aes.7z"));
    await expect(page.getByTestId("sevenzip-files-locked")).toBeVisible();
    const row = page.getByTestId("sevenzip-entry").filter({ hasText: "report.txt" });
    await row.getByRole("button", { name: "Download docs/report.txt" }).click();
    await expect(row).toContainText("This file is password-protected. Enter the password first.");
    await page.getByTestId("sevenzip-password").fill("wrong");
    await row.getByRole("button", { name: "Download docs/report.txt" }).click();
    await expect(row).toContainText("Wrong password, or the archive is damaged.");
    await page.getByTestId("sevenzip-password").fill("Secret123");
    const one = await saveDownload(page, () => row.getByRole("button", { name: "Download docs/report.txt" }).click(), "secret.txt");
    expect(one.bytes.equals(Buffer.from(tree().get("docs/report.txt")!))).toBe(true);
  });

  test("marks methods it can't extract and refuses other files", async ({ page }) => {
    await page.goto("/en/tools/extract-7z/");
    await page.getByTestId("file-input").setInputFiles(fixture("7z/ppmd.7z"));
    const row = page.getByTestId("sevenzip-entry").filter({ hasText: "report.txt" });
    await expect(row).toContainText("Packed with PPMd, which this tool can't extract yet.");
    await expect(row.getByRole("button")).toHaveCount(0);
    await page.getByRole("button", { name: "Open another archive" }).click();
    await page.getByTestId("file-input").setInputFiles({ name: "fake.7z", mimeType: "application/x-7z-compressed", buffer: await readFile(fixture("archive.zip")) });
    await expect(page.getByTestId("sevenzip-error")).toContainText("This isn't a 7z archive.");
    const whole = await readFile(fixture("7z/lzma2-solid.7z"));
    await page.getByTestId("file-input").setInputFiles({ name: "part.7z", mimeType: "application/x-7z-compressed", buffer: whole.subarray(0, 600) });
    await expect(page.getByTestId("sevenzip-error")).toContainText("This archive is incomplete");
  });
});
