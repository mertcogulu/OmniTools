import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

function wav(channels: Int32Array[], sampleRate: number, bits: 16 | 24): Buffer {
  const n = channels[0]!.length;
  const ch = channels.length;
  const bytes = bits / 8;
  const data = Buffer.alloc(n * ch * bytes);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) data.writeIntLE(channels[c]![i]!, (i * ch + c) * bytes, bytes);
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(ch, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * ch * bytes, 8);
  fmt.writeUInt16LE(ch * bytes, 12);
  fmt.writeUInt16LE(bits, 14);
  const size = Buffer.alloc(4);
  const body = Buffer.concat([Buffer.from("WAVEfmt "), Buffer.from([16, 0, 0, 0]), fmt, Buffer.from("data"), (size.writeUInt32LE(data.length), size), data]);
  const riff = Buffer.alloc(4);
  riff.writeUInt32LE(body.length);
  return Buffer.concat([Buffer.from("RIFF"), riff, body]);
}

/** Decode a FLAC with the browser's own decoder: rate, channel count and 16-bit samples of channel 0. */
async function browserDecode(page: Page, flac: Buffer) {
  // The context's rate is the file's own (STREAMINFO), so nothing is resampled.
  const rate = (flac[18]! << 12) | (flac[19]! << 4) | (flac[20]! >> 4);
  return page.evaluate(async ([b64, rate]) => {
    const bytes = Uint8Array.from(atob(b64 as string), (c) => c.charCodeAt(0));
    const ctx = new OfflineAudioContext(1, 1, rate as number);
    const buf = await ctx.decodeAudioData(bytes.buffer);
    return { rate: buf.sampleRate, channels: buf.numberOfChannels, length: buf.length, first: Array.from(buf.getChannelData(0).subarray(0, 2000), (f) => Math.round(f * 32768)) };
  }, [flac.toString("base64"), rate] as const);
}

test.describe("FLAC conversion", () => {
  test("WAV to FLAC is lossless, smaller, and plays in the browser", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    const n = 22050 * 2 + 333;
    const l = Int32Array.from({ length: n }, (_, i) => Math.round(12000 * Math.sin(i / 8) + 3000 * Math.sin(i / 3.1)));
    const r = Int32Array.from(l, (v, i) => Math.round(0.6 * v + 4000 * Math.sin(i / 21)));
    const input = wav([l, r], 22050, 16);
    await page.goto("/en/tools/wav-to-flac/");
    await page.getByTestId("file-input").setInputFiles({ name: "take 1.wav", mimeType: "audio/wav", buffer: input });
    await expect(page.getByTestId("au-info")).toHaveText("0:02.0 · Stereo · 22,050 Hz · 16-bit PCM");
    await expect(page.getByTestId("fl-note")).toContainText("Lossless");
    await page.getByTestId("au-make").click();
    await expect(page.getByTestId("au-result")).toBeVisible();
    await expect(page.getByTestId("au-note")).toHaveText(/^\d+(\.\d)?% of the original size\.$/);
    const { path, name } = await downloadResult(page, "take 1.flac");
    expect(name).toBe("take 1.flac");
    const flac = await readFile(path);
    expect(flac.subarray(0, 4).toString("latin1")).toBe("fLaC");
    expect(flac.length).toBeLessThan(input.length * 0.75);
    const decoded = await browserDecode(page, flac);
    expect(decoded).toMatchObject({ rate: 22050, channels: 2, length: n });
    decoded.first.forEach((v, i) => expect(Math.abs(v - l[i]!)).toBeLessThanOrEqual(1));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("24-bit WAV stays 24-bit", async ({ page }) => {
    const a = Int32Array.from({ length: 6000 }, (_, i) => Math.round(4_000_000 * Math.sin(i / 5)));
    await page.goto("/en/tools/wav-to-flac/");
    await page.getByTestId("file-input").setInputFiles({ name: "hires.wav", mimeType: "audio/wav", buffer: wav([a], 96000, 24) });
    await expect(page.getByTestId("au-info")).toContainText("96,000 Hz · 24-bit PCM");
    await page.getByTestId("fl-level").selectOption("12");
    await page.getByTestId("au-make").click();
    const flac = await readFile((await downloadResult(page, "hires.flac")).path);
    // STREAMINFO: bits per sample − 1 is 23.
    expect((((flac[20]! & 1) << 4) | (flac[21]! >> 4)) + 1).toBe(24);
    expect(await browserDecode(page, flac)).toMatchObject({ rate: 96000, length: 6000 });
  });

  test("MP3 to FLAC decodes the MP3 and writes a playable FLAC", async ({ page }) => {
    const frames = Buffer.concat(Array.from({ length: 40 }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(413)])));
    await page.goto("/en/tools/mp3-to-flac/");
    await page.getByTestId("file-input").setInputFiles({ name: "podcast.mp3", mimeType: "audio/mpeg", buffer: frames });
    await expect(page.getByTestId("au-info")).toContainText("44,100 Hz · MP3");
    await expect(page.getByTestId("fl-note")).toContainText("can't bring back");
    await page.getByTestId("fl-depth").selectOption("24");
    await page.getByTestId("au-make").click();
    const flac = await readFile((await downloadResult(page, "podcast.flac")).path);
    expect((((flac[20]! & 1) << 4) | (flac[21]! >> 4)) + 1).toBe(24);
    const decoded = await browserDecode(page, flac);
    expect(decoded.rate).toBe(44100);
    expect(decoded.length).toBeGreaterThan(40000);
  });

  test("refuses files of the wrong kind", async ({ page }) => {
    await page.goto("/en/tools/wav-to-flac/");
    await page.getByTestId("file-input").setInputFiles({ name: "song.wav", mimeType: "audio/wav", buffer: Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(413)]) });
    await expect(page.getByTestId("au-error")).toContainText("WAV");
  });
});
