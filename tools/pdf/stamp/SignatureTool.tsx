"use client";

/**
 * Add a handwritten signature to a PDF: draw it, type it or use a scan, drag
 * it into place on a preview of the page, set its size, and sign one page or
 * every page in the same spot. Everything stays in the browser.
 */
import { CircleAlert, Eraser, ImagePlus, Undo2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { ToolError } from "@/lib/validation/errors";
import { MAX_INPUT_PIXELS } from "@/tools/image/shared/geometry";
import type { ToolUiProps } from "@/tools/types";
import { usePageThumb, useSizes } from "./PageGeometryTools";
import { MAX_WATERMARK_IMAGE_BYTES, prepareWatermarkImage, WATERMARK_IMAGE_FORMATS, WATERMARK_IMAGE_KINDS } from "./prepare-image";
import { signatureBox } from "./signature";
import { StampInput, StampResult, StampRunButton, useStampJob } from "./StampFrame";

type Mode = "draw" | "type" | "upload";
type Pt = [number, number];
interface Sig {
  bytes: Uint8Array;
  kind: "png" | "jpeg";
  width: number;
  height: number;
  /** data: URL for the on-page preview. */
  url: string;
}

const PAD_W = 600;
const PAD_H = 200;
const PEN = 3;
const INKS = { black: "#111827", blue: "#1d3a9e" } as const;
const FONTS = {
  script: '"Segoe Script", "Bradley Hand", "Snell Roundhand", "Brush Script MT", "URW Chancery L", cursive',
  italic: 'Georgia, "Times New Roman", serif',
} as const;
const CHECKER = "bg-[length:16px_16px] bg-[linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%),linear-gradient(45deg,#e5e7eb_25%,transparent_25%,transparent_75%,#e5e7eb_75%)] bg-[position:0_0,8px_8px]";

function fromDataUrl(url: string, width: number, height: number): Sig {
  const bin = atob(url.slice(url.indexOf(",") + 1));
  return { bytes: Uint8Array.from(bin, (c) => c.charCodeAt(0)), kind: "png", width, height, url };
}

/** Smooth strokes through the midpoints of their points. */
function drawStrokes(ctx: CanvasRenderingContext2D, strokes: Pt[][], color: string, scale: number, ox = 0, oy = 0) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = PEN * scale;
  const X = (p: Pt) => (p[0] - ox) * scale;
  const Y = (p: Pt) => (p[1] - oy) * scale;
  for (const s of strokes) {
    if (s.length === 1) {
      ctx.beginPath();
      ctx.arc(X(s[0]!), Y(s[0]!), (PEN / 2) * scale, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(X(s[0]!), Y(s[0]!));
    for (let i = 1; i < s.length - 1; i++) ctx.quadraticCurveTo(X(s[i]!), Y(s[i]!), (X(s[i]!) + X(s[i + 1]!)) / 2, (Y(s[i]!) + Y(s[i + 1]!)) / 2);
    ctx.lineTo(X(s[s.length - 1]!), Y(s[s.length - 1]!));
    ctx.stroke();
  }
}

function paintPad(c: HTMLCanvasElement | null, all: Pt[][], color: string) {
  const ctx = c?.getContext("2d");
  if (!c || !ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (c.width !== PAD_W * dpr) {
    c.width = PAD_W * dpr;
    c.height = PAD_H * dpr;
  }
  ctx.clearRect(0, 0, c.width, c.height);
  drawStrokes(ctx, all, color, dpr);
}

/** The ink only, cropped to its bounds, at three times the pad's resolution, on a transparent background. */
function strokesToSig(strokes: Pt[][], color: string): Sig | null {
  const pts = strokes.flat();
  if (!pts.length) return null;
  const pad = PEN;
  const minX = Math.min(...pts.map((p) => p[0])) - pad;
  const minY = Math.min(...pts.map((p) => p[1])) - pad;
  const w = Math.max(...pts.map((p) => p[0])) + pad - minX;
  const h = Math.max(...pts.map((p) => p[1])) + pad - minY;
  const k = 3;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(w * k);
  canvas.height = Math.ceil(h * k);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  drawStrokes(ctx, strokes, color, k, minX, minY);
  return fromDataUrl(canvas.toDataURL("image/png"), canvas.width, canvas.height);
}

function textToSig(text: string, style: keyof typeof FONTS, color: string): Sig | null {
  if (!text.trim()) return null;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const font = `${style === "italic" ? "italic " : ""}120px ${FONTS[style]}`;
  ctx.font = font;
  const m = ctx.measureText(text);
  const pad = 16;
  const left = Math.ceil(m.actualBoundingBoxLeft);
  const ascent = Math.ceil(m.actualBoundingBoxAscent);
  canvas.width = Math.max(1, Math.ceil(left + m.actualBoundingBoxRight) + 2 * pad);
  canvas.height = Math.max(1, ascent + Math.ceil(m.actualBoundingBoxDescent) + 2 * pad);
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.fillText(text, pad + left, pad + ascent);
  return fromDataUrl(canvas.toDataURL("image/png"), canvas.width, canvas.height);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new ToolError("corrupt_image"));
    r.readAsDataURL(blob);
  });
}

