import { describe, expect, it } from "vitest";
import { describeField, nextRuns, parseCron, type Cron } from "@/tools/dev/cron";
import { lorem, LOREM_START, WORDS } from "@/tools/text/lorem";

const cron = (s: string): Cron => {
  const r = parseCron(s);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.cron;
};
const iso = (d: Date[]) => d.map((x) => x.toISOString().slice(0, 16));

describe("cron parser", () => {
  it("parses lists, ranges, steps, names and macros", () => {
    const c = cron("*/15 9-17 * JAN,jul MON-FRI");
    expect(c.fields.minute.values).toEqual([0, 15, 30, 45]);
    expect(c.fields.hour.values).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(c.fields.month.values).toEqual([1, 7]);
    expect(c.fields.dow.values).toEqual([1, 2, 3, 4, 5]);
    expect(cron("5/20 0 1-10/3 * 7").fields.minute.values).toEqual([5, 25, 45]);
    expect(cron("5/20 0 1-10/3 * 7").fields.dom.values).toEqual([1, 4, 7, 10]);
    expect(cron("0 0 ? * 7").fields.dow.values).toEqual([0]);
    expect(cron("@weekly").normalized).toBe("0 0 * * 0");
    expect(cron("  @DAILY ").normalized).toBe("0 0 * * *");
  });

  it("rejects invalid expressions with a reason", () => {
    const err = (s: string) => {
      const r = parseCron(s);
      return r.ok ? null : r.error;
    };
    expect(err("* * * *")).toEqual({ reason: "field_count", token: "4" });
    expect(err("60 * * * *")).toMatchObject({ reason: "out_of_range", field: "minute" });
    expect(err("* * 0 * *")).toMatchObject({ reason: "out_of_range", field: "dom" });
    expect(err("* * * * 8")).toMatchObject({ reason: "out_of_range", field: "dow" });
    expect(err("*/0 * * * *")).toMatchObject({ reason: "bad_step" });
    expect(err("* 10-5 * * *")).toMatchObject({ reason: "bad_range", field: "hour" });
    expect(err("* * * FOO *")).toMatchObject({ reason: "bad_value", field: "month" });
    expect(err("? * * * *")).toMatchObject({ reason: "bad_value", field: "minute" });
    expect(err("@reboot")).toEqual({ reason: "reboot" });
    expect(err("@often")).toMatchObject({ reason: "bad_value" });
    expect(err("  ")).toEqual({ reason: "empty" });
  });

  it("describes fields as structured parts", () => {
    const c = cron("0,30 */2 1-7 * MON-FRI/2");
    expect(describeField(c.fields.minute)).toEqual([
      { type: "value", v: 0 },
      { type: "value", v: 30 },
    ]);
    expect(describeField(c.fields.hour)).toEqual([{ type: "step", step: 2, a: 0, b: 23, whole: true }]);
    expect(describeField(c.fields.dom)).toEqual([{ type: "range", a: 1, b: 7 }]);
    expect(describeField(c.fields.month)).toEqual([{ type: "every" }]);
    expect(describeField(c.fields.dow)).toEqual([{ type: "step", step: 2, a: 1, b: 5, whole: false }]);
  });
});

describe("next runs", () => {
  const from = new Date("2026-12-23T10:07:00Z");
  it("computes upcoming times in UTC", () => {
    expect(iso(nextRuns(cron("*/15 * * * *"), from, 3, "utc"))).toEqual(["2026-12-23T10:15", "2026-12-23T10:30", "2026-12-23T10:45"]);
    expect(iso(nextRuns(cron("0 9 * * MON"), from, 2, "utc"))).toEqual(["2026-12-28T09:00", "2027-01-04T09:00"]);
    expect(iso(nextRuns(cron("@yearly"), from, 1, "utc"))).toEqual(["2027-01-01T00:00"]);
  });

  it("uses OR when both day fields are restricted, and finds leap days", () => {
    expect(iso(nextRuns(cron("0 0 1 * FRI"), from, 3, "utc"))).toEqual(["2026-12-25T00:00", "2027-01-01T00:00", "2027-01-08T00:00"]);
    expect(iso(nextRuns(cron("0 12 29 2 *"), from, 2, "utc"))).toEqual(["2028-02-29T12:00", "2032-02-29T12:00"]);
    expect(nextRuns(cron("0 0 30 2 *"), from, 1, "utc")).toEqual([]);
  });

  it("is strictly after the start time", () => {
    expect(iso(nextRuns(cron("7 10 * * *"), from, 1, "utc"))).toEqual(["2026-12-24T10:07"]);
  });
});

describe("lorem ipsum", () => {
  let seed = 1;
  const rand = (n: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  it("generates paragraphs, sentences and words", () => {
    seed = 1;
    const p = lorem({ unit: "paragraphs", count: 3, startWithLorem: true, html: false }, rand);
    const paras = p.split("\n\n");
    expect(paras).toHaveLength(3);
    expect(paras[0].startsWith(LOREM_START)).toBe(true);
    for (const x of paras) expect(x).toMatch(/^[A-Z][a-z ,]+\.( [A-Z][a-z ,]+\.){2,6}$/);
    const s = lorem({ unit: "sentences", count: 4, startWithLorem: false, html: true }, rand);
    expect(s).toMatch(/^<p>[A-Z].*\.<\/p>$/);
    expect(s.split(". ").length).toBe(4);
    const w = lorem({ unit: "words", count: 12, startWithLorem: true, html: false }, rand);
    expect(w.split(" ")).toHaveLength(12);
    expect(w.startsWith("Lorem ipsum dolor sit amet consectetur adipiscing elit ")).toBe(true);
    expect(lorem({ unit: "words", count: 3, startWithLorem: true, html: false }, rand)).toBe("Lorem ipsum dolor");
    for (const word of lorem({ unit: "words", count: 200, startWithLorem: false, html: false }, rand).toLowerCase().split(" ")) expect(WORDS).toContain(word);
  });

  it("clamps the count and wraps paragraphs in HTML", () => {
    seed = 7;
    expect(lorem({ unit: "paragraphs", count: 5000, startWithLorem: false, html: true }, rand).split("\n")).toHaveLength(1000);
    expect(lorem({ unit: "words", count: 0, startWithLorem: false, html: false }, rand).split(" ")).toHaveLength(1);
  });
});
