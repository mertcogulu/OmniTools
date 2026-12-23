"use client";

/** GPA, weighted grade and required final score calculators. Everything stays in the page. */
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import { GRADE_SCALES, gpa, gradePoints, requiredFinal, weightedGrade, type GpaScale } from "./grades";

const MAX_ROWS = 40;
const round2 = (n: number) => Math.round(n * 100) / 100;

interface Row {
  key: number;
  name: string;
  a: string;
  b: string;
}

/** A list of rows with add and remove; `cells` draws the inputs of one row. */
function useRows(initial: Omit<Row, "key">[]) {
  const next = useRef(initial.length);
  const [rows, setRows] = useState<Row[]>(() => initial.map((r, i) => ({ ...r, key: i })));
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const add = () => setRows((rs) => (rs.length >= MAX_ROWS ? rs : [...rs, { key: next.current++, name: "", a: "", b: "" }]));
  const remove = (key: number) => setRows((rs) => (rs.length > 1 ? rs.filter((r) => r.key !== key) : rs));
  return { rows, update, add, remove };
}

function useTouched(slug: string, value: unknown) {
  const first = useRef(value);
  const done = useRef(false);
  useEffect(() => {
    if (!done.current && value !== first.current) {
      done.current = true;
      recordRecent(slug);
    }
  }, [slug, value]);
}

function RowsTable({ head, rows, children, onAdd, addLabel, actions, testId }: { head: string[]; rows: Row[]; children: (r: Row, i: number) => ReactNode; onAdd: () => void; addLabel: string; actions: string; testId: string }) {
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-sm" data-testid={testId}>
          <thead>
            <tr className="text-muted text-left">
              {head.map((h) => (
                <th key={h} scope="col" className="pb-1 pr-2 font-medium">
                  {h}
                </th>
              ))}
              <th className="w-10">
                <span className="sr-only">{actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>{rows.map((r, i) => children(r, i))}</tbody>
        </table>
      </div>
      <button type="button" className="btn btn-secondary mt-2 min-h-9 px-3 text-sm" onClick={onAdd} disabled={rows.length >= MAX_ROWS} data-testid={`${testId}-add`}>
        <Plus size={16} aria-hidden="true" /> {addLabel}
      </button>
    </div>
  );
}

function RemoveButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" className="text-muted hover:text-danger inline-flex size-9 items-center justify-center rounded-lg disabled:opacity-40" onClick={onClick} disabled={disabled} aria-label={label}>
      <Trash2 size={16} aria-hidden="true" />
    </button>
  );
}

function Result({ label, value, testId, children }: { label: string; value: string; testId: string; children?: ReactNode }) {
  return (
    <div className="card space-y-2 p-4 sm:p-5" aria-live="polite">
      <p className="text-muted text-sm">{label}</p>
      <p className="font-mono text-3xl font-bold" data-testid={testId}>
        {value}
      </p>
      {children}
    </div>
  );
}

/* ---------------------------------- GPA ---------------------------------- */

const SCALES: GpaScale[] = ["us", "tr", "points", "percent"];

