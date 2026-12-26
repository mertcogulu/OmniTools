import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bytesReader, readVideoInfo } from "../../tools/video/container";
import { assertNoFileUpload, downloadResult, fixture, near, recordRequests } from "./helpers";

// VP9 and Opus decode in every Chromium build, so the MP4 made from the VP9 WebM is played;
// H.264 results are checked by reading the files (H.264 decoding depends on the platform).
const RED = [208, 16, 16];
const BLUE = [16, 48, 208];
const info = (b: Buffer) => readVideoInfo(bytesReader(new Uint8Array(b)), b.length);

async function play(page: Page, bytes: Buffer, type: string, times: number[]) {
  return page.evaluate(
    async ({ data, type, times }) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
      await new Promise((resolve, reject) => {
        v.onloadeddata = resolve;
        v.onerror = () => reject(new Error(v.error?.message));
      });
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
      const ctx = c.getContext("2d")!;
      const colours: number[][] = [];
      for (const t of times) {
        await new Promise((resolve) => {
          v.onseeked = resolve;
          v.currentTime = t;
        });
        ctx.drawImage(v, 0, 0);
        colours.push(Array.from(ctx.getImageData(2, 2, 1, 1).data));
      }
      return { duration: v.duration, colours };
    },
    { data: Array.from(bytes), type, times },
  );
}

test.describe("Moving video between MKV and MP4", () => {
  test("MKV to MP4 moves VP9 and Opus into an MP4 that plays, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mkv-to-mp4/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByTestId("remux-keep-tags")).toBeChecked();
    await expect(page.locator("label").filter({ has: page.getByTestId("remux-keep-tags") })).toContainText("Keep the recording date");
    await page.getByTestId("convert-run").click();
    const { path, name } = await downloadResult(page, "converted.mp4");
    expect(name).toBe("clip-vp9-opus.mp4");
    const out = readFileSync(path);
    const facts = await info(out);
    expect(facts.container).toBe("mp4");
    expect(facts.tracks.map((t) => t.codec)).toEqual(["VP9 profile 0", "Opus"]);
    const played = await play(page, out, "video/mp4", [0.3, 1.5]);
    expect(played.duration).toBeCloseTo(2.07, 1);
    expect(near(played.colours[0], RED, 60)).toBe(true);
    expect(near(played.colours[1], BLUE, 60)).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("MKV to MP4 rewrites Chrome's H.264 recordings and refuses VP8", async ({ page }) => {
    await page.goto("/en/tools/mkv-to-mp4/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264.mkv"));
    await page.getByTestId("convert-run").click();
    const { path } = await downloadResult(page, "h264.mp4");
    const facts = await info(readFileSync(path));
    expect(facts.tracks.map((t) => t.codec)).toEqual(["H.264 (AVC) Baseline@L1.2", "Opus"]);

    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await page.getByTestId("convert-run").click();
    await expect(page.getByTestId("remux-error")).toHaveText("The video is in a format (VP8) that can't go into the new container without re-encoding.");
  });

  test("MP4 to MKV keeps the tracks, warns about rotation and drops the date when asked", async ({ page }) => {
    // A phone-style turned video: made with the rotate tool first.
    await page.goto("/en/tools/rotate-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264-aac.mp4"));
    await page.getByTestId("rotate-90").check();
    await page.getByTestId("rotate-run").click();
    const turned = await downloadResult(page, "turned.mp4");

    await page.goto("/en/tools/mp4-to-mkv/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByTestId("video-error")).toHaveText("This isn't an MP4 or MOV file. Choose an MP4 video.");
    await page.getByTestId("file-input").setInputFiles(turned.path);
    await page.getByTestId("convert-run").click();
    await expect(page.getByTestId("remux-line")).toHaveText("This video is marked to be shown turned 90°. MKV has no such setting, so players will show it unturned.");
    const { path, name } = await downloadResult(page, "converted.mkv");
    expect(name).toBe("turned.mkv");
    const mkv = await info(readFileSync(path));
    expect(mkv.container).toBe("mkv");
    expect(mkv.tracks.map((t) => t.kind)).toEqual(["video", "audio"]);
    expect(mkv.durationEstimated).toBeFalsy();
    expect(mkv.duration).toBeCloseTo(2.15, 1);

    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-tagged.mov"));
    await page.getByTestId("convert-run").click();
    expect((await info(readFileSync((await downloadResult(page, "dated.mkv")).path))).created).toBeDefined();
    await page.getByTestId("remux-keep-tags").uncheck();
    await page.getByTestId("convert-run").click();
    expect((await info(readFileSync((await downloadResult(page, "undated.mkv")).path))).created).toBeUndefined();
  });
});
