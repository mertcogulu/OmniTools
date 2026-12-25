import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { encodeCode128, encodeEan13, encodeUpcA } from "@/tools/qr/barcode";
import { code128Text, decodeLinear, decodeRuns, upcEToA } from "@/tools/qr/barcode-decode";
import { code128Raw, code39, codabar, ean8, itf, unitsOf, upcE } from "../helpers/linear-symbols";
import { photograph, photographGrid, type Picture, type Shot } from "../helpers/qr-images";

/** A photo of a row of units drawn `rows` tall. */
const shoot = (units: boolean[], shot: Shot = {}, rows = 30): Picture => photographGrid(units.length, rows, (x) => units[x]!, { scale: 3, quiet: 12, ...shot });
const read = (p: Picture) => decodeLinear(p).map((f) => ({ format: f.format, text: f.text, ...(f.gs1 ? { gs1: true } : {}) }));

/** Widths of a row of units, starting with a light run. */
function widths(units: boolean[], quiet = 12): number[] {
  const row = [...Array<boolean>(quiet).fill(false), ...units, ...Array<boolean>(quiet).fill(false)];
  const out: number[] = [];
  let cur = false;
  let n = 0;
  for (const u of row) {
    if (u === cur) n++;
    else {
      out.push(n);
      cur = u;
      n = 1;
    }
  }
  out.push(n);
  return out;
}

