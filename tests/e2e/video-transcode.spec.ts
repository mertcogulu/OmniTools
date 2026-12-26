import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bytesReader, readVideoInfo } from "../../tools/video/container";
import { assertNoFileUpload, downloadResult, fixture, near, recordRequests } from "./helpers";

// Re-encoding runs on WebCodecs. VP8, VP9 and Opus decode and encode in every Chromium build, so
// those results are played; H.264 and AAC depend on the platform (not in Linux CI builds), so the
// tests ask the browser what it can do and check accordingly.
const RED = [208, 16, 16];
const BLUE = [16, 48, 208];
const info = (b: Buffer) => readVideoInfo(bytesReader(new Uint8Array(b)), b.length);

/** Plays a file and reads colours at points, at the given times. */
async function look(page: Page, bytes: Buffer, type: string, times: number[], points: [number, number][] = [[2, 2]]) {
  return page.evaluate(
    async ({ data, type, times, points }) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
      await new Promise((resolve, reject) => {
        v.onloadeddata = resolve;
        v.onerror = () => reject(new Error(v.error?.message));
      });
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      const colours: number[][][] = [];
      for (const t of times) {
        await new Promise((resolve) => {
          v.onseeked = resolve;
          v.currentTime = t;
        });
        ctx.drawImage(v, 0, 0);
        colours.push(points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)));
      }
      return { duration: v.duration, width: v.videoWidth, height: v.videoHeight, colours };
    },
    { data: Array.from(bytes), type, times, points },
  );
}

/** How many nearly white pixels a region of the frame at `t` seconds has. */
async function whiteIn(page: Page, bytes: Buffer, t: number, r: { x: number; y: number; width: number; height: number }) {
  return page.evaluate(
    async ({ data, t, r }) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: "video/webm" }));
      await new Promise((resolve, reject) => {
        v.onloadeddata = resolve;
        v.onerror = () => reject(new Error(v.error?.message));
      });
      await new Promise((resolve) => {
        v.onseeked = resolve;
        v.currentTime = t;
      });
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(v, 0, 0);
      const d = ctx.getImageData(r.x, r.y, r.width, r.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n++;
      return n;
    },
    { data: Array.from(bytes), t, r },
  );
}

const canEncode = (page: Page, codec: string) => page.evaluate(async (codec) => !!(await VideoEncoder.isConfigSupported({ codec, width: 160, height: 120, bitrate: 300_000 })).supported, codec);
const canDecode = (page: Page, codec: string) => page.evaluate(async (codec) => !!(await VideoDecoder.isConfigSupported({ codec })).supported, codec);
const lines = (page: Page) => page.getByTestId("transcode-line").allTextContents();

