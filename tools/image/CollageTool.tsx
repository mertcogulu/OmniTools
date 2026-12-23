"use client";

/**
 * Image collage maker: a grid, a horizontal strip or a vertical stack of
 * images, drawn on a canvas in the browser. Layout math lives in
 * tools/image/collage (unit-tested).
 */
import { ArrowDown, ArrowUp, CircleAlert, Download, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { detectFileKind } from "@/lib/validation/signatures";
import type { ToolUiProps } from "@/tools/types";
import { CELL_RATIO, moveItem, planCollage, type CellFit, type CellShape, type CollageLayout, type CollagePlan, type CollageSpec } from "./collage";
import { fitsCanvas, MAX_INPUT_PIXELS, MAX_OUTPUT_PIXELS, MAX_OUTPUT_SIDE, type Size } from "./shared/geometry";

const CHECKER = "bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px]";
const FORMATS = "JPG, PNG, WebP, GIF, BMP, AVIF";
const THUMB_SIDE = 600;
const PREVIEW_WIDTH = 900;
const MIN_WIDTH = 200;
const MAX_WIDTH = MAX_OUTPUT_SIDE;
const LAYOUTS: CollageLayout[] = ["grid", "row", "column"];
const SHAPES = Object.keys(CELL_RATIO) as CellShape[];

interface Item {
  id: string;
  file: File;
  url: string;
  size?: Size;
  /** Downscaled copy for the preview. */
  thumb?: HTMLCanvasElement;
  error?: string;
}
let counter = 0;

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function paint(ctx: CanvasRenderingContext2D, plan: CollagePlan, background: string | null, draw: (index: number, source: CollagePlan["placements"][number]["source"], dest: CollagePlan["placements"][number]["dest"]) => void) {
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, plan.width, plan.height);
  }
  ctx.imageSmoothingQuality = "high";
  for (const p of plan.placements) draw(p.index, p.source, p.dest);
}

