"use client";

/** Add PDF page numbers: position, format, start, size and colour; a preview of the result. */
import { useId, useState } from "react";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import type { ToolUiProps } from "@/tools/types";
import { DEFAULT_PAGE_NUMBERS, pageLabel, winAnsiUnsupported, type HAlign, type PageNumberOptions, type VAlign } from "./page-numbers";
import { StampInput, StampResult, StampRunButton, useStampJob } from "./StampFrame";

const TEMPLATES = ["{n}", "{n} / {total}", "- {n} -", "Page {n} of {total}"] as const;
const POSITIONS: [VAlign, HAlign][] = [
  ["top", "left"],
  ["top", "center"],
  ["top", "right"],
  ["bottom", "left"],
  ["bottom", "center"],
  ["bottom", "right"],
];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 20, 24];
const MARGINS: [string, number][] = [
  ["small", 18],
  ["medium", 28],
  ["large", 48],
];

export function PageNumbersTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["add-pdf-page-numbers"]).ui;
  const [o, setO] = useState<PageNumberOptions>(DEFAULT_PAGE_NUMBERS);
  const [custom, setCustom] = useState(false);
  const id = useId();
  const job = useStampJob(slug, input, (pageCount) => setO((v) => ({ ...v, fromPage: Math.min(v.fromPage, pageCount) })));
  const { pageCount, busy } = job;
  const bad = winAnsiUnsupported(o.template);
  const templateError = !o.template.includes("{n}") ? ui.needsN : bad.length ? format(ui.unsupportedChars, { chars: bad.join(" ") }) : null;
  const total = o.startAt + Math.max(0, pageCount - o.fromPage);
  const example = templateError ? "" : pageLabel(o.template, o.startAt, total);

  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.numberedSummary, { count: d.count, total })} previewAlt={(page) => format(ui.previewAlt, { page })} changeSettings={ui.changeSettings} previewTestId="number-preview" />;
  }

  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="number" />
      {pageCount > 0 && (
        <fieldset disabled={busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div>
            <p id={`${id}-pos`} className="mb-2 text-sm font-semibold">
              {ui.position}
            </p>
            <div role="radiogroup" aria-labelledby={`${id}-pos`} className="border-border grid aspect-[3/4] w-40 grid-cols-3 grid-rows-[auto_1fr_auto] gap-1 rounded-lg border p-2">
              {POSITIONS.map(([v, h], i) => {
                const checked = o.vertical === v && o.horizontal === h;
                return (
                  <label key={`${v}-${h}`} className={`has-[:focus-visible]:ring-accent relative flex cursor-pointer items-center justify-center rounded-md p-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2 ${i >= 3 ? "row-start-3" : ""} ${checked ? "bg-accent text-white" : "bg-surface-2 hover:bg-surface-3"}`}>
                    <input type="radio" name={`${id}-position`} className="sr-only" checked={checked} onChange={() => setO({ ...o, vertical: v, horizontal: h })} aria-label={ui.positions[`${v}-${h}`]} />
                    <span aria-hidden="true" className="pointer-events-none text-xs font-semibold">
                      1
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-muted mt-1.5 text-xs" data-testid="number-position">
              {ui.positions[`${o.vertical}-${o.horizontal}`]}
            </p>
            {o.horizontal !== "center" && (
              <label className="mt-3 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={o.mirror} onChange={(e) => setO({ ...o, mirror: e.target.checked })} className="accent-[var(--color-accent)] size-4" />
                {ui.mirror}
              </label>
            )}
          </div>
          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-tpl`} className="text-sm font-semibold">
                {ui.format}
              </label>
              <select
                id={`${id}-tpl`}
                className="input mt-1"
                value={custom ? "custom" : o.template}
                onChange={(e) => {
                  if (e.target.value === "custom") setCustom(true);
                  else {
                    setCustom(false);
                    setO({ ...o, template: e.target.value });
                  }
                }}
                data-testid="number-format"
              >
                {TEMPLATES.map((t) => (
                  <option key={t} value={t}>
                    {pageLabel(t, 1, 9)}
                  </option>
                ))}
                <option value="custom">{ui.custom}</option>
              </select>
              {custom && (
                <>
                  <input className="input mt-2" value={o.template} onChange={(e) => setO({ ...o, template: e.target.value })} aria-label={ui.customLabel} aria-describedby={`${id}-tplhint`} maxLength={60} data-testid="number-template" />
                  <p id={`${id}-tplhint`} className="text-muted mt-1 text-xs">
                    {ui.customHint}
                  </p>
                </>
              )}
              {templateError ? (
                <p role="alert" className="text-danger mt-1 text-sm" data-testid="number-template-error">
                  {templateError}
                </p>
              ) : (
                <p className="text-muted mt-1 text-xs" data-testid="number-example">
                  {format(ui.example, { text: example })}
                </p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label={ui.fromPage} value={o.fromPage} min={1} max={pageCount} onChange={(v) => setO({ ...o, fromPage: v })} testId="number-from" />
              <NumberInput label={ui.startAt} value={o.startAt} min={0} max={99999} onChange={(v) => setO({ ...o, startAt: v })} testId="number-start" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${id}-size`} className="text-sm font-semibold">
                  {ui.size}
                </label>
                <select id={`${id}-size`} className="input mt-1" value={o.size} onChange={(e) => setO({ ...o, size: Number(e.target.value) })}>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} pt
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-margin`} className="text-sm font-semibold">
                  {ui.margin}
                </label>
                <select id={`${id}-margin`} className="input mt-1" value={o.margin} onChange={(e) => setO({ ...o, margin: Number(e.target.value) })}>
                  {MARGINS.map(([k, m]) => (
                    <option key={k} value={m}>
                      {ui.margins[k as "small" | "medium" | "large"]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input id={`${id}-color`} type="color" value={o.color} onChange={(e) => setO({ ...o, color: e.target.value })} className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent" />
              <label htmlFor={`${id}-color`} className="text-sm">
                {ui.color} <span className="text-muted font-mono text-xs">{o.color}</span>
              </label>
            </div>
          </div>
          <div className="sm:col-span-2">
            <StampRunButton job={job} label={ui.run} disabled={!!templateError} testId="number-run" onClick={() => void job.run("number", { options: o }, ui.suffix, o.fromPage, (r) => r.numbered)} />
          </div>
        </fieldset>
      )}
    </div>
  );
}

function NumberInput({ label, value, min, max, onChange, testId }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; testId: string }) {
  const id = useId();
  const [text, setText] = useState(String(value));
  const [last, setLast] = useState(value);
  // Follow outside changes (a new file can lower the maximum) without fighting the user's typing.
  if (value !== last) {
    setLast(value);
    setText(String(value));
  }
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        className="input mt-1"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== "" && Number.isInteger(n) && n >= min && n <= max) {
            setLast(n);
            onChange(n);
          }
        }}
        onBlur={() => setText(String(value))}
        data-testid={testId}
      />
    </div>
  );
}
