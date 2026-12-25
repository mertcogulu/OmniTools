import { describe, expect, it } from "vitest";
import { pagesWithMatches, searchPages, sheetLayout } from "@/tools/pdf/inspect/inspect";

const opts = { matchCase: false, wholeWord: false, ignoreAccents: false };

describe("PDF text search", () => {
  const pages = [
    { page: 1, text: "Invoice total\nTotal due: 120 EUR" },
    { page: 2, text: "İSTANBUL ofisi\nistanbul şubesi, Kadıköy" },
    { page: 3, text: "totally different" },
  ];

  it("finds every match with page, line and context", () => {
    const { matches } = searchPages(pages, "total", opts);
    expect(matches.map((m) => [m.page, m.line, m.before, m.text, m.after])).toEqual([
      [1, 1, "Invoice ", "total", ""],
      [1, 2, "", "Total", " due: 120 EUR"],
      [3, 1, "", "total", "ly different"],
    ]);
    expect(pagesWithMatches(matches)).toEqual([
      { page: 1, count: 2 },
      { page: 3, count: 1 },
    ]);
  });

  it("supports case, whole words and accents", () => {
    expect(searchPages(pages, "Total", { ...opts, matchCase: true }).matches).toHaveLength(1);
    expect(searchPages(pages, "total", { ...opts, wholeWord: true }).matches.map((m) => m.page)).toEqual([1, 1]);
    expect(searchPages(pages, "istanbul", opts).matches.map((m) => m.text)).toEqual(["İSTANBUL", "istanbul"]);
    expect(searchPages(pages, "kadikoy", opts).matches).toHaveLength(0);
    expect(searchPages(pages, "kadikoy", { ...opts, ignoreAccents: true }).matches.map((m) => m.text)).toEqual(["Kadıköy"]);
    expect(searchPages(pages, "subesi", { ...opts, ignoreAccents: true }).matches.map((m) => m.text)).toEqual(["şubesi"]);
    expect(searchPages(pages, "  ", opts).matches).toEqual([]);
  });

  it("shortens long context and caps the number of matches", () => {
    const long = "a".repeat(100) + "needle" + "b".repeat(100);
    const [m] = searchPages([{ page: 1, text: long }], "needle", opts).matches;
    expect(m!.before).toBe("…" + "a".repeat(60));
    expect(m!.after).toBe("b".repeat(60) + "…");
    const many = searchPages([{ page: 1, text: "x ".repeat(6000) }], "x", opts);
    expect(many.matches).toHaveLength(5000);
    expect(many.truncated).toBe(true);
  });
});

describe("contact sheet layout", () => {
  it("centres thumbnails in a grid with labels and a header", () => {
    const l = sheetLayout(
      [
        [600, 800],
        [800, 600],
        [600, 800],
      ],
      { columns: 2, cell: 200, gap: 10, label: 20, header: 40 },
    );
    expect(l.width).toBe(10 + 2 * 210);
    expect(l.height).toBe(40 + 10 + 2 * 230);
    expect(l.cells).toEqual([
      { x: 35, y: 50, w: 150, h: 200 },
      { x: 220, y: 100, w: 200, h: 150 },
      { x: 35, y: 280, w: 150, h: 200 },
    ]);
    expect(sheetLayout([[1, 1]], { columns: 6, cell: 100, gap: 0, label: 0, header: 0 }).width).toBe(100);
  });
});
