import { readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

const firstCells = async (page: import("@playwright/test").Page) =>
  (await page.getByTestId("csv-output").inputValue())
    .trim()
    .split("\n")
    .map((l) => l.split(",")[0]);

test.describe("CSV table tools", () => {
  test("column selector: remove, reorder, add back, file and download without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/csv-column-selector/");
    await page.getByTestId("col-remove-1").click();
    await page.getByTestId("col-remove-2").click();
    await expect(page.getByTestId("csv-output")).toHaveValue(/^name,email\nAda Lovelace,ada@example.com\n/);
    await page.getByRole("button", { name: "Move email up" }).click();
    await expect(page.getByTestId("csv-output")).toHaveValue(/^email,name\nada@example.com,Ada Lovelace\n/);
    await page.getByTestId("col-add-2").click();
    await expect(page.getByTestId("csv-output")).toHaveValue(/^email,name,score\n/);

    const path = join(tmpdir(), "people-tulyra-cols.csv");
    await writeFile(path, "a;b;c\n1;2;3\n");
    await page.getByTestId("text-file-input").setInputFiles(path);
    await page.getByTestId("col-remove-1").click();
    await expect(page.getByTestId("csv-output")).toHaveValue("a;c\n1;3\n");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("csv-download").click()]);
    expect(download.suggestedFilename()).toBe("people-tulyra-cols.csv");
    expect(await readFile((await download.path())!, "utf8")).toBe("﻿a;c\n1;3\n");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("row filter: text, numbers, regex errors", async ({ page }) => {
    await page.goto("/en/tools/csv-row-filter/");
    await expect(page.getByTestId("csv-summary")).toContainText("5 rows in, 2 rows out · 3 rows removed");
    await page.getByTestId("filter-column").selectOption({ label: "score" });
    await page.getByTestId("filter-op").selectOption("gt");
    await page.getByTestId("filter-value").fill("90");
    expect(await firstCells(page)).toEqual(["name", "Ada Lovelace", "Grace Hopper", "Ada Lovelace"]);
    await page.getByTestId("filter-op").selectOption("regex");
    await page.getByTestId("filter-value").fill("(");
    await expect(page.getByTestId("csv-error")).toHaveText("This regular expression is not valid.");
  });

  test("deduplicator and sorter", async ({ page }) => {
    await page.goto("/en/tools/csv-deduplicator/");
    await expect(page.getByTestId("csv-summary")).toContainText("1 row removed");
    expect(await firstCells(page)).toEqual(["name", "Ada Lovelace", "Alan Turing", "Grace Hopper", "Katherine Johnson"]);
    await page.getByTestId("csv-input").fill("email,n\nA@x.com,1\na@x.com,2\nb@x.com,3\n");
    await page.getByTestId("dedupe-col-0").check();
    await page.getByTestId("dedupe-keep").selectOption("last");
    await expect(page.getByTestId("csv-output")).toHaveValue("email,n\na@x.com,2\nb@x.com,3\n");

    await page.goto("/en/tools/csv-sorter/");
    expect(await firstCells(page)).toEqual(["name", "Grace Hopper", "Ada Lovelace", "Ada Lovelace", "Katherine Johnson", "Alan Turing"]);
    await page.getByTestId("csv-input").fill("item;qty\nitem 10;2\nItem 2;10\nitem 1;\n");
    await page.getByTestId("sort-column-0").selectOption({ label: "item" });
    await page.getByTestId("sort-order-0").selectOption("asc");
    await expect(page.getByTestId("csv-output")).toHaveValue("item;qty\nitem 1;\nItem 2;10\nitem 10;2\n");
    await page.getByTestId("sort-column-0").selectOption({ label: "qty" });
    await expect(page.getByTestId("csv-output")).toHaveValue("item;qty\nitem 10;2\nItem 2;10\nitem 1;\n");
  });

  test("transpose, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/csv-transpose/");
    await page.getByTestId("csv-input").fill("a,b,c\n1,2\n");
    await expect(page.getByTestId("csv-output")).toHaveValue("a,1\nb,2\nc,\n");
    await expect(page.getByTestId("csv-summary")).toContainText("Giriş 2 satır, çıkış 3 satır");
  });
});
