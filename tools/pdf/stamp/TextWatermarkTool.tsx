"use client";

/** Add a text watermark to a PDF: text, layout, angle, size, opacity, colour and pages; a preview of the result. */
import { useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { parsePageRanges, rangesToPages } from "@/tools/pdf/page-ops/ranges";
import type { ToolUiProps } from "@/tools/types";
import { winAnsiUnsupported } from "./page-numbers";
import { StampInput, StampResult, StampRunButton, useStampJob } from "./StampFrame";
import { DEFAULT_TEXT_WATERMARK, MAX_WATERMARK_LINES, watermarkLines, type TextWatermarkOptions, type WatermarkFont } from "./text-watermark";

const ANGLES = [45, 0, -45, 90] as const;
const SIZES = [24, 36, 48, 60, 72, 96, 120, 144];
const FONTS: WatermarkFont[] = ["helvetica", "times", "courier"];

export function TextWatermarkTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["add-pdf-text-watermark"]).ui;
  const { common } = useI18n();
  const [o, setO] = useState<Omit<TextWatermarkOptions, "pages">>(DEFAULT_TEXT_WATERMARK);
  const [allPages, setAllPages] = useState(true);
  const [rangeText, setRangeText] = useState("1");
  const id = useId();
  const job = useStampJob(slug, input);
  const { pageCount, busy } = job;

  const lines = watermarkLines(o.text);
  const bad = winAnsiUnsupported(lines.join(""));
  const textError = !lines.length ? null : bad.length ? format(ui.unsupportedChars, { chars: bad.join(" ") }) : null;
  const tooManyLines = o.text.split(/\r?\n/).filter((l) => l.trim()).length > MAX_WATERMARK_LINES;
  const parsed = allPages ? null : parsePageRanges(rangeText, pageCount);
  const rangeError = parsed && !parsed.ok ? format(common.pageTool.rangeErrors[parsed.error], { token: parsed.token ?? "", max: pageCount }) : null;
  const pages = parsed?.ok ? rangesToPages(parsed.ranges) : null;

  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.markedSummary, { count: d.count, total })} previewAlt={(page) => format(ui.previewAlt, { page })} changeSettings={ui.changeSettings} previewTestId="watermark-preview" />;
  }

  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="watermark" />
      {pageCount > 0 && (
        <fieldset disabled={busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div className="space-y-2 sm:col-span-2">
            <label htmlFor={`${id}-text`} className="text-sm font-semibold">
              {ui.text}
            </label>
            <textarea id={`${id}-text`} className="input min-h-20" rows={2} value={o.text} onChange={(e) => setO({ ...o, text: e.target.value })} placeholder={ui.placeholder} aria-describedby={`${id}-texthint`} maxLength={200} data-testid="watermark-text" />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted text-xs">{ui.presetsLabel}</span>
              {ui.presets.map((p) => (
                <button key={p} type="button" className="btn btn-secondary min-h-0 px-3 py-1 text-xs" onClick={() => setO({ ...o, text: p })}>
                  {p}
                </button>
              ))}
            </div>
            <p id={`${id}-texthint`} className="text-muted text-xs">
              {ui.textHint}
            </p>
            {textError && (
              <p role="alert" className="text-danger text-sm" data-testid="watermark-text-error">
                {textError}
              </p>
            )}
            {tooManyLines && <p className="text-muted text-sm">{format(ui.tooManyLines, { max: MAX_WATERMARK_LINES })}</p>}
          </div>

          <div className="space-y-4">
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{ui.layout}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(["center", "tile"] as const).map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-layout`} checked={o.layout === l} onChange={() => setO({ ...o, layout: l })} className="accent-[var(--color-accent)] size-4" />
                    {ui.layouts[l]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor={`${id}-angle`} className="text-sm font-semibold">
                {ui.angle}
              </label>
              <select id={`${id}-angle`} className="input mt-1" value={o.angle} onChange={(e) => setO({ ...o, angle: Number(e.target.value) })} data-testid="watermark-angle">
                {ANGLES.map((a) => (
                  <option key={a} value={a}>
                    {ui.angles[String(a) as "45" | "0" | "-45" | "90"]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-4">
              <div>
                <label htmlFor={`${id}-font`} className="text-sm font-semibold">
                  {ui.font}
                </label>
                <select id={`${id}-font`} className="input mt-1" value={o.font} onChange={(e) => setO({ ...o, font: e.target.value as WatermarkFont })}>
                  {FONTS.map((f) => (
                    <option key={f} value={f}>
                      {ui.fonts[f]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={`${id}-size`} className="text-sm font-semibold">
                  {ui.size}
                </label>
                <select id={`${id}-size`} className="input mt-1" value={o.size ?? "auto"} onChange={(e) => setO({ ...o, size: e.target.value === "auto" ? null : Number(e.target.value) })} data-testid="watermark-size">
                  <option value="auto">{ui.sizeAuto}</option>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} pt
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-opacity`} className="text-sm font-semibold">
                {ui.opacity} <span className="text-muted font-normal tabular-nums">{Math.round(o.opacity * 100)}%</span>
              </label>
              <input id={`${id}-opacity`} type="range" min={10} max={100} step={5} value={Math.round(o.opacity * 100)} onChange={(e) => setO({ ...o, opacity: Number(e.target.value) / 100 })} className="accent-[var(--color-accent)] mt-2 w-full" data-testid="watermark-opacity" />
            </div>
            <div className="flex items-center gap-2">
              <input id={`${id}-color`} type="color" value={o.color} onChange={(e) => setO({ ...o, color: e.target.value })} className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent" />
              <label htmlFor={`${id}-color`} className="text-sm">
                {ui.color} <span className="text-muted font-mono text-xs">{o.color}</span>
              </label>
            </div>
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{ui.pages}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name={`${id}-pages`} checked={allPages} onChange={() => setAllPages(true)} className="accent-[var(--color-accent)] size-4" />
                  {ui.allPages}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" name={`${id}-pages`} checked={!allPages} onChange={() => setAllPages(false)} className="accent-[var(--color-accent)] size-4" data-testid="watermark-some-pages" />
                  {ui.somePages}
                </label>
              </div>
              {!allPages && (
                <>
                  <input className="input mt-2" value={rangeText} onChange={(e) => setRangeText(e.target.value)} aria-label={ui.pagesLabel} aria-describedby={`${id}-pageshint`} aria-invalid={!!rangeError} data-testid="watermark-pages" />
                  <p id={`${id}-pageshint`} className="text-muted mt-1 text-xs">
                    {common.pageTool.pagesHint}
                  </p>
                  {rangeError && (
                    <p role="alert" className="text-danger mt-1 text-sm" data-testid="watermark-pages-error">
                      {rangeError}
                    </p>
                  )}
                </>
              )}
            </fieldset>
          </div>

          <div className="sm:col-span-2">
            <StampRunButton
              job={job}
              label={ui.run}
              disabled={!lines.length || !!textError || !!rangeError}
              testId="watermark-run"
              onClick={() => void job.run("textWatermark", { options: { ...o, pages } }, ui.suffix, (pages?.[0] ?? 0) + 1, (r) => r.marked)}
            />
          </div>
        </fieldset>
      )}
    </div>
  );
}