describe("linear barcode decoding", () => {
  it("reads every symbology from exact widths", () => {
    const cases: [boolean[], string, string][] = [
      [unitsOf(encodeEan13("590123412345")), "ean13", "5901234123457"],
      [unitsOf(encodeUpcA("03600029145")), "upca", "036000291452"],
      [ean8("9638507").units, "ean8", ean8("9638507").text],
      [upcE(0, "123456", upcEToA("0123456")).units, "upce", "01234565"],
      [unitsOf(encodeCode128("Tulyra-2026 ab12345678")), "code128", "Tulyra-2026 ab12345678"],
      [code39("CODE 39-$/+%."), "code39", "CODE 39-$/+%."],
      [itf("00012345678905"), "itf", "00012345678905"],
      [codabar("A40156-$:/.+B"), "codabar", "40156-$:/.+"],
    ];
    for (const [units, format, text] of cases) {
      const w = widths(units);
      expect(decodeRuns(w).map((h) => [h.format, h.text]), format).toEqual([[format, text]]);
      // Read backwards, only symbols that are their own mirror image could match: none of these.
      expect(decodeRuns([...w].reverse()).filter((h) => h.format === format && h.text === text), `${format} reversed`).toEqual([]);
    }
  });

  it("expands UPC-E to UPC-A and decodes Code 128 sets, shifts, FNC1 and FNC4", () => {
    expect(upcEToA("0123456")).toBe("01234500006");
    expect(upcEToA("0123453")).toBe("01230000045");
    expect(upcEToA("0123404")).toBe("01234000000");
    expect(upcEToA("1123450")).toBe("11200000345");
    // Start B "Ab", shift to A for TAB, back to B "c", code C "1234", FNC1 as a group separator.
    expect(code128Text([104, 33, 66, 98, 73, 67, 99, 12, 34, 102, 56])).toEqual({ text: "Ab\tc1234\u001d56", gs1: false });
    expect(code128Text([105, 102, 1, 23, 45, 67, 89])).toEqual({ text: "0123456789", gs1: true });
    // FNC4 in set B: the next character is from the upper half (é = 0xE9 = 0x69 + 128).
    expect(code128Text([104, 100, 0x69 - 32])).toEqual({ text: "é", gs1: false });
  });

  it("finds barcodes in photos: turned, tilted, blurred, noisy, dim and small", () => {
    const ean = unitsOf(encodeEan13("4006381333931"));
    for (const shot of [{}, { rotate: 90 }, { rotate: 33 }, { rotate: 200 }, { rotate: 8, keystone: 0.2 }, { blur: 1 }, { blur: 2, scale: 4 }, { noise: 45 }, { dark: 110, light: 170 }, { shade: 70 }, { scale: 2, rotate: 4 }, { mirror: true }] as Shot[])
      expect(read(shoot(ean, shot)), JSON.stringify(shot)).toEqual([{ format: "ean13", text: "4006381333931" }]);
    expect(read(shoot(unitsOf(encodeCode128("HELLO-world 42")), { rotate: 120, blur: 1, noise: 20 }))).toEqual([{ format: "code128", text: "HELLO-world 42" }]);
    expect(read(shoot(code128Raw([105, 102, 1, 23, 45, 67, 89]), { rotate: 15 }))).toEqual([{ format: "code128", text: "0123456789", gs1: true }]);
    expect(read(shoot(code39("TULYRA 39", 6), { rotate: 60, noise: 25 }))).toEqual([{ format: "code39", text: "TULYRA 39" }]);
    expect(read(shoot(itf("15400141288763", 6), { rotate: 3, blur: 1 }))).toEqual([{ format: "itf", text: "15400141288763" }]);
    expect(read(shoot(codabar("C123456789D"), { rotate: 95 }))).toEqual([{ format: "codabar", text: "123456789" }]);
    expect(read(shoot(ean8("5512345").units, { rotate: 45 }))).toEqual([{ format: "ean8", text: ean8("5512345").text }]);
    expect(read(shoot(upcE(0, "654321", upcEToA("0654321")).units, { rotate: 170 }))).toEqual([{ format: "upce", text: upcE(0, "654321", upcEToA("0654321")).text }]);
  });

  it("reads two barcodes in one picture", () => {
    const a = shoot(unitsOf(encodeEan13("9780201379624")));
    const b = shoot(unitsOf(encodeCode128("BOX-0042")));
    const width = a.width + b.width;
    const height = Math.max(a.height, b.height);
    const data = new Uint8Array(width * height).fill(230);
    for (let y = 0; y < a.height; y++) data.set(a.data.subarray(y * a.width, (y + 1) * a.width), y * width);
    for (let y = 0; y < b.height; y++) data.set(b.data.subarray(y * b.width, (y + 1) * b.width), y * width + a.width);
    const found = read({ width, height, data });
    expect(found).toContainEqual({ format: "ean13", text: "9780201379624" });
    expect(found).toContainEqual({ format: "code128", text: "BOX-0042" });
    expect(found).toHaveLength(2);
  });

  it("finds a small, turned barcode in a corner of a large photo", () => {
    const code = shoot(unitsOf(encodeCode128("PARCEL 7731-ABX-0042")), { rotate: 27, scale: 2, noise: 15 });
    const width = 2400;
    const height = 1600;
    // An unevenly lit, textured background.
    const data = Uint8Array.from({ length: width * height }, (_, i) => 140 + Math.round(50 * Math.sin((i % width) / 90) * Math.cos(Math.floor(i / width) / 70)));
    for (let y = 0; y < code.height; y++) data.set(code.data.subarray(y * code.width, (y + 1) * code.width), (height - code.height - 40 + y) * width + width - code.width - 60);
    const started = performance.now();
    expect(read({ width, height, data })).toEqual([{ format: "code128", text: "PARCEL 7731-ABX-0042" }]);
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it("finds nothing in noise, flat pictures or a QR code", () => {
    let seed = 99;
    const noise = Uint8Array.from({ length: 400 * 300 }, () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 24) & 0xff);
    expect(decodeLinear({ width: 400, height: 300, data: noise })).toEqual([]);
    expect(decodeLinear({ width: 200, height: 100, data: new Uint8Array(200 * 100).fill(240) })).toEqual([]);
    const q = qrcode(6, "M");
    q.addData("https://example.org/a-longer-link-for-more-modules", "Byte");
    q.make();
    expect(decodeLinear(photograph(q.getModuleCount(), (x, y) => q.isDark(y, x), { scale: 4 }))).toEqual([]);
  });
});
