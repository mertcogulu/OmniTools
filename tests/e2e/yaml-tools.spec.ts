import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("YAML tools", () => {
  test("formats the example with comments kept, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/yaml-formatter/");
    const out = page.getByTestId("yaml-output");
    await expect(out).toHaveValue(/^# Service settings\nservice:\n {2}name: tulyra-demo\n/);
    await expect(out).toHaveValue(/ {2}country: NO # Norway: YAML 1\.1 readers see false\n {2}tags: \[web, api\]\n/);
    await expect(out).toHaveValue(/production:\n {2}<<: \*defaults\n {2}timeout: 60s\nmotd: \|\n {2}Welcome!\n/);
    await expect(page.getByTestId("yaml-warnings")).toContainText("Line 6: NO is text in YAML 1.2");
    await page.getByTestId("yaml-indent").selectOption("4");
    await expect(out).toHaveValue(/\n {4}name: tulyra-demo\n/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("formatted.yaml");
    expect(await readFile((await download.path())!, "utf8")).toContain("    retries: 3\n");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("validates and points at the first error, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/yaml-validator/");
    await expect(page.getByTestId("yaml-valid")).toHaveText("Geçerli YAML");
    await expect(page.getByTestId("yaml-stats")).toContainText("1 belge · 4 eşleme · 1 liste · 23 değer");
    await page.getByTestId("text-input").fill("name: demo\nlist:\n  - a\n\t- b\n");
    await expect(page.getByTestId("yaml-error-text")).toHaveText("Satır 4, sütun 1: YAML'da girinti için sekme kullanılamaz; boşluk kullanın.");
    await page.getByTestId("text-input").fill("a: 1\nb: 2\na: 3\n");
    await expect(page.getByTestId("yaml-error-text")).toHaveText("Satır 3, sütun 1: “a” anahtarı aynı eşlemede iki kez geçiyor.");
  });

  test("converts YAML to JSON with merges resolved and big numbers exact", async ({ page }) => {
    await page.goto("/en/tools/yaml-to-json/");
    const out = page.getByTestId("yaml-output");
    await expect(out).toHaveValue(/"production": \{\n {4}"retries": 3,\n {4}"timeout": "60s"\n {2}\}/);
    await page.getByTestId("text-input").fill("id: 123456789012345678901234567890\n---\nsecond: doc\n");
    await expect(out).toHaveValue('[\n  {\n    "id": 123456789012345678901234567890\n  },\n  {\n    "second": "doc"\n  }\n]\n');
    await expect(page.getByTestId("yaml-docs")).toHaveText("2 documents: they are written as one JSON array.");
    await page.getByTestId("yaml-sort").check();
    await page.getByTestId("yaml-indent").selectOption("tab");
    await expect(out).toHaveValue(/^\[\n\t\{\n\t\t"id"/);
  });

  test("converts JSON to YAML, quoting what other readers would misread", async ({ page }) => {
    await page.goto("/en/tools/json-to-yaml/");
    const out = page.getByTestId("yaml-output");
    await expect(out).toHaveValue("name: tulyra-demo\nversion: '1.0'\nprivate: true\ncountry: 'NO'\nports:\n  - 80\n  - 443\nenv:\n  DEBUG: 'false'\n  TIMEOUT: 30\ndescription: |\n  Line one\n  Line two\n");
    await page.getByTestId("yaml-indent-seq").uncheck();
    await expect(out).toHaveValue(/ports:\n- 80\n- 443\n/);
    await page.getByTestId("text-input").fill('{"a": 1,}');
    await expect(page.getByTestId("yaml-error-text")).toHaveText("Line 1, column 9: unexpected character }.");
  });
});
