import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { demuxAvi } from "../../tools/video/avi/avi-read";
import { bitmapInfo, waveFormat, writeAvi, type OutChunk, type OutStream } from "../../tools/video/avi/avi-write";
import { bytesReader, readVideoInfo } from "../../tools/video/container";
import { demuxIso } from "../../tools/video/remux/iso-demux";
import { assertNoFileUpload, downloadResult, fixture, near, recordRequests } from "./helpers";

const RED = [208, 16, 16];
const BLUE = [16, 48, 208];
const info = (b: Uint8Array) => readVideoInfo(bytesReader(b), b.length);
const lines = (page: Page) => page.getByTestId("avi-line").allTextContents();

/** An AVI file built here, from chunks. */
async function aviOf(streams: OutStream[], chunks: OutChunk[], microPerFrame: number) {
  return Buffer.from(await writeAvi(new Blob([]), streams, chunks, microPerFrame).arrayBuffer());
}

/** JPEG pictures of plain colours, made by the browser. */
const jpegs = (page: Page, colours: number[][]) =>
  page.evaluate(async (colours) => {
    const out: number[][] = [];
    for (const [r, g, b] of colours) {
      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 120;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, 160, 120);
      const blob = await new Promise<Blob>((done) => c.toBlob((x) => done(x!), "image/jpeg", 0.9));
      out.push(Array.from(new Uint8Array(await blob.arrayBuffer())));
    }
    return out;
  }, colours);

/**
 * A plain-colour baseline JPEG without Huffman tables, as many cameras store Motion JPEG frames:
 * coded with the standard tables of ITU-T T.81 Annex K, which the decoder must supply. Every 8 × 8
 * block holds only its DC value (quantised by 8, so the coefficient is the level-shifted sample).
 */
function bareJpeg(width: number, height: number, [r, g, b]: number[]): Uint8Array {
  const ycc = [0.299 * r + 0.587 * g + 0.114 * b, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b].map((v) => Math.round(v) - 128);
  const DC_LUMA = ["00", "010", "011", "100", "101", "110", "1110", "11110", "111110", "1111110", "11111110", "111111110"];
  const DC_CHROMA = ["00", "01", "10", "110", "1110", "11110", "111110", "1111110", "11111110", "111111110", "1111111110", "11111111110"];
  const EOB = ["1010", "00", "00"];
  let bits = "";
  const dc = (diff: number, c: number) => {
    const cat = diff === 0 ? 0 : Math.floor(Math.log2(Math.abs(diff))) + 1;
    bits += (c === 0 ? DC_LUMA : DC_CHROMA)[cat];
    if (cat) bits += (diff > 0 ? diff : diff + (1 << cat) - 1).toString(2).padStart(cat, "0");
  };
  const blocks = Math.ceil(width / 8) * Math.ceil(height / 8);
  for (let k = 0; k < blocks; k++)
    for (let c = 0; c < 3; c++) {
      dc(k === 0 ? ycc[c] : 0, c);
      bits += EOB[c];
    }
  while (bits.length % 8) bits += "1";
  const scan: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    const byte = parseInt(bits.slice(i, i + 8), 2);
    scan.push(byte);
    if (byte === 0xff) scan.push(0);
  }
  const seg = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
  return Uint8Array.from([
    0xff, 0xd8,
    ...seg(0xdb, [0, ...new Array(64).fill(8)]),
    ...seg(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]),
    ...seg(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]),
    ...scan,
    0xff, 0xd9,
  ]);
}

/** Plays a file and reads the colour of one point at the given times. */
async function look(page: Page, bytes: Uint8Array, times: number[]) {
  return page.evaluate(
    async ({ data, times }) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: "video/mp4" }));
      await new Promise((resolve, reject) => {
        v.onloadeddata = resolve;
        v.onerror = () => reject(new Error(v.error?.message));
      });
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      const colours: number[][] = [];
      for (const t of times) {
        await new Promise((resolve) => {
          v.onseeked = resolve;
          v.currentTime = t;
        });
        ctx.drawImage(v, 0, 0);
        colours.push(Array.from(ctx.getImageData(80, 60, 1, 1).data));
      }
      return { duration: v.duration, colours };
    },
    { data: Array.from(bytes), times },
  );
}

