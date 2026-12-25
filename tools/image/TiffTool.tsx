"use client";

/**
 * TIFF to PNG: every page of a TIFF read by our own decoder (tools/image/tiff) in a worker and
 * written as a lossless PNG, with the picture's resolution kept.
 */
import { CircleAlert, Download, Info } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { WorkerClient } from "@/lib/workers/client";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import type { TiffConversion, TiffPageResult } from "./tiff-convert";
import type { TiffMethods } from "./tiff.worker";

type Ui = Record<string, string>;

const CHECKER = "bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px]";
const stem = (name: string) => name.replace(/\.[^.]+$/, "").trim() || "image";

/** Names of compressions this tool doesn't read, for the message (technical names, not translated). */
const OTHER_COMPRESSIONS: Record<number, string> = { 6: "old-style JPEG", 9: "JBIG (T.85)", 10: "JBIG2", 32809: "ThunderScan", 34661: "JBIG", 34676: "SGILog", 34677: "SGILog24", 34712: "JPEG 2000", 34887: "LERC", 34925: "LZMA", 50000: "Zstandard", 50001: "WebP", 52546: "JPEG XL" };

interface Page extends TiffPageResult {
  url?: string;
  name?: string;
  size?: number;
}

interface Done {
  name: string;
  pages: Page[];
  zip: { url: string; name: string } | null;
}

/** The reason a page couldn't be converted, in words. */
function reason(page: TiffPageResult, ui: Ui): string {
  const e = page.error ?? "";
  if (e === "out_of_memory") return ui.reasonMemory!;
  if (e.startsWith("unsupported: compression")) return format(ui.reasonCompression!, { name: OTHER_COMPRESSIONS[page.compression] ?? `#${page.compression}` });
  if (e === "unsupported: too_large") return ui.reasonTooLarge!;
  if (e.startsWith("unsupported")) return format(ui.reasonFormat!, { detail: e.replace(/^unsupported: /, "") });
  return ui.reasonDamaged!;
}

