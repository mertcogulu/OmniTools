import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, loadIntoPageTool, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/reorder-pdf-pages/";

test.describe("Reorder PDF pages", () => {
  test("reorders with the accessible move buttons and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "b-3-pages.pdf", 3);
    const save = page.getByRole("button", { name: "Save new order" });
    await expect(save).toBeDisabled();

    await page.getByRole("button", { name: "Move page 3 earlier" }).click();
    // Focus stays on a usable control for the moved page.
    await expect(page.getByRole("button", { name: "Move page 3 earlier" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("page").first()).toHaveAttribute("data-page", "3");
    await expect(page.getByRole("status").first()).toHaveText("Page 3 moved to position 1 of 3.");

    await save.click();
    const { path, name } = await downloadResult(page, "reordered.pdf");
    expect(name).toBe("b-3-pages-reordered.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["B-3", "B-1", "B-2"]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reverses and resets the order", async ({ page }) => {
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);
    await page.getByRole("button", { name: "Reverse order" }).click();
    await expect(page.getByTestId("page").first()).toHaveAttribute("data-page", "10");
    await page.getByRole("button", { name: "Save new order" }).click();
    const { path } = await downloadResult(page, "reversed.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["D-10", "D-9", "D-8", "D-7", "D-6", "D-5", "D-4", "D-3", "D-2", "D-1"]);

    await page.getByRole("button", { name: "Back to editing" }).click();
    await page.getByRole("button", { name: "Reset" }).click();
    await expect(page.getByTestId("page").first()).toHaveAttribute("data-page", "1");
    await expect(page.getByRole("button", { name: "Save new order" })).toBeDisabled();
  });

  test("reorders by dragging a page", async ({ page, isMobile }) => {
    test.skip(isMobile, "Touch screens use the move buttons; HTML drag and drop is mouse-only.");
    await loadIntoPageTool(page, TOOL, "b-3-pages.pdf", 3);
    await page.locator('[data-page="1"]').dragTo(page.locator('[data-page="3"]'));
    await expect(page.getByTestId("page").last()).toHaveAttribute("data-page", "1");
  });
});
