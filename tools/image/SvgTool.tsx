"use client";

/**
 * SVG to PNG, JPG or WebP. The browser draws each SVG as an image (scripts
 * don't run, nothing external loads) onto a canvas at the chosen size.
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
import { isSvgStart } from "@/lib/validation/signatures";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { MAX_OUTPUT_PIXELS, MAX_OUTPUT_SIDE, MIME, outputFileName, type OutputFormat, type Size } from "./shared/geometry";
import { fitsOutput, intrinsicSize, outputSize, renderAttrs, type SvgAttrs, type SvgSize } from "./svg";

const SVG_NS = "http://www.w3.org/2000/svg";
const SCALES = [1, 2, 4] as const;

/** Parse an SVG document; adds the SVG namespace when a hand-written file leaves it out. */
function parseSvg(text: string): Document {
  const parse = (s: string) => new DOMParser().parseFromString(s, "image/svg+xml");
  let doc = parse(text);
  if (!doc.getElementsByTagName("parsererror").length && doc.documentElement.localName === "svg" && doc.documentElement.namespaceURI === null)
    doc = parse(text.replace(/<svg(?=[\s>/])/, `<svg xmlns="${SVG_NS}"`));
  const root = doc.documentElement;
  if (doc.getElementsByTagName("parsererror").length || root.localName !== "svg" || root.namespaceURI !== SVG_NS) throw new ToolError("corrupt_image");
  return doc;
}

const attrsOf = (root: Element): SvgAttrs => ({ width: root.getAttribute("width"), height: root.getAttribute("height"), viewBox: root.getAttribute("viewBox") });

class TaintedError extends Error {}

async function rasterize(text: string, out: Size, fmt: OutputFormat, background: string | null, quality?: number): Promise<Blob> {
  const doc = parseSvg(text);
  const root = doc.documentElement;
  for (const [k, v] of Object.entries(renderAttrs(attrsOf(root), out))) root.setAttribute(k, v);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      throw new ToolError("corrupt_image");
    }
    const canvas = document.createElement("canvas");
    canvas.width = out.width;
    canvas.height = out.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ToolError("out_of_memory");
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, out.width, out.height);
    }
    ctx.drawImage(img, 0, 0, out.width, out.height);
    const type = MIME[fmt];
    let blob: Blob | null;
    try {
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    } catch {
      // Some browsers refuse to export a canvas an SVG with <foreignObject> was drawn on.
      throw new TaintedError();
    }
    if (!blob) throw new ToolError("out_of_memory");
    if (blob.type !== type) throw new ToolError("unsupported_output");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface Item {
  id: string;
  file: File;
  text?: string;
  size?: SvgSize;
  error?: string;
  output?: { url: string; name: string; size: number; width: number; height: number; blob: Blob };
}

let counter = 0;

