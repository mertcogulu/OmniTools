import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { open7z, SevenZipExtractor } from "@/tools/archive/sevenzip";
import { reportText } from "../helpers/sevenzip-files";
import { assertNoFileUpload, recordRequests } from "./helpers";

const report = Buffer.from(reportText());
const notes = Buffer.from("Kısa not: ğüşıöç\n");

async function create(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-link").click()]);
  const path = test.info().outputPath(download.suggestedFilename());
  await download.saveAs(path);
  return { name: download.suggestedFilename(), bytes: new Uint8Array(await readFile(path)) };
}

async function contents(bytes: Uint8Array, password?: string) {
  const a = await open7z(bytes, { password, maxEntries: 100 });
  const x = new SevenZipExtractor(a, password);
  const out: Record<string, string> = {};
  for (const e of a.entries.filter((e) => !e.dir)) out[e.path] = Buffer.from(await x.extract(e)).toString("utf8");
  return { archive: a, files: out };
}

test.describe("Create 7Z", () => {
  test("packs files into a solid LZMA 7z without uploading them", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/create-7z/");
    await page.getByTestId("file-input").setInputFiles([
      { name: "report.txt", mimeType: "text/plain", buffer: report },
      { name: "notes.txt", mimeType: "text/plain", buffer: notes },
    ]);
    await expect(page.getByTestId("sz-count")).toContainText("2 files");
    await page.getByTestId("sz-name").fill("my files");
    await page.getByTestId("sz-run").click();
    await expect(page.getByTestId("sz-done")).toContainText("7z archive ready");
    const { name, bytes } = await create(page);
    expect(name).toBe("my files.7z");
    expect(bytes.length).toBeLessThan(report.length / 4);
    const { archive, files } = await contents(bytes);
    expect(files).toEqual({ "notes.txt": notes.toString("utf8"), "report.txt": report.toString("utf8") });
    expect(archive.entries.find((e) => e.path === "report.txt")!.methods).toEqual(["LZMA"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("encrypts contents and names with a password, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/create-7z/");
    await page.getByTestId("file-input").setInputFiles([{ name: "gizli.txt", mimeType: "text/plain", buffer: report }]);
    await page.getByTestId("sz-password").fill("Parola 2026!");
    await page.getByTestId("sz-confirm").fill("Parola 2025!");
    await expect(page.getByTestId("sz-mismatch")).toHaveText("Parolalar eşleşmiyor.");
    await expect(page.getByTestId("sz-run")).toBeDisabled();
    await page.getByTestId("sz-confirm").fill("Parola 2026!");
    await expect(page.getByTestId("sz-encrypt-names")).toBeChecked();
    await page.getByRole("button", { name: "7z arşivi oluştur" }).click();
    await expect(page.getByTestId("sz-done")).toContainText("7z arşivi hazır");
    const { name, bytes } = await create(page);
    expect(name).toBe("gizli.7z");
    await expect(open7z(bytes, { maxEntries: 10 })).rejects.toMatchObject({ code: "encrypted" });
    const { archive, files } = await contents(bytes, "Parola 2026!");
    expect(archive.headerEncrypted).toBe(true);
    expect(files).toEqual({ "gizli.txt": report.toString("utf8") });
    expect(archive.entries[0]!.methods).toEqual(["LZMA", "7zAES"]);
  });

  test("stores without compression, one block per file, and warns about duplicate paths", async ({ page }) => {
    await page.goto("/en/tools/create-7z/");
    await page.getByTestId("file-input").setInputFiles([{ name: "a.txt", mimeType: "text/plain", buffer: report }]);
    await page.getByTestId("file-input").setInputFiles([{ name: "a.txt", mimeType: "text/plain", buffer: notes }]);
    await expect(page.getByTestId("sz-duplicates")).toBeVisible();
    await expect(page.getByTestId("sz-run")).toBeDisabled();
    await page.getByRole("button", { name: "Remove a.txt" }).last().click();
    await page.getByTestId("file-input").setInputFiles([{ name: "b.txt", mimeType: "text/plain", buffer: notes }]);
    await page.getByTestId("sz-level").selectOption("store");
    await expect(page.getByTestId("sz-solid")).toBeDisabled();
    await page.getByTestId("sz-run").click();
    const { bytes } = await create(page);
    const { archive, files } = await contents(bytes);
    expect(files).toEqual({ "a.txt": report.toString("utf8"), "b.txt": notes.toString("utf8") });
    expect(archive.entries.every((e) => e.methods.join() === "Copy")).toBe(true);
    expect(new Set(archive.entries.map((e) => e.folder)).size).toBe(2);
  });
});
