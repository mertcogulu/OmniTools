import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

/** Standard GIF LZW encoder. */
function lzw(indices: number[], minCode: number): number[] {
  const clear = 1 << minCode;
  let size = minCode + 1;
  let next = clear + 2;
  let dict = new Map<number, number>();
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  const write = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.push(acc & 255);
      acc >>>= 8;
      bits -= 8;
    }
  };
  write(clear);
  let w = indices[0]!;
  for (let i = 1; i < indices.length; i++) {
    const key = w * 4096 + indices[i]!;
    const hit = dict.get(key);
    if (hit !== undefined) {
      w = hit;
      continue;
    }
    write(w);
    if (next === 4096) {
      write(clear);
      size = minCode + 1;
      next = clear + 2;
      dict = new Map();
    } else {
      if (next >= 1 << size) size++;
      dict.set(key, next++);
    }
    w = indices[i]!;
  }
  write(w);
  write(clear + 1);
  if (bits) out.push(acc & 255);
  return out;
}

interface F {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: (x: number, y: number) => number;
  delay: number;
  transparent?: number;
}

/** GIF with palette 0 transparent-slot, 1 red, 2 green, 3 blue. */
function gif(width: number, height: number, frames: F[], loops: number): Buffer {
  const b: number[] = [...Buffer.from("GIF89a"), width & 255, width >> 8, height & 255, height >> 8, 0x81, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255];
  b.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, loops & 255, loops >> 8, 0);
  for (const f of frames) {
    const t = f.transparent ?? -1;
    b.push(0x21, 0xf9, 4, t >= 0 ? 1 : 0, f.delay & 255, f.delay >> 8, Math.max(0, t), 0);
    b.push(0x2c, f.x & 255, f.x >> 8, f.y & 255, f.y >> 8, f.w & 255, f.w >> 8, f.h & 255, f.h >> 8, 0, 2);
    const px: number[] = [];
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) px.push(f.fill(x, y));
    const data = lzw(px, 2);
    for (let o = 0; o < data.length; o += 255) b.push(Math.min(255, data.length - o), ...data.slice(o, o + 255));
    b.push(0);
  }
  b.push(0x3b);
  return Buffer.from(b);
}

/** Decode an animated WebP with the browser's own ImageDecoder. */
async function decodeWebp(page: Page, bytes: Buffer, points: [number, number][], type = "image/webp") {
  return page.evaluate(
    async ({ data, points, type }) => {
      const dec = new ImageDecoder({ data: new Uint8Array(data), type });
      await dec.tracks.ready;
      const track = dec.tracks.selectedTrack!;
      const frames = [];
      for (let i = 0; i < track.frameCount; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        const c = new OffscreenCanvas(image.displayWidth, image.displayHeight);
        const ctx = c.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        frames.push({ duration: Math.round((image.duration ?? 0) / 1000), at: points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)) });
        image.close();
      }
      return { count: track.frameCount, loops: track.repetitionCount, frames };
    },
    { data: Array.from(bytes), points, type },
  );
}

const close = (a: number[], b: number[], tol = 24) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

