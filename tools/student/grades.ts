/**
 * Grade calculators (unit-tested): GPA from courses and credits, a weighted
 * grade from categories and weights, and the score needed on a final exam.
 * Plain arithmetic on JavaScript numbers; results are rounded only for display.
 */

/** Letter scales mapped to grade points. */
export const GRADE_SCALES = {
  /** Common US 4.0 scale (A+ counts as 4.0, as at most schools). */
  us: { "A+": 4, A: 4, "A-": 3.7, "B+": 3.3, B: 3, "B-": 2.7, "C+": 2.3, C: 2, "C-": 1.7, "D+": 1.3, D: 1, "D-": 0.7, F: 0 },
  /** Turkish universities' common 4.00 letter scale. */
  tr: { AA: 4, BA: 3.5, BB: 3, CB: 2.5, CC: 2, DC: 1.5, DD: 1, FD: 0.5, FF: 0 },
} as const satisfies Record<string, Record<string, number>>;
export type LetterScale = keyof typeof GRADE_SCALES;
/** "points": grade points typed directly (0–4); "percent": course marks out of 100, averaged by credits. */
export type GpaScale = LetterScale | "points" | "percent";

export interface Course {
  credits: number;
  /** A letter of the scale, or a number for "points" and "percent". */
  grade: string | number;
}

export function gradePoints(grade: string | number, scale: GpaScale): number | null {
  if (scale === "points" || scale === "percent") {
    const n = typeof grade === "number" ? grade : NaN;
    const max = scale === "points" ? 4 : 100;
    return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
  }
  const table = GRADE_SCALES[scale] as Record<string, number>;
  const key = String(grade).trim().toUpperCase();
  return key in table ? table[key]! : null;
}

export interface GpaResult {
  gpa: number;
  credits: number;
  qualityPoints: number;
  /** Including the earlier GPA and credits, when given. */
  cumulative: number | null;
  totalCredits: number;
}

/**
 * Credit-weighted average. Rows with no credits are skipped; a row with
 * credits but an unknown grade makes the result null, so nothing is silently dropped.
 */
export function gpa(courses: Course[], scale: GpaScale, previous?: { gpa: number; credits: number }): GpaResult | null {
  let credits = 0;
  let points = 0;
  for (const c of courses) {
    if (!(c.credits > 0)) continue;
    const p = gradePoints(c.grade, scale);
    if (p === null) return null;
    credits += c.credits;
    points += c.credits * p;
  }
  if (credits === 0) return null;
  const prev = previous && previous.credits > 0 && Number.isFinite(previous.gpa) ? previous : null;
  const totalCredits = credits + (prev?.credits ?? 0);
  return {
    gpa: points / credits,
    credits,
    qualityPoints: points,
    cumulative: prev ? (points + prev.gpa * prev.credits) / totalCredits : null,
    totalCredits,
  };
}

export interface WeightedItem {
  /** Weight in percent of the final grade. */
  weight: number;
  /** Score in percent. */
  score: number;
}

export interface WeightedResult {
  /** Average over the entered weights, in percent. */
  average: number;
  /** Sum of the entered weights. */
  weight: number;
  /** Points already earned towards the final grade (weight × score), in percent of the whole course. */
  earned: number;
  /** Weight still to come, when the weights add up to less than 100. */
  remaining: number;
}

export function weightedGrade(items: WeightedItem[]): WeightedResult | null {
  const used = items.filter((i) => i.weight > 0);
  if (!used.length || used.some((i) => !Number.isFinite(i.score) || i.score < 0)) return null;
  const weight = used.reduce((s, i) => s + i.weight, 0);
  const earned = used.reduce((s, i) => s + (i.weight * i.score) / 100, 0);
  return { average: (earned / weight) * 100, weight, earned, remaining: Math.max(0, 100 - weight) };
}

export interface FinalResult {
  /** Score needed on the final, in percent; may be above 100 or below 0. */
  required: number;
  /** Course grade with 100% on the final. */
  best: number;
  /** Course grade with 0% on the final. */
  worst: number;
}

/** `current` and `target` in percent; `finalWeight` in percent of the course (0 < w ≤ 100). */
export function requiredFinal(current: number, finalWeight: number, target: number): FinalResult | null {
  if (!(finalWeight > 0 && finalWeight <= 100) || ![current, target].every(Number.isFinite)) return null;
  const w = finalWeight / 100;
  const worst = current * (1 - w);
  return { required: (target - worst) / w, best: worst + 100 * w, worst };
}
