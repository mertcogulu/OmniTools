import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { writeCfb } from "@/tools/office/cfb";
import { readPptx } from "@/tools/office/pptx";
import type { PptxPicture, PptxTextBox } from "@/tools/office/pptx-writer";
import { buildSamplePpt } from "../unit/ppt-builder";
import { buildSamplePptx, RED_PNG } from "../unit/pptx-builder";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const PPT_MIME = "application/vnd.ms-powerpoint";
const words = (t: PptxTextBox) => t.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("|");

test.describe("PPT to PPTX", () => {
  test("converts a PowerPoint 97–2003 deck with its styles, shapes, pictures and notes, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/ppt-to-pptx/");
    await page.getByTestId("file-input").setInputFiles({ name: "review.ppt", mimeType: PPT_MIME, buffer: Buffer.from(buildSamplePpt()) });
    await expect(page.getByTestId("ppt-stats")).toHaveText("3 slides · 1 pictures · 0 tables · 1 with notes");
    await expect(page.getByTestId("ppt-slides").locator("li")).toHaveText(["1Quarterly review", "2Revenue rose 12% İki yeni pazar: details", "3Backup"]);
    await expect(page.getByTestId("ppt-skipped")).toHaveCount(0);
    const saved = await downloadResult(page, "review.pptx");
    expect(saved.name).toBe("review.pptx");
    const bytes = new Uint8Array(await readFile(saved.path));
    expect(Object.keys(unzipSync(bytes))).toContain("ppt/presentation.xml");
    const deck = readPptx(bytes);
    expect([deck.width, deck.height]).toEqual([9144000, 6858000]);
    expect(deck.slides).toHaveLength(3);
    const title = deck.slides[0]!.shapes.find((s) => s.type === "text" && s.title) as PptxTextBox;
    expect(title.paragraphs[0]).toMatchObject({ align: "ctr", runs: [{ text: "Quarterly review", size: 44, color: "1F497D" }] });
    const [, styled, numbered, badge] = deck.slides[1]!.shapes as PptxTextBox[];
    expect(words(styled!)).toBe("Revenue rose 12%|İki yeni pazar: details");
    expect(styled!.paragraphs[0]!.runs[0]).toMatchObject({ text: "Revenue ", bold: true, size: 28, color: "C0504D" });
    expect(styled!.paragraphs[1]!.runs[1]).toMatchObject({ text: "details", link: "https://example.com/details" });
    expect(numbered!.paragraphs[0]!.bullet).toEqual({ numbered: "arabicPeriod", start: 2 });
    expect(badge).toMatchObject({ geometry: "roundRect", fill: "C0504D", anchor: "ctr" });
    const picture = deck.slides[1]!.shapes.find((s) => s.type === "picture") as PptxPicture;
    expect(deck.media.get(picture.media)).toEqual(RED_PNG);
    expect(deck.slides[1]!.shapes.find((s) => s.type === "text" && s.outline)).toBeTruthy();
    expect(deck.slides[1]!.notes?.[0]?.runs[0]?.text).toBe("Mention the new office in İzmir");
    expect(deck.slides[2]).toMatchObject({ hidden: true, backgroundColor: "DCE6F2" });
    assertNoFileUpload(requests, new URL(baseURL!).origin);

    // Without notes and hidden slides.
    await page.getByTestId("ppt-notes").uncheck();
    await page.getByTestId("ppt-hidden").uncheck();
    const lean = readPptx(new Uint8Array(await readFile((await downloadResult(page, "review.pptx")).path)));
    expect(lean.slides).toHaveLength(2);
    expect(lean.slides.some((s) => s.notes)).toBe(false);
  });

  test("explains files it can't read", async ({ page }) => {
    await page.goto("/en/tools/ppt-to-pptx/");
    await page.getByTestId("file-input").setInputFiles({ name: "new.ppt", mimeType: PPT_MIME, buffer: Buffer.from(buildSamplePptx()) });
    await expect(page.getByTestId("ppt-error")).toHaveText("new.ppt isn't a PowerPoint 97–2003 (.ppt) file.");
    await page.getByTestId("file-input").setInputFiles({ name: "letter.ppt", mimeType: PPT_MIME, buffer: Buffer.from(writeCfb([{ name: "WordDocument", data: new Uint8Array(600) }])) });
    await expect(page.getByTestId("ppt-error")).toHaveText("letter.ppt isn't a PowerPoint 97–2003 (.ppt) file.");
    await page.getByTestId("file-input").setInputFiles({ name: "locked.ppt", mimeType: PPT_MIME, buffer: Buffer.from(buildSamplePpt({ encrypted: true })) });
    await expect(page.getByTestId("ppt-error")).toHaveText("locked.ppt is password-protected. Remove the password first.");
    await page.getByTestId("file-input").setInputFiles({ name: "broken.ppt", mimeType: PPT_MIME, buffer: Buffer.from(writeCfb([{ name: "PowerPoint Document", data: new Uint8Array(600) }])) });
    await expect(page.getByTestId("ppt-error")).toHaveText("broken.ppt could not be read. It may be damaged, or saved by PowerPoint 95 or earlier.");
  });
});
