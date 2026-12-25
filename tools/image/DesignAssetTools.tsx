"use client";

/** SVG optimizer, favicon generator, social media image resizer and Open Graph image maker. Everything runs in this browser. */
import { CircleAlert, Download, FileText, X } from "lucide-react";
import { zipSync } from "fflate";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec, TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { Slider } from "@/tools/css/CssTools";
import { CopyButton } from "@/tools/math/fields";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { detectImageType } from "./base64";
import { encodeDib, writeIco } from "./ico";
import { MAX_INPUT_PIXELS } from "./shared/geometry";
import { containRect, coverRect, FAVICON_PNGS, faviconHtml, fitFontSize, ICO_SIZES, ogTags, SOCIAL_PRESETS, webManifest, wrapText, type SocialPresetId } from "./social";
import { DEFAULT_SVGO, optimizeSvg, SvgError, withPixelSize, type SvgoOptions } from "./svg-optimize";

type Ui = Record<string, string> & { presets?: Record<string, string>; options?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const checker = "bg-[conic-gradient(#ccc_25%,#fff_0_50%,#ccc_0_75%,#fff_0)] bg-[length:16px_16px]";

function save(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function toBlob(canvas: HTMLCanvasElement, type = "image/png", quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), type, quality));
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  return [c, ctx];
}

/** Draws a source region scaled down in halving steps, so large photos stay smooth at small sizes. */
function drawScaled(ctx: CanvasRenderingContext2D, src: CanvasImageSource & { width: number; height: number }, s: { x: number; y: number; w: number; h: number }, d: { x: number; y: number; w: number; h: number }) {
  let source: CanvasImageSource = src;
  let { x: sx, y: sy, w: sw, h: sh } = s;
  while (sw > d.w * 2 && sh > d.h * 2) {
    const [step, sctx] = canvas(Math.ceil(sw / 2), Math.ceil(sh / 2));
    sctx.drawImage(source, sx, sy, sw, sh, 0, 0, step.width, step.height);
    source = step;
    [sx, sy, sw, sh] = [0, 0, step.width, step.height];
  }
  ctx.drawImage(source, sx, sy, sw, sh, d.x, d.y, d.w, d.h);
}

function ErrorLine({ error, testId }: { error: string | null; testId: string }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" /> {error}
    </p>
  );
}

function Color({ label, value, onChange, testId }: { label: string; value: string; onChange: (v: string) => void; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="color" className="mt-1 h-10 w-16 cursor-pointer rounded border border-[var(--color-border)] bg-transparent" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
    </div>
  );
}

function Select<T extends string>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1" value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function TextField({ label, value, onChange, testId, max = 200, area = false }: { label: string; value: string; onChange: (v: string) => void; testId: string; max?: number; area?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {area ? (
        <textarea id={id} className="input mt-1 min-h-20 w-full resize-y py-2" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
      ) : (
        <input id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
      )}
    </div>
  );
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

interface Source {
  image: CanvasImageSource & { width: number; height: number };
  width: number;
  height: number;
  name: string;
}

/** Loads one raster or SVG image (SVG drawn at up to 2048 px), with size and type checks; takes hand-offs too. */
function useSource(slug: string, input: FileInputSpec, allowSvg: boolean) {
  const { common, locale } = useI18n();
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (file: File) => {
      setError(null);
      if (file.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      const name = file.name.replace(/\.[^.]+$/, "") || "image";
      try {
        const type = detectImageType(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
        if (type === "svg" && allowSvg) {
          const sized = withPixelSize(await file.text(), 2048);
          if (!sized) throw new Error("svg-size");
          const url = URL.createObjectURL(new Blob([sized.svg], { type: "image/svg+xml" }));
          try {
            const img = new Image();
            img.src = url;
            await img.decode();
            const [c, ctx] = canvas(sized.width, sized.height);
            ctx.drawImage(img, 0, 0, sized.width, sized.height);
            setSource({ image: c, width: c.width, height: c.height, name });
          } finally {
            URL.revokeObjectURL(url);
          }
        } else {
          if (!type || type === "svg" || type === "ico" || type === "avif") throw new Error("type");
          const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
          if (bitmap.width * bitmap.height > MAX_INPUT_PIXELS) {
            bitmap.close();
            return setError(common.errors.image_too_large);
          }
          setSource({ image: bitmap, width: bitmap.width, height: bitmap.height, name });
        }
        recordRecent(slug);
      } catch {
        setError(common.imageData.notImage);
      }
    },
    [allowSvg, common, input.maxFileBytes, locale, slug],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => load(handed));
  }, [slug, load]);
  return { source, setSource, load, error };
}

