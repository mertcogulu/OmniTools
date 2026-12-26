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

/** Silence for the first second, then a 440 Hz tone. */
const toneAfter = (seconds: number, rate: number) => Float32Array.from({ length: seconds * rate }, (_, i) => (i < rate ? 0 : 0.5 * Math.sin((2 * Math.PI * 440 * (i - rate)) / rate)));

/** An MP3 of silent MPEG-1 layer III frames (128 kbps, 44.1 kHz). */
function silentMp3(frameCount: number): Buffer {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x44]);
  return Buffer.concat(Array.from({ length: frameCount }, () => frame));
}

/** Decodes a file in the page: length, channels, where the tone starts and its pitch. */
async function hear(page: Page, bytes: Buffer) {
  return page.evaluate(async (data) => {
    const buf = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(new Uint8Array(data).buffer);
    const d = buf.getChannelData(0);
    const rate = buf.sampleRate;
    const onset = d.findIndex((x) => Math.abs(x) > 0.25) / rate;
    let crossings = 0;
    for (let i = Math.round(rate * 1.2) + 1; i < Math.round(rate * 1.7); i++) if (d[i - 1]! < 0 && d[i]! >= 0) crossings++;
    return { duration: buf.duration, channels: buf.numberOfChannels, onset, hz: crossings * 2 };
  }, Array.from(bytes));
}

test.describe("Opus and AAC audio", () => {
  test("Compress audio makes a WAV into a much smaller Ogg Opus file, in step, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/compress-audio/");
    const tone = toneAfter(3, 44100);
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav([tone, tone], 44100) });
    await expect(page.getByTestId("au-info")).toHaveText("0:03.0 · stereo · 44,100 Hz");
    await expect(page.getByTestId("au-level-balanced")).toBeChecked();
    await expect(page.getByTestId("au-estimate")).toHaveText("About 36.5 KB");
    await page.getByTestId("au-make").click();
    const { path, name } = await downloadResult(page, "tone-compressed.ogg");
    expect(name).toBe("tone-compressed.ogg");
    const out = await readFile(path);
    expect(out.toString("latin1", 0, 4)).toBe("OggS");
    expect(out.toString("latin1", 28, 36)).toBe("OpusHead");
    await expect(page.getByTestId("au-note")).toContainText("% smaller.");
    const heard = await hear(page, out);
    expect(heard.duration).toBeCloseTo(3, 2);
    expect(heard.channels).toBe(2);
    expect(Math.abs(heard.onset - 1)).toBeLessThan(0.005);
    expect(Math.abs(heard.hz - 440)).toBeLessThanOrEqual(4);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("Compress audio can mix down to mono, and offers AAC in M4A where the browser encodes it", async ({ page }) => {
    await page.goto("/en/tools/compress-audio/");
    const aac = await page.evaluate(async () => !!(await AudioEncoder.isConfigSupported({ codec: "mp4a.40.2", sampleRate: 44100, numberOfChannels: 2, bitrate: 128000 })).supported);
    const tone = toneAfter(3, 44100);
    await page.getByTestId("file-input").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: wav([tone, tone], 44100) });
    await page.getByTestId("au-mono").check();
    await page.getByTestId("au-level-small").check();
    if (!aac) {
      await expect(page.getByTestId("au-codec-aac")).toHaveCount(0);
      await page.getByTestId("au-make").click();
      const { path } = await downloadResult(page, "mono.ogg");
      expect((await hear(page, await readFile(path))).channels).toBe(1);
      return;
    }
    await page.getByTestId("au-codec-aac").check();
    await page.getByTestId("au-make").click();
    const { path, name } = await downloadResult(page, "tone-compressed.m4a");
    expect(name).toBe("tone-compressed.m4a");
    const out = await readFile(path);
    expect(out.toString("latin1", 4, 8)).toBe("ftyp");
    const heard = await hear(page, out);
    expect(heard.channels).toBe(1);
    expect(heard.duration).toBeCloseTo(3, 1);
    expect(Math.abs(heard.onset - 1)).toBeLessThan(0.005);
  });

  test("MP3 to OGG converts at the chosen bitrate and refuses other files", async ({ page }) => {
    await page.goto("/en/tools/mp3-to-ogg/");
    await page.getByTestId("file-input").setInputFiles({ name: "song.wav", mimeType: "audio/wav", buffer: wav([toneAfter(2, 8000)], 8000) });
    await expect(page.getByTestId("au-error")).toBeVisible();
    await page.getByTestId("file-input").setInputFiles({ name: "quiet.mp3", mimeType: "audio/mpeg", buffer: silentMp3(40) });
    await expect(page.getByTestId("au-level-128")).toBeChecked();
    await page.getByTestId("au-level-96").check();
    await page.getByTestId("au-make").click();
    const { path, name } = await downloadResult(page, "quiet.ogg");
    expect(name).toBe("quiet.ogg");
    const out = await readFile(path);
    expect(out.toString("latin1", 28, 36)).toBe("OpusHead");
    const heard = await hear(page, out);
    expect(heard.duration).toBeGreaterThan(0.9);
    expect(heard.duration).toBeLessThan(1.1);
  });
});
