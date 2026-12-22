"use client";

/** Age, date difference, add to a date, and business days: plain calendar dates, no time zones. */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import {
  addPeriod,
  addWorkdays,
  age,
  countWorkdays,
  dayNumber,
  diffYMD,
  formatDate,
  parseHolidays,
  parseISODate,
  toISO,
  today,
  weekdayName,
  type Weekend,
  type YMD,
} from "./dates";

type DatesCommon = Messages["common"]["dates"];
type UnitKey = keyof DatesCommon["units"];

function useDatesCommon() {
  const { locale, common } = useI18n();
  const c = common.dates;
  const count = (unit: UnitKey, n: number) => plural(locale, n, c.units[unit]);
  const ymd = (v: { years: number; months: number; days: number }) =>
    [v.years && count("years", v.years), v.months && count("months", v.months), (v.days || (!v.years && !v.months)) && count("days", v.days)].filter(Boolean).join(", ");
  return { locale, c, count, ymd };
}

function useRecordOnChange(slug: string, changed: boolean) {
  const done = useRef(false);
  useEffect(() => {
    if (changed && !done.current) {
      done.current = true;
      recordRecent(slug);
    }
  }, [changed, slug]);
}

function DateField({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId: string }) {
  const { c } = useDatesCommon();
  const id = useId();
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input id={id} type="date" min="0001-01-01" max="9999-12-31" className="input min-w-0 flex-1" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
        <button type="button" className="btn btn-secondary min-h-11 shrink-0 px-3 text-sm" onClick={() => onChange(toISO(today()))}>
          {c.today}
        </button>
      </div>
    </div>
  );
}

function ResultCard({ title, main, copy, children, testId }: { title: string; main: string; copy?: string; children?: ReactNode; testId: string }) {
  return (
    <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
      <div>
        <p className="text-muted text-sm">{title}</p>
        <p className="flex items-center gap-1">
          <output className="text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl" data-testid={testId}>
            {main}
          </output>
          {copy !== undefined && <CopyButton text={copy} />}
        </p>
      </div>
      {children}
    </div>
  );
}

function Facts({ rows }: { rows: [string, string, string?][] }) {
  return (
    <dl className="divide-border divide-y border-t text-sm">
      {rows.map(([label, value, testId]) => (
        <div key={label} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
          <dt className="text-muted">{label}</dt>
          <dd className="font-semibold" data-testid={testId}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const Hint = ({ text }: { text: string }) => (
  <p className="card text-muted p-4 text-sm" role="status">
    {text}
  </p>
);

export function AgeTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["age-calculator"]).ui;
  const { locale, c, count, ymd } = useDatesCommon();
  const [birth, setBirth] = useState("");
  const [on, setOn] = useState(() => toISO(today()));
  useRecordOnChange(slug, birth !== "");
  const b = parseISODate(birth);
  const o = parseISODate(on);
  const result = b && o && dayNumber(b) <= dayNumber(o) ? age(b, o) : null;

  return (
    <div className="space-y-4">
      <div className="card flex flex-col gap-4 p-4 sm:flex-row sm:p-5">
        <DateField label={ui.birth} value={birth} onChange={setBirth} testId="date-a" />
        <DateField label={ui.on} value={on} onChange={setOn} testId="date-b" />
      </div>
      {!b || !o ? (
        <Hint text={ui.prompt} />
      ) : !result ? (
        <Hint text={ui.future} />
      ) : (
        <ResultCard title={ui.ageLabel} main={ymd(result)} testId="date-main">
          <Facts
            rows={[
              [ui.inMonths, count("months", result.totalMonths)],
              [ui.inWeeks, count("weeks", result.totalWeeks)],
              [ui.inDays, count("days", result.totalDays), "date-days"],
              [ui.nextBirthday, result.daysToBirthday === 0 ? ui.birthdayToday : format(ui.inN, { n: count("days", result.daysToBirthday) }), "date-birthday"],
              [ui.bornOn, weekdayName(result.bornOn, locale), "date-weekday"],
            ]}
          />
        </ResultCard>
      )}
      <p className="text-muted text-xs">{c.calendarNote}</p>
    </div>
  );
}

export function DateDifferenceTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["date-difference-calculator"]).ui;
  const { locale, c, count, ymd } = useDatesCommon();
  const [a, setA] = useState(() => toISO(today()));
  const [b, setB] = useState(() => toISO(addPeriod(today(), 30, "days")));
  const [inclusive, setInclusive] = useState(false);
  const [changed, setChanged] = useState(false);
  useRecordOnChange(slug, changed);
  const from = parseISODate(a);
  const to = parseISODate(b);
  const result = useMemo(() => {
    if (!from || !to) return null;
    const [lo, hi] = dayNumber(from) <= dayNumber(to) ? [from, to] : [to, from];
    const days = dayNumber(hi) - dayNumber(lo) + (inclusive ? 1 : 0);
    const end = inclusive ? addPeriod(hi, 1, "days") : hi;
    return { days, weeks: Math.floor(days / 7), rest: days % 7, ymd: diffYMD(lo, end), reversed: dayNumber(from) > dayNumber(to), lo, hi };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, b, inclusive]);

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row">
          <DateField
            label={ui.start}
            value={a}
            onChange={(v) => {
              setA(v);
              setChanged(true);
            }}
            testId="date-a"
          />
          <DateField
            label={ui.end}
            value={b}
            onChange={(v) => {
              setB(v);
              setChanged(true);
            }}
            testId="date-b"
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={inclusive} onChange={(e) => setInclusive(e.target.checked)} className="accent-[var(--color-accent)] size-4" data-testid="date-inclusive" />
          {ui.inclusive}
        </label>
      </div>
      {!result ? (
        <Hint text={c.pickDates} />
      ) : (
        <ResultCard title={ui.between} main={count("days", result.days)} copy={String(result.days)} testId="date-main">
          <Facts
            rows={[
              [ui.asYmd, ymd(result.ymd), "date-ymd"],
              [ui.asWeeks, result.rest ? `${count("weeks", result.weeks)}, ${count("days", result.rest)}` : count("weeks", result.weeks), "date-weeks"],
              [ui.from, formatDate(result.lo, locale)],
              [ui.to, formatDate(result.hi, locale)],
            ]}
          />
          {result.reversed && <p className="text-muted text-xs">{ui.swapped}</p>}
        </ResultCard>
      )}
    </div>
  );
}

