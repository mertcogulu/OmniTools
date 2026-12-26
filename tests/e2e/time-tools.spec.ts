import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

// A fixed zone and a fake clock make the results deterministic.
test.use({ timezoneId: "Europe/Istanbul" });

test.describe("Time tools", () => {
  test("time zone converter: defaults, DST overlap and gap, adding zones", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.clock.install({ time: new Date("2026-06-01T09:00:00Z") });
    await page.goto("/en/tools/time-zone-converter/");
    await expect(page.getByTestId("tz-from")).toHaveValue("Europe/Istanbul");
    await expect(page.getByTestId("tz-input")).toHaveValue("2026-06-01T12:00");
    await expect(page.getByTestId("tz-row-UTC").getByTestId("tz-time")).toContainText("09:00");
    await expect(page.getByTestId("tz-row-Asia/Tokyo").getByTestId("tz-time")).toContainText("06:00 PM");
    await expect(page.getByTestId("tz-row-America/New_York")).toContainText("UTC−04:00");

    // 01:30 on 1 Nov 2026 happens twice in New York (checked with Python's zoneinfo).
    await page.getByTestId("tz-from").selectOption("America/New_York");
    await page.getByTestId("tz-input").fill("2026-11-01T01:30");
    await expect(page.getByTestId("tz-notice")).toContainText("happens twice");
    await expect(page.getByTestId("tz-row-UTC").getByTestId("tz-time")).toContainText("05:30 AM");
    // 02:30 on 8 Mar 2026 is skipped.
    await page.getByTestId("tz-input").fill("2026-03-08T02:30");
    await expect(page.getByTestId("tz-notice")).toContainText("jump forward by 60 minutes");
    await expect(page.getByTestId("tz-row-UTC").getByTestId("tz-time")).toContainText("07:30 AM");

    await page.getByTestId("tz-add").selectOption("Pacific/Kiritimati");
    await page.getByTestId("tz-input").fill("2026-12-31T17:00");
    await expect(page.getByTestId("tz-row-Pacific/Kiritimati").getByTestId("tz-shift")).toHaveText("next day");
    await page.getByRole("button", { name: "Remove Asia/Tokyo" }).click();
    await expect(page.getByTestId("tz-row-Asia/Tokyo")).toHaveCount(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("countdown timer: start, pause, resume, finish", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-06-01T09:00:00Z") });
    await page.goto("/en/tools/countdown-timer/");
    await page.clock.pauseAt(new Date("2026-06-01T09:00:05Z"));
    await page.getByTestId("cd-sound").uncheck();
    await page.getByTestId("cd-m").fill("0");
    await page.getByTestId("cd-s").fill("3");
    await expect(page.getByTestId("cd-display")).toHaveText("00:03");
    await page.getByTestId("cd-start").click();
    // Wait until the running state is on screen, so the tick timer exists before time moves.
    await expect(page.getByTestId("cd-pause")).toBeVisible();
    await page.clock.runFor(1200);
    await expect(page.getByTestId("cd-display")).toHaveText("00:02");
    // The time left is also shown in the tab title (refreshed on every tick).
    await expect(async () => {
      await page.clock.runFor(10);
      expect(await page.title()).toMatch(/^00:0[12] · /);
    }).toPass({ timeout: 10_000 });
    await page.getByTestId("cd-pause").click();
    const paused = await page.getByTestId("cd-display").textContent();
    await page.clock.runFor(10_000);
    await expect(page.getByTestId("cd-display")).toHaveText(paused!);
    await page.getByTestId("cd-start").click();
    await expect(page.getByTestId("cd-pause")).toBeVisible();
    await page.clock.runFor(2000);
    await expect(page.getByTestId("cd-done")).toHaveText("Time's up!");
    await expect(page.getByTestId("cd-display")).toHaveText("00:00");
    await page.getByTestId("cd-reset").click();
    await expect(page.getByTestId("cd-done")).toHaveCount(0);
  });

  test("countdown to a date shows days left", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-06-01T08:59:00Z") });
    await page.goto("/tr/tools/countdown-timer/");
    // Freeze time, so a slow page load can't move the countdown past the value checked below.
    await page.clock.pauseAt(new Date("2026-06-01T09:00:00Z"));
    await page.getByTestId("cd-mode-date").check();
    await page.getByTestId("cd-date").fill("2026-06-04T13:30");
    // Date mode reads the time every 100 ms: let that clock tick once at the frozen time.
    await page.clock.runFor(100);
    await expect(page.getByTestId("cd-days")).toHaveText("+ 3 gün");
    await expect(page.getByTestId("cd-display")).toHaveText("1:30:00");
    await page.getByTestId("cd-date").fill("2026-05-01T10:00");
    await expect(page.getByText("Gelecekte bir zaman seçin.")).toBeVisible();
    await expect(page.getByTestId("cd-start")).toBeDisabled();
  });

  test("stopwatch: laps, best and worst, CSV download", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-06-01T09:00:00Z") });
    await page.goto("/en/tools/stopwatch/");
    // Freeze time so only runFor() moves it.
    await page.clock.pauseAt(new Date("2026-06-01T09:00:05Z"));
    await expect(page.getByTestId("sw-display")).toHaveText("00:00.00");
    await page.getByTestId("sw-toggle").click();
    await expect(page.getByTestId("sw-lap")).toBeEnabled();
    await page.clock.runFor(1500);
    await page.getByTestId("sw-lap").click();
    await page.clock.runFor(2000);
    await page.getByTestId("sw-lap").click();
    await page.clock.runFor(500);
    await page.getByTestId("sw-toggle").click();
    await expect(page.getByTestId("sw-display")).toHaveText("00:04.00");
    await expect(page.getByTestId("sw-lap-row")).toHaveCount(2);
    await expect(page.getByTestId("sw-laps")).toContainText("best");
    await expect(page.getByTestId("sw-laps")).toContainText("worst");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("sw-download").click()]);
    expect(download.suggestedFilename()).toBe("laps.csv");
    expect(await readFile((await download.path())!, "utf8")).toBe("Lap,Lap time,Total\n1,0:00:01.50,0:00:01.50\n2,0:00:02.00,0:00:03.50\n");
    await page.getByTestId("sw-reset").click();
    await expect(page.getByTestId("sw-display")).toHaveText("00:00.00");
    await expect(page.getByTestId("sw-laps")).toHaveCount(0);
  });
});
