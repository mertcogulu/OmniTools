import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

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

const sine = (n: number, rate: number, freq: number, amp: number) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / rate));

/**
 * An MP3 of silent MPEG-1 layer III frames: 128 kbps, 44.1 kHz, joint stereo,
 * 417 bytes each, with zeroed side information (no audio data).
 */
function silentMp3(frameCount: number): Buffer {
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x44]);
  return Buffer.concat(Array.from({ length: frameCount }, () => frame));
}

/** Format, rate, channels, bits and 16-bit samples (channel 0) of a WAV file. */
function readWav(b: Buffer) {
  expect(b.toString("latin1", 0, 4)).toBe("RIFF");
  expect(b.toString("latin1", 8, 12)).toBe("WAVE");
  let i = 12;
  let fmt = { format: 0, channels: 0, rate: 0, bits: 0 };
  while (i + 8 <= b.length) {
    const id = b.toString("latin1", i, i + 4);
    const len = b.readUInt32LE(i + 4);
    if (id === "fmt ") fmt = { format: b.readUInt16LE(i + 8), channels: b.readUInt16LE(i + 10), rate: b.readUInt32LE(i + 12), bits: b.readUInt16LE(i + 22) };
    if (id === "data") {
      const frames = len / ((fmt.bits / 8) * fmt.channels);
      const first = (k: number) => (fmt.bits === 16 ? b.readInt16LE(i + 8 + k * fmt.channels * 2) : NaN);
      return { ...fmt, frames, first, peak: () => (fmt.bits === 16 ? Math.max(...Array.from({ length: frames }, (_, k) => Math.abs(first(k)))) : NaN) };
    }
    i += 8 + len + (len & 1);
  }
  throw new Error("no data chunk");
}

async function load(page: Page, slug: string, name: string, buffer: Buffer) {
  await page.goto(`/en/tools/${slug}/`);
  await page.getByTestId("file-input").setInputFiles({ name, mimeType: name.endsWith(".mp3") ? "audio/mpeg" : "audio/wav", buffer });
  await expect(page.getByTestId("au-info")).toBeVisible();
}

async function make(page: Page, file: string) {
  await page.getByTestId("au-make").click();
  await expect(page.getByTestId("au-result")).toBeVisible();
  await expect(page.getByTestId("au-preview")).toHaveAttribute("src", /^blob:/);
  const { path, name } = await downloadResult(page, file);
  expect(name).toBe(file);
  return readWav(await readFile(path));
}