export function GpaCalculatorTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as Messages["tools"]["gpa-calculator"]).ui;
  const { locale } = useI18n();
  const [scale, setScale] = useState<GpaScale>(locale === "tr" ? "tr" : "us");
  const { rows, update, add, remove } = useRows([
    { name: "", a: "3", b: "" },
    { name: "", a: "3", b: "" },
    { name: "", a: "4", b: "" },
  ]);
  const [prevGpa, setPrevGpa] = useState("");
  const [prevCredits, setPrevCredits] = useState("");
  const ids = { scale: useId(), prevGpa: useId(), prevCredits: useId(), letters: useId() };
  useTouched(slug, rows);

  const num = (s: string) => (s.trim() === "" ? NaN : parseNumber(s, locale));
  const letter = scale === "us" || scale === "tr";
  const filled = rows.filter((r) => r.b.trim() !== "");
  const badRow = filled.find((r) => !(num(r.a) > 0) || gradePoints(letter ? r.b : num(r.b), scale) === null);
  const pg = num(prevGpa);
  const pc = num(prevCredits);
  const prevBad = (prevGpa.trim() !== "" || prevCredits.trim() !== "") && !(pg >= 0 && pg <= (scale === "percent" ? 100 : 4) && pc > 0);
  const result = !badRow && !prevBad ? gpa(filled.map((r) => ({ credits: num(r.a), grade: letter ? r.b : num(r.b) })), scale, prevGpa.trim() ? { gpa: pg, credits: pc } : undefined) : null;
  const shown = (n: number) => formatNumber(round2(n), locale);
  // A GPA is read with two decimals (3.10, not 3.1); a mark out of 100 as it comes.
  const gpaText = (n: number) => (scale === "percent" ? shown(n) : new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n));

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="max-w-xs">
          <label htmlFor={ids.scale} className="text-sm font-semibold">
            {ui.scale}
          </label>
          <select id={ids.scale} className="input mt-1 w-full" value={scale} onChange={(e) => setScale(e.target.value as GpaScale)} data-testid="gpa-scale">
            {SCALES.map((s) => (
              <option key={s} value={s}>
                {ui.scales[s]}
              </option>
            ))}
          </select>
        </div>
        {letter && (
          <datalist id={ids.letters}>
            {Object.keys(GRADE_SCALES[scale]).map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        )}
        <RowsTable head={[ui.course, ui.credits, ui.grade]} rows={rows} onAdd={add} addLabel={ui.addCourse} actions={ui.actions} testId="gpa-rows">
          {(r, i) => (
            <tr key={r.key}>
              <td className="py-1 pr-2">
                <input className="input w-full" value={r.name} onChange={(e) => update(r.key, { name: e.target.value.slice(0, 80) })} placeholder={format(ui.coursePlaceholder, { n: i + 1 })} aria-label={format(ui.courseLabel, { n: i + 1 })} />
              </td>
              <td className="w-24 py-1 pr-2">
                <input className="input w-full font-mono" inputMode="decimal" value={r.a} onChange={(e) => update(r.key, { a: e.target.value.slice(0, 8) })} aria-label={format(ui.creditsLabel, { n: i + 1 })} data-testid={`gpa-credits-${i}`} />
              </td>
              <td className="w-28 py-1 pr-2">
                <input
                  className="input w-full font-mono"
                  inputMode={letter ? "text" : "decimal"}
                  list={letter ? ids.letters : undefined}
                  autoCapitalize="characters"
                  value={r.b}
                  onChange={(e) => update(r.key, { b: e.target.value.slice(0, 8) })}
                  aria-label={format(ui.gradeLabel, { n: i + 1 })}
                  aria-invalid={r === badRow}
                  data-testid={`gpa-grade-${i}`}
                />
              </td>
              <td className="py-1">
                <RemoveButton label={format(ui.removeCourse, { n: i + 1 })} onClick={() => remove(r.key)} disabled={rows.length === 1} />
              </td>
            </tr>
          )}
        </RowsTable>
        {letter && <p className="text-muted text-xs">{format(ui.lettersHint, { letters: Object.entries(GRADE_SCALES[scale]).map(([l, p]) => `${l} ${formatNumber(p, locale)}`).join(" · ") })}</p>}
        <fieldset className="border-border grid gap-3 border-t pt-4 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-semibold sm:col-span-2">{ui.previous}</legend>
          <div>
            <label htmlFor={ids.prevGpa} className="text-sm">
              {ui.previousGpa}
            </label>
            <input id={ids.prevGpa} className="input mt-1 w-full font-mono" inputMode="decimal" value={prevGpa} onChange={(e) => setPrevGpa(e.target.value.slice(0, 8))} data-testid="gpa-prev" />
          </div>
          <div>
            <label htmlFor={ids.prevCredits} className="text-sm">
              {ui.previousCredits}
            </label>
            <input id={ids.prevCredits} className="input mt-1 w-full font-mono" inputMode="decimal" value={prevCredits} onChange={(e) => setPrevCredits(e.target.value.slice(0, 8))} data-testid="gpa-prev-credits" />
          </div>
        </fieldset>
        {(badRow || prevBad) && (
          <p role="alert" className="text-danger text-sm" data-testid="gpa-error">
            {badRow ? format(letter ? ui.badLetter : ui.badNumber, { n: rows.indexOf(badRow) + 1, max: scale === "percent" ? 100 : 4 }) : ui.badPrevious}
          </p>
        )}
      </div>
      <Result label={scale === "percent" ? ui.resultPercent : ui.result} value={result ? gpaText(result.gpa) : "—"} testId="gpa-result">
        {result && (
          <p className="text-muted text-sm" data-testid="gpa-details">
            {format(ui.details, { credits: shown(result.credits), points: shown(result.qualityPoints) })}
            {result.cumulative !== null && <> · {format(ui.cumulative, { gpa: gpaText(result.cumulative), credits: shown(result.totalCredits) })}</>}
          </p>
        )}
      </Result>
    </div>
  );
}

/* ----------------------------- Weighted grade ----------------------------- */

