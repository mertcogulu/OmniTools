"use client";

/** Placeholder image generator: size, colours, text; PNG, JPG, WebP or SVG. Made on the device. */
import { CircleAlert, Download } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { clampSize, drawPlaceholder, PLACEHOLDER_MAX, placeholderSvg, type PlaceholderOptions } from "./placeholder";

type Format = "png" | "jpg" | "webp" | "svg";
const MIME: Record<Exclude<Format, "svg">, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };
const PRESETS: [number, number][] = [
  [1200, 630],
  [1920, 1080],
  [1080, 1080],
  [800, 600],
  [300, 250],
  [728, 90],
  [150, 150],
];

export function PlaceholderImageTool({ slug, messages }: ToolUiProps<NoInputSpec>) {
  const ui = (messages as Messages["tools"]["placeholder-image-generator"]).ui;
  const { common } = useI18n();
  const [width, setWidth] = useState("800");
  const [height, setHeight] = useState("600");
  const [background, setBackground] = useState("#cbd5e1");
  const [foreground, setForeground] = useState("#334155");
  const [text, setText] = useState("");
  const [fmt, setFmt] = useState<Format>("png");
  const [file, setFile] = useState<{ url: string; name: string; fallback: boolean } | null>(null);
  const ids = { w: useId(), h: useId(), text: useId(), fmt: useId(), preset: useId() };

  const w = Number(width);
  const h = Number(height);
  const valid = Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w <= PLACEHOLDER_MAX && h <= PLACEHOLDER_MAX;
  const opts = useMemo((): PlaceholderOptions | null => (valid ? { width: w, height: h, background, foreground, text } : null), [valid, w, h, background, foreground, text]);
  const svg = useMemo(() => (opts ? placeholderSvg(opts) : null), [opts]);
  const svgUrl = useMemo(() => (svg ? URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })) : null), [svg]);
  useEffect(() => {
    if (!svgUrl) return;
    return () => URL.revokeObjectURL(svgUrl);
  }, [svgUrl]);

  const base = opts ? `${ui.fileName}-${opts.width}x${opts.height}` : "";
  useEffect(() => {
    if (!opts || fmt === "svg") return;
    let url: string | null = null;
    let cancelled = false;
    const canvas = document.createElement("canvas");
    canvas.width = opts.width;
    canvas.height = opts.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawPlaceholder(ctx, opts);
    canvas.toBlob(
      (blob) => {
        if (cancelled || !blob) return;
        url = URL.createObjectURL(blob);
        // Browsers that can't write WebP hand back a PNG; name it for what it is.
        const fallback = blob.type !== MIME[fmt];
        setFile({ url, name: `${base}.${fallback ? "png" : fmt}`, fallback });
      },
      MIME[fmt],
      0.92,
    );
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setFile(null);
    };
  }, [opts, fmt, base]);

  useEffect(() => {
    if (opts) recordRecent(slug);
  }, [opts, slug]);

  const download = fmt === "svg" ? (svgUrl ? { url: svgUrl, name: `${base}.svg`, fallback: false } : null) : file;
  const preset = PRESETS.findIndex(([pw, ph]) => pw === w && ph === h);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <label htmlFor={ids.preset} className="text-sm font-medium">
            {ui.preset}
          </label>
          <select
            id={ids.preset}
            className="input mt-1"
            value={preset}
            onChange={(e) => {
              const p = PRESETS[Number(e.target.value)];
              if (p) {
                setWidth(String(p[0]));
                setHeight(String(p[1]));
              }
            }}
          >
            <option value={-1}>{ui.custom}</option>
            {PRESETS.map(([pw, ph], i) => (
              <option key={i} value={i}>
                {pw} × {ph} — {ui.presets[`${pw}x${ph}` as keyof typeof ui.presets]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <NumberField id={ids.w} label={ui.width} value={width} onChange={setWidth} testId="placeholder-width" />
          <NumberField id={ids.h} label={ui.height} value={height} onChange={setHeight} testId="placeholder-height" />
        </div>
        {!valid && (
          <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="placeholder-error">
            <CircleAlert size={16} aria-hidden="true" /> {format(ui.sizeError, { max: PLACEHOLDER_MAX })}
          </p>
        )}
        <div>
          <label htmlFor={ids.text} className="text-sm font-medium">
            {ui.text}
          </label>
          <textarea id={ids.text} className="input mt-1 min-h-16 w-full py-2" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} placeholder={valid ? `${w} × ${h}` : ""} data-testid="placeholder-text" />
          <p className="text-muted mt-1 text-xs">{ui.textHint}</p>
        </div>
        <div className="flex flex-wrap gap-4">
          <ColourField label={ui.background} value={background} onChange={setBackground} />
          <ColourField label={ui.foreground} value={foreground} onChange={setForeground} />
        </div>
        <div>
          <label htmlFor={ids.fmt} className="text-sm font-medium">
            {ui.format}
          </label>
          <select id={ids.fmt} className="input mt-1" value={fmt} onChange={(e) => setFmt(e.target.value as Format)} data-testid="placeholder-format">
            <option value="png">PNG</option>
            <option value="jpg">JPG</option>
            <option value="webp">WebP</option>
            <option value="svg">SVG</option>
          </select>
        </div>
      </div>

      <div className="card flex min-w-0 flex-col items-center gap-4 p-4 sm:p-5 lg:sticky lg:top-20 lg:self-start">
        <h2 className="self-start text-sm font-semibold">{common.qr.preview}</h2>
        {svgUrl && opts ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob: preview of our own SVG
          <img src={svgUrl} alt={format(ui.previewAlt, { width: opts.width, height: opts.height })} className="border-border h-auto max-h-[28rem] max-w-full rounded-md border object-contain" style={{ aspectRatio: `${opts.width} / ${opts.height}` }} data-testid="placeholder-preview" />
        ) : (
          <div className="bg-surface-2 h-40 w-full rounded-lg" />
        )}
        {download?.fallback && (
          <p role="status" className="text-muted text-sm">
            {ui.webpFallback}
          </p>
        )}
        {download ? (
          <>
            <a href={download.url} download={download.name} className="btn btn-primary" aria-label={format(ui.download, { name: download.name })} data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {ui.downloadDisabled}
            </a>
            <p className="text-muted -mt-2 max-w-full text-xs break-all" data-testid="placeholder-filename">
              {download.name}
            </p>
          </>
        ) : (
          <button type="button" className="btn btn-primary" disabled>
            <Download size={18} aria-hidden="true" /> {ui.downloadDisabled}
          </button>
        )}
      </div>
    </div>
  );
}

function NumberField({ id, label, value, onChange, testId }: { id: string; label: string; value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        max={PLACEHOLDER_MAX}
        className="input mt-1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => value !== "" && onChange(String(clampSize(Number(value))))}
        data-testid={testId}
      />
    </div>
  );
}

function ColourField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <input id={id} type="color" value={value} onChange={(e) => onChange(e.target.value)} className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent" />
      <label htmlFor={id} className="text-sm">
        {label} <span className="text-muted font-mono text-xs">{value}</span>
      </label>
    </div>
  );
}
