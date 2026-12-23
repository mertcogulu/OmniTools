import { readFile } from "node:fs/promises";
import { gunzipSync, gzipSync, strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

/** A minimal ustar archive for test input. */
function tar(entries: { name: string; data?: string; type?: string; link?: string }[]): Buffer {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    const body = strToU8(e.data ?? "");
    const h = new Uint8Array(512);
    const put = (s: string, at: number) => h.set(strToU8(s), at);
    put(e.name, 0);
    put("0000644\0", 100);
    put(body.length.toString(8).padStart(11, "0") + "\0", 124);
    put((1_700_000_000).toString(8).padStart(11, "0") + "\0", 136);
    put(e.type ?? "0", 156);
    if (e.link) put(e.link, 157);
    put("ustar\0" + "00", 257);
    put("        ", 148);
    put(h.reduce((n, x) => n + x, 0).toString(8).padStart(6, "0") + "\0 ", 148);
    parts.push(h);
    if (body.length) {
      const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
      padded.set(body);
      parts.push(padded);
    }
  }
  parts.push(new Uint8Array(1024));
  return Buffer.concat(parts);
}

/** Names and contents of a ustar archive (with pax paths), for checking output. */
function untar(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let pax: string | null = null;
  for (let p = 0; p + 512 <= data.length; ) {
    const h = data.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, n: number) => strFromU8(h.subarray(a, a + n)).replace(/\0[\s\S]*$/, "");
    const size = parseInt(str(124, 12), 8);
    const body = data.subarray(p + 512, p + 512 + size);
    const type = str(156, 1);
    if (type === "x") pax = /\d+ path=(.*)\n/.exec(strFromU8(body))?.[1] ?? null;
    else {
      const prefix = str(345, 155);
      out[pax ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100))] = strFromU8(body);
      pax = null;
    }
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const file = (name: string, data: Uint8Array | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(typeof data === "string" ? strToU8(data) : data) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

test.describe("ZIP to TAR and TAR to ZIP", () => {
  test("converts a ZIP to TAR.GZ, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/zip-to-tar/");
    const zip = zipSync({ "site/index.html": strToU8("<p>hi</p>"), "site/css/a.css": strToU8("a{}"), "site/empty/": new Uint8Array(0) });
    await page.getByTestId("file-input").setInputFiles(file("My Site.zip", zip));
    await expect(page.getByTestId("cv-file")).toContainText("My Site.zip");
    await page.getByTestId("cv-target-tgz").check();
    await page.getByTestId("cv-run").click();
    await expect(page.getByRole("heading", { name: "Your TAR is ready" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("2 files");
    await expect(page.getByTestId("cv-notes")).toContainText("1 empty folder wasn't kept");
    const { path, name } = await downloadResult(page, "out.tar.gz");
    expect(name).toBe("My Site.tar.gz");
    const entries = untar(gunzipSync(new Uint8Array(await readFile(path))));
    expect(entries).toEqual({ "site/index.html": "<p>hi</p>", "site/css/a.css": "a{}" });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("refuses a file that isn't a ZIP", async ({ page }) => {
    await page.goto("/en/tools/zip-to-tar/");
    await page.getByTestId("file-input").setInputFiles(file("fake.zip", "just text"));
    await expect(page.getByTestId("cv-error")).toContainText("ZIP");
    await expect(page.getByTestId("cv-run")).toHaveCount(0);
  });

  test("converts a TAR.GZ to ZIP and lists links it can't keep, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/tar-to-zip/");
    const tgz = gzipSync(tar([{ name: "proje/oku.txt", data: "merhaba" }, { name: "proje/son", type: "2", link: "oku.txt" }]));
    await page.getByTestId("file-input").setInputFiles(file("proje.tgz", tgz));
    await page.getByLabel("En yüksek (daha yavaş)").check();
    await page.getByTestId("cv-run").click();
    await expect(page.getByRole("heading", { name: "ZIP dosyanız hazır" })).toBeFocused();
    await expect(page.getByTestId("cv-skipped")).toContainText("proje/son — tarayıcıların oluşturamadığı bir bağlantı veya aygıt");
    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("proje.zip");
    const files = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(files)).toEqual(["proje/oku.txt"]);
    expect(strFromU8(files["proje/oku.txt"]!)).toBe("merhaba");
  });

  test("a TAR dropped on the home page is offered to TAR to ZIP", async ({ page }) => {
    await page.goto("/en/");
    await page.getByTestId("file-input").setInputFiles(file("backup.tar", tar([{ name: "a.txt", data: "a" }])));
    await page.getByRole("button", { name: /TAR to ZIP/ }).click();
    await expect(page).toHaveURL(/\/en\/tools\/tar-to-zip\/$/);
    await expect(page.getByTestId("cv-file")).toContainText("backup.tar");
  });
});

test.describe("Detect file type", () => {
  test("identifies files by content and fixes a wrong extension, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/detect-file-type/");
    const docx = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8("<w/>") });
    await page.getByTestId("file-input").setInputFiles([file("photo.jpg", PNG), file("report.docx", docx), file("README", "Just some notes.\n"), file("blob.bin", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))]);
    const items = page.getByTestId("ft-item");
    await expect(items).toHaveCount(4);
    await expect(items.nth(0)).toHaveAttribute("data-format", "png");
    await expect(items.nth(0)).toHaveAttribute("data-match", "mismatch");
    await expect(items.nth(0)).toContainText("PNG image");
    await expect(items.nth(0)).toContainText("89 50 4e 47");
    await expect(items.nth(1)).toHaveAttribute("data-format", "docx");
    await expect(items.nth(1)).toHaveAttribute("data-match", "match");
    await expect(items.nth(2)).toHaveAttribute("data-format", "text");
    await expect(items.nth(2)).toHaveAttribute("data-match", "none");
    await expect(items.nth(3)).toHaveAttribute("data-match", "unknown");
    await expect(page.getByTestId("ft-verdict")).toHaveText("1 file has an extension that doesn't match its content.");
    const download = page.waitForEvent("download");
    await items.nth(0).getByTestId("ft-rename").click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe("photo.png");
    expect(new Uint8Array(await readFile(await saved.path()))).toEqual(PNG);
    await expect(page.getByTestId("ft-csv")).toContainText("photo.jpg,PNG image,image/png,png,mismatch");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("names formats in Russian", async ({ page }) => {
    await page.goto("/ru/tools/detect-file-type/");
    await page.getByTestId("file-input").setInputFiles(file("doc.pdf", "%PDF-1.7\n%âãÏÓ\n"));
    await expect(page.getByTestId("ft-item")).toContainText("Документ PDF");
    await expect(page.getByTestId("ft-verdict")).toHaveText("Несоответствий расширений не найдено.");
  });
});
