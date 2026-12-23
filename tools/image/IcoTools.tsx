"use client";

/**
 * ICO to PNG and PNG (or JPG, WebP…) to ICO, in the browser. PNG images inside
 * an icon are extracted byte for byte; bitmap ones are decoded by tools/image/ico.
 */
import { CircleAlert, Download } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { detectFileKind } from "@/lib/validation/signatures";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { decodeDib, DEFAULT_ICON_SIZES, encodeDib, ICON_SIZES, parseIco, writeIco } from "./ico";
import { MAX_INPUT_PIXELS } from "./shared/geometry";

const CHECKER = "bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px]";
const stem = (name: string) => name.replace(/\.[^.]+$/, "").trim() || "icon";

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/png"));
}

/* ------------------------------- ICO to PNG ------------------------------- */

interface Extracted {
  width: number;
  height: number;
  bpp: number;
  source: "png" | "bmp";
  blob: Blob;
  url: string;
  name: string;
}

export function IcoToPngTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["ico-to-png"]).ui;
  const { common, locale } = useI18n();
  const t = common.ico;
  const [state, setState] = useState<{ name: string; images: Extracted[]; zip: string | null } | { error: string } | null>(null);
  const urls = useRef<string[]>([]);
  const revoke = () => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  };
  useEffect(() => revoke, []);

  const load = useCallback(
    async (file: File) => {
      revoke();
      if (file.size > input.maxFileBytes) return setState({ error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (detectFileKind(bytes.subarray(0, 1024)) !== "ico") return setState({ error: t.notIco });
      let entries;
      try {
        entries = parseIco(bytes);
      } catch {
        return setState({ error: t.damaged });
      }
      const images: Extracted[] = [];
      for (const e of entries) {
        try {
          let blob: Blob;
          let { width, height } = e;
          if (e.format === "png") blob = new Blob([e.data as Uint8Array<ArrayBuffer>], { type: "image/png" });
          else {
            const d = decodeDib(e.data);
            ({ width, height } = d);
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            canvas.getContext("2d")!.putImageData(new ImageData(d.rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
            blob = await canvasToPng(canvas);
          }
          const url = URL.createObjectURL(blob);
          urls.current.push(url);
          images.push({ width, height, bpp: e.bpp, source: e.format, blob, url, name: "" });
        } catch {
          // A broken image inside the icon is skipped; the others still come out.
        }
      }
      if (!images.length) return setState({ error: t.damaged });
      images.sort((a, b) => b.width * b.height - a.width * a.height || b.bpp - a.bpp);
      const base = stem(file.name);
      for (const img of images) {
        const twin = images.filter((x) => x.width === img.width && x.height === img.height).length > 1;
        img.name = `${base}-${img.width}x${img.height}${twin ? `-${img.bpp}bit` : ""}.png`;
      }
      // Same size and depth twice: number them so names stay unique in the ZIP.
      const seen = new Map<string, number>();
      for (const img of images) {
        const n = (seen.get(img.name) ?? 0) + 1;
        seen.set(img.name, n);
        if (n > 1) img.name = img.name.replace(/\.png$/, `-${n}.png`);
      }
      let zip: string | null = null;
      if (images.length > 1) {
        const files = await Promise.all(images.map(async (x) => ({ name: x.name, bytes: new Uint8Array(await x.blob.arrayBuffer()) })));
        zip = URL.createObjectURL(new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
        urls.current.push(zip);
      }
      setState({ name: file.name, images, zip });
      recordRecent(slug);
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, t.damaged, t.notIco],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const done = state && "images" in state ? state : null;
  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFile} multiple={false} accept=".ico,.cur,image/x-icon,image/vnd.microsoft.icon" hint={t.acceptedIco} compact={!!done} onFiles={(f) => f[0] && void load(f[0])} />
      {state && "error" in state && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="ico-error">
          <CircleAlert size={18} aria-hidden="true" /> {state.error}
        </p>
      )}
      {done && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">{ui.resultTitle}</h2>
            <p className="text-muted text-sm" data-testid="ico-count">
              {format(t.found, { count: done.images.length, name: done.name })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={done.images[0]!.url} download={done.images[0]!.name} className="btn btn-primary" data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {format(t.downloadLargest, { size: `${done.images[0]!.width} × ${done.images[0]!.height}` })}
            </a>
            {done.zip && (
              <a href={done.zip} download={`${stem(done.name)}-png.zip`} className="btn btn-secondary" data-testid="zip-link">
                <Download size={18} aria-hidden="true" /> {t.downloadAll}
              </a>
            )}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {done.images.map((img) => (
              <li key={img.name} className="border-border flex items-center gap-3 rounded-lg border p-3" data-testid="ico-image">
                <div className={`flex size-16 shrink-0 items-center justify-center overflow-hidden rounded ${CHECKER}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={img.url} alt="" width={Math.min(64, img.width)} height={Math.min(64, img.height)} className="max-h-16 max-w-16 [image-rendering:pixelated]" />
                </div>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold tabular-nums">
                    {img.width} × {img.height}
                  </p>
                  <p className="text-muted text-xs">
                    {img.bpp}-bit · {img.source === "png" ? t.storedPng : t.storedBmp} · {formatBytes(img.blob.size, locale)}
                  </p>
                </div>
                <a href={img.url} download={img.name} className="btn btn-ghost min-h-9 px-2" aria-label={`${common.actions.download}: ${img.name}`}>
                  <Download size={16} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- PNG to ICO ------------------------------- */

type Shape = "fit" | "crop";

/** Draw `bitmap` into a size × size square, halving in steps for smooth downscaling. */
function drawSquare(bitmap: ImageBitmap, size: number, shape: Shape): HTMLCanvasElement {
  const { width: w, height: h } = bitmap;
  const side = Math.min(w, h);
  const src = shape === "crop" ? { x: (w - side) / 2, y: (h - side) / 2, w: side, h: side } : { x: 0, y: 0, w, h };
  const k = size / Math.max(src.w, src.h);
  const dw = src.w * k;
  const dh = src.h * k;
  let source: CanvasImageSource = bitmap;
  let sx = src.x, sy = src.y, sw = src.w, sh = src.h;
  while (sw > dw * 2 && sh > dh * 2) {
    const step = document.createElement("canvas");
    step.width = Math.ceil(sw / 2);
    step.height = Math.ceil(sh / 2);
    const ctx = step.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, step.width, step.height);
    source = step;
    sx = 0;
    sy = 0;
    sw = step.width;
    sh = step.height;
  }
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, sx, sy, sw, sh, (size - dw) / 2, (size - dh) / 2, dw, dh);
  return canvas;
}

export function PngToIcoTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["png-to-ico"]).ui;
  const { common, locale } = useI18n();
  const t = common.ico;
  const [source, setSource] = useState<{ file: File; bitmap: ImageBitmap; preview: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sizes, setSizes] = useState<number[]>([...DEFAULT_ICON_SIZES]);
  const [shape, setShape] = useState<Shape>("fit");
  const [result, setResult] = useState<{ url: string; name: string; size: number; previews: { size: number; url: string }[] } | null>(null);
  const [running, setRunning] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const shapeName = useId();
  const urls = useRef<string[]>([]);
  const revoke = () => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  };
  useEffect(() => revoke, []);
  useEffect(() => {
    if (result) headingRef.current?.focus();
  }, [result]);

  const load = useCallback(
    async (file: File) => {
      revoke();
      setResult(null);
      setSource(null);
      setError(null);
      if (file.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      const kind = detectFileKind(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
      if (!kind || !(input.kinds as string[]).includes(kind)) return setError(format(common.errors.wrong_format, { formats: "PNG, JPG, WebP, GIF, BMP" }));
      try {
        const bitmap = await createImageBitmap(file);
        if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) return setError(format(common.errors.image_too_large, { pixels: MAX_INPUT_PIXELS / 1_000_000 }));
        const preview = URL.createObjectURL(file);
        urls.current.push(preview);
        setSource({ file, bitmap, preview });
      } catch {
        setError(common.errors.corrupt_image);
      }
    },
    [common.errors, input.kinds, input.maxFileBytes, locale],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  async function run() {
    if (!source) return;
    setRunning(true);
    try {
      const chosen = [...sizes].sort((a, b) => a - b);
      const images: { width: number; height: number; data: Uint8Array }[] = [];
      const previews: { size: number; url: string }[] = [];
      for (const size of chosen) {
        const canvas = drawSquare(source.bitmap, size, shape);
        const png = await canvasToPng(canvas);
        // 256 px is stored as PNG (smaller); smaller sizes as 32-bit bitmaps, which every program reads.
        const data = size >= 256 ? new Uint8Array(await png.arrayBuffer()) : encodeDib(size, size, canvas.getContext("2d")!.getImageData(0, 0, size, size).data);
        images.push({ width: size, height: size, data });
        const url = URL.createObjectURL(png);
        urls.current.push(url);
        previews.push({ size, url });
      }
      const ico = writeIco(images);
      const url = URL.createObjectURL(new Blob([ico as Uint8Array<ArrayBuffer>], { type: "image/x-icon" }));
      urls.current.push(url);
      setResult({ url, name: `${stem(source.file.name)}.ico`, size: ico.length, previews });
      recordRecent(slug);
    } catch {
      setError(common.errors.out_of_memory);
    }
    setRunning(false);
  }

  const square = source && source.bitmap.width === source.bitmap.height;
  const smallest = source ? Math.min(source.bitmap.width, source.bitmap.height) : 0;
  const upscaled = source ? sizes.filter((s) => s > (shape === "crop" ? smallest : Math.max(source.bitmap.width, source.bitmap.height))) : [];

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFile} multiple={false} accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" hint={t.acceptedImage} compact={!!source} onFiles={(f) => f[0] && void load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="ico-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {source && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <div className={`flex size-16 shrink-0 items-center justify-center overflow-hidden rounded ${CHECKER}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={source.preview} alt="" className="max-h-16 max-w-16 object-contain" />
            </div>
            <div className="min-w-0 text-sm">
              <p className="truncate font-medium">{source.file.name}</p>
              <p className="text-muted tabular-nums" data-testid="ico-source">
                {source.bitmap.width} × {source.bitmap.height} px
              </p>
            </div>
          </div>

          {result ? (
            <>
              <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
                {ui.resultTitle}
              </h2>
              <ul className="flex flex-wrap items-end gap-4" data-testid="ico-previews">
                {result.previews.map((p) => (
                  <li key={p.size} className="flex flex-col items-center gap-1">
                    <div className={`flex items-center justify-center rounded ${CHECKER}`} style={{ width: Math.min(p.size, 128), height: Math.min(p.size, 128) }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt="" width={Math.min(p.size, 128)} height={Math.min(p.size, 128)} />
                    </div>
                    <span className="text-muted text-xs tabular-nums">{p.size}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <a href={result.url} download={result.name} className="btn btn-primary" data-testid="download-link">
                  <Download size={18} aria-hidden="true" /> {common.actions.download} ({formatBytes(result.size, locale)})
                </a>
                <button type="button" className="btn btn-secondary" onClick={() => setResult(null)}>
                  {t.changeSettings}
                </button>
              </div>
            </>
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className="text-sm font-semibold">{t.sizes}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {ICON_SIZES.map((s) => (
                    <label key={s} className="flex items-center gap-2 text-sm tabular-nums">
                      <input
                        type="checkbox"
                        checked={sizes.includes(s)}
                        onChange={(e) => setSizes((list) => (e.target.checked ? [...list, s] : list.filter((x) => x !== s)))}
                        className="accent-[var(--color-accent)] size-4"
                      />
                      {s} × {s}
                    </label>
                  ))}
                </div>
                <p className="text-muted text-xs">{t.sizesHint}</p>
              </fieldset>
              {!square && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-semibold">{t.notSquare}</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {(["fit", "crop"] as const).map((s) => (
                      <label key={s} className="flex items-center gap-2 text-sm">
                        <input type="radio" name={shapeName} checked={shape === s} onChange={() => setShape(s)} className="accent-[var(--color-accent)] size-4" />
                        {s === "fit" ? t.fit : t.crop}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {upscaled.length > 0 && <p className="text-muted text-sm">{format(t.upscaled, { sizes: upscaled.sort((a, b) => a - b).join(", ") })}</p>}
              <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!sizes.length || running}>
                {ui.action}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
