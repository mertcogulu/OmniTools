"use client";

/** Crop PDF pages (margins with a live preview) and Resize PDF pages (new paper size, content scaled to fit). */
import { useEffect, useId, useState } from "react";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import { fitPlan, MIN_SIDE, MM, PAPER_SIZES, type Margins, type PaperSize, type ResizeOptions, type ShownSize } from "./page-geometry";
import { PageScope, StampInput, StampResult, StampRunButton, usePageScope, useStampJob } from "./StampFrame";

const SIDES = ["top", "right", "bottom", "left"] as const;
const mm = (pt: number) => Math.round(pt / MM);

/** Page sizes of the chosen file, read once per file. */
export function useSizes(job: ReturnType<typeof useStampJob>) {
  const [sizes, setSizes] = useState<{ file: File; sizes: ShownSize[] } | null>(null);
  const { file, pageCount, readSizes } = job;
  useEffect(() => {
    if (!file || !pageCount) return;
    let live = true;
    void readSizes(file)
      .then((s) => live && setSizes({ file, sizes: s }))
      .catch(() => live && setSizes(null));
    return () => {
      live = false;
    };
  }, [file, pageCount, readSizes]);
  return sizes && sizes.file === file ? sizes.sizes : null;
}

/** A thumbnail of one page of the chosen file (longer side `size` CSS pixels), for the crop and signature previews. */
export function usePageThumb(file: File | null, index: number, size = 360) {
  const [thumb, setThumb] = useState<{ key: string; url: string } | null>(null);
  const key = file ? `${file.name}:${file.size}:${file.lastModified}:${index}` : "";
  useEffect(() => {
    if (!file) return;
    let doc: PdfJsDocument | null = null;
    let live = true;
    void (async () => {
      try {
        doc = await PdfJsDocument.open(await file.arrayBuffer());
        const t = await doc.render(index, size);
        if (live && t) setThumb({ key, url: t.url });
      } catch {
        if (live) setThumb(null);
      }
    })();
    return () => {
      live = false;
      void doc?.destroy();
    };
  }, [file, index, key, size]);
  return thumb && thumb.key === key ? thumb.url : null;
}

