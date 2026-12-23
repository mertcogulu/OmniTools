"use client";

/**
 * Image to Base64, Base64 to image and the image color picker. Everything is
 * read in this browser; pasted text is decoded locally and checked by content.
 */
import { CircleAlert, Download, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { toHex, toHslString, toRgbString, type RGBA } from "@/tools/color/color";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { base64Length, bytesToBase64, detectImageType, IMAGE_EXTENSION, IMAGE_MIME, parseBase64Image, snippet, SNIPPET_FORMATS, type ImageType, type SnippetFormat } from "./base64";
import { MAX_INPUT_PIXELS } from "./shared/geometry";

type C = Messages["common"]["imageData"];
type Size = { width: number; height: number };

const TYPE_LABEL: Record<ImageType, string> = { png: "PNG", jpeg: "JPG", gif: "GIF", webp: "WebP", bmp: "BMP", ico: "ICO", avif: "AVIF", svg: "SVG" };
const checker = "bg-[conic-gradient(#ccc_25%,#fff_0_50%,#ccc_0_75%,#fff_0)] bg-[length:16px_16px]";

/** Natural size of an image URL, or null when the browser can't show it. */
function measure(url: string): Promise<Size | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** A blob URL that is revoked when replaced or unmounted. */
function useObjectUrl() {
  const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<string | null>(null);
  const set = useCallback((blob: Blob | null) => {
    if (ref.current) URL.revokeObjectURL(ref.current);
    ref.current = blob ? URL.createObjectURL(blob) : null;
    setUrl(ref.current);
  }, []);
  useEffect(() => () => void (ref.current && URL.revokeObjectURL(ref.current)), []);
  return [url, set] as const;
}

/** One image picked from disk (or handed off from the home page). */
function useOneFile(slug: string, onFile: (file: File) => void) {
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => onFile(handed));
  }, [slug, onFile]);
}

function ImageFacts({ c, type, size, bytes, extra }: { c: C; type: ImageType; size: Size | null; bytes: number; extra?: string }) {
  const { locale } = useI18n();
  return (
    <p className="text-muted text-sm" data-testid="image-facts">
      {TYPE_LABEL[type]} · {size ? `${size.width} × ${size.height} px · ` : ""}
      {formatBytes(bytes, locale)}
      {extra ? ` · ${extra}` : ""}
      {!size && type === "svg" ? ` · ${c.svgNoSize}` : ""}
    </p>
  );
}

/* ------------------------------ Image → Base64 ------------------------------ */

type Encoded = { name: string; type: ImageType; size: Size | null; bytes: number; base64: string };

