"use client";

/**
 * Barcode generators: EAN-13, UPC-A and Code 128, with a live preview and PNG
 * and SVG downloads. Encoding is our own code; everything runs on the device.
 */
import { CircleAlert, Download } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { BarcodeError, barcodeSvg, drawBarcode, encodeBarcode, layoutBarcode, type Barcode, type BarcodeKind } from "./barcode";
import { colourProblem } from "./qr";

const MODULE_WIDTHS = [1, 2, 3, 4, 5, 6] as const;
const HEIGHTS = [40, 60, 80, 120, 160] as const;

const EXAMPLES: Record<BarcodeKind, string> = { ean13: "590123412345", upca: "03600029145", code128: "TULYRA-2026" };

export function BarcodeTool({ slug, input, messages: toolMessages, kind }: ToolUiProps<TextInputSpec> & { kind: BarcodeKind }) {
  const { common } = useI18n();
  const ui = common.barcode;
  const fileBase = (toolMessages as Messages["tools"]["ean-13-barcode-generator"]).ui.fileName;
  const [value, setValue] = useState("");
  const [moduleWidth, setModuleWidth] = useState<(typeof MODULE_WIDTHS)[number]>(3);
  const [height, setHeight] = useState<(typeof HEIGHTS)[number]>(80);
  const [showText, setShowText] = useState(true);
  const [fg, setFg] = useState("#000000");
  const [bg, setBg] = useState("#ffffff");
  const [pngUrl, setPngUrl] = useState<string | null>(null);
  const inputId = useId();
  const hintId = useId();

  const result = useMemo((): { code: Barcode } | { error: BarcodeError } | null => {
    if (!value.trim()) return null;
    try {
      return { code: encodeBarcode(kind, value) };
    } catch (err) {
      if (err instanceof BarcodeError) return { error: err };
      throw err;
    }
  }, [kind, value]);
  const code = result && "code" in result ? result.code : null;
  const style = useMemo(() => ({ moduleWidth, height: height * (moduleWidth / 2), showText, foreground: fg, background: bg }), [moduleWidth, height, showText, fg, bg]);
  const svg = useMemo(() => (code ? barcodeSvg(code, style) : null), [code, style]);
  const svgUrl = useMemo(() => (svg ? URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })) : null), [svg]);
  useEffect(() => {
    if (!svgUrl) return;
    return () => URL.revokeObjectURL(svgUrl);
  }, [svgUrl]);

  useEffect(() => {
    if (!code) return;
    let url: string | null = null;
    let cancelled = false;
    const l = layoutBarcode(code, style);
    const canvas = document.createElement("canvas");
    canvas.width = l.width;
    canvas.height = l.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawBarcode(ctx, code, style);
    canvas.toBlob((blob) => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setPngUrl(url);
    }, "image/png");
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setPngUrl(null);
    };
  }, [code, style]);

  useEffect(() => {
    if (code) recordRecent(slug);
  }, [code, slug]);

  const problem = colourProblem(fg, bg);
  const error = result && "error" in result ? result.error : null;
  const errorText = error ? format(ui.errors[error.code], { expected: error.detail.expected ?? "", found: error.detail.found ?? "", char: error.detail.char ?? "", lengths: error.detail.lengths ?? "", more: error.detail.more ?? "" }) : null;
  const added = code && kind !== "code128" && code.value.length > value.replace(/[\s-]/g, "").length;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <label htmlFor={inputId} className="text-sm font-medium">
            {ui.inputLabel[kind]}
          </label>
          <input
            id={inputId}
            className="input mt-1 font-mono"
            value={value}
            maxLength={input.maxChars}
            onChange={(e) => setValue(e.target.value)}
            inputMode={kind === "code128" ? "text" : "numeric"}
            autoComplete="off"
            spellCheck={false}
            placeholder={EXAMPLES[kind]}
            aria-describedby={hintId}
            aria-invalid={!!error}
            data-testid="barcode-input"
          />
          <p id={hintId} className="text-muted mt-1.5 text-xs">
            {ui.inputHint[kind]}
          </p>
        </div>
        {errorText && (
          <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="barcode-error">
            <CircleAlert size={16} aria-hidden="true" /> {errorText}
          </p>
        )}
        {added && (
          <p role="status" className="text-sm" data-testid="barcode-check">
            {format(ui.checkAdded, { digit: code.value[code.value.length - 1]! })}
          </p>
        )}

        <div className="border-border grid gap-4 border-t pt-4">
          <Select label={ui.moduleWidth} value={moduleWidth} options={MODULE_WIDTHS.map((w) => [w, `${w} px`])} onChange={(v) => setModuleWidth(v as (typeof MODULE_WIDTHS)[number])} />
          <Select label={ui.height} value={height} options={HEIGHTS.map((h) => [h, ui.heights[String(h) as keyof typeof ui.heights]])} onChange={(v) => setHeight(v as (typeof HEIGHTS)[number])} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showText} onChange={(e) => setShowText(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
            {ui.showText}
          </label>
          <div className="flex flex-wrap gap-4">
            <ColourField label={common.qr.foreground} value={fg} onChange={setFg} />
            <ColourField label={common.qr.background} value={bg} onChange={setBg} />
          </div>
          {problem && (
            <p role="status" className="text-danger flex items-center gap-2 text-sm" data-testid="barcode-colour-warning">
              <CircleAlert size={16} aria-hidden="true" /> {common.qr.colourWarnings[problem]}
            </p>
          )}
        </div>
      </div>

      <div className="card flex flex-col items-center gap-4 p-4 sm:p-5 lg:sticky lg:top-20 lg:self-start">
        <h2 className="self-start text-sm font-semibold">{common.qr.preview}</h2>
        {code && svgUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- local blob: preview of our own SVG
          <img src={svgUrl} alt={format(ui.previewAlt, { value: code.value })} className="h-auto max-h-64 w-full object-contain" data-testid="barcode-preview" />
        ) : (
          <div className="bg-surface-2 text-muted flex h-40 w-full items-center justify-center rounded-lg p-6 text-center text-sm">{ui.empty}</div>
        )}
        {code && (
          <p className="text-muted text-xs" data-testid="barcode-info">
            {format(ui.info, { value: code.value })}
          </p>
        )}
        <div className="flex w-full flex-wrap justify-center gap-2">
          {pngUrl && code ? (
            <a href={pngUrl} download={`${fileBase}-${safeName(code.value)}.png`} className="btn btn-primary" data-testid="download-png">
              <Download size={18} aria-hidden="true" /> PNG
            </a>
          ) : (
            <button type="button" className="btn btn-primary" disabled>
              <Download size={18} aria-hidden="true" /> PNG
            </button>
          )}
          {svgUrl && code ? (
            <a href={svgUrl} download={`${fileBase}-${safeName(code.value)}.svg`} className="btn btn-secondary" data-testid="download-svg">
              <Download size={18} aria-hidden="true" /> SVG
            </a>
          ) : (
            <button type="button" className="btn btn-secondary" disabled>
              <Download size={18} aria-hidden="true" /> SVG
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** File-name friendly version of the encoded value. */
function safeName(v: string): string {
  return v.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "barcode";
}

function Select<T extends number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select id={id} className="input mt-1" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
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

export const Ean13BarcodeTool = (p: ToolUiProps<TextInputSpec>) => <BarcodeTool {...p} kind="ean13" />;
export const UpcABarcodeTool = (p: ToolUiProps<TextInputSpec>) => <BarcodeTool {...p} kind="upca" />;
export const Code128BarcodeTool = (p: ToolUiProps<TextInputSpec>) => <BarcodeTool {...p} kind="code128" />;
