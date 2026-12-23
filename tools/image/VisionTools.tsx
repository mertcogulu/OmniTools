"use client";

/** Colour-blindness simulator and dominant colours. Images are read and processed in this browser. */
import { CircleAlert, Download } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { toHex } from "@/tools/color/color";
import { Slider } from "@/tools/css/CssTools";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber } from "@/tools/units/units";
import { Output } from "@/tools/web/SeoTools";
import { detectImageType } from "./base64";
import { MAX_INPUT_PIXELS } from "./shared/geometry";
import { DEFICIENCIES, dominantColors, simulate, type Deficiency, type Dominant } from "./vision";

type Ui = Record<string, string> & { kinds?: Record<string, string> };
const checker = "bg-[conic-gradient(#ccc_25%,#fff_0_50%,#ccc_0_75%,#fff_0)] bg-[length:16px_16px]";

/** Reads one image file into a bitmap, with the usual size and type checks; also takes hand-offs. */
function useImageFile(slug: string, input: FileInputSpec, onBitmap: (bitmap: ImageBitmap, name: string) => void) {
  const { common, locale } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (file: File) => {
      setError(null);
      if (file.size > input.maxFileBytes) {
        setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
        return;
      }
      try {
        const type = detectImageType(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
        if (!type || type === "svg" || type === "ico" || type === "avif") throw new Error("type");
        const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
        if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) {
          bitmap.close();
          setError(common.errors.image_too_large);
          return;
        }
        onBitmap(bitmap, file.name);
        recordRecent(slug);
      } catch {
        setError(common.imageData.notImage);
      }
    },
    [common, input.maxFileBytes, locale, onBitmap, slug],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => load(handed));
  }, [slug, load]);
  return { load, error };
}

function ErrorLine({ error, testId }: { error: string | null; testId: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" /> {error}
    </p>
  );
}

/* ---------- T373 colour-blindness simulator ---------- */

export function ColorBlindnessTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as unknown as { ui: Ui }).ui;
  const { common } = useI18n();
  const original = useRef<HTMLCanvasElement>(null);
  const simulated = useRef<HTMLCanvasElement>(null);
  const pixels = useRef<ImageData | null>(null);
  const [image, setImage] = useState<{ name: string; width: number; height: number } | null>(null);
  const [kind, setKind] = useState<Deficiency>("deuteranopia");
  const [url, setUrl] = useState<string | null>(null);
  const kindId = useId();

  const onBitmap = useCallback((bitmap: ImageBitmap, name: string) => {
    const c = original.current!;
    c.width = bitmap.width;
    c.height = bitmap.height;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(bitmap, 0, 0);
    pixels.current = ctx.getImageData(0, 0, c.width, c.height);
    bitmap.close();
    setImage({ name, width: c.width, height: c.height });
  }, []);
  const { load, error } = useImageFile(slug, input, onBitmap);

  // Redraw the simulation whenever the image or the deficiency changes.
  useEffect(() => {
    const src = pixels.current;
    const out = simulated.current;
    if (!image || !src || !out) return;
    const copy = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
    simulate(copy.data, kind);
    out.width = src.width;
    out.height = src.height;
    out.getContext("2d")!.putImageData(copy, 0, 0);
    let cancelled = false;
    let made: string | null = null;
    out.toBlob((blob) => {
      if (cancelled || !blob) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }, "image/png");
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [image, kind]);

  const fileName = sanitizeFileName(`${image ? image.name.replace(/\.[^.]+$/, "") : "image"}-${kind}`, ".png", "image");
  const ratio = image ? { aspectRatio: `${image.width} / ${image.height}` } : undefined;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept="image/*" hint={common.imageData.rasterAccepted} compact={!!image} onFiles={(f) => f[0] && load(f[0])} />
      <ErrorLine error={error} testId="cvd-error" />
      <div className={image ? "space-y-4" : "hidden"}>
        <div className="card flex flex-wrap items-end gap-4 p-4 sm:p-5">
          <div className="min-w-56 flex-1">
            <label htmlFor={kindId} className="text-sm font-semibold">
              {ui.kind}
            </label>
            <select id={kindId} className="input mt-1 w-full" value={kind} onChange={(e) => setKind(e.target.value as Deficiency)} data-testid="cvd-kind">
              {DEFICIENCIES.map((k) => (
                <option key={k} value={k}>
                  {ui.kinds?.[k]}
                </option>
              ))}
            </select>
          </div>
          <a href={url ?? undefined} download={fileName} className={`btn btn-primary min-h-11 px-4 ${url ? "" : "pointer-events-none opacity-50"}`} aria-disabled={!url} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </a>
        </div>
        <p className="text-muted text-sm" data-testid="cvd-about">
          {ui[`about_${kind}`]}
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <figure className="card space-y-2 p-2 sm:p-3">
            <canvas ref={original} className={`block h-auto w-full ${checker}`} style={ratio} role="img" aria-label={ui.original} />
            <figcaption className="text-muted text-center text-sm">{ui.original}</figcaption>
          </figure>
          <figure className="card space-y-2 p-2 sm:p-3">
            <canvas ref={simulated} className={`block h-auto w-full ${checker}`} style={ratio} role="img" aria-label={format(ui.simulatedLabel!, { kind: ui.kinds?.[kind] ?? kind })} data-testid="cvd-canvas" />
            <figcaption className="text-muted text-center text-sm">{ui.kinds?.[kind]}</figcaption>
          </figure>
        </div>
        <p className="text-muted text-xs">{ui.method}</p>
      </div>
    </div>
  );
}

