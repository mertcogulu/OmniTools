import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { CODE128_PATTERNS } from "../../tools/qr/barcode";
import { assertNoFileUpload, recordRequests } from "./helpers";

/** Digit widths of the GS1 left odd-parity set; the other sets are mirrors of it. */
const SET_A = ["3211", "2221", "2122", "1411", "1132", "1231", "1114", "1312", "1213", "3112"];
const FIRST = ["AAAAAA", "AABABB", "AABBAB", "AABBBA", "ABAABB", "ABBAAB", "ABBBAA", "ABABAB", "ABABBA", "ABBABA"];

/** Read one pixel row across the bars of a PNG and turn it into module widths (quiet zones dropped). */
async function scanRow(page: Page, bytes: Uint8Array, moduleWidth: number): Promise<number[]> {
  const row = await page.evaluate(async (arr) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(arr)]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const y = Math.round(bitmap.height * 0.3);
    const d = ctx.getImageData(0, y, bitmap.width, 1).data;
    return Array.from({ length: bitmap.width }, (_, x) => d[x * 4]! < 128);
  }, Array.from(bytes));
  const runs: number[] = [];
  let prev = row[0]!;
  let n = 0;
  for (const dark of row) {
    if (dark === prev) n++;
    else {
      runs.push(n);
      n = 1;
      prev = dark;
    }
  }
  runs.push(n);
  // Drop the light quiet zones at both ends.
  const inner = runs.slice(1, -1);
  for (const w of inner) expect(w % moduleWidth, "bars land on whole modules").toBe(0);
  return inner.map((w) => w / moduleWidth);
}

function decodeEan(w: number[]): string {
  expect(w.length).toBe(59);
  const s = w.join("");
  expect(s.slice(0, 3)).toBe("111");
  let parity = "";
  let out = "";
  for (let i = 0; i < 6; i++) {
    // Left digits start with a space; offset 3 runs for the guard, minus one since our runs start with a bar.
    const d = s.slice(3 + i * 4, 7 + i * 4);
    const a = SET_A.indexOf(d);
    parity += a >= 0 ? "A" : "B";
    out += a >= 0 ? a : SET_A.indexOf([...d].reverse().join(""));
  }
  for (let i = 0; i < 6; i++) out += SET_A.indexOf(s.slice(32 + i * 4, 36 + i * 4));
  return FIRST.indexOf(parity) + out;
}

function decodeCode128(w: number[]): string {
  const s = w.join("");
  expect(s.endsWith("2331112")).toBe(true);
  const values: number[] = [];
  for (let i = 0; i + 6 <= s.length - 7; i += 6) values.push(CODE128_PATTERNS.indexOf(s.slice(i, i + 6)));
  const check = values.pop()!;
  expect(values.reduce((a, v, i) => a + v * Math.max(i, 1), 0) % 103).toBe(check);
  let set = values[0] === 103 ? "A" : values[0] === 104 ? "B" : "C";
  let out = "";
  for (const v of values.slice(1)) {
    if (set === "C" && v < 100) out += String(v).padStart(2, "0");
    else if (v === 99) set = "C";
    else if (v === 100) set = "B";
    else if (v === 101) set = "A";
    else out += String.fromCharCode(set === "A" && v >= 64 ? v - 64 : v + 32);
  }
  return out;
}

async function download(page: Page, testId = "download-png") {
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId(testId).click()]);
  const path = test.info().outputPath(d.suggestedFilename());
  await d.saveAs(path);
  return { bytes: new Uint8Array(await readFile(path)), name: d.suggestedFilename() };
}

test.describe("Barcode generators", () => {
  test("EAN-13: adds the check digit and the PNG scans back, without sending anything", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/ean-13-barcode-generator/");
    await page.getByTestId("barcode-input").fill("590 1234 12345");
    await expect(page.getByTestId("barcode-check")).toHaveText("Check digit 7 added.");
    const png = await download(page);
    expect(png.name).toBe("ean13-5901234123457.png");
    expect(decodeEan(await scanRow(page, png.bytes, 3))).toBe("5901234123457");

    const svg = await download(page, "download-svg");
    const text = new TextDecoder().decode(svg.bytes);
    expect(text).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    expect(text).toContain(">901234<");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("EAN-13 errors: wrong check digit, letters, length", async ({ page }) => {
    await page.goto("/en/tools/ean-13-barcode-generator/");
    const input = page.getByTestId("barcode-input");
    await input.fill("5901234123458");
    await expect(page.getByTestId("barcode-error")).toHaveText("The check digit should be 7, not 8. Check the number for typos.");
    await expect(page.getByTestId("barcode-preview")).toHaveCount(0);
    await input.fill("59012341234A");
    await expect(page.getByTestId("barcode-error")).toHaveText("Only digits can be used.");
    await input.fill("123");
    await expect(page.getByTestId("barcode-error")).toHaveText("Type 12 digits, or 13 with the check digit.");
  });

  test("UPC-A at a wider bar width", async ({ page }) => {
    await page.goto("/en/tools/upc-a-barcode-generator/");
    await page.getByTestId("barcode-input").fill("03600029145");
    await page.getByLabel("Bar width (narrowest bar)").selectOption("2");
    const png = await download(page);
    expect(png.name).toBe("upc-036000291452.png");
    expect(decodeEan(await scanRow(page, png.bytes, 2))).toBe("0036000291452");
  });

  test("Code 128: text and digit runs scan back; accented letters are refused in Turkish", async ({ page }) => {
    await page.goto("/en/tools/code-128-barcode-generator/");
    await page.getByTestId("barcode-input").fill("Box 7/A-2026123456");
    const png = await download(page);
    expect(png.name).toBe("code128-Box-7-A-2026123456.png");
    expect(decodeCode128(await scanRow(page, png.bytes, 3))).toBe("Box 7/A-2026123456");

    await page.goto("/tr/tools/code-128-barcode-generator/");
    await page.getByTestId("barcode-input").fill("Çanta");
    await expect(page.getByTestId("barcode-error")).toContainText("“Ç” Code 128'de kullanılamaz");
  });
});
