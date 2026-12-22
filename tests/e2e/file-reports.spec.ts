import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, fixture, recordRequests } from "./helpers";

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const md5 = (s: string | Buffer) => createHash("md5").update(s).digest("hex");
const file = (name: string, text: string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(text) });

test.describe("file checksum tools", () => {
  test("checksum list for a folder, in both styles, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/file-sha-256-checksum/");
    await page.getByTestId("folder-input").setInputFiles(fixture("folder"));
    await expect(page.getByTestId("fr-summary")).toContainText("2 files");
    await page.getByTestId("fr-run").click();
    const a = await readFile(fixture("folder/a.txt"));
    const b = await readFile(fixture("folder/Sub/b.txt"));
    await expect(page.getByTestId("fr-sums")).toHaveValue(`${sha(a)}  folder/a.txt\n${sha(b)}  folder/Sub/b.txt\n`);
    await page.getByTestId("fr-style").selectOption("bsd");
    await expect(page.getByTestId("fr-sums")).toHaveValue(new RegExp(`^SHA256 \\(folder/a.txt\\) = ${sha(a)}\\n`));
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("SHA256SUMS.txt");
    // Changing the algorithm asks for a new calculation.
    await page.getByTestId("fr-algorithm").selectOption("MD5");
    await expect(page.getByTestId("fr-sums")).toHaveCount(0);
    await page.getByTestId("fr-run").click();
    await expect(page.getByTestId("fr-sums")).toHaveValue(new RegExp(`MD5 \\(folder/a.txt\\) = ${md5(a)}`));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("verifies a single hash and a checksum list", async ({ page }) => {
    await page.goto("/en/tools/verify-file-checksum/");
    await page.getByTestId("fr-expected").fill(sha("hello").toUpperCase());
    await expect(page.getByTestId("fr-parsed")).toHaveText("1 checksum found (SHA-256)");
    await page.getByTestId("file-input").setInputFiles(file("download.iso", "hello"));
    await page.getByTestId("fr-run").click();
    await expect(page.getByTestId("fr-verdict")).toHaveText("The file matches.");

    await page.getByTestId("fr-expected").fill(`${sha("hello")}  download.iso\n${md5("other")} *b.bin\n${sha("x")}  gone.txt\nnonsense`);
    await expect(page.getByTestId("fr-parsed")).toHaveText("3 checksums found (SHA-256, MD5) · 1 line not understood");
    await page.getByTestId("file-input").setInputFiles([file("b.bin", "changed"), file("extra.txt", "?")]);
    await page.getByTestId("fr-run").click();
    await expect(page.getByTestId("fr-verdict")).toHaveText("1 file does NOT match.");
    const rows = page.getByTestId("fr-results").locator("li");
    await expect(rows.nth(0)).toHaveAttribute("data-state", "ok");
    await expect(rows.nth(1)).toHaveAttribute("data-state", "bad");
    await expect(rows.nth(1)).toContainText(md5("changed"));
    await expect(rows.nth(2)).toHaveAttribute("data-state", "missing");
    await expect(page.getByText("Not in the list: extra.txt")).toBeVisible();
  });

  test("opens a checksum file in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/verify-file-checksum/");
    await page.getByTestId("fr-list-file").setInputFiles({ name: "SHA256SUMS", mimeType: "text/plain", buffer: Buffer.from(`SHA256 (a.txt) = ${sha("abc")}\n`) });
    await expect(page.getByTestId("fr-expected")).toHaveValue(`SHA256 (a.txt) = ${sha("abc")}\n`);
    await page.getByTestId("file-input").setInputFiles(file("a.txt", "abc"));
    await page.getByTestId("fr-run").click();
    await expect(page.getByTestId("fr-verdict")).toHaveText("Dosya eşleşiyor.");
  });
});

test.describe("duplicates and sizes", () => {
  test("finds duplicates by content across folders", async ({ page }, info) => {
    const root = info.outputPath("dups");
    await mkdir(join(root, "Photos", "copy"), { recursive: true });
    await writeFile(join(root, "Photos", "a.jpg"), "same picture bytes");
    await writeFile(join(root, "Photos", "copy", "a (1).jpg"), "same picture bytes");
    await writeFile(join(root, "Photos", "b.jpg"), "same size but diff!");
    await writeFile(join(root, "Photos", "c.txt"), "unique");
    await page.goto("/en/tools/find-duplicate-files/");
    await page.getByTestId("folder-input").setInputFiles(root);
    await page.getByTestId("fr-run").click();
    await expect(page.getByTestId("fr-dup-summary")).toHaveText("1 group of duplicates, 18 B could be freed");
    await expect(page.getByTestId("fr-groups")).toContainText("dups/Photos/a.jpg");
    await expect(page.getByTestId("fr-groups")).toContainText("dups/Photos/copy/a (1).jpg");
    await expect(page.getByTestId("fr-groups")).not.toContainText("b.jpg");
    await expect(page.getByTestId("fr-dup-report")).toHaveValue(new RegExp(sha("same picture bytes")));
  });

  test("reports no duplicates", async ({ page }) => {
    await page.goto("/ru/tools/find-duplicate-files/");
    await page.getByTestId("file-input").setInputFiles([file("a", "1"), file("b", "22")]);
    await page.getByTestId("fr-run").click();
    await expect(page.getByTestId("fr-dup-summary")).toHaveText("Дубликатов нет: все файлы уникальны.");
  });

  test("breaks a folder down by type and subfolder", async ({ page }, info) => {
    const root = info.outputPath("Project");
    await mkdir(join(root, "img"), { recursive: true });
    await mkdir(join(root, "docs"), { recursive: true });
    await writeFile(join(root, "img", "a.PNG"), Buffer.alloc(3000));
    await writeFile(join(root, "img", "b.png"), Buffer.alloc(1000));
    await writeFile(join(root, "docs", "r.pdf"), Buffer.alloc(500));
    await writeFile(join(root, "README"), "");
    await page.goto("/en/tools/file-size-analyzer/");
    await page.getByTestId("folder-input").setInputFiles(root);
    await expect(page.getByTestId("fr-size-total")).toHaveText("4 files · 4.4 KB · 1 empty file");
    const types = page.getByTestId("fr-by-type").locator("tbody tr");
    await expect(types.nth(0)).toContainText("png");
    await expect(types.nth(0)).toContainText("88.9%");
    await expect(types.nth(2)).toContainText("(no extension)");
    await expect(page.getByTestId("fr-by-folder").locator("tbody tr").first()).toContainText("Project/img");
    await expect(page.getByTestId("fr-largest").locator("li").first()).toContainText("Project/img/a.PNG");
    await expect(page.getByTestId("fr-size-csv")).toHaveValue(/^path,bytes,extension\nProject\/img\/a\.PNG,3000,png\n/);
  });
});
