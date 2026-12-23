import { expect, test } from "@playwright/test";
import { sliceAt } from "../../tools/random/wheel";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Spin wheel picker", () => {
  test("stops on the announced winner and can remove each one", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/en/tools/spin-wheel-picker/");
    const names = ["Red", "Green", "Blue", "Gold"];
    await page.getByTestId("wheel-entries").fill(names.join("\n"));
    await expect(page.getByTestId("wheel-count")).toHaveText("Entries on the wheel: 4");
    await expect(page.getByTestId("wheel").locator("path")).toHaveCount(4 + 1); // slices and the pointer

    for (let i = 0; i < 3; i++) {
      await page.getByTestId("wheel-spin").click();
      await expect(page.getByTestId("wheel-winner")).toContainText(/Red|Green|Blue|Gold/);
      const winner = (await page.getByTestId("wheel-winner").textContent())!.replace("🎉", "").trim();
      const rotation = Number(await page.getByTestId("wheel-disc").getAttribute("data-rotation"));
      expect(names[sliceAt(rotation, 4)]).toBe(winner);
    }
    await expect(page.getByTestId("wheel-history").locator("li")).toHaveCount(3);

    await page.getByTestId("wheel-remove").check();
    await page.getByTestId("wheel-spin").click();
    await expect(page.getByTestId("wheel-count")).toHaveText("Entries on the wheel: 3");
    const gone = (await page.getByTestId("wheel-winner").textContent())!.replace("🎉", "").trim();
    await expect(page.getByTestId("wheel-entries")).not.toHaveValue(new RegExp(`^${gone}$`, "m"));

    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("animates the spin in Turkish and needs two entries", async ({ page }) => {
    await page.goto("/tr/tools/spin-wheel-picker/");
    await expect(page.getByTestId("wheel-count")).toHaveText("Çarktaki seçenek: 6");
    await page.getByTestId("wheel-spin").click();
    await expect(page.getByTestId("wheel-spin")).toHaveText("Dönüyor…");
    await expect(page.getByTestId("wheel-entries")).toBeDisabled();
    await expect(page.getByTestId("wheel-winner")).toContainText("🎉", { timeout: 8000 });
    await expect(page.getByTestId("wheel-spin")).toHaveText("Çevir");
    await page.getByTestId("wheel-entries").fill("Tek");
    await expect(page.getByTestId("wheel-count")).toContainText("en az 2");
    await expect(page.getByTestId("wheel-spin")).toBeDisabled();
  });
});
