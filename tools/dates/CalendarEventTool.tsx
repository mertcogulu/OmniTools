"use client";

/** Calendar event generator: builds an .ics file that Google Calendar, Apple Calendar and Outlook can import. */
import { Download } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { buildIcs, validateEvent, type IcsEvent, type Repeat } from "./ics";

type Ui = Record<string, string> & { repeats?: Record<string, string>; errors?: Record<string, string>; reminders?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Local date and time from the form → the instant it names in this device's time zone. */
function localInstant(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return y && m && d && h !== undefined && mi !== undefined && !Number.isNaN(h) && !Number.isNaN(mi) ? new Date(y, m - 1, d, h, mi) : new Date(NaN);
}
const REMINDERS = ["-1", "0", "5", "10", "15", "30", "60", "1440"];

function Field({ label, value, onChange, testId, type = "text", className = "" }: { label: string; value: string; onChange: (v: string) => void; testId: string; type?: string; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type={type} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value.slice(0, 1000))} data-testid={testId} />
    </div>
  );
}

export function CalendarEventTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const [init] = useState(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0);
    return { date: isoDate(start), uid: typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${now.getTime()}-${Math.random().toString(16).slice(2)}`, stamp: now };
  });
  const [f, setF] = useState({ title: ui.sampleTitle!, location: "", description: "", url: "", startDate: init.date, startTime: "10:00", endDate: init.date, endTime: "11:00", allDay: false });
  const [repeat, setRepeat] = useState<Repeat>("none");
  const [interval, setInterval] = useState("1");
  const [ends, setEnds] = useState<"never" | "count" | "until">("never");
  const [count, setCount] = useState("10");
  const [until, setUntil] = useState("");
  const [alarm, setAlarm] = useState("15");
  const touched = useRef(false);
  const url = useRef<string | null>(null);
  const ids = { repeat: useId(), ends: useId(), alarm: useId(), desc: useId(), interval: useId(), count: useId() };
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const set = (k: keyof typeof f) => (v: string | boolean) => {
    if (!touched.current) {
      touched.current = true;
      recordRecent(slug);
    }
    setF((x) => {
      const next = { ...x, [k]: v };
      // Moving the start date carries the end date along.
      if (k === "startDate" && x.endDate === x.startDate) next.endDate = v as string;
      return next;
    });
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ev: IcsEvent = {
    uid: init.uid,
    title: f.title,
    description: f.description,
    location: f.location,
    url: f.url,
    allDay: f.allDay,
    start: localInstant(f.startDate, f.startTime),
    end: localInstant(f.endDate, f.endTime),
    startDate: f.startDate,
    endDate: f.endDate,
    repeat,
    interval: Math.max(1, Math.min(999, parseInt(interval, 10) || 1)),
    count: ends === "count" ? Math.max(1, Math.min(9999, parseInt(count, 10) || 1)) : 0,
    until: ends === "until" ? until : "",
    alarmMinutes: Number(alarm),
    stamp: init.stamp,
  };
  const error = validateEvent(ev) ?? (ends === "until" && repeat !== "none" && !until ? "bad_date" : null);
  const ics = error ? "" : buildIcs(ev);

  function download() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url.current;
    a.download = sanitizeFileName(f.title, ".ics", "event");
    a.click();
  }

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <Field label={ui.title!} value={f.title} onChange={set("title")} testId="ev-title" className="sm:col-span-2" />
        <label className="flex min-h-10 items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={f.allDay} onChange={(e) => set("allDay")(e.target.checked)} data-testid="ev-allday" />
          {ui.allDay}
        </label>
        <div className="grid grid-cols-2 gap-3">
          <Field label={ui.startDate!} value={f.startDate} onChange={set("startDate")} testId="ev-start-date" type="date" />
          {!f.allDay && <Field label={ui.startTime!} value={f.startTime} onChange={set("startTime")} testId="ev-start-time" type="time" />}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={ui.endDate!} value={f.endDate} onChange={set("endDate")} testId="ev-end-date" type="date" />
          {!f.allDay && <Field label={ui.endTime!} value={f.endTime} onChange={set("endTime")} testId="ev-end-time" type="time" />}
        </div>
        {!f.allDay && <p className="text-muted text-xs sm:col-span-2">{format(ui.timezone!, { tz })}</p>}
        <Field label={ui.location!} value={f.location} onChange={set("location")} testId="ev-location" />
        <Field label={ui.link!} value={f.url} onChange={set("url")} testId="ev-url" type="url" />
        <div className="sm:col-span-2">
          <label htmlFor={ids.desc} className="block text-sm font-semibold">
            {ui.description}
          </label>
          <textarea id={ids.desc} className="input mt-1 min-h-20 w-full py-2" value={f.description} onChange={(e) => set("description")(e.target.value.slice(0, 5000))} data-testid="ev-description" />
        </div>
        <div className="flex flex-wrap items-end gap-3 sm:col-span-2">
          <div>
            <label htmlFor={ids.repeat} className="block text-sm font-semibold">
              {ui.repeat}
            </label>
            <select id={ids.repeat} className="input mt-1" value={repeat} onChange={(e) => setRepeat(e.target.value as Repeat)} data-testid="ev-repeat">
              {(["none", "daily", "weekly", "monthly", "yearly"] as const).map((r) => (
                <option key={r} value={r}>
                  {ui.repeats![r]}
                </option>
              ))}
            </select>
          </div>
          {repeat !== "none" && (
            <>
              <div>
                <label htmlFor={ids.interval} className="block text-sm font-semibold">
                  {ui.every}
                </label>
                <input id={ids.interval} className="input mt-1 w-20 font-mono" inputMode="numeric" value={interval} onChange={(e) => setInterval(e.target.value.slice(0, 3))} data-testid="ev-interval" />
              </div>
              <div>
                <label htmlFor={ids.ends} className="block text-sm font-semibold">
                  {ui.ends}
                </label>
                <select id={ids.ends} className="input mt-1" value={ends} onChange={(e) => setEnds(e.target.value as typeof ends)} data-testid="ev-ends">
                  <option value="never">{ui.never}</option>
                  <option value="count">{ui.afterCount}</option>
                  <option value="until">{ui.onDate}</option>
                </select>
              </div>
              {ends === "count" && (
                <div>
                  <label htmlFor={ids.count} className="block text-sm font-semibold">
                    {ui.occurrences}
                  </label>
                  <input id={ids.count} className="input mt-1 w-24 font-mono" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.slice(0, 4))} data-testid="ev-count" />
                </div>
              )}
              {ends === "until" && <Field label={ui.lastDay!} value={until} onChange={setUntil} testId="ev-until" type="date" />}
            </>
          )}
          <div>
            <label htmlFor={ids.alarm} className="block text-sm font-semibold">
              {ui.reminder}
            </label>
            <select id={ids.alarm} className="input mt-1" value={alarm} onChange={(e) => setAlarm(e.target.value)} data-testid="ev-alarm">
              {REMINDERS.map((r) => (
                <option key={r} value={r}>
                  {ui.reminders![r]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        {error ? (
          <p className="text-danger font-semibold" data-testid="ev-error">
            {ui.errors![error]}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">{ui.fileTitle}</h2>
              <span className="ml-auto flex items-center gap-1">
                <CopyButton text={ics} />
                <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={download} data-testid="download-link">
                  <Download size={16} aria-hidden="true" /> {ui.download}
                </button>
              </span>
            </div>
            <pre className="bg-surface-2 max-h-72 overflow-auto rounded-lg p-3 font-mono text-xs whitespace-pre-wrap" tabIndex={0} role="region" aria-label={ui.fileTitle} data-testid="ev-ics">
              {ics}
            </pre>
            <p className="text-muted text-xs">{ui.note}</p>
          </>
        )}
      </div>
    </div>
  );
}
