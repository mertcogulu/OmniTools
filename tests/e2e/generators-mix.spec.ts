import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, readPdf, recordRequests } from "./helpers";

test.describe("Paper, calendar, matrix and sample data generators", () => {
  test("graph and lined paper download as PDFs, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/printable-graph-paper/");
    await expect(page.getByTestId("paper-preview")).toBeVisible();
    await page.getByTestId("paper-size").selectOption("a4");
    await page.getByTestId("paper-kind").selectOption("dot");
    await page.getByTestId("paper-pages").fill("2");
    const dot = await downloadResult(page, "dot.pdf");
    expect(dot.name).toBe("dot-paper-a4.pdf");
    expect((await readPdf(dot.path)).pageCount).toBe(2);
    await expect(page.getByTestId("paper-preview").locator("circle").first()).toBeVisible();

    await page.getByTestId("paper-spacing").fill("0");
    await expect(page.getByTestId("download-link")).toBeDisabled();

    await page.goto("/en/tools/printable-lined-paper/");
    await page.getByTestId("paper-preset").selectOption("8.7");
    await expect(page.getByTestId("paper-spacing")).toHaveValue("8.7");
    await page.getByTestId("paper-pages").fill("3");
    const lined = await downloadResult(page, "lined.pdf");
    expect(lined.name).toMatch(/^lined-paper-(a4|letter)\.pdf$/);
    expect((await readPdf(lined.path)).pageCount).toBe(3);
    // The red margin line is the one accent segment.
    await expect(page.getByTestId("paper-preview").locator('line[stroke="#dc3333"]')).toHaveCount(1);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("calendar event generator writes a valid .ics", async ({ page }) => {
    await page.goto("/en/tools/calendar-event-generator/");
    await page.getByTestId("ev-title").fill("Dentist, check-up");
    await page.getByTestId("ev-start-date").fill("2027-03-15");
    await page.getByTestId("ev-end-date").fill("2027-03-15");
    await page.getByTestId("ev-start-time").fill("09:30");
    await page.getByTestId("ev-end-time").fill("10:15");
    await page.getByTestId("ev-location").fill("Main St 5");
    await page.getByTestId("ev-repeat").selectOption("weekly");
    await page.getByTestId("ev-ends").selectOption("count");
    await page.getByTestId("ev-count").fill("4");
    await page.getByTestId("ev-alarm").selectOption("60");
    const ics = page.getByTestId("ev-ics");
    await expect(ics).toContainText("SUMMARY:Dentist\\, check-up");
    await expect(ics).toContainText("RRULE:FREQ=WEEKLY;COUNT=4");
    await expect(ics).toContainText("TRIGGER:-PT60M");
    const file = await downloadResult(page, "event.ics");
    expect(file.name).toBe("Dentist, check-up.ics");
    const text = readFileSync(file.path, "utf8");
    expect(text.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(text).toMatch(/DTSTART:20270315T\d{6}Z\r\n/);
    expect(text).toContain("LOCATION:Main St 5\r\n");

    await page.getByTestId("ev-allday").check();
    await expect(ics).toContainText("DTSTART;VALUE=DATE:20270315");
    await expect(ics).toContainText("DTEND;VALUE=DATE:20270316");
    await page.getByTestId("ev-end-date").fill("2027-03-14");
    await expect(page.getByTestId("ev-error")).toHaveText("The end is before the start.");
    await page.getByTestId("ev-title").fill("");
    await expect(page.getByTestId("ev-error")).toHaveText("Enter a title.");
  });

  test("matrix calculator: product, inverse, determinant and errors", async ({ page }) => {
    await page.goto("/en/tools/matrix-calculator/");
    const cells = page.getByTestId("mx-result").locator("td");
    await expect(cells).toHaveText(["19", "22", "43", "50"]);
    await page.getByTestId("mx-op").selectOption("inv");
    await expect(cells).toHaveText(["−2", "1", "3/2", "−1/2"]);
    await page.getByTestId("mx-mode-decimal").check();
    await expect(cells).toHaveText(["−2", "1", "1.5", "−0.5"]);
    await page.getByTestId("mx-op").selectOption("det");
    await expect(page.getByTestId("mx-scalar")).toHaveText("−2");
    await page.getByTestId("mx-mode-fraction").check();
    await page.getByTestId("mx-a").fill("1 2 3\n4 5 6\n7 8 10");
    await page.getByTestId("mx-op").selectOption("rank");
    await expect(page.getByTestId("mx-scalar")).toHaveText("3");
    await page.getByTestId("mx-op").selectOption("power");
    await page.getByTestId("mx-a").fill("1 1\n0 1");
    await page.getByTestId("mx-k").fill("5");
    await expect(cells).toHaveText(["1", "5", "0", "1"]);

    await page.getByTestId("mx-op").selectOption("mul");
    await page.getByTestId("mx-b").fill("1 2 3");
    await expect(page.getByTestId("mx-error")).toHaveText("A has 2×2 and B has 1×3: the columns of A must equal the rows of B.");
    await page.getByTestId("mx-op").selectOption("inv");
    await page.getByTestId("mx-a").fill("1 2\n2 4");
    await expect(page.getByTestId("mx-error")).toHaveText("The matrix is singular (determinant 0), so it has no inverse.");
    await page.getByTestId("mx-a").fill("1 x");
    await expect(page.getByText("Row 1, entry 2 (“x”) isn't a number.")).toBeVisible();
  });

  test("sample CSV: seeded rows, custom columns and download", async ({ page }) => {
    await page.goto("/en/tools/generate-sample-csv/");
    const preview = page.getByTestId("sd-preview");
    await expect(preview).toContainText("id,name,email,age,signup_date,plan,country");
    const first = await preview.textContent();
    await page.getByTestId("sd-new-seed").click();
    await expect(preview).not.toHaveText(first!);
    await page.getByTestId("sd-seed").fill("12345");
    await expect(preview).toHaveText(first!);

    await page.getByTestId("sd-add").click();
    await page.getByTestId("sd-name-7").fill("active");
    await page.getByTestId("sd-type-7").selectOption("boolean");
    await page.getByTestId("sd-delimiter").selectOption(";");
    await expect(preview).toContainText("id;name;email;age;signup_date;plan;country;active");
    await page.getByTestId("sd-count").fill("250");
    const file = await downloadResult(page, "sample.csv");
    expect(file.name).toBe("sample-data.csv");
    const lines = readFileSync(file.path, "utf8").replace(/^﻿/, "").trim().split(/\r?\n/);
    expect(lines).toHaveLength(251);
    expect(lines[250]).toMatch(/^250;/);
    expect(lines.slice(1).every((l) => /@example\.(com|org|net)/.test(l))).toBe(true);

    await page.getByTestId("sd-name-7").fill("plan");
    await expect(page.getByText("Column 8 has the same name as another column.")).toBeVisible();
    await expect(page.getByTestId("download-link")).toBeDisabled();
  });

  test("sample JSON: typed values and NDJSON, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/generate-sample-json/");
    await page.getByTestId("sd-count").fill("20");
    const file = await downloadResult(page, "sample.json");
    expect(file.name).toBe("sample-data.json");
    const rows = JSON.parse(readFileSync(file.path, "utf8")) as Record<string, unknown>[];
    expect(rows).toHaveLength(20);
    expect(rows[0]!.id).toBe(1);
    expect(typeof rows[0]!.age).toBe("number");
    expect(["free", "pro", "team"]).toContain(rows[3]!.plan);
    await page.getByTestId("sd-style").selectOption("ndjson");
    const nd = await downloadResult(page, "sample.ndjson");
    expect(nd.name).toBe("sample-data.ndjson");
    const lines = readFileSync(nd.path, "utf8").trim().split("\n");
    expect(lines).toHaveLength(20);
    expect(JSON.parse(lines[19]!).id).toBe(20);
    await expect(page.getByRole("button", { name: "20 satır indir" })).toBeVisible();
  });
});