export function SignatureTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["add-handwritten-signature"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  // The last page is where documents are usually signed.
  const [page, setPage] = useState(1);
  const job = useStampJob(slug, input, (count) => setPage(count));
  const { pageCount, busy } = job;
  const sizes = useSizes(job);

  const [mode, setMode] = useState<Mode>("draw");
  const [ink, setInk] = useState<keyof typeof INKS>("black");
  const [strokes, setStrokes] = useState<Pt[][]>([]);
  const [drawn, setDrawn] = useState<Sig | null>(null);
  const [typed, setTyped] = useState({ text: "", style: "script" as keyof typeof FONTS });
  const [typedSig, setTypedSig] = useState<Sig | null>(null);
  const [upload, setUpload] = useState<(Sig & { name: string }) | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pos, setPos] = useState({ x: 0.7, y: 0.85, width: 0.3 });
  const [every, setEvery] = useState(false);

  const padRef = useRef<HTMLCanvasElement>(null);
  const current = useRef<Pt[] | null>(null);
  const dragging = useRef(false);

  const sig = mode === "draw" ? drawn : mode === "type" ? typedSig : upload;
  const index = Math.min(Math.max(page, 1), Math.max(pageCount, 1)) - 1;
  const thumb = usePageThumb(job.file, index, 560);
  const shown = sizes?.[index];

  const repaint = (all: Pt[][], color: string) => paintPad(padRef.current, all, color);
  // The pad is unmounted while another mode or the result is shown: draw the kept strokes again when it returns.
  const phase = job.phase.kind;
  useEffect(() => {
    if (mode === "draw" && phase !== "done") paintPad(padRef.current, strokes, INKS[ink]);
  }, [mode, phase, strokes, ink]);
  function commit(next: Pt[][], color = INKS[ink]) {
    setStrokes(next);
    setDrawn(strokesToSig(next, color));
    repaint(next, color);
  }
  const padPoint = (e: PointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * PAD_W, ((e.clientY - r.top) / r.height) * PAD_H];
  };

  function retype(next: typeof typed, color = INKS[ink]) {
    setTyped(next);
    setTypedSig(textToSig(next.text, next.style, color));
  }
  function changeInk(next: keyof typeof INKS) {
    setInk(next);
    setDrawn(strokesToSig(strokes, INKS[next]));
    repaint(strokes, INKS[next]);
    setTypedSig(textToSig(typed.text, typed.style, INKS[next]));
  }

  async function chooseImage(file: File | undefined) {
    if (!file) return;
    setUploadError(null);
    try {
      const img = await prepareWatermarkImage(file);
      const url = await blobToDataUrl(new Blob([img.bytes as BlobPart], { type: img.kind === "png" ? "image/png" : "image/jpeg" }));
      setUpload({ bytes: img.bytes, kind: img.kind, width: img.width, height: img.height, url, name: file.name });
    } catch (err) {
      const code = ToolError.from(err).code;
      setUploadError(format(common.errors[code], { formats: WATERMARK_IMAGE_FORMATS, size: formatBytes(MAX_WATERMARK_IMAGE_BYTES, locale), pixels: Math.floor(MAX_INPUT_PIXELS / 1_000_000), max: 1, min: 1 }));
    }
  }

  // Placement on the preview, in the same units the PDF code uses.
  const aspect = shown ? shown.height / shown.width : 1.414;
  const box = sig ? signatureBox(sig, { width: 1, height: aspect }, pos) : null;
  const moveTo = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPos((p) => ({ ...p, x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }));
  };
  function nudge(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d || !box) return;
    e.preventDefault();
    // Start from where the box is actually drawn, so a box held in at an edge moves at once.
    const cx = box.x + box.width / 2;
    const cy = 1 - (box.y + box.height / 2) / aspect;
    setPos((p) => ({ ...p, x: Math.min(1, Math.max(0, cx + d[0]!)), y: Math.min(1, Math.max(0, cy + d[1]!)) }));
  }

  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.signedSummary, { count: d.count, total })} previewAlt={(p) => format(ui.resultAlt, { page: p })} changeSettings={ui.changeSettings} previewTestId="signature-result-preview" />;
  }

  const tab = (m: Mode) => (
    <button key={m} type="button" role="tab" id={`${id}-tab-${m}`} aria-selected={mode === m} aria-controls={`${id}-panel`} className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${mode === m ? "bg-accent text-white" : "bg-surface-2 hover:bg-surface-3"}`} onClick={() => setMode(m)} data-testid={`signature-mode-${m}`}>
      {ui.modes[m]}
    </button>
  );

  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="signature" />
      {pageCount > 0 && (
        <fieldset disabled={busy} className="card space-y-5 p-4 sm:p-5">
          <div className="space-y-3">
            <p className="text-sm font-semibold">{ui.signature}</p>
            <div role="tablist" aria-label={ui.signature} className="flex flex-wrap gap-2">
              {(["draw", "type", "upload"] as const).map(tab)}
            </div>
            <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${mode}`} className="space-y-3">
              {mode !== "upload" && (
                <div className="flex flex-wrap items-center gap-3 text-sm" role="radiogroup" aria-label={ui.ink}>
                  <span className="font-semibold">{ui.ink}</span>
                  {(Object.keys(INKS) as (keyof typeof INKS)[]).map((k) => (
                    <label key={k} className="flex items-center gap-2">
                      <input type="radio" name={`${id}-ink`} checked={ink === k} onChange={() => changeInk(k)} className="accent-[var(--color-accent)] size-4" />
                      <span className="inline-block size-3 rounded-full" style={{ background: INKS[k] }} aria-hidden="true" />
                      {ui.inks[k]}
                    </label>
                  ))}
                </div>
              )}
              {mode === "draw" && (
                <>
                  <canvas
                    ref={padRef}
                    width={PAD_W}
                    height={PAD_H}
                    role="img"
                    aria-label={ui.padLabel}
                    className="border-border block aspect-[3/1] w-full max-w-xl cursor-crosshair touch-none rounded-lg border bg-white"
                    data-testid="signature-pad"
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      current.current = [padPoint(e)];
                      repaint([...strokes, current.current], INKS[ink]);
                    }}
                    onPointerMove={(e) => {
                      if (!current.current) return;
                      current.current.push(padPoint(e));
                      repaint([...strokes, current.current], INKS[ink]);
                    }}
                    onPointerUp={() => {
                      if (!current.current) return;
                      const done = current.current;
                      current.current = null;
                      commit([...strokes, done]);
                    }}
                    onPointerCancel={() => {
                      current.current = null;
                      repaint(strokes, INKS[ink]);
                    }}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-muted me-auto text-xs">{ui.drawHint}</p>
                    <button type="button" className="btn btn-ghost min-h-11" disabled={!strokes.length} onClick={() => commit(strokes.slice(0, -1))} data-testid="signature-undo">
                      <Undo2 size={16} aria-hidden="true" /> {ui.undo}
                    </button>
                    <button type="button" className="btn btn-ghost min-h-11" disabled={!strokes.length} onClick={() => commit([])} data-testid="signature-clear">
                      <Eraser size={16} aria-hidden="true" /> {ui.clear}
                    </button>
                  </div>
                </>
              )}
              {mode === "type" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor={`${id}-name`} className="text-sm font-semibold">
                      {ui.typeLabel}
                    </label>
                    <input id={`${id}-name`} className="input mt-1" value={typed.text} maxLength={80} autoComplete="name" onChange={(e) => retype({ ...typed, text: e.target.value })} data-testid="signature-text" />
                  </div>
                  <div>
                    <label htmlFor={`${id}-style`} className="text-sm font-semibold">
                      {ui.style}
                    </label>
                    <select id={`${id}-style`} className="input mt-1" value={typed.style} onChange={(e) => retype({ ...typed, style: e.target.value as keyof typeof FONTS })}>
                      {(Object.keys(FONTS) as (keyof typeof FONTS)[]).map((k) => (
                        <option key={k} value={k}>
                          {ui.styles[k]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="text-muted text-xs sm:col-span-2">{ui.typeNote}</p>
                </div>
              )}
              {mode === "upload" && (
                <div className="space-y-2">
                  <label htmlFor={`${id}-img`} className="btn btn-secondary cursor-pointer has-[:focus-visible]:ring-2">
                    <ImagePlus size={18} aria-hidden="true" /> {upload ? ui.changeImage : ui.chooseImage}
                    <input
                      id={`${id}-img`}
                      type="file"
                      accept={WATERMARK_IMAGE_KINDS.map((k) => `image/${k}`).join(",")}
                      className="sr-only"
                      data-testid="signature-image-input"
                      onChange={(e) => {
                        void chooseImage(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {upload && (
                    <p className="text-muted min-w-0 truncate text-xs" data-testid="signature-image-info">
                      {upload.name} · {upload.width} × {upload.height} px
                    </p>
                  )}
                  <p className="text-muted text-xs">{format(ui.imageHint, { formats: WATERMARK_IMAGE_FORMATS })}</p>
                  {uploadError && (
                    <p role="alert" className="text-danger flex items-start gap-2 text-sm" data-testid="signature-image-error">
                      <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> {uploadError}
                    </p>
                  )}
                </div>
              )}
              {sig && mode !== "draw" && (
                <div className={`inline-flex max-w-full rounded-lg p-2 ${CHECKER}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- local data: URL of the signature */}
                  <img src={sig.url} alt="" className="max-h-20 max-w-full object-contain" data-testid="signature-thumb" />
                </div>
              )}
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_16rem]">
            <div className="space-y-2">
              <p className="text-sm font-semibold">{ui.place}</p>
              {thumb ? (
                <div
                  className="relative inline-block max-w-full cursor-crosshair touch-none overflow-hidden rounded select-none"
                  onPointerDown={(e) => {
                    if (!sig) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    dragging.current = true;
                    moveTo(e);
                  }}
                  onPointerMove={(e) => dragging.current && moveTo(e)}
                  onPointerUp={() => (dragging.current = false)}
                  onPointerCancel={() => (dragging.current = false)}
                  data-testid="signature-page"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- local blob: a page of the chosen PDF */}
                  <img src={thumb} alt={format(ui.previewAlt, { page: index + 1 })} draggable={false} className="border-border block max-h-[32rem] w-auto max-w-full rounded border" />
                  {sig && box && (
                    <div
                      tabIndex={0}
                      role="img"
                      aria-label={format(ui.moveLabel, { page: index + 1 })}
                      onKeyDown={nudge}
                      className="outline-accent absolute outline-2 outline-offset-2 outline-dashed focus-visible:outline-solid"
                      style={{ left: `${box.x * 100}%`, top: `${((aspect - box.y - box.height) / aspect) * 100}%`, width: `${box.width * 100}%`, height: `${(box.height / aspect) * 100}%` }}
                      data-testid="signature-overlay"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- local data: URL of the signature */}
                      <img src={sig.url} alt="" draggable={false} className="pointer-events-none block size-full" />
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-surface-2 h-72 w-52 animate-pulse rounded" />
              )}
              <p className="text-muted text-xs">{ui.placeHint}</p>
            </div>
            <div className="space-y-4">
              <div>
                <label htmlFor={`${id}-page`} className="text-sm font-semibold">
                  {ui.page}
                </label>
                <input id={`${id}-page`} type="number" inputMode="numeric" min={1} max={pageCount} className="input mt-1" value={page} onChange={(e) => setPage(Math.round(Number(e.target.value)) || 1)} data-testid="signature-page-number" />
              </div>
              <div>
                <label htmlFor={`${id}-size`} className="text-sm font-semibold">
                  {ui.size} <span className="text-muted font-normal tabular-nums">{Math.round(pos.width * 100)}%</span>
                </label>
                <input id={`${id}-size`} type="range" min={5} max={80} step={1} value={Math.round(pos.width * 100)} onChange={(e) => setPos({ ...pos, width: Number(e.target.value) / 100 })} className="accent-[var(--color-accent)] mt-2 w-full" data-testid="signature-size" />
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-semibold">{ui.applyTo}</legend>
                {([false, true] as const).map((v) => (
                  <label key={String(v)} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-every`} checked={every === v} onChange={() => setEvery(v)} className="accent-[var(--color-accent)] size-4" data-testid={v ? "signature-every" : "signature-this"} />
                    {v ? ui.apply.all : ui.apply.this}
                  </label>
                ))}
              </fieldset>
            </div>
          </div>

          <div className="space-y-2">
            {!sig && <p className="text-muted text-sm">{ui.needSignature}</p>}
            <StampRunButton
              job={job}
              label={ui.run}
              disabled={!sig}
              testId="signature-run"
              onClick={() =>
                sig &&
                void job.run(
                  "signature",
                  { image: { buffer: sig.bytes.slice().buffer as ArrayBuffer, kind: sig.kind }, options: { pages: every ? Array.from({ length: pageCount }, (_, i) => i) : [index], ...pos } },
                  ui.suffix,
                  index + 1,
                  (r) => r.signed,
                )
              }
            />
            <p className="text-muted text-xs">{ui.note}</p>
          </div>
        </fieldset>
      )}
    </div>
  );
}
