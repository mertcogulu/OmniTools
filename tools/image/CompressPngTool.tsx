"use client";

/**
 * Compress PNG by reducing it to a palette of at most 256 colours, like
 * pngquant does, in our own code (tools/image/png-quant) inside a worker.
 * A result that isn't smaller than the original is not used.
 */
import { CircleAlert, Download, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { detectFileKind } from "@/lib/validation/signatures";
import { WorkerClient } from "@/lib/workers/client";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import type { PngQuantMethods } from "./png-quant.worker";
import { fitsCanvas, MAX_INPUT_PIXELS, MAX_OUTPUT_PIXELS } from "./shared/geometry";

interface Item {
  id: string;
  file: File;
  error?: string;
  output?: { url: string; name: string; size: number; colours: number; exact: boolean; kept: boolean; blob: Blob };
}
let counter = 0;
const PRESETS = [256, 128, 64, 32, 16] as const;

/** Decode to straight (non-premultiplied) RGBA. */
async function readPixels(file: File): Promise<{ rgba: ArrayBuffer; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  } catch {
    throw new ToolError("corrupt_image");
  }
  try {
    const { width, height } = bitmap;
    if (width * height > MAX_INPUT_PIXELS) throw new ToolError("image_too_large");
    if (!fitsCanvas({ width, height })) throw new ToolError("output_too_large");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, width, height).data;
    canvas.width = canvas.height = 0;
    return { rgba: data.buffer as ArrayBuffer, width, height };
  } finally {
    bitmap.close();
  }
}

