import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, imageSize, near, pixels, recordRequests } from "./helpers";

/** PNGs made by the browser's own encoder (truecolour RGBA). */
async function makePng(page: Page, kind: "gradient" | "two-colour", width: number, height: number): Promise<Buffer> {
  const data = await page.evaluate(
    async ({ kind, width, height }) => {
      const c = new OffscreenCanvas(width, height);
      const ctx = c.getContext("2d")!;
      if (kind === "gradient") {
        const g = ctx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, "#ff6b00");
        g.addColorStop(0.5, "#00a0ff");
        g.addColorStop(1, "#3a0066");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
        for (let i = 0; i < 400; i++) {
          ctx.fillStyle = `hsl(${i * 7}, 70%, 50%)`;
          ctx.fillRect((i * 37) % width, (i * 53) % height, 6, 6);
        }
        ctx.clearRect(0, 0, 40, 40);
      } else {
        ctx.fillStyle = "#123456";
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#fedcba";
        ctx.fillRect(0, 0, width / 2, height);
      }
      return Array.from(new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer()));
    },
    { kind, width, height },
  );
  return Buffer.from(data);
}

test.describe("Compress PNG", () => {
  test("turns a truecolour PNG into a smaller palette PNG that looks the same, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/compress-png/");
    const src = await makePng(page, "gradient", 320, 240);
    await page.getByTestId("file-input").setInputFiles([{ name: "art.png", mimeType: "image/png", buffer: src }]);
    await page.getByRole("button", { name: "Compress PNG" }).click();
    await expect(page.getByRole("heading", { name: "Your PNG files are ready" })).toBeFocused();
    await expect(page.getByTestId("png-status")).toContainText("colours");
    await expect(page.getByTestId("png-summary")).toContainText("% smaller in total");

    const { path, name } = await downloadResult(page, "art.png");
    expect(name).toBe("art-compressed.png");
    const out = await readFile(path);
    expect(out.length).toBeLessThan(src.length);
    expect(out[25]).toBe(3); // colour type: indexed
    expect(imageSize(out)).toEqual({ width: 320, height: 240 });
    const points: [number, number][] = [[10, 10], [100, 30], [200, 120], [300, 220], [160, 200]];
    const [a, b] = [await pixels(page, src, points), await pixels(page, out, points)];
    expect(b[0]![3]).toBe(0);
    for (let i = 1; i < points.length; i++) expect(near(b[i]!, a[i]!, 40)).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("stores a few-colour image losslessly and keeps a file that can't get smaller", async ({ page }) => {
    await page.goto("/en/tools/compress-png/");
    const src = await makePng(page, "two-colour", 200, 100);
    await page.getByTestId("file-input").setInputFiles([{ name: "flat.png", mimeType: "image/png", buffer: src }]);
    await page.getByRole("button", { name: "Compress PNG" }).click();
    await expect(page.getByTestId("png-status")).toContainText("lossless");
    const { path } = await downloadResult(page, "flat.png");
    const out = await readFile(path);
    expect(out[24]).toBe(1); // 1-bit
    const pts: [number, number][] = [[10, 10], [150, 90]];
    expect(await pixels(page, out, pts)).toEqual(await pixels(page, src, pts));

    // The result can't be compressed further: the original is kept as is.
    await page.getByRole("button", { name: "Remove all" }).click();
    await page.getByTestId("file-input").setInputFiles([{ name: "again.png", mimeType: "image/png", buffer: out }]);
    await page.getByRole("button", { name: "Compress PNG" }).click();
    await expect(page.getByTestId("png-status")).toContainText("already compact, original kept");
    const again = await downloadResult(page, "again.png");
    expect(Buffer.compare(await readFile(again.path), out)).toBe(0);
  });

  test("handles a batch with fewer colours, refuses non-PNG files, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/compress-png/");
    const a = await makePng(page, "gradient", 120, 90);
    const b = await makePng(page, "two-colour", 60, 40);
    await page.getByTestId("file-input").setInputFiles([
      { name: "a.png", mimeType: "image/png", buffer: a },
      { name: "b.png", mimeType: "image/png", buffer: b },
    ]);
    await page.getByTestId("file-input").setInputFiles(fixture("photo-landscape.jpg"));
    await expect(page.getByTestId("png-item").last()).toContainText("Bu dosya bir PNG dosyası değil.");
    await page.getByLabel("16", { exact: true }).check();
    await page.getByLabel("Yumuşak geçişler (dithering)").uncheck();
    await page.getByRole("button", { name: "PNG'yi sıkıştır" }).click();
    await expect(page.getByTestId("item-download")).toHaveCount(2);
    await expect(page.getByTestId("png-status").first()).toContainText("renk");
    const { path, name } = await downloadResult(page, "all.zip");
    expect(name).toBe("sikistirilmis-png.zip");
    expect((await readFile(path)).subarray(0, 2).toString("latin1")).toBe("PK");
  });
});
