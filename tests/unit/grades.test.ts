import { describe, expect, it } from "vitest";
import { gpa, gradePoints, requiredFinal, weightedGrade } from "@/tools/student/grades";

describe("Grade calculators", () => {
  it("maps letters on the US and Turkish scales", () => {
    expect(gradePoints("b+", "us")).toBe(3.3);
    expect(gradePoints(" CB ", "tr")).toBe(2.5);
    expect(gradePoints("E", "us")).toBeNull();
    expect(gradePoints(3.5, "points")).toBe(3.5);
    expect(gradePoints(4.5, "points")).toBeNull();
    expect(gradePoints(87, "percent")).toBe(87);
  });

  it("averages grade points by credits, with an earlier GPA", () => {
    const r = gpa(
      [
        { credits: 3, grade: "A" },
        { credits: 4, grade: "B-" },
        { credits: 0, grade: "anything" }, // no credits: skipped
        { credits: 2, grade: "C" },
      ],
      "us",
      { gpa: 3.5, credits: 30 },
    )!;
    expect(r.credits).toBe(9);
    expect(r.qualityPoints).toBeCloseTo(12 + 10.8 + 4);
    expect(r.gpa).toBeCloseTo(26.8 / 9);
    expect(r.totalCredits).toBe(39);
    expect(r.cumulative).toBeCloseTo((26.8 + 105) / 39);
    expect(gpa([{ credits: 3, grade: "AA" }, { credits: 3, grade: "CC" }], "tr")!.gpa).toBe(3);
    expect(gpa([{ credits: 3, grade: "Z" }], "us")).toBeNull();
    expect(gpa([], "us")).toBeNull();
    expect(gpa([{ credits: 2, grade: 90 }, { credits: 1, grade: 60 }], "percent")!.gpa).toBe(80);
  });

  it("weights scores and reports what is still to come", () => {
    const r = weightedGrade([
      { weight: 20, score: 90 },
      { weight: 30, score: 70 },
      { weight: 0, score: NaN }, // unused row
    ])!;
    expect(r.weight).toBe(50);
    expect(r.earned).toBeCloseTo(18 + 21);
    expect(r.average).toBeCloseTo(78);
    expect(r.remaining).toBe(50);
    expect(weightedGrade([{ weight: 60, score: 50 }, { weight: 60, score: 100 }])!.remaining).toBe(0);
    expect(weightedGrade([])).toBeNull();
  });

  it("finds the score needed on the final", () => {
    const r = requiredFinal(82, 30, 85)!;
    expect(r.required).toBeCloseTo(92);
    expect(r.best).toBeCloseTo(87.4);
    expect(r.worst).toBeCloseTo(57.4);
    expect(requiredFinal(95, 20, 80)!.required).toBeCloseTo(20);
    expect(requiredFinal(50, 25, 90)!.required).toBeGreaterThan(100);
    expect(requiredFinal(80, 0, 90)).toBeNull();
  });
});
