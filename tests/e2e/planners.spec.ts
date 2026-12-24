import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { assertNoFileUpload, readPdfBytes, recordRequests } from "./helpers";

/** Prints the page the way the browser would and returns page sizes (pt) and texts. */
async function printed(page: Page) {
  const bytes = new Uint8Array(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
  const doc = await PDFDocument.load(bytes);
  const sizes = doc.getPages().map((p) => {
    const { width, height } = p.getSize();
    return [Math.round(width), Math.round(height)];
  });
  const { pageTexts } = await readPdfBytes(bytes);
  // Some system fonts map Cyrillic "к" to the look-alike "ĸ" in the PDF text layer; the printed glyph is right.
  return { sizes, texts: pageTexts.map((t) => t.replace(/\s+/g, " ").replace(/ĸ/g, "к")) };
}

test.describe("Printable planners", () => {
  test("prints a weekly planner with only the sheet, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/tr/tools/weekly-planner/");
    await page.getByTestId("wp-start").fill("2026-12-23");
    await page.getByTestId("wp-weeks").fill("2");
    await page.getByText("İlk hafta için planları doldurun").click();
    await page.getByTestId("wp-day-0").fill("Spor 18:00\nŞirket toplantısı");
    await expect(page.getByTestId("page-count")).toHaveText("Sayfa: 2");
    await expect(page.getByTestId("sheet-preview")).toContainText("Pazartesi");
    const { sizes, texts } = await printed(page);
    expect(sizes).toEqual([
      [842, 595],
      [842, 595],
    ]);
    expect(texts[0]).toContain("Haftalık plan");
    expect(texts[0]).toContain("Pazartesi");
    expect(texts[0]).toContain("21 Ara");
    expect(texts[0]).toContain("Şirket toplantısı");
    expect(texts[1]).toContain("28 Ara");
    expect(texts.join(" ")).not.toContain("Tüm araçlar");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("prints daily checklists for several days on Letter paper", async ({ page }) => {
    await page.goto("/en/tools/daily-task-checklist/");
    await page.getByTestId("paper").selectOption("letter");
    await page.getByTestId("dc-date").fill("2026-12-30");
    await page.getByTestId("dc-days").fill("3");
    await page.getByTestId("dc-tasks").fill("Water the plants\nCall Ana");
    await page.getByTestId("dc-from").fill("9");
    await page.getByTestId("dc-to").fill("11");
    const { sizes, texts } = await printed(page);
    expect(sizes).toEqual([
      [612, 792],
      [612, 792],
      [612, 792],
    ]);
    expect(texts[0]).toContain("Wednesday, December 30, 2026");
    expect(texts[2]).toContain("Friday, January 1, 2027");
    expect(texts[0]).toContain("Water the plants");
    expect(texts[0]).toMatch(/9:00 AM.*10:00 AM.*11:00 AM/);
    await page.getByTestId("dc-schedule").uncheck();
    expect((await printed(page)).texts[0]).not.toContain("Schedule");
  });

  test("prints a habit tracker with every day of the month", async ({ page }) => {
    await page.goto("/ru/tools/habit-tracker/");
    await page.getByTestId("ht-month").fill("2026-02");
    await page.getByTestId("ht-habits").fill("Зарядка\nЧтение");
    await page.getByTestId("ht-months").fill("2");
    const { sizes, texts } = await printed(page);
    expect(sizes).toHaveLength(2);
    expect(sizes[0]![0]).toBeGreaterThan(sizes[0]![1]!);
    expect(texts[0]).toMatch(/февраль 2026/i);
    expect(texts[0]).toContain("Зарядка");
    expect(texts[0]).toContain("28");
    expect(texts[0]).not.toContain(" 29 ");
    expect(texts[1]).toMatch(/март 2026/i);
    expect(texts[1]).toContain("31");
  });

  test("prints Cornell notes pages", async ({ page }) => {
    await page.goto("/en/tools/cornell-notes-template/");
    await page.getByTestId("cn-subject").fill("Biology");
    await page.getByTestId("cn-pages").fill("2");
    const { sizes, texts } = await printed(page);
    expect(sizes).toEqual([
      [612, 792],
      [612, 792],
    ]);
    for (const t of texts) {
      expect(t).toContain("Biology");
      expect(t).toContain("Cues / questions");
      expect(t).toContain("Summary");
    }
  });

  test("prints a month, a year of months and a year on one page", async ({ page }) => {
    await page.goto("/tr/tools/printable-calendar/");
    await page.getByTestId("cal-year").fill("2027");
    await page.getByTestId("cal-month").selectOption("2");
    await page.getByTestId("cal-weeks").check();
    await page.getByTestId("cal-events").fill("2027-02-14 Sevgililer Günü\n02-03 Doğum günü\nolmayan");
    await expect(page.getByTestId("cal-bad")).toContainText("1 satır okunamadı");
    let out = await printed(page);
    expect(out.sizes).toEqual([[842, 595]]);
    expect(out.texts[0]).toContain("Şubat 2027");
    expect(out.texts[0]).toContain("Sevgililer Günü");
    expect(out.texts[0]).toContain("Doğum günü");
    expect(out.texts[0]).toMatch(/Pzt/);
    await page.getByTestId("cal-view").selectOption("months");
    await page.getByTestId("cal-orientation").selectOption("portrait");
    await expect(page.getByTestId("page-count")).toHaveText("Sayfa: 12");
    out = await printed(page);
    expect(out.sizes).toHaveLength(12);
    expect(out.sizes[0]).toEqual([595, 842]);
    expect(out.texts[11]).toContain("Aralık 2027");
    await page.getByTestId("cal-view").selectOption("year");
    out = await printed(page);
    expect(out.sizes).toHaveLength(1);
    expect(out.texts[0]).toContain("Ocak");
    expect(out.texts[0]).toContain("Aralık");
  });
});