export function WeightedGradeTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as Messages["tools"]["weighted-grade-calculator"]).ui;
  const { locale } = useI18n();
  const { rows, update, add, remove } = useRows([
    { name: ui.examples[0]!, a: "20", b: "" },
    { name: ui.examples[1]!, a: "30", b: "" },
    { name: ui.examples[2]!, a: "50", b: "" },
  ]);
  useTouched(slug, rows);
  const num = (s: string) => (s.trim() === "" ? NaN : parseNumber(s, locale));
  const filled = rows.filter((r) => r.b.trim() !== "");
  const bad = filled.find((r) => !(num(r.a) > 0 && num(r.a) <= 100) || !(num(r.b) >= 0 && num(r.b) <= 1000));
  const result = !bad ? weightedGrade(filled.map((r) => ({ weight: num(r.a), score: num(r.b) }))) : null;
  const totalWeight = rows.reduce((s, r) => s + (num(r.a) > 0 ? num(r.a) : 0), 0);
  const shown = (n: number) => formatNumber(round2(n), locale);

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <RowsTable head={[ui.item, ui.weight, ui.score]} rows={rows} onAdd={add} addLabel={ui.addItem} actions={ui.actions} testId="weighted-rows">
          {(r, i) => (
            <tr key={r.key}>
              <td className="py-1 pr-2">
                <input className="input w-full" value={r.name} onChange={(e) => update(r.key, { name: e.target.value.slice(0, 80) })} aria-label={format(ui.itemLabel, { n: i + 1 })} />
              </td>
              <td className="w-28 py-1 pr-2">
                <div className="relative">
                  <input className="input w-full pr-7 font-mono" inputMode="decimal" value={r.a} onChange={(e) => update(r.key, { a: e.target.value.slice(0, 8) })} aria-label={format(ui.weightLabel, { n: i + 1 })} data-testid={`weighted-weight-${i}`} />
                  <span className="text-muted pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm">%</span>
                </div>
              </td>
              <td className="w-28 py-1 pr-2">
                <div className="relative">
                  <input className="input w-full pr-7 font-mono" inputMode="decimal" value={r.b} onChange={(e) => update(r.key, { b: e.target.value.slice(0, 8) })} aria-label={format(ui.scoreLabel, { n: i + 1 })} aria-invalid={r === bad} data-testid={`weighted-score-${i}`} />
                  <span className="text-muted pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-sm">%</span>
                </div>
              </td>
              <td className="py-1">
                <RemoveButton label={format(ui.removeItem, { n: i + 1 })} onClick={() => remove(r.key)} disabled={rows.length === 1} />
              </td>
            </tr>
          )}
        </RowsTable>
        <p className="text-muted text-xs" data-testid="weighted-total">
          {format(ui.weightTotal, { total: shown(totalWeight) })}
        </p>
        {bad && (
          <p role="alert" className="text-danger text-sm" data-testid="weighted-error">
            {format(ui.badRow, { n: rows.indexOf(bad) + 1 })}
          </p>
        )}
      </div>
      <Result label={ui.result} value={result ? `${shown(result.average)}%` : "—"} testId="weighted-result">
        {result && (
          <p className="text-muted text-sm" data-testid="weighted-details">
            {result.remaining > 0 ? format(ui.partial, { weight: shown(result.weight), earned: shown(result.earned), remaining: shown(result.remaining) }) : format(ui.complete, { earned: shown(result.earned) })}
          </p>
        )}
      </Result>
    </div>
  );
}

/* ------------------------------ Final exam ------------------------------ */

export function FinalGradeTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as Messages["tools"]["required-final-exam-score-calculator"]).ui;
  const { locale } = useI18n();
  const [v, setV] = useState({ current: "75", weight: "40", target: "80" });
  const ids = { current: useId(), weight: useId(), target: useId() };
  useTouched(slug, v);
  const n = (s: string) => (s.trim() === "" ? NaN : parseNumber(s, locale));
  const problems = {
    current: n(v.current) >= 0 && n(v.current) <= 200 ? null : ui.badPercent,
    weight: n(v.weight) > 0 && n(v.weight) <= 100 ? null : ui.badWeight,
    target: n(v.target) >= 0 && n(v.target) <= 200 ? null : ui.badPercent,
  };
  const r = Object.values(problems).every((p) => p === null) ? requiredFinal(n(v.current), n(v.weight), n(v.target)) : null;
  const shown = (x: number) => formatNumber(round2(x), locale);
  const verdict = !r ? null : r.required > 100 ? ui.unreachable : r.required <= 0 ? ui.secured : null;

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
        {(["current", "weight", "target"] as const).map((k) => (
          <div key={k}>
            <label htmlFor={ids[k]} className="text-sm font-semibold">
              {ui.fields[k]}
            </label>
            <div className="relative mt-1">
              <input
                id={ids[k]}
                className="input w-full pr-8 font-mono"
                inputMode="decimal"
                value={v[k]}
                onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value.slice(0, 8) }))}
                aria-invalid={!!problems[k]}
                aria-describedby={problems[k] ? `${ids[k]}-error` : undefined}
                data-testid={`final-${k}`}
              />
              <span className="text-muted pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">%</span>
            </div>
            {problems[k] && (
              <p id={`${ids[k]}-error`} className="text-danger mt-1 text-sm">
                {problems[k]}
              </p>
            )}
          </div>
        ))}
        <p className="text-muted text-xs sm:col-span-3">{ui.hint}</p>
      </div>
      <Result label={ui.result} value={r ? `${shown(Math.max(0, r.required))}%` : "—"} testId="final-result">
        {r && (
          <>
            {verdict && (
              <p className="font-semibold" data-testid="final-verdict">
                {verdict}
              </p>
            )}
            <p className="text-muted text-sm" data-testid="final-range">
              {format(ui.range, { worst: shown(r.worst), best: shown(r.best) })}
            </p>
          </>
        )}
      </Result>
    </div>
  );
}
