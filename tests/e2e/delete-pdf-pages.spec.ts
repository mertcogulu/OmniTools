import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, loadIntoPageTool, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/delete-pdf-pages/";

test.describe("Delete PDF pages", () => {
  test("removes the selected pages and keeps the rest, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);

    // Every page selected: deleting is blocked with an explanation.
    await page.getByRole("button", { name: "Select all" }).click();
    await expect(page.getByText("At least one page must remain.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Delete pages/ })).toBeDisabled();

    await page.getByLabel("Pages", { exact: true }).fill("2-8");
    await expect(page.getByTestId("selection-count")).toHaveText("7 of 10 selected");
    await page.getByRole("button", { name: "Delete pages (7)" }).click();
    await expect(page.getByRole("heading", { name: "Your PDF without the removed pages is ready" })).toBeFocused();
    await expect(page.getByTestId("result-summary")).toContainText("3 pages");

    const { path } = await downloadResult(page, "deleted.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["D-1", "D-9", "D-10"]);

    // Back to editing keeps the selection for another try.
    await page.getByRole("button", { name: "Back to editing" }).click();
    await expect(page.getByTestId("selection-count")).toHaveText("7 of 10 selected");

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });
});
