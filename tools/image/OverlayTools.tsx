"use client";

/**
 * Add text to an image, and add a logo watermark. Both draw an overlay onto
 * each image on a canvas in the browser, with a live preview of the first one.
 * Layout math lives in tools/image/overlay (unit-tested).
 */
import { CircleAlert, Download, ImagePlus, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { detectFileKind } from "@/lib/validation/signatures";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import {
  ANCHORS,
  anchoredCentre,
  contrastColor,
  fontPx,
  LINE_HEIGHT,
  logoSize,
  marginPx,
  outlinePx,
  overlayFormat,
  rotatedBounds,
  textLines,
  tileCentres,
  type Anchor,
} from "./overlay";
import { fitsCanvas, MAX_INPUT_PIXELS, MAX_OUTPUT_PIXELS, MAX_OUTPUT_SIDE, MIME, outputFileName, type OutputFormat, type Size } from "./shared/geometry";

const CHECKER = "bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px]";
const PREVIEW_SIDE = 900;
const LOGO_KINDS = ["png", "jpeg", "webp", "gif", "bmp", "avif"];
const FORMATS = "JPG, PNG, WebP, GIF, BMP, AVIF";
const LOGO_MAX_BYTES = 20 * 1024 * 1024;
const FONTS = { sans: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, Menlo, Consolas, monospace" } as const;
type FontKey = keyof typeof FONTS;
type Mode = "text" | "logo";

interface Layout {
  anchor: Anchor;
  /** Percent of the shorter side. */
  margin: number;
  opacity: number;
  rotation: number;
  tile: boolean;
  /** Gap between copies, percent of the shorter side. */
  gap: number;
}
interface TextSpec {
  lines: string[];
  /** Percent of the shorter side. */
  size: number;
  font: FontKey;
  bold: boolean;
  color: string;
  outline: boolean;
}
type Overlay = { kind: "text"; text: TextSpec } | { kind: "logo"; bitmap: ImageBitmap; width: number };

interface Item {
  id: string;
  file: File;
  kind?: string;
  error?: string;
  output?: { url: string; name: string; size: number; width: number; height: number; blob: Blob };
}
let counter = 0;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/**
 * The overlay drawn once, upright and opaque, plus the size it covers on the
 * image. Drawing it as one sprite keeps opacity even where outline and fill
 * overlap, and makes repeated copies cheap.
 */
function overlaySprite(image: Size, overlay: Overlay): { sprite: HTMLCanvasElement; box: Size } | null {
  let box: Size;
  let paint: (ctx: CanvasRenderingContext2D) => void;
  if (overlay.kind === "logo") {
    box = logoSize(image, { width: overlay.bitmap.width, height: overlay.bitmap.height }, overlay.width);
    paint = (ctx) => {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(overlay.bitmap, 0, 0, box.width, box.height);
    };
  } else {
    const t = overlay.text;
    if (!t.lines.length) return null;
    const px = fontPx(image, t.size);
    const font = `${t.bold ? 700 : 400} ${px}px ${FONTS[t.font]}`;
    const measure = makeCanvas(1, 1).getContext("2d")!;
    measure.font = font;
    const stroke = t.outline ? outlinePx(px) : 0;
    const textWidth = Math.max(...t.lines.map((l) => measure.measureText(l).width), 1);
    const lineH = px * LINE_HEIGHT;
    box = { width: textWidth + stroke * 2, height: t.lines.length * lineH + stroke * 2 };
    paint = (ctx) => {
      ctx.font = font;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.lineJoin = "round";
      ctx.fillStyle = t.color;
      ctx.strokeStyle = contrastColor(t.color);
      ctx.lineWidth = stroke * 2;
      t.lines.forEach((line, i) => {
        const y = stroke + (i + 0.5) * lineH;
        if (stroke) ctx.strokeText(line, box.width / 2, y);
        ctx.fillText(line, box.width / 2, y);
      });
    };
  }
  // A sprite larger than any canvas is drawn smaller and stretched back up.
  const k = Math.min(1, MAX_OUTPUT_SIDE / box.width, MAX_OUTPUT_SIDE / box.height, Math.sqrt(MAX_OUTPUT_PIXELS / (box.width * box.height)));
  const sprite = makeCanvas(box.width * k, box.height * k);
  const ctx = sprite.getContext("2d")!;
  ctx.scale(sprite.width / box.width, sprite.height / box.height);
  paint(ctx);
  return { sprite, box };
}

/** Draw `overlay` onto a canvas that already holds the image at `image` size. */
function drawOverlay(ctx: CanvasRenderingContext2D, image: Size, overlay: Overlay, layout: Layout) {
  const made = overlaySprite(image, overlay);
  if (!made) return;
  const { sprite, box } = made;
  const bounds = rotatedBounds(box, layout.rotation);
  const centres = layout.tile ? tileCentres(image, bounds, marginPx(image, layout.gap)) : [anchoredCentre(image, bounds, layout.anchor, marginPx(image, layout.margin))];
  const a = (layout.rotation * Math.PI) / 180;
  ctx.save();
  ctx.globalAlpha = layout.opacity / 100;
  ctx.imageSmoothingQuality = "high";
  for (const c of centres) {
    ctx.setTransform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), c.x, c.y);
    ctx.drawImage(sprite, -box.width / 2, -box.height / 2, box.width, box.height);
  }
  ctx.restore();
  sprite.width = sprite.height = 0;
}

