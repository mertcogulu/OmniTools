import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, loadIntoPageTool, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/extract-pdf-pages/";

test.describe("Extract PDF pages", () => {
  test("extracts clicked and typed pages into a valid PDF and uploads nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await loadIntoPageTool(page, TOOL, "d-10-pages.pdf", 10);
    const action = page.getByRole("button", { name: /^Extract pages/ });
    await expect(action).toBeDisabled();

    // Clicking pages updates the typed selection…
    await page.getByRole("button", { name: "Page 5", exact: true }).click();
    await page.getByRole("button", { name: "Page 2", exact: true }).click();
    await expect(page.getByRole("button", { name: "Page 2", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Pages", { exact: true })).toHaveValue("2, 5");
    await expect(page.getByTestId("selection-count")).toHaveText("2 of 10 selected");

    // …and typing ranges updates the clicked selection.
    await page.getByLabel("Pages", { exact: true }).fill("2, 5, 9-");
    await expect(page.getByTestId("selection-count")).toHaveText("4 of 10 selected");
    await expect(page.getByRole("button", { name: "Page 10", exact: true })).toHaveAttribute("aria-pressed", "true");

    await action.click();
    await expect(page.getByRole("heading", { name: "Your new PDF is ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "extracted.pdf");
    expect(name).toBe("d-10-pages-extracted.pdf");
    expect((await readPdf(path)).pageTexts).toEqual(["D-2", "D-5", "D-9", "D-10"]);

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("explains files it can't use and accepts another file", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await expect(page.locator("main").getByRole("alert")).toContainText("password-protected");
    await page.getByTestId("file-input").setInputFiles(fixture("image-named-as.pdf"));
    await expect(page.locator("main").getByRole("alert")).toContainText("isn't a PDF");
    await page.getByTestId("file-input").setInputFiles(fixture("b-3-pages.pdf"));
    await expect(page.getByTestId("page")).toHaveCount(3);
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  });
});
