import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { assertNoFileUpload, downloadResult, fixture, readPdf, recordRequests } from "./helpers";

const TOOL = "/en/tools/annotate-pdf/";

/** Drags across the page preview between two points given as shares of its size. */
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const surface = page.getByTestId("annotate-surface");
  await surface.scrollIntoViewIfNeeded();
  const box = (await surface.boundingBox())!;
  await page.mouse.move(box.x + box.width * from[0], box.y + box.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * ((from[0] + to[0]) / 2), box.y + box.height * ((from[1] + to[1]) / 2) + 5, { steps: 4 });
  await page.mouse.move(box.x + box.width * to[0], box.y + box.height * to[1], { steps: 4 });
  await page.mouse.up();
}

async function annotations(path: string) {
  const doc = await getDocument({ data: new Uint8Array(readFileSync(path)), verbosity: 0 }).promise;
  const out: { page: number; subtype: string; contents: string }[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    for (const a of await (await doc.getPage(i)).getAnnotations()) out.push({ page: i, subtype: a.subtype as string, contents: (a.contentsObj as { str: string } | undefined)?.str ?? "" });
  }
  return { doc, out };
}

test.describe("Annotate PDF", () => {
  test("highlights, draws, boxes, points and notes, saved as real annotations, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("a-2-pages.pdf"));
    await expect(page.getByTestId("annotate-page")).toHaveText("Page 1 of 2");
    await expect(page.getByTestId("annotate-pages-line")).toHaveText("No annotations yet.");

    await drag(page, [0.1, 0.1], [0.6, 0.15]);
    await page.getByTestId("annotate-tool-ink").click();
    await expect(page.getByTestId("annotate-hint")).toContainText("draw freehand");
    await drag(page, [0.2, 0.5], [0.5, 0.6]);
    await page.getByTestId("annotate-tool-arrow").click();
    await page.getByTestId("annotate-color-red").click();
    await drag(page, [0.7, 0.7], [0.9, 0.9]);
    await page.getByTestId("annotate-tool-note").click();
    const surface = page.getByTestId("annotate-surface");
    await surface.click({ position: { x: 40, y: 40 } });
    await page.getByTestId("annotate-note-text").fill("Kontrol edin: ğüşİ — проверьте");
    await page.getByTestId("annotate-note-add").click();
    await expect(page.getByTestId("annotate-note-marker")).toHaveCount(1);
    await expect(page.getByTestId("annotate-list").getByRole("listitem")).toHaveText(["1. Highlight", "2. Pen", "3. Arrow", "4. Note — Kontrol edin: ğüşİ — проверьте"]);

    // A rectangle on page 2, then remove it and add an ellipse instead; undo removes the last mark.
    await page.getByRole("button", { name: "Next page" }).click();
    await page.getByTestId("annotate-tool-rect").click();
    await drag(page, [0.2, 0.2], [0.5, 0.4]);
    await page.getByTestId("annotate-remove").click();
    await expect(page.getByText("No annotations on this page yet.")).toBeVisible();
    await page.getByTestId("annotate-tool-ellipse").click();
    await drag(page, [0.3, 0.3], [0.6, 0.5]);
    await page.getByTestId("annotate-tool-rect").click();
    await drag(page, [0.1, 0.6], [0.3, 0.8]);
    await page.getByTestId("annotate-undo").click();
    await expect(page.getByTestId("annotate-list").getByRole("listitem")).toHaveText(["1. Ellipse"]);
    await expect(page.getByTestId("annotate-pages-line")).toHaveText("Annotations on pages 1, 2");

    await page.getByTestId("annotate-run").click();
    await expect(page.getByRole("heading", { name: "Your annotated PDF is ready" })).toBeFocused();
    await expect(page.getByTestId("annotate-summary")).toContainText("Annotations: 5 · pages: 2 of 2");
    const { path, name } = await downloadResult(page, "annotated.pdf");
    expect(name).toBe("a-2-pages-annotated.pdf");
    const { out } = await annotations(path);
    expect(out.map((a) => `${a.page}:${a.subtype}`)).toEqual(["1:Highlight", "1:Ink", "1:Line", "1:Text", "2:Circle"]);
    expect(out[3]!.contents).toBe("Kontrol edin: ğüşİ — проверьте");
    // The page text itself is untouched.
    expect((await readPdf(path)).pageTexts).toEqual(["A-1", "A-2"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("can draw the marks into the page, goes back to editing, and refuses locked files", async ({ page }) => {
    await page.goto(TOOL);
    await page.getByTestId("file-input").setInputFiles(fixture("c-1-page.pdf"));
    await page.getByTestId("annotate-tool-rect").click();
    await page.getByTestId("annotate-width").selectOption("thick");
    await drag(page, [0.2, 0.2], [0.7, 0.5]);
    await page.getByTestId("annotate-out-flatten").check();
    await page.getByTestId("annotate-run").click();
    await expect(page.getByTestId("annotate-summary")).toContainText("Annotations: 1 · pages: 1 of 1");
    const { path } = await downloadResult(page, "flat.pdf");
    const { doc, out } = await annotations(path);
    expect(out).toEqual([]);
    const ops = await (await doc.getPage(1)).getOperatorList();
    expect(ops.fnArray.filter((f) => f === OPS.paintFormXObjectBegin).length).toBeGreaterThanOrEqual(1);
    await page.getByTestId("annotate-back").click();
    await expect(page.getByTestId("annotate-pages-line")).toHaveText("Annotations on pages 1");
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await expect(page.getByTestId("annotate-error")).toBeVisible();
  });
});
