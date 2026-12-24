"use client";

/**
 * Printable planners: weekly planner, daily checklist, habit tracker, Cornell notes and calendar.
 * Sheets are laid out in millimetres and printed by the browser ("Save as PDF" makes a PDF), so
 * every script the browser can show prints correctly. Nothing leaves the tab.
 */
import { Printer } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import {
  addDays,
  daysInMonth,
  defaultPaper,
  firstDayFor,
  formatDay,
  hourLabels,
  isoWeek,
  lines,
  monthGrid,
  monthTitle,
  PAPER,
  parseEvents,
  parseIso,
  startOfWeek,
  today,
  toIso,
  weekday,
  weekdayNames,
  type Paper,
  type Weekday,
  type Ymd,
} from "./planner";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

/* ---------- sheet and print ---------- */

const MARGIN = 10; // mm
const INK = "#1f2328";
const RULE = "#b8bec6";
const SHADE = "#eef1f4";

interface SheetProps {
  paper: Paper;
  landscape: boolean;
  pages: ReactNode[];
  label: string;
}

/** Page size in mm for the chosen paper and orientation. */
function pageSize(paper: Paper, landscape: boolean) {
  const p = PAPER[paper];
  return landscape ? { w: p.h, h: p.w } : p;
}

function Page({ w, h, children }: { w: number; h: number; children: ReactNode }) {
  return (
    <div
      className="sheet-page overflow-hidden bg-white shadow-md"
      style={{ width: `${w}mm`, height: `${h - 0.4}mm`, padding: `${MARGIN}mm`, color: INK, fontFamily: "system-ui, sans-serif", fontSize: "10pt", lineHeight: 1.25, boxSizing: "border-box" }}
    >
      <div className="flex h-full flex-col">{children}</div>
    </div>
  );
}

/** On-screen preview scaled to fit, plus a print-only copy attached to <body>. */
function Sheet({ paper, landscape, pages, label }: SheetProps) {
  const { w, h } = pageSize(paper, landscape);
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      // 1 mm = 96 / 25.4 CSS pixels.
      const px = (w * 96) / 25.4;
      setZoom(Math.min(1, (e!.contentRect.width - 2) / px));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [w]);
  const rendered = pages.map((p, i) => (
    <Page key={i} w={w} h={h}>
      {p}
    </Page>
  ));
  return (
    <>
      <div ref={box} className="max-h-[80vh] overflow-auto rounded-lg bg-[var(--color-surface-2,#e5e7eb)] p-px" role="region" aria-label={label} tabIndex={0} data-testid="sheet-preview">
        <div className="space-y-3" style={{ zoom }}>
          {rendered}
        </div>
      </div>
      {createPortal(
        <div data-print-root="">
          <style>{`@page { size: ${w}mm ${h}mm; margin: 0; }`}</style>
          {rendered}
        </div>,
        document.body,
      )}
    </>
  );
}

function PrintBar({ ui, pages }: { ui: Ui; pages: number }) {
  return (
    <div className="card space-y-2 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => window.print()} data-testid="print">
          <Printer size={18} aria-hidden="true" /> {ui.print}
        </button>
        <span className="text-muted text-sm" data-testid="page-count">
          {format(ui.pages!, { n: pages })}
        </span>
      </div>
      <p className="text-muted text-xs">{ui.printHint}</p>
    </div>
  );
}

/* ---------- form controls ---------- */

function Labeled({ label, children, className = "" }: { label: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1">{children(id)}</div>
    </div>
  );
}

function Select<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; testId: string }) {
  return (
    <Labeled label={label}>
      {(id) => (
        <select id={id} className="input w-full" value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      )}
    </Labeled>
  );
}

function Text({ label, value, onChange, testId, type = "text", max = 80 }: { label: string; value: string; onChange: (v: string) => void; testId: string; type?: string; max?: number }) {
  return <Labeled label={label}>{(id) => <input id={id} type={type} className="input w-full" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />}</Labeled>;
}

