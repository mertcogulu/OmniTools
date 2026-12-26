import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { docxToText, readDocx, type Paragraph, type Table } from "../../tools/office/docx";
import { writeDocx } from "../../tools/office/docx-writer";
import { readOdt } from "../../tools/office/odt";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// 2×1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64");

async function paste(page: Page, html: string, text: string) {
  await page.getByTestId("doc-editor").evaluate(
    (el, [h, t]) => {
      const data = new DataTransfer();
      data.setData("text/html", h!);
      data.setData("text/plain", t!);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [html, text],
  );
}
/** A run's text and the formatting it has, without the keys a reader sets to false. */
const runs = (p: Paragraph) => p.runs.map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => v || k === "text")));
const paragraphs = (blocks: (Paragraph | Table)[]) => blocks.filter((b): b is Paragraph => b.type === "p" && b.runs.length > 0);

test.describe("Document editor", () => {
  test("typing and formatting a document, then saving a DOCX that keeps it, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/docx-visual-editor/");
    const editor = page.getByTestId("doc-editor");
    await editor.click();
    await page.getByTestId("doc-style").selectOption("h1");
    await page.keyboard.type("Report");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("doc-style")).toHaveValue("p");
    await page.keyboard.type("Plain and ");
    await page.getByTestId("doc-bold").click();
    await expect(page.getByTestId("doc-bold")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.type("bold");
    await page.getByTestId("doc-bold").click();
    await page.keyboard.type(" text.");
    await page.keyboard.press("Enter");
    await page.getByTestId("doc-bullets").click();
    await page.keyboard.type("One");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Two");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Visit ");
    await page.getByTestId("doc-link").click();
    await page.getByTestId("doc-link-url").fill("javascript:alert(1)");
    await page.getByTestId("doc-link-apply").click();
    await expect(page.getByTestId("doc-link-error")).toHaveText("Enter a web address (https://\u2026) or an email address.");
    await page.getByTestId("doc-link-url").fill("example.com");
    await page.getByTestId("doc-link-url").press("Enter");
    await expect(editor.locator("a")).toHaveAttribute("href", "https://example.com");

    await page.getByTestId("doc-table").click();
    await page.getByTestId("doc-table-rows").fill("2");
    await page.getByTestId("doc-table-cols").fill("2");
    await page.getByTestId("doc-table-insert").click();
    await expect(editor.locator("td")).toHaveCount(4);
    await editor.locator("td").nth(0).click();
    await page.keyboard.type("Name");
    await editor.locator("td").nth(1).click();
    await page.keyboard.type("Value");
    await page.getByTestId("doc-addRow").click();
    await expect(editor.locator("tr")).toHaveCount(3);
    await expect(page.getByTestId("doc-stats")).toHaveText("12 words \u00b7 66 characters");

    const { path, name } = await downloadResult(page, "document.docx");
    expect(name).toBe("document.docx");
    const doc = readDocx(new Uint8Array(readFileSync(path)));
    const paras = paragraphs(doc.blocks);
    expect(paras[0]).toMatchObject({ heading: 1, runs: [{ text: "Report" }] });
    expect(runs(paras[1]!)).toEqual([{ text: "Plain and " }, { text: "bold", bold: true }, { text: " text." }]);
    expect(paras.slice(2, 4).map((p) => [p.list?.ordered, p.runs.map((r) => r.text).join("")])).toEqual([
      [false, "One"],
      [false, "Two"],
    ]);
    expect(runs(paras[4]!)).toEqual([{ text: "Visit " }, { text: "https://example.com", href: "https://example.com" }]);
    const table = doc.blocks.find((b): b is Table => b.type === "table")!;
    expect(table.rows.map((r) => r.cells.map((c) => paragraphs(c.blocks).map((p) => p.runs[0]!.text).join("")))).toEqual([
      ["Name", "Value"],
      ["", ""],
      ["", ""],
    ]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("opens a DOCX with a picture, then saves it as ODT and as a web page", async ({ page }) => {
    const docx = Buffer.from(
      writeDocx(
        [
          { type: "p", heading: 2, runs: [{ text: "Quarterly notes" }] },
          { type: "p", heading: 0, align: "center", runs: [{ text: "Centred " }, { text: "italic", italic: true }, { text: "", image: { path: "chart", alt: "Chart" } }] },
          { type: "p", heading: 0, list: { ordered: true, level: 0, numId: "1" }, runs: [{ text: "First" }] },
          { type: "p", heading: 0, list: { ordered: true, level: 1, numId: "1" }, runs: [{ text: "Nested" }] },
        ],
        new Map([["chart", new Uint8Array(PNG)]]),
        { font: "Arial", size: 11, title: "Notes 2026" },
      ),
    );
    await page.goto("/en/tools/docx-visual-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "notes.docx", mimeType: DOCX_MIME, buffer: docx });
    await expect(page.getByTestId("doc-opened")).toHaveText("notes.docx opened.");
    const editor = page.getByTestId("doc-editor");
    await expect(editor.locator("h2")).toHaveText("Quarterly notes");
    await expect(editor.locator("p").first()).toHaveAttribute("style", "text-align: center");
    await expect(editor.locator("img")).toHaveAttribute("alt", "Chart");
    await expect(editor.locator("ol ol li")).toHaveText("Nested");
    await expect(page.getByTestId("doc-title")).toHaveValue("Notes 2026");

    // Add to the end of the heading, then save as ODT.
    await editor.locator("h2").click();
    await editor.locator("h2").evaluate((h) => {
      const range = document.createRange();
      range.selectNodeContents(h);
      range.collapse(false);
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    });
    await page.keyboard.type(" (draft)");
    await page.getByTestId("doc-format").selectOption("odt");
    const odt = await downloadResult(page, "notes.odt");
    expect(odt.name).toBe("notes.odt");
    const back = readOdt(new Uint8Array(readFileSync(odt.path)));
    expect(back.title).toBe("Notes 2026");
    expect(docxToText(back, { listMarkers: true })).toBe("Quarterly notes (draft)\nCentred italic\n1. First\n  1. Nested\n");
    expect(back.media).toHaveLength(1);

    await page.getByTestId("doc-format").selectOption("html");
    const html = await downloadResult(page, "notes.html");
    expect(html.name).toBe("notes.html");
    const page2 = readFileSync(html.path, "utf8");
    expect(page2).toContain("<title>Notes 2026</title>");
    expect(page2).toContain("<h2>Quarterly notes (draft)</h2>");
    expect(page2).toContain('<p style="text-align: center">Centred <i>italic</i><img src="data:image/png;base64,');
    expect(page2).toContain("<ol><li>First<ol><li>Nested</li></ol></li></ol>");
  });

  test("Turkish page: pasting from a word processor keeps the structure and drops the rest, then saves text", async ({ page }) => {
    await page.goto("/tr/tools/docx-visual-editor/");
    const editor = page.getByTestId("doc-editor");
    await editor.click();
    await paste(
      page,
      '<html><head><style>.x{color:red}</style></head><body><h1 class="MsoTitle" style="color:red">Toplantı notları</h1><p style="font-family:Calibri" onclick="alert(1)">Katılımcılar: <b>Ayşe</b> ve <i>Mehmet</i>.</p><ol><li>Bütçe</li><li>Takvim</li></ol><script>alert(1)</script><p><a href="javascript:alert(1)">tehlikeli</a> <a href="https://example.com/rapor">rapor</a></p></body></html>',
      "Toplantı notları",
    );
    await expect(editor.locator("h1")).toHaveText("Toplantı notları");
    const html = await editor.innerHTML();
    expect(html).not.toMatch(/style=|class=|onclick|script|javascript/);
    await expect(editor.locator("a")).toHaveCount(1);
    await expect(editor.locator("ol li")).toHaveCount(2);
    await expect(page.getByTestId("doc-stats")).toHaveText("10 kelime \u00b7 71 karakter");

    // Undo removes the paste.
    await page.getByTestId("doc-undo").click();
    await expect(editor.locator("h1")).toHaveCount(0);
    await page.getByTestId("doc-redo").click();
    await expect(editor.locator("h1")).toHaveText("Toplantı notları");

    await page.getByTestId("doc-format").selectOption("txt");
    const { path, name } = await downloadResult(page, "belge.txt");
    expect(name).toBe("belge.txt");
    expect(readFileSync(path, "utf8")).toBe("Toplantı notları\nKatılımcılar: Ayşe ve Mehmet.\n1. Bütçe\n2. Takvim\ntehlikeli rapor\n");
  });

  test("finds and replaces text with Ctrl+F and Ctrl+H, across formatting, keeping it", async ({ page }) => {
    await page.goto("/en/tools/docx-visual-editor/");
    const editor = page.getByTestId("doc-editor");
    await editor.click();
    await paste(page, "<h1>The cat report</h1><p>One <b>ca</b>t, two cats and a Cat.</p><ul><li>concatenate</li></ul>", "");
    await page.keyboard.press("ControlOrMeta+f");
    const query = page.getByTestId("doc-find-query");
    const status = page.getByTestId("doc-find-status");
    await expect(query).toBeFocused();
    await query.fill("cat");
    // The caret is at the end, so the first match after it is the first of all.
    await expect(status).toHaveText("1 of 5");
    await query.press("Enter");
    await expect(status).toHaveText("2 of 5");
    await query.press("Shift+Enter");
    await query.press("Shift+Enter");
    await expect(status).toHaveText("5 of 5");
    await page.getByTestId("doc-find-case").check();
    await expect(status).toHaveText("4 of 4");
    await page.getByTestId("doc-find-case").uncheck();
    await page.getByTestId("doc-find-whole").check();
    await expect(status).toHaveText("1 of 3");
    await query.fill("dog");
    await expect(status).toHaveText("No matches");
    await query.fill("cat");
    // Escape goes back to the document with the match selected.
    await query.press("Escape");
    await expect(page.getByTestId("doc-find-bar")).toHaveCount(0);
    await expect(editor).toBeFocused();
    expect(await page.evaluate(() => document.getSelection()!.toString())).toBe("cat");

    await page.keyboard.press("ControlOrMeta+h");
    await expect(status).toHaveText("1 of 3");
    await page.getByTestId("doc-replace-with").fill("dog");
    await page.getByTestId("doc-replace").click();
    await expect(editor.locator("h1")).toHaveText("The dog report");
    await expect(status).toHaveText("1 of 2");
    await page.getByTestId("doc-replace-all").click();
    await expect(status).toHaveText("Replaced 2");
    const text = async () => (await editor.innerText()).replace(/\u00a0/g, " ");
    expect(await text()).toContain("One dog, two cats and a dog.");
    // The match that ran across bold and plain text became bold, like its first letter.
    await expect(editor.locator("b")).toHaveText("dog");
    // Each replacement is a step of undo: the last one made (the first match) comes back first.
    await page.getByTestId("doc-undo").click();
    expect(await text()).toContain("One cat, two cats and a dog.");
    await expect(status).toHaveText("1 of 1");
    await page.getByTestId("doc-find-close").click();
    await expect(page.getByTestId("doc-find-bar")).toHaveCount(0);

    const { path } = await downloadResult(page, "document.docx");
    const saved = docxToText(readDocx(new Uint8Array(readFileSync(path)))).replace(/\u00a0/g, " ");
    expect(saved).toContain("The dog report");
    expect(saved).toContain("One cat, two cats and a dog.");
    expect(saved).toContain("concatenate");
  });

  test("colours and highlights text, keeping them in the saved DOCX and when it is opened again, on a white page in either theme", async ({ page }) => {
    await page.goto("/en/tools/docx-visual-editor/");
    const editor = page.getByTestId("doc-editor");
    await editor.click();
    await page.keyboard.type("Plain red marked blue.");
    /** Selects the first occurrence of a word on the page. */
    const select = (word: string) =>
      editor.evaluate((el, w) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const at = n.textContent!.indexOf(w);
          if (at < 0) continue;
          const r = document.createRange();
          r.setStart(n, at);
          r.setEnd(n, at + w.length);
          getSelection()!.removeAllRanges();
          getSelection()!.addRange(r);
          return;
        }
      }, word);

    await select("red");
    await page.getByTestId("doc-color").click();
    await expect(page.getByTestId("doc-color-panel")).toBeVisible();
    await page.getByTestId("doc-swatch-C00000").click();
    await expect(page.getByTestId("doc-color-panel")).toBeHidden();
    await expect(editor.getByText("red", { exact: true })).toHaveCSS("color", "rgb(192, 0, 0)");
    await select("marked");
    await page.getByTestId("doc-highlight").click();
    await expect(page.getByTestId("doc-color-none")).toHaveText("No highlight");
    await page.getByTestId("doc-swatch-FFFF00").click();
    await expect(editor.getByText("marked", { exact: true })).toHaveCSS("background-color", "rgb(255, 255, 0)");
    // A colour of one's own, applied when the picker closes.
    await select("blue");
    await page.getByTestId("doc-color").click();
    await page.getByTestId("doc-color-custom").fill("#1f4e79");
    await expect(editor.getByText("blue", { exact: true })).toHaveCSS("color", "rgb(31, 78, 121)");
    // Automatic takes a colour away again.
    await select("Plain");
    await page.getByTestId("doc-color").click();
    await page.getByTestId("doc-swatch-C00000").click();
    await select("Plain");
    await page.getByTestId("doc-color").click();
    await page.getByTestId("doc-color-none").click();

    const { path } = await downloadResult(page, "document.docx");
    const saved = readFileSync(path);
    const doc = readDocx(new Uint8Array(saved));
    expect(runs(paragraphs(doc.blocks)[0]!)).toEqual([
      { text: "Plain " },
      { text: "red", color: "C00000" },
      { text: " " },
      { text: "marked", highlight: "FFFF00" },
      { text: " " },
      { text: "blue", color: "1F4E79" },
      { text: "." },
    ]);

    await page.reload();
    await page.getByTestId("file-input").setInputFiles({ name: "colours.docx", mimeType: DOCX_MIME, buffer: saved });
    await expect(page.getByTestId("doc-opened")).toHaveText("colours.docx opened.");
    await expect(editor.getByText("red", { exact: true })).toHaveCSS("color", "rgb(192, 0, 0)");
    await expect(editor.getByText("marked", { exact: true })).toHaveCSS("background-color", "rgb(255, 255, 0)");
    // The page stays white paper with dark text in the dark theme.
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await expect(editor).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(editor.getByText("Plain", { exact: false })).toHaveCSS("color", "rgb(21, 21, 28)");
  });

  test("sizes text from the size menu, keeping the sizes in the saved DOCX and taking an opened file's own size", async ({ page }) => {
    await page.goto("/en/tools/docx-visual-editor/");
    const editor = page.getByTestId("doc-editor");
    await editor.click();
    await page.keyboard.type("Body text with a big word and small print.");
    // The page is drawn in the document's size (11 points).
    await expect(editor).toHaveCSS("font-size", /^14\.66/);
    const select = (word: string) =>
      editor.evaluate((el, w) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const at = n.textContent!.indexOf(w);
          if (at < 0) continue;
          const r = document.createRange();
          r.setStart(n, at);
          r.setEnd(n, at + w.length);
          getSelection()!.removeAllRanges();
          getSelection()!.addRange(r);
          return;
        }
      }, word);
    const menu = page.getByTestId("doc-font-size");
    await expect(menu.locator("option").nth(3)).toHaveText("Document size (11 pt)");
    await select("big");
    await menu.selectOption("6");
    await expect(editor.getByText("big", { exact: true })).toHaveCSS("font-size", "32px");
    await select("small print");
    await menu.selectOption("1");
    await expect(editor.getByText("small print", { exact: true })).toHaveCSS("font-size", /^10\.66/);
    // The menu shows the size of the text at the caret.
    await select("big");
    await expect(menu.locator("option").first()).toHaveText("24 pt");

    const { path } = await downloadResult(page, "document.docx");
    const saved = readFileSync(path);
    expect(runs(paragraphs(readDocx(new Uint8Array(saved)).blocks)[0]!)).toEqual([{ text: "Body text with a " }, { text: "big", size: 24 }, { text: " word and " }, { text: "small print", size: 8 }, { text: "." }]);

    // A file written in 12 points opens in its own size, with its larger text kept.
    const twelve = writeDocx([{ type: "p", heading: 0, runs: [{ text: "Twelve point body text, " }, { text: "twenty", size: 20 }] }], new Map(), { font: "Calibri", size: 12 });
    await page.reload();
    await page.getByTestId("file-input").setInputFiles({ name: "twelve.docx", mimeType: DOCX_MIME, buffer: Buffer.from(twelve) });
    await expect(page.getByTestId("doc-size")).toHaveValue("12");
    await expect(editor).toHaveCSS("font-size", "16px");
    await expect(editor.getByText("twenty", { exact: true })).toHaveCSS("font-size", /^26\.66/);
  });

  test("sets fonts from the font menu, keeping them in the saved DOCX and taking an opened file's own font", async ({ page }) => {
    await page.goto("/en/tools/docx-visual-editor/");
    const editor = page.getByTestId("doc-editor");
    await editor.click();
    await page.keyboard.type("Body text with a Georgia word.");
    const select = (word: string) =>
      editor.evaluate((el, w) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const at = n.textContent!.indexOf(w);
          if (at < 0) continue;
          const r = document.createRange();
          r.setStart(n, at);
          r.setEnd(n, at + w.length);
          getSelection()!.removeAllRanges();
          getSelection()!.addRange(r);
          return;
        }
      }, word);
    const menu = page.getByTestId("doc-font-name");
    await expect(menu.locator("option").nth(1)).toHaveText("Document font (Calibri)");
    await select("Georgia");
    await menu.selectOption("Georgia");
    await expect(editor.getByText("Georgia", { exact: true })).toHaveCSS("font-family", "Georgia");
    await expect(menu.locator("option").first()).toHaveText("Georgia");

    const { path } = await downloadResult(page, "document.docx");
    expect(runs(paragraphs(readDocx(new Uint8Array(readFileSync(path))).blocks)[0]!)).toEqual([{ text: "Body text with a " }, { text: "Georgia", font: "Georgia" }, { text: " word." }]);

    // A file written in a font the menus don't list opens in it, with text in other fonts kept.
    const garamond = writeDocx([{ type: "p", heading: 0, runs: [{ text: "Garamond body text, " }, { text: "Arial", font: "Arial" }] }], new Map(), { font: "Garamond", size: 11 });
    await page.reload();
    await page.getByTestId("file-input").setInputFiles({ name: "garamond.docx", mimeType: DOCX_MIME, buffer: Buffer.from(garamond) });
    await expect(page.getByTestId("doc-font")).toHaveValue("Garamond");
    await expect(editor).toHaveCSS("font-family", "Garamond, sans-serif");
    await expect(editor.getByText("Arial", { exact: true })).toHaveCSS("font-family", "Arial");
    // The document's font, chosen for text in another font, follows the document.
    await select("Arial");
    await menu.selectOption("inherit");
    await expect(editor.getByText("Arial", { exact: true })).toHaveCSS("font-family", "Garamond, sans-serif");
    const { path: again } = await downloadResult(page, "garamond.docx");
    const doc = readDocx(new Uint8Array(readFileSync(again)));
    expect(doc.font).toBe("Garamond");
    expect(runs(paragraphs(doc.blocks)[0]!)).toEqual([{ text: "Garamond body text, Arial" }]);
  });

  test("is accessible while a document is being edited", async ({ page }) => {
    await page.goto("/en/tools/docx-visual-editor/");
    await page.getByTestId("doc-editor").click();
    await page.keyboard.type("Hello");
    await page.getByTestId("doc-table").click();
    await page.getByTestId("doc-table-insert").click();
    await page.getByTestId("doc-editor").locator("td").first().click();
    await expect(page.getByTestId("doc-addRow")).toBeVisible();
    await page.getByTestId("doc-link").click();
    let results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.getByTestId("doc-color").click();
    await expect(page.getByTestId("doc-color-panel")).toBeVisible();
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
    await page.getByTestId("doc-find").click();
    await page.getByTestId("doc-find-query").fill("Hello");
    await expect(page.getByTestId("doc-find-status")).toHaveText("1 of 1");
    results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations).toEqual([]);
  });

  test("refuses files that aren't documents", async ({ page }) => {
    await page.goto("/en/tools/docx-visual-editor/");
    await page.getByTestId("file-input").setInputFiles({ name: "broken.docx", mimeType: DOCX_MIME, buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0]) });
    await expect(page.getByTestId("doc-error")).toContainText("broken.docx");
    await page.getByTestId("file-input").setInputFiles({ name: "image.png", mimeType: "image/png", buffer: PNG });
    await expect(page.getByTestId("doc-error")).toHaveText("image.png isn't a document this editor can open (DOCX, ODT, DOC, RTF, HTML, Markdown or text).");
  });
});
