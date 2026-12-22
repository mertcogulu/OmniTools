import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, fixture, recordRequests } from "./helpers";

const TOOL = "/en/tools/extract-zip/";

test.describe("Extract ZIP", () => {
  test("lists contents safely and extracts single files without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("archive.zip"));
    await expect(page.getByTestId("archive-name")).toHaveText("archive.zip");
    // report, Türkçe not, escape, secret; macOS metadata hidden.
    await expect(page.getByTestId("archive-summary")).toContainText("4 files");
    await expect(page.getByTestId("archive-summary")).toContainText("1 macOS system files hidden");
    const list = page.getByTestId("entry-list");
    await expect(list).toContainText("Notes/empty/");
    await expect(list).toContainText("Türkçe not.txt");
    await expect(list).not.toContainText("..");
    await expect(page.getByTestId("zip-entry").filter({ hasText: "secret.txt" })).toContainText("password-protected");
    await expect(page.getByRole("button", { name: "Download secret.txt" })).toHaveCount(0);

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download Notes/Türkçe not.txt" }).click()]);
    expect(download.suggestedFilename()).toBe("Türkçe not.txt");
    expect(await readFile(await download.path(), "utf8")).toBe("Merhaba dünya");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("saves everything into a chosen folder", async ({ page }) => {
    // Stand-in for the browser's folder picker: an in-memory folder.
    await page.addInitScript(() => {
      const saved: Record<string, string> = {};
      (window as unknown as { __saved: typeof saved }).__saved = saved;
      const dir = (prefix: string): unknown => ({
        name: prefix.split("/").filter(Boolean).pop() ?? "Downloads",
        getDirectoryHandle: async (n: string) => dir(`${prefix}${n}/`),
        getFileHandle: async (n: string) => ({
          createWritable: async () => ({
            write: async (b: Blob) => void (saved[prefix + n] = await b.text()),
            close: async () => {},
          }),
        }),
      });
      (window as unknown as { showDirectoryPicker: () => Promise<unknown> }).showDirectoryPicker = async () => dir("");
    });
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("archive.zip"));
    await page.getByRole("button", { name: "Save all to a folder…" }).click();
    await expect(page.getByTestId("saved-note")).toHaveText("Saved 3 files to “Downloads”.");
    const saved = await page.evaluate(() => (window as unknown as { __saved: Record<string, string> }).__saved);
    expect(Object.keys(saved).sort()).toEqual(["Notes/Türkçe not.txt", "escape.txt", "report.txt"]);
    expect(saved["report.txt"]).toBe("Quarterly report\n".repeat(50));
  });

  test("refuses files that aren't ZIP archives", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.locator("main").getByRole("alert")).toContainText("isn't a ZIP");
  });
});
