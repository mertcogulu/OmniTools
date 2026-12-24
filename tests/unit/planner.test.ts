import { describe, expect, it } from "vitest";
import { addDays, daysInMonth, firstDayFor, formatDay, hourLabels, isoWeek, lines, monthGrid, monthTitle, parseEvents, parseIso, startOfWeek, toIso, weekday, weekdayNames } from "@/tools/student/planner";

describe("planner dates", () => {
  it("does calendar arithmetic", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(toIso(addDays({ y: 2026, m: 12, d: 30 }, 3))).toBe("2027-01-02");
    expect(toIso(addDays({ y: 2026, m: 3, d: 29 }, -29))).toBe("2026-02-28");
    expect(weekday({ y: 2026, m: 12, d: 25 })).toBe(5);
    expect(toIso(startOfWeek({ y: 2026, m: 12, d: 25 }, 1))).toBe("2026-12-21");
    expect(toIso(startOfWeek({ y: 2026, m: 12, d: 25 }, 0))).toBe("2026-12-20");
    expect(parseIso("2026-02-30")).toBeNull();
    expect(parseIso("2026-02-28")).toEqual({ y: 2026, m: 2, d: 28 });
  });

  it("computes ISO week numbers at year edges", () => {
    expect(isoWeek({ y: 2026, m: 1, d: 1 })).toBe(1);
    expect(isoWeek({ y: 2027, m: 1, d: 1 })).toBe(53);
    expect(isoWeek({ y: 2026, m: 12, d: 28 })).toBe(53);
    expect(isoWeek({ y: 2021, m: 1, d: 3 })).toBe(53);
    expect(isoWeek({ y: 2024, m: 12, d: 30 })).toBe(1);
  });

  it("lays out month grids", () => {
    const feb = monthGrid(2026, 2, 0); // starts on a Sunday
    expect(feb).toHaveLength(4);
    expect(feb[0]![0]).toEqual({ y: 2026, m: 2, d: 1 });
    const mon = monthGrid(2026, 2, 1);
    expect(mon).toHaveLength(5);
    expect(mon[0]!.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(mon[4]![5]).toEqual({ y: 2026, m: 2, d: 28 });
    expect(mon[4]![6]).toBeNull();
    expect(monthGrid(2026, 8, 1)).toHaveLength(6);
  });

  it("localizes names", () => {
    expect(firstDayFor("en")).toBe(0);
    expect(firstDayFor("tr")).toBe(1);
    expect(firstDayFor("ru")).toBe(1);
    expect(weekdayNames("en", 1, "short")).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(weekdayNames("tr", 1, "long")[0]).toBe("Pazartesi");
    expect(monthTitle("tr", 2026, 2)).toBe("Şubat 2026");
    expect(monthTitle("ru", 2026, 2)).toMatch(/^февраль 2026/i);
    expect(formatDay("en", { y: 2026, m: 12, d: 25 }, { month: "short", day: "numeric" })).toBe("Dec 25");
    expect(hourLabels("tr", 8, 10).map((h) => h.replace(/^0/, ""))).toEqual(["8:00", "9:00", "10:00"]);
    expect(hourLabels("en", 11, 13)).toEqual(["11:00 AM", "12:00 PM", "1:00 PM"]);
  });

  it("parses events and lines", () => {
    const r = parseEvents("2026-12-31 New Year's Eve\n4-23 Holiday\n2027-01-01 Next year\nnonsense\n2026-02-30 bad\n12-31 Party", 2026);
    expect([...r.byDate.entries()]).toEqual([
      ["2026-12-31", ["New Year's Eve", "Party"]],
      ["2026-04-23", ["Holiday"]],
    ]);
    expect(r.bad).toBe(2);
    expect(lines(" a \n\n b\nc", 2)).toEqual(["a", "b"]);
  });
});