export function ImageToBase64Tool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["image-to-base64"]).ui;
  const { common, locale } = useI18n();
  const c = common.imageData;
  const [url, setUrl] = useObjectUrl();
  const [state, setState] = useState<Encoded | { error: string } | null>(null);
  const [fmt, setFmt] = useState<SnippetFormat>("data-uri");
  const [alt, setAlt] = useState("");
  const altId = useId();

  const load = useCallback(
    async (file: File) => {
      setUrl(null);
      if (file.size > input.maxFileBytes) {
        setState({ error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const type = detectImageType(bytes);
      if (!type) {
        setState({ error: c.notImage });
        return;
      }
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: IMAGE_MIME[type] });
      const preview = URL.createObjectURL(blob);
      const size = await measure(preview);
      URL.revokeObjectURL(preview);
      setUrl(blob);
      setAlt(file.name.replace(/\.[^.]+$/, ""));
      setState({ name: file.name, type, size, bytes: bytes.length, base64: bytesToBase64(bytes) });
      recordRecent(slug);
    },
    [c.notImage, common.errors.file_too_large, input.maxFileBytes, locale, setUrl, slug],
  );
  useOneFile(slug, load);

  const done = state && "base64" in state ? state : null;
  const text = done ? snippet(fmt, done.base64, IMAGE_MIME[done.type], done.size, alt) : "";

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFile} multiple={false} accept="image/*,.svg,.ico,.avif" hint={c.accepted} compact={!!done} onFiles={(f) => f[0] && load(f[0])} />
      {state && "error" in state && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="b64-error">
          <CircleAlert size={18} aria-hidden="true" /> {state.error}
        </p>
      )}
      {done && url && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <div className={`flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg ${checker}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview */}
              <img src={url} alt="" className="max-h-full max-w-full object-contain" />
            </div>
            <div className="min-w-0">
              <p className="truncate font-medium" title={done.name}>
                {done.name}
              </p>
              <ImageFacts c={c} type={done.type} size={done.size} bytes={done.bytes} extra={format(c.base64Size, { size: formatBytes(base64Length(done.bytes), locale) })} />
            </div>
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">{c.formatLabel}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {SNIPPET_FORMATS.map((f) => (
                <label key={f} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="b64-format" checked={fmt === f} onChange={() => setFmt(f)} className="accent-[var(--color-accent)] size-4" />
                  {c.formats[f]}
                </label>
              ))}
            </div>
          </fieldset>
          {(fmt === "html" || fmt === "markdown") && (
            <div className="max-w-sm">
              <label htmlFor={altId} className="text-sm font-semibold">
                {c.alt}
              </label>
              <input id={altId} className="input mt-1 w-full" value={alt} onChange={(e) => setAlt(e.target.value.slice(0, 300))} />
            </div>
          )}
          <Output label={ui.resultTitle} text={text} testId="b64-output" download={{ name: sanitizeFileName(`${done.name.replace(/\.[^.]+$/, "")}-base64`, ".txt", "image-base64"), label: common.actions.download }} />
          {done.bytes > 100 * 1024 && <p className="text-muted text-xs">{c.largeNote}</p>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Base64 → image ------------------------------ */

export function Base64ToImageTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["base64-to-image"]).ui;
  const { common, locale } = useI18n();
  const c = common.imageData;
  const [text, setText] = useState("");
  const [url, setUrl] = useObjectUrl();
  const [size, setSize] = useState<Size | null>(null);
  const [broken, setBroken] = useState(false);
  const inputId = useId();
  const tooLong = text.length > input.maxChars;
  const parsed = useMemo(() => (tooLong ? null : parseBase64Image(text)), [text, tooLong]);
  const ok = parsed?.ok ? parsed : null;

  useEffect(() => {
    let cancelled = false;
    const blob = ok ? new Blob([ok.bytes as Uint8Array<ArrayBuffer>], { type: IMAGE_MIME[ok.type] }) : null;
    setUrl(blob);
    queueMicrotask(() => {
      setSize(null);
      setBroken(false);
    });
    if (blob) {
      const probe = URL.createObjectURL(blob);
      measure(probe).then((s) => {
        URL.revokeObjectURL(probe);
        if (cancelled) return;
        setSize(s);
        // SVGs without a size still display; other formats that fail to load are damaged.
        setBroken(!s && ok!.type !== "svg");
      });
      recordRecent(slug);
    }
    return () => {
      cancelled = true;
    };
  }, [ok, setUrl, slug]);

  const name = ok ? `image${IMAGE_EXTENSION[ok.type]}` : "";
  const mismatch = ok && ok.declared && ok.declared !== IMAGE_MIME[ok.type] && !(ok.declared === "image/jpg" && ok.type === "jpeg") && !(ok.declared === "image/vnd.microsoft.icon" && ok.type === "ico");

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <label htmlFor={inputId} className="text-sm font-semibold">
            {ui.inputLabel}
          </label>
          {text && (
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={() => setText("")}>
              <RotateCcw size={16} aria-hidden="true" /> {common.actions.clearAll}
            </button>
          )}
        </div>
        <textarea
          id={inputId}
          className="input min-h-40 w-full resize-y py-2 font-mono text-sm break-all"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="data:image/png;base64,iVBORw0KGgo…"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          aria-invalid={!!parsed && !parsed.ok && parsed.error !== "empty"}
          data-testid="text-input"
        />
        <p className="text-muted text-xs">{c.pasteHint}</p>
      </div>

      {tooLong && (
        <p role="alert" className="text-danger text-sm" data-testid="b64-error">
          {format(c.tooLong, { count: input.maxChars.toLocaleString(locale) })}
        </p>
      )}
      {parsed && !parsed.ok && parsed.error !== "empty" && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="b64-error">
          <CircleAlert size={18} aria-hidden="true" /> {parsed.error === "invalid" ? c.invalid : c.notImage}
        </p>
      )}

      {ok && url && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <div className={`flex max-h-[60vh] items-center justify-center overflow-auto rounded-lg p-2 ${checker}`}>
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview */}
            <img src={url} alt={ui.previewAlt} className="max-h-[56vh] max-w-full object-contain" data-testid="b64-preview" />
          </div>
          <ImageFacts c={c} type={ok.type} size={size} bytes={ok.bytes.length} />
          {mismatch && (
            <p className="text-muted text-sm" data-testid="b64-mismatch">
              {format(c.mismatch, { declared: ok.declared!, actual: TYPE_LABEL[ok.type] })}
            </p>
          )}
          {broken && (
            <p role="alert" className="text-danger text-sm">
              {c.damaged}
            </p>
          )}
          <a href={url} download={name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {format(ui.download, { name })}
          </a>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Color picker ------------------------------ */

const MAX_PICKED = 24;
type Pick = { x: number; y: number; color: RGBA };

const colorAt = (data: Uint8ClampedArray, width: number, x: number, y: number): RGBA => {
  const i = (y * width + x) * 4;
  return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: Math.round((data[i + 3]! / 255) * 100) / 100 };
};

function ColorRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted w-12 shrink-0 text-xs font-semibold">{label}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-sm" data-testid={`picked-${label.toLowerCase()}`}>
        {value}
      </code>
      <CopyButton text={value} />
    </div>
  );
}

export function ColorPickerTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["image-color-picker"]).ui;
  const { common, locale } = useI18n();
  const c = common.imageData;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pixelsRef = useRef<ImageData | null>(null);
  const [image, setImage] = useState<{ name: string; size: Size } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [current, setCurrent] = useState<Pick | null>(null);
  const [picked, setPicked] = useState<Pick[]>([]);

  const load = useCallback(
    async (file: File) => {
      setError(null);
      if (file.size > input.maxFileBytes) {
        setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
        return;
      }
      try {
        const type = detectImageType(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
        if (!type || type === "svg") throw new Error("type");
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) {
          bitmap.close();
          setError(common.errors.image_too_large);
          return;
        }
        const canvas = canvasRef.current!;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0);
        pixelsRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
        bitmap.close();
        const centre = { x: Math.floor(canvas.width / 2), y: Math.floor(canvas.height / 2) };
        setImage({ name: file.name, size: { width: canvas.width, height: canvas.height } });
        setCursor(centre);
        setCurrent({ ...centre, color: colorAt(pixelsRef.current.data, canvas.width, centre.x, centre.y) });
        recordRecent(slug);
      } catch {
        setImage(null);
        pixelsRef.current = null;
        setError(c.notImage);
      }
    },
    [c.notImage, common.errors.file_too_large, common.errors.image_too_large, input.maxFileBytes, locale, slug],
  );
  useOneFile(slug, load);

  const sample = (x: number, y: number): Pick | null => {
    const px = pixelsRef.current;
    if (!px) return null;
    const cx = Math.min(px.width - 1, Math.max(0, x));
    const cy = Math.min(px.height - 1, Math.max(0, y));
    return { x: cx, y: cy, color: colorAt(px.data, px.width, cx, cy) };
  };
  const fromPointer = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = pixelsRef.current!;
    return sample(Math.floor(((e.clientX - rect.left) / rect.width) * px.width), Math.floor(((e.clientY - rect.top) / rect.height) * px.height));
  };
  const keep = (p: Pick) => setPicked((list) => [p, ...list.filter((q) => toHex(q.color) !== toHex(p.color))].slice(0, MAX_PICKED));
  const onKey = (e: KeyboardEvent<HTMLCanvasElement>) => {
    if (!cursor) return;
    const step = e.shiftKey ? 10 : 1;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (move[e.key]) {
      e.preventDefault();
      const p = sample(cursor.x + move[e.key]![0], cursor.y + move[e.key]![1]);
      if (p) {
        setCursor({ x: p.x, y: p.y });
        setCurrent(p);
      }
    } else if ((e.key === "Enter" || e.key === " ") && current) {
      e.preventDefault();
      keep(current);
    }
  };

  const shown = current?.color;
  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFile} multiple={false} accept="image/*" hint={c.rasterAccepted} compact={!!image} onFiles={(f) => f[0] && load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="picker-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      <div className={image ? "space-y-4" : "hidden"}>
        <div className="card p-2 sm:p-3">
          <div className={`relative mx-auto w-fit max-w-full ${checker}`}>
            <canvas
              ref={canvasRef}
              tabIndex={0}
              className="block max-h-[70vh] max-w-full cursor-crosshair touch-none focus-visible:outline-2"
              style={image ? { aspectRatio: `${image.size.width} / ${image.size.height}` } : undefined}
              aria-label={ui.canvasLabel}
              aria-describedby="picker-help"
              onPointerMove={(e) => {
                if (e.pointerType === "mouse") {
                  const p = fromPointer(e);
                  if (p) setCurrent(p);
                }
              }}
              onPointerDown={(e) => {
                const p = fromPointer(e);
                if (p) {
                  setCursor({ x: p.x, y: p.y });
                  setCurrent(p);
                  keep(p);
                }
              }}
              onKeyDown={onKey}
              data-testid="picker-canvas"
            />
            {image && cursor && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#000]"
                style={{ left: `${((cursor.x + 0.5) / image.size.width) * 100}%`, top: `${((cursor.y + 0.5) / image.size.height) * 100}%` }}
              />
            )}
          </div>
          <p id="picker-help" className="text-muted mt-2 text-xs">
            {ui.help}
          </p>
        </div>
        <div className="space-y-4">
          {shown && current && (
            <div className="card space-y-3 p-4" aria-live="polite" data-testid="picker-current">
              <div className="flex items-center gap-3">
                <div className={`size-12 shrink-0 overflow-hidden rounded-lg border ${checker}`}>
                  <div className="size-full" style={{ background: toRgbString(shown) }} />
                </div>
                <p className="text-muted text-xs">{format(c.at, { x: current.x, y: current.y })}</p>
              </div>
              <ColorRow label="HEX" value={toHex(shown)} />
              <ColorRow label="RGB" value={toRgbString(shown)} />
              <ColorRow label="HSL" value={toHslString(shown)} />
            </div>
          )}
          {picked.length > 0 && (
            <div className="card space-y-3 p-4">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold">{ui.picked}</p>
                <div className="ml-auto flex items-center gap-1">
                  <CopyButton text={picked.map((p) => toHex(p.color)).join("\n")} label={ui.copyAll} />
                  <button type="button" className="btn btn-ghost min-h-9 px-2" onClick={() => setPicked([])} aria-label={common.actions.clearAll} title={common.actions.clearAll}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <ul className="flex flex-wrap gap-2" data-testid="picked-list">
                {picked.map((p) => (
                  <li key={toHex(p.color)}>
                    <button
                      type="button"
                      className={`block size-9 overflow-hidden rounded-lg border ${checker}`}
                      onClick={() => setCurrent(p)}
                      title={toHex(p.color)}
                      aria-label={toHex(p.color)}
                      data-testid="picked-swatch"
                    >
                      <span className="block size-full" style={{ background: toRgbString(p.color) }} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
