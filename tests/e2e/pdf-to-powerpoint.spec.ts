import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { degrees, PDFDocument, popGraphicsState, pushGraphicsState, rgb, setTextRenderingMode, StandardFonts, TextRenderingMode } from "pdf-lib";
import { encodePng } from "../../scripts/lib/image-encoders.mjs";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

/**
 * A landscape slide-like page (a dark band with a white title, a bulleted body, a picture, rotated
 * text and an invisible OCR-style line) and a portrait A4 page.
 */
async function sample(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  const png = await doc.embedPng(encodePng(40, 30, (x) => (x < 20 ? [220, 60, 40, 255] : [40, 160, 90, 255])));
  const p = doc.addPage([720, 405]);
  p.drawRectangle({ x: 0, y: 315, width: 720, height: 90, color: rgb(0.12, 0.22, 0.39) });
  p.drawText("Harvest review", { x: 48, y: 345, size: 32, font: bold, color: rgb(1, 1, 1) });
  p.drawText("Apples came in two weeks early", { x: 48, y: 260, size: 18, font: helv });
  p.drawText("Pears were sold at the market", { x: 48, y: 236, size: 18, font: helv });
  p.drawText("Plums need a new orchard", { x: 48, y: 212, size: 18, font: helv, color: rgb(0.75, 0, 0) });
  p.drawImage(png, { x: 470, y: 150, width: 200, height: 150 });
  p.drawText("Draft", { x: 690, y: 60, size: 12, font: helv, rotate: degrees(90) });
  p.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
  p.drawText("Invisible scanned words", { x: 48, y: 40, size: 12, font: helv });
  p.pushOperators(popGraphicsState());
  const a4 = doc.addPage([595, 842]);
  a4.drawText("Notes page", { x: 72, y: 760, size: 20, font: times });
  doc.setTitle("Harvest Review");
  return Buffer.from(await doc.save());
}

const unzip = (path: string) => Object.fromEntries(Object.entries(unzipSync(new Uint8Array(readFileSync(path)))).map(([k, v]) => [k, /\.(xml|rels)$/.test(k) ? strFromU8(v) : v]));
const textsOf = (xml: string) => [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]);

test.describe("PDF to PowerPoint", () => {
  test("rebuilds the text as editable boxes over the page's look, in its colours, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/pdf-to-powerpoint/");
    await page.getByTestId("file-input").setInputFiles({ name: "harvest.pdf", mimeType: "application/pdf", buffer: await sample() });
    await expect(page.getByTestId("pdfppt-mode-look")).toBeChecked();
    await page.getByTestId("pdfppt-run").click();
    await expect(page.getByRole("heading", { name: "Your presentation is ready" })).toBeFocused();
    await expect(page.getByTestId("pdfppt-stats")).toHaveText("Slides: 2 \u00b7 text boxes: 3 \u00b7 pictures: 0");
    await expect(page.getByTestId("pdfppt-notes")).toContainText("Pages of another shape than the first, fitted on their slides: 1.");
    await expect(page.getByTestId("pdfppt-notes")).toContainText("Pieces of rotated text kept in the page picture: 1.");
    const { path, name } = await downloadResult(page, "harvest.pptx");
    expect(name).toBe("harvest.pptx");
    const files = unzip(path);
    expect(files["ppt/presentation.xml"]).toContain('<p:sldSz cx="9144000" cy="5143500"/>');
    expect(files["docProps/core.xml"]).toContain("<dc:title>Harvest Review</dc:title>");
    const s1 = files["ppt/slides/slide1.xml"] as string;
    expect(textsOf(s1)).toEqual(["Harvest review", "Apples came in two weeks early", "Pears were sold at the market", "Plums need a new orchard"]);
    // The title keeps its white and bold, the last line its red; the hidden line stays out.
    expect(s1).toMatch(/<a:rPr[^>]*b="1"[^>]*><a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill>[\s\S]*?<a:t>Harvest review<\/a:t>/);
    expect(s1).toMatch(/<a:srgbClr val="BF0000"\/>[\s\S]*?<a:t>Plums need a new orchard<\/a:t>/);
    expect(s1).toContain('typeface="Arial"');
    expect(s1).not.toContain("Invisible");
    // The page picture comes first, under the text; with an A4 page in the deck it's a picture.
    expect(s1.indexOf("<p:pic>")).toBeLessThan(s1.indexOf("<p:sp>"));
    const s2 = files["ppt/slides/slide2.xml"] as string;
    expect(textsOf(s2)).toEqual(["Notes page"]);
    expect(s2).toContain('typeface="Times New Roman"');
    expect(s2).toContain("<p:pic>");
    expect(Object.keys(files).filter((k) => k.startsWith("ppt/media/"))).toEqual(["ppt/media/image1.jpg", "ppt/media/image2.jpg"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("white slides keep the text and the pictures as objects; picture slides keep the pages only", async ({ page }) => {
    await page.goto("/en/tools/pdf-to-powerpoint/");
    await page.getByTestId("file-input").setInputFiles({ name: "harvest.pdf", mimeType: "application/pdf", buffer: await sample() });
    await page.getByTestId("pdfppt-mode-white").check();
    await page.getByTestId("pdfppt-run").click();
    await expect(page.getByTestId("pdfppt-stats")).toHaveText("Slides: 2 \u00b7 text boxes: 4 \u00b7 pictures: 1");
    await expect(page.getByTestId("pdfppt-notes")).toContainText("Pieces of rotated text left out: 1.");
    const white = unzip((await downloadResult(page, "w.pptx")).path);
    const s1 = white["ppt/slides/slide1.xml"] as string;
    expect(s1).not.toContain("<p:bg>");
    expect(s1.match(/<p:pic>/g)).toHaveLength(1);
    // White text would vanish on a white slide, so it turns black; the invisible line is kept as text.
    expect(s1).not.toContain('val="FFFFFF"');
    expect(textsOf(s1)).toContain("Invisible scanned words");
    expect(Object.keys(white).filter((k) => k.startsWith("ppt/media/"))).toEqual(["ppt/media/image1.png"]);

    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles({ name: "harvest.pdf", mimeType: "application/pdf", buffer: await sample() });
    await page.getByTestId("pdfppt-mode-pictures").check();
    await page.getByTestId("pdfppt-run").click();
    await expect(page.getByTestId("pdfppt-stats")).toHaveText("Slides: 2 \u00b7 text boxes: 0 \u00b7 pictures: 0");
    await expect(page.getByTestId("pdfppt-notes")).toContainText("Each slide is a picture of its page; the text can't be edited.");
    const pics = unzip((await downloadResult(page, "p.pptx")).path);
    expect(textsOf(pics["ppt/slides/slide1.xml"] as string)).toEqual([]);
    expect(Object.keys(pics).filter((k) => k.startsWith("ppt/media/"))).toHaveLength(2);

    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles(fixture("encrypted.pdf"));
    await page.getByTestId("pdfppt-run").click();
    await expect(page.getByTestId("pdfppt-error")).toContainText("This PDF is password-protected.");
    await page.getByTestId("file-input").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("plain text, not a PDF") });
    await page.getByTestId("pdfppt-run").click();
    await expect(page.getByTestId("pdfppt-error")).toBeVisible();
  });
});
