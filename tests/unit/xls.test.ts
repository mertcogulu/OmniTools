import { describe, expect, it } from "vitest";
import { ToolError } from "@/lib/validation/errors";
import { isCfb, readCfb, writeCfb } from "@/tools/office/cfb";
import { readXls, writeXls, xlsLimits } from "@/tools/office/xls";

/** One BIFF record. */
function rec(type: number, ...parts: (number[] | Uint8Array)[]): Uint8Array {
  const body = parts.flatMap((p) => [...p]);
  return Uint8Array.from([type & 0xff, type >> 8, body.length & 0xff, body.length >> 8, ...body]);
}
const w16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const w32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const f64 = (n: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, n, true);
  return [...b];
};
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const BOF = (version: number, dt: number) => rec(0x0809, w16(version), w16(dt), w16(0), w16(0), w32(0), w32(0));
const EOF = rec(0x000a);

/** A workbook stream: globals (with BOUNDSHEET offsets patched) followed by the sheets. */
function workbook(globals: Uint8Array[], sheets: { name: number[]; type?: number; body: Uint8Array[] }[], version = 0x0600) {
  const bodies = sheets.map((s) => concat(s.body));
  const bound = (at: number, s: (typeof sheets)[number]) => rec(0x0085, w32(at), [0, s.type ?? 0], s.name);
  let size = concat([BOF(version, 5), ...globals, ...sheets.map((s) => bound(0, s)), EOF]).length;
  const records = sheets.map((s, i) => {
    const r = bound(size, s);
    size += bodies[i]!.length;
    return r;
  });
  return writeCfb([{ name: version === 0x0600 ? "Workbook" : "Book", data: concat([BOF(version, 5), ...globals, ...records, EOF, ...bodies]) }]);
}
const name8 = (s: string) => [s.length, 0, ...[...s].map((c) => c.charCodeAt(0))];

describe("compound files", () => {
  it("round-trips small (mini stream) and large streams", () => {
    const big = Uint8Array.from({ length: 70_000 }, (_, i) => (i * 7) & 0xff);
    const small = Uint8Array.from({ length: 300 }, (_, i) => i & 0xff);
    const file = writeCfb([{ name: "Workbook", data: big }, { name: "\u0005SummaryInformation", data: small }, { name: "Tiny", data: new Uint8Array(0) }]);
    expect(isCfb(file)).toBe(true);
    const cfb = readCfb(file);
    expect(cfb.entries.map((e) => e.path).sort()).toEqual(["\u0005SummaryInformation", "Tiny", "Workbook"]);
    expect(cfb.read("workbook")).toEqual(big);
    expect(cfb.read("\u0005SummaryInformation")).toEqual(small);
    expect(cfb.read("Tiny")).toEqual(new Uint8Array(0));
    expect(cfb.read("Missing")).toBeNull();
  });

  it("rejects other files and sector loops", () => {
    expect(() => readCfb(new Uint8Array(1024))).toThrow(ToolError);
    const file = writeCfb([{ name: "Workbook", data: new Uint8Array(10_000) }]);
    // Point the first FAT entry of the stream's chain back at itself.
    const fatSector = new DataView(file.buffer).getUint32(0x4c, true);
    const v = new DataView(file.buffer, (fatSector + 1) * 512);
    for (let i = 0; i < 128; i++) if (v.getUint32(i * 4, true) === i + 1 && i > 2) v.setUint32(i * 4, i, true);
    expect(() => readCfb(file).read("Workbook")).toThrow(/corrupt/);
  });
});

