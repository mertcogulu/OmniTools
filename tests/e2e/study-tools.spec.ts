import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Study and productivity tools", () => {
  test("citation formatters in three styles, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/citation-formatter-apa/");
    const out = page.getByTestId("cite-output");
    await expect(out).toHaveText("Kahneman, D. (2011). Thinking, fast and slow. Farrar, Straus and Giroux.");
    await expect(out.locator("i")).toHaveText("Thinking, fast and slow");
    await page.getByTestId("cite-type").selectOption("article");
    await expect(out).toHaveText("Watson, J. D., & Crick, F. (1953). Molecular structure of nucleic acids. Nature, 171(4356), 737–738. https://doi.org/10.1038/171737a0");
    await expect(out.locator("i")).toHaveText(["Nature", "171"]);
    await page.getByTestId("cite-authors").fill("Ada Lovelace");
    await expect(out).toContainText("Lovelace, A. (1953).");
    await page.getByTestId("cite-title").fill("");
    await expect(page.getByText("Enter at least a title.")).toBeVisible();

    await page.goto("/en/tools/citation-formatter-mla/");
    await expect(page.getByTestId("cite-output")).toHaveText("Kahneman, Daniel. Thinking, fast and slow. Farrar, Straus and Giroux, 2011.");
    await page.getByTestId("cite-type").selectOption("website");
    await page.getByTestId("cite-accessed").fill("2024-03-05");
    await expect(page.getByTestId("cite-output")).toHaveText("World Health Organization. “Malaria.” WHO, 4 Dec. 2023, www.who.int/news-room/fact-sheets/detail/malaria. Accessed 5 Mar. 2024.");

    await page.goto("/en/tools/citation-formatter-chicago/");
    await expect(page.getByTestId("cite-output")).toHaveText("Kahneman, Daniel. Thinking, fast and slow. New York: Farrar, Straus and Giroux, 2011.");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("bibliography sorter and meeting agenda", async ({ page }) => {
    await page.goto("/en/tools/bibliography-sorter/");
    await expect(page.getByTestId("bib-count")).toHaveText("5 entries · 1 duplicate removed");
    await expect(page.getByTestId("bib-output")).toHaveValue(/^Adams, D\..*\nBaker, M\..*\nÇelik, A\..*\nThe Royal Society\..*\nZola, É\./);
    await page.getByTestId("bib-numbering").selectOption("brackets");
    await expect(page.getByTestId("bib-output")).toHaveValue(/^\[1\] Adams/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("bib-download").click()]);
    expect(download.suggestedFilename()).toBe("bibliography.txt");

    await page.goto("/en/tools/meeting-agenda-maker/");
    await expect(page.getByTestId("ag-total")).toHaveText("35 minutes, 09:30–10:05");
    await page.getByTestId("ag-add").click();
    await page.getByTestId("ag-topic-3").fill("Q&A");
    await page.getByTestId("ag-owner-3").fill("Grace");
    await expect(page.getByTestId("ag-total")).toHaveText("45 minutes, 09:30–10:15");
    await page.getByRole("button", { name: "Move item 4 up" }).click();
    await expect(page.getByTestId("ag-schedule").locator("li").nth(2)).toContainText("09:55–10:05Q&A · Grace");
    await expect(page.getByTestId("ag-markdown")).toContainText("3. **09:55–10:05** Q&A — Grace (10 min)");
    await page.getByTestId("ag-min-0").fill("x");
    await expect(page.getByText("Enter whole minutes from 0 to 600 for every item.")).toBeVisible();
  });

  test("decision matrix, in Turkish too", async ({ page }) => {
    await page.goto("/en/tools/decision-matrix/");
    await expect(page.getByTestId("dm-total-0")).toHaveText("45");
    await expect(page.getByTestId("dm-total-1")).toHaveText("47");
    await expect(page.getByTestId("dm-ranking").locator("li").first()).toContainText("Option B");
    await page.getByTestId("dm-weight-2").fill("5");
    await expect(page.getByTestId("dm-ranking").locator("li").first()).toContainText("Option A");
    await page.getByTestId("dm-score-0-0").fill("11");
    await expect(page.getByText("scores from 0 to 10")).toBeVisible();
    await page.getByTestId("dm-score-0-0").fill("8");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("dm-download").click()]);
    expect(download.suggestedFilename()).toBe("decision-matrix.csv");

    await page.goto("/tr/tools/decision-matrix/");
    await expect(page.getByTestId("dm-ranking").locator("li").first()).toContainText("B seçeneği");
  });
});
