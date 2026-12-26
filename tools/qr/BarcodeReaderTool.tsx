"use client";

/**
 * Barcode reader (own decoder): EAN-13, UPC-A, EAN-8, UPC-E, Code 128, Code 39, ITF and Codabar
 * read from a picture on this device. Every barcode found is listed and marked on the picture.
 */
import { CircleAlert, Info } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import { routes } from "@/lib/i18n/paths";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { gs1CheckDigit } from "./barcode";
import { decodeLinear, upcEToA, type LinearFound } from "./barcode-decode";
import { readPicture, usePastedImage } from "./scan-image";

type Ui = Record<string, string>;

interface Scan {
  name: string;
  url: string;
  width: number;
  height: number;
  found: LinearFound[];
}

/** The name to show and a note on what the number is, where the format says more than its name. */
function describe(f: LinearFound, ui: Ui): { label: string; note: string | null } {
  if (f.format === "code128" && f.gs1) return { label: ui.fmt_gs1128!, note: ui.note_gs1 ?? null };
  if (f.format === "itf" && f.text.length === 14 && gs1CheckDigit(f.text.slice(0, 13)) === Number(f.text[13])) return { label: ui.fmt_itf14!, note: ui.note_itf14! };
  if (f.format === "ean13" && /^97[89]/.test(f.text)) return { label: ui.fmt_ean13!, note: ui.note_isbn! };
  if (f.format === "ean13" && /^977/.test(f.text)) return { label: ui.fmt_ean13!, note: ui.note_issn! };
  if (f.format === "upce") {
    const a = upcEToA(f.text.slice(0, 7));
    return { label: ui.fmt_upce!, note: format(ui.note_upce!, { upca: a + f.text[7] }) };
  }
  return { label: ui[`fmt_${f.format}`]!, note: null };
}

export function BarcodeReaderTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [scan, setScan] = useState<Scan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => void (scan && URL.revokeObjectURL(scan.url)), [scan]);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setScan(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      setBusy(true);
      try {
        const pixels = await readPicture(f);
        if ("error" in pixels) return setError(pixels.error === "too_large" ? common.errors.image_too_large : format(ui.notImage!, { name: f.name || ui.pasted! }));
        const { width, height } = pixels.luma;
        // Let the "reading" note paint before the work starts.
        await new Promise((r) => setTimeout(r, 0));
        setScan({ name: f.name || ui.pasted!, url: URL.createObjectURL(f), width, height, found: decodeLinear(pixels.luma) });
        recordRecent(slug);
      } finally {
        setBusy(false);
      }
    },
    [common.errors.file_too_large, common.errors.image_too_large, input.maxFileBytes, locale, slug, ui],
  );

  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);
  usePastedImage(useCallback((file: File) => void load(file), [load]));

  const stroke = scan ? Math.max(3, Math.min(scan.width, scan.height) / 80) : 3;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint!} compact={!!scan} onFiles={(f) => f[0] && void load(f[0])} />
      {busy && (
        <p className="text-muted text-sm" role="status">
          {ui.reading}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger flex items-start gap-2 text-sm" data-testid="bc-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{error}</span>
        </p>
      )}
      {scan && (
        <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <figure className="card self-start overflow-hidden p-2">
            <div className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL */}
              <img src={scan.url} alt={format(ui.imageAlt!, { name: scan.name })} className="block h-auto w-full" />
              {scan.found.length > 0 && (
                <svg viewBox={`0 0 ${scan.width} ${scan.height}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" data-testid="bc-marks">
                  {scan.found.map((f, i) => (
                    <g key={i}>
                      <line x1={f.from.x} y1={f.from.y} x2={f.to.x} y2={f.to.y} stroke="var(--color-accent, #2563eb)" strokeWidth={stroke} strokeLinecap="round" opacity={0.85} />
                      <circle cx={f.from.x} cy={f.from.y} r={stroke * 2.2} fill="var(--color-accent, #2563eb)" />
                      <text x={f.from.x} y={f.from.y} dy="0.35em" textAnchor="middle" fontSize={stroke * 2.6} fontWeight={700} fill="#fff">
                        {i + 1}
                      </text>
                    </g>
                  ))}
                </svg>
              )}
            </div>
            <figcaption className="text-muted mt-2 truncate text-xs">{scan.name}</figcaption>
          </figure>
          {scan.found.length > 0 ? (
            <div className="space-y-3" data-testid="bc-results">
              <p className="text-sm font-semibold" data-testid="bc-count">
                {format(scan.found.length === 1 ? ui.foundOne! : ui.foundMany!, { count: scan.found.length })}
              </p>
              <ol className="space-y-3">
                {scan.found.map((f, i) => {
                  const { label, note } = describe(f, ui);
                  return (
                    <li key={i} className="card space-y-2 p-3 sm:p-4" data-testid="bc-result">
                      <p className="flex items-center gap-2 text-sm font-semibold">
                        <span className="bg-accent text-on-accent inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs" aria-hidden="true">
                          {i + 1}
                        </span>
                        <span data-testid="bc-format">{label}</span>
                      </p>
                      <div className="flex items-start gap-2">
                        <p className="bg-surface-2 min-w-0 flex-1 rounded-md p-2 font-mono text-base break-all whitespace-pre-wrap" data-testid="bc-text">
                          {f.text.replace(/\u001d/g, "␝")}
                        </p>
                        <CopyButton text={f.text} label={ui.copyText} />
                      </div>
                      {note && (
                        <p className="text-muted text-sm" data-testid="bc-note">
                          {note}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : (
            <div className="card space-y-2 p-3 sm:p-4" data-testid="bc-none">
              <p className="flex items-start gap-2 font-semibold">
                <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.noneTitle}
              </p>
              <ul className="text-muted list-disc space-y-1 ps-5 text-sm">
                <li>{ui.noneTip1}</li>
                <li>{ui.noneTip2}</li>
                <li>{ui.noneTip3}</li>
                <li>
                  {ui.noneQr}{" "}
                  <Link className="text-accent underline" href={routes.tool(locale, "qr-code-reader")} data-testid="bc-qr-link">
                    {ui.qrLink}
                  </Link>
                </li>
              </ul>
            </div>
          )}
        </div>
      )}
      <p className="text-muted text-xs">{ui.pasteNote}</p>
    </div>
  );
}
