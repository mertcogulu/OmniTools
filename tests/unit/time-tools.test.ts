import { describe, expect, it } from "vitest";
import { dayShift, formatOffset, offsetMinutes, parseWall, utcToWall, wallToInput, wallToUtc } from "@/tools/dates/timezone";
import { extremes, formatClock, laps, lapsCsv, parseDuration, split } from "@/tools/dates/timer";

const iso = (ms: number) => new Date(ms).toISOString();

// Expected instants were checked with Python's zoneinfo.
describe("time zones", () => {
  it("converts an ordinary wall time", () => {
    const r = wallToUtc("Europe/Istanbul", { y: 2026, m: 6, d: 1, h: 12, min: 0 });
    expect(r.kind).toBe("exact");
    expect(iso(r.utc)).toBe("2026-06-01T09:00:00.000Z");
    expect(offsetMinutes("Asia/Kathmandu", Date.UTC(2026, 0, 1))).toBe(345);
  });

  it("reports a time that happens twice", () => {
    const r = wallToUtc("America/New_York", { y: 2026, m: 11, d: 1, h: 1, min: 30 });
    expect(r).toEqual({ kind: "ambiguous", utc: Date.parse("2026-11-01T05:30:00Z"), later: Date.parse("2026-11-01T06:30:00Z") });
  });

  it("reports a time skipped by the clock change, including 30-minute shifts", () => {
    expect(wallToUtc("America/New_York", { y: 2026, m: 3, d: 8, h: 2, min: 30 })).toEqual({ kind: "skipped", utc: Date.parse("2026-03-08T07:30:00Z"), gapMinutes: 60 });
    expect(wallToUtc("Australia/Lord_Howe", { y: 2026, m: 10, d: 4, h: 2, min: 15 })).toEqual({ kind: "skipped", utc: Date.parse("2026-10-03T15:45:00Z"), gapMinutes: 30 });
    const amb = wallToUtc("Australia/Lord_Howe", { y: 2026, m: 4, d: 5, h: 1, min: 45 });
    expect(amb.kind === "ambiguous" && [iso(amb.utc), iso(amb.later)]).toEqual(["2026-04-04T14:45:00.000Z", "2026-04-04T15:15:00.000Z"]);
  });

  it("shows the wall time and day shift in another zone", () => {
    const t = Date.parse("2026-12-31T22:00:00Z");
    const kiri = utcToWall("Pacific/Kiritimati", t);
    const pago = utcToWall("Pacific/Pago_Pago", t);
    expect(kiri).toEqual({ y: 2027, m: 1, d: 1, h: 12, min: 0, offset: 840 });
    expect(pago).toEqual({ y: 2026, m: 12, d: 31, h: 11, min: 0, offset: -660 });
    expect(dayShift(pago, kiri)).toBe(1);
    expect(formatOffset(-660)).toBe("UTC−11:00");
    expect(formatOffset(345)).toBe("UTC+05:45");
  });

  it("parses datetime-local values", () => {
    expect(parseWall("2026-03-29T02:30")).toEqual({ y: 2026, m: 3, d: 29, h: 2, min: 30 });
    expect(parseWall("2026-13-01T00:00")).toBeNull();
    expect(wallToInput({ y: 2026, m: 3, d: 9, h: 7, min: 5 })).toBe("2026-03-09T07:05");
  });
});

describe("timer math", () => {
  it("splits and formats durations", () => {
    expect(split(93_784_560)).toEqual({ days: 1, hours: 2, minutes: 3, seconds: 4, centis: 56 });
    expect(formatClock(93_784_560, { centis: true })).toBe("26:03:04.56");
    expect(formatClock(65_000)).toBe("01:05");
    expect(formatClock(65_000, { hours: true })).toBe("0:01:05");
    expect(formatClock(-5)).toBe("00:00");
    expect(formatClock(1, { roundUp: true })).toBe("00:01");
    expect(formatClock(59_001, { roundUp: true })).toBe("01:00");
  });

  it("computes laps, best and worst, and CSV", () => {
    const l = laps([10_000, 25_500, 33_000]);
    expect(l).toEqual([
      { n: 1, lap: 10_000, total: 10_000 },
      { n: 2, lap: 15_500, total: 25_500 },
      { n: 3, lap: 7_500, total: 33_000 },
    ]);
    expect(extremes(l)).toEqual({ best: 2, worst: 1 });
    expect(extremes(laps([1000]))).toBeNull();
    expect(extremes(laps([1000, 2000]).map((x) => ({ ...x, lap: 1000 })))).toBeNull();
    expect(lapsCsv(l.slice(0, 2), ["Lap", "Lap time", "Total"])).toBe("Lap,Lap time,Total\n1,0:00:10.00,0:00:10.00\n2,0:00:15.50,0:00:25.50\n");
  });

  it("parses timer durations", () => {
    expect(parseDuration("1", "30", "")).toBe(5_400_000);
    expect(parseDuration("", "", "90")).toBe(90_000);
    expect(parseDuration("", "", "")).toBeNull();
    expect(parseDuration("", "1.5", "")).toBeNull();
    expect(parseDuration("101", "", "")).toBeNull();
  });
});
