import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function docx(paragraphs: string[]) {
  const body = paragraphs.map((t) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`).join("");
  return Buffer.from(
    zipSync({
      "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      "word/document.xml": strToU8(`<w:document ${W}><w:body>${body}</w:body></w:document>`),
    }),
  );
}

test.describe("Compare DOCX documents", () => {
  test("shows changed, added and removed paragraphs and downloads a redline", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/compare-docx-documents/");
    await page.getByTestId("cmp-a").getByTestId("file-input").setInputFiles({ name: "contract v1.docx", mimeType: DOCX_MIME, buffer: docx(["Service agreement", "The fee is 100 euros per month.", "Either party may cancel.", "Signed in Berlin."]) });
    await page.getByTestId("cmp-b").getByTestId("file-input").setInputFiles({ name: "contract v2.docx", mimeType: DOCX_MIME, buffer: docx(["Service agreement", "The fee is 120 euros per month.", "Signed in Berlin.", "Valid until 2026."]) });
    await expect(page.getByTestId("cmp-summary")).toHaveText("1 changed, 1 added, 1 removed paragraphs (2 unchanged)");
    const rows = page.getByTestId("cmp-rows").locator("li");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).locator("del")).toHaveText("100");
    await expect(rows.nth(0).locator("ins")).toHaveText("120");
    await expect(page.getByTestId("cmp-rows").locator('li[data-kind="delete"]')).toContainText("Either party may cancel.");
    await expect(page.getByTestId("cmp-rows").locator('li[data-kind="insert"]')).toContainText("Valid until 2026.");
    await page.getByTestId("cmp-same").check();
    await expect(rows).toHaveCount(5);
    const saved = await downloadResult(page, "report.html");
    expect(saved.name).toBe("contract v1-comparison.html");
    const html = await readFile(saved.path, "utf8");
    expect(html).toContain('<p class="row">The fee is <del>100</del><ins>120</ins> euros per month.</p>');
    expect(html).toContain("Original: contract v1.docx");
    expect(html).toContain("<p>Service agreement</p>");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reports identical text and honours the case option", async ({ page }) => {
    await page.goto("/en/tools/compare-docx-documents/");
    await page.getByTestId("cmp-a").getByTestId("file-input").setInputFiles({ name: "a.docx", mimeType: DOCX_MIME, buffer: docx(["Hello World"]) });
    await page.getByTestId("cmp-b").getByTestId("file-input").setInputFiles({ name: "b.docx", mimeType: DOCX_MIME, buffer: docx(["hello  world"]) });
    await expect(page.getByTestId("cmp-summary")).toHaveText("1 changed, 0 added, 0 removed paragraphs (0 unchanged)");
    await page.getByTestId("cmp-case").check();
    await expect(page.getByTestId("cmp-summary")).toHaveText("The documents have the same text.");
    await page.getByTestId("cmp-b").getByTestId("file-input").setInputFiles({ name: "notes.docx", mimeType: DOCX_MIME, buffer: Buffer.from(zipSync({ "a.txt": strToU8("x") })) });
    await expect(page.getByTestId("cmp-error")).toHaveText("notes.docx isn't a Word document (DOCX).");
  });
});
