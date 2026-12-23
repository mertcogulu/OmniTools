import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Grade calculators", () => {
  test("GPA: US letters, cumulative, errors and added rows", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/gpa-calculator/");
    await expect(page.getByTestId("gpa-scale")).toHaveValue("us");
    await page.getByTestId("gpa-grade-0").fill("A");
    await page.getByTestId("gpa-grade-1").fill("b-");
    await page.getByTestId("gpa-credits-2").fill("2");
    await page.getByTestId("gpa-grade-2").fill("C");
    // (3×4 + 3×2.7 + 2×2) / 8
    await expect(page.getByTestId("gpa-result")).toHaveText("3.01");
    await expect(page.getByTestId("gpa-details")).toContainText("8 credits");
    await page.getByTestId("gpa-prev").fill("3.5");
    await page.getByTestId("gpa-prev-credits").fill("30");
    await expect(page.getByTestId("gpa-details")).toContainText("cumulative 3.40 over 38 credits");
    await page.getByTestId("gpa-grade-2").fill("E");
    await expect(page.getByTestId("gpa-error")).toContainText("Course 3");
    await expect(page.getByTestId("gpa-result")).toHaveText("—");
    await page.getByTestId("gpa-grade-2").fill("C");
    await page.getByTestId("gpa-rows-add").click();
    await expect(page.getByTestId("gpa-grade-3")).toBeVisible();
    await page.getByRole("button", { name: "Remove course 4" }).click();
    await expect(page.getByTestId("gpa-grade-3")).toHaveCount(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("GPA in Turkish defaults to the AA–FF scale and uses decimal commas", async ({ page }) => {
    await page.goto("/tr/tools/gpa-calculator/");
    await expect(page.getByTestId("gpa-scale")).toHaveValue("tr");
    await page.getByTestId("gpa-grade-0").fill("AA");
    await page.getByTestId("gpa-grade-1").fill("CB");
    await page.getByTestId("gpa-grade-2").fill("BB");
    // (3×4 + 3×2.5 + 4×3) / 10
    await expect(page.getByTestId("gpa-result")).toHaveText("3,15");
  });

  test("weighted grade shows what is earned and what is still to come", async ({ page }) => {
    await page.goto("/en/tools/weighted-grade-calculator/");
    await expect(page.getByTestId("weighted-total")).toHaveText("Weights entered: 100%");
    await page.getByTestId("weighted-score-0").fill("90");
    await page.getByTestId("weighted-score-1").fill("70");
    await expect(page.getByTestId("weighted-result")).toHaveText("78%");
    await expect(page.getByTestId("weighted-details")).toHaveText("Over 50% of the course: 39 of 100 points earned, 50% still to come.");
    await page.getByTestId("weighted-score-2").fill("85");
    await expect(page.getByTestId("weighted-result")).toHaveText("81.5%");
    await page.getByTestId("weighted-weight-2").fill("150");
    await expect(page.getByTestId("weighted-error")).toContainText("Item 3");
  });

  test("final exam score: needed, unreachable and secured", async ({ page }) => {
    await page.goto("/en/tools/required-final-exam-score-calculator/");
    // (80 − 75 × 0.6) / 0.4
    await expect(page.getByTestId("final-result")).toHaveText("87.5%");
    await expect(page.getByTestId("final-range")).toHaveText("Course grade with 0% on the final: 45% · with 100%: 85%");
    await page.getByTestId("final-target").fill("95");
    await expect(page.getByTestId("final-verdict")).toHaveText("Not reachable with the final alone.");
    await page.getByTestId("final-current").fill("100");
    await page.getByTestId("final-target").fill("50");
    await expect(page.getByTestId("final-verdict")).toContainText("Already secured");
    await expect(page.getByTestId("final-result")).toHaveText("0%");
    await page.getByTestId("final-weight").fill("0");
    await expect(page.getByTestId("final-result")).toHaveText("—");
  });
});