export function TiffToPngTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const client = useRef<WorkerClient<TiffMethods> | null>(null);
  const urls = useRef<string[]>([]);
  const revoke = () => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  };
  useEffect(
    () => () => {
      revoke();
      client.current?.dispose();
    },
    [],
  );

  const load = useCallback(
    async (file: File) => {
      revoke();
      setDone(null);
      setError(null);
      if (file.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      const bytes = await file.arrayBuffer();
      const head = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
      const magic = String.fromCharCode(...head);
      if (!["II*\0", "MM\0*", "II+\0", "MM\0+"].includes(magic)) return setError(format(ui.notTiff!, { name: file.name }));
      setProgress({ done: 0, total: 0 });
      let result: TiffConversion;
      try {
        if (WorkerClient.isSupported()) {
          client.current ??= new WorkerClient<TiffMethods>(() => new Worker(new URL("./tiff.worker.ts", import.meta.url), { type: "module", name: "tiff" }));
          result = await client.current.call("convert", { bytes }, { transfer: [bytes], onProgress: (d, t) => setProgress({ done: d, total: t }) });
        } else {
          const { convertTiff } = await import("./tiff-convert");
          result = await convertTiff(new Uint8Array(bytes), (d, t) => setProgress({ done: d, total: t }));
        }
      } catch (e) {
        setProgress(null);
        const err = ToolError.from(e);
        return setError(err.code === "out_of_memory" ? ui.reasonMemory! : format(ui.damaged!, { name: file.name }));
      }
      setProgress(null);
      const base = stem(file.name);
      const full = result.pages.filter((p) => !p.reduced);
      const pages: Page[] = result.pages.map((p) => {
        if (!p.png) return p;
        const blob = new Blob([p.png], { type: "image/png" });
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        const n = full.indexOf(p) + 1;
        return { ...p, url, size: blob.size, name: full.length > 1 ? `${base}-${ui.pageFile}-${n}.png` : `${base}.png` };
      });
      const ok = pages.filter((p) => p.url);
      if (!ok.length) {
        const first = pages.find((p) => p.error);
        setError(first ? `${format(ui.noPage!, { name: file.name })} ${reason(first, ui)}` : format(ui.damaged!, { name: file.name }));
        return;
      }
      let zip: Done["zip"] = null;
      if (ok.length > 1) {
        const files = ok.map((p) => ({ name: p.name!, bytes: new Uint8Array(p.png!) }));
        const url = URL.createObjectURL(new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
        urls.current.push(url);
        zip = { url, name: `${base}-png.zip` };
      }
      setDone({ name: file.name, pages, zip });
      recordRecent(slug);
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const full = done?.pages.filter((p) => !p.reduced) ?? [];
  const ok = full.filter((p) => p.url);
  const previews = done ? done.pages.length - full.length : 0;
  const first = ok[0];
  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept=".tif,.tiff,image/tiff" hint={ui.hint} compact={!!done} onFiles={(f) => f[0] && void load(f[0])} />
      {progress && (
        <p className="text-muted text-sm" role="status" data-testid="tiff-progress">
          {progress.total > 1 ? format(ui.convertingPages!, { done: progress.done, total: progress.total }) : ui.converting}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger flex items-start gap-2 text-sm" data-testid="tiff-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> {error}
        </p>
      )}
      {done && first && (
        <div className="card space-y-4 p-4 sm:p-5" data-testid="tiff-result">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">{ui.resultTitle}</h2>
            <p className="text-muted text-sm" data-testid="tiff-count">
              {full.length === 1 ? format(ui.convertedOne!, { name: done.name }) : format(ok.length === full.length ? ui.convertedAll! : ui.convertedMany!, { count: ok.length, total: full.length, name: done.name })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {done.zip ? (
              <a href={done.zip.url} download={done.zip.name} className="btn btn-primary" data-testid="zip-link">
                <Download size={18} aria-hidden="true" /> {format(ui.downloadZip!, { count: ok.length })}
              </a>
            ) : (
              <a href={first.url} download={first.name} className="btn btn-primary" data-testid="download-link">
                <Download size={18} aria-hidden="true" /> {ui.downloadPng} ({formatBytes(first.size!, locale)})
              </a>
            )}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {full.map((p, i) => (
              <li key={p.index} className="border-border flex items-center gap-3 rounded-lg border p-3" data-testid="tiff-page">
                <div className={`flex size-20 shrink-0 items-center justify-center overflow-hidden rounded ${CHECKER}`}>
                  {p.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.url} alt={format(ui.pageAlt!, { n: i + 1 })} className="max-h-20 max-w-20 object-contain" />
                  ) : (
                    <CircleAlert size={22} aria-hidden="true" className="text-danger" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                  <p className="font-semibold">
                    {full.length > 1 && <span>{format(ui.page!, { n: i + 1 })} · </span>}
                    <span className="tabular-nums" data-testid="tiff-size">
                      {p.outWidth ?? p.width} × {p.outHeight ?? p.height}
                    </span>
                  </p>
                  <p className="text-muted text-xs" data-testid="tiff-details">
                    {[format(ui.bits!, { bits: p.bits, samples: p.samples }), p.compressionName ? (p.compressionName === "none" ? ui.uncompressed : p.compressionName) : (OTHER_COMPRESSIONS[p.compression] ?? `#${p.compression}`), p.dpi ? format(ui.dpi!, { dpi: Math.round(p.dpi) }) : null].filter(Boolean).join(" · ")}
                  </p>
                  {p.url ? (
                    <p className="text-muted text-xs">
                      PNG · {ui[`colour_${p.colour}`]} · {formatBytes(p.size!, locale)}
                    </p>
                  ) : (
                    <p className="text-danger text-xs" data-testid="tiff-page-error">
                      {reason(p, ui)}
                    </p>
                  )}
                </div>
                {p.url && (
                  <a href={p.url} download={p.name} className="btn btn-ghost min-h-9 px-2" aria-label={`${common.actions.download}: ${p.name}`}>
                    <Download size={16} aria-hidden="true" />
                  </a>
                )}
              </li>
            ))}
          </ul>
          {previews > 0 && (
            <p className="text-muted flex items-start gap-2 text-xs" data-testid="tiff-previews">
              <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> {format(previews === 1 ? ui.previewOne! : ui.previewMany!, { count: previews })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