describe("XLS writing and reading", () => {
  it("round-trips text, numbers, dates, times and TRUE/FALSE on several sheets", () => {
    const sheets = [
      {
        name: "Sales",
        rows: [
          ["Name", "Amount", "Date", "Paid", "Note"],
          ["\u00c7i\u011fdem", "1234.5", "2024-03-01", "TRUE", "\u041f\u0440\u0438\u0432\u0435\u0442 \ud83d\ude00"],
          ["Ada", "-0.25", "2024-03-01 14:30:00", "FALSE", ""],
          ["Zero lead", "007", "14:30:00", "maybe", "line\nbreak"],
          ["Big", "123456789012345", "1899-12-31", "", "=1+1"],
        ],
      },
      { name: "Sales", rows: [["copy"]] },
      { name: "Empty", rows: [] },
    ];
    const book = readXls(writeXls(sheets, { types: true, header: true }));
    expect(book.info).toEqual({ biff: 8, formulas: 0, merged: 0, skippedSheets: 0 });
    expect(book.sheets.map((s) => s.name)).toEqual(["Sales", "Sales_2", "Empty"]);
    expect(book.sheets[0]!.rows).toEqual([
      ["Name", "Amount", "Date", "Paid", "Note"],
      ["\u00c7i\u011fdem", "1234.5", "2024-03-01", "TRUE", "\u041f\u0440\u0438\u0432\u0435\u0442 \ud83d\ude00"],
      ["Ada", "-0.25", "2024-03-01 14:30:00", "FALSE", ""],
      ["Zero lead", "007", "14:30:00", "maybe", "line\nbreak"],
      ["Big", "123456789012345", "1899-12-31", "", "=1+1"],
    ]);
    expect(book.sheets[2]!.rows).toEqual([]);
  });

  it("keeps everything as text without types", () => {
    const book = readXls(writeXls([{ name: "S", rows: [["1.50", "2024-03-01", "TRUE"]] }], { types: false, header: false }));
    expect(book.sheets[0]!.rows).toEqual([["1.50", "2024-03-01", "TRUE"]]);
  });

  it("splits long and many strings over CONTINUE records", () => {
    const long = Array.from({ length: 20_000 }, (_, i) => (i % 3 ? String.fromCharCode(97 + (i % 26)) : "\u0130")).join("");
    const rows = [[long], ...Array.from({ length: 3000 }, (_, i) => [`item ${i} ${"x".repeat(i % 40)}`, `\u00fc${i}`])];
    const book = readXls(writeXls([{ name: "S", rows }], { types: true, header: false }));
    expect(book.sheets[0]!.rows[0]![0]).toBe(long);
    expect(book.sheets[0]!.rows[2999]).toEqual(["item 2998 " + "x".repeat(2998 % 40), "\u00fc2998"]);
  });

  it("writes files past 7 MB (extra DIFAT sectors) that read back", () => {
    const rows = Array.from({ length: 40_000 }, (_, r) => Array.from({ length: 12 }, (_, c) => String(r * 12 + c)));
    const file = writeXls([{ name: "Numbers", rows }], { types: true, header: false });
    expect(file.length).toBeGreaterThan(7.2 * 1024 * 1024);
    const back = readXls(file).sheets[0]!.rows;
    expect(back).toHaveLength(40_000);
    expect(back[39_999]![11]).toBe(String(39_999 * 12 + 11));
  });

  it("reports and applies the XLS limits", () => {
    const rows = Array.from({ length: 65_540 }, (_, i) => (i === 0 ? Array.from({ length: 300 }, () => "a") : i === 1 ? ["y".repeat(40_000)] : []));
    expect(xlsLimits([{ name: "S", rows }])).toEqual({ rows: 4, columns: 44, longText: 1 });
    const back = readXls(writeXls([{ name: "S", rows }], { types: true, header: false })).sheets[0]!.rows;
    expect(back[0]).toHaveLength(256);
    expect(back[1]![0]).toHaveLength(32_767);
  });
});

