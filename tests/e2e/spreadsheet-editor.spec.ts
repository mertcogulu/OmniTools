import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { rangeRef, type MergedRange } from "../../tools/office/merges";
import { readOds } from "../../tools/office/ods";
import { readXlsx, writeXlsx } from "../../tools/office/xlsx";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Clicks a cell of the grid by its position, scrolling the grid first so that the cell is in view.
 * Columns differ in width (files carry theirs), so the column's place is read from its letter.
 */
async function clickCell(page: Page, name: string) {
  const m = /^([A-Z])(\d+)$/.exec(name)!;
  const col = m[1]!.charCodeAt(0) - 65;
  const row = Number(m[2]) - 1;
  const grid = page.getByTestId("sheet-grid");
  await grid.scrollIntoViewIfNeeded();
  const { x, w, left, top } = await grid.evaluate(
    async (el, [c, r, letter]) => {
      const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const head = () => document.querySelector<HTMLElement>(`[data-col="${letter}"]`);
      // Letters are drawn for the columns in view: scroll near the column when its letter isn't.
      if (!head()) {
        el.scrollLeft = Number(c) * 112;
        await frames();
      }
      const h = head();
      const cx = h ? parseFloat(h.style.left) : Number(c) * 112;
      const cw = h ? parseFloat(h.style.width) : 112;
      const y = Number(r) * 28;
      if (cx < el.scrollLeft || cx + cw > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, cx - 8);
      if (y < el.scrollTop || y + 28 > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, y - 8);
      return { x: cx, w: cw, left: el.scrollLeft, top: el.scrollTop };
    },
    [col, row, m[1]!] as const,
  );
  await grid.click({ position: { x: x + Math.min(40, w / 2) - left, y: row * 28 + 14 - top } });
}
const cell = (page: Page, name: string) => page.locator(`[data-cell="${name}"]`);

