import { readFile } from "node:fs/promises";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const file = (name: string, data: Uint8Array | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(typeof data === "string" ? strToU8(data) : data) });
/** 5,000 bytes that differ from part to part, so a wrong order would show. */
const DATA = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7 + (i >> 8)) & 255);

async function saved(page: Page, trigger: Locator): Promise<{ name: string; bytes: Uint8Array }> {
  const [download] = await Promise.all([page.waitForEvent("download"), trigger.click()]);
  return { name: download.suggestedFilename(), bytes: new Uint8Array(await readFile(await download.path())) };
}

test.describe("Split and join files", () => {
  test("splits a file into numbered parts, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/split-binary-file/");
    await page.getByTestId("file-input").setInputFiles(file("data.bin", DATA));
    await page.getByTestId("sp-size").fill("2");
    await page.getByTestId("sp-unit").selectOption("KB");
    await expect(page.getByTestId("sp-preview")).toHaveText("3 parts of up to 2 KB");
    await page.getByTestId("sp-run").click();
    await expect(page.getByRole("heading", { name: "3 parts ready" })).toBeVisible();
    await expect(page.getByTestId("sp-parts").locator("li")).toHaveText([/data\.bin\.001\s*2 KB/, /data\.bin\.002\s*2 KB/, /data\.bin\.003\s*904 B/]);
    const second = await saved(page, page.getByTestId("sp-part").nth(1));
    expect(second.name).toBe("data.bin.002");
    expect(second.bytes).toEqual(DATA.slice(2048, 4096));
    await expect(page.getByTestId("sp-cmd-unix")).toContainText("cat './data.bin'.??? > './data.bin'");
    await expect(page.getByTestId("sp-cmd-windows")).toContainText('copy /b "data.bin.*" "data.bin"');
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("explains plans that don't work", async ({ page }) => {
    await page.goto("/en/tools/split-binary-file/");
    await page.getByTestId("file-input").setInputFiles(file("data.bin", DATA));
    await page.getByLabel("Number of parts").first().check();
    await page.getByTestId("sp-count").fill("1");
    await expect(page.getByTestId("sp-error")).toHaveText("The file fits in one part: choose smaller parts or more of them.");
    await expect(page.getByTestId("sp-run")).toBeDisabled();
    await page.getByTestId("sp-count").fill("2");
    await expect(page.getByTestId("sp-preview")).toHaveText("2 parts of up to 2.4 KB");
  });

  test("joins parts by number, not by the order they were added", async ({ page }) => {
    await page.goto("/en/tools/join-binary-file-chunks/");
    await page.getByTestId("file-input").setInputFiles([file("data.bin.003", DATA.slice(4096)), file("data.bin.001", DATA.slice(0, 2048)), file("data.bin.002", DATA.slice(2048, 4096))]);
    await expect(page.getByTestId("jn-list").locator("li")).toHaveText([/1\.\s*data\.bin\.001/, /2\.\s*data\.bin\.002/, /3\.\s*data\.bin\.003/]);
    await expect(page.getByTestId("jn-warnings")).toHaveCount(0);
    await expect(page.getByTestId("jn-name")).toHaveValue("data.bin");
    await page.getByTestId("jn-run").click();
    await expect(page.getByRole("heading", { name: "Your file is ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "joined.bin");
    expect(name).toBe("data.bin");
    expect(new Uint8Array(await readFile(path))).toEqual(DATA);
  });

  test("warns about missing parts, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/join-binary-file-chunks/");
    await page.getByTestId("file-input").setInputFiles([file("video.mp4.001", "a"), file("video.mp4.004", "d")]);
    await expect(page.getByTestId("jn-warnings")).toContainText("Eksik parçalar var gibi görünüyor: 2, 3.");
    await page.getByRole("button", { name: "video.mp4.004 dosyasını yukarı taşı" }).click();
    await expect(page.getByTestId("jn-list").locator("li").first()).toContainText("video.mp4.004");
  });
});

test.describe("Bulk rename files", () => {
  test("renames with find and replace and numbering, and zips the copies, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/bulk-rename-files/");
    await page.getByTestId("file-input").setInputFiles([file("IMG_10.JPG", "c"), file("IMG_2.JPG", "b"), file("IMG_1.JPG", "a")]);
    await page.getByTestId("rn-find").fill("img_");
    await page.getByTestId("rn-replace").fill("");
    await page.getByTestId("rn-number").check();
    await page.getByTestId("rn-position").selectOption("replace");
    await page.getByTestId("rn-digits").fill("2");
    await page.getByTestId("rn-prefix").fill("Trip ");
    await page.getByTestId("rn-ext").selectOption("lower");
    await expect(page.getByTestId("rn-new")).toHaveText(["Trip 01.jpg", "Trip 02.jpg", "Trip 03.jpg"]);
    await expect(page.getByTestId("rn-count")).toHaveText("3 files will be renamed.");
    await expect(page.getByTestId("rn-csv")).toContainText("IMG_1.JPG,Trip 01.jpg");
    const zip = await saved(page, page.getByTestId("rn-zip"));
    expect(zip.name).toBe("renamed-files.zip");
    const files = unzipSync(zip.bytes);
    expect(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)]))).toEqual({ "Trip 01.jpg": "a", "Trip 02.jpg": "b", "Trip 03.jpg": "c" });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reports an invalid regular expression and keeps duplicate names apart, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/bulk-rename-files/");
    await page.getByTestId("file-input").setInputFiles([file("a-1.txt", "1"), file("a-2.txt", "2")]);
    await page.getByTestId("rn-regex").check();
    await page.getByTestId("rn-find").fill("(");
    await expect(page.getByTestId("rn-error")).toContainText("Недопустимое регулярное выражение");
    await expect(page.getByTestId("rn-zip")).toHaveCount(0);
    await page.getByTestId("rn-find").fill("-\\d");
    await expect(page.getByTestId("rn-new")).toHaveText(["a.txt", "a (2).txt"]);
    await expect(page.getByTestId("rn-count")).toHaveText("Будут переименованы 2 файла.");
  });
});