export function CropPdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["crop-pdf-pages"]).ui;
  const job = useStampJob(slug, input);
  const scope = usePageScope(job.pageCount);
  const sizes = useSizes(job);
  const [linked, setLinked] = useState(true);
  const [text, setText] = useState<Record<(typeof SIDES)[number], string>>({ top: "10", right: "10", bottom: "10", left: "10" });
  const id = useId();

  const values = Object.fromEntries(SIDES.map((s) => [s, Number(text[s].replace(",", "."))])) as Record<(typeof SIDES)[number], number>;
  const badValue = SIDES.find((s) => text[s].trim() === "" || !Number.isFinite(values[s]) || values[s] < 0 || values[s] > 2000);
  const margins: Margins = { top: values.top * MM, right: values.right * MM, bottom: values.bottom * MM, left: values.left * MM };
  const previewIndex = scope.list[0] ?? 0;
  const thumb = usePageThumb(job.file, previewIndex);
  const tooSmall = !badValue && sizes ? scope.list.find((i) => sizes[i] && (sizes[i]!.width - margins.left - margins.right < MIN_SIDE || sizes[i]!.height - margins.top - margins.bottom < MIN_SIDE)) : undefined;
  const shown = sizes?.[previewIndex];
  const error = badValue ? ui.badMargin : tooSmall !== undefined ? format(ui.tooSmall, { page: tooSmall + 1 }) : null;

  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.croppedSummary, { count: d.count, total })} previewAlt={(page) => format(ui.previewAlt, { page })} changeSettings={ui.changeSettings} previewTestId="geometry-preview" />;
  }

  function setSide(side: (typeof SIDES)[number], v: string) {
    setText(linked ? { top: v, right: v, bottom: v, left: v } : { ...text, [side]: v });
  }

  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="geometry" />
      {job.pageCount > 0 && (
        <fieldset disabled={job.busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div className="flex flex-col items-center gap-2">
            {thumb && shown ? (
              <div className="relative inline-block overflow-hidden rounded" data-testid="crop-preview">
                {/* eslint-disable-next-line @next/next/no-img-element -- local blob: a page of the chosen PDF */}
                <img src={thumb} alt={format(ui.previewAlt, { page: previewIndex + 1 })} className="border-border block max-h-80 w-auto rounded border" />
                {!error && (
                  <div
                    aria-hidden="true"
                    className="border-accent pointer-events-none absolute border-2 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)]"
                    style={{
                      left: `${(margins.left / shown.width) * 100}%`,
                      right: `${(margins.right / shown.width) * 100}%`,
                      top: `${(margins.top / shown.height) * 100}%`,
                      bottom: `${(margins.bottom / shown.height) * 100}%`,
                    }}
                  />
                )}
              </div>
            ) : (
              <div className="bg-surface-2 h-60 w-44 animate-pulse rounded" />
            )}
            {shown && (
              <p className="text-muted text-xs" data-testid="crop-size">
                {format(ui.sizeLine, { page: previewIndex + 1, from: `${mm(shown.width)} × ${mm(shown.height)}`, to: error ? "—" : `${mm(shown.width - margins.left - margins.right)} × ${mm(shown.height - margins.top - margins.bottom)}` })}
              </p>
            )}
          </div>
          <div className="space-y-4">
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{ui.margins}</legend>
              <label className="mb-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={linked} onChange={(e) => {
                    setLinked(e.target.checked);
                    if (e.target.checked) setText({ top: text.top, right: text.top, bottom: text.top, left: text.top });
                  }} className="accent-[var(--color-accent)] size-4" />
                {ui.sameAll}
              </label>
              <div className="grid grid-cols-2 gap-3">
                {SIDES.map((side) => (
                  <div key={side}>
                    <label htmlFor={`${id}-${side}`} className="text-sm">
                      {ui.sides[side]}
                    </label>
                    <div className="mt-1 flex items-center gap-1">
                      <input id={`${id}-${side}`} type="number" inputMode="decimal" min={0} step={1} className="input" value={text[side]} onChange={(e) => setSide(side, e.target.value)} aria-invalid={!!error} data-testid={`crop-${side}`} />
                      <span className="text-muted text-sm">mm</span>
                    </div>
                  </div>
                ))}
              </div>
              {error && (
                <p role="alert" className="text-danger mt-2 text-sm" data-testid="crop-error">
                  {error}
                </p>
              )}
            </fieldset>
            <PageScope scope={scope} labels={{ legend: ui.pages, all: ui.allPages, some: ui.somePages, input: ui.pagesLabel }} prefix="geometry" />
            <p className="text-muted text-xs">{ui.hiddenNote}</p>
          </div>
          <div className="sm:col-span-2">
            <StampRunButton job={job} label={ui.run} disabled={!!error || !!scope.error} testId="geometry-run" onClick={() => void job.run("crop", { options: { margins, pages: scope.pages } }, ui.suffix, previewIndex + 1, (r) => r.changed)} />
          </div>
        </fieldset>
      )}
    </div>
  );
}

const PAPERS: PaperSize[] = ["a4", "letter", "a3", "a5", "legal"];

