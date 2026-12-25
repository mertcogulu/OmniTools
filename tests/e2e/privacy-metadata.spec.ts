import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { readMetadata } from "../../tools/image/metadata";
import { readDocument } from "../../tools/privacy/docmeta";
import { docx, jpegWithLocation, odt } from "../unit/meta-fixtures";
import { asPayload, assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

test.describe("Privacy metadata tools", () => {
  test("removes location from photos and keeps the rest, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/remove-image-location-metadata/");
    const jpg = jpegWithLocation();
    await page.getByTestId("file-input").setInputFiles({ name: "trip.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpg) });
    await expect(page.getByTestId("loc-summary")).toHaveText("Photos: 1 · location removed from: 1");
    await expect(page.getByTestId("loc-list")).toContainText("Location was 41.00833, 29.01667");
    await expect(page.getByTestId("loc-list")).toContainText("Removed 9 location fields.");
    const out = await downloadResult(page, "trip.jpg");
    expect(out.name).toBe("trip.jpg");
    const bytes = new Uint8Array(readFileSync(out.path));
    expect(bytes.length).toBe(jpg.length);
    const meta = readMetadata(bytes);
    expect(meta.gps).toBeNull();
    expect(meta.tags.find((t) => t.tag === 0x010f)?.value).toContain("Tul");
    expect(Buffer.from(bytes).toString("latin1")).not.toMatch(/GPS|Istanbul/);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("can keep place names, reports photos without location and zips several", async ({ page }) => {
    await page.goto("/en/tools/remove-image-location-metadata/");
    await page.getByTestId("loc-places").uncheck();
    await page.getByTestId("file-input").setInputFiles([{ name: "trip.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpegWithLocation()) }, asPayload("graphic.png", "image/png"), asPayload("folder/a.txt", "text/plain")]);
    await expect(page.getByTestId("loc-summary")).toHaveText("Photos: 3 · location removed from: 1");
    await expect(page.getByTestId("loc-list")).toContainText("No location found. The file is unchanged.");
    await expect(page.getByTestId("loc-list")).toContainText("Not a JPEG, PNG or WebP file");
    const out = await downloadResult(page, "no-location.zip");
    const files = unzipSync(new Uint8Array(readFileSync(out.path)));
    expect(Object.keys(files).sort()).toEqual(["graphic.png", "trip.jpg"]);
    expect(Buffer.from(files["trip.jpg"]!).toString("latin1")).toContain("Istanbul");
    expect(readMetadata(files["trip.jpg"]!).gps).toBeNull();
  });

  test("shows and removes Word document properties, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/remove-document-metadata/");
    await page.getByTestId("file-input").setInputFiles({ name: "plan.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from(docx()) });
    await expect(page.getByTestId("dm-summary")).toHaveText("plan.docx: 10 properties found.");
    await expect(page.getByTestId("dm-table")).toContainText("Ayşe Yılmaz");
    await expect(page.getByTestId("dm-table")).toContainText("Client: Secret Corp");
    await expect(page.getByTestId("dm-reviewers")).toContainText("Reviewer One");
    await page.getByTestId("dm-keep-title").check();
    const out = await downloadResult(page, "plan.docx");
    expect(out.name).toBe("plan.docx");
    await expect(page.getByTestId("dm-done")).toHaveText("Done: 9 properties removed. Content and layout are unchanged.");
    const info = readDocument(new Uint8Array(readFileSync(out.path)));
    expect(info.properties.map((p) => p.value)).toEqual(["Q4 plan"]);
    expect(info.thumbnail).toBeNull();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("cleans OpenDocument files and explains unsupported ones", async ({ page }) => {
    await page.goto("/en/tools/remove-document-metadata/");
    await page.getByTestId("file-input").setInputFiles({ name: "report.odt", mimeType: "application/vnd.oasis.opendocument.text", buffer: Buffer.from(odt()) });
    await expect(page.getByTestId("dm-summary")).toHaveText("report.odt: 5 properties found.");
    const out = await downloadResult(page, "report.odt");
    expect(readDocument(new Uint8Array(readFileSync(out.path))).properties).toEqual([]);
    await page.getByTestId("file-input").setInputFiles(fixture("folder/a.txt"));
    await expect(page.getByTestId("dm-error")).toContainText("isn't a DOCX, XLSX, PPTX or OpenDocument file");
  });
});