export function AddToDateTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["add-days-to-date"]).ui;
  const { locale, c } = useDatesCommon();
  const [start, setStart] = useState(() => toISO(today()));
  const [amountText, setAmountText] = useState("30");
  const [unit, setUnit] = useState<"days" | "weeks" | "months" | "years">("days");
  const [direction, setDirection] = useState<"add" | "subtract">("add");
  const amountId = useId();
  const unitId = useId();
  useRecordOnChange(slug, amountText !== "30");
  const s = parseISODate(start);
  const amount = /^\d{1,6}$/.test(amountText.trim()) ? Number(amountText.trim()) : NaN;
  let result: YMD | null = null;
  if (s && Number.isFinite(amount)) {
    const r = addPeriod(s, direction === "add" ? amount : -amount, unit);
    if (r.y >= 1 && r.y <= 9999) result = r;
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <DateField label={ui.start} value={start} onChange={setStart} testId="date-a" />
        <fieldset>
          <legend className="sr-only">{ui.direction}</legend>
          <div className="flex flex-wrap gap-2">
            {(["add", "subtract"] as const).map((d) => (
              <button key={d} type="button" aria-pressed={direction === d} onClick={() => setDirection(d)} className={`btn min-h-9 px-3 text-sm transition-none ${direction === d ? "btn-primary" : "btn-secondary"}`}>
                {ui[d]}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="flex gap-3">
          <div className="w-32">
            <label htmlFor={amountId} className="text-sm font-semibold">
              {ui.amount}
            </label>
            <input id={amountId} type="text" inputMode="numeric" autoComplete="off" className="input mt-1 w-full font-mono" value={amountText} onChange={(e) => setAmountText(e.target.value.slice(0, 7))} data-testid="date-amount" />
          </div>
          <div className="min-w-0 flex-1">
            <label htmlFor={unitId} className="text-sm font-semibold">
              {ui.unit}
            </label>
            <select id={unitId} className="input mt-1 w-full" value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} data-testid="date-unit">
              {(["days", "weeks", "months", "years"] as const).map((u) => (
                <option key={u} value={u}>
                  {c.unitNames[u]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {!Number.isFinite(amount) && amountText.trim() !== "" && <p className="text-danger text-sm">{ui.badAmount}</p>}
      </div>
      {result ? (
        <ResultCard title={ui.result} main={formatDate(result, locale)} copy={toISO(result)} testId="date-main">
          {(unit === "months" || unit === "years") && s && result.d !== s.d && <p className="text-muted text-sm">{ui.clamped}</p>}
        </ResultCard>
      ) : (
        <Hint text={s && Number.isFinite(amount) ? ui.outOfRange : c.pickDates} />
      )}
    </div>
  );
}

export function BusinessDaysTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["business-days-calculator"]).ui;
  const { locale, c, count } = useDatesCommon();
  const [mode, setMode] = useState<"count" | "add">("count");
  const [a, setA] = useState(() => toISO(today()));
  const [b, setB] = useState(() => toISO(addPeriod(today(), 30, "days")));
  const [nText, setNText] = useState("10");
  const [weekend, setWeekend] = useState<Weekend>("sat-sun");
  const [holidaysText, setHolidaysText] = useState("");
  const nId = useId();
  const weekendId = useId();
  const holidaysId = useId();
  const [changed, setChanged] = useState(false);
  useRecordOnChange(slug, changed || nText !== "10" || holidaysText !== "");
  const holidays = useMemo(() => parseHolidays(holidaysText), [holidaysText]);
  const from = parseISODate(a);
  const to = parseISODate(b);
  const n = /^-?\d{1,5}$/.test(nText.trim()) ? Number(nText.trim()) : NaN;

  let main: string | null = null;
  let copy = "";
  let extra: [string, string, string?][] = [];
  if (mode === "count" && from && to) {
    const work = countWorkdays(from, to, weekend, holidays.days);
    const total = Math.abs(dayNumber(to) - dayNumber(from)) + 1;
    main = count("workdays", Math.abs(work));
    copy = String(Math.abs(work));
    extra = [
      [ui.calendarDays, count("days", total), "date-total"],
      [ui.offDays, count("days", total - Math.abs(work)), "date-off"],
    ];
  } else if (mode === "add" && from && Number.isFinite(n)) {
    const r = addWorkdays(from, n, weekend, holidays.days);
    main = formatDate(r, locale);
    copy = toISO(r);
    extra = [[ui.calendarDays, count("days", Math.abs(dayNumber(r) - dayNumber(from))), "date-total"]];
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <fieldset>
          <legend className="sr-only">{ui.modeLabel}</legend>
          <div className="flex flex-wrap gap-2">
            {(["count", "add"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`btn min-h-9 px-3 text-sm transition-none ${mode === m ? "btn-primary" : "btn-secondary"}`}>
                {ui.modes[m]}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-4 sm:flex-row">
          <DateField
            label={ui.start}
            value={a}
            onChange={(v) => {
              setA(v);
              setChanged(true);
            }}
            testId="date-a"
          />
          {mode === "count" ? (
            <DateField
              label={ui.end}
              value={b}
              onChange={(v) => {
                setB(v);
                setChanged(true);
              }}
              testId="date-b"
            />
          ) : (
            <div className="min-w-0 flex-1">
              <label htmlFor={nId} className="text-sm font-semibold">
                {ui.workdaysToAdd}
              </label>
              <input id={nId} type="text" inputMode="numeric" autoComplete="off" className="input mt-1 w-full font-mono" value={nText} onChange={(e) => setNText(e.target.value.slice(0, 6))} data-testid="date-amount" />
            </div>
          )}
        </div>
        <div>
          <label htmlFor={weekendId} className="text-sm font-semibold">
            {ui.weekend}
          </label>
          <select id={weekendId} className="input mt-1 w-full sm:w-auto" value={weekend} onChange={(e) => setWeekend(e.target.value as Weekend)} data-testid="date-weekend">
            {(["sat-sun", "fri-sat", "sun"] as const).map((w) => (
              <option key={w} value={w}>
                {ui.weekends[w]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={holidaysId} className="text-sm font-semibold">
            {ui.holidays}
          </label>
          <textarea id={holidaysId} className="input mt-1 min-h-20 w-full resize-y py-2 font-mono text-sm" value={holidaysText} onChange={(e) => setHolidaysText(e.target.value.slice(0, 20_000))} placeholder="2026-12-25" spellCheck={false} data-testid="date-holidays" />
          <p className="text-muted mt-1 text-xs">{ui.holidaysHint}</p>
          {holidays.bad.length > 0 && <p className="text-danger mt-1 text-sm">{format(ui.badHolidays, { items: holidays.bad.slice(0, 5).join(", ") })}</p>}
        </div>
      </div>
      {main ? (
        <ResultCard title={mode === "count" ? ui.countResult : ui.addResult} main={main} copy={copy} testId="date-main">
          <Facts rows={extra} />
          {mode === "count" && <p className="text-muted text-xs">{ui.inclusiveNote}</p>}
        </ResultCard>
      ) : (
        <Hint text={c.pickDates} />
      )}
    </div>
  );
}
