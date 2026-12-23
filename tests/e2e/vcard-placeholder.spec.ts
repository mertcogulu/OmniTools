import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, imageSize, near, pixels, recordRequests } from "./helpers";

async function download(page: Page, testId: string) {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  const path = test.info().outputPath(d.suggestedFilename());
  await d.saveAs(path);
  return { bytes: new Uint8Array(await readFile(path)), name: d.suggestedFilename() };
}

test.describe("vCard file generator", () => {
  test("writes a folded UTF-8 vCard 3.0 file named after the contact, without sending anything", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/vcard-file-generator/");
    await page.getByTestId("vcard-firstName").fill("Zeynep");
    await page.getByTestId("vcard-lastName").fill("Kaya");
    await page.getByTestId("vcard-organization").fill("Örnek, A.Ş.");
    await page.getByTestId("vcard-email").fill("zeynep@example.com");
    await page.getByTestId("vcard-birthday").fill("1992-04-23");
    await page.getByTestId("vcard-street").fill("Çok uzun bir sokak adı, numara 12, daire 3, Kadıköy ilçesi, İstanbul ili");
    await expect(page.getByTestId("vcard-output")).toHaveValue(/^BEGIN:VCARD\nVERSION:3\.0\nN:Kaya;Zeynep;;;\nFN:Zeynep Kaya\nORG:Örnek\\, A\.Ş\./); // textareas show line breaks as LF
    const file = await download(page, "seo-download");
    expect(file.name).toBe("Zeynep Kaya.vcf");
    const text = new TextDecoder().decode(file.bytes);
    expect(text.endsWith("END:VCARD\r\n")).toBe(true);
    expect(text).toContain("\r\nBDAY:1992-04-23\r\n");
    for (const line of text.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(text.replace(/\r\n /g, "")).toContain("ADR;TYPE=WORK:;;Çok uzun bir sokak adı\\, numara 12\\, daire 3\\, Kadıköy ilçesi\\, İstanbul ili;;;;");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });
});

test.describe("Placeholder image generator", () => {
  test("PNG with the exact size and colours, then a preset as JPG", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/placeholder-image-generator/");
    await page.getByTestId("placeholder-width").fill("640");
    await page.getByTestId("placeholder-height").fill("360");
    await page.getByLabel(/^Background/).fill("#ff0000");
    await expect(page.getByTestId("placeholder-filename")).toHaveText("placeholder-640x360.png");
    await expect(page.getByRole("link", { name: "Download placeholder-640x360.png" })).toBeVisible();
    const png = await download(page, "download-link");
    expect(imageSize(png.bytes)).toEqual({ width: 640, height: 360 });
    const [corner] = await pixels(page, png.bytes, [[2, 2]]);
    expect(near(corner!, [255, 0, 0, 255])).toBe(true);
    // The size label is drawn in the middle in the text colour (#334155).
    const textPixels = await pixels(page, png.bytes, Array.from({ length: 200 }, (_, i) => [220 + i, 180] as [number, number]));
    expect(textPixels.some((p) => near(p, [0x33, 0x41, 0x55, 255], 40))).toBe(true);

    await page.getByLabel("Size preset").selectOption({ label: "728 × 90 — leaderboard ad" });
    await page.getByTestId("placeholder-format").selectOption("jpg");
    const jpg = await download(page, "download-link");
    expect(jpg.name).toBe("placeholder-728x90.jpg");
    expect(imageSize(jpg.bytes)).toEqual({ width: 728, height: 90 });
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("SVG with custom text, and size errors in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/placeholder-image-generator/");
    await page.getByTestId("placeholder-text").fill("Ürün <görseli>");
    await page.getByTestId("placeholder-format").selectOption("svg");
    const svg = await download(page, "download-link");
    expect(svg.name).toBe("yer-tutucu-800x600.svg");
    const text = new TextDecoder().decode(svg.bytes);
    expect(text).toContain('width="800" height="600"');
    expect(text).toContain("Ürün &lt;görseli&gt;");
    await page.getByTestId("placeholder-width").fill("9000");
    await expect(page.getByTestId("placeholder-error")).toHaveText("1 ile 8000 piksel arasında tam sayı kullanın.");
    await expect(page.getByTestId("download-link")).toHaveCount(0);
  });
});
