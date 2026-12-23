"use client";

/**
 * Animated GIF to animated WebP. Frames are decoded by tools/image/gif,
 * encoded one at a time by the browser's WebP encoder, and wrapped into an
 * animated WebP by tools/image/webp-anim. Identical consecutive frames are
 * merged into one longer frame.
 */
import { CircleAlert, Download, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { detectFileKind } from "@/lib/validation/signatures";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { GifError, gifFrames, gifInfo, type GifInfo } from "./gif";
import { fitsCanvas, MAX_OUTPUT_PIXELS, MAX_OUTPUT_SIDE } from "./shared/geometry";
import { extractFrame, writeAnimatedWebp, type AnimFrame } from "./webp-anim";

/** Most frames converted, and most decoded pixels across all frames (keeps time and memory bounded). */
export const MAX_FRAMES = 2000;
const MAX_TOTAL_PIXELS = 2_000_000_000;

interface Item {
  id: string;
  file: File;
  info?: GifInfo;
  error?: string;
  output?: { url: string; name: string; size: number; frames: number; blob: Blob };
}
let counter = 0;

class NoWebpError extends Error {}

function encodeWebp(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => {
        if (!b || b.type !== "image/webp") return reject(new NoWebpError());
        void b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      "image/webp",
      quality,
    ),
  );
}

function sameFrame(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length >> 2);
  const y = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