export function ResizePdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["resize-pdf-pages"]).ui;
  const job = useStampJob(slug, input);
  const scope = usePageScope(job.pageCount);
  const sizes = useSizes(job);
  const [paper, setPaper] = useState<PaperSize | "custom">("a4");
  const [custom, setCustom] = useState({ w: "210", h: "297" });
  const [orientation, setOrientation] = useState<ResizeOptions["orientation"]>("auto");
  const [margin, setMargin] = useState(0);
  const id = useId();

  const cw = Number(custom.w.replace(",", "."));
  const ch = Number(custom.h.replace(",", "."));
  const customBad = paper === "custom" && (!(cw >= 20 && cw <= 5000) || !(ch >= 20 && ch <= 5000));
  const size: [number, number] = paper === "custom" ? [cw * MM, ch * MM] : PAPER_SIZES[paper];
  const firstIndex = scope.list[0] ?? 0;
  const first = sizes?.[firstIndex];
  let plan: ReturnType<typeof fitPlan> | null = null;
  let marginBad = false;
  if (first && !customBad) {
    try {
      plan = fitPlan(first, { size, orientation, margin: margin * MM });
    } catch {
      marginBad = true;
    }
  }
  const error = customBad ? ui.badSize : marginBad ? ui.badMargin : null;

  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.resizedSummary, { count: d.count, total })} previewAlt={(page) => format(ui.previewAlt, { page })} changeSettings={ui.changeSettings} previewTestId="geometry-preview" />;
  }

  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="geometry" />
      {job.pageCount > 0 && (
        <fieldset disabled={job.busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-paper`} className="text-sm font-semibold">
                {ui.paper}
              </label>
              <select id={`${id}-paper`} className="input mt-1" value={paper} onChange={(e) => setPaper(e.target.value as PaperSize | "custom")} data-testid="resize-paper">
                {PAPERS.map((p) => (
                  <option key={p} value={p}>
                    {ui.papers[p]}
                  </option>
                ))}
                <option value="custom">{ui.custom}</option>
              </select>
            </div>
            {paper === "custom" && (
              <div className="grid grid-cols-2 gap-3">
                {(["w", "h"] as const).map((k) => (
                  <div key={k}>
                    <label htmlFor={`${id}-${k}`} className="text-sm">
                      {k === "w" ? ui.width : ui.height}
                    </label>
                    <div className="mt-1 flex items-center gap-1">
                      <input id={`${id}-${k}`} type="number" inputMode="decimal" min={20} max={5000} className="input" value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} data-testid={`resize-${k}`} />
                      <span className="text-muted text-sm">mm</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{ui.orientation}</legend>
              <div className="space-y-1">
                {(["auto", "portrait", "landscape"] as const).map((o) => (
                  <label key={o} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-orient`} checked={orientation === o} onChange={() => setOrientation(o)} className="accent-[var(--color-accent)] size-4" />
                    {ui.orientations[o]}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor={`${id}-margin`} className="text-sm font-semibold">
                {ui.margin}
              </label>
              <select id={`${id}-margin`} className="input mt-1" value={margin} onChange={(e) => setMargin(Number(e.target.value))}>
                {[0, 5, 10, 15, 20].map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? ui.noMargin : `${m} mm`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-4">
            <PageScope scope={scope} labels={{ legend: ui.pages, all: ui.allPages, some: ui.somePages, input: ui.pagesLabel }} prefix="geometry" />
            {first && plan && (
              <p className="bg-surface-2 rounded-xl px-3 py-2 text-sm" data-testid="resize-plan">
                {format(ui.planLine, { page: firstIndex + 1, from: `${mm(first.width)} × ${mm(first.height)}`, to: `${mm(plan.target.width)} × ${mm(plan.target.height)}`, scale: Math.round(plan.scale * 100) })}
              </p>
            )}
            {error && (
              <p role="alert" className="text-danger text-sm" data-testid="resize-error">
                {error}
              </p>
            )}
            <p className="text-muted text-xs">{ui.fitNote}</p>
          </div>
          <div className="sm:col-span-2">
            <StampRunButton job={job} label={ui.run} disabled={!!error || !!scope.error} testId="geometry-run" onClick={() => void job.run("resize", { options: { size, orientation, margin: margin * MM, pages: scope.pages } }, ui.suffix, firstIndex + 1, (r) => r.changed)} />
          </div>
        </fieldset>
      )}
    </div>
  );
}
