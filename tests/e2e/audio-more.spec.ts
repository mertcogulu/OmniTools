import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

/** A 16-bit PCM WAV of the given channels (samples in −1…1). */
function wav(channels: Float32Array[], sampleRate: number): Buffer {
  const n = channels[0]!.length;
  const ch = channels.length;
  const out = Buffer.alloc(44 + n * ch * 2);
  out.write("RIFF", 0, "latin1");
  out.writeUInt32LE(36 + n * ch * 2, 4);
  out.write("WAVEfmt ", 8, "latin1");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(ch, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * ch * 2, 28);
  out.writeUInt16LE(ch * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "latin1");
  out.writeUInt32LE(n * ch * 2, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(channels[c]![i]! * 32768))), 44 + (i * ch + c) * 2);
  return out;
}

function wavInfo(b: Buffer) {
  expect(b.toString("latin1", 0, 4)).toBe("RIFF");
  return { channels: b.readUInt16LE(22), rate: b.readUInt32LE(24), bits: b.readUInt16LE(34), frames: b.readUInt32LE(40) / (b.readUInt16LE(22) * (b.readUInt16LE(34) / 8)), sample: (k: number) => b.readInt16LE(44 + k * b.readUInt16LE(22) * 2) };
}

const tone = (seconds: number, rate: number, amp: number) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * 440 * i) / rate));

async function download(page: Page, name: string) {
  await expect(page.getByTestId("au-result")).toBeVisible();
  const { path, name: got } = await downloadResult(page, name);
  expect(got).toBe(name);
  return wavInfo(await readFile(path));
}

