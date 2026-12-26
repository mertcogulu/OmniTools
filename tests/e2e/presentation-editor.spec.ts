import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readOdp } from "../../tools/office/odp";
import { readPptx } from "../../tools/office/pptx";
import { writePptx, type PptxCell, type PptxShape, type PptxSlide, type PptxTable, type PptxTextBox } from "../../tools/office/pptx-writer";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
// 2×1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64");

const shape = (page: Page, i: number) => page.getByTestId(`slides-shape-${i}`);
/** Selects a text box and clicks it again to type in it. */
async function editText(page: Page, i: number) {
  await shape(page, i).click();
  await expect(shape(page, i)).toHaveAttribute("aria-pressed", "true");
  await shape(page, i).click();
  await expect(page.getByTestId("slides-text-editor")).toBeFocused();
}
/** Drags from the middle of an element by (dx, dy) pixels. */
async function drag(page: Page, testId: string, dx: number, dy: number) {
  const box = (await page.getByTestId(testId).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}
const texts = (slide: PptxSlide) => slide.shapes.filter((s): s is PptxTextBox => s.type === "text").map((s) => s.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("\n"));
const textBox = (slide: PptxSlide, text: string) => slide.shapes.find((s): s is PptxTextBox => s.type === "text" && s.paragraphs.some((p) => p.runs.some((r) => r.text === text)))!;

test.describe("Presentation editor", () => {
  test("typing on a new deck, adding slides, shapes and a picture, then saving a PPTX, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/presentation-editor/");
    await expect(shape(page, 0)).toHaveAccessibleName("Title: Click to add a title");

    await editText(page, 0);
    await page.keyboard.type("Quarterly review");
    await page.keyboard.press("Escape");
    await expect(shape(page, 0)).toHaveAccessibleName("Title: Quarterly review");
    await editText(page, 1);
    await page.keyboard.type("Results");
    await page.keyboard.press("Escape");

    // A second slide: a title and two bullets made bold while typing.
    await page.getByTestId("slides-new").selectOption("content");
    await expect(page.getByTestId("slide-thumb-1")).toHaveAttribute("aria-current", "true");
    await editText(page, 0);
    await page.keyboard.type("Highlights");
    await editText(page, 1);
    await page.keyboard.type("Revenue up 12%");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Two new markets");
    await page.keyboard.press("ControlOrMeta+a");
    await page.getByTestId("slides-bold").click();
    await page.keyboard.press("Escape");
    await expect(shape(page, 1)).toHaveAccessibleName("Text box: Revenue up 12%\nTwo new markets");

    // A text box typed into at once, moved and widened; one step undone and redone.
    await page.getByTestId("slides-add-text").click();
    await expect(page.getByTestId("slides-text-editor")).toBeFocused();
    await page.keyboard.type("Note");
    await page.keyboard.press("Escape");
    const stageWidth = (await page.getByTestId("slides-stage").boundingBox())!.width;
    await drag(page, "slides-shape-2", -60, 40);
    await drag(page, "slides-handle-e", 30, 0);
    await page.getByTestId("slides-undo").click();
    await page.getByTestId("slides-redo").click();
    // A picture, nudged with the keyboard.
    await page.getByTestId("slides-picture-input").setInputFiles({ name: "chart.png", mimeType: "image/png", buffer: PNG });
    await expect(shape(page, 3)).toHaveAccessibleName("Picture: chart");
    await shape(page, 3).focus();
    await page.keyboard.press("Shift+ArrowDown");
    await page.getByTestId("slides-notes").fill("Speak slowly");
    await page.getByTestId("slides-title").fill("Review 2026");

    const { path, name } = await downloadResult(page, "presentation.pptx");
    expect(name).toBe("presentation.pptx");
    const deck = readPptx(new Uint8Array(readFileSync(path)));
    expect(deck.title).toBe("Review 2026");
    expect(deck.slides).toHaveLength(2);
    expect(texts(deck.slides[0]!)).toEqual(["Quarterly review", "Results"]);
    const second = deck.slides[1]!;
    expect(texts(second)).toEqual(["Highlights", "Revenue up 12%\nTwo new markets", "Note"]);
    const body = textBox(second, "Revenue up 12%");
    expect(body.paragraphs.map((p) => [p.bullet, p.runs.every((r) => r.bold)])).toEqual([
      [{ char: "\u2022" }, true],
      [{ char: "\u2022" }, true],
    ]);
    // The new box started in the middle (40% of the width); it was moved 60 px left and 40 px down, then widened by 30 px.
    const emuPerPx = deck.width / stageWidth;
    // Within two pixels: the mouse moves in whole pixels.
    const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThan(2 * emuPerPx);
    const note = textBox(second, "Note");
    near(note.x, deck.width * 0.3 - 60 * emuPerPx);
    near(note.w, deck.width * 0.4 + 30 * emuPerPx);
    const picture = second.shapes.find((s) => s.type === "picture")!;
    expect(deck.media.get((picture as Extract<PptxShape, { type: "picture" }>).media)).toEqual(new Uint8Array(PNG));
    near(picture.y + picture.h / 2, deck.height / 2 + 10 * emuPerPx);
    expect(second.notes!.map((p) => p.runs.map((r) => r.text).join(""))).toEqual(["Speak slowly"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Turkish page: opens a PPTX, reorders, duplicates, hides and deletes slides, and saves ODP", async ({ page }) => {
    const title = (t: string): PptxSlide => ({ shapes: [{ type: "text", x: 457_200, y: 274_638, w: 8_229_600, h: 1_143_000, title: true, wrap: true, paragraphs: [{ runs: [{ text: t, size: 40 }] }] }] });
    const pptx = Buffer.from(writePptx([title("Bir"), title("İki"), title("Üç")], new Map(), { width: 9_144_000, height: 6_858_000, font: "Calibri" }));
    await page.goto("/tr/tools/presentation-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "sunu.pptx", mimeType: PPTX_MIME, buffer: pptx });
    await expect(page.getByTestId("slides-opened")).toHaveText("sunu.pptx açıldı: 3 slayt.");
    await expect(shape(page, 0)).toHaveAccessibleName("Başlık: Bir");

    await page.getByTestId("slide-thumb-2").click();
    await page.getByTestId("slides-up").click();
    await expect(page.getByTestId("slide-thumb-1")).toHaveAttribute("aria-current", "true");
    await page.getByTestId("slides-duplicate").click();
    await expect(page.getByTestId("slide-thumb-2")).toHaveAttribute("aria-current", "true");
    await page.getByTestId("slides-hide").click();
    await expect(page.getByTestId("slide-thumb-2")).toHaveAccessibleName("Slayt 3 (gizli)");
    await page.getByTestId("slide-thumb-0").click();
    await page.getByTestId("slides-delete").click();
    await expect(shape(page, 0)).toHaveAccessibleName("Başlık: Üç");

    await page.getByTestId("slides-format").selectOption("odp");
    const { path, name } = await downloadResult(page, "sunu.odp");
    expect(name).toBe("sunu.odp");
    const deck = readOdp(new Uint8Array(readFileSync(path)));
    expect(deck.slides.map((s) => texts(s)[0])).toEqual(["Üç", "Üç", "İki"]);
    expect(deck.slides.map((s) => !!s.hidden)).toEqual([false, true, false]);
    expect([deck.width, deck.height]).toEqual([9_144_000, 6_858_000]);
  });

  test("types in table cells, moving with Tab, beside merged cells, with the text tools on the selected cell", async ({ page }) => {
    const p = (text: string) => [{ runs: [{ text, size: 18 }] }];
    const COL = 2_438_400;
    const ROW = 685_800;
    const table: PptxTable = {
      type: "table",
      x: 914_400,
      y: 1_828_800,
      w: 3 * COL,
      h: 2 * ROW,
      columns: [COL, COL, COL],
      border: { color: "000000", width: 12_700 },
      rows: [
        { height: ROW, cells: [{ paragraphs: p("Budget"), span: 2 }, { paragraphs: [], merged: true }, { paragraphs: p("State") }] },
        { height: ROW, cells: [{ paragraphs: p("Rent") }, { paragraphs: [] }, { paragraphs: [] }] },
      ],
    };
    const pptx = Buffer.from(writePptx([{ shapes: [table] }], new Map(), { width: 9_144_000, height: 6_858_000, font: "Calibri" }));
    await page.goto("/en/tools/presentation-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "budget.pptx", mimeType: PPTX_MIME, buffer: pptx });
    await expect(shape(page, 0)).toHaveAccessibleName("Table");
    const editor = page.getByTestId("slides-text-editor");

    // The first click selects the table (scrolling it into view), the next one types in the cell under the pointer.
    await shape(page, 0).click();
    await expect(shape(page, 0)).toHaveAttribute("aria-pressed", "true");
    const box = (await shape(page, 0).boundingBox())!;
    const k = box.width / (3 * COL);
    const cellPoint = (col: number, row: number) => [box.x + (col + 0.5) * COL * k, box.y + (row + 0.5) * ROW * k] as const;
    await page.mouse.click(...cellPoint(1, 1));
    await expect(editor).toBeFocused();
    await expect(editor).toHaveAccessibleName("Table cell, row 2, column 2");
    await page.keyboard.type("900");
    await page.keyboard.press("Tab");
    await expect(editor).toHaveAccessibleName("Table cell, row 2, column 3");
    await page.keyboard.type("Paid");
    await page.keyboard.press("ControlOrMeta+a");
    await page.getByTestId("slides-bold").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("slides-cell")).toBeVisible();
    await page.getByTestId("slides-bigger").click();
    await expect(page.getByTestId("slides-size")).toHaveText("20 pt");

    // The cell right of the merged one is where it belongs; Shift+Tab skips the covered cell.
    await page.mouse.click(...cellPoint(2, 0));
    await expect(editor).toHaveAccessibleName("Table cell, row 1, column 3");
    await page.keyboard.press("Shift+Tab");
    await expect(editor).toHaveAccessibleName("Table cell, row 1, column 1");
    await page.keyboard.type(" 2026");
    await page.keyboard.press("Escape");
    // One undo takes back the last cell's typing.
    await page.getByTestId("slides-undo").click();
    await page.getByTestId("slides-redo").click();

    const { path } = await downloadResult(page, "budget.pptx");
    const saved = readPptx(new Uint8Array(readFileSync(path))).slides[0]!.shapes[0] as PptxTable;
    const text = (c: PptxCell) => c.paragraphs.map((x) => x.runs.map((r) => r.text).join("")).join("\n");
    expect(saved.rows.map((r) => r.cells.map((c) => (c.merged ? null : text(c))))).toEqual([
      ["Budget 2026", null, "State"],
      ["Rent", "900", "Paid"],
    ]);
    expect(saved.rows[1]!.cells[2]!.paragraphs[0]!.runs).toEqual([expect.objectContaining({ text: "Paid", bold: true, size: 20 })]);
    expect(saved.rows[1]!.cells[1]!.paragraphs[0]!.runs[0]!.bold).toBeFalsy();
  });

  test("adds a table and inserts and removes rows and columns around the selected cell", async ({ page }) => {
    await page.goto("/en/tools/presentation-editor/");
    await page.getByTestId("slides-add-table").click();
    const table = shape(page, 2);
    await expect(table).toHaveAccessibleName("Table");
    await expect(table).toHaveAttribute("aria-pressed", "true");
    const editor = page.getByTestId("slides-text-editor");
    /** Clicks the middle of a cell; rows and columns of a new table are all the same size. */
    const clickCell = async (row: number, col: number, rows: number, cols: number) => {
      await table.scrollIntoViewIfNeeded();
      const box = (await table.boundingBox())!;
      await page.mouse.click(box.x + ((col + 0.5) * box.width) / cols, box.y + ((row + 0.5) * box.height) / rows);
      await expect(editor).toHaveAccessibleName(`Table cell, row ${row + 1}, column ${col + 1}`);
    };

    await clickCell(0, 0, 3, 3);
    await page.keyboard.type("Name");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Score");
    await page.keyboard.press("Escape");
    // A column left of "Score" and a row above it: the selection follows "Score".
    await page.getByTestId("slides-col-left").click();
    await page.getByTestId("slides-row-above").click();
    await expect(page.getByTestId("slides-cell")).toBeVisible();
    // Remove the new row and the new column again, from cells in them.
    await clickCell(0, 0, 4, 4);
    await page.keyboard.press("Escape");
    await page.getByTestId("slides-delete-row").click();
    await clickCell(0, 1, 3, 4);
    await page.keyboard.press("Escape");
    await page.getByTestId("slides-delete-col").click();
    // Undo brings the column back, redo removes it again.
    await page.getByTestId("slides-undo").click();
    await page.getByTestId("slides-redo").click();
    // With no cell selected, rows and columns go after the last ones.
    await page.getByTestId("slides-stage").click({ position: { x: 5, y: 5 } });
    await table.click();
    await page.getByTestId("slides-row-below").click();

    const { path } = await downloadResult(page, "presentation.pptx");
    const saved = readPptx(new Uint8Array(readFileSync(path))).slides[0]!.shapes.find((x) => x.type === "table") as PptxTable;
    const text = (c: PptxCell) => c.paragraphs.map((x) => x.runs.map((r) => r.text).join("")).join("");
    expect(saved.rows.map((r) => r.cells.map(text))).toEqual([["Name", "Score", ""], ["", "", ""], ["", "", ""], ["", "", ""]]);
    expect(saved.columns).toHaveLength(3);
    expect(saved.w).toBe(saved.columns.reduce((a, b) => a + b, 0));
  });

  test("merges table cells right and down, splits them again and colours a cell", async ({ page }) => {
    await page.goto("/en/tools/presentation-editor/");
    await page.getByTestId("slides-add-table").click();
    const table = shape(page, 2);
    await expect(table).toHaveAttribute("aria-pressed", "true");
    const editor = page.getByTestId("slides-text-editor");
    /** Opens the top-left cell (rows grow with their text, so other cells are reached with Tab). */
    const openFirst = async () => {
      await table.scrollIntoViewIfNeeded();
      const box = (await table.boundingBox())!;
      await page.mouse.click(box.x + box.width / 6, box.y + box.height / 6);
      await expect(editor).toHaveAccessibleName("Table cell, row 1, column 1");
    };
    await openFirst();
    await page.keyboard.type("Q1");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Q2");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("slides-split-cell")).toBeDisabled();
    await expect(page.getByTestId("slides-no-fill")).toBeDisabled();
    // Right, then down: the top-left cell covers two rows and two columns, with both texts.
    await page.getByTestId("slides-merge-right").click();
    await page.getByTestId("slides-merge-down").click();
    await expect(page.getByTestId("slides-split-cell")).toBeEnabled();
    await page.getByTestId("slides-split-cell").click();
    await expect(page.getByTestId("slides-split-cell")).toBeDisabled();
    await page.getByTestId("slides-merge-right").click();
    await page.getByTestId("slides-cell-fill").fill("#ffcc00");
    await expect(page.getByTestId("slides-no-fill")).toBeEnabled();
    // A cell in the last column can't merge right, nor one in the last row down.
    await openFirst();
    await page.keyboard.press("Tab");
    await expect(editor).toHaveAccessibleName("Table cell, row 1, column 3");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("slides-merge-right")).toBeDisabled();
    await expect(page.getByTestId("slides-merge-down")).toBeEnabled();
    await openFirst();
    for (let i = 0; i < 7; i++) await page.keyboard.press("Tab");
    await expect(editor).toHaveAccessibleName("Table cell, row 3, column 3");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("slides-merge-right")).toBeDisabled();
    await expect(page.getByTestId("slides-merge-down")).toBeDisabled();

    const { path } = await downloadResult(page, "presentation.pptx");
    const saved = readPptx(new Uint8Array(readFileSync(path))).slides[0]!.shapes.find((x) => x.type === "table") as PptxTable;
    const first = saved.rows[0]!.cells[0]!;
    expect(first.span).toBe(2);
    expect(first.rowSpan ?? 1).toBe(1);
    expect(first.fill).toBe("FFCC00");
    expect(first.paragraphs.map((x) => x.runs.map((r) => r.text).join(""))).toEqual(["Q1", "Q2"]);
    expect(saved.rows[0]!.cells[1]!.merged).toBe(true);
    expect(saved.rows[1]!.cells.map((c) => !!c.merged)).toEqual([false, false, false]);
  });

  test("is accessible while a slide is edited", async ({ page }) => {
    await page.goto("/en/tools/presentation-editor/");
    await shape(page, 0).click();
    await expect(page.getByTestId("slides-handle-se")).toBeVisible();
    let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
    await shape(page, 0).click();
    await expect(page.getByTestId("slides-text-editor")).toBeFocused();
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
  });

  test("refuses files that aren't presentations", async ({ page }) => {
    await page.goto("/en/tools/presentation-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "broken.pptx", mimeType: PPTX_MIME, buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0]) });
    await expect(page.getByTestId("slides-error")).toContainText("broken.pptx");
    await page.getByTestId("file-input").setInputFiles({ name: "image.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByTestId("slides-error")).toHaveText("image.png isn't a presentation this editor can open (PPTX, ODP or PPT).");
  });
});
