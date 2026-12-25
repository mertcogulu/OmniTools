import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, downloadResult, fixture, near, pixels, recordRequests } from "./helpers";

// The clip: 2 s at 160 × 120, red for the first second and blue for the second, a white square moving
// right, and a 440 Hz tone (scripts/generate-video-fixtures.mjs). WebM (VP8 + Opus) plays in every
// Chromium build; H.264 files are only parsed here, not decoded.
const WEBM = fixture("video/clip-vp8-opus.webm");
const TAGGED = fixture("video/clip-tagged.mov");
const RED = [208, 16, 16];
const BLUE = [16, 48, 208];

/** Decode a GIF with the browser's own ImageDecoder: frame count and one pixel of the first and last frames. */
async function gifFacts(page: Page, bytes: Uint8Array) {
  return page.evaluate(async (data) => {
    const dec = new ImageDecoder({ data: new Uint8Array(data), type: "image/gif" });
    await dec.tracks.ready;
    const count = dec.tracks.selectedTrack!.frameCount;
    const px = async (i: number) => {
      const { image } = await dec.decode({ frameIndex: i });
      const c = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      return { size: [image.displayWidth, image.displayHeight], corner: Array.from(ctx.getImageData(2, 2, 1, 1).data) };
    };
    return { count, first: await px(0), last: await px(count - 1) };
  }, Array.from(bytes));
}

