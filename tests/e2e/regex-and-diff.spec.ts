import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Regex tester", () => {
  test("matches, groups, replacement and errors", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/regex-tester/");
    await expect(page.getByTestId("regex-count")).toHaveText("2 matches");
    await expect(page.getByTestId("regex-row")).toHaveCount(2);
    await expect(page.getByTestId("regex-row").first()).toContainText("anna@example.com");
    await expect(page.getByTestId("regex-row").first()).toContainText("example");
    await expect(page.getByTestId("regex-highlight").locator("mark")).toHaveText(["anna@example.com", "ben@test.com"]);

    await page.getByTestId("regex-use-replace").check();
    await expect(page.getByTestId("regex-replaced")).toHaveText("Write to example: anna or test: ben.");

    await page.getByTestId("regex-flag-g").uncheck();
    await expect(page.getByTestId("regex-count")).toHaveText("1 match");

    await page.getByTestId("regex-pattern").fill("(unclosed");
    await expect(page.getByTestId("regex-error")).toContainText("Invalid pattern");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("stops a catastrophic pattern and keeps working", async ({ page }) => {
    await page.goto("/en/tools/regex-tester/");
    await page.getByTestId("regex-text").fill("a".repeat(40) + "!");
    await page.getByTestId("regex-pattern").fill("^(a+)+$");
    await expect(page.getByTestId("regex-timeout")).toBeVisible({ timeout: 8000 });
    // The page is still responsive and a new pattern runs in a fresh worker.
    await page.getByTestId("regex-pattern").fill("a{3}");
    await expect(page.getByTestId("regex-count")).toHaveText("13 matches");
  });

  test("Russian plural forms", async ({ page }) => {
    await page.goto("/ru/tools/regex-tester/");
    await page.getByTestId("regex-pattern").fill("\\w");
    await page.getByTestId("regex-text").fill("abcde");
    await expect(page.getByTestId("regex-count")).toHaveText("5 совпадений");
  });
});

test.describe("Text and code diff", () => {
  test("text diff: inline words, options and identical texts", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/text-diff/");
    await expect(page.getByText("Paste or open two texts to compare them.")).toBeVisible();
    await page.getByTestId("diff-a").fill("The quick brown fox\njumps over\nthe dog");
    await page.getByTestId("diff-b").fill("The slow brown fox\njumps over\nthe dog\nand runs");
    await expect(page.getByTestId("diff-summary")).toHaveText("2 lines added, 1 line removed");
    await expect(page.getByTestId("diff-del").locator("del")).toHaveText("quick");
    await expect(page.getByTestId("diff-ins").first().locator("ins")).toHaveText("slow");

    await page.getByTestId("diff-b").fill("THE QUICK BROWN FOX  \njumps over\nthe dog");
    await page.getByTestId("diff-ignore-case").check();
    await page.getByTestId("diff-whitespace").selectOption("trailing");
    await expect(page.getByTestId("diff-summary")).toHaveText("No differences");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("code diff: side by side, folding and a patch that matches", async ({ page }) => {
    await page.goto("/en/tools/code-diff/");
    const before = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const after = before.slice();
    after[14] = "line 15 changed";
    await page.getByTestId("diff-a").fill(before.join("\n") + "\n");
    await page.getByTestId("diff-b").fill(after.join("\n") + "\n");
    await expect(page.getByTestId("diff-summary")).toHaveText("1 line added, 1 line removed");
    await expect(page.getByTestId("diff-split-change")).toHaveCount(1);
    await expect(page.getByText("11 unchanged lines")).toBeVisible();
    await expect(page.getByText("12 unchanged lines")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByTestId("diff-download").click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("code-diff.diff");
    const patch = await readFile((await file.path())!, "utf8");
    expect(patch).toBe("--- original\n+++ changed\n@@ -12,7 +12,7 @@\n line 12\n line 13\n line 14\n-line 15\n+line 15 changed\n line 16\n line 17\n line 18\n");
  });
});