test.describe("Animated GIF to WebP", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "ImageDecoder and WebP encoding are checked in Chromium");

  test("keeps frames, timing, loops and transparency, merging repeated frames, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const src = gif(40, 30, [
      { x: 0, y: 0, w: 40, h: 30, fill: () => 1, delay: 20 },
      { x: 0, y: 0, w: 40, h: 30, fill: () => 1, delay: 30 },
      { x: 0, y: 0, w: 20, h: 30, fill: () => 2, delay: 10 },
      { x: 20, y: 0, w: 20, h: 30, fill: (x) => (x < 10 ? 3 : 0), delay: 7, transparent: 0 },
    ], 3);
    await page.goto("/en/tools/animated-gif-to-webp/");
    await page.getByTestId("file-input").setInputFiles([{ name: "anim.gif", mimeType: "image/gif", buffer: src }]);
    await expect(page.getByTestId("gif-status")).toHaveText(/40 × 30 px · 4 frames/);
    await page.getByRole("button", { name: "Convert to WebP" }).click();
    await expect(page.getByRole("heading", { name: "Your WebP animations are ready" })).toBeFocused();
    await expect(page.getByTestId("gif-status")).toContainText("3 frames");

    const { path, name } = await downloadResult(page, "anim.webp");
    expect(name).toBe("anim.webp");
    const out = await readFile(path);
    expect(out.subarray(0, 4).toString("latin1")).toBe("RIFF");
    expect(out.subarray(12, 16).toString("latin1")).toBe("VP8X");
    const d = await decodeWebp(page, out, [[5, 15], [25, 15], [35, 15]]);
    expect(d.count).toBe(3);
    // Plays as many times as the GIF does in the same browser.
    const original = await decodeWebp(page, src, [], "image/gif");
    expect(original.loops).toBe(3);
    expect(d.loops).toBe(original.loops);
    expect(d.frames.map((f) => f.duration)).toEqual([500, 100, 70]);
    const red = [255, 0, 0, 255], green = [0, 255, 0, 255], blue = [0, 0, 255, 255];
    expect(d.frames[0]!.at.every((p) => close(p, red))).toBe(true);
    expect(close(d.frames[1]!.at[0]!, green) && close(d.frames[1]!.at[1]!, red)).toBe(true);
    expect(close(d.frames[2]!.at[1]!, blue) && close(d.frames[2]!.at[2]!, red)).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("keeps transparent areas transparent", async ({ page }) => {
    const src = gif(20, 20, [
      { x: 5, y: 5, w: 10, h: 10, fill: () => 3, delay: 10 },
      { x: 5, y: 5, w: 10, h: 10, fill: () => 2, delay: 10 },
    ], 0);
    await page.goto("/en/tools/animated-gif-to-webp/");
    await page.getByTestId("file-input").setInputFiles([{ name: "alpha.gif", mimeType: "image/gif", buffer: src }]);
    await page.getByRole("button", { name: "Convert to WebP" }).click();
    const { path } = await downloadResult(page, "alpha.webp");
    const out = await readFile(path);
    expect(out[20]! & 0x10).toBe(0x10); // alpha flag
    const d = await decodeWebp(page, out, [[1, 1], [10, 10]]);
    expect(d.loops).toBe(Infinity);
    expect(d.frames[0]!.at[0]![3]).toBe(0);
    expect(close(d.frames[0]!.at[1]!, [0, 0, 255, 255])).toBe(true);
    expect(close(d.frames[1]!.at[1]!, [0, 255, 0, 255])).toBe(true);
  });

  test("refuses files that aren't GIFs, in Turkish, and zips a batch", async ({ page }) => {
    const a = gif(8, 8, [{ x: 0, y: 0, w: 8, h: 8, fill: () => 1, delay: 10 }, { x: 0, y: 0, w: 8, h: 8, fill: () => 2, delay: 10 }], 0);
    await page.goto("/tr/tools/animated-gif-to-webp/");
    await page.getByTestId("file-input").setInputFiles([
      { name: "a.gif", mimeType: "image/gif", buffer: a },
      { name: "b.gif", mimeType: "image/gif", buffer: a },
    ]);
    await page.getByTestId("file-input").setInputFiles(fixture("graphic.png"));
    await expect(page.getByTestId("gif-status").last()).toHaveText("Bu dosya bir GIF dosyası değil. Dosya adı ne derse desin, içeriği başka bir biçimde.");
    await page.getByRole("button", { name: "WebP'ye dönüştür" }).click();
    await expect(page.getByTestId("item-download")).toHaveCount(2);
    const { path, name } = await downloadResult(page, "all.zip");
    expect(name).toBe("webp-animasyonlar.zip");
    expect((await readFile(path)).subarray(0, 2).toString("latin1")).toBe("PK");
  });
});