test.describe("Video tools", () => {
  test("metadata viewer shows what a phone video reveals, its tracks, and a JSON report, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/inspect-video-metadata/");
    await page.getByTestId("file-input").setInputFiles(TAGGED);
    await expect(page.getByTestId("video-summary")).toContainText("MOV · 0:02.1 · 160 × 120");
    await expect(page.getByTestId("reveal-location")).toHaveText("41.0082, 28.9784 · 39 m altitude");
    await expect(page.getByTestId("reveal-device")).toHaveText("Apple iPhone 15 Pro");
    await expect(page.getByTestId("reveal-software")).toHaveText("18.2");
    await expect(page.getByTestId("reveal-title")).toHaveText("Fixture clip");
    await expect(page.getByTestId("reveal-created")).toContainText("2026");
    await expect(page.getByTestId("info-container")).toHaveText("MOV (qt)");
    await expect(page.getByTestId("track-video").getByTestId("track-codec")).toHaveText("H.264 (AVC) Baseline@L1.2");
    await expect(page.getByTestId("track-video").getByTestId("track-resolution")).toHaveText("160 × 120");
    await expect(page.getByTestId("track-audio").getByTestId("track-codec")).toHaveText("AAC-LC");
    await expect(page.getByTestId("track-audio").getByTestId("track-rate")).toHaveText("48,000 Hz");
    const { path } = await downloadResult(page, "report.json", "video-report");
    const report = JSON.parse(readFileSync(path, "utf8"));
    expect(report).toMatchObject({ container: "mov", model: "iPhone 15 Pro", location: { lat: 41.0082, lon: 28.9784 } });

    await page.getByTestId("file-input").setInputFiles(WEBM);
    await expect(page.getByTestId("info-container")).toHaveText("WebM");
    await expect(page.getByTestId("track-video").getByTestId("track-codec")).toHaveText("VP8");
    await expect(page.getByTestId("track-plays-video")).toHaveText("Yes");
    await expect(page.getByTestId("reveal-location")).toHaveCount(0);

    await page.getByTestId("file-input").setInputFiles(fixture("a-2-pages.pdf"));
    await expect(page.getByTestId("video-error")).toContainText("isn't an MP4, MOV, WebM, MKV or AVI video");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("extracts evenly spread frames that show the right moments, and zips them", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/extract-video-frames/");
    await page.getByTestId("file-input").setInputFiles(WEBM);
    await page.getByTestId("frames-count").fill("4");
    await expect(page.getByTestId("frames-plan")).toHaveText("4 frames");
    await page.getByTestId("frames-format").selectOption("png");
    await page.getByTestId("frames-run").click();
    await expect(page.getByTestId("frame-item")).toHaveCount(4);
    const { path, name } = await downloadResult(page, "frames.zip", "frames-zip");
    expect(name).toBe("clip-vp8-opus-frames.zip");
    const files = unzipSync(readFileSync(path));
    const names = Object.keys(files).sort();
    expect(names).toHaveLength(4);
    expect(names[0]).toMatch(/^clip-vp8-opus-001-0-00\.25\d\.png$/);
    // Frame 1 (0.25 s) is red, frame 4 (1.75 s) is blue.
    const [first] = await pixels(page, files[names[0]], [[2, 2]]);
    const [last] = await pixels(page, files[names[3]], [[2, 2]]);
    expect(near(first, RED, 60)).toBe(true);
    expect(near(last, BLUE, 60)).toBe(true);

    // Exact times, typed.
    await page.getByTestId("frames-mode-times").check();
    await page.getByTestId("frames-times").fill("0:01.5\n9:99\n0.4");
    await expect(page.getByTestId("frames-plan")).toHaveText("2 frames");
    await page.getByTestId("frames-size").selectOption("320");
    await page.getByTestId("frames-format").selectOption("jpeg");
    await page.getByTestId("frames-run").click();
    await expect(page.getByTestId("frame-item")).toHaveCount(2);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("makes a GIF of the chosen range with the chosen rate and width", async ({ page }) => {
    await page.goto("/en/tools/video-to-gif/");
    await page.getByTestId("file-input").setInputFiles(WEBM);
    await expect(page.getByTestId("gif-end")).toHaveValue(/^0:02\.0$/);
    await page.getByTestId("gif-start").fill("0.2");
    await page.getByTestId("gif-end").fill("1.8");
    await page.getByTestId("gif-fps").selectOption("5");
    await page.getByTestId("gif-width").selectOption("160");
    await expect(page.getByTestId("gif-plan")).toHaveText("8 frames · 160 × 120 px · 1.6 s");
    await page.getByTestId("gif-run").click();
    await expect(page.getByTestId("gif-summary")).toContainText("8 frames · 160 × 120 px");
    const { path, name } = await downloadResult(page, "clip.gif");
    expect(name).toBe("clip-vp8-opus.gif");
    const facts = await gifFacts(page, new Uint8Array(readFileSync(path)));
    expect(facts.count).toBe(8);
    expect(facts.first.size).toEqual([160, 120]);
    expect(near(facts.first.corner, RED, 60)).toBe(true);
    expect(near(facts.last.corner, BLUE, 60)).toBe(true);

    await page.getByTestId("gif-again").click();
    await page.getByTestId("gif-end").fill("0.1");
    await expect(page.getByTestId("gif-plan")).toHaveText("The end must come after the start.");
    await expect(page.getByTestId("gif-run")).toBeDisabled();
  });

  test("extracts the sound as WAV and FLAC at the original rate", async ({ page }) => {
    await page.goto("/en/tools/extract-audio-from-video/");
    await page.getByTestId("file-input").setInputFiles(WEBM);
    await expect(page.getByTestId("audio-track")).toHaveText("Audio track: Opus · 2 ch · 48,000 Hz");
    await page.getByTestId("audio-run").click();
    await expect(page.getByTestId("audio-summary")).toContainText("clip-vp8-opus.wav");
    const wav = readFileSync((await downloadResult(page, "a.wav")).path);
    expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(48000);
    const seconds = (wav.length - 44) / (48000 * 2 * 2);
    expect(seconds).toBeGreaterThan(1.8);
    expect(seconds).toBeLessThan(2.3);

    await page.getByTestId("audio-format-flac16").check();
    await page.getByTestId("audio-run").click();
    await expect(page.getByTestId("audio-summary")).toContainText("clip-vp8-opus.flac");
    const flac = readFileSync((await downloadResult(page, "a.flac")).path);
    expect(flac.toString("latin1", 0, 4)).toBe("fLaC");
    expect(flac.length).toBeLessThan(wav.length);
  });
});