function Count({ label, value, min, max, onChange, testId }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void; testId: string }) {
  return (
    <Labeled label={label}>
      {(id) => <input id={id} type="number" inputMode="numeric" min={min} max={max} className="input w-full" value={value} onChange={(e) => onChange(Math.min(max, Math.max(min, Math.round(Number(e.target.value)) || min)))} data-testid={testId} />}
    </Labeled>
  );
}

function Area({ label, value, onChange, testId, rows = 4, hint }: { label: string; value: string; onChange: (v: string) => void; testId: string; rows?: number; hint?: string }) {
  return (
    <Labeled label={label} className="sm:col-span-2">
      {(id) => (
        <>
          <textarea id={id} rows={rows} className="input w-full resize-y" value={value} onChange={(e) => onChange(e.target.value.slice(0, 20_000))} data-testid={testId} />
          {hint && <p className="text-muted mt-1 text-xs">{hint}</p>}
        </>
      )}
    </Labeled>
  );
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

/** Paper and week-start controls shared by most planners. */
function useCommon(locale: string) {
  const [paper, setPaper] = useState<Paper>(() => defaultPaper(locale));
  const [first, setFirst] = useState<Weekday>(() => firstDayFor(locale));
  return { paper, setPaper, first, setFirst };
}

function PaperSelect({ ui, value, onChange }: { ui: Ui; value: Paper; onChange: (p: Paper) => void }) {
  return (
    <Select
      label={ui.paper!}
      value={value}
      options={[
        ["a4", "A4"],
        ["letter", "Letter"],
      ]}
      onChange={onChange}
      testId="paper"
    />
  );
}

function FirstDaySelect({ ui, value, onChange, locale }: { ui: Ui; value: Weekday; onChange: (d: Weekday) => void; locale: string }) {
  const names = weekdayNames(locale, 0, "long");
  return (
    <Select
      label={ui.firstDay!}
      value={String(value) as "0" | "1"}
      options={[
        ["1", names[1]!],
        ["0", names[0]!],
      ]}
      onChange={(v) => onChange(Number(v) as Weekday)}
      testId="first-day"
    />
  );
}

/** Ruled lines every `gap` mm, drawn as a background so they print with the sheet. */
const ruled = (gap: number): CSSProperties => ({
  backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent calc(${gap}mm - 0.25mm), ${RULE} calc(${gap}mm - 0.25mm), ${RULE} ${gap}mm)`,
  lineHeight: `${gap}mm`,
});

const Title = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => (
  <div className="mb-[4mm] flex items-baseline justify-between gap-[4mm] border-b-2 pb-[2mm]" style={{ borderColor: INK }}>
    <span className="text-[18pt] font-bold">{children}</span>
    {sub && <span className="text-[11pt]">{sub}</span>}
  </div>
);

const isWeekend = (v: Ymd) => weekday(v) === 0 || weekday(v) === 6;
const ymdFromInput = (s: string, fallback: Ymd) => parseIso(s) ?? fallback;

/* ---------- T430 weekly planner ---------- */

export function WeeklyPlannerTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const c = useCommon(locale);
  const [title, setTitle] = useState(ui.defaultTitle!);
  const [start, setStart] = useState(() => toIso(today()));
  const [weeks, setWeeks] = useState(1);
  const [plans, setPlans] = useState<string[]>(() => Array(7).fill(""));
  const touch = () => recordRecent(slug);

  const monday = startOfWeek(ymdFromInput(start, today()), c.first);
  const names = weekdayNames(locale, c.first, "long");
  const pages = Array.from({ length: weeks }, (_, wk) => {
    const s = addDays(monday, wk * 7);
    const e = addDays(s, 6);
    const range = `${formatDay(locale, s, { day: "numeric", month: "short" })} – ${formatDay(locale, e, { day: "numeric", month: "short", year: "numeric" })}`;
    return (
      <>
        <Title sub={range}>{title}</Title>
        <div className="grid flex-1 grid-cols-4 grid-rows-2 gap-[3mm]">
          {Array.from({ length: 8 }, (_, i) => {
            const day = i < 7 ? addDays(s, i) : null;
            const items = day && wk === 0 ? lines(plans[i] ?? "", 12) : [];
            return (
              <div key={i} className="flex min-h-0 flex-col border" style={{ borderColor: INK }}>
                <div className="flex justify-between px-[2mm] py-[1mm] font-semibold" style={{ background: day && isWeekend(day) ? SHADE : undefined }}>
                  <span>{day ? names[i] : ui.notes}</span>
                  {day && <span>{formatDay(locale, day, { day: "numeric", month: "short" })}</span>}
                </div>
                <div className="flex-1 overflow-hidden px-[2mm]" style={ruled(7)}>
                  {items.map((t, k) => (
                    <div key={k} className="truncate">
                      • {t}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  });

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Text label={ui.title!} value={title} onChange={(v) => (touch(), setTitle(v))} testId="wp-title" />
        <Text label={ui.weekOf!} type="date" value={start} onChange={(v) => (touch(), setStart(v))} testId="wp-start" />
        <FirstDaySelect ui={ui} value={c.first} onChange={c.setFirst} locale={locale} />
        <Count label={ui.weeks!} value={weeks} min={1} max={12} onChange={setWeeks} testId="wp-weeks" />
        <PaperSelect ui={ui} value={c.paper} onChange={c.setPaper} />
      </div>
      <details className="card p-3 sm:p-4">
        <summary className="cursor-pointer text-sm font-semibold">{ui.prefill}</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {names.map((n, i) => (
            <Labeled key={i} label={n}>
              {(id) => <textarea id={id} rows={2} className="input w-full" value={plans[i]} onChange={(e) => (touch(), setPlans((p) => p.map((x, k) => (k === i ? e.target.value.slice(0, 1000) : x))))} data-testid={`wp-day-${i}`} />}
            </Labeled>
          ))}
        </div>
      </details>
      <PrintBar ui={ui} pages={pages.length} />
      <Sheet paper={c.paper} landscape pages={pages} label={ui.preview!} />
    </div>
  );
}

/* ---------- T431 daily task checklist ---------- */

export function DailyChecklistTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const c = useCommon(locale);
  const [title, setTitle] = useState(ui.defaultTitle!);
  const [date, setDate] = useState(() => toIso(today()));
  const [days, setDays] = useState(1);
  const [tasks, setTasks] = useState(ui.sampleTasks!);
  const [schedule, setSchedule] = useState(true);
  const [from, setFrom] = useState(7);
  const [to, setTo] = useState(21);
  const [notes, setNotes] = useState(true);
  const touch = () => recordRecent(slug);

  const d0 = ymdFromInput(date, today());
  const list = lines(tasks, 40);
  const hours = schedule ? hourLabels(locale, Math.min(from, to), Math.max(from, to)) : [];
  const ROW = 8; // mm
  const pages = Array.from({ length: days }, (_, k) => {
    const day = addDays(d0, k);
    return (
      <>
        <Title sub={formatDay(locale, day, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>{title}</Title>
        <div className={`grid min-h-0 flex-1 gap-[5mm] ${schedule ? "grid-cols-[3fr_2fr]" : "grid-cols-1"}`}>
          <div className="flex min-h-0 flex-col">
            <div className="mb-[1mm] font-semibold">{ui.tasks}</div>
            <div className="flex-1 overflow-hidden" style={ruled(ROW)}>
              {list.map((t, i) => (
                <div key={i} className="flex items-center gap-[2mm]" style={{ height: `${ROW}mm` }}>
                  <span className="inline-block size-[4mm] shrink-0 border" style={{ borderColor: INK }} />
                  <span className="truncate">{t}</span>
                </div>
              ))}
              {Array.from({ length: 40 }, (_, i) => (
                <div key={`b${i}`} className="flex items-center" style={{ height: `${ROW}mm` }}>
                  <span className="inline-block size-[4mm] border" style={{ borderColor: INK }} />
                </div>
              ))}
            </div>
          </div>
          {schedule && (
            <div className="flex min-h-0 flex-col">
              <div className="mb-[1mm] font-semibold">{ui.schedule}</div>
              <div className="flex flex-1 flex-col border-t" style={{ borderColor: RULE }}>
                {hours.map((h) => (
                  <div key={h} className="flex flex-1 items-start border-b pt-[0.5mm] text-[8pt]" style={{ borderColor: RULE, maxHeight: "14mm" }}>
                    <span className="w-[14mm] shrink-0">{h}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        {notes && (
          <div className="mt-[4mm] h-[38mm] shrink-0 border p-[2mm]" style={{ borderColor: INK }}>
            <div className="font-semibold">{ui.notes}</div>
            <div className="h-[28mm]" style={ruled(7)} />
          </div>
        )}
      </>
    );
  });

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Text label={ui.title!} value={title} onChange={(v) => (touch(), setTitle(v))} testId="dc-title" />
        <Text label={ui.date!} type="date" value={date} onChange={(v) => (touch(), setDate(v))} testId="dc-date" />
        <Count label={ui.days!} value={days} min={1} max={31} onChange={setDays} testId="dc-days" />
        <PaperSelect ui={ui} value={c.paper} onChange={c.setPaper} />
        <Area label={ui.taskList!} value={tasks} onChange={(v) => (touch(), setTasks(v))} testId="dc-tasks" hint={ui.taskHint} rows={5} />
        <div className="sm:col-span-2">
          <Check label={ui.showSchedule!} checked={schedule} onChange={setSchedule} testId="dc-schedule" />
          {schedule && (
            <div className="grid max-w-sm grid-cols-2 gap-3">
              <Count label={ui.fromHour!} value={from} min={0} max={23} onChange={setFrom} testId="dc-from" />
              <Count label={ui.toHour!} value={to} min={0} max={23} onChange={setTo} testId="dc-to" />
            </div>
          )}
          <Check label={ui.showNotes!} checked={notes} onChange={setNotes} testId="dc-notes" />
        </div>
      </div>
      <PrintBar ui={ui} pages={pages.length} />
      <Sheet paper={c.paper} landscape={false} pages={pages} label={ui.preview!} />
    </div>
  );
}

/* ---------- T432 habit tracker ---------- */

export function HabitTrackerTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const c = useCommon(locale);
  const now = today();
  const [month, setMonth] = useState(() => `${now.y}-${String(now.m).padStart(2, "0")}`);
  const [months, setMonths] = useState(1);
  const [habits, setHabits] = useState(ui.sampleHabits!);
  const [blank, setBlank] = useState(3);
  const touch = () => recordRecent(slug);

  const [y0, m0] = /^\d{4}-\d{2}$/.test(month) ? month.split("-").map(Number) : [now.y, now.m];
  const list = lines(habits, 25, 60);
  const rows = [...list, ...Array<string>(Math.min(blank, 25 - list.length)).fill("")];
  const pages = Array.from({ length: months }, (_, k) => {
    const mi = (m0! - 1 + k) % 12;
    const y = y0! + Math.floor((m0! - 1 + k) / 12);
    const m = mi + 1;
    const dim = daysInMonth(y, m);
    const days = Array.from({ length: dim }, (_, i) => ({ y, m, d: i + 1 }));
    const initials = days.map((d) => formatDay(locale, d, { weekday: "narrow" }));
    const rowH = Math.min(12, Math.max(6, 150 / Math.max(rows.length, 1)));
    return (
      <>
        <Title sub={monthTitle(locale, y, m)}>{ui.sheetTitle}</Title>
        <table className="w-full table-fixed border-collapse text-[8pt]" style={{ borderColor: INK }}>
          <colgroup>
            <col style={{ width: "48mm" }} />
            {days.map((d) => (
              <col key={d.d} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="border px-[1mm] text-left text-[9pt]" style={{ borderColor: INK }} rowSpan={2}>
                {ui.habit}
              </th>
              {days.map((d, i) => (
                <th key={d.d} className="border font-normal" style={{ borderColor: INK, background: isWeekend(d) ? SHADE : undefined }}>
                  {initials[i]}
                </th>
              ))}
            </tr>
            <tr>
              {days.map((d) => (
                <th key={d.d} className="border" style={{ borderColor: INK, background: isWeekend(d) ? SHADE : undefined }}>
                  {d.d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((h, r) => (
              <tr key={r} style={{ height: `${rowH}mm` }}>
                <td className="truncate border px-[1mm] text-[9pt]" style={{ borderColor: INK }}>
                  {h}
                </td>
                {days.map((d) => (
                  <td key={d.d} className="border" style={{ borderColor: INK, background: isWeekend(d) ? SHADE : undefined }} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    );
  });

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Text label={ui.month!} type="month" value={month} onChange={(v) => (touch(), setMonth(v))} testId="ht-month" />
        <Count label={ui.months!} value={months} min={1} max={12} onChange={setMonths} testId="ht-months" />
        <Area label={ui.habits!} value={habits} onChange={(v) => (touch(), setHabits(v))} testId="ht-habits" hint={ui.habitHint} rows={5} />
        <Count label={ui.blankRows!} value={blank} min={0} max={20} onChange={setBlank} testId="ht-blank" />
        <PaperSelect ui={ui} value={c.paper} onChange={c.setPaper} />
      </div>
      <PrintBar ui={ui} pages={pages.length} />
      <Sheet paper={c.paper} landscape pages={pages} label={ui.preview!} />
    </div>
  );
}

/* ---------- T441 Cornell notes template ---------- */

export function CornellNotesTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const c = useCommon(locale);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [date, setDate] = useState("");
  const [spacing, setSpacing] = useState<"wide" | "college" | "none">("college");
  const [cue, setCue] = useState<"narrow" | "wide">("narrow");
  const [summary, setSummary] = useState<"short" | "tall">("short");
  const [count, setCount] = useState(1);
  const touch = () => recordRecent(slug);

  const gap = spacing === "wide" ? 8.7 : 7.1;
  const field = (label: string, value: string) => (
    <div className="flex min-w-0 flex-1 items-end gap-[2mm]">
      <span className="shrink-0 font-semibold">{label}:</span>
      <span className="min-w-0 flex-1 truncate border-b" style={{ borderColor: INK }}>
        {value || " "}
      </span>
    </div>
  );
  const dateText = parseIso(date) ? formatDay(locale, parseIso(date)!, { day: "numeric", month: "long", year: "numeric" }) : "";
  const pages = Array.from({ length: count }, () => (
    <>
      <div className="mb-[4mm] flex gap-[5mm]">
        {field(ui.subject!, subject)}
        {field(ui.topic!, topic)}
        <div className="w-[45mm]">{field(ui.date!, dateText)}</div>
      </div>
      <div className="flex min-h-0 flex-1 border" style={{ borderColor: INK }}>
        <div className="flex flex-col border-r" style={{ borderColor: INK, width: cue === "narrow" ? "58mm" : "72mm" }}>
          <div className="px-[2mm] py-[1mm] text-[9pt] font-semibold">{ui.cues}</div>
          <div className="flex-1" style={spacing === "none" ? undefined : ruled(gap)} />
        </div>
        <div className="flex flex-1 flex-col">
          <div className="px-[2mm] py-[1mm] text-[9pt] font-semibold">{ui.notesArea}</div>
          <div className="flex-1" style={spacing === "none" ? undefined : ruled(gap)} />
        </div>
      </div>
      <div className="mt-[3mm] flex shrink-0 flex-col border" style={{ borderColor: INK, height: summary === "short" ? "45mm" : "62mm" }}>
        <div className="px-[2mm] py-[1mm] text-[9pt] font-semibold">{ui.summary}</div>
        <div className="flex-1" style={spacing === "none" ? undefined : ruled(gap)} />
      </div>
    </>
  ));

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Text label={ui.subject!} value={subject} onChange={(v) => (touch(), setSubject(v))} testId="cn-subject" />
        <Text label={ui.topic!} value={topic} onChange={(v) => (touch(), setTopic(v))} testId="cn-topic" />
        <Text label={ui.date!} type="date" value={date} onChange={(v) => (touch(), setDate(v))} testId="cn-date" />
        <Count label={ui.pageCount!} value={count} min={1} max={20} onChange={setCount} testId="cn-pages" />
        <Select
          label={ui.lines!}
          value={spacing}
          options={[
            ["college", ui.lines_college!],
            ["wide", ui.lines_wide!],
            ["none", ui.lines_none!],
          ]}
          onChange={setSpacing}
          testId="cn-lines"
        />
        <Select
          label={ui.cueWidth!}
          value={cue}
          options={[
            ["narrow", ui.cue_narrow!],
            ["wide", ui.cue_wide!],
          ]}
          onChange={setCue}
          testId="cn-cue"
        />
        <Select
          label={ui.summaryHeight!}
          value={summary}
          options={[
            ["short", ui.summary_short!],
            ["tall", ui.summary_tall!],
          ]}
          onChange={setSummary}
          testId="cn-summary"
        />
        <PaperSelect ui={ui} value={c.paper} onChange={c.setPaper} />
      </div>
      <PrintBar ui={ui} pages={pages.length} />
      <Sheet paper={c.paper} landscape={false} pages={pages} label={ui.preview!} />
    </div>
  );
}

/* ---------- T444 printable calendar ---------- */

type CalView = "month" | "months" | "year";

function MonthGrid({ locale, y, m, first, weekNumbers, events, compact }: { locale: string; y: number; m: number; first: Weekday; weekNumbers: boolean; events: Map<string, string[]>; compact: boolean }) {
  const grid = monthGrid(y, m, first);
  const names = weekdayNames(locale, first, compact ? "narrow" : "short");
  const cols = weekNumbers ? "grid-cols-[6mm_repeat(7,1fr)]" : "grid-cols-7";
  return (
    <div className={`grid min-h-0 flex-1 ${cols}`} style={{ gridTemplateRows: `auto repeat(${grid.length}, 1fr)` }}>
      {weekNumbers && <div />}
      {names.map((n, i) => (
        <div key={i} className={`text-center font-semibold ${compact ? "text-[7pt]" : "pb-[1mm] text-[10pt]"}`}>
          {n}
        </div>
      ))}
      {grid.map((row, r) => {
        const anchor = row.find((d) => d && weekday(d) === 1) ?? row.find(Boolean)!;
        return [
          weekNumbers ? (
            <div key={`w${r}`} className={`text-center ${compact ? "text-[6pt]" : "pt-[1mm] text-[8pt]"}`} style={{ color: "#6b7280" }}>
              {isoWeek(anchor)}
            </div>
          ) : null,
          ...row.map((d, i) => {
            const ev = d ? events.get(toIso(d)) : undefined;
            if (compact)
              return (
                <div key={`${r}-${i}`} className="text-center text-[7pt]" style={{ fontWeight: ev ? 700 : 400, textDecoration: ev ? "underline" : undefined, color: d && isWeekend(d) ? "#6b7280" : INK }}>
                  {d?.d ?? ""}
                </div>
              );
            return (
              <div key={`${r}-${i}`} className="-mt-px -ml-px min-h-0 overflow-hidden border p-[1mm]" style={{ borderColor: INK, background: d && isWeekend(d) ? SHADE : undefined }}>
                {d && (
                  <>
                    <div className="text-[11pt] font-semibold">{d.d}</div>
                    {ev?.map((e, k) => (
                      <div key={k} className="truncate text-[7.5pt] leading-tight">
                        {e}
                      </div>
                    ))}
                  </>
                )}
              </div>
            );
          }),
        ];
      })}
    </div>
  );
}

export function PrintableCalendarTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const c = useCommon(locale);
  const now = today();
  const [view, setView] = useState<CalView>("month");
  const [year, setYear] = useState(now.y);
  const [month, setMonth] = useState(now.m);
  const [landscape, setLandscape] = useState(true);
  const [weekNumbers, setWeekNumbers] = useState(false);
  const [eventText, setEventText] = useState("");
  const touch = () => recordRecent(slug);

  const { byDate, bad } = parseEvents(eventText, year);
  const monthPage = (m: number) => (
    <>
      <Title>{monthTitle(locale, year, m)}</Title>
      <MonthGrid locale={locale} y={year} m={m} first={c.first} weekNumbers={weekNumbers} events={byDate} compact={false} />
    </>
  );
  const pages =
    view === "month"
      ? [monthPage(month)]
      : view === "months"
        ? Array.from({ length: 12 }, (_, i) => monthPage(i + 1))
        : [
            <>
              <Title>{year}</Title>
              <div className={`grid flex-1 gap-[5mm] ${landscape ? "grid-cols-4 grid-rows-3" : "grid-cols-3 grid-rows-4"}`}>
                {Array.from({ length: 12 }, (_, i) => (
                  <div key={i} className="flex min-h-0 flex-col">
                    <div className="mb-[1mm] text-[10pt] font-semibold capitalize">{new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, i, 1)))}</div>
                    <MonthGrid locale={locale} y={year} m={i + 1} first={c.first} weekNumbers={weekNumbers} events={byDate} compact />
                  </div>
                ))}
              </div>
            </>,
          ];
  const monthOptions = Array.from({ length: 12 }, (_, i) => [String(i + 1), new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2023, i, 1)))] as [string, string]);

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Select
          label={ui.view!}
          value={view}
          options={[
            ["month", ui.view_month!],
            ["months", ui.view_months!],
            ["year", ui.view_year!],
          ]}
          onChange={(v) => (touch(), setView(v))}
          testId="cal-view"
        />
        <Count label={ui.year!} value={year} min={1900} max={2200} onChange={(n) => (touch(), setYear(n))} testId="cal-year" />
        {view === "month" && <Select label={ui.month!} value={String(month)} options={monthOptions} onChange={(v) => (touch(), setMonth(Number(v)))} testId="cal-month" />}
        <FirstDaySelect ui={ui} value={c.first} onChange={c.setFirst} locale={locale} />
        <Select
          label={ui.orientation!}
          value={landscape ? "landscape" : "portrait"}
          options={[
            ["landscape", ui.landscape!],
            ["portrait", ui.portrait!],
          ]}
          onChange={(v) => setLandscape(v === "landscape")}
          testId="cal-orientation"
        />
        <PaperSelect ui={ui} value={c.paper} onChange={c.setPaper} />
        <div className="sm:col-span-2">
          <Check label={ui.weekNumbers!} checked={weekNumbers} onChange={setWeekNumbers} testId="cal-weeks" />
        </div>
        <Area label={ui.events!} value={eventText} onChange={(v) => (touch(), setEventText(v))} testId="cal-events" hint={ui.eventHint} />
        {bad > 0 && (
          <p className="text-warning text-sm sm:col-span-2" data-testid="cal-bad">
            {format(ui.badEvents!, { n: bad })}
          </p>
        )}
      </div>
      <PrintBar ui={ui} pages={pages.length} />
      <Sheet paper={c.paper} landscape={landscape} pages={pages} label={ui.preview!} />
    </div>
  );
}
