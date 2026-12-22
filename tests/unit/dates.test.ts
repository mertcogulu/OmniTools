import { describe, expect, it } from "vitest";
import {
  addMonths,
  addPeriod,
  addWorkdays,
  age,
  countWorkdays,
  dayNumber,
  diffYMD,
  formatDate,
  fromDayNumber,
  parseHolidays,
  parseISODate,
  toISO,
  weekday,
  weekdayName,
} from "@/tools/dates/dates";

const D = (s: string) => parseISODate(s)!;
const none = new Set<number>();

describe("calendar dates", () => {
  it("parses, validates and round-trips", () => {
    expect(parseISODate("2024-02-29")).toEqual({ y: 2024, m: 2, d: 29 });
    expect(parseISODate("2023-02-29")).toBeNull();
    expect(parseISODate("2026-13-01")).toBeNull();
    expect(parseISODate("22.12.2026")).toBeNull();
    expect(dayNumber(D("1970-01-01"))).toBe(0);
    expect(dayNumber(D("2000-03-01")) - dayNumber(D("2000-02-28"))).toBe(2);
    for (const s of ["0001-01-01", "1582-10-04", "1900-02-28", "2100-03-01", "9999-12-31"]) expect(toISO(fromDayNumber(dayNumber(D(s))))).toBe(s);
  });

  it("knows weekdays", () => {
    expect(weekday(D("2026-12-22"))).toBe(2); // Tuesday
    expect(weekday(D("1969-07-20"))).toBe(0); // Sunday
    expect(weekdayName(2, "en")).toBe("Tuesday");
    expect(weekdayName(1, "tr")).toBe("Pazartesi");
    expect(formatDate(D("2026-12-22"), "en-GB")).toMatch(/^Tuesday,? 22 December 2026$/);
  });

  it("adds months with end-of-month clamping", () => {
    expect(toISO(addMonths(D("2024-01-31"), 1))).toBe("2024-02-29");
    expect(toISO(addMonths(D("2023-01-31"), 1))).toBe("2023-02-28");
    expect(toISO(addMonths(D("2024-03-31"), -1))).toBe("2024-02-29");
    expect(toISO(addMonths(D("2026-12-22"), -13))).toBe("2025-11-22");
    expect(toISO(addPeriod(D("2024-02-29"), 1, "years"))).toBe("2025-02-28");
    expect(toISO(addPeriod(D("2026-12-22"), 100, "days"))).toBe("2027-04-01");
    expect(toISO(addPeriod(D("2026-12-22"), -2, "weeks"))).toBe("2026-12-08");
  });

  it("counts years, months and days like people do", () => {
    expect(diffYMD(D("2000-01-15"), D("2026-12-22"))).toEqual({ years: 26, months: 11, days: 7 });
    expect(diffYMD(D("2026-01-31"), D("2026-03-01"))).toEqual({ years: 0, months: 1, days: 1 });
    expect(diffYMD(D("2026-12-22"), D("2026-12-22"))).toEqual({ years: 0, months: 0, days: 0 });
  });

  it("calculates age and the next birthday", () => {
    const a = age(D("1990-06-15"), D("2026-12-22"));
    expect([a.years, a.months, a.days]).toEqual([36, 6, 7]);
    expect(a.totalDays).toBe(13339);
    expect(a.daysToBirthday).toBe(175);
    expect(a.bornOn).toBe(5); // Friday
    expect(age(D("2000-12-22"), D("2026-12-22")).daysToBirthday).toBe(0);
    // Born on 29 February: birthday reached on 28 February in common years.
    const leap = age(D("2004-02-29"), D("2027-02-28"));
    expect([leap.years, leap.months, leap.days]).toEqual([23, 0, 0]);
  });

  it("counts and adds workdays", () => {
    // December 2026: 23 weekdays (Mon–Fri).
    expect(countWorkdays(D("2026-12-01"), D("2026-12-31"), "sat-sun", none)).toBe(23);
    expect(countWorkdays(D("2026-12-31"), D("2026-12-01"), "sat-sun", none)).toBe(-23);
    expect(countWorkdays(D("2026-12-19"), D("2026-12-20"), "sat-sun", none)).toBe(0);
    const { days, bad } = parseHolidays("2026-12-25\n2026-12-26, nope");
    expect(bad).toEqual(["nope"]);
    // 25 Dec 2026 is a Friday (counted off), 26th is a Saturday (already off).
    expect(countWorkdays(D("2026-12-01"), D("2026-12-31"), "sat-sun", days)).toBe(22);
    expect(countWorkdays(D("2026-12-01"), D("2026-12-31"), "fri-sat", none)).toBe(23);
    expect(countWorkdays(D("2026-12-01"), D("2026-12-31"), "sun", none)).toBe(27);
    // Brute force check across a long span.
    let brute = 0;
    for (let n = dayNumber(D("2020-01-01")); n <= dayNumber(D("2030-12-31")); n++) if (![0, 6].includes(weekday(fromDayNumber(n)))) brute++;
    expect(countWorkdays(D("2020-01-01"), D("2030-12-31"), "sat-sun", none)).toBe(brute);
    expect(toISO(addWorkdays(D("2026-12-24"), 1, "sat-sun", days))).toBe("2026-12-28");
    expect(toISO(addWorkdays(D("2026-12-28"), -1, "sat-sun", days))).toBe("2026-12-24");
    expect(toISO(addWorkdays(D("2026-12-22"), 10, "sat-sun", none))).toBe("2027-01-05");
  });
});
