"use client";

/** Add an image watermark (logo, stamp) to a PDF: position or repeat, size, angle, opacity and pages; a preview of the result. */
import { CircleAlert, ImagePlus } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { ToolError } from "@/lib/validation/errors";
import { MAX_INPUT_PIXELS } from "@/tools/image/shared/geometry";
import { parsePageRanges, rangesToPages } from "@/tools/pdf/page-ops/ranges";
import type { ToolUiProps } from "@/tools/types";
import { ANCHORS, DEFAULT_IMAGE_WATERMARK, type ImageWatermarkOptions } from "./image-watermark";
import { MAX_WATERMARK_IMAGE_BYTES, prepareWatermarkImage, WATERMARK_IMAGE_FORMATS, WATERMARK_IMAGE_KINDS, type PreparedImage } from "./prepare-image";
import { StampInput, StampResult, StampRunButton, useStampJob } from "./StampFrame";

const CHECKER = "bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px]";
const ANGLES = [0, 45, -45, 90] as const;
const MARGINS: [string, number][] = [
  ["small", 18],
  ["medium", 28],
  ["large", 48],
];

type Logo = PreparedImage & { name: string; url: string };

export function ImageWatermarkTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["add-pdf-image-watermark"]).ui;
  const { common, locale } = useI18n();
  const [o, setO] = useState<Omit<ImageWatermarkOptions, "pages">>(DEFAULT_IMAGE_WATERMARK);
  const [logo, setLogo] = useState<Logo | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [allPages, setAllPages] = useState(true);
  const [rangeText, setRangeText] = useState("1");
  const id = useId();
  const job = useStampJob(slug, input);
  const { pageCount, busy } = job;

  useEffect(() => {
    if (!logo) return;
    return () => URL.revokeObjectURL(logo.url);
  }, [logo]);

  async function chooseLogo(file: File | undefined) {
    if (!file) return;
    setLogoError(null);
    try {
      const img = await prepareWatermarkImage(file);
      setLogo({ ...img, name: file.name, url: URL.createObjectURL(new Blob([img.bytes as BlobPart], { type: img.kind === "png" ? "image/png" : "image/jpeg" })) });
    } catch (err) {
      const code = ToolError.from(err).code;
      setLogoError(format(common.errors[code], { formats: WATERMARK_IMAGE_FORMATS, size: formatBytes(MAX_WATERMARK_IMAGE_BYTES, locale), pixels: Math.floor(MAX_INPUT_PIXELS / 1_000_000), max: 1, min: 1 }));
    }
  }

  const parsed = allPages ? null : parsePageRanges(rangeText, pageCount);
  const rangeError = parsed && !parsed.ok ? format(common.pageTool.rangeErrors[parsed.error], { token: parsed.token ?? "", max: pageCount }) : null;
  const pages = parsed?.ok ? rangesToPages(parsed.ranges) : null;
  const single = o.layout === "single";

  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.markedSummary, { count: d.count, total })} previewAlt={(page) => format(ui.previewAlt, { page })} changeSettings={ui.changeSettings} previewTestId="watermark-preview" />;
  }

  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="watermark" />
      {pageCount > 0 && (
        <fieldset disabled={busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div className="space-y-2 sm:col-span-2">
            <p className="text-sm font-semibold">{ui.image}</p>
            <div className="flex flex-wrap items-center gap-3">
              {logo && (
                <div className={`flex size-16 shrink-0 items-center justify-center overflow-hidden rounded ${CHECKER}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- local blob: the chosen watermark image */}
                  <img src={logo.url} alt="" className="max-h-16 max-w-16 object-contain" data-testid="watermark-image-thumb" />
                </div>
              )}
              <label htmlFor={`${id}-img`} className="btn btn-secondary cursor-pointer has-[:focus-visible]:ring-2">
                <ImagePlus size={18} aria-hidden="true" /> {logo ? ui.changeImage : ui.chooseImage}
                <input
                  id={`${id}-img`}
                  type="file"
                  accept={WATERMARK_IMAGE_KINDS.map((k) => `image/${k}`).join(",")}
                  className="sr-only"
                  data-testid="watermark-image-input"
                  onChange={(e) => {
                    void chooseLogo(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {logo && (
                <p className="text-muted min-w-0 text-xs" data-testid="watermark-image-info">
                  <span className="block truncate">{logo.name}</span>
                  {logo.width} × {logo.height} px{logo.converted ? ` · ${ui.converted}` : ""}
                </p>
              )}
            </div>
            <p className="text-muted text-xs">{format(ui.imageHint, { formats: WATERMARK_IMAGE_FORMATS })}</p>
            {logoError && (
              <p role="alert" className="text-danger flex items-start gap-2 text-sm" data-testid="watermark-image-error">
                <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> {logoError}
              </p>
            )}
          </div>

          <div className="space-y-4">
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{ui.layout}</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(["single", "tile"] as const).map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-layout`} checked={o.layout === l} onChange={() => setO({ ...o, layout: l })} className="accent-[var(--color-accent)] size-4" />
                    {ui.layouts[l]}
                  </label>
                ))}
              </div>
            </fieldset>
            {single && (
              <div>
                <p id={`${id}-pos`} className="mb-2 text-sm font-semibold">
                  {ui.position}
                </p>
                <div role="radiogroup" aria-labelledby={`${id}-pos`} className="border-border grid aspect-[3/4] w-32 grid-cols-3 grid-rows-3 gap-1 rounded-lg border p-2">
                  {ANCHORS.map((a) => {
                    const checked = o.anchor === a;
                    return (
                      <label key={a} className={`has-[:focus-visible]:ring-accent relative cursor-pointer rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-offset-2 ${checked ? "bg-accent" : "bg-surface-2 hover:bg-surface-3"}`}>
                        <input type="radio" name={`${id}-anchor`} className="sr-only" checked={checked} onChange={() => setO({ ...o, anchor: a })} aria-label={ui.anchors[a]} />
                      </label>
                    );
                  })}
                </div>
                <p className="text-muted mt-1.5 text-xs" data-testid="watermark-position">
                  {ui.anchors[o.anchor]}
                </p>
              </div>
            )}
            {single && o.anchor !== "center" && (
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
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label htmlFor={`${id}-scale`} className="text-sm font-semibold">
                {ui.size} <span className="text-muted font-normal tabular-nums">{Math.round(o.scale * 100)}%</span>
              </label>
              <input id={`${id}-scale`} type="range" min={5} max={100} step={5} value={Math.round(o.scale * 100)} onChange={(e) => setO({ ...o, scale: Number(e.target.value) / 100 })} aria-describedby={`${id}-scalehint`} className="accent-[var(--color-accent)] mt-2 w-full" data-testid="watermark-scale" />
              <p id={`${id}-scalehint`} className="text-muted text-xs">
                {ui.sizeHint}
              </p>
            </div>
            <div>
              <label htmlFor={`${id}-angle`} className="text-sm font-semibold">
                {ui.angle}
              </label>
              <select id={`${id}-angle`} className="input mt-1" value={o.angle} onChange={(e) => setO({ ...o, angle: Number(e.target.value) })} data-testid="watermark-angle">
                {ANGLES.map((a) => (
                  <option key={a} value={a}>
                    {ui.angles[String(a) as "0" | "45" | "-45" | "90"]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`${id}-opacity`} className="text-sm font-semibold">
                {ui.opacity} <span className="text-muted font-normal tabular-nums">{Math.round(o.opacity * 100)}%</span>
              </label>
              <input id={`${id}-opacity`} type="range" min={10} max={100} step={5} value={Math.round(o.opacity * 100)} onChange={(e) => setO({ ...o, opacity: Number(e.target.value) / 100 })} className="accent-[var(--color-accent)] mt-2 w-full" data-testid="watermark-opacity" />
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

          <div className="space-y-2 sm:col-span-2">
            {!logo && <p className="text-muted text-sm">{ui.needImage}</p>}
            <StampRunButton
              job={job}
              label={ui.run}
              disabled={!logo || !!rangeError}
              testId="watermark-run"
              onClick={() => logo && void job.run("imageWatermark", { image: { buffer: logo.bytes.slice().buffer as ArrayBuffer, kind: logo.kind }, options: { ...o, pages } }, ui.suffix, (pages?.[0] ?? 0) + 1, (r) => r.marked)}
            />
          </div>
        </fieldset>
      )}
    </div>
  );
}