export function CompressPngTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["compress-png"]).ui;
  const { common, locale } = useI18n();
  const t = common.pngQuant;
  const errorText = useCallback(
    (code: ToolErrorCode) => format(common.errors[code], { pixels: Math.floor((code === "image_too_large" ? MAX_INPUT_PIXELS : MAX_OUTPUT_PIXELS) / 1_000_000), size: formatBytes(input.maxFileBytes, locale), formats: "PNG" }),
    [common.errors, input.maxFileBytes, locale],
  );
  const [items, setItems] = useState<Item[]>([]);
  const [colours, setColours] = useState(256);
  const [dither, setDither] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [zip, setZip] = useState<{ url: string; name: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = { colours: useId(), dither: useId() };
  const client = useRef<WorkerClient<PngQuantMethods> | null>(null);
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

  const add = useCallback(
    async (files: File[]) => {
      revoke();
      setZip(null);
      const next: Item[] = [];
      for (const file of files.slice(0, Math.max(0, input.maxFiles - items.length))) {
        const id = `p${++counter}`;
        if (file.size > input.maxFileBytes) next.push({ id, file, error: errorText("file_too_large") });
        else if (detectFileKind(new Uint8Array(await file.slice(0, 64).arrayBuffer())) !== "png") next.push({ id, file, error: errorText("wrong_format") });
        else next.push({ id, file });
      }
      setItems((list) => [...list.map((x) => ({ ...x, output: undefined })), ...next]);
    },
    [errorText, input.maxFileBytes, input.maxFiles, items.length],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void add(handed));
    // Handed-off files are taken once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const finished = items.some((x) => x.output);
  useEffect(() => {
    if (finished) headingRef.current?.focus();
  }, [finished]);

  async function compress(px: { rgba: ArrayBuffer; width: number; height: number }) {
    const payload = { ...px, colours, dither };
    if (WorkerClient.isSupported()) {
      client.current ??= new WorkerClient<PngQuantMethods>(() => new Worker(new URL("./png-quant.worker.ts", import.meta.url), { type: "module", name: "png-quant" }));
      return client.current.call("compress", payload, { transfer: [px.rgba] });
    }
    const { compressPng } = await import("./png-quant");
    const r = compressPng(new Uint8Array(px.rgba), px.width, px.height, colours, dither);
    return { png: r.png.slice().buffer as ArrayBuffer, colours: r.colours, exact: r.exact };
  }

  async function run() {
    setRunning(true);
    setProgress(0);
    revoke();
    const out: Item[] = [];
    let done = 0;
    for (const item of items) {
      if (item.error && !item.output) {
        out.push(item);
        continue;
      }
      try {
        const r = await compress(await readPixels(item.file));
        const smaller = r.png.byteLength < item.file.size;
        const blob = smaller ? new Blob([r.png], { type: "image/png" }) : item.file;
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        const name = item.file.name.replace(/\.[^.]+$/, "").trim() || "image";
        out.push({ ...item, error: undefined, output: { url, name: `${name}${ui.suffix}.png`, size: blob.size, colours: r.colours, exact: r.exact, kept: !smaller, blob } });
      } catch (err) {
        out.push({ ...item, output: undefined, error: errorText(ToolError.from(err).code) });
      }
      setProgress(++done);
    }
    const ok = out.filter((x) => x.output);
    if (ok.length > 1) {
      const seen = new Map<string, number>();
      const files = await Promise.all(
        ok.map(async (x) => {
          const n = (seen.get(x.output!.name) ?? 0) + 1;
          seen.set(x.output!.name, n);
          return { name: n > 1 ? x.output!.name.replace(/\.png$/, `-${n}.png`) : x.output!.name, bytes: new Uint8Array(await x.output!.blob.arrayBuffer()) };
        }),
      );
      const url = URL.createObjectURL(new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
      urls.current.push(url);
      setZip({ url, name: `${ui.zipName}.zip` });
    } else setZip(null);
    setItems(out);
    setRunning(false);
    if (ok.length) recordRecent(slug);
  }

  const ok = items.filter((x) => x.output);
  const before = ok.reduce((s, x) => s + x.file.size, 0);
  const after = ok.reduce((s, x) => s + x.output!.size, 0);
  const saved = (a: number, b: number) => Math.max(0, Math.round((1 - b / a) * 100));
  const valid = items.filter((x) => !x.error || x.output).length;
  const first = ok[0]?.output;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} accept=".png,image/png" hint={t.accepted} compact={items.length > 0} disabled={running} onFiles={(f) => void add(f)} />

      {items.length > 0 && (
        <div className="card overflow-hidden">
          <div className="border-border flex items-center gap-2 border-b px-4 py-2.5">
            <p className="text-sm font-medium">{plural(locale, items.length, common.counts.files)}</p>
            <button
              type="button"
              className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm"
              onClick={() => {
                revoke();
                setItems([]);
                setZip(null);
              }}
              disabled={running}
            >
              <RotateCcw size={16} aria-hidden="true" /> {common.actions.clearAll}
            </button>
          </div>
          <ul className="divide-border divide-y">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3" data-testid="png-item">
                {item.output ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.output.url} alt="" className="border-border size-10 shrink-0 rounded border object-contain" />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className={`text-xs ${item.error ? "text-danger" : "text-muted"}`} data-testid="png-status">
                    {item.error
                      ? item.error
                      : item.output
                        ? item.output.kept
                          ? `${formatBytes(item.file.size, locale)} · ${t.kept}`
                          : `${formatBytes(item.file.size, locale)} → ${formatBytes(item.output.size, locale)} (−${saved(item.file.size, item.output.size)}%) · ${item.output.exact ? t.lossless : format(t.colours, { count: item.output.colours })}`
                        : formatBytes(item.file.size, locale)}
                  </p>
                </div>
                {item.output ? (
                  <a href={item.output.url} download={item.output.name} className="btn btn-secondary min-h-9 px-3 text-sm" data-testid="item-download">
                    <Download size={16} aria-hidden="true" /> {common.actions.download}
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost min-h-9 px-2"
                    aria-label={`${common.actions.remove}: ${item.file.name}`}
                    onClick={() => setItems((list) => list.filter((x) => x.id !== item.id))}
                    disabled={running}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {valid > 0 && (
        <div className="card space-y-4 p-4 sm:p-5">
          {finished ? (
            <>
              <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
                {ui.resultTitle}
              </h2>
              <p className="text-sm" data-testid="png-summary">
                {format(t.summary, { before: formatBytes(before, locale), after: formatBytes(after, locale), percent: saved(before, after) })}
              </p>
              <div className="flex flex-wrap gap-2">
                {zip ? (
                  <a href={zip.url} download={zip.name} className="btn btn-primary" data-testid="download-link">
                    <Download size={18} aria-hidden="true" /> {t.downloadAll}
                  </a>
                ) : (
                  first && (
                    <a href={first.url} download={first.name} className="btn btn-primary" data-testid="download-link">
                      <Download size={18} aria-hidden="true" /> {common.actions.download}
                    </a>
                  )
                )}
                <button type="button" className="btn btn-secondary" onClick={() => setItems((list) => list.map((x) => ({ ...x, output: undefined })))}>
                  {t.changeSettings}
                </button>
              </div>
            </>
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{t.coloursLabel}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {PRESETS.map((n) => (
                    <label key={n} className="flex items-center gap-2 text-sm tabular-nums">
                      <input type="radio" name={ids.colours} checked={colours === n} onChange={() => setColours(n)} className="accent-[var(--color-accent)] size-4" />
                      {n === 256 ? `${n} · ${t.recommended}` : n}
                    </label>
                  ))}
                </div>
                <p className="text-muted text-xs">{t.coloursHint}</p>
              </fieldset>
              <div className="space-y-1">
                <label className="flex items-center gap-2 text-sm">
                  <input id={ids.dither} type="checkbox" checked={dither} onChange={(e) => setDither(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                  {t.dither}
                </label>
                <p className="text-muted text-xs">{t.ditherHint}</p>
              </div>
              {running && (
                <p className="text-muted text-sm" role="status">
                  {format(t.progress, { done: progress, total: valid })}
                </p>
              )}
              <button type="button" className="btn btn-primary px-6" onClick={run} disabled={running}>
                {running ? t.working : ui.action}
              </button>
              {items.some((x) => x.error) && (
                <p className="text-muted flex items-center gap-2 text-xs">
                  <CircleAlert size={14} aria-hidden="true" /> {t.skipped}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
