import { describe, expect, it } from "vitest";
import { parseIso, toIso, weekday, type Ymd } from "@/tools/student/planner";
import { clockText, daysBetween, planReading, planStudy, studyIcs, type StudyOptions, type Subject } from "@/tools/student/schedule";

const d = (s: string) => parseIso(s)!;
// 2027-01-04 is a Monday.
const base: StudyOptions = { start: d("2027-01-04"), end: d("2027-01-17"), minutesByWeekday: [0, 120, 120, 120, 120, 120, 60], session: 50, breakMinutes: 10, startTime: 17 * 60, review: false };
const minutesOn = (plan: ReturnType<typeof planStudy>, k: number, before?: Ymd) =>
  plan.days.filter((day) => !before || daysBetween(day.date, before) > 0).reduce((n, day) => n + day.sessions.filter((s) => s.subject === k && !s.review).reduce((a, s) => a + s.minutes, 0), 0);

describe("study schedule", () => {
  it("fits every subject's hours before its exam, never on or after it", () => {
    const subjects: Subject[] = [
      { name: "Math", hours: 6, due: d("2027-01-11") },
      { name: "History", hours: 4, due: d("2027-01-15") },
      { name: "Essay", hours: 3, due: null },
    ];
    const plan = planStudy(subjects, base);
    expect(plan.missing).toEqual([0, 0, 0]);
    expect(plan.planned).toEqual([360, 240, 180]);
    expect(minutesOn(plan, 0, d("2027-01-11"))).toBe(360);
    expect(minutesOn(plan, 1, d("2027-01-15"))).toBe(240);
    for (const day of plan.days) {
      // Sundays have no time; daily minutes never exceed what's available.
      const used = day.sessions.reduce((n, s) => n + s.minutes, 0);
      expect(used).toBeLessThanOrEqual(base.minutesByWeekday[weekday(day.date)]!);
      if (daysBetween(day.date, d("2027-01-11")) <= 0) expect(day.sessions.some((s) => s.subject === 0)).toBe(false);
    }
    expect(toIso(plan.days[plan.days.length - 1]!.date)).toBe("2027-01-17");
  });

  it("gives the earlier exam priority", () => {
    const plan = planStudy([{ name: "A", hours: 2, due: d("2027-01-07") }, { name: "B", hours: 2, due: d("2027-01-14") }], { ...base, end: d("2027-01-04") });
    // A has only Mon–Wed: it must start on day one.
    expect(plan.days[0]!.sessions[0]!.subject).toBe(0);
    expect(plan.missing).toEqual([0, 0]);
    const mon = plan.days[0]!.sessions;
    expect(mon.map((s) => clockText(s.start))).toEqual(["17:00", "18:00", "19:00"]);
    expect(mon.map((s) => s.minutes)).toEqual([50, 50, 20]);
    expect(mon.map((s) => s.subject)).toEqual([0, 0, 1]);
  });

  it("adds a review session the day before each exam and reports what doesn't fit", () => {
    const plan = planStudy([{ name: "Chem", hours: 20, due: d("2027-01-08") }], { ...base, review: true, end: d("2027-01-04") });
    const thursday = plan.days.find((day) => toIso(day.date) === "2027-01-07")!;
    expect(thursday.sessions[0]).toMatchObject({ subject: 0, review: true, start: 17 * 60 });
    // Mon–Thu: 4 × 120 minutes, one 50-minute session kept for the review; 20 h asked.
    expect(plan.planned[0]).toBe(4 * 120 - 50);
    expect(plan.missing[0]).toBe(1200 - plan.planned[0]!);
    expect(plan.days.length).toBe(4);
  });

  it("uses a shorter last session and stops sessions when the work is done", () => {
    const plan = planStudy([{ name: "X", hours: 1.5, due: null }], { ...base, minutesByWeekday: [70, 70, 70, 70, 70, 70, 70], end: d("2027-01-05") });
    expect(plan.days[0]!.sessions.map((s) => s.minutes)).toEqual([50, 20]);
    expect(plan.days[1]!.sessions.map((s) => s.minutes)).toEqual([20]);
    expect(plan.planned[0]).toBe(90);
  });

  it("writes an iCalendar file with local times", () => {
    const subjects: Subject[] = [{ name: "Fizik, ödev", hours: 1, due: null }];
    const plan = planStudy(subjects, { ...base, end: d("2027-01-04") });
    const ics = studyIcs(plan, subjects, { reviewLabel: "tekrar", stamp: new Date(Date.UTC(2027, 0, 1)), uid: "t" });
    expect(ics).toContain("DTSTART:20270104T170000\r\n");
    expect(ics).toContain("DTEND:20270104T175000\r\n");
    expect(ics).toContain("SUMMARY:Fizik\\, ödev\r\n");
    expect(ics).toContain("DTSTAMP:20270101T000000Z\r\n");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
  });
});

describe("reading plan", () => {
  const every = [true, true, true, true, true, true, true];
  it("spreads the pages evenly to a finish date", () => {
    const r = planReading({ total: 300, done: 20, start: d("2027-01-04"), days: every, target: { by: d("2027-01-10") } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rows).toHaveLength(7);
    expect(r.pace).toBe(40);
    expect(r.rows[0]).toMatchObject({ from: 21, to: 60 });
    expect(r.rows[6]!.to).toBe(300);
    expect(toIso(r.finish)).toBe("2027-01-10");
    for (let i = 1; i < r.rows.length; i++) expect(r.rows[i]!.from).toBe(r.rows[i - 1]!.to + 1);
  });

  it("reads only on chosen days, and at a fixed pace", () => {
    const weekdays = [false, true, true, true, true, true, false];
    const r = planReading({ total: 100, done: 0, start: d("2027-01-08"), days: weekdays, target: { pace: 30 } });
    if (!r.ok) throw new Error("plan failed");
    expect(r.rows.map((x) => toIso(x.date))).toEqual(["2027-01-08", "2027-01-11", "2027-01-12", "2027-01-13"]);
    expect(r.rows.map((x) => x.to)).toEqual([30, 60, 90, 100]);
    expect(toIso(r.finish)).toBe("2027-01-13");
  });

  it("drops days without a page when there are more days than pages", () => {
    const r = planReading({ total: 3, done: 0, start: d("2027-01-04"), days: every, target: { by: d("2027-01-13") } });
    if (!r.ok) throw new Error("plan failed");
    expect(r.rows.map((x) => [x.from, x.to])).toEqual([[1, 1], [2, 2], [3, 3]]);
    expect(r.pace).toBe(1);
  });

  it("explains impossible plans", () => {
    const start = d("2027-01-04");
    expect(planReading({ total: 100, done: 100, start, days: every, target: { pace: 5 } })).toEqual({ ok: false, error: "no_pages" });
    expect(planReading({ total: 100, done: 0, start, days: every.map(() => false), target: { pace: 5 } })).toEqual({ ok: false, error: "no_days" });
    expect(planReading({ total: 100, done: 0, start, days: every, target: { by: d("2027-01-01") } })).toEqual({ ok: false, error: "date_before_start" });
    expect(planReading({ total: 100_000, done: 0, start, days: every, target: { pace: 1 } })).toEqual({ ok: false, error: "too_long" });
    // Only Sundays, but the window is Mon–Sat.
    expect(planReading({ total: 10, done: 0, start, days: [true, false, false, false, false, false, false], target: { by: d("2027-01-09") } })).toEqual({ ok: false, error: "no_days" });
  });
});
