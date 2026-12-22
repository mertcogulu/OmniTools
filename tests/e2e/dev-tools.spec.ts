import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

test.describe("Developer tools", () => {
  test("JSON validator reports validity and structure, without sending the data", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/json-validator/");
    await expect(page.getByText("Sort keys A–Z")).toHaveCount(0);
    await page.getByTestId("json-input").fill('{"a": [1, {"b": null}], "c": "x"}');
    await page.getByRole("button", { name: "Validate" }).click();
    await expect(page.getByTestId("json-valid")).toBeVisible();
    await expect(page.getByTestId("json-stats")).toHaveText("Object · 6 values · nesting depth 3");
    await expect(page.getByTestId("json-output")).toHaveCount(0);
    await page.getByTestId("json-input").fill('{"a": [1, 2,]}');
    await page.getByRole("button", { name: "Validate" }).click();
    await expect(page.getByTestId("json-error")).toContainText("Line 1, column 13:");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("JSON minifier removes whitespace and shows the size change", async ({ page }) => {
    await page.goto("/en/tools/json-minifier/");
    await page.getByTestId("json-input").fill('{\n  "big": 12345678901234567890,\n  "list": [ 1.0, 2 ]\n}');
    await page.getByRole("button", { name: "Minify" }).click();
    await expect(page.getByTestId("json-output")).toHaveValue('{"big":12345678901234567890,"list":[1.0,2]}');
    await expect(page.getByTestId("json-stats")).toContainText("55 B → 43 B");
    const { path, name } = await downloadResult(page, "min.json");
    expect(name).toBe("minified.json");
    expect(await readFile(path, "utf8")).toBe('{"big":12345678901234567890,"list":[1.0,2]}');
  });

  test("UUID generator makes valid v4 and ordered v7 UUIDs", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/uuid-generator/");
    const out = page.getByTestId("uuid-output");
    await expect(out).toHaveValue(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    await page.getByLabel("How many").fill("50");
    await page.getByLabel("Version 7 (time-ordered)").check();
    await expect.poll(async () => (await out.inputValue()).split("\n").length).toBe(50);
    const ids = (await out.inputValue()).split("\n");
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect([...ids].sort()).toEqual(ids);
    await page.getByLabel("Upper case").check();
    await page.getByLabel("With hyphens").uncheck();
    await expect(out).toHaveValue(/^[0-9A-F]{32}\n/);
    const before = await out.inputValue();
    await page.getByRole("button", { name: "Generate new" }).click();
    await expect(out).not.toHaveValue(before);
    const { path } = await downloadResult(page, "uuids.txt");
    expect((await readFile(path, "utf8")).trim().split("\n")).toHaveLength(50);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Unix timestamp converter converts both ways and in a chosen time zone", async ({ page }) => {
    await page.goto("/en/tools/unix-timestamp-converter/");
    const input = page.getByTestId("time-input");
    await input.fill("1700000000123");
    await expect(page.getByTestId("time-unit")).toHaveText("Read as: Milliseconds");
    await expect(page.getByTestId("time-iso")).toHaveText("2023-11-14T22:13:20.123Z");
    await expect(page.getByTestId("time-seconds")).toHaveText("1700000000.123");
    await page.getByLabel("Time zone", { exact: true }).selectOption("Europe/Istanbul");
    await expect(page.getByTestId("time-zoned")).toContainText("November 15, 2023");
    await expect(page.getByTestId("time-zoned")).toContainText("1:13:20");

    await input.fill("2024-02-29T10:30:00+03:00");
    await expect(page.getByTestId("time-seconds")).toHaveText("1709191800");
    await input.fill("yesterday");
    await expect(page.getByTestId("time-error")).toContainText("isn't a timestamp");
    await page.getByRole("button", { name: "Now" }).click();
    await expect(page.getByTestId("time-relative")).toHaveText(/now|second/);
  });

  test("generator page describes having no input", async ({ page }) => {
    await page.goto("/tr/tools/uuid-generator/");
    await expect(page.getByText("Yüklenecek bir şey yok: yalnızca ayarlar")).toBeVisible();
    await expect(page.getByText("Tek seferde en fazla 10.000")).toBeVisible();
  });
});