/* ---------- T374 dominant colours ---------- */

const SAMPLE_SIDE = 400;

export function DominantColorsTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as unknown as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const thumb = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<{ name: string; data: Uint8ClampedArray; width: number; height: number } | null>(null);
  const [count, setCount] = useState(6);

  const onBitmap = useCallback((bitmap: ImageBitmap, name: string) => {
    // Sample from a small copy: the main colours don't change, and k-means stays fast.
    const scale = Math.min(1, SAMPLE_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const c = thumb.current!;
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    setImage({ name, data: ctx.getImageData(0, 0, w, h).data, width: w, height: h });
  }, []);
  const { load, error } = useImageFile(slug, input, onBitmap);
  const colors: Dominant[] = useMemo(() => (image ? dominantColors(image.data, count) : []), [image, count]);
  const css = colors.length ? `:root {\n${colors.map((c, i) => `  --dominant-${i + 1}: ${toHex({ ...c, a: 1 })};`).join("\n")}\n}` : "";

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept="image/*" hint={common.imageData.rasterAccepted} compact={!!image} onFiles={(f) => f[0] && load(f[0])} />
      <ErrorLine error={error} testId="dom-error" />
      <div className={image ? "grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]" : "hidden"}>
        <div className="card space-y-3 self-start p-2 sm:p-3">
          <canvas ref={thumb} className={`block h-auto w-full ${checker}`} style={image ? { aspectRatio: `${image.width} / ${image.height}` } : undefined} role="img" aria-label={ui.imageLabel} />
          <div className="px-2 pb-2">
            <Slider label={ui.count!} value={count} onChange={setCount} min={2} max={10} testId="dom-count" />
          </div>
        </div>
        <div className="card space-y-4 p-4 sm:p-5">
          {image && colors.length === 0 && <p className="text-muted">{ui.transparent}</p>}
          <div className="flex h-10 overflow-hidden rounded-lg" aria-hidden="true">
            {colors.map((c, i) => (
              <div key={i} style={{ background: toHex({ ...c, a: 1 }), flexGrow: c.share }} />
            ))}
          </div>
          <ol className="divide-border divide-y" data-testid="dom-colors">
            {colors.map((c, i) => {
              const hex = toHex({ ...c, a: 1 });
              return (
                <li key={i} className="flex items-center gap-3 py-2">
                  <span className="border-border-strong size-10 shrink-0 rounded-md border" style={{ background: hex }} aria-hidden="true" />
                  <span className="flex flex-1 items-center gap-1 font-mono font-semibold">
                    {hex}
                    <CopyButton text={hex} />
                  </span>
                  <span className="text-muted text-sm tabular-nums">{formatNumber(Math.round(c.share * 1000) / 10, locale)}%</span>
                </li>
              );
            })}
          </ol>
          {css && <Output label={ui.css!} text={css} testId="css-output" download={{ name: "dominant-colors.css", label: ui.downloadCss!, type: "text/css;charset=utf-8" }} />}
          <p className="text-muted text-xs">{ui.method}</p>
        </div>
      </div>
    </div>
  );
}
