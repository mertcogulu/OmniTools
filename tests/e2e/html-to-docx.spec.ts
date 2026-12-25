import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

// 2×1 PNG.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==";
const HTML = `<html><head><title>Quarterly plan</title></head><body>
<h1>Plan</h1><p>We <strong>ship</strong> on <a href="https://example.com/">time</a>.</p>
<ul><li>Design</li><li>Build</li></ul>
<table><tr><th>Item</th><th>Cost</th></tr><tr><td>Laptop</td><td>900</td></tr></table>
<p><img src="data:image/png;base64,${PNG}" alt="Chart"><img src="https://example.com/remote.png" alt="Remote"></p>
<script>document.title = "hacked"</script></body></html>`;

test.describe("HTML to DOCX", () => {
  test("converts structure, formatting, tables and embedded images", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/html-to-docx/");
    await expect(page.getByTestId("hd-stats")).toHaveText("Paste or open HTML to convert.");
    await page.getByTestId("text-input").fill(HTML);
    await expect(page.getByTestId("hd-stats")).toHaveText("1 headings · 4 paragraphs · 1 tables · 1 images");
    await expect(page.getByTestId("hd-skipped")).toContainText("1 images link to other addresses");
    await expect(page.getByTestId("hd-title")).toHaveValue("Quarterly plan");
    await page.getByTestId("hd-name").fill("plan");
    await page.getByTestId("hd-font").selectOption("Arial");
    const saved = await downloadResult(page, "document.docx");
    expect(saved.name).toBe("plan.docx");
    const files = unzipSync(new Uint8Array(await readFile(saved.path)));
    const doc = strFromU8(files["word/document.xml"]!);
    expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
    expect(doc).toContain("<w:b/>");
    expect(doc).toContain("<w:hyperlink");
    expect(doc).toContain("<w:numPr>");
    expect(doc).toContain("<w:tbl>");
    expect(doc).toContain('descr="Chart"');
    expect(doc).not.toContain("hacked");
    expect(files["word/media/image1.png"]).toHaveLength(70);
    expect(strFromU8(files["word/styles.xml"]!)).toContain('w:ascii="Arial"');
    expect(strFromU8(files["docProps/core.xml"]!)).toContain("<dc:title>Quarterly plan</dc:title>");
    expect(strFromU8(files["word/_rels/document.xml.rels"]!)).toContain('Target="https://example.com/" TargetMode="External"');
    assertNoFileUpload(requests, new URL(baseURL!).origin);
    expect(requests.some((r) => r.url().includes("remote.png"))).toBe(false);
  });

  test("reports HTML without text", async ({ page }) => {
    await page.goto("/en/tools/html-to-docx/");
    await page.getByTestId("text-input").fill("<div><script>x()</script></div>");
    await expect(page.getByTestId("hd-stats")).toHaveText("No text found in this HTML.");
    await expect(page.getByTestId("download-link")).toBeDisabled();
  });
});
