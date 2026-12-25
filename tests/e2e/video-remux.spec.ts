import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bytesReader, readVideoInfo } from "../../tools/video/container";
import { assertNoFileUpload, downloadResult, fixture, near, recordRequests } from "./helpers";

// WebM clips decode in every Chromium build, so playback checks use them; MP4/MOV results are
// checked by reading the files (H.264 decoding depends on the platform).
const RED = [208, 16, 16];
const BLUE = [16, 48, 208];

/** Play a video in the page: its duration, how far it can be seeked, and a pixel at given times. */
async function videoFacts(page: Page, bytes: Buffer, type: string, times: number[]) {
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
      return { duration: v.duration, seekable: v.seekable.length ? v.seekable.end(0) : 0, colours };
    },
    { data: Array.from(bytes), type, times },
  );
}
const info = (b: Buffer) => readVideoInfo(bytesReader(new Uint8Array(b)), b.length);

test.describe("Lossless video tools", () => {
  test("mute removes the sound track and leaves a seekable WebM, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mute-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await expect(page.getByTestId("mute-tracks")).toHaveText("Sound to remove: Opus");
    await page.getByTestId("mute-run").click();
    await expect(page.getByTestId("remux-line")).toHaveText("Removed: A_OPUS");
    const { path, name } = await downloadResult(page, "muted.webm");
    expect(name).toBe("clip-vp8-opus-muted.webm");
    const out = readFileSync(path);
    expect((await info(out)).tracks.map((t) => t.kind)).toEqual(["video"]);
    const facts = await videoFacts(page, out, "video/webm", [0.3, 1.5]);
    expect(facts.duration).toBeGreaterThan(2);
    expect(facts.seekable).toBeGreaterThan(2);
    expect(near(facts.colours[0], RED, 60)).toBe(true);
    expect(near(facts.colours[1], BLUE, 60)).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("trim starts at the keyframe before the chosen start and says so", async ({ page }) => {
    await page.goto("/en/tools/trim-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-keys.webm"));
    await page.getByTestId("trim-start").fill("0.7");
    await page.getByTestId("trim-end").fill("1.6");
    await expect(page.getByTestId("trim-plan")).toContainText("The new video runs from 0:00.50 to 0:01.60 (1.1 s).");
    await expect(page.getByTestId("trim-snapped")).toHaveText("It starts at 0:00.50, the nearest keyframe at or before 0:00.70: without re-encoding, a video can only start on a keyframe.");
    await page.getByTestId("trim-run").click();
    await expect(page.getByTestId("remux-line")).toHaveText("Cut from 0:00.50 to 0:01.60 of the original.");
    const { path, name } = await downloadResult(page, "cut.webm");
    expect(name).toBe("clip-keys-cut.webm");
    // Source 0.70 s is red, 1.20 s is blue: 0.2 s and 0.7 s into the cut.
    const facts = await videoFacts(page, readFileSync(path), "video/webm", [0.2, 0.7]);
    expect(facts.duration).toBeCloseTo(1.1, 1);
    expect(near(facts.colours[0], RED, 60)).toBe(true);
    expect(near(facts.colours[1], BLUE, 60)).toBe(true);

    await page.getByTestId("trim-end").fill("0.5");
    await page.getByTestId("trim-start").fill("0.9");
    await expect(page.getByTestId("trim-plan")).toHaveText("The end must come after the start.");
    await expect(page.getByTestId("trim-run")).toBeDisabled();
  });

  test("rotate changes the MP4 rotation flag and refuses WebM", async ({ page }) => {
    await page.goto("/en/tools/rotate-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await expect(page.getByTestId("video-error")).toContainText("Only MP4 and MOV files have a rotation setting.");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264-aac.mp4"));
    await expect(page.getByTestId("rotate-current")).toHaveText("Players now show it turned 0°.");
    await page.getByTestId("rotate-270").check();
    await page.getByTestId("rotate-run").click();
    await expect(page.getByTestId("remux-line")).toHaveText("Players will show it turned 270°.");
    const { path, name } = await downloadResult(page, "rotated.mp4");
    expect(name).toBe("clip-h264-aac-rotated.mp4");
    const out = readFileSync(path);
    expect(out.length).toBe(readFileSync(fixture("video/clip-h264-aac.mp4")).length);
    expect((await info(out)).tracks[0].rotation).toBe(270);
  });

  test("MOV to MP4 keeps or drops the tags as chosen; MP4 to MOV gives QuickTime", async ({ page }) => {
    await page.goto("/en/tools/mov-to-mp4/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264-aac.mp4"));
    await expect(page.getByTestId("video-error")).toHaveText("This isn't a MOV file. Choose a MOV video.");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-tagged.mov"));
    await page.getByTestId("remux-keep-tags").uncheck();
    await page.getByTestId("convert-run").click();
    const { path, name } = await downloadResult(page, "converted.mp4");
    expect(name).toBe("clip-tagged.mp4");
    const mp4 = await info(readFileSync(path));
    expect(mp4.container).toBe("mp4");
    expect(mp4.tracks.map((t) => t.kind)).toEqual(["video", "audio"]);
    expect(mp4.location).toBeUndefined();
    expect(mp4.model).toBeUndefined();

    await page.goto("/en/tools/mp4-to-mov/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264-aac.mp4"));
    await page.getByTestId("convert-run").click();
    const mov = await downloadResult(page, "converted.mov");
    expect(mov.name).toBe("clip-h264-aac.mov");
    const movInfo = await info(readFileSync(mov.path));
    expect(movInfo.container).toBe("mov");
    expect(movInfo.tracks.map((t) => t.codec)).toEqual(["H.264 (AVC) Baseline@L1.2", "AAC-LC"]);
  });
});