/** Shows a canvas's current pixels as an image; re-reads them whenever `version` changes. */
function CanvasPreview({ draw, version, className, alt, testId }: { draw: () => HTMLCanvasElement | null; version: string; className?: string; alt: string; testId?: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const c = draw();
    if (!c) return;
    let url = "";
    let live = true;
    void toBlob(c).then((b) => {
      if (!live) return;
      url = URL.createObjectURL(b);
      setSrc(url);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` captures every input of `draw`
  }, [version]);
  // eslint-disable-next-line @next/next/no-img-element -- local blob preview
  return src ? <img src={src} alt={alt} className={className} data-testid={testId} /> : null;
}

/* ---------- T365 SVG optimizer ---------- */

const SVGO_KEYS = ["removeComments", "removeMetadata", "removeEditorData", "removeXmlDeclaration", "removeDoctype", "keepTitleDesc", "collapseGroups", "shortenColors", "minifyPaths", "pretty"] as const;
const SAMPLE_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: an editor -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="120.000" height="120.000" viewBox="0 0 120.000 120.000">
  <title>Badge</title>
  <metadata>Example</metadata>
  <g inkscape:label="Layer 1">
    <g>
      <circle cx="60.000000" cy="60.000000" r="54.123456" fill="#FFCC00" stroke="#000000" stroke-width="4.000"/>
      <path d="M 36.5 62.25 L 52.0 77.75 L 84.333333 44.666667" fill="none" stroke="#000000" stroke-width="8.0000"/>
    </g>
  </g>
</svg>
`;

export function SvgOptimizerTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const [text, setText] = useState(SAMPLE_SVG);
  const [name, setName] = useState("image");
  const [notice, setNotice] = useState("");
  const [opts, setOpts] = useState<SvgoOptions>(DEFAULT_SVGO);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  useEffect(() => {
    if (text !== SAMPLE_SVG) recordRecent(slug);
  }, [text, slug]);
  const result = useMemo(() => {
    if (!text.trim()) return null;
    try {
      return { ok: true as const, r: optimizeSvg(text, opts) };
    } catch (e) {
      return { ok: false as const, code: e instanceof SvgError ? e.code : "malformed", detail: e instanceof SvgError ? e.detail : "" };
    }
  }, [text, opts]);
  const [urls, setUrls] = useState<{ before: string; after: string } | null>(null);
  useEffect(() => {
    if (!result?.ok) return;
    const before = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
    const after = URL.createObjectURL(new Blob([result.r.output], { type: "image/svg+xml" }));
    queueMicrotask(() => setUrls({ before, after }));
    return () => {
      URL.revokeObjectURL(before);
      URL.revokeObjectURL(after);
    };
  }, [result, text]);
  function change(v: string) {
    setNotice(v.length > input.maxChars ? format(common.textTool.truncated, { chars: input.maxChars.toLocaleString(locale) }) : "");
    setText(v.slice(0, input.maxChars));
  }
  async function open(file: File | undefined) {
    if (!file) return;
    const r = await readTextFile(file);
    if (!r.ok) return setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
    setName(file.name.replace(/\.[^.]+$/, "") || "image");
    change(r.text);
  }
  const pct = result?.ok && result.r.before ? Math.round((1 - result.r.after / result.r.before) * 1000) / 10 : 0;
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={inputId} className="text-sm font-semibold">
            SVG
          </label>
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
              <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
            </button>
            <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => change("")} disabled={!text}>
              <X size={16} aria-hidden="true" /> {common.textTool.clear}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".svg,image/svg+xml"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="text-file-input"
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        <textarea id={inputId} className="input min-h-40 w-full resize-y py-2 font-mono text-xs" value={text} onChange={(e) => change(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-testid="svg-input" />
        {notice && (
          <p role="status" className="text-muted text-sm">
            {notice}
          </p>
        )}
      </div>
      <fieldset className="card grid gap-x-4 p-3 sm:grid-cols-2 sm:p-4">
        <legend className="sr-only">{ui.optionsLabel}</legend>
        {SVGO_KEYS.map((k) => (
          <Check key={k} label={ui.options![k]!} checked={opts[k]} onChange={(v) => setOpts((o) => ({ ...o, [k]: v }))} testId={`svgo-${k}`} />
        ))}
        <div className="sm:col-span-2">
          <Select
            label={ui.precision!}
            value={opts.precision === null ? "keep" : String(opts.precision)}
            onChange={(v) => setOpts((o) => ({ ...o, precision: v === "keep" ? null : Number(v) }))}
            options={[["keep", ui.keepNumbers!], ...[0, 1, 2, 3, 4, 5].map((n) => [String(n), String(n)] as [string, string])]}
            testId="svgo-precision"
          />
        </div>
      </fieldset>
      {result && !result.ok && <ErrorLine error={result.code === "not_svg" ? ui.notSvg! : format(ui.malformed!, { near: result.detail || "?" })} testId="svgo-error" />}
      {result?.ok && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold" data-testid="svgo-summary">
            {format(ui.summary!, { before: formatBytes(result.r.before, locale), after: formatBytes(result.r.after, locale), pct: pct.toLocaleString(locale) })}
          </p>
          <p className="text-muted text-xs" data-testid="svgo-removed">
            {format(ui.removed!, { comments: result.r.removed.comments, metadata: result.r.removed.metadata, editor: result.r.removed.editorItems, groups: result.r.removed.groups })}
          </p>
          {result.r.hasScript && <p className="text-warning text-sm">{ui.scriptNote}</p>}
          {urls && (
            <div className="grid gap-3 sm:grid-cols-2">
              {(["before", "after"] as const).map((k) => (
                <figure key={k} className="space-y-1">
                  <div className={`flex h-48 items-center justify-center rounded-lg border border-[var(--color-border)] p-2 ${checker}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview; SVG in <img> runs no scripts */}
                    <img src={urls[k]} alt={ui[k]} className="max-h-full max-w-full" data-testid={`svgo-${k}`} />
                  </div>
                  <figcaption className="text-muted text-center text-xs">{ui[k]}</figcaption>
                </figure>
              ))}
            </div>
          )}
          <Output label={ui.output!} text={result.r.output} testId="svgo-output" download={{ name: sanitizeFileName(`${name}.min`, ".svg", "image"), label: ui.download!, type: "image/svg+xml" }} />
        </div>
      )}
    </div>
  );
}

/* ---------- T367 favicon generator ---------- */

type Shape = "square" | "rounded" | "circle";
type FontKind = "sans" | "serif" | "mono";
const FONTS: Record<FontKind, string> = { sans: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, Menlo, Consolas, monospace" };

interface IconSpec {
  mode: "image" | "text";
  source: Source | null;
  fit: "fit" | "crop";
  text: string;
  font: FontKind;
  textColor: string;
  bg: string;
  transparent: boolean;
  shape: Shape;
  padding: number;
}

function shapePath(ctx: CanvasRenderingContext2D, size: number, shape: Shape) {
  ctx.beginPath();
  if (shape === "circle") ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  else if (shape === "rounded") ctx.roundRect(0, 0, size, size, size * 0.2);
  else ctx.rect(0, 0, size, size);
}

/** Draws the icon at one size. `opaque` fills transparent backgrounds (Apple shows them black). */
function drawIcon(spec: IconSpec, size: number, opaque = false): HTMLCanvasElement {
  const [c, ctx] = canvas(size, size);
  if (opaque) {
    ctx.fillStyle = spec.transparent ? "#ffffff" : spec.bg;
    ctx.fillRect(0, 0, size, size);
  }
  shapePath(ctx, size, opaque ? "square" : spec.shape);
  if (!spec.transparent) {
    ctx.fillStyle = spec.bg;
    ctx.fill();
  }
  ctx.save();
  shapePath(ctx, size, opaque ? "square" : spec.shape);
  ctx.clip();
  const pad = size * (spec.padding / 100);
  const inner = size - 2 * pad;
  if (spec.mode === "image" && spec.source) {
    const s = spec.source;
    if (spec.fit === "crop") drawScaled(ctx, s.image, coverRect(s.width, s.height, 1, 1), { x: pad, y: pad, w: inner, h: inner });
    else {
      const d = containRect(s.width, s.height, inner, inner);
      drawScaled(ctx, s.image, { x: 0, y: 0, w: s.width, h: s.height }, { x: pad + d.x, y: pad + d.y, w: d.w, h: d.h });
    }
  } else if (spec.mode === "text" && spec.text.trim()) {
    const t = spec.text.trim();
    ctx.fillStyle = spec.textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    let fs = inner;
    ctx.font = `700 ${fs}px ${FONTS[spec.font]}`;
    let m = ctx.measureText(t);
    const height = () => m.actualBoundingBoxAscent + m.actualBoundingBoxDescent || fs * 0.8;
    const k = Math.min(inner / Math.max(1, m.width), inner / Math.max(1, height()));
    fs = Math.max(4, fs * k * 0.95);
    ctx.font = `700 ${fs}px ${FONTS[spec.font]}`;
    m = ctx.measureText(t);
    const asc = m.actualBoundingBoxAscent || fs * 0.7;
    const desc = m.actualBoundingBoxDescent || 0;
    ctx.fillText(t, size / 2, size / 2 + (asc - desc) / 2);
  }
  ctx.restore();
  return c;
}

export function FaviconGeneratorTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { source, load, error } = useSource(slug, input, true);
  const [mode, setMode] = useState<"image" | "text">("text");
  const [fit, setFit] = useState<"fit" | "crop">("fit");
  const [text, setText] = useState("T");
  const [font, setFont] = useState<FontKind>("sans");
  const [textColor, setTextColor] = useState("#ffffff");
  const [bg, setBg] = useState("#4f46e5");
  const [transparent, setTransparent] = useState(false);
  const [shape, setShape] = useState<Shape>("rounded");
  const [padding, setPadding] = useState(10);
  const [appName, setAppName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [loaded, setLoaded] = useState<Source | null>(null);
  if (source && source !== loaded) {
    setLoaded(source);
    setMode("image");
  }
  const spec: IconSpec = { mode, source, fit, text, font, textColor, bg, transparent, shape, padding };
  const version = JSON.stringify({ ...spec, source: source ? `${source.name}:${source.width}x${source.height}` : null });
  const theme = transparent ? "#ffffff" : bg;
  const html = faviconHtml(theme);
  const ready = mode === "text" ? !!text.trim() : !!source;

  async function download() {
    setBusy(true);
    try {
      const files: Record<string, Uint8Array> = {};
      for (const p of FAVICON_PNGS) files[p.name] = new Uint8Array(await (await toBlob(drawIcon(spec, p.size, "opaque" in p && p.opaque))).arrayBuffer());
      files["favicon.ico"] = writeIco(
        ICO_SIZES.map((s) => {
          const c = drawIcon(spec, s);
          return { width: s, height: s, data: encodeDib(s, s, c.getContext("2d")!.getImageData(0, 0, s, s).data) };
        }),
      );
      files["site.webmanifest"] = new TextEncoder().encode(webManifest(appName.trim(), appName.trim().slice(0, 12), theme, transparent ? "#ffffff" : bg));
      files["favicon-snippet.html"] = new TextEncoder().encode(html + "\n");
      save(zipSync(files, { level: 6 }), sanitizeFileName(`${source && mode === "image" ? source.name : "favicon"}-favicons`, ".zip", "favicons"), "application/zip");
      setDone(format(ui.done!, { n: Object.keys(files).length }));
      recordRecent(slug);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <fieldset className="flex flex-wrap gap-4 text-sm">
          <legend className="mb-1 text-sm font-semibold">{ui.source}</legend>
          {(["text", "image"] as const).map((m) => (
            <label key={m} className="flex min-h-10 items-center gap-2">
              <input type="radio" name="fav-mode" className="accent-[var(--color-accent)]" checked={mode === m} onChange={() => setMode(m)} data-testid={`fav-mode-${m}`} />
              {ui[`mode_${m}`]}
            </label>
          ))}
        </fieldset>
        {mode === "image" ? (
          <>
            <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept="image/*,.svg" hint={ui.accepted!} compact={!!source} onFiles={(f) => f[0] && load(f[0])} />
            <ErrorLine error={error} testId="fav-error" />
            <Select label={ui.fit!} value={fit} onChange={setFit} options={[["fit", ui.fitWhole!], ["crop", ui.fitCrop!]]} testId="fav-fit" />
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-4">
            <div className="w-32">
              <TextField label={ui.text!} value={text} onChange={setText} testId="fav-text" max={4} />
            </div>
            <Select label={ui.font!} value={font} onChange={setFont} options={(["sans", "serif", "mono"] as const).map((f) => [f, ui[`font_${f}`]!])} testId="fav-font" />
            <Color label={ui.textColor!} value={textColor} onChange={setTextColor} testId="fav-text-color" />
          </div>
        )}
        <div className="flex flex-wrap items-end gap-4">
          <Select label={ui.shape!} value={shape} onChange={setShape} options={(["square", "rounded", "circle"] as const).map((s) => [s, ui[`shape_${s}`]!])} testId="fav-shape" />
          <Color label={ui.background!} value={bg} onChange={setBg} testId="fav-bg" />
          <Check label={ui.transparent!} checked={transparent} onChange={setTransparent} testId="fav-transparent" />
          <div className="w-56">
            <Slider label={ui.padding!} value={padding} onChange={setPadding} min={0} max={30} unit="%" testId="fav-padding" />
          </div>
        </div>
        <TextField label={ui.appName!} value={appName} onChange={setAppName} testId="fav-name" max={45} />
      </div>
      {ready && (
        <div className="card space-y-4 p-3 sm:p-4">
          <div className="flex flex-wrap items-end gap-4" data-testid="fav-previews">
            {[16, 32, 48, 180, 192].map((s) => (
              <figure key={s} className="space-y-1 text-center">
                <div className={`inline-flex rounded border border-[var(--color-border)] p-1 ${checker}`}>
                  <CanvasPreview draw={() => drawIcon(spec, s, s === 180)} version={`${version}:${s}`} alt={format(ui.previewAlt!, { size: s })} className={`block ${s === 16 ? "size-4" : s === 32 ? "size-8" : s === 48 ? "size-12" : "size-24"}`} />
                </div>
                <figcaption className="text-muted text-xs">
                  {s}×{s}
                </figcaption>
              </figure>
            ))}
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => void download()} disabled={busy} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.downloadZip}
          </button>
          {done && (
            <p role="status" className="text-sm" data-testid="fav-done">
              {done}
            </p>
          )}
          <p className="text-muted text-xs">{ui.contents}</p>
          <Output label={ui.htmlLabel!} text={html} testId="fav-html" />
        </div>
      )}
    </div>
  );
}

/* ---------- T368 social media image resizer ---------- */

type OutFormat = "image/jpeg" | "image/png" | "image/webp";
const EXT: Record<OutFormat, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

function renderSocial(s: Source, w: number, h: number, o: { mode: "fill" | "fit"; fx: number; fy: number; zoom: number; bg: string; blur: boolean }): HTMLCanvasElement {
  const [c, ctx] = canvas(w, h);
  if (o.mode === "fill") {
    drawScaled(ctx, s.image, coverRect(s.width, s.height, w, h, o.fx, o.fy, o.zoom), { x: 0, y: 0, w, h });
    return c;
  }
  ctx.fillStyle = o.bg;
  ctx.fillRect(0, 0, w, h);
  if (o.blur) {
    // A blurred, cropped copy of the image behind it, a common way to fill letterbox space.
    const [small, sctx] = canvas(Math.max(1, Math.round(w / 16)), Math.max(1, Math.round(h / 16)));
    drawScaled(sctx, s.image, coverRect(s.width, s.height, w, h), { x: 0, y: 0, w: small.width, h: small.height });
    ctx.filter = "blur(24px) brightness(0.8)";
    ctx.drawImage(small, -w * 0.05, -h * 0.05, w * 1.1, h * 1.1);
    ctx.filter = "none";
  }
  const d = containRect(s.width, s.height, w, h);
  drawScaled(ctx, s.image, { x: 0, y: 0, w: s.width, h: s.height }, d);
  return c;
}

export function SocialImageResizerTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common } = useI18n();
  const { source, load, error } = useSource(slug, input, false);
  const [picked, setPicked] = useState<SocialPresetId[]>(["ig-square", "fb-post", "x-post"]);
  const [mode, setMode] = useState<"fill" | "fit">("fill");
  const [fx, setFx] = useState(50);
  const [fy, setFy] = useState(50);
  const [zoom, setZoom] = useState(100);
  const [bg, setBg] = useState("#ffffff");
  const [blur, setBlur] = useState(true);
  const [fmt, setFmt] = useState<OutFormat>("image/jpeg");
  const [quality, setQuality] = useState(90);
  const [busy, setBusy] = useState(false);
  const opts = { mode, fx: fx / 100, fy: fy / 100, zoom: zoom / 100, bg, blur };
  const version = JSON.stringify(opts) + (source ? `${source.name}${source.width}x${source.height}` : "");
  const presets = SOCIAL_PRESETS.filter((p) => picked.includes(p.id));
  const fileFor = (p: (typeof SOCIAL_PRESETS)[number]) => sanitizeFileName(`${source?.name ?? "image"}-${p.id}-${p.w}x${p.h}`, EXT[fmt], "image");

  async function encode(p: (typeof SOCIAL_PRESETS)[number]) {
    return toBlob(renderSocial(source!, p.w, p.h, opts), fmt, fmt === "image/png" ? undefined : quality / 100);
  }
  async function downloadAll() {
    if (!source || !presets.length) return;
    setBusy(true);
    try {
      if (presets.length === 1) {
        save(await encode(presets[0]!), fileFor(presets[0]!), fmt);
      } else {
        const files: Record<string, Uint8Array> = {};
        for (const p of presets) files[fileFor(p)] = new Uint8Array(await (await encode(p)).arrayBuffer());
        save(zipSync(files, { level: 0 }), sanitizeFileName(`${source.name}-social`, ".zip", "social"), "application/zip");
      }
      recordRecent(slug);
    } finally {
      setBusy(false);
    }
  }

  const groups = [...new Set(SOCIAL_PRESETS.map((p) => p.group))];
  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept="image/*" hint={common.imageData.rasterAccepted} compact={!!source} onFiles={(f) => f[0] && load(f[0])} />
      <ErrorLine error={error} testId="soc-error" />
      {source && (
        <>
          <div className="card space-y-3 p-3 sm:p-4">
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{ui.sizes}</legend>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {groups.map((g) => (
                  <div key={g} className="py-1">
                    <p className="text-muted text-xs font-semibold">{g}</p>
                    {SOCIAL_PRESETS.filter((p) => p.group === g).map((p) => (
                      <Check
                        key={p.id}
                        label={`${ui.presets![p.id]} · ${p.w}×${p.h}`}
                        checked={picked.includes(p.id)}
                        onChange={(v) => setPicked((x) => (v ? [...x, p.id] : x.filter((y) => y !== p.id)))}
                        testId={`soc-${p.id}`}
                      />
                    ))}
                  </div>
                ))}
              </div>
              <p className="text-muted mt-1 text-xs">{ui.sizesNote}</p>
            </fieldset>
            <div className="flex flex-wrap items-end gap-4">
              <Select label={ui.mode!} value={mode} onChange={setMode} options={[["fill", ui.fill!], ["fit", ui.fit!]]} testId="soc-mode" />
              {mode === "fill" ? (
                <>
                  <div className="w-48">
                    <Slider label={ui.focusX!} value={fx} onChange={setFx} min={0} max={100} unit="%" testId="soc-fx" />
                  </div>
                  <div className="w-48">
                    <Slider label={ui.focusY!} value={fy} onChange={setFy} min={0} max={100} unit="%" testId="soc-fy" />
                  </div>
                  <div className="w-48">
                    <Slider label={ui.zoom!} value={zoom} onChange={setZoom} min={100} max={300} step={5} unit="%" testId="soc-zoom" />
                  </div>
                </>
              ) : (
                <>
                  <Color label={ui.background!} value={bg} onChange={setBg} testId="soc-bg" />
                  <Check label={ui.blur!} checked={blur} onChange={setBlur} testId="soc-blur" />
                </>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <Select label={ui.format!} value={fmt} onChange={setFmt} options={[["image/jpeg", "JPG"], ["image/png", "PNG"], ["image/webp", "WebP"]]} testId="soc-format" />
              {fmt !== "image/png" && (
                <div className="w-56">
                  <Slider label={ui.quality!} value={quality} onChange={setQuality} min={40} max={100} unit="%" testId="soc-quality" />
                </div>
              )}
            </div>
          </div>
          {presets.length > 0 && (
            <div className="card space-y-3 p-3 sm:p-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="soc-previews">
                {presets.map((p) => {
                  const k = Math.min(1, 480 / Math.max(p.w, p.h));
                  return (
                    <figure key={p.id} className="space-y-1">
                      <div className="flex h-36 items-center justify-center rounded border border-[var(--color-border)] bg-[var(--color-surface-2)] p-1">
                        <CanvasPreview draw={() => renderSocial(source, Math.round(p.w * k), Math.round(p.h * k), opts)} version={`${version}:${p.id}`} alt={`${ui.presets![p.id]} ${p.w}×${p.h}`} className="max-h-full max-w-full" />
                      </div>
                      <figcaption className="text-muted text-center text-xs">
                        {ui.presets![p.id]} · {p.w}×{p.h}
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
              <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => void downloadAll()} disabled={busy} data-testid="download-link">
                <Download size={18} aria-hidden="true" /> {presets.length === 1 ? ui.downloadOne : format(ui.downloadZip!, { n: presets.length })}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ---------- T369 Open Graph image maker ---------- */

const OG_W = 1200,
  OG_H = 630;

interface OgSpec {
  title: string;
  subtitle: string;
  site: string;
  bg1: string;
  bg2: string;
  gradient: boolean;
  color: string;
  align: "left" | "center";
  font: FontKind;
  logo: Source | null;
}

function drawOg(s: OgSpec, scale = 1): HTMLCanvasElement {
  const W = Math.round(OG_W * scale),
    H = Math.round(OG_H * scale);
  const [c, ctx] = canvas(W, H);
  ctx.scale(scale, scale);
  if (s.gradient) {
    const g = ctx.createLinearGradient(0, 0, OG_W, OG_H);
    g.addColorStop(0, s.bg1);
    g.addColorStop(1, s.bg2);
    ctx.fillStyle = g;
  } else ctx.fillStyle = s.bg1;
  ctx.fillRect(0, 0, OG_W, OG_H);
  const pad = 80;
  const maxW = OG_W - pad * 2;
  ctx.fillStyle = s.color;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = s.align;
  const x = s.align === "center" ? OG_W / 2 : pad;
  const font = FONTS[s.font];
  const measureAt = (weight: number) => (t: string, size: number) => {
    ctx.font = `${weight} ${size}px ${font}`;
    return ctx.measureText(t).width;
  };
  const title = fitFontSize(s.title.trim(), maxW, 3, measureAt(700), 84, 44);
  ctx.font = `400 34px ${font}`;
  const sub = s.subtitle.trim() ? wrapText(s.subtitle.trim(), maxW, (t) => ctx.measureText(t).width, 2).lines : [];
  const titleLH = title.size * 1.15;
  const blockH = title.lines.length * titleLH + (sub.length ? 24 + sub.length * 44 : 0);
  let y = (OG_H - blockH) / 2 + title.size * 0.9 - 20;
  ctx.font = `700 ${title.size}px ${font}`;
  for (const l of title.lines) {
    ctx.fillText(l, x, y);
    y += titleLH;
  }
  if (sub.length) {
    y += 24 - titleLH + 44;
    ctx.font = `400 34px ${font}`;
    ctx.globalAlpha = 0.85;
    for (const l of sub) {
      ctx.fillText(l, x, y);
      y += 44;
    }
    ctx.globalAlpha = 1;
  }
  // Footer: logo and site name.
  const fy = OG_H - 56;
  let fx = s.align === "center" ? OG_W / 2 : pad;
  ctx.font = `600 28px ${font}`;
  const siteW = s.site.trim() ? ctx.measureText(s.site.trim()).width : 0;
  const logoSize = 48;
  if (s.logo) {
    const d = containRect(s.logo.width, s.logo.height, logoSize, logoSize);
    const total = logoSize + (siteW ? 16 + siteW : 0);
    const lx = s.align === "center" ? OG_W / 2 - total / 2 : pad;
    drawScaled(ctx, s.logo.image, { x: 0, y: 0, w: s.logo.width, h: s.logo.height }, { x: lx + d.x, y: fy - 36 + d.y, w: d.w, h: d.h });
    fx = lx + logoSize + 16;
    ctx.textAlign = "left";
  }
  if (siteW) {
    ctx.globalAlpha = 0.9;
    ctx.fillText(s.site.trim(), fx, fy);
    ctx.globalAlpha = 1;
  }
  return c;
}

export function OgImageMakerTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { source: logo, setSource: setLogo, load, error } = useSource(slug, input, true);
  const [title, setTitle] = useState(ui.sampleTitle!);
  const [subtitle, setSubtitle] = useState(ui.sampleSubtitle!);
  const [site, setSite] = useState("example.com");
  const [bg1, setBg1] = useState("#1e1b4b");
  const [bg2, setBg2] = useState("#4f46e5");
  const [gradient, setGradient] = useState(true);
  const [color, setColor] = useState("#ffffff");
  const [align, setAlign] = useState<"left" | "center">("left");
  const [font, setFont] = useState<FontKind>("sans");
  const [fmt, setFmt] = useState<"image/png" | "image/jpeg">("image/png");
  const [url, setUrl] = useState("");
  const touched = useRef(false);
  const spec: OgSpec = { title, subtitle, site, bg1, bg2, gradient, color, align, font, logo };
  const version = JSON.stringify({ ...spec, logo: logo ? `${logo.name}${logo.width}x${logo.height}` : null });
  const touch = () => {
    if (!touched.current) {
      touched.current = true;
      recordRecent(slug);
    }
  };
  async function download() {
    touch();
    const blob = await toBlob(drawOg(spec), fmt, fmt === "image/jpeg" ? 0.92 : undefined);
    save(blob, sanitizeFileName(title.trim().slice(0, 60) || "og-image", fmt === "image/png" ? ".png" : ".jpg", "og-image"), fmt);
  }
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-3 sm:p-4">
        <TextField label={ui.title!} value={title} onChange={(v) => (touch(), setTitle(v))} testId="og-title" max={140} area />
        <TextField label={ui.subtitle!} value={subtitle} onChange={(v) => (touch(), setSubtitle(v))} testId="og-subtitle" max={200} />
        <TextField label={ui.site!} value={site} onChange={setSite} testId="og-site" max={60} />
        <div className="flex flex-wrap items-end gap-4">
          <Color label={gradient ? ui.color1! : ui.background!} value={bg1} onChange={setBg1} testId="og-bg1" />
          {gradient && <Color label={ui.color2!} value={bg2} onChange={setBg2} testId="og-bg2" />}
          <Check label={ui.gradient!} checked={gradient} onChange={setGradient} testId="og-gradient" />
          <Color label={ui.textColor!} value={color} onChange={setColor} testId="og-color" />
          <Select label={ui.align!} value={align} onChange={setAlign} options={[["left", ui.alignLeft!], ["center", ui.alignCenter!]]} testId="og-align" />
          <Select label={ui.font!} value={font} onChange={setFont} options={(["sans", "serif", "mono"] as const).map((f) => [f, ui[`font_${f}`]!])} testId="og-font" />
        </div>
        <div className="space-y-2">
          <p className="text-sm font-semibold">{ui.logo}</p>
          <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept="image/*,.svg" hint={ui.logoHint!} compact onFiles={(f) => f[0] && load(f[0])} />
          {logo && (
            <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => setLogo(null)} data-testid="og-logo-remove">
              <X size={16} aria-hidden="true" /> {ui.removeLogo}
            </button>
          )}
          <ErrorLine error={error} testId="og-error" />
        </div>
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        <CanvasPreview draw={() => drawOg(spec, 0.5)} version={version} alt={ui.previewAlt!} className="w-full max-w-[600px] rounded border border-[var(--color-border)]" testId="og-preview" />
        <div className="flex flex-wrap items-end gap-3">
          <Select label={ui.format!} value={fmt} onChange={setFmt} options={[["image/png", "PNG"], ["image/jpeg", "JPG"]]} testId="og-format" />
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => void download()} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download} (1200×630)
          </button>
        </div>
        <TextField label={ui.imageUrl!} value={url} onChange={setUrl} testId="og-url" max={500} />
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold">{ui.tags}</span>
          <CopyButton text={ogTags(url, OG_W, OG_H, title.trim())} />
        </div>
        <pre className="bg-surface-2 overflow-x-auto rounded p-2 text-xs" tabIndex={0} role="region" aria-label={ui.tags} data-testid="og-tags">
          {ogTags(url, OG_W, OG_H, title.trim())}
        </pre>
      </div>
    </div>
  );
}