export function GifToWebpTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["animated-gif-to-webp"]).ui;
  const { common, locale } = useI18n();
  const t = common.gifWebp;
  const [items, setItems] = useState<Item[]>([]);
  const [quality, setQuality] = useState(80);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ file: number; frame: number; frames: number } | null>(null);
  const [zip, setZip] = useState<{ url: string; name: string } | null>(null);
  const [noWebp, setNoWebp] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = { quality: useId() };
  const urls = useRef<string[]>([]);
  const revoke = () => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  };
  useEffect(() => revoke, []);

  const add = useCallback(
    async (files: File[]) => {
      revoke();
      setZip(null);
      const next: Item[] = [];
      for (const file of files.slice(0, Math.max(0, input.maxFiles - items.length))) {
        const id = `g${++counter}`;
        if (file.size > input.maxFileBytes) {
          next.push({ id, file, error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
          continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (detectFileKind(bytes.subarray(0, 64)) !== "gif") {
          next.push({ id, file, error: format(common.errors.wrong_format, { formats: "GIF" }) });
          continue;
        }
        try {
          const info = gifInfo(bytes);
          if (!fitsCanvas(info)) next.push({ id, file, error: format(t.tooLarge, { side: MAX_OUTPUT_SIDE, pixels: Math.floor(MAX_OUTPUT_PIXELS / 1_000_000) }) });
          else next.push({ id, file, info });
        } catch {
          next.push({ id, file, error: common.errors.corrupt_image });
        }
      }
      setItems((list) => [...list.map((x) => ({ ...x, output: undefined })), ...next]);
    },
    [common.errors, input.maxFileBytes, input.maxFiles, items.length, locale, t.tooLarge],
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

  async function convert(item: Item, index: number): Promise<Item> {
    const info = item.info!;
    const bytes = new Uint8Array(await item.file.arrayBuffer());
    const maxFrames = Math.min(MAX_FRAMES, Math.max(1, Math.floor(MAX_TOTAL_PIXELS / (info.width * info.height))));
    const total = Math.min(info.frameCount, maxFrames);
    const canvas = document.createElement("canvas");
    canvas.width = info.width;
    canvas.height = info.height;
    const ctx = canvas.getContext("2d")!;
    const image = new ImageData(info.width, info.height);
    const frames: AnimFrame[] = [];
    let previous: Uint8ClampedArray | null = null;
    try {
      for (const f of gifFrames(bytes, maxFrames)) {
        setProgress({ file: index, frame: f.index + 1, frames: total });
        if (previous && sameFrame(previous, f.rgba)) {
          frames[frames.length - 1]!.duration += f.delay;
          continue;
        }
        previous = f.rgba.slice();
        image.data.set(f.rgba);
        ctx.putImageData(image, 0, 0);
        const still = await encodeWebp(canvas, quality / 100);
        frames.push({ ...extractFrame(still), duration: f.delay });
      }
    } finally {
      canvas.width = canvas.height = 0;
    }
    const webp = writeAnimatedWebp(info.width, info.height, frames, info.loops);
    const blob = new Blob([webp as Uint8Array<ArrayBuffer>], { type: "image/webp" });
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    const name = `${item.file.name.replace(/\.[^.]+$/, "").trim() || "animation"}.webp`;
    return { ...item, error: undefined, output: { url, name, size: blob.size, frames: frames.length, blob } };
  }

  async function run() {
    setRunning(true);
    revoke();
    const out: Item[] = [];
    let i = 0;
    for (const item of items) {
      if (!item.info) {
        out.push(item);
        continue;
      }
      try {
        out.push(await convert(item, ++i));
      } catch (err) {
        if (err instanceof NoWebpError) {
          setNoWebp(true);
          out.push({ ...item, output: undefined });
        } else out.push({ ...item, output: undefined, error: err instanceof GifError ? common.errors.corrupt_image : common.errors.out_of_memory });
      }
    }
    const done = out.filter((x) => x.output);
    if (done.length > 1) {
      const seen = new Map<string, number>();
      const files = await Promise.all(
        done.map(async (x) => {
          const n = (seen.get(x.output!.name) ?? 0) + 1;
          seen.set(x.output!.name, n);
          return { name: n > 1 ? x.output!.name.replace(/\.webp$/, `-${n}.webp`) : x.output!.name, bytes: new Uint8Array(await x.output!.blob.arrayBuffer()) };
        }),
      );
      const url = URL.createObjectURL(new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
      urls.current.push(url);
      setZip({ url, name: `${ui.zipName}.zip` });
    } else setZip(null);
    setItems(out);
    setProgress(null);
    setRunning(false);
    if (done.length) recordRecent(slug);
  }

  const ok = items.filter((x) => x.output);
  const valid = items.filter((x) => x.info).length;
  const first = ok[0]?.output;
  const before = ok.reduce((s, x) => s + x.file.size, 0);
  const after = ok.reduce((s, x) => s + x.output!.size, 0);
  const change = before ? Math.round((1 - after / before) * 100) : 0;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} accept=".gif,image/gif" hint={t.accepted} compact={items.length > 0} disabled={running} onFiles={(f) => void add(f)} />

      {noWebp && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="gif-error">
          <CircleAlert size={18} aria-hidden="true" /> {t.noWebp}
        </p>
      )}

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
              <li key={item.id} className="flex items-center gap-3 px-4 py-3" data-testid="gif-item">
                {item.output ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.output.url} alt="" className="border-border size-12 shrink-0 rounded border object-contain" />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className={`text-xs ${item.error ? "text-danger" : "text-muted"}`} data-testid="gif-status">
                    {item.error
                      ? item.error
                      : item.output
                        ? `${formatBytes(item.file.size, locale)} → ${formatBytes(item.output.size, locale)} · ${format(t.frames, { count: item.output.frames })}`
                        : `${item.info!.width} × ${item.info!.height} px · ${format(t.frames, { count: item.info!.frameCount })} · ${formatBytes(item.file.size, locale)}`}
                  </p>
                  {item.info && item.info.frameCount > MAX_FRAMES && !item.output && <p className="text-muted text-xs">{format(t.capped, { count: MAX_FRAMES })}</p>}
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
              <p className="text-sm" data-testid="gif-summary">
                {format(change >= 0 ? t.smaller : t.larger, { before: formatBytes(before, locale), after: formatBytes(after, locale), percent: Math.abs(change) })}
              </p>
              {first && (
                <div className="flex justify-center rounded-lg bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px] p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={first.url} alt={t.previewAlt} className="max-h-72 max-w-full object-contain" />
                </div>
              )}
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
              <div className="space-y-1">
                <label htmlFor={ids.quality} className="text-sm font-semibold">
                  {t.quality}: <span className="tabular-nums">{quality}</span>
                </label>
                <input id={ids.quality} type="range" min={1} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="accent-[var(--color-accent)] block w-full max-w-sm" />
                <p className="text-muted text-xs">{t.qualityHint}</p>
              </div>
              {progress && (
                <p className="text-muted text-sm tabular-nums" role="status">
                  {format(t.progress, { frame: progress.frame, frames: progress.frames })}
                </p>
              )}
              <button type="button" className="btn btn-primary px-6" onClick={run} disabled={running}>
                {running ? t.working : ui.action}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
