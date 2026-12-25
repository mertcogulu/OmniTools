#!/usr/bin/env node
/**
 * Generates the short video fixtures in tests/fixtures/video/. All content is
 * drawn and synthesised here (no third-party footage), so the files are
 * license-free.
 *
 * The clip is 2 seconds at 160 × 120: a red background for the first second
 * and a blue one for the second, a white square moving left to right, and a
 * 440 Hz tone. It is recorded in Playwright's Chromium with MediaRecorder:
 *   clip-vp8-opus.webm   WebM, VP8 + Opus, written live (no Duration element)
 *   clip-h264.mkv        Matroska, H.264 (+ AAC when the browser offers it)
 *   clip-recorded.mp4    fragmented MP4 as MediaRecorder writes it
 * On macOS the fragmented MP4 is rewritten by AVFoundation (avconvert,
 * passthrough) into the usual progressive layout:
 *   clip-h264-aac.mp4    MP4 with a full sample table
 *   clip-h264-aac.mov    the same in a QuickTime container
 *
 * and AVFoundation adds invented phone metadata (location, make, model,
 * software, date, title) to a QuickTime copy (scripts/video-fixture-tags.swift):
 *   clip-tagged.mov
 *
 * Usage: node scripts/generate-video-fixtures.mjs
 * (no build or server needed: the recording runs on a blank page)
 */
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { platform } from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const OUT = fileURLToPath(new URL("../tests/fixtures/video/", import.meta.url));

async function record(page, mimeType) {
  const b64 = await page.evaluate(async (type) => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext("2d");
    const audio = new AudioContext({ sampleRate: 48000 });
    const osc = audio.createOscillator();
    osc.frequency.value = 440;
    const gain = audio.createGain();
    gain.gain.value = 0.2;
    const dest = audio.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 250_000, audioBitsPerSecond: 64_000 });
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const t0 = performance.now();
    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      ctx.fillStyle = t < 1 ? "#d01010" : "#1030d0";
      ctx.fillRect(0, 0, 160, 120);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(10 + Math.min(1, t / 2) * 110, 45, 30, 30);
    };
    draw();
    rec.start();
    await new Promise((resolve) => {
      const tick = () => {
        draw();
        if (performance.now() - t0 < 2050) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    const done = new Promise((resolve) => (rec.onstop = resolve));
    rec.stop();
    await done;
    osc.stop();
    await audio.close();
    const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, mimeType);
  return Buffer.from(b64, "base64");
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setContent("<!doctype html><title>fixtures</title>");
const outputs = [
  ["clip-vp8-opus.webm", "video/webm;codecs=vp8,opus"],
  ["clip-h264.mkv", "video/x-matroska;codecs=avc1,opus"],
  ["clip-recorded.mp4", "video/mp4;codecs=avc1,mp4a.40.2"],
];
for (const [name, type] of outputs) {
  const supported = await page.evaluate((t) => MediaRecorder.isTypeSupported(t), type);
  if (!supported) {
    console.log(`skip ${name}: ${type} not supported here`);
    continue;
  }
  await writeFile(OUT + name, await record(page, type));
  console.log(`wrote ${name}`);
}
await browser.close();

if (platform() === "darwin") {
  for (const ext of ["mp4", "mov"]) {
    const target = `${OUT}clip-h264-aac.${ext}`;
    await rm(target, { force: true });
    execFileSync("avconvert", ["--preset", "PresetPassthrough", "--source", `${OUT}clip-recorded.mp4`, "--output", target, "--replace"], { stdio: "inherit" });
    console.log(`wrote clip-h264-aac.${ext}`);
  }
  const tagger = fileURLToPath(new URL("./video-fixture-tags.swift", import.meta.url));
  execFileSync("swift", [tagger, `${OUT}clip-h264-aac.mp4`, `${OUT}clip-tagged.mov`], { stdio: "inherit" });
  console.log("wrote clip-tagged.mov");
}