async function renderImage(file: File, fmt: OutputFormat, overlay: Overlay, layout: Layout): Promise<{ blob: Blob; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ToolError("corrupt_image");
  }
  try {
    const size = { width: bitmap.width, height: bitmap.height };
    if (size.width * size.height > MAX_INPUT_PIXELS) throw new ToolError("image_too_large");
    if (!fitsCanvas(size)) throw new ToolError("output_too_large");
    const canvas = makeCanvas(size.width, size.height);
    const ctx = canvas.getContext("2d")!;
    if (fmt === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, size.width, size.height);
    }
    ctx.drawImage(bitmap, 0, 0);
    drawOverlay(ctx, size, overlay, layout);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, MIME[fmt], fmt === "jpeg" ? 0.92 : fmt === "webp" ? 0.9 : undefined));
    canvas.width = canvas.height = 0;
    if (!blob) throw new ToolError("out_of_memory");
    // A browser that can't write WebP returns PNG; name the file after what it got.
    return { blob, ...size };
  } finally {
    bitmap.close();
  }
}

function OverlayTool({ slug, input, messages: toolMessages, mode }: ToolUiProps & { mode: Mode }) {
  const ui = (toolMessages as Messages["tools"]["add-text-to-image"]).ui;
  const { common, locale } = useI18n();
  const t = common.overlay;
  const errorText = useCallback(
    (code: ToolErrorCode) => format(common.errors[code], { pixels: Math.floor((code === "image_too_large" ? MAX_INPUT_PIXELS : MAX_OUTPUT_PIXELS) / 1_000_000), size: formatBytes(input.maxFileBytes, locale) }),
    [common.errors, input.maxFileBytes, locale],
  );
  const [items, setItems] = useState<Item[]>([]);
  const [layout, setLayout] = useState<Layout>({ anchor: "bottom-right", margin: 3, opacity: mode === "text" ? 90 : 70, rotation: 0, tile: false, gap: 8 });
  const [text, setText] = useState<Omit<TextSpec, "lines"> & { value: string }>({ value: t.defaultText, size: 6, font: "sans", bold: true, color: "#ffffff", outline: true });
  const [logo, setLogo] = useState<{ name: string; bitmap: ImageBitmap; url: string } | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoWidth, setLogoWidth] = useState(25);
  const [preview, setPreview] = useState<HTMLCanvasElement | null>(null);
  const [running, setRunning] = useState(false);
  const [zip, setZip] = useState<{ url: string; name: string } | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = {
    text: useId(), font: useId(), size: useId(), color: useId(), logo: useId(), logoWidth: useId(),
    opacity: useId(), rotation: useId(), margin: useId(), gap: useId(), anchor: useId(),
  };
  const urls = useRef<string[]>([]);
  const revoke = () => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  };
  useEffect(() => revoke, []);
  const logoRef = useRef(logo);
  useEffect(() => {
    logoRef.current = logo;
  }, [logo]);
  useEffect(
    () => () => {
      logoRef.current?.bitmap.close();
      if (logoRef.current) URL.revokeObjectURL(logoRef.current.url);
    },
    [],
  );

  const overlay: Overlay | null =
    mode === "text"
      ? { kind: "text", text: { lines: textLines(text.value), size: text.size, font: text.font, bold: text.bold, color: text.color, outline: text.outline } }
      : logo
        ? { kind: "logo", bitmap: logo.bitmap, width: logoWidth }
        : null;
  const ready = !!overlay && (overlay.kind === "logo" || overlay.text.lines.length > 0);

  const add = useCallback(
    async (files: File[]) => {
      revoke();
      setZip(null);
      const next: Item[] = [];
      for (const file of files.slice(0, Math.max(0, input.maxFiles - items.length))) {
        const id = `o${++counter}`;
        if (file.size > input.maxFileBytes) {
          next.push({ id, file, error: errorText("file_too_large") });
          continue;
        }
        const kind = detectFileKind(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
        if (!kind || !(input.kinds as string[]).includes(kind)) next.push({ id, file, error: format(common.errors.wrong_format, { formats: FORMATS }) });
        else next.push({ id, file, kind });
      }
      setItems((list) => [...list.map((x) => ({ ...x, output: undefined })), ...next]);
    },
    [common.errors.wrong_format, errorText, input.kinds, input.maxFileBytes, input.maxFiles, items.length],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void add(handed));
    // Handed-off files are taken once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // A small copy of the first image, decoded once, is the preview background.
  const firstValid = items.find((x) => x.kind && !x.error);
  const firstFile = firstValid?.file;
  useEffect(() => {
    let cancelled = false;
    if (!firstFile) {
      queueMicrotask(() => setPreview(null));
      return;
    }
    void createImageBitmap(firstFile, { imageOrientation: "from-image" })
      .then((bitmap) => {
        const k = Math.min(1, PREVIEW_SIDE / Math.max(bitmap.width, bitmap.height));
        const c = makeCanvas(bitmap.width * k, bitmap.height * k);
        const ctx = c.getContext("2d")!;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, 0, 0, c.width, c.height);
        bitmap.close();
        if (!cancelled) setPreview(c);
      })
      .catch(() => {
        if (!cancelled) setItems((list) => list.map((x) => (x.file === firstFile ? { ...x, kind: undefined, error: errorText("corrupt_image") } : x)));
      });
    return () => {
      cancelled = true;
    };
  }, [firstFile, errorText]);

  // Redraw the preview whenever a setting changes.
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !preview) return;
    canvas.width = preview.width;
    canvas.height = preview.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(preview, 0, 0);
    if (overlay && ready) drawOverlay(ctx, { width: preview.width, height: preview.height }, overlay, layout);
  });

  const finished = items.some((x) => x.output);
  useEffect(() => {
    if (finished) headingRef.current?.focus();
  }, [finished]);

  async function chooseLogo(file: File | undefined) {
    if (!file) return;
    setLogoError(null);
    if (file.size > LOGO_MAX_BYTES) return setLogoError(format(common.errors.file_too_large, { size: formatBytes(LOGO_MAX_BYTES, locale) }));
    const kind = detectFileKind(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
    if (!kind || !LOGO_KINDS.includes(kind)) return setLogoError(format(common.errors.wrong_format, { formats: FORMATS }));
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) {
        bitmap.close();
        return setLogoError(errorText("image_too_large"));
      }
      if (logo) {
        logo.bitmap.close();
        URL.revokeObjectURL(logo.url);
      }
      setLogo({ name: file.name, bitmap, url: URL.createObjectURL(file) });
      setItems((list) => list.map((x) => ({ ...x, output: undefined })));
    } catch {
      setLogoError(common.errors.corrupt_image);
    }
  }

  async function run() {
    if (!overlay || !ready) return;
    setRunning(true);
    revoke();
    const out: Item[] = [];
    for (const item of items) {
      if (!item.kind || (item.error && !item.output)) {
        out.push(item);
        continue;
      }
      const fmt = overlayFormat(item.kind);
      try {
        const r = await renderImage(item.file, fmt, overlay, layout);
        const real: OutputFormat = r.blob.type === "image/webp" ? "webp" : r.blob.type === "image/jpeg" ? "jpeg" : "png";
        const url = URL.createObjectURL(r.blob);
        urls.current.push(url);
        out.push({ ...item, error: undefined, output: { url, name: outputFileName(item.file.name, real, ui.suffix), size: r.blob.size, width: r.width, height: r.height, blob: r.blob } });
      } catch (err) {
        out.push({ ...item, output: undefined, error: errorText(ToolError.from(err).code) });
      }
    }
    const done = out.filter((x) => x.output);
    if (done.length > 1) {
      const seen = new Map<string, number>();
      const files = await Promise.all(
        done.map(async (x) => {
          const n = (seen.get(x.output!.name) ?? 0) + 1;
          seen.set(x.output!.name, n);
          const name = n > 1 ? x.output!.name.replace(/(\.[^.]+)$/, `-${n}$1`) : x.output!.name;
          return { name, bytes: new Uint8Array(await x.output!.blob.arrayBuffer()) };
        }),
      );
      const url = URL.createObjectURL(new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
      urls.current.push(url);
      setZip({ url, name: `${ui.zipName}.zip` });
    } else setZip(null);
    setItems(out);
    setRunning(false);
    if (done.length) recordRecent(slug);
  }

  const set = <K extends keyof Layout>(key: K, value: Layout[K]) => {
    setLayout((l) => ({ ...l, [key]: value }));
    setItems((list) => (list.some((x) => x.output) ? list.map((x) => ({ ...x, output: undefined })) : list));
  };
  const setT = <K extends keyof typeof text>(key: K, value: (typeof text)[K]) => {
    setText((s) => ({ ...s, [key]: value }));
    setItems((list) => (list.some((x) => x.output) ? list.map((x) => ({ ...x, output: undefined })) : list));
  };
  const first = items.find((x) => x.output)?.output;
  const valid = items.filter((x) => x.kind && !x.error).length;
  const slider = (id: string, label: string, value: number, min: number, max: number, onChange: (v: number) => void, unit = "%") => (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}: <span className="tabular-nums">{value}{unit}</span>
      </label>
      <input id={id} type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--color-accent)] block w-full" />
    </div>
  );

  return (
    <div className="space-y-4">
      <FileDropzone
        title={ui.dropTitle}
        buttonLabel={ui.addFiles}
        accept={(input.kinds as string[]).map((k) => `image/${k}`).join(",")}
        hint={t.accepted}
        compact={items.length > 0}
        disabled={running}
        onFiles={(f) => void add(f)}
      />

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
              <li key={item.id} className="flex items-center gap-3 px-4 py-3" data-testid="overlay-item">
                {item.output ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.output.url} alt="" className="border-border size-10 shrink-0 rounded border object-contain" />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className={`text-xs ${item.error ? "text-danger" : "text-muted"}`}>
                    {item.error ? item.error : item.output ? `${item.output.width} × ${item.output.height} px · ${formatBytes(item.output.size, locale)}` : formatBytes(item.file.size, locale)}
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
            <div className="grid gap-5 md:grid-cols-[minmax(0,3fr)_minmax(14rem,2fr)]">
              <div className="space-y-2 md:sticky md:top-20 md:self-start">
                <p className="text-sm font-semibold">{t.preview}</p>
                <div className={`flex justify-center overflow-hidden rounded-lg ${CHECKER}`}>
                  {preview ? (
                    <canvas ref={previewRef} role="img" aria-label={t.previewLabel} className="block h-auto max-h-[70vh] max-w-full object-contain" data-testid="overlay-preview" />
                  ) : (
                    <div className="bg-surface-2 h-48 w-full animate-pulse" aria-hidden="true" />
                  )}
                </div>
                {valid > 1 && <p className="text-muted text-xs">{format(t.previewFirst, { count: valid })}</p>}
              </div>

              <div className="space-y-4">
                {mode === "text" ? (
                  <>
                    <div className="space-y-1">
                      <label htmlFor={ids.text} className="text-sm font-semibold">
                        {t.text}
                      </label>
                      <textarea id={ids.text} rows={2} value={text.value} onChange={(e) => setT("value", e.target.value)} className="input w-full resize-y" maxLength={500} data-testid="overlay-text" />
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="space-y-1">
                        <label htmlFor={ids.font} className="text-sm font-semibold">
                          {t.font}
                        </label>
                        <select id={ids.font} value={text.font} onChange={(e) => setT("font", e.target.value as FontKey)} className="input block">
                          {(Object.keys(FONTS) as FontKey[]).map((f) => (
                            <option key={f} value={f}>
                              {t.fonts[f]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <label className="flex min-h-10 items-center gap-2 text-sm">
                        <input type="checkbox" checked={text.bold} onChange={(e) => setT("bold", e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                        {t.bold}
                      </label>
                    </div>
                    {slider(ids.size, t.textSize, text.size, 1, 30, (v) => setT("size", v))}
                    <div className="flex flex-wrap items-center gap-4">
                      <label htmlFor={ids.color} className="flex items-center gap-2 text-sm font-semibold">
                        {t.color}
                        <input id={ids.color} type="color" value={text.color} onChange={(e) => setT("color", e.target.value)} className="border-border h-9 w-12 cursor-pointer rounded border" />
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={text.outline} onChange={(e) => setT("outline", e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                        {t.outline}
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="space-y-2">
                      <p className="text-sm font-semibold">{t.logo}</p>
                      <div className="flex items-center gap-3">
                        {logo && (
                          <div className={`flex size-14 shrink-0 items-center justify-center overflow-hidden rounded ${CHECKER}`}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={logo.url} alt="" className="max-h-14 max-w-14 object-contain" />
                          </div>
                        )}
                        <label htmlFor={ids.logo} className="btn btn-secondary cursor-pointer">
                          <ImagePlus size={18} aria-hidden="true" /> {logo ? t.changeLogo : t.chooseLogo}
                        </label>
                        <input
                          id={ids.logo}
                          type="file"
                          accept={LOGO_KINDS.map((k) => `image/${k}`).join(",")}
                          className="sr-only"
                          data-testid="logo-input"
                          onChange={(e) => {
                            void chooseLogo(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                      </div>
                      {logo && <p className="text-muted truncate text-xs">{logo.name}</p>}
                      <p className="text-muted text-xs">{t.logoHint}</p>
                      {logoError && (
                        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="overlay-error">
                          <CircleAlert size={18} aria-hidden="true" /> {logoError}
                        </p>
                      )}
                    </div>
                    {slider(ids.logoWidth, t.logoWidth, logoWidth, 2, 100, (v) => {
                      setLogoWidth(v);
                      setItems((list) => (list.some((x) => x.output) ? list.map((x) => ({ ...x, output: undefined })) : list));
                    })}
                  </>
                )}

                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={layout.tile} onChange={(e) => set("tile", e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                  {t.tile}
                </label>
                {!layout.tile ? (
                  <>
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-semibold">{t.position}</legend>
                      <div className="grid w-fit grid-cols-3 gap-1" data-testid="overlay-anchors">
                        {ANCHORS.map((a) => (
                          <label key={a} title={t.anchors[a]} className={`border-border flex size-10 cursor-pointer items-center justify-center rounded border ${layout.anchor === a ? "bg-accent/15 border-accent" : "hover:bg-surface-2"}`}>
                            <input type="radio" name={ids.anchor} checked={layout.anchor === a} onChange={() => set("anchor", a)} className="peer sr-only" aria-label={t.anchors[a]} />
                            <span className={`block size-2.5 rounded-full peer-focus-visible:ring-2 ${layout.anchor === a ? "bg-accent" : "bg-muted/50"}`} aria-hidden="true" />
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    {slider(ids.margin, t.margin, layout.margin, 0, 20, (v) => set("margin", v))}
                  </>
                ) : (
                  slider(ids.gap, t.gap, layout.gap, 0, 50, (v) => set("gap", v))
                )}
                {slider(ids.opacity, t.opacity, layout.opacity, 5, 100, (v) => set("opacity", v))}
                {slider(ids.rotation, t.rotation, layout.rotation, -90, 90, (v) => set("rotation", v), "°")}
                <p className="text-muted text-xs">{t.formatNote}</p>
                <button type="button" className="btn btn-primary w-full px-6" onClick={run} disabled={!ready || running} data-testid="overlay-run">
                  {running ? t.working : ui.action}
                </button>
                {mode === "logo" && !logo && <p className="text-muted text-xs">{t.needLogo}</p>}
                {mode === "text" && !ready && <p className="text-muted text-xs">{t.needText}</p>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AddTextToImageTool(props: ToolUiProps) {
  return <OverlayTool {...props} mode="text" />;
}

export function AddImageWatermarkTool(props: ToolUiProps) {
  return <OverlayTool {...props} mode="logo" />;
}