test.describe("AVI", () => {
  test("MP4 to AVI copies H.264 and AAC, and AVI to MP4 brings them back unchanged, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mp4-to-avi/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-h264-aac.mp4"));
    await expect(page.getByTestId("avi-pcm")).not.toBeChecked();
    await page.getByTestId("avi-run").click();
    const { path, name } = await downloadResult(page, "clip.avi");
    expect(name).toBe("clip-h264-aac.avi");
    const said = await lines(page);
    expect(said).toContain("Picture copied unchanged (H.264).");
    expect(said).toContain("Sound copied unchanged (AAC).");
    expect(said.some((l) => /^Frame rate: \d+(\.\d+)? fps\.$/.test(l))).toBe(true);
    await expect(page.getByTestId("avi-no-preview")).toContainText("Browsers don't play AVI files");
    await expect(page.getByTestId("avi-preview")).toHaveCount(0);
    const avi = new Uint8Array(readFileSync(path));
    expect(Buffer.from(avi.subarray(0, 4)).toString("latin1")).toBe("RIFF");
    expect(Buffer.from(avi.subarray(8, 12)).toString("latin1")).toBe("AVI ");
    const parsed = await demuxAvi(bytesReader(avi), avi.length);
    expect(parsed.indexed).toBe(true);
    expect(parsed.streams.map((s) => [s.type, s.handler])).toEqual([
      ["vids", "H264"],
      ["auds", ""],
    ]);

    await page.goto("/en/tools/avi-to-mp4/");
    await page.getByTestId("file-input").setInputFiles({ name: "clip.avi", mimeType: "video/x-msvideo", buffer: Buffer.from(avi) });
    await expect(page.getByTestId("video-summary")).toContainText("AVI");
    await page.getByTestId("avi-run").click();
    const back = await downloadResult(page, "clip.mp4");
    expect(back.name).toBe("clip.mp4");
    const mp4 = new Uint8Array(readFileSync(back.path));
    const codecs = (await info(mp4)).tracks.map((t) => t.codec);
    expect(codecs[0]).toMatch(/^H\.264/);
    expect(codecs[1]).toMatch(/^AAC/);
    const again = await lines(page);
    expect(again).toContain("Picture copied unchanged (H.264).");
    expect(again).toContain("Sound copied unchanged (AAC).");
    // Frame for frame what the MP4 had.
    const src = new Uint8Array(readFileSync(fixture("video/clip-h264-aac.mp4")));
    const [a, b] = [await demuxIso(bytesReader(src), src.length), await demuxIso(bytesReader(mp4), mp4.length)];
    expect(b.tracks.map((t) => t.samples.count)).toEqual(a.tracks.map((t) => t.samples.count));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("AVI to MP4 encodes Motion JPEG (with and without Huffman tables) and PCM sound again, keeping the colours", async ({ page }) => {
    await page.goto("/en/tools/avi-to-mp4/");
    const [red] = (await jpegs(page, [RED])).map((x) => new Uint8Array(x));
    const blueBare = bareJpeg(160, 120, BLUE);
    const tone = new Uint8Array(800 * 2);
    const view = new DataView(tone.buffer);
    for (let k = 0; k < 800; k++) view.setInt16(k * 2, Math.round(8000 * Math.sin((2 * Math.PI * 440 * k) / 8000)), true);
    const streams: OutStream[] = [
      { type: "vids", handler: "MJPG", scale: 1, rate: 10, sampleSize: 0, format: bitmapInfo(160, 120, "MJPG"), width: 160, height: 120 },
      { type: "auds", handler: "", scale: 1, rate: 8000, sampleSize: 2, format: waveFormat(1, 1, 8000, 16000, 2, 16) },
    ];
    const chunks: OutChunk[] = [];
    for (let k = 0; k < 20; k++) {
      // The browser's own tables on the red frames; none on the blue ones (the standard ones apply).
      const picture = k < 10 ? red : blueBare;
      chunks.push({ stream: 0, size: picture.length, key: true, duration: 1, parts: [picture] });
      chunks.push({ stream: 1, size: tone.length, key: true, duration: 800, parts: [tone] });
    }
    await page.getByTestId("file-input").setInputFiles({ name: "camera.avi", mimeType: "video/x-msvideo", buffer: await aviOf(streams, chunks, 100000) });
    await expect(page.getByTestId("video-summary")).toContainText("AVI");
    await page.getByTestId("avi-run").click();
    const { path, name } = await downloadResult(page, "camera.mp4");
    expect(name).toBe("camera.mp4");
    const out = new Uint8Array(readFileSync(path));
    const facts = await info(out);
    expect(facts.container).toBe("mp4");
    const [video, sound] = facts.tracks;
    const picture = /^H\.264/.test(video.codec) ? "H.264" : /^VP9/.test(video.codec) ? "VP9" : video.codec;
    const audio = /^AAC/.test(sound.codec) ? "AAC" : /^Opus/.test(sound.codec) ? "Opus" : sound.codec;
    expect(["H.264", "VP9"]).toContain(picture);
    expect([video.width, video.height]).toEqual([160, 120]);
    expect(["AAC", "Opus"]).toContain(audio);
    const said = await lines(page);
    expect(said).toContain(`Picture: ${picture}, 160 × 120.`);
    expect(said).toContain(`Sound encoded again as ${audio}.`);
    const movie = await demuxIso(bytesReader(out), out.length);
    expect(movie.tracks[0].samples.count).toBe(20);
    const playable = picture === "VP9" || (await page.evaluate(() => document.createElement("video").canPlayType('video/mp4; codecs="avc1.42E01E"') !== ""));
    if (playable) {
      const seen = await look(page, out, [0.3, 1.5]);
      expect(seen.duration).toBeCloseTo(2, 0);
      expect(near(seen.colours[0], RED, 60)).toBe(true);
      expect(near(seen.colours[1], BLUE, 60)).toBe(true);
    }
  });

  test("AVI to MP4 names a picture format it can't take; MP4 to AVI turns away other files", async ({ page }) => {
    await page.goto("/en/tools/avi-to-mp4/");
    const frame = new Uint8Array(64).fill(7);
    const streams: OutStream[] = [{ type: "vids", handler: "MP43", scale: 1, rate: 25, sampleSize: 0, format: bitmapInfo(160, 120, "MP43"), width: 160, height: 120 }];
    const buffer = await aviOf(streams, [{ stream: 0, size: frame.length, key: true, duration: 1, parts: [frame] }], 40000);
    await page.getByTestId("file-input").setInputFiles({ name: "old.avi", mimeType: "video/x-msvideo", buffer });
    await page.getByTestId("avi-run").click();
    await expect(page.getByTestId("avi-error")).toHaveText("Microsoft MPEG-4 v3 video can't be converted here. This tool takes H.264, MPEG-4 Part 2 (Xvid, DivX) and Motion JPEG pictures.");

    await page.goto("/en/tools/mp4-to-avi/");
    await page.getByTestId("file-input").setInputFiles(fixture("video/clip-vp9-opus.webm"));
    await expect(page.getByTestId("video-error")).toHaveText("This isn't an MP4 or MOV video. Choose an .mp4 or .mov file.");
  });
});