describe("XLS records from other writers", () => {
  it("reads RK, MULRK, formula results, errors, merged cells and dates in 1904 mode", () => {
    const sst = rec(0x00fc, w32(2), w32(2), w16(5), [0], [..."Hello"].map((c) => c.charCodeAt(0)), w16(3), [1], w16(0x0130), w16(0x0131), w16(0x015f));
    const globals = [
      rec(0x0022, w16(1)),
      rec(0x041e, w16(170), w16(8), [0], [..."dd/mm/yy"].map((c) => c.charCodeAt(0))),
      ...Array.from({ length: 16 }, () => rec(0x00e0, w16(0), w16(0), w16(0), new Array(14).fill(0))),
      rec(0x00e0, w16(0), w16(170), w16(1), new Array(14).fill(0)),
      rec(0x00e0, w16(0), w16(21), w16(1), new Array(14).fill(0)),
      sst,
    ];
    const RK_INT = (n: number) => ((n << 2) | 2) >>> 0;
    const RK_CENTS = (n: number) => ((n << 2) | 3) >>> 0;
    const body = [
      BOF(0x0600, 0x10),
      rec(0x00fd, w16(0), w16(0), w16(15), w32(0)),
      rec(0x00fd, w16(0), w16(1), w16(15), w32(1)),
      rec(0x027e, w16(1), w16(0), w16(15), w32(RK_INT(-42))),
      rec(0x027e, w16(1), w16(1), w16(15), w32(RK_CENTS(1234))),
      rec(0x00bd, w16(2), w16(0), w16(15), w32(RK_INT(1)), w16(15), w32(RK_INT(2)), w16(15), w32(RK_INT(3)), w16(2)),
      rec(0x0006, w16(3), w16(0), w16(15), f64(0.1 + 0.2), w16(0), w32(0), w16(0)),
      rec(0x0006, w16(3), w16(1), w16(15), [0, 0, 0, 0, 0, 0, 0xff, 0xff], w16(0), w32(0), w16(0)),
      rec(0x0207, w16(4), [0], [..."done"].map((c) => c.charCodeAt(0))),
      rec(0x0006, w16(3), w16(2), w16(15), [1, 0, 1, 0, 0, 0, 0xff, 0xff], w16(0), w32(0), w16(0)),
      rec(0x0006, w16(3), w16(3), w16(15), [2, 0, 0x07, 0, 0, 0, 0xff, 0xff], w16(0), w32(0), w16(0)),
      rec(0x0205, w16(4), w16(0), w16(15), [0x2a, 1]),
      rec(0x0203, w16(4), w16(1), w16(16), f64(1)),
      rec(0x0203, w16(4), w16(2), w16(17), f64(1.5)),
      rec(0x00e5, w16(1), w16(5), w16(6), w16(0), w16(1)),
      EOF,
    ];
    const chart = [BOF(0x0600, 0x20), EOF];
    const book = readXls(workbook(globals, [{ name: name8("Data"), body }, { name: name8("Chart1"), type: 2, body: chart }]));
    expect(book.info).toEqual({ biff: 8, formulas: 4, merged: 1, skippedSheets: 1 });
    expect(book.sheets.map((s) => s.name)).toEqual(["Data"]);
    expect(book.sheets[0]!.rows).toEqual([
      ["Hello", "\u0130\u0131\u015f", "", ""],
      ["-42", "12.34", "", ""],
      ["1", "2", "3", ""],
      ["0.3", "done", "TRUE", "#DIV/0!"],
      ["#N/A", "1904-01-02", "36:00:00", ""],
    ]);
  });

  it("reads strings split over CONTINUE with a changed option byte", () => {
    // "abcdef": three one-byte characters in the SST, the rest as UTF-16 in a CONTINUE record.
    const sst = rec(0x00fc, w32(2), w32(2), w16(6), [0], [97, 98, 99]);
    const cont = rec(0x003c, [1], w16(100), w16(101), w16(0x0192), w16(2), [0], [120, 121]);
    const body = [BOF(0x0600, 0x10), rec(0x00fd, w16(0), w16(0), w16(15), w32(0)), rec(0x00fd, w16(0), w16(1), w16(15), w32(1)), EOF];
    const book = readXls(workbook([sst, cont], [{ name: name8("S"), body }]));
    expect(book.sheets[0]!.rows).toEqual([["abcde\u0192", "xy"]]);
  });

  it("reads Excel 5/95 workbooks in their code page", () => {
    const globals = [rec(0x0042, w16(1251))];
    const body = [BOF(0x0500, 0x10), rec(0x0204, w16(0), w16(0), w16(15), w16(6), [0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]), rec(0x0203, w16(0), w16(1), w16(15), f64(2.5)), EOF];
    const book = readXls(workbook(globals, [{ name: [4, ...[..."List"].map((c) => c.charCodeAt(0))], body }], 0x0500));
    expect(book.info.biff).toBe(5);
    expect(book.sheets).toEqual([{ name: "List", rows: [["\u041f\u0440\u0438\u0432\u0435\u0442", "2.5"]] }]);
  });

  it("says when a workbook is password-protected or not a workbook", () => {
    const enc = workbook([rec(0x002f, w16(1), new Array(52).fill(0))], [{ name: name8("S"), body: [BOF(0x0600, 0x10), EOF] }]);
    expect(() => readXls(enc)).toThrow(expect.objectContaining({ code: "encrypted" }));
    expect(() => readXls(writeCfb([{ name: "WordDocument", data: new Uint8Array(100) }]))).toThrow(expect.objectContaining({ code: "wrong_format" }));
  });
});
