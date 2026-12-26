import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { writeCfb } from "@/tools/office/cfb";
import { readOdp } from "@/tools/office/odp";
import { readPptx } from "@/tools/office/pptx";
import type { PptxTable, PptxTextBox } from "@/tools/office/pptx-writer";
import { buildSampleOdp } from "../unit/odp-builder";
import { buildSamplePptx } from "../unit/pptx-builder";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const ODP_MIME = "application/vnd.oasis.opendocument.presentation";
const words = (t: PptxTextBox) => t.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("|");

test.describe("PPTX and ODP conversion", () => {
  test("PPTX to ODP keeps slides, styles, tables, notes and hidden slides", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/pptx-to-odp/");
    await page.getByTestId("file-input").setInputFiles({ name: "review.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(buildSamplePptx()) });
    await expect(page.getByTestId("ppt-stats")).toHaveText("4 slides · 1 pictures · 1 tables · 1 with notes");
    await expect(page.getByTestId("ppt-slides").locator("li")).toHaveText(["1Quarterly review", "2Highlights", "3Figures", "4Plan"]);
    await expect(page.getByTestId("ppt-skipped")).toHaveText("Charts left out: 1.");
    const saved = await downloadResult(page, "review.odp");
    expect(saved.name).toBe("review.odp");
    const bytes = new Uint8Array(await readFile(saved.path));
    const files = unzipSync(bytes);
    expect(Object.keys(files)[0]).toBe("mimetype");
    expect(strFromU8(files.mimetype!)).toBe(ODP_MIME);
    const deck = readOdp(bytes);
    expect(deck.title).toBe("Orchard & Co review");
    expect(deck.slides).toHaveLength(4);
    const title = deck.slides[0]!.shapes.find((s) => s.type === "text" && s.title) as PptxTextBox;
    expect(title.paragraphs[0]!.runs[0]).toMatchObject({ text: "Quarterly review", size: 44, font: "Calibri Light", color: "1F497D" });
    const body = deck.slides[1]!.shapes[2] as PptxTextBox;
    expect(words(body)).toBe("Revenue rose 12%|İki yeni pazar: details|Team grew to 40|First step");
    expect(body.paragraphs[0]!.bullet).toEqual({ char: "•", font: "Arial" });
    expect(deck.slides[1]!.notes?.[0]!.runs[0]!.text).toBe("Mention the new office in İzmir");
    const table = deck.slides[2]!.shapes.find((s) => s.type === "table") as PptxTable;
    expect(table.rows[0]!.cells[0]).toMatchObject({ span: 2, fill: "4F81BD" });
    expect(deck.slides[3]!.hidden).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);

    // Without notes and hidden slides.
    await page.getByTestId("ppt-notes").uncheck();
    await page.getByTestId("ppt-hidden").uncheck();
    await expect(page.getByTestId("ppt-slides").locator("li").nth(3)).toHaveClass(/line-through/);
    const lean = readOdp(new Uint8Array(await readFile((await downloadResult(page, "review.odp")).path)));
    expect(lean.slides).toHaveLength(3);
    expect(lean.slides.some((s) => s.notes)).toBe(false);
  });

  test("ODP to PPTX keeps Impress styles, bullets, shapes and pictures", async ({ page }) => {
    await page.goto("/en/tools/odp-to-pptx/");
    await page.getByTestId("file-input").setInputFiles({ name: "harbour.odp", mimeType: ODP_MIME, buffer: Buffer.from(buildSampleOdp()) });
    await expect(page.getByTestId("ppt-stats")).toHaveText("3 slides · 3 pictures · 1 tables · 1 with notes");
    await expect(page.getByTestId("ppt-slides").locator("li").first()).toHaveText("1Harbour plan");
    await expect(page.getByTestId("ppt-skipped").locator("li")).toHaveText(["Charts left out: 1.", "Embedded objects and freeform drawings left out: 1."]);
    const saved = await downloadResult(page, "harbour.pptx");
    expect(saved.name).toBe("harbour.pptx");
    const deck = readPptx(new Uint8Array(await readFile(saved.path)));
    expect(deck.title).toBe("Harbour & quay");
    expect([deck.width, deck.height]).toEqual([10080000, 5670000]);
    const [bar, title, outline] = deck.slides[0]!.shapes as PptxTextBox[];
    expect(bar!.fill).toBe("268BD2");
    expect(title!.paragraphs[0]!.runs[0]).toMatchObject({ text: "Harbour plan", size: 44, bold: true, font: "DejaVu Sans", color: "073642" });
    expect(outline!.paragraphs[0]).toMatchObject({ bullet: { char: "●", color: "DC322F" }, runs: [{ text: "Dredge the " }, { text: "east", italic: true }, { text: " basin  first" }] });
    expect(outline!.paragraphs[1]!.level).toBe(1);
    const shapes = deck.slides[1]!.shapes;
    expect(shapes.find((s) => s.type === "text" && s.geometry === "hexagon")).toMatchObject({ rotation: 330, fill: "2AA198" });
    expect(shapes.filter((s) => s.type === "picture")).toHaveLength(2);
    expect(deck.slides[2]).toMatchObject({ hidden: true });
    expect(deck.slides[2]!.background).toBeTruthy();
  });

  test("explains files it can't read", async ({ page }) => {
    await page.goto("/en/tools/pptx-to-odp/");
    await page.getByTestId("file-input").setInputFiles({ name: "deck.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(buildSampleOdp()) });
    await expect(page.getByTestId("ppt-error")).toHaveText("deck.pptx isn't a PPTX file.");
    await page.getByTestId("file-input").setInputFiles({ name: "old.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(writeCfb([{ name: "PowerPoint Document", data: new Uint8Array(600) }])) });
    await expect(page.getByTestId("ppt-error")).toHaveText("old.pptx is an old binary PowerPoint 97–2003 (.ppt) file, which can't be read here. Save it as .pptx first.");
    const locked = writeCfb([{ name: "EncryptionInfo", data: new Uint8Array(600) }, { name: "EncryptedPackage", data: new Uint8Array(600) }]);
    await page.getByTestId("file-input").setInputFiles({ name: "locked.pptx", mimeType: PPTX_MIME, buffer: Buffer.from(locked) });
    await expect(page.getByTestId("ppt-error")).toHaveText("locked.pptx is password-protected. Remove the password first.");
    await page.goto("/en/tools/odp-to-pptx/");
    await page.getByTestId("file-input").setInputFiles({ name: "locked.odp", mimeType: ODP_MIME, buffer: Buffer.from(buildSampleOdp({ encrypted: true })) });
    await expect(page.getByTestId("ppt-error")).toHaveText("locked.odp is password-protected. Remove the password first.");
  });
});