test.describe("more audio tools", () => {
  test("Test tone generator makes a tone and a sweep at the chosen level", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/generate-test-tone/");
    await page.getByTestId("tg-frequency").fill("30000");
    await expect(page.getByTestId("tg-invalid")).toHaveText("Enter frequencies from 1 to 23,999 Hz and a length from 0.1 to 600 seconds.");
    await expect(page.getByTestId("au-make")).toBeDisabled();
    await page.getByTestId("tg-frequency").fill("1000");
    await page.getByTestId("tg-length").fill("2");
    await page.getByTestId("tg-level").selectOption("-6");
    await page.getByTestId("tg-channels").selectOption("2");
    await page.getByTestId("au-make").click();
    const sine = await download(page, "sine-1000hz.wav");
    expect(sine).toMatchObject({ channels: 2, rate: 48000, bits: 16, frames: 96000 });
    // 1 kHz at 48 kHz: sample 492 (after the 5 ms fade-in) is a quarter cycle in, the peak at −6 dBFS.
    expect(sine.sample(492) / 32767).toBeCloseTo(10 ** (-6 / 20), 3);

    await page.getByTestId("tg-sweep").selectOption("log");
    await page.getByTestId("tg-end-frequency").fill("8000");
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("download-link")).toHaveAttribute("download", "sine-sweep-1000-8000hz.wav");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Audio waveform viewer shows levels and saves the waveform", async ({ page }) => {
    await page.goto("/en/tools/audio-waveform-viewer/");
    const left = tone(1, 8000, 0.5);
    const right = Float32Array.from(left, (s, i) => (i === 100 ? 1 : s / 2));
    await page.getByTestId("file-input").setInputFiles({ name: "levels.wav", mimeType: "audio/wav", buffer: wav([left, right], 8000) });
    const stats = page.getByTestId("wv-stats");
    await expect(stats).toContainText("Duration0:01.00");
    await expect(stats).toContainText("Sample rate8,000 Hz");
    await expect(stats).toContainText("Peak0 dBFS");
    await expect(stats).toContainText("Clipped samples1");
    await expect(page.getByRole("img", { name: "Waveform: Left" })).toBeVisible();
    await expect(page.getByRole("img", { name: "Waveform: Right" })).toBeVisible();
    await expect(page.getByText("peak −6 · RMS −9 dBFS")).toBeVisible();

    const svg = await downloadResult(page, "levels-waveform.svg", "wv-svg");
    expect((await readFile(svg.path, "utf8")).startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400"')).toBe(true);
    const png = await downloadResult(page, "levels-waveform.png", "wv-png");
    const bytes = await readFile(png.path);
    expect(bytes.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([1600, 400]);
  });

  test("Audio spectrum viewer finds the strongest frequency and saves the spectrogram", async ({ page }) => {
    await page.goto("/en/tools/audio-spectrum-viewer/");
    await page.getByTestId("file-input").setInputFiles({ name: "beep.wav", mimeType: "audio/wav", buffer: wav([Float32Array.from({ length: 16000 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 1000 * i) / 16000))], 16000) });
    await expect(page.getByTestId("sp-strongest")).toHaveText(/^Strongest frequency: 1(,000)? kHz at −6 dBFS\.$/);
    await expect(page.getByRole("img", { name: "Spectrogram from 0 to 8 kHz over 0:01.0; brighter is louder." })).toBeVisible();
    // The 1 kHz row is bright, the rest dark (log scale: 20 Hz to 8 kHz over 320 rows).
    const rows = await page.getByTestId("sp-canvas").evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext("2d")!.getImageData(400, 0, 1, c.height).data;
      const bright = (y: number) => d[y * 4]! + d[y * 4 + 1]! + d[y * 4 + 2]!;
      let best = 0;
      for (let y = 0; y < c.height; y++) if (bright(y) > bright(best)) best = y;
      return { best, top: bright(5) };
    });
    expect(Math.abs(rows.best - Math.round((1 - Math.log(1000 / 20) / Math.log(8000 / 20)) * 319))).toBeLessThanOrEqual(3);
    expect(rows.top).toBeLessThan(60);
    await page.getByTestId("sp-size").selectOption("8192");
    await expect(page.getByTestId("sp-strongest")).toContainText("−6 dBFS");
    const png = await downloadResult(page, "beep-spectrogram.png", "sp-png");
    const bytes = await readFile(png.path);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([800, 320]);
  });

  test("Merge audio joins files in order, resampling and upmixing", async ({ page }) => {
    await page.goto("/en/tools/merge-audio/");
    await page.getByTestId("file-input").setInputFiles([
      { name: "one.wav", mimeType: "audio/wav", buffer: wav([tone(1, 16000, 0.25)], 16000) },
      { name: "two.wav", mimeType: "audio/wav", buffer: wav([tone(0.5, 8000, 0.5), tone(0.5, 8000, 0.5)], 8000) },
    ]);
    await expect(page.getByTestId("mg-item")).toHaveCount(2);
    await expect(page.getByTestId("mg-summary")).toHaveText("2 files → 16,000 Hz, stereo.");
    await page.getByRole("button", { name: "Move two.wav up" }).click();
    await expect(page.getByTestId("mg-summary")).toHaveText("2 files → 8,000 Hz, stereo.");
    await page.getByRole("button", { name: "Move one.wav up" }).click();
    await page.getByTestId("mg-join").selectOption("gap");
    await page.getByTestId("mg-seconds").fill("0.5");
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-note")).toHaveText("Merged 2 files: 0:02.0.");
    const out = await download(page, "one-merged.wav");
    // 1 s + 0.5 s gap + 0.5 s resampled to 16 kHz.
    expect(out).toMatchObject({ channels: 2, rate: 16000, frames: 32000 });
    expect(out.sample(20000)).toBe(0);

    await page.getByTestId("mg-join").selectOption("crossfade");
    await page.getByTestId("mg-seconds").fill("2");
    await expect(page.getByTestId("au-make")).toBeDisabled();
    await page.getByTestId("mg-seconds").fill("0.25");
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-note")).toHaveText("Merged 2 files: 0:01.3.");
  });

  test("Merge audio asks for at least two files and flags ones that aren't audio", async ({ page }) => {
    await page.goto("/en/tools/merge-audio/");
    await page.getByTestId("file-input").setInputFiles([
      { name: "one.wav", mimeType: "audio/wav", buffer: wav([tone(0.5, 8000, 0.25)], 8000) },
      { name: "notes.wav", mimeType: "audio/wav", buffer: Buffer.from("not audio at all") },
    ]);
    await expect(page.getByTestId("mg-item").nth(1)).toContainText("isn't a MP3, WAV, OGG or FLAC file");
    await expect(page.getByTestId("au-make")).toBeDisabled();
    await page.getByRole("button", { name: "Remove notes.wav" }).click();
    await expect(page.getByTestId("au-make")).toBeDisabled();
  });
});