async function paste(page: Page, text: string) {
  await page.getByTestId("sheet-grid").evaluate((el, t) => {
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}
async function copy(page: Page): Promise<string> {
  return page.getByTestId("sheet-grid").evaluate((el) => {
    const data = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData("text/plain");
  });
}

test.describe("Spreadsheet editor", () => {
  test("typing values and formulas, then saving an XLSX that keeps them, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/spreadsheet-editor/");
    await clickCell(page, "A1");
    for (const [i, row] of [
      ["Item", "Qty", "Price", "Total"],
      ["Tea", "2", "3.5", "=B2*C2"],
      ["Coffee", "1", "4", "=B3*C3"],
      ["", "", "Sum", "=SUM(D2:D3)"],
    ].entries()) {
      await clickCell(page, `A${i + 1}`);
      for (const value of row) {
        if (value) await page.keyboard.type(value);
        await page.keyboard.press("Tab");
      }
    }
    await expect(cell(page, "D2")).toHaveText("7");
    await expect(cell(page, "D4")).toHaveText("11");
    await clickCell(page, "D4");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("=SUM(D2:D3)");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("D4");

    // Change a number: everything that depends on it follows.
    await clickCell(page, "B2");
    await page.keyboard.type("4");
    await page.keyboard.press("Enter");
    await expect(cell(page, "D4")).toHaveText("18");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("B3");

    // Select D2:D3 with Shift and read the status line.
    await clickCell(page, "D2");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByTestId("sheet-status")).toHaveText("Sum: 18 \u00b7 Average: 9 \u00b7 Count: 2");

    const { path, name } = await downloadResult(page, "spreadsheet.xlsx");
    expect(name).toBe("spreadsheet.xlsx");
    const book = readXlsx(new Uint8Array(readFileSync(path)), { formulas: true });
    expect(book.sheets[0]!.rows).toEqual([
      ["Item", "Qty", "Price", "Total"],
      ["Tea", "4", "3.5", "14"],
      ["Coffee", "1", "4", "4"],
      ["", "", "Sum", "18"],
    ]);
    expect(book.sheets[0]!.formulas!.map((r) => r[3])).toEqual(["", "=B2*C2", "=B3*C3", "=SUM(D2:D3)"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("opens an XLSX with formulas, follows inserted rows, undoes, and saves CSV", async ({ page }) => {
    const rows = [
      ["Item", "Qty", "Total", "Check"],
      ["Tea", "2", "=B2*3", "=XLOOKUP(1,B2:B3,A2:A3)"],
      ["Coffee", "1", "=B3*3", ""],
      ["", "Sum", "=SUM(C2:C3)", ""],
    ];
    const formulaCell = (_s: number, r: number, c: number) => (rows[r]![c]!.startsWith("=") ? { formula: rows[r]![c]!.slice(1), value: c === 3 ? "Coffee" : 0 } : null);
    const xlsx = Buffer.from(writeXlsx([{ name: "Orders", rows }], { numbers: true, header: false, cell: formulaCell }));
    await page.goto("/en/tools/spreadsheet-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "orders.xlsx", mimeType: XLSX_MIME, buffer: xlsx });
    await expect(page.getByTestId("sheet-opened")).toHaveText("orders.xlsx opened: 1 sheet(s).");
    await expect(page.getByTestId("sheet-tab-0")).toHaveText("Orders");
    await expect(cell(page, "C4")).toHaveText("9");
    // A function the editor doesn't calculate keeps the file's value and says so.
    await clickCell(page, "D2");
    await expect(cell(page, "D2")).toHaveText("Coffee");
    await expect(page.getByTestId("sheet-status")).toContainText("this formula uses XLOOKUP");

    // Insert a row above row 3: the formulas below follow their cells.
    await clickCell(page, "A3");
    await page.getByTestId("sheet-insert-rows").click();
    await clickCell(page, "C5");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("=SUM(C2:C4)");
    await expect(cell(page, "C5")).toHaveText("9");
    await clickCell(page, "B3");
    await page.keyboard.type("5");
    await page.keyboard.press("Enter");
    await expect(cell(page, "C5")).toHaveText("9");
    await clickCell(page, "C3");
    await page.keyboard.type("=B3*3");
    await page.keyboard.press("Enter");
    await expect(cell(page, "C5")).toHaveText("24");

    // Undo twice: the typed formula and the 5 go away.
    await page.getByTestId("sheet-undo").click();
    await page.getByTestId("sheet-undo").click();
    await expect(cell(page, "C5")).toHaveText("9");
    await expect(cell(page, "B3")).toHaveCount(0);
    await page.getByTestId("sheet-redo").click();
    await expect(cell(page, "B3")).toHaveText("5");

    await page.getByTestId("sheet-format").selectOption("csv");
    const { path, name } = await downloadResult(page, "orders.csv");
    expect(name).toBe("orders.csv");
    expect(readFileSync(path, "utf8")).toBe("\ufeffItem,Qty,Total,Check\r\nTea,2,6,Coffee\r\n,5,,\r\nCoffee,1,3,\r\n,Sum,9,\r\n");
  });

  test("Turkish page: pasted cells, sheets that rename with their references, and an ODS file", async ({ page }) => {
    await page.goto("/tr/tools/spreadsheet-editor/");
    await expect(page.getByTestId("sheet-tab-0")).toHaveText("Sayfa1");
    await clickCell(page, "A1");
    await paste(page, "\u00dcr\u00fcn\tAdet\r\n\u00c7ay\t3\r\nKahve\t4\r\n");
    await expect(cell(page, "A2")).toHaveText("\u00c7ay");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A1:B3");

    // Copy B2:B3 and paste it next to itself; a copied formula moves with its cells.
    await clickCell(page, "C2");
    await page.keyboard.type("=B2*10");
    await page.keyboard.press("Enter");
    await clickCell(page, "C2");
    expect(await copy(page)).toBe("30");
    await clickCell(page, "C3");
    await paste(page, "30");
    await expect(cell(page, "C3")).toHaveText("40");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("=B3*10");

    await page.getByTestId("sheet-add").click();
    await expect(page.getByTestId("sheet-tab-1")).toHaveText("Sayfa2");
    await clickCell(page, "A1");
    await page.keyboard.type("=SUM(Sayfa1!B2:B3)");
    await page.keyboard.press("Enter");
    await expect(cell(page, "A1")).toHaveText("7");

    await page.getByTestId("sheet-tab-0").click();
    await page.getByTestId("sheet-rename").click();
    await page.getByTestId("sheet-rename-input").fill("Sat\u0131\u015flar");
    await page.getByTestId("sheet-rename-input").press("Enter");
    await expect(page.getByTestId("sheet-tab-0")).toHaveText("Sat\u0131\u015flar");
    await page.getByTestId("sheet-tab-1").click();
    await clickCell(page, "A1");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("=SUM('Sat\u0131\u015flar'!B2:B3)");
    await clickCell(page, "A2");
    await page.keyboard.type("=A1+");
    await page.keyboard.press("Enter");
    await expect(cell(page, "A2")).toHaveText("#ERROR!");
    await clickCell(page, "A2");
    await expect(page.getByTestId("sheet-status")).toContainText("Bu formülde bir hata var");

    await page.getByTestId("sheet-format").selectOption("ods");
    const { path, name } = await downloadResult(page, "hesap-tablosu.ods");
    expect(name).toBe("hesap-tablosu.ods");
    const ods = readOds(new Uint8Array(readFileSync(path)));
    expect(ods.sheets.map((s) => s.name)).toEqual(["Sat\u0131\u015flar", "Sayfa2"]);
    expect(ods.sheets[0]!.rows).toEqual([
      ["\u00dcr\u00fcn", "Adet", ""],
      ["\u00c7ay", "3", "30"],
      ["Kahve", "4", "40"],
    ]);
    expect(ods.sheets[1]!.rows).toEqual([["7"], ["#ERROR!"]]);
  });

  test("sorts the rows around a cell by a column, keeping the header and row formulas, and undoes it", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    await clickCell(page, "A1");
    await paste(page, "Fruit\tQty\tPrice\tTotal\npear\t3\t2\t=B2*C2\nApple\t10\t1\t=B3*C3\nfig\t\t9\t=B4*C4\nbanana\t7\t0.5\t=B5*C5");
    await clickCell(page, "D6");
    await page.keyboard.type("=SUM(D2:D5)");
    await page.keyboard.press("Enter");
    await expect(cell(page, "D6")).toHaveText("19.5");

    // One cell selected: the block of data around it is sorted, and its first row is taken as titles.
    await clickCell(page, "B3");
    await page.getByTestId("sheet-sort-open").click();
    await expect(page.getByTestId("sheet-sort-range")).toHaveText("Sort rows of A1:D6");
    await expect(page.getByTestId("sheet-sort-key")).toBeFocused();
    await expect(page.getByTestId("sheet-sort-header")).toBeChecked();
    await expect(page.getByTestId("sheet-sort-key").locator("option:checked")).toHaveText("Qty (B)");
    await page.getByTestId("sheet-sort-desc").click();
    await expect(page.getByTestId("sheet-sort")).toHaveCount(0);
    const columnA = async () => Promise.all(["A1", "A2", "A3", "A4", "A5"].map((n) => cell(page, n).textContent()));
    // Row 6 (the sum) was part of the block: its empty Qty cell goes last, like fig's.
    expect(await columnA()).toEqual(["Fruit", "Apple", "banana", "pear", "fig"]);
    await expect(cell(page, "D2")).toHaveText("10");
    await clickCell(page, "D2");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("=B2*C2");

    // A chosen range, sorted by text in another column, no header.
    await page.getByTestId("sheet-undo").click();
    expect(await columnA()).toEqual(["Fruit", "pear", "Apple", "fig", "banana"]);
    await clickCell(page, "A2");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByTestId("sheet-sort-open").click();
    await expect(page.getByTestId("sheet-sort-range")).toHaveText("Sort rows of A2:D5");
    await expect(page.getByTestId("sheet-sort-header")).not.toBeChecked();
    await page.getByTestId("sheet-sort-key").selectOption({ label: "Column A" });
    await page.getByTestId("sheet-sort-asc").click();
    expect(await columnA()).toEqual(["Fruit", "Apple", "banana", "fig", "pear"]);
    await expect(cell(page, "D6")).toHaveText("19.5");
    // Escape closes the panel without sorting.
    await page.getByTestId("sheet-sort-open").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("sheet-sort")).toHaveCount(0);
    await expect(page.getByTestId("sheet-grid")).toBeFocused();
  });

  test("finds and replaces in the sheet, formulas included, with Ctrl+F and Ctrl+H", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    await clickCell(page, "A1");
    await paste(page, "Apple pie\tapple\nPineapple\t=LEN(A1)\nAPPLE\tpear");
    await clickCell(page, "B3");
    await page.keyboard.press("ControlOrMeta+f");
    const query = page.getByTestId("sheet-find-query");
    await expect(query).toBeFocused();
    await query.fill("apple");
    await expect(page.getByTestId("sheet-find-status")).toHaveText("– of 4");
    // Enter goes to the next match after the selected cell, wrapping to the top; Shift+Enter goes back.
    await query.press("Enter");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A1");
    await expect(page.getByTestId("sheet-find-status")).toHaveText("1 of 4");
    await query.press("Enter");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("B1");
    await query.press("Shift+Enter");
    await query.press("Shift+Enter");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A3");
    await page.getByTestId("sheet-find-case").check();
    await expect(page.getByTestId("sheet-find-status")).toHaveText("– of 2");
    await page.getByTestId("sheet-find-whole").check();
    await expect(page.getByTestId("sheet-find-status")).toHaveText("– of 1");
    await query.fill("LEN");
    await page.getByTestId("sheet-find-case").uncheck();
    await page.getByTestId("sheet-find-whole").uncheck();
    await expect(page.getByTestId("sheet-find-status")).toHaveText("– of 1");
    await query.fill("kiwi");
    await expect(page.getByTestId("sheet-find-status")).toHaveText("No matches");
    await query.press("Escape");
    await expect(page.getByTestId("sheet-find")).toHaveCount(0);
    await expect(page.getByTestId("sheet-grid")).toBeFocused();

    // Ctrl+H opens it with Replace: one cell, then all the rest in one step of undo.
    await page.keyboard.press("ControlOrMeta+h");
    await query.fill("apple");
    await page.getByTestId("sheet-replace-with").fill("plum");
    await page.getByTestId("sheet-find-next").click();
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A1");
    await page.getByTestId("sheet-replace").click();
    await expect(cell(page, "A1")).toHaveText("plum pie");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("B1");
    await expect(cell(page, "B2")).toHaveText("8");
    await page.getByTestId("sheet-replace-all").click();
    await expect(page.getByTestId("sheet-find-status")).toHaveText("Replaced in 3 cells");
    for (const [name, text] of [["A1", "plum pie"], ["B1", "plum"], ["A2", "Pineplum"], ["A3", "plum"], ["B3", "pear"]]) await expect(cell(page, name!)).toHaveText(text!);
    await page.getByTestId("sheet-find-close").click();
    await page.getByTestId("sheet-undo").click();
    await expect(cell(page, "A2")).toHaveText("Pineapple");
    await expect(cell(page, "A1")).toHaveText("plum pie");
  });

  test("changes column widths by dragging, from the Width panel and to fit the text, keeping them in files", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    // An XLSX with widths opens with them (B has none set, so the writer fitted it to "London").
    const xlsx = writeXlsx([{ name: "Sheet1", rows: [["Name", "City", "Note"], ["Ada Lovelace", "London", "x"]], widths: [25, 0, 10] }], { numbers: true, header: false });
    await page.getByTestId("file-input").setInputFiles({ name: "people.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from(xlsx) });
    await expect(cell(page, "A1")).toHaveText("Name");
    const width = async (name: string) => Math.round((await cell(page, name).boundingBox())!.width);
    expect(await width("A1")).toBe(175);
    expect(await width("B1")).toBe(56);
    expect(await width("C1")).toBe(70);

    // Dragging the edge of a column's letter, then undo.
    const handle = (await page.getByTestId("sheet-resize-A").boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 35, handle.y + handle.height / 2, { steps: 4 });
    await page.mouse.up();
    expect(await width("A1")).toBe(210);
    await page.getByTestId("sheet-undo").click();
    expect(await width("A1")).toBe(175);

    // An exact width from the panel, checked first.
    await cell(page, "B1").click();
    await page.getByTestId("sheet-width-open").click();
    await expect(page.getByTestId("sheet-width-cols")).toHaveText("Width of B (characters)");
    const input = page.getByTestId("sheet-width-input");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("8");
    await input.fill("0");
    await input.press("Enter");
    await expect(page.getByTestId("sheet-width-error")).toHaveText("Enter a width from 0.5 to 255.");
    await input.fill("30");
    await input.press("Enter");
    await expect(page.getByTestId("sheet-width")).toHaveCount(0);
    await expect(page.getByTestId("sheet-grid")).toBeFocused();
    expect(await width("B1")).toBe(210);

    // Double-clicking the edge fits the column to its text; Default width puts the editor's back.
    await clickCell(page, "C1");
    await page.getByTestId("sheet-resize-C").dblclick();
    const fitted = await width("C1");
    expect(fitted).toBeGreaterThan(30);
    expect(fitted).toBeLessThan(70);
    await cell(page, "C1").click();
    await page.getByTestId("sheet-width-open").click();
    await page.getByTestId("sheet-width-default").click();
    expect(await width("C1")).toBe(112);

    // Several selected columns change together.
    await cell(page, "A1").click();
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByTestId("sheet-width-open").click();
    await expect(page.getByTestId("sheet-width-cols")).toHaveText("Width of A:C (characters)");
    await page.getByTestId("sheet-width-input").fill("12");
    await page.getByTestId("sheet-width-apply").click();
    for (const name of ["A1", "B1", "C1"]) expect(await width(name)).toBe(84);
    // Dragging changes only the column dragged, whatever is selected.
    await page.getByTestId("sheet-grid").evaluate((el) => el.scrollTo({ left: 0 }));
    await expect(page.locator('[data-col="A"]')).toBeInViewport();
    const b = (await page.getByTestId("sheet-resize-B").boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 14, b.y + b.height / 2, { steps: 2 });
    await page.mouse.up();
    expect([await width("A1"), await width("B1"), await width("C1")]).toEqual([84, 98, 84]);

    const { path } = await downloadResult(page, "people.xlsx");
    expect(readXlsx(new Uint8Array(readFileSync(path)), { widths: true }).sheets[0]!.widths).toEqual([12, 14, 12]);
  });

  test("formats cells: bold, italic and the rest from buttons and keys, colours, fills and alignment, kept in XLSX and ODS", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    // An XLSX with formatting opens with it.
    const xlsx = writeXlsx(
      [
        {
          name: "Sheet1",
          rows: [
            ["Item", "Qty"],
            ["Tea", "3"],
            ["Coffee", "10"],
          ],
          styles: [[{ fill: "FFFF00" }], [undefined, { color: "C00000" }]],
        },
      ],
      { numbers: true, header: false },
    );
    await page.getByTestId("file-input").setInputFiles({ name: "stock.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from(xlsx) });
    await expect(cell(page, "A1")).toHaveText("Item");
    await expect(cell(page, "B2")).toHaveCSS("color", "rgb(192, 0, 0)");
    await clickCell(page, "A1");
    await page.keyboard.press("Shift+ArrowRight");
    await expect(page.getByTestId("sheet-bold")).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.press("Control+b");
    await expect(page.getByTestId("sheet-bold")).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "B1")).toHaveCSS("font-weight", "700");
    await page.getByTestId("sheet-fill-open").click();
    await page.getByTestId("sheet-swatch-DDEBF7").click();
    await expect(page.getByTestId("sheet-color-panel")).toBeHidden();
    await page.getByTestId("sheet-align-center").click();
    await expect(page.getByTestId("sheet-align-center")).toHaveAttribute("aria-pressed", "true");
    await expect(cell(page, "B1")).toHaveCSS("text-align", "center");
    await clickCell(page, "A3");
    await page.getByTestId("sheet-italic").click();
    await page.getByTestId("sheet-underline").click();
    await page.getByTestId("sheet-strike").click();
    await expect(cell(page, "A3")).toHaveCSS("font-style", "italic");
    await expect(cell(page, "A3")).toHaveCSS("text-decoration-line", "underline line-through");
    await page.getByTestId("sheet-color-open").click();
    await page.getByTestId("sheet-color-custom").fill("#1f4e79");
    await expect(cell(page, "A3")).toHaveCSS("color", "rgb(31, 78, 121)");
    // Formatting moves with its row when rows are inserted above it, and undo takes it back.
    await clickCell(page, "A1");
    await page.getByTestId("sheet-insert-rows").click();
    await expect(cell(page, "A4")).toHaveCSS("font-style", "italic");
    await page.getByTestId("sheet-undo").click();
    await expect(cell(page, "A3")).toHaveCSS("font-style", "italic");
    // Clearing formatting on B2 takes its colour away.
    await clickCell(page, "B2");
    await page.getByTestId("sheet-clear-format").click();
    await expect(cell(page, "B2")).not.toHaveCSS("color", "rgb(192, 0, 0)");

    const look = [
      [
        { bold: true, fill: "DDEBF7", align: "center" },
        { bold: true, fill: "DDEBF7", align: "center" },
      ],
      [],
      [{ italic: true, underline: true, strike: true, color: "1F4E79" }],
    ];
    let { path } = await downloadResult(page, "stock.xlsx");
    expect(readXlsx(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles).toEqual(look);
    await page.getByTestId("sheet-format").selectOption("ods");
    ({ path } = await downloadResult(page, "stock.ods"));
    expect(readOds(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles).toEqual(look);
    // The cells are white paper in the dark theme too.
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await expect(page.getByTestId("sheet-grid")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  });

  test("shows numbers in their formats, changes formats and decimal places, and keeps them in XLSX and ODS", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    const xlsx = writeXlsx([{ name: "Sheet1", rows: [["Share", "Sales"], ["0.256", "15300"]], styles: [[], [{ numFmt: "0.00%" }, { numFmt: '#,##0,"K"' }]] }], { numbers: true, header: false });
    await page.getByTestId("file-input").setInputFiles({ name: "sales.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from(xlsx) });
    await expect(cell(page, "A2")).toHaveText("25.60%");
    await expect(cell(page, "B2")).toHaveText("15K");
    // The formula bar shows the number itself; a format the menu doesn't list shows as custom.
    await clickCell(page, "B2");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("15300");
    await expect(page.getByTestId("sheet-numfmt")).toHaveValue('#,##0,"K"');
    await expect(page.getByTestId("sheet-numfmt").locator("option:checked")).toHaveText('Custom: #,##0,"K"');

    await clickCell(page, "C1");
    await page.keyboard.type("1234.5");
    await page.keyboard.press("Enter");
    await clickCell(page, "C1");
    await page.getByTestId("sheet-numfmt").selectOption("#,##0.00");
    await expect(cell(page, "C1")).toHaveText("1,234.50");
    await page.getByTestId("sheet-more-decimals").click();
    await expect(cell(page, "C1")).toHaveText("1,234.500");
    await page.getByTestId("sheet-fewer-decimals").click();
    await page.getByTestId("sheet-fewer-decimals").click();
    await expect(cell(page, "C1")).toHaveText("1,234.5");
    // A cell in General starts from the decimals its number shows.
    await clickCell(page, "D1");
    await page.keyboard.type("4.5");
    await page.keyboard.press("Enter");
    await clickCell(page, "D1");
    await page.getByTestId("sheet-more-decimals").click();
    await expect(cell(page, "D1")).toHaveText("4.50");
    await page.getByTestId("sheet-numfmt").selectOption('"$"#,##0.00');
    await expect(cell(page, "D1")).toHaveText("$4.50");
    await page.getByTestId("sheet-undo").click();
    await expect(cell(page, "D1")).toHaveText("4.50");
    await page.getByTestId("sheet-numfmt").selectOption("");
    await expect(cell(page, "D1")).toHaveText("4.5");

    const codes = (styles: ({ numFmt?: string } | undefined)[][] | undefined) => styles?.map((row) => row.map((st) => st?.numFmt));
    let { path } = await downloadResult(page, "sales.xlsx");
    expect(codes(readXlsx(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles)).toEqual([
      [undefined, undefined, "#,##0.0"],
      ["0.00%", '#,##0,"K"'],
    ]);
    await page.getByTestId("sheet-format").selectOption("ods");
    ({ path } = await downloadResult(page, "sales.ods"));
    expect(codes(readOds(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles)).toEqual([
      [undefined, undefined, "#,##0.0"],
      ["0.00%", '#,##0,"K"'],
    ]);
  });

  test("shows dates and times in their formats, month names in the page's language, and keeps them in XLSX and ODS", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    await clickCell(page, "A1");
    await page.keyboard.type("2024-03-01");
    await page.keyboard.press("Tab");
    await page.keyboard.type("14:30:00");
    await page.keyboard.press("Tab");
    await page.keyboard.type("=A1+1");
    await page.keyboard.press("Enter");
    await expect(cell(page, "C1")).toHaveText("45353");

    await clickCell(page, "A1");
    await page.getByTestId("sheet-numfmt").selectOption("d mmmm yyyy");
    await expect(cell(page, "A1")).toHaveText("1 March 2024");
    await expect(page.getByTestId("sheet-formula")).toHaveValue("2024-03-01");
    // Decimal places don't change a date.
    await page.getByTestId("sheet-more-decimals").click();
    await expect(cell(page, "A1")).toHaveText("1 March 2024");
    await clickCell(page, "B1");
    await page.getByTestId("sheet-numfmt").selectOption("h:mm AM/PM");
    await expect(cell(page, "B1")).toHaveText("2:30 PM");
    await clickCell(page, "C1");
    await page.getByTestId("sheet-numfmt").selectOption("dd.mm.yyyy");
    await expect(cell(page, "C1")).toHaveText("02.03.2024");

    const codes = (styles: ({ numFmt?: string } | undefined)[][] | undefined) => styles?.map((row) => row.map((st) => st?.numFmt));
    let { path } = await downloadResult(page, "dates.xlsx");
    const xlsx = readXlsx(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!;
    expect(xlsx.rows).toEqual([["2024-03-01", "14:30:00", "2024-03-02"]]);
    expect(codes(xlsx.styles)).toEqual([["d mmmm yyyy", "h:mm AM/PM", "dd.mm.yyyy"]]);
    await page.getByTestId("sheet-format").selectOption("ods");
    ({ path } = await downloadResult(page, "dates.ods"));
    expect(codes(readOds(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles)).toEqual([["d mmmm yyyy", "h:mm AM/PM", "dd.mm.yyyy"]]);

    // Opened in Turkish, the month is named in Turkish.
    await page.goto("/tr/tools/spreadsheet-editor/");
    await page.getByTestId("file-input").setInputFiles(path);
    await expect(cell(page, "A1")).toHaveText("1 Mart 2024");
    await expect(cell(page, "B1")).toHaveText("2:30 PM");
  });

  test("merges cells keeping the top-left value, steps over them as Excel does, and keeps them in XLSX and ODS", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    const xlsx = writeXlsx([{ name: "Sheet1", rows: [["Report", "", ""], ["Item", "Q1", "Q2"], ["Tea", "4", "5"], ["Coffee", "7", "8"]], merges: [{ top: 0, left: 0, bottom: 0, right: 2 }] }], { numbers: true, header: false });
    await page.getByTestId("file-input").setInputFiles({ name: "report.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from(xlsx) });
    await expect(cell(page, "A1")).toHaveAttribute("aria-colspan", "3");
    await expect(cell(page, "B1")).toHaveCount(0);
    const a1 = (await cell(page, "A1").boundingBox())!;
    const a2 = (await cell(page, "A2").boundingBox())!;
    expect(Math.abs(a1.width - a2.width * 3)).toBeLessThan(2);

    // A click inside a merged cell selects it, arrow keys step over it, and a selection grows over it.
    await clickCell(page, "B1");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A1");
    await expect(page.getByTestId("sheet-merge")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("D1");
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A1");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.getByTestId("sheet-namebox")).toHaveValue("A1:C2");

    // Merging keeps the top-left value, centred; undo brings the others back.
    await clickCell(page, "B3");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByTestId("sheet-merge").click();
    await expect(cell(page, "B3")).toHaveAttribute("aria-rowspan", "2");
    await expect(cell(page, "B3")).toHaveText("4");
    await expect(cell(page, "B3")).toHaveCSS("text-align", "center");
    await expect(cell(page, "C4")).toHaveCount(0);
    await page.getByTestId("sheet-undo").click();
    await expect(cell(page, "C4")).toHaveText("8");
    await page.getByTestId("sheet-redo").click();
    await expect(cell(page, "C4")).toHaveCount(0);

    // Rows with merged cells can't be sorted.
    await clickCell(page, "A2");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByTestId("sheet-sort-open").click();
    await expect(page.getByTestId("sheet-sort-merged")).toBeVisible();
    await expect(page.getByTestId("sheet-sort-asc")).toBeDisabled();
    await page.getByTestId("sheet-sort-cancel").click();

    // Inserted rows move the merged cells with them.
    await clickCell(page, "A1");
    await page.getByTestId("sheet-insert-rows").click();
    await expect(cell(page, "A2")).toHaveAttribute("aria-colspan", "3");
    await expect(cell(page, "A2")).toHaveText("Report");

    const ranges = (sheet: { merges?: MergedRange[] }) => sheet.merges?.map(rangeRef);
    let { path } = await downloadResult(page, "merged.xlsx");
    expect(ranges(readXlsx(new Uint8Array(readFileSync(path)), { merges: true }).sheets[0]!)).toEqual(["A2:C2", "B4:C5"]);
    await page.getByTestId("sheet-format").selectOption("ods");
    ({ path } = await downloadResult(page, "merged.ods"));
    expect(ranges(readOds(new Uint8Array(readFileSync(path)), { merges: true }).sheets[0]!)).toEqual(["A2:C2", "B4:C5"]);

    // A merged cell split again.
    await clickCell(page, "C2");
    await page.getByTestId("sheet-merge").click();
    await expect(cell(page, "A2")).not.toHaveAttribute("aria-colspan");
    await expect(page.getByTestId("sheet-merge")).toHaveAttribute("aria-pressed", "false");
  });

  test("draws borders from the borders panel in a line and colour, and keeps them in XLSX and ODS", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    await clickCell(page, "A1");
    await paste(page, "Item\tQty\nTea\t4\nCoffee\t7");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByTestId("sheet-border-open").click();
    await page.getByTestId("sheet-border-all").click();
    await expect(page.getByTestId("sheet-border-panel")).toHaveCount(0);
    await expect(page.locator('[data-edge="B3-borderRight"]')).toHaveCSS("border-left-width", "1px");

    // A medium blue line under the header row.
    await clickCell(page, "A1");
    await page.keyboard.press("Shift+ArrowRight");
    await page.getByTestId("sheet-border-open").click();
    await page.getByTestId("sheet-border-line").selectOption("medium");
    await page.getByTestId("sheet-border-color").selectOption("0070C0");
    await page.getByTestId("sheet-border-bottom").click();
    const under = page.locator('[data-edge="B1-borderBottom"]');
    await expect(under).toHaveCSS("border-top-width", "2px");
    await expect(under).toHaveCSS("border-top-color", "rgb(0, 112, 192)");

    // No border takes the cell's own lines away; Ctrl+Z brings them back.
    await clickCell(page, "B3");
    await page.getByTestId("sheet-border-open").click();
    await page.getByTestId("sheet-border-none").click();
    await expect(page.locator('[data-edge="B3-borderRight"]')).toHaveCount(0);
    await page.getByTestId("sheet-undo").click();
    await expect(page.locator('[data-edge="B3-borderRight"]')).toHaveCount(1);

    const thin = { borderTop: "thin", borderBottom: "thin", borderLeft: "thin", borderRight: "thin" };
    const header = { ...thin, borderBottom: "medium 0070C0" };
    const expected = [[header, header], [thin, thin], [thin, thin]];
    let { path } = await downloadResult(page, "borders.xlsx");
    expect(readXlsx(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles).toEqual(expected);
    await page.getByTestId("sheet-format").selectOption("ods");
    ({ path } = await downloadResult(page, "borders.ods"));
    expect(readOds(new Uint8Array(readFileSync(path)), { styles: true }).sheets[0]!.styles).toEqual(expected);
  });

  test("has no serious accessibility problems while editing", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    await clickCell(page, "A1");
    await page.keyboard.type("12");
    await page.keyboard.press("Enter");
    await page.keyboard.type("=A1/0");
    await page.keyboard.press("Enter");
    await clickCell(page, "A1");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("F2");
    await expect(page.getByTestId("sheet-cell-input")).toBeFocused();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.getByTestId("sheet-fill-open").click();
    await expect(page.getByTestId("sheet-color-panel")).toBeVisible();
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    await page.getByTestId("sheet-border-open").click();
    await expect(page.getByTestId("sheet-border-panel")).toBeVisible();
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
  });

  test("opens CSV formulas as Excel does, and refuses files that aren't spreadsheets", async ({ page }) => {
    await page.goto("/en/tools/spreadsheet-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "prices.csv", mimeType: "text/csv", buffer: Buffer.from("item;price;double\nTea;3,5;=B2*2\n'note;007;\n") });
    await expect(page.getByTestId("sheet-tab-0")).toHaveText("prices");
    await expect(cell(page, "C2")).toHaveText("#VALUE!");
    await expect(cell(page, "A3")).toHaveText("'note");
    await expect(cell(page, "B3")).toHaveText("007");
    await clickCell(page, "B2");
    await page.keyboard.type("3.5");
    await page.keyboard.press("Enter");
    await expect(cell(page, "C2")).toHaveText("7");
    await page.getByTestId("file-input").setInputFiles({ name: "photo.xlsx", mimeType: XLSX_MIME, buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0]) });
    await expect(page.getByTestId("sheet-error")).toBeVisible();
    await page.getByTestId("file-input").setInputFiles({ name: "image.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0]) });
    await expect(page.getByTestId("sheet-error")).toHaveText(/image\.png isn't a spreadsheet this editor can open/);
  });
});
