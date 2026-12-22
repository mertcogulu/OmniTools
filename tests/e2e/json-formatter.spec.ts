import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const TOOL = "/en/tools/json-formatter/";

test.describe("JSON formatter", () => {
  test("formats exactly, sorts, minifies and downloads, without sending the data", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("json-input").fill('{"b": 12345678901234567890, "a": [1.50, "é"], "b": 2}');
    await page.getByRole("button", { name: "Format" }).click();
    await expect(page.getByTestId("json-valid")).toBeVisible();
    await expect(page.getByTestId("json-output")).toHaveValue('{\n  "b": 12345678901234567890,\n  "a": [\n    1.50,\n    "é"\n  ],\n  "b": 2\n}');
    await expect(page.getByTestId("json-duplicates")).toContainText("“b”");

    await page.getByLabel("Sort keys A–Z").check();
    await page.getByLabel("Minify").check();
    await expect(page.getByTestId("json-output")).toHaveValue('{"a":[1.50,"é"],"b":12345678901234567890,"b":2}');
    const { path, name } = await downloadResult(page, "out.json");
    expect(name).toBe("formatted.json");
    expect(await readFile(path, "utf8")).toBe('{"a":[1.50,"é"],"b":12345678901234567890,"b":2}');
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("shows where an error is and selects it", async ({ page }) => {
    await page.goto(TOOL);
    const input = page.getByTestId("json-input");
    await input.fill('{\n  "name": "Tulyra",\n  "tools": 20,\n}');
    await page.getByRole("button", { name: "Format" }).click();
    await expect(page.getByTestId("json-error")).toContainText("Line 4, column 1:");
    await expect(page.getByTestId("json-error")).toContainText("“}” isn't allowed here");
    await page.getByRole("button", { name: "Show in the text" }).click();
    await expect(input).toBeFocused();
    expect(await input.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("}");
  });
});
