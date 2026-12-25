import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

const be32 = (n: number) => Buffer.from([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const le32 = (n: number) => Buffer.from([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]);
const ss = (n: number) => Buffer.from([(n >>> 21) & 127, (n >>> 14) & 127, (n >>> 7) & 127, n & 127]);

/** Silent MPEG-1 layer III frames standing in for the audio of an MP3. */
const FRAMES = Buffer.concat(Array.from({ length: 4 }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x44]), Buffer.alloc(413)])));

function mp3WithTitle(title: string): Buffer {
  const frame = Buffer.concat([Buffer.from("TIT2"), be32(title.length + 1), Buffer.from([0, 0, 0]), Buffer.from(title, "latin1")]);
  return Buffer.concat([Buffer.from("ID3"), Buffer.from([3, 0, 0]), ss(frame.length), frame, FRAMES]);
}

function flac(): Buffer {
  const streaminfo = Buffer.alloc(34);
  streaminfo.writeUInt16BE(4096, 0);
  streaminfo.writeUInt16BE(4096, 2);
  // 44.1 kHz, 2 channels, 16 bits, 0 samples.
  streaminfo.set([0x0a, 0xc4, 0x42, 0xf0], 10);
  return Buffer.concat([Buffer.from("fLaC"), Buffer.from([0x80, 0, 0, 34]), streaminfo, Buffer.from([0xff, 0xf8, 0x69, 0x08])]);
}

function wav(): Buffer {
  const data = Buffer.alloc(800);
  const body = Buffer.concat([Buffer.from("WAVEfmt "), le32(16), Buffer.from([1, 0, 1, 0]), le32(8000), le32(16000), Buffer.from([2, 0, 16, 0]), Buffer.from("data"), le32(data.length), data]);
  return Buffer.concat([Buffer.from("RIFF"), le32(body.length), body]);
}

async function load(page: Page, name: string, buffer: Buffer) {
  await page.goto("/en/tools/edit-audio-metadata/");
  await page.getByTestId("file-input").setInputFiles({ name, mimeType: "application/octet-stream", buffer });
  await expect(page.getByTestId("tg-found")).toBeVisible();
}

async function save(page: Page, name: string) {
  await page.getByTestId("au-make").click();
  await expect(page.getByTestId("au-result")).toBeVisible();
  const out = await downloadResult(page, name);
  expect(out.name).toBe(name);
  return readFile(out.path);
}

test.describe("edit audio metadata", () => {
  test("rewrites MP3 tags and the cover, leaving the audio bytes untouched", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await load(page, "song.mp3", mp3WithTitle("Old title"));
    await expect(page.getByTestId("tg-found")).toHaveText("Tags found: ID3v2.3.");
    await expect(page.getByTestId("tg-title")).toHaveValue("Old title");
    await page.getByTestId("tg-title").fill("New Song");
    await page.getByTestId("tg-artist").fill("Ayşe Çelik");
    await page.getByTestId("tg-track").fill("3/12");
    const png = await readFile(fixture("graphic.png"));
    await page.getByTestId("tg-cover-input").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: png });
    await expect(page.getByRole("img", { name: "Current cover picture" })).toBeVisible();
    const out = await save(page, "song.mp3");
    expect(out.subarray(0, 4).toString("latin1")).toBe("ID3\u0003");
    expect(out.subarray(out.length - FRAMES.length).equals(FRAMES)).toBe(true);
    const text = out.toString("latin1");
    expect(text).toContain("New Song");
    expect(text).not.toContain("Old title");
    expect(out.includes(Buffer.from("\ufeffAyşe Çelik", "utf16le"))).toBe(true);
    expect(out.includes(png)).toBe(true);

    // Reading the saved file back shows the new tags.
    await load(page, "song.mp3", out);
    await expect(page.getByTestId("tg-artist")).toHaveValue("Ayşe Çelik");
    await expect(page.getByTestId("tg-track")).toHaveValue("3/12");
    await expect(page.getByTestId("tg-cover")).toBeVisible();
    // Clearing everything leaves only the audio.
    await page.getByTestId("tg-clear").click();
    const bare = await save(page, "song.mp3");
    expect(bare.equals(FRAMES)).toBe(true);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("writes FLAC Vorbis comments and a cover picture", async ({ page }) => {
    const input = flac();
    await load(page, "track.flac", input);
    await expect(page.getByTestId("tg-found")).toHaveText("This file has no tags yet.");
    await page.getByTestId("tg-title").fill("Gece");
    await page.getByTestId("tg-year").fill("2024");
    const jpg = await readFile(fixture("photo-portrait.jpg"));
    await page.getByTestId("tg-cover-input").setInputFiles({ name: "cover.jpg", mimeType: "image/jpeg", buffer: jpg });
    await expect(page.getByTestId("tg-cover")).toBeVisible();
    const out = await save(page, "track.flac");
    expect(out.subarray(0, 4).toString("latin1")).toBe("fLaC");
    expect(out.subarray(8, 42).equals(input.subarray(8, 42))).toBe(true);
    expect(out.subarray(out.length - 4).equals(input.subarray(input.length - 4))).toBe(true);
    expect(out.toString("utf8")).toContain("TITLE=Gece");
    expect(out.toString("utf8")).toContain("DATE=2024");
    expect(out.includes(jpg)).toBe(true);
  });

  test("writes WAV INFO tags and explains there is no cover", async ({ page }) => {
    await load(page, "memo.wav", wav());
    await expect(page.getByText("WAV files can't hold a cover picture in their standard tags.")).toBeVisible();
    await expect(page.getByTestId("tg-cover-input")).toHaveCount(0);
    await page.getByTestId("tg-title").fill("Toplantı");
    await page.getByTestId("tg-comment").fill("Room 2");
    const out = await save(page, "memo.wav");
    expect(out.readUInt32LE(4)).toBe(out.length - 8);
    const title = Buffer.from("Toplantı\0", "utf8");
    expect(out.includes(Buffer.concat([Buffer.from("INAM"), le32(title.length), title]))).toBe(true);
    await load(page, "memo.wav", out);
    await expect(page.getByTestId("tg-found")).toHaveText("Tags found: LIST/INFO.");
    await expect(page.getByTestId("tg-title")).toHaveValue("Toplantı");
  });

  test("refuses files that aren't MP3, FLAC or WAV, and covers that aren't images", async ({ page }) => {
    await page.goto("/en/tools/edit-audio-metadata/");
    await page.getByTestId("file-input").setInputFiles({ name: "song.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("just some text, not audio") });
    await expect(page.getByTestId("au-error")).toContainText("MP3, FLAC or WAV");
    await load(page, "song.mp3", mp3WithTitle("x"));
    await page.getByTestId("tg-cover-input").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
    await expect(page.getByText("Choose a JPEG or PNG image up to 10 MB.")).toBeVisible();
  });
});
