import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { generateRows, rng, toCells, toJson, validateColumns, type Column } from "@/tools/data/sample";
import { buildIcs, escapeText, fold, nextDay, validateEvent, type IcsEvent } from "@/tools/dates/ics";
import { addM, determinant, inverse, isMatrix, matrixText, mulM, parseMatrix, power, rref, trace, transpose, type Matrix } from "@/tools/math/matrix";
import { paperGeometry, paperPdf, MM, type PaperOptions } from "@/tools/student/paper";

const M = (s: string) => {
  const m = parseMatrix(s);
  if (!isMatrix(m)) throw new Error(JSON.stringify(m));
  return m;
};
const txt = (r: ReturnType<typeof addM>) => (r.ok && "matrix" in r ? matrixText(r.matrix, "fraction") : r.ok ? "" : r.error);
const sc = (r: ReturnType<typeof addM>) => (r.ok && "scalar" in r ? `${r.scalar.n}/${r.scalar.d}` : "x");

describe("matrix", () => {
  it("parses and validates", () => {
    expect(parseMatrix("1 2\n3")).toEqual({ error: "ragged", row: 2 });
    expect(parseMatrix("1 x")).toEqual({ error: "bad_entry", row: 1, col: 2, text: "x" });
    expect(parseMatrix(" ")).toEqual({ error: "empty" });
    expect(M("[1, 2; 0,5 3/4]")[1]!.map((f) => `${f.n}/${f.d}`)).toEqual(["1/2", "3/4"]);
  });
  it("does exact arithmetic", () => {
    const a = M("1 2\n3 4");
    const b = M("5 6\n7 8");
    expect(txt(addM(a, b))).toBe(" 6   8\n10  12");
    expect(txt(mulM(a, b))).toBe("19  22\n43  50");
    expect(txt(mulM(a, M("1 2 3")))).toBe("size_mismatch");
    expect(matrixText(transpose(M("1 2 3")), "fraction")).toBe("1\n2\n3");
    expect(sc(determinant(a))).toBe("-2/1");
    expect(txt(inverse(a))).toBe(" −2     1\n3/2  −1/2");
    expect(txt(inverse(M("1 2\n2 4")))).toBe("singular");
    expect(rref(M("1 2\n2 4")).rank).toBe(1);
    expect(txt(power(a, 3))).toBe("37   54\n81  118");
    expect(txt(power(a, 0))).toBe("1  0\n0  1");
    expect(txt(power(a, -1))).toBe(txt(inverse(a)));
    expect(sc(trace(a))).toBe("5/1");
    expect(sc(determinant(M("2 0 1\n1 3 2\n1 1 2")))).toBe("6/1");
    expect(matrixText(M("1/3"), "decimal")).toBe("0.333333");
    const big: Matrix = M(Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => 1 / (i + j + 1)).map((x) => x.toFixed(4)).join(" ")).join("\n"));
    expect(inverse(big).ok).toBe(true);
  });
});

describe("paper", () => {
  const base: PaperOptions = { kind: "grid", size: "a4", landscape: false, spacing: 5, majorEvery: 2, margin: 10, weight: 0.3, color: "#99aabb", header: 0, marginLine: 0 };
  it("lays out a grid, dots, isometric and lined pages", () => {
    const g = paperGeometry(base);
    const cols = Math.floor((595.28 - 20 * MM) / (5 * MM));
    expect(g.segments.filter((s) => s.x1 === s.x2).length).toBe(cols + 1);
    expect(g.segments[0]!.width).toBeCloseTo(0.75);
    expect(g.segments[1]!.width).toBeCloseTo(0.3);
    expect(paperGeometry({ ...base, kind: "dot" }).dots.length).toBeGreaterThan(1000);
    const iso = paperGeometry({ ...base, kind: "isometric" });
    for (const s of iso.segments) for (const v of [s.x1, s.x2]) expect(v).toBeGreaterThanOrEqual(10 * MM - 1e-6);
    expect(iso.segments.some((s) => s.y1 !== s.y2 && s.x1 !== s.x2)).toBe(true);
    const lined = paperGeometry({ ...base, kind: "lined", spacing: 8, header: 20, marginLine: 30 });
    expect(lined.segments.filter((s) => s.accent).length).toBe(1);
    expect(lined.segments[0]!.y1).toBeCloseTo((10 + 20 + 8) * MM);
    expect(paperGeometry({ ...base, landscape: true }).width).toBeCloseTo(841.89);
  });
  it("writes a vector PDF", async () => {
    const bytes = await paperPdf({ ...base, size: "letter" }, 3);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });
});