test.describe("Re-encoding video", () => {
  test("Compress video encodes a WebM again as VP9, copies the Opus sound and plays, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/compress-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await page.getByTestId("transcode-quality-small").check();
    // The clip is 160 × 120: no smaller picture size to offer.
    await expect(page.getByTestId("transcode-size")).toHaveCount(0);
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "compressed.webm");
    expect(name).toBe("clip-vp9-opus-compressed.webm");
    const out = readFileSync(path);
    const facts = await info(out);
    expect(facts.container).toBe("webm");
    expect(facts.tracks.map((t) => t.codec)).toEqual(["VP9", "Opus"]);
    const said = await lines(page);
    expect(said[0]).toMatch(/^29\.\d KB → \d+(\.\d)? KB\. \d+% (smaller|larger)/);
    expect(said).toContain("Picture: VP9, 160 × 120.");
    expect(said).toContain("Sound copied unchanged (Opus).");
    const seen = await look(page, out, "video/webm", [0.3, 1.5]);
    expect(seen.duration).toBeCloseTo(2.07, 1);
    expect(near(seen.colours[0][0], RED, 60)).toBe(true);
    expect(near(seen.colours[1][0], BLUE, 60)).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Resize video scales to a typed width and keeps the shape", async ({ page }) => {
    await page.goto("/en/tools/resize-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByText("Now 160 × 120.")).toBeVisible();
    await expect(page.getByTestId("transcode-resize-custom")).toBeChecked();
    await page.getByTestId("transcode-width").fill("80");
    await expect(page.getByTestId("transcode-height")).toHaveText("The result will be 80 × 60.");
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "small.webm");
    expect(name).toBe("clip-vp9-opus-80x60.webm");
    const out = readFileSync(path);
    expect((await info(out)).tracks[0]).toMatchObject({ width: 80, height: 60 });
    const seen = await look(page, out, "video/webm", [1.5]);
    expect([seen.width, seen.height]).toEqual([80, 60]);
    expect(seen.duration).toBeCloseTo(2.07, 1);
    expect(near(seen.colours[0][0], BLUE, 60)).toBe(true);
  });

  test("Flip video mirrors a VP8 recording, pixel for pixel", async ({ page }) => {
    await page.goto("/en/tools/flip-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await expect(page.getByTestId("transcode-flip-h")).toBeChecked();
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "flipped.webm");
    expect(name).toBe("clip-vp8-opus-flipped.webm");
    const out = readFileSync(path);
    expect((await info(out)).tracks.map((t) => t.codec)).toEqual(["VP9", "Opus"]);
    expect(await lines(page)).toContain("Sound copied unchanged (Opus).");
    // Each output point shows what the source had at the mirrored column. The white square is
    // at x 37–67 half a second in, so an unchanged copy would fail at x 50 and x 110.
    const grid: [number, number][] = [];
    for (const x of [10, 50, 90, 110, 150]) for (const y of [20, 60, 100]) grid.push([x, y]);
    const source = await look(page, readFileSync(fixture("video/clip-vp8-opus.webm")), "video/webm", [0.5], grid.map(([x, y]) => [159 - x, y]));
    const flipped = await look(page, out, "video/webm", [0.5], grid);
    expect(flipped.colours[0].every((c, i) => near(c, source.colours[0][i], 70))).toBe(true);
    expect(near(flipped.colours[0][grid.findIndex(([x, y]) => x === 110 && y === 60)], [255, 255, 255], 60)).toBe(true);
    expect(near(flipped.colours[0][grid.findIndex(([x, y]) => x === 50 && y === 60)], RED, 60)).toBe(true);
  });

  test("Crop video keeps the typed area: the square shows up only once it moves into it", async ({ page }) => {
    await page.goto("/en/tools/crop-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await expect(page.getByTestId("crop-frame")).toBeVisible();
    await expect(page.getByTestId("transcode-run")).toBeDisabled();
    // Keep the right half: width first, so the left offset fits.
    await page.getByLabel("Width", { exact: true }).fill("80");
    await page.getByLabel("Left", { exact: true }).fill("80");
    await expect(page.getByTestId("crop-size")).toHaveText("The result will be 80 × 120.");
    await expect(page.getByTestId("crop-frame")).toHaveAccessibleName("Crop area: 80 × 120 pixels at 80, 0");
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "cropped.webm");
    expect(name).toBe("clip-vp8-opus-cropped.webm");
    const out = readFileSync(path);
    expect((await info(out)).tracks[0]).toMatchObject({ width: 80, height: 120 });
    // Half a second in, the square (x 37–67) is outside the kept half; near the end it is inside.
    const seen = await look(page, out, "video/webm", [0.5, 1.8], [[44, 60], [70, 10]]);
    expect([seen.width, seen.height]).toEqual([80, 120]);
    expect(near(seen.colours[0][0], RED, 60)).toBe(true);
    expect(near(seen.colours[1][0], [255, 255, 255], 60)).toBe(true);
    expect(near(seen.colours[1][1], BLUE, 60)).toBe(true);
  });

  test("Change aspect ratio adds black bars for 9:16 or crops to a square", async ({ page }) => {
    await page.goto("/en/tools/change-video-aspect-ratio/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByTestId("aspect-ratio-tall")).toBeChecked();
    await expect(page.getByTestId("aspect-mode-bars")).toBeChecked();
    await expect(page.getByTestId("aspect-size")).toHaveText("The result will be 120 × 214.");
    await page.getByTestId("transcode-run").click();
    const tall = await downloadResult(page, "tall.webm");
    expect(tall.name).toBe("clip-vp9-opus-9x16.webm");
    const bars = await look(page, readFileSync(tall.path), "video/webm", [0.3], [[60, 10], [60, 107], [60, 204]]);
    expect([bars.width, bars.height]).toEqual([120, 214]);
    expect(near(bars.colours[0][0], [0, 0, 0], 30)).toBe(true);
    expect(near(bars.colours[0][1], RED, 60)).toBe(true);
    expect(near(bars.colours[0][2], [0, 0, 0], 30)).toBe(true);

    await page.getByTestId("aspect-ratio-square").check();
    await page.getByTestId("aspect-mode-crop").check();
    await expect(page.getByTestId("aspect-size")).toHaveText("The result will be 120 × 120.");
    await page.getByTestId("transcode-run").click();
    const square = await downloadResult(page, "square.webm");
    expect(square.name).toBe("clip-vp9-opus-1x1.webm");
    const sq = await look(page, readFileSync(square.path), "video/webm", [1.5], [[60, 60]]);
    expect([sq.width, sq.height]).toEqual([120, 120]);
    expect(near(sq.colours[0][0], BLUE, 60)).toBe(true);
  });

  test("Change video speed doubles the speed and keeps the sound, re-encoded to the new length", async ({ page }) => {
    await page.goto("/en/tools/change-video-speed/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByTestId("speed-2")).toBeChecked();
    await expect(page.getByTestId("speed-sound")).toBeChecked();
    await expect(page.getByTestId("speed-length")).toHaveText(/^Length: 0:02\.\d → 0:01\.\d$/);
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "fast.webm");
    expect(name).toBe("clip-vp9-opus-2x.webm");
    const out = readFileSync(path);
    const facts = await info(out);
    expect(facts.tracks.map((t) => t.codec)).toEqual(["VP9", "Opus"]);
    expect(await lines(page)).toContain("Sound encoded again as Opus.");
    // Red for the first second of the source, blue after: 0.5 s at double speed.
    const seen = await look(page, out, "video/webm", [0.3, 0.75]);
    expect(seen.duration).toBeCloseTo(1.04, 1);
    expect(near(seen.colours[0][0], RED, 60)).toBe(true);
    expect(near(seen.colours[1][0], BLUE, 60)).toBe(true);
    const sound = await page.evaluate(async (data) => (await new AudioContext().decodeAudioData(new Uint8Array(data).buffer)).duration, Array.from(out));
    expect(sound).toBeGreaterThan(0.95);
    expect(sound).toBeLessThan(1.1);
  });

  test("Change video speed slows down to half and can leave the sound out", async ({ page }) => {
    await page.goto("/en/tools/change-video-speed/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await page.getByTestId("speed-0.5").check();
    await page.getByTestId("speed-sound").uncheck();
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "slow.webm");
    expect(name).toBe("clip-vp8-opus-0_5x.webm");
    const out = readFileSync(path);
    expect((await info(out)).tracks.map((t) => t.kind)).toEqual(["video"]);
    expect(await lines(page)).toContain("The sound was left out.");
    const seen = await look(page, out, "video/webm", [1.5, 2.6]);
    expect(seen.duration).toBeCloseTo(4.1, 0);
    expect(near(seen.colours[0][0], RED, 60)).toBe(true);
    expect(near(seen.colours[1][0], BLUE, 60)).toBe(true);
  });

  test("Change frame rate makes a constant 15 fps at the same length, copying the sound", async ({ page }) => {
    await page.goto("/en/tools/change-video-frame-rate/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await page.getByTestId("frame-rate-15").check();
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "15.webm");
    expect(name).toBe("clip-vp9-opus-15fps.webm");
    const out = readFileSync(path);
    const facts = await info(out);
    expect(facts.tracks[0].frameRate).toBeCloseTo(15, 0);
    expect(facts.tracks[0].variableFrameRate).toBeFalsy();
    expect(await lines(page)).toEqual(expect.arrayContaining(["Frame rate: 15 fps.", "Sound copied unchanged (Opus)."]));
    const seen = await look(page, out, "video/webm", [0.3, 1.5]);
    expect(seen.duration).toBeCloseTo(2.07, 1);
    expect(near(seen.colours[0][0], RED, 60)).toBe(true);
    expect(near(seen.colours[1][0], BLUE, 60)).toBe(true);
  });

  test("Add watermark puts a logo in the chosen corner at full opacity, shown on the preview first", async ({ page }) => {
    await page.goto("/en/tools/add-video-watermark/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByTestId("transcode-run")).toBeDisabled();
    await page.getByTestId("mark-kind-image").check();
    const logo = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 100;
      c.height = 50;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "rgb(0,200,0)";
      ctx.fillRect(0, 0, 100, 50);
      return c.toDataURL("image/png").split(",")[1];
    });
    await page.getByTestId("mark-image").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(logo, "base64") });
    await page.getByTestId("mark-size-large").check();
    await page.getByTestId("mark-opacity").fill("100");
    await expect(page.getByTestId("spot-br")).toBeChecked();
    await expect(page.getByTestId("overlay-preview")).toBeVisible();
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "marked.webm");
    expect(name).toBe("clip-vp9-opus-watermarked.webm");
    // 30 % of 160 px wide (48 × 24), 5 px from the bottom-right corner.
    const seen = await look(page, readFileSync(path), "video/webm", [0.3, 1.5], [[131, 103], [2, 2], [100, 103]]);
    expect(near(seen.colours[0][0], [0, 200, 0], 60)).toBe(true);
    expect(near(seen.colours[1][0], [0, 200, 0], 60)).toBe(true);
    expect(near(seen.colours[0][1], RED, 60)).toBe(true);
    expect(near(seen.colours[0][2], RED, 60)).toBe(true);
  });

  test("Add watermark writes text at the top centre", async ({ page }) => {
    await page.goto("/en/tools/add-video-watermark/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await page.getByTestId("mark-text").fill("TULYRA TULYRA");
    await page.getByTestId("mark-size-large").check();
    await page.getByTestId("mark-opacity").fill("100");
    await page.getByTitle("Top centre").click();
    await expect(page.getByTestId("spot-tc")).toBeChecked();
    await page.getByTestId("transcode-run").click();
    const { path } = await downloadResult(page, "text.webm");
    const white = await whiteIn(page, readFileSync(path), 1.5, { x: 20, y: 4, width: 120, height: 14 });
    expect(white).toBeGreaterThan(20);
    expect(await whiteIn(page, readFileSync(path), 1.5, { x: 20, y: 95, width: 120, height: 20 })).toBe(0);
  });

  test("Add subtitles burns each line in for its time only", async ({ page }) => {
    await page.goto("/en/tools/add-subtitles-to-video/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await page.getByTestId("subs-file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("just some notes") });
    await expect(page.getByTestId("subs-error")).toHaveText("No subtitle lines were found in this file. Choose an .srt or .vtt file.");
    const srt = "1\n00:00:00,200 --> 00:00:01,000\nHELLO WORLD\n\n2\n00:00:01,800 --> 00:00:02,000\n<b>END</b>\n";
    await page.getByTestId("subs-file").setInputFiles({ name: "clip.srt", mimeType: "application/x-subrip", buffer: Buffer.from(srt) });
    await expect(page.getByTestId("subs-summary")).toHaveText("Subtitle lines: 2, from 0:00.2 to 0:02.0.");
    await page.getByTestId("subs-size-large").check();
    await expect(page.getByTestId("overlay-preview")).toBeVisible();
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "subbed.webm");
    expect(name).toBe("clip-vp9-opus-subtitled.webm");
    const out = readFileSync(path);
    const band = { x: 20, y: 98, width: 120, height: 16 };
    expect(await whiteIn(page, out, 0.5, band)).toBeGreaterThan(20);
    expect(await whiteIn(page, out, 1.4, band)).toBe(0);
  });

  test("Merge videos joins same-settings WebM clips without encoding again, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/merge-videos/");
    await page.getByTestId("file-input").setInputFiles([fixture("video/clip-vp9-opus.webm"), fixture("video/clip-vp9-opus.webm")]);
    await expect(page.getByTestId("merge-item")).toHaveCount(2);
    await expect(page.getByTestId("merge-plan")).toContainText("joined without encoding again");
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "merged.webm");
    expect(name).toBe("clip-vp9-opus-merged.webm");
    expect(await lines(page)).toEqual(["2 clips joined, 0:04.1 long.", "Picture copied unchanged (VP9).", "Sound copied unchanged (Opus)."]);
    const out = readFileSync(path);
    const facts = await info(out);
    expect(facts.container).toBe("webm");
    expect(facts.tracks.map((t) => t.codec)).toEqual(["VP9", "Opus"]);
    const seen = await look(page, out, "video/webm", [0.5, 1.5, 2.6, 3.6]);
    expect(seen.duration).toBeCloseTo(4.15, 1);
    expect(seen.colours.map((c) => (near(c[0], RED, 60) ? "red" : near(c[0], BLUE, 60) ? "blue" : "?"))).toEqual(["red", "blue", "red", "blue"]);
    const sound = await page.evaluate(async (data) => (await new OfflineAudioContext(1, 1, 48000).decodeAudioData(new Uint8Array(data).buffer)).duration, Array.from(out));
    expect(sound).toBeGreaterThan(3.9);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Merge videos copies same-settings MP4 pictures and encodes sound again when it would not line up", async ({ page }) => {
    await page.goto("/en/tools/merge-videos/");
    await page.getByTestId("file-input").setInputFiles([fixture("video/clip-h264-aac.mp4"), fixture("video/clip-h264-aac.mp4"), fixture("video/clip-h264-aac.mp4")]);
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "merged.mp4");
    expect(name).toBe("clip-h264-aac-merged.mp4");
    // The picture is copied anywhere. This clip's sound ends 80 ms before its picture, so copied
    // frames can't line up at the joins: the sound is encoded again where the browser decodes AAC.
    const [joined, picture, sound] = await lines(page);
    expect([joined, picture]).toEqual(["3 clips joined, 0:06.4 long.", "Picture copied unchanged (H.264)."]);
    const decodesAac = await page.evaluate(async () => !!(await AudioDecoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 1 })).supported);
    expect(sound).toMatch(decodesAac ? /^Sound encoded again as (AAC|Opus)\.$/ : /^Left out: a sound track \(AAC/);
    const facts = await info(readFileSync(path));
    expect(facts.container).toBe("mp4");
    expect(facts.tracks[0].codec).toMatch(/^H\.264/);
    expect(facts.duration).toBeCloseTo(6.44, 1);
  });

  test("Merge videos encodes different clips again into one, in the chosen order", async ({ page }) => {
    await page.goto("/en/tools/merge-videos/");
    await page.getByTestId("file-input").setInputFiles([fixture("video/clip-vp9-opus.webm"), fixture("video/clip-vp8-opus.webm")]);
    await expect(page.getByTestId("merge-plan")).toHaveText("These clips differ in size, format or codec, so they'll be encoded again at 160 × 120, the first clip's size; clips of another shape get black bars. The result is a WebM file.");
    await page.getByRole("button", { name: "Move clip-vp8-opus.webm up" }).click();
    await expect(page.getByTestId("merge-item").first()).toContainText("clip-vp8-opus.webm");
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "mixed.webm");
    expect(name).toBe("clip-vp8-opus-merged.webm");
    expect(await lines(page)).toEqual(["2 clips joined, 0:04.1 long.", "Picture: VP9, 160 × 120.", "Sound encoded again as Opus."]);
    const out = readFileSync(path);
    const seen = await look(page, out, "video/webm", [0.5, 1.5, 2.6, 3.6]);
    expect(seen.duration).toBeCloseTo(4.14, 1);
    expect(seen.colours.map((c) => (near(c[0], RED, 60) ? "red" : near(c[0], BLUE, 60) ? "blue" : "?"))).toEqual(["red", "blue", "red", "blue"]);
  });

  test("Merge videos needs two videos and names files it can't use", async ({ page }) => {
    await page.goto("/en/tools/merge-videos/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByText("Add at least two videos.")).toBeVisible();
    await expect(page.getByTestId("transcode-run")).toBeDisabled();
    await page.getByTestId("file-input").setInputFiles({ name: "notes.mp4", mimeType: "video/mp4", buffer: Buffer.from("just some notes, not a video") });
    await expect(page.getByTestId("merge-item").nth(1)).toContainText("This isn't an MP4, MOV, WebM or MKV video.");
    await expect(page.getByTestId("transcode-run")).toBeDisabled();
    await page.getByRole("button", { name: "Remove notes.mp4" }).click();
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await expect(page.getByTestId("transcode-run")).toBeEnabled();
  });

  test("WebM to MP4 makes H.264 and AAC where the browser can encode them", async ({ page }) => {
    await page.goto("/en/tools/webm-to-mp4/");
    const h264 = await canEncode(page, "avc1.42e00c");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp8-opus.webm"));
    await page.getByTestId("transcode-run").click();
    const { path, name } = await downloadResult(page, "converted.mp4");
    expect(name).toBe("clip-vp8-opus.mp4");
    const out = readFileSync(path);
    const facts = await info(out);
    expect(facts.container).toBe("mp4");
    const [video, audio] = facts.tracks;
    expect(video.codec).toMatch(h264 ? /^H\.264/ : /^VP9/);
    expect(await lines(page)).toContain(`Picture: ${h264 ? "H.264" : "VP9"}, 160 × 120.`);
    expect(["AAC-LC", "Opus"]).toContain(audio.codec);
    if (await canDecode(page, video.mime ?? "vp09.00.10.08")) {
      const seen = await look(page, out, "video/mp4", [0.3, 1.5]);
      expect(seen.duration).toBeCloseTo(2.07, 1);
      expect(near(seen.colours[0][0], RED, 60)).toBe(true);
      expect(near(seen.colours[1][0], BLUE, 60)).toBe(true);
    }
  });

  test("MP4 to WebM encodes H.264 as VP9, or says the browser can't decode it", async ({ page }) => {
    await page.goto("/en/tools/mp4-to-webm/");
    const decodes = await canDecode(page, "avc1.42C00C");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264-aac.mp4"));
    await page.getByTestId("transcode-run").click();
    if (!decodes) {
      await expect(page.getByTestId("transcode-error")).toHaveText("This browser can't decode the video's format (H.264).");
      return;
    }
    const { path, name } = await downloadResult(page, "converted.webm");
    expect(name).toBe("clip-h264-aac.webm");
    const out = readFileSync(path);
    expect((await info(out)).tracks.map((t) => t.codec)).toEqual(["VP9", "Opus"]);
    expect(await lines(page)).toEqual(expect.arrayContaining(["Picture: VP9, 160 × 120.", "Sound encoded again as Opus."]));
    const seen = await look(page, out, "video/webm", [0.3, 1.5]);
    expect(seen.duration).toBeCloseTo(2.15, 1);
    expect(near(seen.colours[0][0], RED, 60)).toBe(true);
    expect(near(seen.colours[1][0], BLUE, 60)).toBe(true);
  });
});