test.describe("audio tools", () => {
  test("Trim audio keeps the chosen part, to the sample", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await load(page, "trim-audio", "tone.wav", wav([sine(44100, 22050, 440, 0.5), sine(44100, 22050, 660, 0.5)], 22050));
    await expect(page.getByTestId("au-info")).toHaveText("0:02.0 · stereo · 22,050 Hz · peak −6 dBFS");
    await expect(page.getByTestId("au-waveform")).toBeVisible();
    await expect(page.getByTestId("au-end")).toHaveValue("0:02.0");
    await page.getByTestId("au-start").fill("0.5");
    await page.getByTestId("au-end").fill("1:01");
    await expect(page.getByTestId("au-keep")).toHaveText("Enter a start before the end, both between 0:00.0 and 0:02.0.");
    await expect(page.getByTestId("au-make")).toBeDisabled();
    await page.getByTestId("au-end").fill("0:01.5");
    await expect(page.getByTestId("au-keep")).toHaveText("Keeps 0:01.0 of audio.");
    const out = await make(page, "tone-trimmed.wav");
    expect(out).toMatchObject({ format: 1, channels: 2, rate: 22050, bits: 16, frames: 22050 });
    // The kept part starts half a second in: sample 11025 of the 440 Hz tone.
    expect(out.first(1)).toBe(Math.round(0.5 * Math.sin((2 * Math.PI * 440 * 11026) / 22050) * 32768));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("MP3 to WAV decodes at the MP3's own sample rate", async ({ page }) => {
    await load(page, "mp3-to-wav", "silence.mp3", silentMp3(40));
    await expect(page.getByTestId("au-info")).toContainText("stereo · 44,100 Hz · peak −∞ dBFS");
    await page.getByTestId("au-format").selectOption("pcm24");
    const out = await make(page, "silence.wav");
    expect(out).toMatchObject({ format: 1, channels: 2, rate: 44100, bits: 24 });
    // 40 frames of 1152 samples, give or take the decoder's delay and padding.
    expect(Math.abs(out.frames - 40 * 1152)).toBeLessThan(2400);
  });

  test("Normalize volume brings the peak to the target", async ({ page }) => {
    await load(page, "normalize-volume", "quiet.wav", wav([sine(8000, 8000, 250, 0.25)], 8000));
    await expect(page.getByTestId("au-info")).toHaveText("0:01.0 · mono · 8,000 Hz · peak −12 dBFS");
    await page.getByTestId("au-target").selectOption("-1");
    const out = await make(page, "quiet-normalized.wav");
    await expect(page.getByTestId("au-note")).toHaveText("Volume changed by +11 dB.");
    expect(out).toMatchObject({ channels: 1, rate: 8000, frames: 8000 });
    expect(out.peak() / 32768).toBeCloseTo(10 ** (-1 / 20), 3);
  });

  test("fade, reverse, mono and sample rate change", async ({ page }) => {
    const stereo = () => wav([sine(16000, 16000, 100, 0.5), sine(16000, 16000, 100, -0.5)], 16000);

    await load(page, "fade-audio-in-and-out", "a.wav", wav([new Float32Array(16000).fill(0.5)], 16000));
    await page.getByTestId("au-fade-in").fill("0.5");
    await page.getByTestId("au-fade-out").fill("0");
    await page.getByTestId("au-curve").selectOption("linear");
    const faded = await make(page, "a-faded.wav");
    expect(faded.first(0)).toBe(0);
    expect(faded.first(4000)).toBe(8192); // halfway through the fade-in: 0.25
    expect(faded.first(15999)).toBe(16384); // no fade-out: 0.5

    const ramp = Float32Array.from({ length: 8000 }, (_, i) => i / 16000);
    await load(page, "reverse-audio", "ramp.wav", wav([ramp], 8000));
    const reversed = await make(page, "ramp-reversed.wav");
    expect(reversed.first(0)).toBe(Math.round((7999 / 16000) * 32768));
    expect(reversed.first(7999)).toBe(0);

    await load(page, "convert-stereo-to-mono", "wide.wav", stereo());
    await expect(page.getByTestId("au-info")).toContainText("stereo");
    const mono = await make(page, "wide-mono.wav");
    expect(mono).toMatchObject({ channels: 1, frames: 16000 });
    expect(mono.peak()).toBe(0); // opposite channels cancel

    await load(page, "change-audio-sample-rate", "wide.wav", stereo());
    await page.getByTestId("au-rate").selectOption("48000");
    const resampled = await make(page, "wide-48khz.wav");
    expect(resampled).toMatchObject({ channels: 2, rate: 48000, frames: 48000 });
  });

  test("Remove audio silence cuts pauses, keeping a little at each edge", async ({ page }) => {
    // 1 s tone, 2 s near-silence, 1 s tone at 8 kHz.
    const rate = 8000;
    const c = new Float32Array(4 * rate);
    for (let i = 0; i < c.length; i++) c[i] = i < rate || i >= 3 * rate ? 0.5 * Math.sin(i / 3) : 0;
    await load(page, "remove-audio-silence", "talk.wav", wav([c], rate));
    await expect(page.getByTestId("au-found")).toHaveText("1 silent stretches found, 0:02.0 in total (dimmed above).");
    await page.getByTestId("au-keep-pad").selectOption("0.1");
    const out = await make(page, "talk-no-silence.wav");
    await expect(page.getByTestId("au-note")).toHaveText("Removed 0:01.8 of silence.");
    expect(out.frames).toBe(2.2 * rate);
    await page.getByTestId("au-scope").selectOption("edges");
    await page.getByTestId("au-threshold").selectOption("-30");
    await expect(page.getByTestId("au-found")).toHaveText("1 silent stretches found, 0:02.0 in total (dimmed above).");
    await page.getByTestId("au-make").click();
    // Only start and end count, and there is no silence there: nothing removed.
    await expect(page.getByTestId("au-note")).toHaveText("Removed 0:00.0 of silence.");
  });

  test("Adjust audio speed keeps the pitch, or changes it like a tape", async ({ page }) => {
    // Zero crossings a second of channel 0, away from the edges: twice the frequency.
    const hz = (w: ReturnType<typeof readWav>) => {
      let n = 0;
      for (let k = 201; k < w.frames - 200; k++) if (w.first(k - 1) < 0 !== w.first(k) < 0) n++;
      return n / 2 / ((w.frames - 401) / w.rate);
    };
    await load(page, "adjust-audio-speed", "voice.wav", wav([sine(8000, 8000, 440, 0.5)], 8000));
    await page.getByTestId("au-speed").selectOption("2");
    const kept = await make(page, "voice-2x.wav");
    await expect(page.getByTestId("au-note")).toHaveText("Length: 0:01.0 → 0:00.5.");
    expect(kept.frames).toBe(4000);
    expect(Math.abs(hz(kept) - 440)).toBeLessThan(10);

    await page.getByTestId("au-pitch-mode").selectOption("tape");
    await page.getByTestId("au-speed").selectOption("0.5");
    const tape = await make(page, "voice-0_5x.wav");
    expect(tape.frames).toBe(16000);
    expect(Math.abs(hz(tape) - 220)).toBeLessThan(5);
  });

  test("Adjust audio pitch moves the pitch and keeps the length", async ({ page }) => {
    const hz = (w: ReturnType<typeof readWav>) => {
      let n = 0;
      for (let k = 201; k < w.frames - 200; k++) if (w.first(k - 1) < 0 !== w.first(k) < 0) n++;
      return n / 2 / ((w.frames - 401) / w.rate);
    };
    await load(page, "adjust-audio-pitch", "note.wav", wav([sine(8000, 8000, 440, 0.5)], 8000));
    await page.getByTestId("au-semitones").selectOption("12");
    const up = await make(page, "note-up12.wav");
    expect(up.frames).toBe(8000);
    expect(Math.abs(hz(up) - 880)).toBeLessThan(20);
    await page.getByTestId("au-semitones").selectOption("-12");
    const down = await make(page, "note-down12.wav");
    expect(down.frames).toBe(8000);
    expect(Math.abs(hz(down) - 220)).toBeLessThan(10);
  });

  test("rejects files that aren't audio, whatever their name", async ({ page }) => {
    await page.goto("/en/tools/trim-audio/");
    await page.getByTestId("file-input").setInputFiles({ name: "song.wav", mimeType: "audio/wav", buffer: await readFile(fixture("graphic.png")) });
    await expect(page.getByTestId("au-error")).toContainText("isn't a MP3, WAV, OGG or FLAC file");
  });
});