describe("ics", () => {
  const ev: IcsEvent = {
    uid: "abc-123",
    title: "Team sync; Q1, review",
    description: "Line one\nLine two",
    location: "Room 4",
    url: "https://example.com/meet",
    allDay: false,
    start: new Date(Date.UTC(2026, 11, 24, 9, 30)),
    end: new Date(Date.UTC(2026, 11, 24, 10, 15)),
    startDate: "",
    endDate: "",
    repeat: "weekly",
    interval: 2,
    count: 5,
    until: "",
    alarmMinutes: 15,
    stamp: new Date(Date.UTC(2026, 11, 1, 8, 0, 0)),
  };
  it("builds a timed recurring event", () => {
    const s = buildIcs(ev);
    expect(s).toContain("\r\nDTSTART:20261224T093000Z\r\nDTEND:20261224T101500Z\r\n");
    expect(s).toContain(String.raw`SUMMARY:Team sync\; Q1\, review` + "\r\n");
    expect(s).toContain("DESCRIPTION:Line one\\nLine two\r\n");
    expect(s).toContain("RRULE:FREQ=WEEKLY;INTERVAL=2;COUNT=5\r\n");
    expect(s).toContain("BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:" + String.raw`Team sync\; Q1\, review` + "\r\nTRIGGER:-PT15M\r\nEND:VALARM");
    expect(s.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(s).toContain("DTSTAMP:20261201T080000Z");
  });
  it("builds all-day events and validates", () => {
    const s = buildIcs({ ...ev, allDay: true, startDate: "2026-12-31", endDate: "2027-01-01", repeat: "yearly", until: "2030-12-31", alarmMinutes: -1 });
    expect(s).toContain("DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270102\r\n");
    expect(s).toContain("RRULE:FREQ=YEARLY;INTERVAL=2;UNTIL=20301231\r\n");
    expect(s).not.toContain("VALARM");
    expect(nextDay("2028-02-28")).toBe("2028-02-29");
    expect(validateEvent({ ...ev, title: " " })).toBe("no_title");
    expect(validateEvent({ ...ev, end: new Date(Date.UTC(2026, 11, 24, 9)) })).toBe("end_before_start");
    expect(validateEvent(ev)).toBeNull();
    expect(escapeText("a\\b")).toBe("a\\\\b");
  });
  it("folds long lines on character boundaries", () => {
    const line = `SUMMARY:${"ş".repeat(60)}`;
    const folded = fold(line);
    const parts = folded.split("\r\n");
    for (const p of parts) expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(parts.map((p, i) => (i ? p.slice(1) : p)).join("")).toBe(line);
  });
});

describe("sample data", () => {
  const cols: Column[] = [
    { name: "id", type: "id", min: "", max: "", digits: 0, choices: "", blanks: 0 },
    { name: "name", type: "fullName", min: "", max: "", digits: 0, choices: "", blanks: 0 },
    { name: "email", type: "email", min: "", max: "", digits: 0, choices: "", blanks: 0 },
    { name: "age", type: "integer", min: "18", max: "65", digits: 0, choices: "", blanks: 0 },
    { name: "score", type: "decimal", min: "0", max: "1", digits: 2, choices: "", blanks: 0 },
    { name: "joined", type: "date", min: "2020-01-01", max: "2020-12-31", digits: 0, choices: "", blanks: 0 },
    { name: "plan", type: "choice", min: "", max: "", digits: 0, choices: "free, pro", blanks: 50 },
    { name: "id2", type: "uuid", min: "", max: "", digits: 0, choices: "", blanks: 0 },
    { name: "country", type: "country", min: "", max: "", digits: 0, choices: "", blanks: 0 },
  ];
  it("is reproducible and within ranges", () => {
    const a = generateRows(cols, 200, 42);
    expect(generateRows(cols, 200, 42)).toEqual(a);
    expect(generateRows(cols, 200, 43)).not.toEqual(a);
    for (const r of a) {
      expect(r[3]).toBeGreaterThanOrEqual(18);
      expect(r[3]).toBeLessThanOrEqual(65);
      expect(String(r[2])).toMatch(/^[a-z]+\.[a-z]+\d*@example\.(com|org|net)$/);
      expect(String(r[1]).split(" ")[0]!.toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/[̀-ͯ]/g, "")).toBe(String(r[2]).split(".")[0]);
      expect(String(r[5]) >= "2020-01-01" && String(r[5]) <= "2020-12-31").toBe(true);
      expect(String(r[7])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(a.map((r) => r[0])).toEqual(Array.from({ length: 200 }, (_, i) => i + 1));
    const blanks = a.filter((r) => r[6] === null).length;
    expect(blanks).toBeGreaterThan(60);
    expect(blanks).toBeLessThan(140);
    expect(generateRows(cols, 5, 1, "tr").every((r) => typeof r[8] === "string")).toBe(true);
    expect(rng(1)()).toBe(rng(1)());
  });
  it("writes JSON and validates columns", () => {
    const rows = generateRows(cols.slice(0, 4), 2, 7);
    const j = JSON.parse(toJson(cols.slice(0, 4), rows, "pretty"));
    expect(Object.keys(j[0])).toEqual(["id", "name", "email", "age"]);
    expect(typeof j[0].age).toBe("number");
    expect(toJson(cols.slice(0, 1), [[1], [2]], "ndjson")).toBe('{"id":1}\n{"id":2}\n');
    expect(toCells([[null, true, 3]])).toEqual([["", "true", "3"]]);
    expect(validateColumns([{ ...cols[3]!, min: "10", max: "5" }])).toEqual({ column: 0, error: "bad_range" });
    expect(validateColumns([cols[0]!, cols[0]!])).toEqual({ column: 1, error: "duplicate_name" });
    expect(validateColumns([{ ...cols[6]!, choices: " , " }])).toEqual({ column: 0, error: "no_choices" });
    expect(validateColumns(cols)).toBeNull();
  });
});
