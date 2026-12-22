import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

const TOOL = "/en/tools/create-zip/";

test.describe("Create ZIP", () => {
  test("packs files and a folder, keeping paths, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("folder-input").setInputFiles(fixture("folder"));
    await expect(page.getByTestId("zip-item")).toHaveCount(2);
    await expect(page.getByTestId("file-list")).toContainText("folder/Sub/b.txt");
    // The archive is named after the folder until the user types a name.
    await expect(page.getByLabel("File name")).toHaveValue("folder");
    await page.getByTestId("file-input").setInputFiles([fixture("photo-landscape.jpg"), fixture("b-3-pages.pdf")]);
    await expect(page.getByTestId("zip-item")).toHaveCount(4);
    await expect(page.getByLabel("File name")).toHaveValue("archive");
    await page.getByLabel("File name").fill("My files");
    await page.getByLabel("Maximum (slower)").check();
    await page.getByRole("button", { name: "Create ZIP" }).click();

    await expect(page.getByRole("heading", { name: "Your ZIP is ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.zip");
    expect(name).toBe("My files.zip");
    const entries = unzipSync(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["b-3-pages.pdf", "folder/Sub/b.txt", "folder/a.txt", "photo-landscape.jpg"]);
    expect(strFromU8(entries["folder/Sub/b.txt"])).toBe("beta ".repeat(100));
    expect(Buffer.from(entries["photo-landscape.jpg"]).equals(await readFile(fixture("photo-landscape.jpg")))).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("is offered for any file dropped on the home page", async ({ page }) => {
    await page.goto("/en/");
    await page.getByTestId("file-input").setInputFiles(fixture("folder/a.txt"));
    await page.getByRole("button", { name: /Create ZIP/ }).click();
    await expect(page).toHaveURL(/\/en\/tools\/create-zip\/$/);
    await expect(page.getByTestId("zip-item")).toHaveCount(1);
    await expect(page.getByLabel("File name")).toHaveValue("a");
  });
});