export function CollageTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["image-collage-maker"]).ui;
  const { common, locale } = useI18n();
  const t = common.collage;
  const errorText = useCallback(
    (code: ToolErrorCode) => format(common.errors[code], { pixels: Math.floor((code === "image_too_large" ? MAX_INPUT_PIXELS : MAX_OUTPUT_PIXELS) / 1_000_000), size: formatBytes(input.maxFileBytes, locale), formats: FORMATS }),
    [common.errors, input.maxFileBytes, locale],
  );
  const [items, setItems] = useState<Item[]>([]);
  const [spec, setSpec] = useState<CollageSpec>({ layout: "grid", width: 2000, gap: 16, columns: 0, shape: "square", fit: "cover" });
  const [background, setBackground] = useState("#ffffff");
  const [transparent, setTransparent] = useState(false);
  const [jpeg, setJpeg] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{ url: string; name: string; size: number; width: number; height: number } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = { layout: useId(), columns: useId(), shape: useId(), fit: useId(), width: useId(), gap: useId(), color: useId(), format: useId() };
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(
    () => () => {
      for (const x of itemsRef.current) URL.revokeObjectURL(x.url);
    },
    [],
  );
  const dropResult = () => setResult(null);
  useEffect(() => {
    if (!result) return;
    const url = result.url;
    return () => URL.revokeObjectURL(url);
  }, [result]);
  useEffect(() => {
    if (result) headingRef.current?.focus();
  }, [result]);

  const add = useCallback(
    async (files: File[]) => {
      dropResult();
      setFailure(null);
      const room = Math.max(0, input.maxFiles - itemsRef.current.length);
      for (const file of files.slice(0, room)) {
        const id = `c${++counter}`;
        const url = URL.createObjectURL(file);
        let item: Item = { id, file, url };
        if (file.size > input.maxFileBytes) item.error = errorText("file_too_large");
        else {
          const kind = detectFileKind(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
          if (!kind || !(input.kinds as string[]).includes(kind)) item.error = errorText("wrong_format");
          else {
            try {
              const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
              const size = { width: bitmap.width, height: bitmap.height };
              if (size.width * size.height > MAX_INPUT_PIXELS) item.error = errorText("image_too_large");
              else {
                const k = Math.min(1, THUMB_SIDE / Math.max(size.width, size.height));
                const thumb = makeCanvas(size.width * k, size.height * k);
                const ctx = thumb.getContext("2d")!;
                ctx.imageSmoothingQuality = "high";
                ctx.drawImage(bitmap, 0, 0, thumb.width, thumb.height);
                item = { ...item, size, thumb };
              }
              bitmap.close();
            } catch {
              item.error = errorText("corrupt_image");
            }
          }
        }
        setItems((list) => [...list, item]);
      }
    },
    [errorText, input.kinds, input.maxFileBytes, input.maxFiles],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void add(handed));
    // Handed-off files are taken once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const ready = items.filter((x) => x.size && x.thumb);
  const plan = ready.length ? planCollage(ready.map((x) => x.size!), spec) : null;
  const tooBig = !!plan && !fitsCanvas(plan);
  const fill = jpeg || !transparent ? background : null;

  // Redraw the preview from the thumbnails whenever something changes.
  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !plan) return;
    const k = Math.min(1, PREVIEW_WIDTH / plan.width);
    canvas.width = Math.max(1, Math.round(plan.width * k));
    canvas.height = Math.max(1, Math.round(plan.height * k));
    const ctx = canvas.getContext("2d")!;
    ctx.scale(k, k);
    paint(ctx, plan, fill, (index, s, d) => {
      const item = ready[index]!;
      const kt = item.thumb!.width / item.size!.width;
      ctx.drawImage(item.thumb!, s.x * kt, s.y * kt, s.width * kt, s.height * kt, d.x, d.y, d.width, d.height);
    });
  });

  const update = <K extends keyof CollageSpec>(key: K, value: CollageSpec[K]) => {
    setSpec((s) => ({ ...s, [key]: value }));
    dropResult();
  };

  async function run() {
    if (!plan || tooBig) return;
    setRunning(true);
    setFailure(null);
    dropResult();
    const canvas = makeCanvas(plan.width, plan.height);
    try {
      const ctx = canvas.getContext("2d")!;
      paint(ctx, plan, fill, () => {});
      for (const p of plan.placements) {
        let bitmap: ImageBitmap;
        try {
          bitmap = await createImageBitmap(ready[p.index]!.file, { imageOrientation: "from-image" });
        } catch {
          throw new ToolError("corrupt_image");
        }
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, p.source.x, p.source.y, p.source.width, p.source.height, p.dest.x, p.dest.y, p.dest.width, p.dest.height);
        bitmap.close();
      }
      const type = jpeg ? "image/jpeg" : "image/png";
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, jpeg ? 0.92 : undefined));
      if (!blob) throw new ToolError("out_of_memory");
      const url = URL.createObjectURL(blob);
      setResult({ url, name: `${ui.fileName}${jpeg ? ".jpg" : ".png"}`, size: blob.size, width: plan.width, height: plan.height });
      recordRecent(slug);
    } catch (err) {
      setFailure(errorText(ToolError.from(err).code));
    } finally {
      canvas.width = canvas.height = 0;
      setRunning(false);
    }
  }

  const radio = (name: string, checked: boolean, onChange: () => void, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="accent-[var(--color-accent)] size-4" />
      {label}
    </label>
  );

  return (
    <div className="space-y-4">
      <FileDropzone
        title={ui.dropTitle}
        buttonLabel={ui.addFiles}
        accept={(input.kinds as string[]).map((k) => `image/${k}`).join(",")}
        hint={t.accepted}
        compact={items.length > 0}
        disabled={running || items.length >= input.maxFiles}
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
                for (const x of items) URL.revokeObjectURL(x.url);
                setItems([]);
                dropResult();
              }}
              disabled={running}
            >
              <RotateCcw size={16} aria-hidden="true" /> {common.actions.clearAll}
            </button>
          </div>
          <ol className="divide-border divide-y">
            {items.map((item, i) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-2.5" data-testid="collage-item">
                <span className="text-muted w-5 text-right text-xs tabular-nums">{i + 1}</span>
                {item.size ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.url} alt="" className="border-border size-10 shrink-0 rounded border object-cover" />
                ) : (
                  <span className="size-10 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className={`text-xs ${item.error ? "text-danger" : "text-muted"}`}>{item.error ?? (item.size ? `${item.size.width} × ${item.size.height} px` : t.reading)}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost min-h-9 px-2"
                  aria-label={`${t.moveUp}: ${item.file.name}`}
                  disabled={running || i === 0}
                  onClick={() => {
                    setItems((list) => moveItem(list, i, -1));
                    dropResult();
                  }}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost min-h-9 px-2"
                  aria-label={`${t.moveDown}: ${item.file.name}`}
                  disabled={running || i === items.length - 1}
                  onClick={() => {
                    setItems((list) => moveItem(list, i, 1));
                    dropResult();
                  }}
                >
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-ghost min-h-9 px-2"
                  aria-label={`${common.actions.remove}: ${item.file.name}`}
                  disabled={running}
                  onClick={() => {
                    URL.revokeObjectURL(item.url);
                    setItems((list) => list.filter((x) => x.id !== item.id));
                    dropResult();
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {ready.length > 0 && (
        <div className="card p-4 sm:p-5">
          <div className="grid gap-5 md:grid-cols-[minmax(0,3fr)_minmax(14rem,2fr)]">
            <div className="space-y-2 md:sticky md:top-20 md:self-start">
              <p className="text-sm font-semibold">{t.preview}</p>
              <div className={`flex justify-center overflow-hidden rounded-lg ${CHECKER}`}>
                {plan ? (
                  <canvas ref={previewRef} role="img" aria-label={t.previewLabel} className="block h-auto max-h-[70vh] max-w-full object-contain" data-testid="collage-preview" />
                ) : (
                  <p className="text-muted bg-surface p-6 text-sm">{t.noRoom}</p>
                )}
              </div>
              {plan && (
                <p className="text-muted text-sm tabular-nums" data-testid="collage-size">
                  {format(t.outputSize, { width: plan.width, height: plan.height })}
                </p>
              )}
              {tooBig && (
                <p className="text-danger flex items-center gap-2 text-sm">
                  <CircleAlert size={18} aria-hidden="true" /> {format(t.tooBig, { side: MAX_OUTPUT_SIDE, pixels: Math.floor(MAX_OUTPUT_PIXELS / 1_000_000) })}
                </p>
              )}
            </div>

            <div className="space-y-4">
              {result ? (
                <div className="space-y-3">
                  <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
                    {ui.resultTitle}
                  </h2>
                  <p className="text-muted text-sm tabular-nums">
                    {result.width} × {result.height} px · {formatBytes(result.size, locale)}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a href={result.url} download={result.name} className="btn btn-primary" data-testid="download-link">
                      <Download size={18} aria-hidden="true" /> {common.actions.download}
                    </a>
                    <button type="button" className="btn btn-secondary" onClick={dropResult}>
                      {t.changeSettings}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">{t.layout}</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">{LAYOUTS.map((l) => radio(ids.layout, spec.layout === l, () => update("layout", l), t.layouts[l]))}</div>
                  </fieldset>
                  {spec.layout === "grid" && (
                    <>
                      <div className="flex flex-wrap gap-3">
                        <div className="space-y-1">
                          <label htmlFor={ids.columns} className="text-sm font-semibold">
                            {t.columns}
                          </label>
                          <select id={ids.columns} value={spec.columns} onChange={(e) => update("columns", Number(e.target.value))} className="input block">
                            <option value={0}>{t.auto}</option>
                            {[1, 2, 3, 4, 5, 6].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label htmlFor={ids.shape} className="text-sm font-semibold">
                            {t.shape}
                          </label>
                          <select id={ids.shape} value={spec.shape} onChange={(e) => update("shape", e.target.value as CellShape)} className="input block">
                            {SHAPES.map((s) => (
                              <option key={s} value={s}>
                                {t.shapes[s]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <fieldset className="space-y-2">
                        <legend className="text-sm font-semibold">{t.fit}</legend>
                        <div className="flex flex-wrap gap-x-4 gap-y-2">
                          {(["cover", "contain"] as CellFit[]).map((f) => radio(ids.fit, spec.fit === f, () => update("fit", f), f === "cover" ? t.cover : t.contain))}
                        </div>
                      </fieldset>
                    </>
                  )}
                  <div className="space-y-1">
                    <label htmlFor={ids.width} className="text-sm font-semibold">
                      {t.width}
                    </label>
                    <input
                      id={ids.width}
                      type="number"
                      min={MIN_WIDTH}
                      max={MAX_WIDTH}
                      step={10}
                      value={spec.width}
                      onChange={(e) => update("width", Math.min(MAX_WIDTH, Math.max(1, Number(e.target.value) || 0)))}
                      onBlur={() => update("width", Math.max(MIN_WIDTH, spec.width))}
                      className="input block w-32 tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor={ids.gap} className="text-sm font-semibold">
                      {t.gap}: <span className="tabular-nums">{spec.gap} px</span>
                    </label>
                    <input id={ids.gap} type="range" min={0} max={100} value={spec.gap} onChange={(e) => update("gap", Number(e.target.value))} className="accent-[var(--color-accent)] block w-full" />
                  </div>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">{t.format}</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                      {radio(ids.format, !jpeg, () => {
                        setJpeg(false);
                        dropResult();
                      }, "PNG")}
                      {radio(ids.format, jpeg, () => {
                        setJpeg(true);
                        dropResult();
                      }, "JPG")}
                    </div>
                  </fieldset>
                  <div className="flex flex-wrap items-center gap-4">
                    <label htmlFor={ids.color} className="flex items-center gap-2 text-sm font-semibold">
                      {t.background}
                      <input
                        id={ids.color}
                        type="color"
                        value={background}
                        disabled={!jpeg && transparent}
                        onChange={(e) => {
                          setBackground(e.target.value);
                          dropResult();
                        }}
                        className="border-border h-9 w-12 cursor-pointer rounded border disabled:opacity-40"
                      />
                    </label>
                    {!jpeg && (
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={transparent} onChange={(e) => {
                            setTransparent(e.target.checked);
                            dropResult();
                          }} className="accent-[var(--color-accent)] size-4" />
                        {t.transparent}
                      </label>
                    )}
                  </div>
                  {failure && (
                    <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="collage-error">
                      <CircleAlert size={18} aria-hidden="true" /> {failure}
                    </p>
                  )}
                  <button type="button" className="btn btn-primary w-full px-6" onClick={run} disabled={ready.length < 2 || !plan || tooBig || running}>
                    {running ? t.working : ui.action}
                  </button>
                  {ready.length < 2 && <p className="text-muted text-xs">{t.needTwo}</p>}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
