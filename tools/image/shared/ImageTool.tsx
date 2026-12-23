"use client";

/**
 * Shared UI for the image tools: JPG to PNG, PNG to JPG, Resize, Compress JPG
 * (batches of images) and Crop (one image with an interactive crop frame).
 * Images are decoded and encoded by the browser in the image worker.
 */
import { CircleAlert, CircleCheck, Download, ImageIcon, LoaderCircle, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { sniffBlob } from "@/lib/validation/signatures";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { ImageProcessor } from "./client";
import { cornerRadius, framedSize, rotatedSize, type Adjustment, type Rotation } from "./filters";
import {
  capLongestSide,
  centredRect,
  clampRect,
  fitsCanvas,
  MAX_INPUT_PIXELS,
  MAX_OUTPUT_PIXELS,
  MIME,
  outputFileName,
  resizeTarget,
  withAspect,
  type OutputFormat,
  type Rect,
  type ResizeSpec,
  type Size,
} from "./geometry";

export type ImageToolMode = "to-png" | "to-jpg" | "to-webp" | "convert" | "resize" | "compress" | "crop" | "rotate" | "flip" | "grayscale" | "invert" | AdjustMode | "compress-webp" | "grayscale-png" | "corners" | "border";
type AdjustMode = "brightness" | "contrast" | "saturation" | "blur" | "pixelate";
/** Slider range and default for each adjustment; percentages for the first three, pixels for the rest. */
const ADJUST: Record<AdjustMode, { min: number; max: number; initial: number; unit: "%" | "px" }> = {
  brightness: { min: -100, max: 100, initial: 20, unit: "%" },
  contrast: { min: -100, max: 100, initial: 20, unit: "%" },
  saturation: { min: -100, max: 100, initial: 30, unit: "%" },
  blur: { min: 1, max: 100, initial: 8, unit: "px" },
  pixelate: { min: 2, max: 200, initial: 12, unit: "px" },
};
const isAdjust = (mode: ImageToolMode): mode is AdjustMode => mode in ADJUST;
type SliderMode = AdjustMode | "corners" | "border";
/** Every mode with one slider: the adjustments, corner radius (% of the shorter side) and border width. */
const SLIDER: Record<SliderMode, { min: number; max: number; initial: number; unit: "%" | "px" }> = {
  ...ADJUST,
  corners: { min: 1, max: 50, initial: 10, unit: "%" },
  border: { min: 1, max: 200, initial: 20, unit: "px" },
};
const hasSlider = (mode: ImageToolMode): mode is SliderMode => mode in SLIDER;
/** Side of the thumbnail box (size-14), for scaling the blur preview. */
const THUMB_PX = 56;

type ImageKind = "jpeg" | "png" | "webp" | "gif" | "bmp" | "avif";
const IMAGE_KINDS: readonly string[] = ["jpeg", "png", "webp", "gif", "bmp", "avif"];
const KIND_LABEL: Record<ImageKind, string> = { jpeg: "JPG", png: "PNG", webp: "WebP", gif: "GIF", bmp: "BMP", avif: "AVIF" };
const KIND_MIME: Record<ImageKind, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif" };
/** Formats the batch converter can write. */
const TARGETS: readonly OutputFormat[] = ["jpeg", "png", "webp"];
const TARGET_LABEL: Record<OutputFormat, string> = { jpeg: "JPG", png: "PNG", webp: "WebP" };
/** Modes whose output name is the input's with a new extension, and whose size never changes. */
const CONVERT_MODES: readonly ImageToolMode[] = ["to-png", "to-jpg", "to-webp", "convert"];
/** Modes whose output size differs from the input's, shown as "→ W × H". */
const SIZE_MODES: readonly ImageToolMode[] = ["resize", "compress", "compress-webp", "crop", "rotate", "border"];
type FlipAxis = "x" | "y" | "both";

interface Output {
  url: string;
  name: string;
  size: number;
  width: number;
  height: number;
  /** Compress JPG: the original was already smaller, so it is kept. */
  kept?: boolean;
  bytes: Uint8Array;
}

interface Item {
  id: string;
  file: File;
  kind?: ImageKind;
  url: string;
  status: "checking" | "ok" | "error";
  size?: Size;
  error?: ToolErrorCode;
  output?: Output;
}

type Phase =
  | { kind: "idle"; notice?: ToolErrorCode }
  | { kind: "working"; done: number; total: number }
  | { kind: "done"; zip?: { url: string; name: string; size: number } }
  | { kind: "error"; code: ToolErrorCode; fileName?: string };

type ResizeMode = ResizeSpec["mode"];
const ASPECTS: { id: string; ratio: number | null }[] = [
  { id: "free", ratio: null },
  { id: "original", ratio: null },
  { id: "1:1", ratio: 1 },
  { id: "4:3", ratio: 4 / 3 },
  { id: "3:2", ratio: 3 / 2 },
  { id: "16:9", ratio: 16 / 9 },
  { id: "3:4", ratio: 3 / 4 },
  { id: "9:16", ratio: 9 / 16 },
];
const MAX_SIDES = [0, 3840, 2560, 1920, 1280] as const;

let idCounter = 0;
const nextId = () => `img${++idCounter}`;

/** The output format for an input of `kind` in `mode`. */
function outputFormat(mode: ImageToolMode, kind: ImageKind, target: OutputFormat = "jpeg"): OutputFormat {
  if (mode === "convert") return target;
  if (mode === "to-png" || mode === "grayscale-png") return "png";
  if (mode === "to-jpg" || mode === "compress") return "jpeg";
  if (mode === "to-webp" || mode === "compress-webp") return "webp";
  // Rounded corners need transparency, which JPG doesn't have.
  if (mode === "corners" && kind === "jpeg") return "png";
  // GIF, BMP and AVIF can't be written by browsers; PNG keeps them exactly.
  return kind === "gif" || kind === "bmp" || kind === "avif" ? "png" : kind;
}

export function ImageTool({ mode, slug, input, messages: toolMessages }: ToolUiProps & { mode: ImageToolMode }) {
  const ui = (toolMessages as Messages["tools"]["jpg-to-png"]).ui;
  const { locale, common } = useI18n();
  const t = common.imageTool;
  const single = mode === "crop";
  const accept = input.kinds.filter((k): k is ImageKind => IMAGE_KINDS.includes(k));
  const formats = accept.map((k) => KIND_LABEL[k]).join(", ");

  const [items, setItems] = useState<Item[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [announcement, setAnnouncement] = useState("");
  // Options
  const compressing = mode === "compress" || mode === "compress-webp";
  const [targetFormat, setTargetFormat] = useState<OutputFormat>("jpeg");
  const [quality, setQuality] = useState(compressing ? 75 : mode === "to-webp" ? 80 : 90);
  const [background, setBackground] = useState("#ffffff");
  const [borderColor, setBorderColor] = useState("#ffffff");
  const borderColorId = useId();
  const [resizeMode, setResizeMode] = useState<ResizeMode>("percent");
  const [percent, setPercent] = useState("50");
  const [boxW, setBoxW] = useState("1920");
  const [boxH, setBoxH] = useState("1080");
  const [maxSide, setMaxSide] = useState<(typeof MAX_SIDES)[number]>(0);
  const [aspect, setAspect] = useState("free");
  const [crop, setCrop] = useState<Rect | null>(null);
  const [rotation, setRotation] = useState<Exclude<Rotation, 0>>(90);
  const [flip, setFlip] = useState<FlipAxis>("x");
  const [amount, setAmount] = useState(hasSlider(mode) ? SLIDER[mode].initial : 0);
  const amountId = useId();

  const processorRef = useRef<ImageProcessor | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const itemsRef = useRef<Item[]>([]);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const qualityId = useId();
  const bgId = useId();

  useEffect(() => {
    const processor = new ImageProcessor();
    processorRef.current = processor;
    return () => {
      processor.dispose();
      for (const item of itemsRef.current) {
        URL.revokeObjectURL(item.url);
        if (item.output) URL.revokeObjectURL(item.output.url);
      }
    };
  }, []);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const zipUrl = phase.kind === "done" ? phase.zip?.url : undefined;
  useEffect(() => {
    if (!zipUrl) return;
    return () => URL.revokeObjectURL(zipUrl);
  }, [zipUrl]);

  useEffect(() => {
    if (phase.kind === "done") resultHeadingRef.current?.focus();
  }, [phase.kind]);

  const update = (id: string, patch: Partial<Item>) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const clearOutputs = useCallback(() => {
    setItems((list) =>
      list.map((x) => {
        if (x.output) URL.revokeObjectURL(x.output.url);
        return { ...x, output: undefined };
      }),
    );
  }, []);

  const inspect = useCallback(
    async (item: Item) => {
      try {
        const kind = await sniffBlob(item.file);
        if (!kind || !accept.includes(kind as ImageKind)) throw new ToolError("wrong_format");
        const typed = new Blob([item.file], { type: KIND_MIME[kind as ImageKind] });
        const size = await processorRef.current!.probe(typed);
        if (size.width * size.height > MAX_INPUT_PIXELS) throw new ToolError("image_too_large");
        update(item.id, { status: "ok", kind: kind as ImageKind, size });
        if (single) setCrop(centredRect(size, null));
      } catch (err) {
        const code = ToolError.from(err).code;
        if (code !== "aborted") update(item.id, { status: "error", error: code });
      }
    },
    // `accept` comes from input.kinds, fixed for a tool.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [single],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      let accepted = files;
      if (single) {
        for (const old of itemsRef.current) URL.revokeObjectURL(old.url);
        itemsRef.current = [];
        accepted = files.slice(0, 1);
        setCrop(null);
        setAspect("free");
      }
      const room = Math.max(0, input.maxFiles - itemsRef.current.length);
      accepted = accepted.slice(0, room);
      const added: Item[] = accepted.map((file) => {
        let error: ToolErrorCode | undefined;
        if (file.size === 0) error = "empty_file";
        else if (file.size > input.maxFileBytes) error = "file_too_large";
        return { id: nextId(), file, url: URL.createObjectURL(file), status: error ? "error" : "checking", error };
      });
      itemsRef.current = [...itemsRef.current, ...added];
      setItems(itemsRef.current);
      // One at a time keeps memory bounded for large photos.
      void added
        .filter((x) => x.status === "checking")
        .reduce((chain, item) => chain.then(() => inspect(item)), Promise.resolve());
      setAnnouncement(plural(locale, added.length, common.dropzone.addedAnnouncement));
      const notice: ToolErrorCode | undefined = single && files.length > 1 ? undefined : accepted.length < files.length ? "too_many_files" : undefined;
      setPhase({ kind: "idle", notice });
    },
    [common.dropzone.addedAnnouncement, input.maxFileBytes, input.maxFiles, inspect, locale, single],
  );

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => addFiles(handed));
  }, [slug, addFiles]);

  function remove(id: string) {
    setItems((list) => {
      const gone = list.find((x) => x.id === id);
      if (gone) {
        URL.revokeObjectURL(gone.url);
        if (gone.output) URL.revokeObjectURL(gone.output.url);
      }
      return list.filter((x) => x.id !== id);
    });
    setPhase({ kind: "idle" });
  }

  function reset() {
    abortRef.current?.abort();
    for (const item of itemsRef.current) {
      URL.revokeObjectURL(item.url);
      if (item.output) URL.revokeObjectURL(item.output.url);
    }
    itemsRef.current = [];
    setItems([]);
    setCrop(null);
    setPhase({ kind: "idle" });
  }

  // ── Derived ──────────────────────────────────────────────────────────────
  const valid = items.filter((x) => x.status === "ok");
  const checking = items.some((x) => x.status === "checking");
  const invalidCount = items.filter((x) => x.status === "error").length;
  const working = phase.kind === "working";

  const resizeSpec = useMemo((): ResizeSpec | null => {
    const n = (s: string) => (Number.isFinite(Number(s)) && Number(s) > 0 ? Number(s) : null);
    if (resizeMode === "percent") return n(percent) && n(percent)! <= 1000 ? { mode: "percent", percent: n(percent)! } : null;
    if (resizeMode === "width") return n(boxW) ? { mode: "width", width: n(boxW)! } : null;
    if (resizeMode === "height") return n(boxH) ? { mode: "height", height: n(boxH)! } : null;
    if (n(boxW) && n(boxH)) return { mode: resizeMode, width: n(boxW)!, height: n(boxH)! };
    return null;
  }, [resizeMode, percent, boxW, boxH]);

  /** Output size for an item, or null when the options are incomplete. */
  const targetFor = (item: Item): Size | null => {
    if (!item.size) return null;
    if (mode === "resize") return resizeSpec ? resizeTarget(item.size, resizeSpec) : null;
    if (compressing) return maxSide ? capLongestSide(item.size, maxSide) : item.size;
    if (mode === "crop") return crop ? { width: crop.width, height: crop.height } : null;
    return item.size;
  };
  /** The size shown for an item's result: after rotating, when the mode rotates. */
  const shownSize = (item: Item): Size | null => {
    const target = targetFor(item);
    if (target && mode === "border") return framedSize(target, amount);
    return target && mode === "rotate" ? rotatedSize(target, rotation) : target;
  };
  /** CSS preview of rotate, flip, filter and adjustment modes on a thumbnail. */
  const previewStyle = (item: Item): CSSProperties | undefined => {
    const scale = item.size ? THUMB_PX / Math.max(item.size.width, item.size.height) : 0;
    if (mode === "corners" && item.size) return { borderRadius: `${cornerRadius(item.size, amount) * scale}px` };
    if (mode === "border") return { padding: `${Math.max(1, amount * scale)}px`, background: borderColor, boxSizing: "border-box" };
    if (mode === "grayscale-png") return { filter: "grayscale(1)" };
    return mode === "brightness" || mode === "contrast" || mode === "saturation"
      ? { filter: `${mode === "saturation" ? "saturate" : mode}(${1 + amount / 100})` }
      : mode === "blur" && item.size
        ? { filter: `blur(${((amount / 1.7) * THUMB_PX) / Math.max(item.size.width, item.size.height)}px)` }
        : mode === "rotate"
      ? { transform: `rotate(${rotation}deg)` }
      : mode === "flip"
        ? { transform: `scale(${flip === "y" ? 1 : -1}, ${flip === "x" ? 1 : -1})` }
        : mode === "grayscale" || mode === "invert"
          ? { filter: `${mode}(1)` }
          : undefined;
  };

  const oversized = valid.some((x) => {
    const target = shownSize(x);
    return target !== null && !fitsCanvas(target);
  });
  let blocked: string | null = null;
  if (mode === "resize" && !resizeSpec) blocked = t.invalidSize;
  else if (oversized) blocked = format(t.tooBig, { pixels: Math.floor(MAX_OUTPUT_PIXELS / 1_000_000) });
  else if (invalidCount > 0) blocked = t.removeInvalid;
  const canRun = valid.length > 0 && !checking && !blocked && !working;

  // ── Run ──────────────────────────────────────────────────────────────────
  async function run() {
    if (!canRun) return;
    clearOutputs();
    const controller = new AbortController();
    abortRef.current = controller;
    const total = valid.length;
    setPhase({ kind: "working", done: 0, total });
    const outputs: { id: string; output: Output }[] = [];
    let current: Item | undefined;
    try {
      for (const [i, item] of valid.entries()) {
        current = item;
        if (controller.signal.aborted) throw new ToolError("aborted");
        const fmt = outputFormat(mode, item.kind!, targetFormat);
        const target = targetFor(item)!;
        const buffer = await item.file.arrayBuffer();
        const r = await processorRef.current!.process(
          {
            buffer,
            mime: KIND_MIME[item.kind!],
            format: fmt,
            quality: fmt === "png" ? undefined : quality / 100,
            background: fmt === "jpeg" ? background : undefined,
            crop: mode === "crop" && crop ? crop : undefined,
            size: target,
            rotate: mode === "rotate" ? rotation : undefined,
            flipX: mode === "flip" && flip !== "y",
            flipY: mode === "flip" && flip !== "x",
            filter: mode === "grayscale" || mode === "invert" ? mode : mode === "grayscale-png" ? "grayscale" : undefined,
            corners: mode === "corners" ? amount : undefined,
            border: mode === "border" ? { width: amount, color: borderColor } : undefined,
            adjust: isAdjust(mode) ? adjustment(mode, amount) : undefined,
          },
          controller.signal,
        );
        let bytes = new Uint8Array(r.buffer);
        let kept = false;
        // Compressing must never make a photo bigger: keep the original instead.
        if (compressing && !maxSide && bytes.byteLength >= item.file.size) {
          bytes = new Uint8Array(await item.file.arrayBuffer());
          kept = true;
        }
        const suffix = CONVERT_MODES.includes(mode) ? "" : `-${ui.suffix}`;
        const name = sanitizeFileName(outputFileName(item.file.name, fmt, suffix), outputFileName("x", fmt).slice(1), "image");
        const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME[fmt] });
        outputs.push({ id: item.id, output: { url: URL.createObjectURL(blob), name, size: blob.size, width: r.width, height: r.height, kept, bytes } });
        setPhase({ kind: "working", done: i + 1, total });
      }
      const byId = new Map(outputs.map((o) => [o.id, o.output]));
      setItems((list) => list.map((x) => (byId.has(x.id) ? { ...x, output: byId.get(x.id) } : x)));
      let zip: { url: string; name: string; size: number } | undefined;
      if (outputs.length > 1) {
        const blob = new Blob([zipFiles(outputs.map((o) => ({ name: o.output.name, bytes: o.output.bytes }))) as Uint8Array<ArrayBuffer>], {
          type: "application/zip",
        });
        zip = { url: URL.createObjectURL(blob), name: `${ui.zipName}.zip`, size: blob.size };
      }
      setPhase({ kind: "done", zip });
      recordRecent(slug);
    } catch (err) {
      for (const o of outputs) URL.revokeObjectURL(o.output.url);
      const e = ToolError.from(err);
      if (e.code === "aborted") setPhase({ kind: "idle", notice: "aborted" });
      else {
        if (e.code === "unknown") console.error(`[${slug}]`, e.detail);
        setPhase({ kind: "error", code: e.code, fileName: current?.file.name });
      }
    } finally {
      abortRef.current = null;
    }
  }

  const errorText = (code: ToolErrorCode) =>
    format(common.errors[code], {
      size: formatBytes(input.maxFileBytes, locale),
      min: input.minFiles,
      max: input.maxFiles,
      formats,
      pixels: Math.round(MAX_INPUT_PIXELS / 1_000_000),
    });

  // ── Result view ──────────────────────────────────────────────────────────
  if (phase.kind === "done") {
    const done = items.filter((x) => x.output);
    const totalIn = done.reduce((n, x) => n + x.file.size, 0);
    const totalOut = done.reduce((n, x) => n + x.output!.size, 0);
    const first = done[0]?.output;
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={resultHeadingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1" data-testid="result-summary">
              {format(t.resultSummary, {
                files: plural(locale, done.length, common.counts.files),
                before: formatBytes(totalIn, locale),
                after: formatBytes(totalOut, locale),
              })}
              {compressing && totalIn > 0 && totalOut < totalIn && (
                <> · {format(t.saved, { percent: Math.round((1 - totalOut / totalIn) * 100) })}</>
              )}
            </p>
            <p className="text-muted mt-1 text-sm">{t.metadataNote}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          {phase.zip ? (
            <a href={phase.zip.url} download={phase.zip.name} className="btn btn-primary" data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {format(t.downloadAll, { size: formatBytes(phase.zip.size, locale) })}
            </a>
          ) : (
            first && (
              <a href={first.url} download={first.name} className="btn btn-primary" data-testid="download-link">
                <Download size={18} aria-hidden="true" /> {common.actions.download}
              </a>
            )
          )}
          <button type="button" className="btn btn-secondary" onClick={() => setPhase({ kind: "idle" })}>
            {common.actions.backToFiles}
          </button>
          <button type="button" className="btn btn-ghost" onClick={reset}>
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
        <ul className="divide-border mt-6 divide-y" data-testid="result-list">
          {done.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-3 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview */}
              <img src={x.output!.url} alt="" className="bg-surface-2 size-12 rounded-md object-contain" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{x.output!.name}</p>
                <p className="text-muted text-xs">
                  {x.output!.width} × {x.output!.height} px · {formatBytes(x.file.size, locale)} → {formatBytes(x.output!.size, locale)}
                  {x.output!.kept && <> · {t.kept}</>}
                </p>
              </div>
              {phase.zip && (
                <a href={x.output!.url} download={x.output!.name} className="btn btn-ghost min-h-9 px-2.5 text-sm">
                  <Download size={16} aria-hidden="true" /> {common.actions.download}
                  <span className="sr-only"> {x.output!.name}</span>
                </a>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  // ── Input view ───────────────────────────────────────────────────────────
  const cropItem = single ? valid[0] : undefined;
  return (
    <div className="space-y-5">
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>

      {(!single || !items.length) && (
        <FileDropzone
          accept={[...input.extensions, ...input.mimeTypes].join(",")}
          multiple={!single}
          title={ui.dropTitle}
          buttonLabel={ui.addFiles}
          hint={format(common.dropzone.accepted, { formats })}
          compact={items.length > 0}
          disabled={working}
          onFiles={addFiles}
        />
      )}

      {phase.kind === "idle" && phase.notice && (
        <p role="status" className="bg-surface-2 flex items-center gap-2 rounded-xl px-4 py-3 text-sm">
          <CircleAlert size={18} aria-hidden="true" className="shrink-0" /> {errorText(phase.notice)}
        </p>
      )}

      {items.length > 0 && (!single || !cropItem) && (
        <div className="card">
          <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <p className="text-sm font-medium">
              {plural(locale, items.length, common.counts.files)} · {formatBytes(items.reduce((n, x) => n + x.file.size, 0), locale)}
            </p>
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={reset} disabled={working}>
              {common.actions.clearAll}
            </button>
          </div>
          <ul className="divide-border divide-y" data-testid="file-list">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-3 sm:px-4" data-testid="image-item">
                <div className="bg-surface-2 flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                  {item.status === "error" ? (
                    <ImageIcon size={22} aria-hidden="true" className="text-danger" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- local blob: preview
                    <img src={item.url} alt="" className="max-h-full max-w-full object-contain transition-transform" style={previewStyle(item)} draggable={false} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className="text-muted text-xs">
                    {formatBytes(item.file.size, locale)}
                    {item.size && (
                      <>
                        {" "}
                        · {item.size.width} × {item.size.height} px
                        {SIZE_MODES.includes(mode) && shownSize(item) && (
                          <>
                            {" "}
                            → {shownSize(item)!.width} × {shownSize(item)!.height} px
                          </>
                        )}
                      </>
                    )}
                    {item.status === "checking" && (
                      <>
                        {" · "}
                        <LoaderCircle size={12} aria-hidden="true" className="inline animate-spin" /> {t.checking}
                      </>
                    )}
                  </p>
                  {item.status === "error" && item.error && (
                    <p className="text-danger mt-0.5 text-xs font-medium">
                      {t.fileError}: {errorText(item.error)}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon min-h-10 min-w-10"
                  onClick={() => remove(item.id)}
                  disabled={working}
                  aria-label={format(common.actions.remove, { name: item.file.name })}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {cropItem && crop && cropItem.size && (
        <CropEditor
          item={cropItem}
          crop={crop}
          setCrop={setCrop}
          aspect={aspect}
          setAspect={setAspect}
          disabled={working}
          onChangeFile={reset}
        />
      )}

      {phase.kind === "error" && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            {phase.fileName && <strong className="break-all">{phase.fileName}: </strong>}
            {errorText(phase.code)}
          </span>
        </div>
      )}

      {items.length > 0 && (
        <div className="card space-y-5 p-4 sm:p-5">
          {mode === "corners" && <p className="text-muted text-sm">{t.cornersNote}</p>}
          {mode === "to-png" && <p className="text-muted text-sm">{accept.includes("jpeg") ? t.pngNote : t.losslessNote}</p>}
          {(accept.join() === "gif" || valid.some((x) => x.kind === "gif")) && <p className="text-muted text-sm">{t.gifNote}</p>}
          {mode === "to-webp" && <p className="text-muted text-sm">{t.webpNote}</p>}

          {mode === "rotate" && (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{t.rotateBy}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {([90, 180, 270] as const).map((r) => (
                  <label key={r} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="rotation" checked={rotation === r} onChange={() => setRotation(r)} className="accent-[var(--color-accent)] size-4" />
                    {t.rotations[r]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {mode === "flip" && (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{t.flipLabel}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {(["x", "y", "both"] as const).map((f) => (
                  <label key={f} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="flip" checked={flip === f} onChange={() => setFlip(f)} className="accent-[var(--color-accent)] size-4" />
                    {t.flips[f]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {mode === "resize" && (
            <fieldset disabled={working} className="space-y-3">
              <legend className="mb-2 text-sm font-semibold">{t.resizeBy}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {(["percent", "width", "height", "fit", "exact"] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="resize-mode"
                      checked={resizeMode === m}
                      onChange={() => setResizeMode(m)}
                      className="accent-[var(--color-accent)] size-4"
                    />
                    {t.resizeModes[m]}
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                {resizeMode === "percent" ? (
                  <NumberField label={t.percent} value={percent} onChange={setPercent} unit="%" max={1000} />
                ) : (
                  <>
                    {resizeMode !== "height" && <NumberField label={t.width} value={boxW} onChange={setBoxW} unit="px" max={16384} />}
                    {resizeMode !== "width" && <NumberField label={t.height} value={boxH} onChange={setBoxH} unit="px" max={16384} />}
                  </>
                )}
              </div>
              <p className="text-muted text-xs">{resizeMode === "exact" ? t.exactNote : t.ratioNote}</p>
            </fieldset>
          )}

          {compressing && (
            <fieldset disabled={working} className="space-y-2">
              <legend className="mb-2 text-sm font-semibold">{t.maxSide}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {MAX_SIDES.map((s) => (
                  <label key={s} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="max-side" checked={maxSide === s} onChange={() => setMaxSide(s)} className="accent-[var(--color-accent)] size-4" />
                    {s ? `${s} px` : t.keepSize}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {hasSlider(mode) && (
            <div className="max-w-sm">
              <label htmlFor={amountId} className="text-sm font-semibold">
                {t.adjust[mode]}:{" "}
                <span className="tabular-nums" data-testid="adjust-value">
                  {SLIDER[mode].unit === "%" ? `${SLIDER[mode].min < 0 && amount > 0 ? "+" : ""}${amount}%` : `${amount} px`}
                </span>
              </label>
              <input
                id={amountId}
                type="range"
                min={SLIDER[mode].min}
                max={SLIDER[mode].max}
                step={1}
                value={amount}
                disabled={working}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="accent-[var(--color-accent)] mt-2 w-full"
              />
              <p className="text-muted text-xs">{t.adjustHint[mode]}</p>
            </div>
          )}

          {mode === "border" && (
            <div className="flex items-center gap-3">
              <input
                id={borderColorId}
                type="color"
                value={borderColor}
                disabled={working}
                onChange={(e) => setBorderColor(e.target.value)}
                className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent"
              />
              <label htmlFor={borderColorId} className="text-sm font-semibold">
                {t.borderColor}
              </label>
            </div>
          )}

          {mode === "convert" && (
            <fieldset disabled={working}>
              <legend className="mb-2 text-sm font-semibold">{t.convertTo}</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {TARGETS.map((f) => (
                  <label key={f} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="target" checked={targetFormat === f} onChange={() => setTargetFormat(f)} className="accent-[var(--color-accent)] size-4" />
                    {TARGET_LABEL[f]}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {mode !== "to-png" && (valid.some((x) => outputFormat(mode, x.kind!, targetFormat) !== "png") || mode === "to-jpg" || compressing) && (
            <div className="max-w-sm">
              <label htmlFor={qualityId} className="text-sm font-semibold">
                {t.quality}: <span className="tabular-nums">{quality}</span>
              </label>
              <input
                id={qualityId}
                type="range"
                min={10}
                max={100}
                step={1}
                value={quality}
                disabled={working}
                onChange={(e) => setQuality(Number(e.target.value))}
                className="accent-[var(--color-accent)] mt-2 w-full"
              />
              <p className="text-muted text-xs">{compressing ? t.compressHint : t.qualityHint}</p>
            </div>
          )}

          {(mode === "to-jpg" || (mode === "convert" && targetFormat === "jpeg")) && (
            <div className="flex items-center gap-3">
              <input
                id={bgId}
                type="color"
                value={background}
                disabled={working}
                onChange={(e) => setBackground(e.target.value)}
                className="border-border h-10 w-14 cursor-pointer rounded-lg border bg-transparent"
              />
              <label htmlFor={bgId} className="text-sm">
                <span className="font-semibold">{t.background}</span>
                <span className="text-muted block text-xs">{t.backgroundHint}</span>
              </label>
            </div>
          )}

          {working ? (
            <div className="space-y-3">
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={phase.total}
                aria-valuenow={phase.done}
                aria-valuetext={format(t.progress, { done: Math.min(phase.done + 1, phase.total), total: phase.total })}
                className="bg-surface-2 h-2.5 overflow-hidden rounded-full"
              >
                <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
                  <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                  {format(t.progress, { done: Math.min(phase.done + 1, phase.total), total: phase.total })}
                </p>
                <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                  {common.actions.cancel}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!canRun}>
                {ui.action}
                {!single && valid.length > 1 && ` (${valid.length})`}
              </button>
              {blocked && !checking && <p className="text-muted text-sm">{blocked}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NumberField({ label, value, onChange, unit, max }: { label: string; value: string; onChange: (v: string) => void; unit: string; max: number }) {
  const id = useId();
  return (
    <div className="w-32">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-1.5">
        <input id={id} className="input" type="number" inputMode="numeric" min={1} max={max} value={value} onChange={(e) => onChange(e.target.value)} />
        <span className="text-muted text-sm">{unit}</span>
      </div>
    </div>
  );
}

type Handle = "move" | "nw" | "ne" | "sw" | "se";

/** Image preview with a draggable crop frame, aspect presets and exact numbers. */
function CropEditor({
  item,
  crop,
  setCrop,
  aspect,
  setAspect,
  disabled,
  onChangeFile,
}: {
  item: Item;
  crop: Rect;
  setCrop: (r: Rect) => void;
  aspect: string;
  setAspect: (a: string) => void;
  disabled: boolean;
  onChangeFile: () => void;
}) {
  const { common } = useI18n();
  const t = common.imageTool;
  const bounds = item.size!;
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ handle: Handle; startX: number; startY: number; start: Rect; scale: number } | null>(null);
  const ratioOf = (id: string) => (id === "original" ? bounds.width / bounds.height : (ASPECTS.find((a) => a.id === id)?.ratio ?? null));
  const ratio = ratioOf(aspect);

  function chooseAspect(id: string) {
    setAspect(id);
    setCrop(centredRect(bounds, ratioOf(id)));
  }

  function onPointerDown(e: ReactPointerEvent, handle: Handle) {
    if (disabled || !frameRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const scale = bounds.width / frameRef.current.getBoundingClientRect().width;
    drag.current = { handle, startX: e.clientX, startY: e.clientY, start: crop, scale };
  }

  function onPointerMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.startX) * d.scale;
    const dy = (e.clientY - d.startY) * d.scale;
    const s = d.start;
    if (d.handle === "move") {
      setCrop(clampRect({ ...s, x: s.x + dx, y: s.y + dy }, bounds));
      return;
    }
    // Resize from a corner; the opposite corner stays put.
    const west = d.handle.includes("w");
    const north = d.handle.includes("n");
    let x1 = west ? s.x + dx : s.x;
    let y1 = north ? s.y + dy : s.y;
    let x2 = west ? s.x + s.width : s.x + s.width + dx;
    let y2 = north ? s.y + s.height : s.y + s.height + dy;
    x1 = Math.max(0, Math.min(x1, x2 - 1));
    y1 = Math.max(0, Math.min(y1, y2 - 1));
    x2 = Math.min(bounds.width, Math.max(x2, x1 + 1));
    y2 = Math.min(bounds.height, Math.max(y2, y1 + 1));
    let w = x2 - x1;
    let h = y2 - y1;
    if (ratio) {
      if (w / h > ratio) w = h * ratio;
      else h = w / ratio;
      if (west) x1 = x2 - w;
      if (north) y1 = y2 - h;
    }
    setCrop(clampRect({ x: x1, y: y1, width: w, height: h }, bounds));
  }

  function onKeyDown(e: KeyboardEvent) {
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    setCrop(clampRect({ ...crop, x: crop.x + m[0], y: crop.y + m[1] }, bounds));
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const setField = (key: keyof Rect, value: string) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return;
    const next = { ...crop, [key]: n };
    setCrop(key === "width" || key === "height" ? withAspect(key === "height" && ratio ? { ...next, width: n * ratio } : next, ratio, bounds) : clampRect(next, bounds));
  };

  return (
    <div className="card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 truncate font-medium" data-testid="file-name">
          {item.file.name}{" "}
          <span className="text-muted text-xs font-normal">
            · {bounds.width} × {bounds.height} px
          </span>
        </p>
        <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={onChangeFile} disabled={disabled}>
          {t.changeImage}
        </button>
      </div>

      <div className="bg-surface-2 flex justify-center rounded-xl p-3">
        <div ref={frameRef} className="relative inline-block max-w-full touch-none select-none" onPointerMove={onPointerMove} onPointerUp={() => (drag.current = null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob: preview */}
          <img src={item.url} alt="" draggable={false} className="block max-h-[60vh] max-w-full" />
          <div className="pointer-events-none absolute inset-0 bg-black/45" style={{ clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${pct(crop.x, bounds.width)} ${pct(crop.y, bounds.height)}, ${pct(crop.x, bounds.width)} ${pct(crop.y + crop.height, bounds.height)}, ${pct(crop.x + crop.width, bounds.width)} ${pct(crop.y + crop.height, bounds.height)}, ${pct(crop.x + crop.width, bounds.width)} ${pct(crop.y, bounds.height)}, ${pct(crop.x, bounds.width)} ${pct(crop.y, bounds.height)})` }} />
          <div
            role="group"
            tabIndex={disabled ? -1 : 0}
            aria-label={format(t.cropFrame, { x: crop.x, y: crop.y, width: crop.width, height: crop.height })}
            aria-describedby={`${item.id}-crop-help`}
            data-testid="crop-frame"
            onKeyDown={onKeyDown}
            onPointerDown={(e) => onPointerDown(e, "move")}
            className="focus-visible:ring-accent absolute cursor-move border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)] outline-none focus-visible:ring-4"
            style={{ left: pct(crop.x, bounds.width), top: pct(crop.y, bounds.height), width: pct(crop.width, bounds.width), height: pct(crop.height, bounds.height) }}
          >
            {(["nw", "ne", "sw", "se"] as const).map((h) => (
              <span
                key={h}
                aria-hidden="true"
                onPointerDown={(e) => onPointerDown(e, h)}
                className={`absolute size-5 rounded-full border-2 border-white bg-[var(--color-accent)] shadow ${h.includes("n") ? "-top-2.5" : "-bottom-2.5"} ${h.includes("w") ? "-left-2.5" : "-right-2.5"} ${h === "nw" || h === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`}
              />
            ))}
          </div>
        </div>
      </div>
      <p id={`${item.id}-crop-help`} className="text-muted text-xs">
        {t.cropHelp}
      </p>

      <fieldset disabled={disabled}>
        <legend className="mb-2 text-sm font-semibold">{t.aspect}</legend>
        <div className="flex flex-wrap gap-2">
          {ASPECTS.map((a) => (
            <button
              key={a.id}
              type="button"
              aria-pressed={aspect === a.id}
              onClick={() => chooseAspect(a.id)}
              className={`btn min-h-9 px-3 text-sm transition-none ${aspect === a.id ? "btn-primary" : "btn-secondary"}`}
            >
              {a.id === "free" ? t.aspectFree : a.id === "original" ? t.aspectOriginal : a.id}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={disabled} className="flex flex-wrap gap-3">
        <legend className="sr-only">{t.cropNumbers}</legend>
        <NumberField label={t.x} value={String(crop.x)} onChange={(v) => setField("x", v)} unit="px" max={bounds.width} />
        <NumberField label={t.y} value={String(crop.y)} onChange={(v) => setField("y", v)} unit="px" max={bounds.height} />
        <NumberField label={t.width} value={String(crop.width)} onChange={(v) => setField("width", v)} unit="px" max={bounds.width} />
        <NumberField label={t.height} value={String(crop.height)} onChange={(v) => setField("height", v)} unit="px" max={bounds.height} />
      </fieldset>
    </div>
  );
}

function adjustment(mode: AdjustMode, amount: number): Adjustment {
  if (mode === "blur") return { kind: "blur", radius: amount };
  if (mode === "pixelate") return { kind: "pixelate", size: amount };
  return { kind: mode, amount };
}