export function SvgToRasterTool({ slug, input, messages: toolMessages, format: fmt }: ToolUiProps & { format: OutputFormat }) {
  const ui = (toolMessages as Messages["tools"]["svg-to-png"]).ui;
  const { common, locale } = useI18n();
  const t = common.svgRaster;
  const errorText = useCallback(
    (code: ToolErrorCode) =>
      format(common.errors[code], { pixels: Math.floor(MAX_OUTPUT_PIXELS / 1_000_000), size: formatBytes(input.maxFileBytes, locale) }),
    [common.errors, input.maxFileBytes, locale],
  );
  const [items, setItems] = useState<Item[]>([]);
  const [scale, setScale] = useState<number | "width">(1);
  const [width, setWidth] = useState(1024);
  const [transparent, setTransparent] = useState(fmt !== "jpeg");
  const [color, setColor] = useState("#ffffff");
  const [quality, setQuality] = useState(fmt === "webp" ? 90 : 92);
  const [running, setRunning] = useState(false);
  const [zip, setZip] = useState<{ url: string; name: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = { size: useId(), width: useId(), transparent: useId(), color: useId(), quality: useId() };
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
        const id = `s${++counter}`;
        if (file.size > input.maxFileBytes) {
          next.push({ id, file, error: errorText("file_too_large") });
          continue;
        }
        const text = await file.text();
        if (!isSvgStart(text.slice(0, 4096))) {
          next.push({ id, file, error: t.notSvg });
          continue;
        }
        try {
          next.push({ id, file, text, size: intrinsicSize(attrsOf(parseSvg(text).documentElement)) });
        } catch {
          next.push({ id, file, error: errorText("corrupt_image") });
        }
      }
      setItems((list) => [...list.map((x) => ({ ...x, output: undefined })), ...next]);
    },
    [errorText, input.maxFileBytes, input.maxFiles, items.length, t.notSvg],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void add(handed));
    // Handed-off files are taken once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const target = (s: Size) => outputSize(s, scale === "width" ? { width: Math.max(1, width || 1) } : { scale });
  const ready = items.filter((x) => x.size);
  const tooBig = ready.filter((x) => !fitsOutput(target(x.size!)));
  const finished = items.some((x) => x.output);
  useEffect(() => {
    if (finished) headingRef.current?.focus();
  }, [finished]);

  async function run() {
    setRunning(true);
    revoke();
    const out: Item[] = [];
    for (const item of items) {
      if (!item.size || !item.text) {
        out.push(item);
        continue;
      }
      const size = target(item.size);
      try {
        const blob = await rasterize(item.text, size, fmt, fmt === "jpeg" || !transparent ? color : null, fmt === "png" ? undefined : quality / 100);
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        out.push({ ...item, error: undefined, output: { url, name: outputFileName(item.file.name, fmt), size: blob.size, width: size.width, height: size.height, blob } });
      } catch (err) {
        out.push({ ...item, output: undefined, error: err instanceof TaintedError ? t.tainted : errorText(ToolError.from(err).code) });
      }
    }
    const done = out.filter((x) => x.output);
    if (done.length > 1) {
      const files = await Promise.all(done.map(async (x) => ({ name: x.output!.name, bytes: new Uint8Array(await x.output!.blob.arrayBuffer()) })));
      const url = URL.createObjectURL(new Blob([zipFiles(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
      urls.current.push(url);
      setZip({ url, name: `${ui.zipName}.zip` });
    } else setZip(null);
    setItems(out);
    setRunning(false);
    if (done.length) recordRecent(slug);
  }

  const dims = (s: Size) => `${Math.round(s.width)} × ${Math.round(s.height)}`;
  const first = items.find((x) => x.output)?.output;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} accept=".svg,image/svg+xml" hint={t.accepted} compact={items.length > 0} disabled={running} onFiles={(f) => void add(f)} />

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
              <li key={item.id} className="flex items-center gap-3 px-4 py-3" data-testid="svg-item">
                {item.output ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.output.url} alt="" className="border-border size-10 shrink-0 rounded border object-contain" />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className={`text-xs ${item.error ? "text-danger" : "text-muted"}`}>
                    {item.error
                      ? item.error
                      : item.output
                        ? `${item.output.width} × ${item.output.height} px · ${formatBytes(item.output.size, locale)}`
                        : `${dims(item.size!)} → ${dims(target(item.size!))} px${item.size!.guessed ? ` · ${t.guessed}` : ""}`}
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

      {items.length > 0 && (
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
            <>
              <fieldset className="space-y-2">
                <legend id={ids.size} className="text-sm font-semibold">
                  {t.size}
                </legend>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  {SCALES.map((s) => (
                    <label key={s} className="flex items-center gap-2 text-sm">
                      <input type="radio" name={ids.size} checked={scale === s} onChange={() => setScale(s)} className="accent-[var(--color-accent)] size-4" />
                      {s === 1 ? t.original : `${s}×`}
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm">
                    <input type="radio" name={ids.size} checked={scale === "width"} onChange={() => setScale("width")} className="accent-[var(--color-accent)] size-4" />
                    {t.customWidth}
                  </label>
                  {scale === "width" && (
                    <span className="flex items-center gap-2 text-sm">
                      <label htmlFor={ids.width} className="sr-only">
                        {t.widthLabel}
                      </label>
                      <input
                        id={ids.width}
                        type="number"
                        min={1}
                        max={MAX_OUTPUT_SIDE}
                        value={width || ""}
                        onChange={(e) => setWidth(Math.min(MAX_OUTPUT_SIDE, Math.max(0, Math.round(Number(e.target.value)))))}
                        className="input w-28"
                      />
                      px
                    </span>
                  )}
                </div>
              </fieldset>

              <div className="space-y-2">
                {fmt !== "jpeg" && (
                  <label htmlFor={ids.transparent} className="flex items-center gap-2 text-sm">
                    <input id={ids.transparent} type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                    {t.transparent}
                  </label>
                )}
                {(fmt === "jpeg" || !transparent) && (
                  <label htmlFor={ids.color} className="flex items-center gap-2 text-sm">
                    <input id={ids.color} type="color" value={color} onChange={(e) => setColor(e.target.value)} className="border-border h-9 w-12 rounded border" />
                    {t.background}
                  </label>
                )}
                {fmt === "jpeg" && <p className="text-muted text-xs">{t.jpegNote}</p>}
              </div>

              {fmt !== "png" && (
                <div className="space-y-1">
                  <label htmlFor={ids.quality} className="text-sm font-semibold">
                    {t.quality}: <span className="tabular-nums">{quality}</span>
                  </label>
                  <input id={ids.quality} type="range" min={1} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="accent-[var(--color-accent)] block w-full max-w-sm" />
                </div>
              )}

              {tooBig.length > 0 && (
                <p role="alert" className="text-danger flex items-center gap-2 text-sm">
                  <CircleAlert size={18} aria-hidden="true" /> {format(t.tooBig, { side: MAX_OUTPUT_SIDE, pixels: Math.floor(MAX_OUTPUT_PIXELS / 1_000_000) })}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!ready.length || tooBig.length > 0 || (scale === "width" && !width) || running}>
                  {ui.action}
                  {ready.length > 1 && ` (${ready.length})`}
                </button>
                {items.length > ready.length && <p className="text-muted text-sm">{t.skipInvalid}</p>}
              </div>
              <p className="text-muted text-xs">{t.safeNote}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export const SvgToPngTool = (props: ToolUiProps) => <SvgToRasterTool {...props} format="png" />;
export const SvgToJpgTool = (props: ToolUiProps) => <SvgToRasterTool {...props} format="jpeg" />;
export const SvgToWebpTool = (props: ToolUiProps) => <SvgToRasterTool {...props} format="webp" />;
