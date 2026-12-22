import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Random generators", () => {
  test("password generator: length, sets, several at once, strength", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/password-generator/");
    const out = page.getByTestId("password-output");
    await expect(out).toHaveValue(/^.{20}$/);
    const first = await out.inputValue();
    await page.getByRole("button", { name: "Generate" }).click();
    await expect(out).not.toHaveValue(first);

    await page.getByRole("spinbutton", { name: "Length" }).fill("32");
    await page.getByLabel("Symbols (!#$%…)").uncheck();
    await page.getByLabel("How many").fill("5");
    await expect(out).toHaveValue(/^([A-Za-z0-9]{32}\n){4}[A-Za-z0-9]{32}$/);
    await expect(page.getByTestId("password-strength")).toContainText("Very strong");

    for (const name of ["Lower case (a–z)", "Upper case (A–Z)", "Digits (0–9)"]) await page.getByLabel(name).uncheck();
    await expect(page.getByText("Choose at least one kind of character.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Generate" })).toBeDisabled();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("random numbers: unique sorted draw and errors", async ({ page }) => {
    await page.goto("/en/tools/random-number-generator/");
    await expect(page.getByTestId("number-big")).toHaveText(/^\d{1,3}$/);
    await page.getByLabel("To", { exact: true }).fill("10");
    await page.getByLabel("How many").fill("10");
    await page.getByLabel("No repeats").check();
    await page.getByLabel("Sort ascending").check();
    await page.getByLabel("Commas").check();
    await expect(page.getByTestId("number-output")).toHaveValue("1, 2, 3, 4, 5, 6, 7, 8, 9, 10");
    await page.getByLabel("How many").fill("11");
    await expect(page.getByTestId("number-error")).toContainText("aren't enough different numbers");
    await page.getByLabel("From", { exact: true }).fill("20");
    await expect(page.getByTestId("number-error")).toContainText("must not be larger");
  });

  test("name picker and team generator", async ({ page }) => {
    const names = ["Ada", "Grace", "Linus", "Margaret", "Dennis", "Barbara", "Ken"];
    await page.goto("/en/tools/random-name-picker/");
    await expect(page.getByRole("button", { name: "Pick" })).toBeDisabled();
    await page.getByTestId("names-input").fill(names.join("\n"));
    await expect(page.getByTestId("names-count")).toHaveText("Names in the list: 7");
    await page.getByLabel("How many to pick").fill("3");
    await page.getByRole("button", { name: "Pick" }).click();
    const picked = (await page.getByTestId("names-output").inputValue()).split("\n");
    expect(picked).toHaveLength(3);
    expect(new Set(picked).size).toBe(3);
    for (const p of picked) expect(names).toContain(p);

    await page.goto("/tr/tools/random-team-generator/");
    await page.getByTestId("names-input").fill(names.join(", "));
    await page.getByLabel("Takım", { exact: true }).fill("3");
    await page.getByRole("button", { name: "Takımları oluştur" }).click();
    const teams = page.getByTestId("teams-result").getByRole("region");
    await expect(teams).toHaveCount(3);
    const sizes = await Promise.all([0, 1, 2].map(async (i) => teams.nth(i).getByRole("listitem").count()));
    expect(sizes.sort()).toEqual([2, 2, 3]);
    await expect(page.getByTestId("names-output")).toHaveValue(/^Takım 1\n/);
  });
});
