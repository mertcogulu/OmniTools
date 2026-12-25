import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { boardFromJson, tasksFromCsv } from "../../tools/student/board";
import { assertNoFileUpload, downloadResult, imageSize, printToPdf, recordRequests } from "./helpers";

const asPayload = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text, "utf8") });

test.describe("Kanban board and project timeline", () => {
  test("adds, edits, moves and saves cards without uploading", async ({ page, baseURL, isMobile }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/kanban-board/");
    await page.getByTestId("kb-title").fill("Launch");
    await page.getByTestId("kb-add-0-input").fill("Write copy");
    await page.getByTestId("kb-add-0-button").click();
    await expect(page.getByTestId("kb-count-0")).toHaveText("3");
    await page.getByTestId("kb-edit-0-2").click();
    await page.getByTestId("kb-edit-notes").fill("Short and clear");
    await page.getByTestId("kb-edit-due").fill("2026-01-31");
    await page.getByLabel("Label colour 3").check({ force: true });
    await page.getByTestId("kb-edit-done").click();
    await expect(page.getByTestId("kb-card-0-2")).toContainText("Overdue since");
    // Keyboard-friendly buttons.
    await page.getByTestId("kb-right-0-2").click();
    await page.getByTestId("kb-right-1-1").click();
    await expect(page.getByTestId("kb-col-2")).toContainText("Write copy");
    // Native drag and drop onto a card inserts before it (touch devices use the buttons).
    if (isMobile) {
      await page.getByTestId("kb-right-0-0").click();
      await page.getByTestId("kb-right-1-1").click();
      await page.getByTestId("kb-up-2-1").click();
    } else await page.getByTestId("kb-card-0-0").dragTo(page.getByTestId("kb-card-2-0"), { sourcePosition: { x: 40, y: 12 } });
    await expect(page.getByTestId("kb-col-2")).toContainText("Plan the week");
    await expect(page.getByTestId("kb-count-0")).toHaveText("1");
    await page.getByTestId("kb-delete-0-0").click();
    await expect(page.getByTestId("kb-count-0")).toHaveText("0");

    const json = await downloadResult(page, "Launch.json");
    const saved = boardFromJson(readFileSync(json.path, "utf8"))!;
    expect(saved.columns.map((c) => c.cards.map((k) => k.title))).toEqual([[], ["Write the report"], ["Plan the week", "Write copy"]]);
    expect(saved.columns[2]!.cards[1]).toMatchObject({ notes: "Short and clear", due: "2026-01-31", label: 2 });
    const md = await downloadResult(page, "Launch.md", "kb-save-md");
    expect(readFileSync(md.path, "utf8")).toContain("## Done\n\n- [x] Plan the week\n- [x] Write copy (2026-01-31)\n  Short and clear\n");

    await page.getByTestId("kb-clear").click();
    await expect(page.getByTestId("kb-summary")).toContainText("0 cards");
    await page.getByTestId("kb-open").setInputFiles(json.path);
    await expect(page.getByTestId("kb-title")).toHaveValue("Launch");
    await expect(page.getByTestId("kb-col-2")).toContainText("Short and clear");
    await page.getByTestId("kb-open").setInputFiles(asPayload("tasks.md", "## Inbox\n- one\n- [x] two"));
    await expect(page.getByTestId("kb-colname-0")).toHaveValue("Inbox");
    await expect(page.getByTestId("kb-count-0")).toHaveText("2");
    await page.getByTestId("kb-open").setInputFiles(asPayload("bad.json", "{"));
    await expect(page.getByTestId("kb-note")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("draws a Gantt chart, imports CSV and exports SVG, PNG, CSV and PDF", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/tr/tools/project-timeline-maker/");
    await expect(page.getByTestId("pt-chart").locator("svg")).toBeVisible();
    await page.getByTestId("pt-open").setInputFiles(
      asPayload("plan.csv", "Task;Start;End;Progress;Phase\nAraştırma;2026-03-02;2026-03-13;100;Plan\nTasarım;2026-03-09;2026-04-03;50%;Plan\nKod;2026-04-06;2026-05-29;0;Teslim\nYayın;2026-06-01;2026-06-01;0;Teslim\nbozuk;x;y;0;\n"),
    );
    await expect(page.getByTestId("pt-note")).toContainText("4 görev");
    await expect(page.getByTestId("pt-note")).toContainText("1 satır");
    const svg = page.getByTestId("pt-chart").locator("svg");
    await expect(svg).toContainText("Araştırma");
    await expect(svg.locator("path")).toHaveCount(1); // the milestone
    await expect(svg).toContainText("Mar"); // weekly ticks, Turkish short month
    await page.getByTestId("pt-end-1").fill("2026-03-01");
    await expect(page.getByTestId("pt-issue-1")).toContainText("Bitiş, başlangıçtan önce");
    await page.getByTestId("pt-end-1").fill("2026-04-03");
    await page.getByTestId("pt-title").fill("Lansman");

    const s = await downloadResult(page, "Lansman.svg");
    const text = readFileSync(s.path, "utf8");
    expect(text).toMatch(/^<svg[^>]+xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(text).toContain("Lansman");
    const png = await downloadResult(page, "Lansman.png", "pt-png");
    const size = imageSize(readFileSync(png.path));
    expect(size.width).toBeGreaterThan(1000);
    const csv = await downloadResult(page, "Lansman.csv", "pt-csv");
    expect(tasksFromCsv(readFileSync(csv.path, "utf8"))?.tasks).toHaveLength(4);

    const pdf = await printToPdf(page);
    expect(pdf.sizes).toEqual([[842, 595]]);
    expect(pdf.texts[0]).toContain("Lansman");
    expect(pdf.texts[0]).toContain("Tasarım");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });
});
