"use client";

/**
 * Shared UI for JPG to PDF and PNG to PDF: an ordered list of images with
 * previews, page layout options, and one PDF out (one page per image).
 */
import { ArrowDown, ArrowDownAZ, ArrowUp, CircleAlert, CircleCheck, Download, ImageIcon, LoaderCircle, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName, validateFileSet } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import { DEFAULT_LAYOUT, describeImage, type InputImageKind, type LayoutOptions, type Margin, type PageOrientation, type PageSize } from "./engine";
import { MAX_PNG_PIXELS, swapsAxes } from "./image-info";
import type { ImagesToPdfWorkerMethods } from "./worker-api";

type ImageKind = InputImageKind;

interface Item {
  id: string;
  file: File;
  url: string;
  status: "checking" | "ok" | "error";
  /** Upright pixel size, once checked. */
  width?: number;
  height?: number;
  error?: ToolErrorCode;
}

type Phase =
  | { kind: "idle"; notice?: ToolErrorCode }
  | { kind: "working"; done: number; total: number }
  | { kind: "done"; url: string; name: string; size: number; pageCount: number }
  | { kind: "error"; code: ToolErrorCode; fileName?: string };

/** Enough of a file to find the JPEG frame header behind typical EXIF/ICC data. */
const HEAD_BYTES = 512 * 1024;
const FORMAT_LABEL: Record<ImageKind, string> = { jpeg: "JPG", png: "PNG", webp: "WebP" };

let idCounter = 0;
const nextId = () => `i${++idCounter}`;
const stem = (name: string) => name.replace(/\.[^.]+$/, "").trim();

function createClient() {
  if (!WorkerClient.isSupported()) return null;
  return new WorkerClient<ImagesToPdfWorkerMethods>(
    () => new Worker(new URL("./images-to-pdf.worker.ts", import.meta.url), { type: "module", name: "images-to-pdf" }),
  );
}

/** Check an image by its content, reading the whole file only if the header needs it. */
async function inspectImage(file: File, accept: readonly ImageKind[]) {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  try {
    return describeImage(head, accept);
  } catch (err) {
    const e = ToolError.from(err);
    if (e.code !== "corrupt_image" || file.size <= HEAD_BYTES) throw e;
    return describeImage(new Uint8Array(await file.arrayBuffer()), accept);
  }
}

export function ImagesToPdfTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["jpg-to-pdf"]).ui;
  const { locale, common } = useI18n();
  const t = common.imagesToPdf;
  const accept = input.kinds.filter((k): k is ImageKind => k === "jpeg" || k === "png" || k === "webp");
  const formats = accept.map((k) => FORMAT_LABEL[k]).join(", ");

  const [items, setItems] = useState<Item[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [layout, setLayout] = useState<LayoutOptions>(DEFAULT_LAYOUT);
  const [outputName, setOutputName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [announcement, setAnnouncement] = useState("");

  const clientRef = useRef<ReturnType<typeof createClient>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusAfterMove = useRef<{ id: string; dir: "up" | "down" } | null>(null);
  const moveButtons = useRef(new Map<string, HTMLButtonElement>());
  const itemsRef = useRef<Item[]>([]);
  const nameId = useId();

  useEffect(() => {
    const client = createClient();
    clientRef.current = client;
    client?.warm();
    return () => {
      client?.dispose();
      for (const item of itemsRef.current) URL.revokeObjectURL(item.url);
    };
  }, []);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const resultUrl = phase.kind === "done" ? phase.url : null;
  useEffect(() => {
    if (!resultUrl) return;
    return () => URL.revokeObjectURL(resultUrl);
  }, [resultUrl]);

  useEffect(() => {
    if (phase.kind === "done") resultHeadingRef.current?.focus();
  }, [phase.kind]);

  useEffect(() => {
    const pending = focusAfterMove.current;
    if (!pending) return;
    focusAfterMove.current = null;
    moveButtons.current.get(`${pending.id}:${pending.dir}`)?.focus();
  }, [items]);

  const update = (id: string, patch: Partial<Item>) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const addFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      const room = Math.max(0, input.maxFiles - itemsRef.current.length);
      const accepted = files.slice(0, room);
      const added: Item[] = accepted.map((file) => {
        let error: ToolErrorCode | undefined;
        if (file.size === 0) error = "empty_file";
        else if (file.size > input.maxFileBytes) error = "file_too_large";
        return { id: nextId(), file, url: URL.createObjectURL(file), status: error ? "error" : "checking", error };
      });
      if (!itemsRef.current.length && accepted.length && !nameEdited) setOutputName(stem(accepted[0].name) || "images");
      itemsRef.current = [...itemsRef.current, ...added];
      setItems(itemsRef.current);
      for (const item of added) {
        if (item.status !== "checking") continue;
        inspectImage(item.file, accept).then(
          (info) => {
            const swap = swapsAxes(info.orientation);
            update(item.id, { status: "ok", width: swap ? info.height : info.width, height: swap ? info.width : info.height });
          },
          (err) => update(item.id, { status: "error", error: ToolError.from(err).code }),
        );
      }
      setAnnouncement(plural(locale, added.length, common.dropzone.addedAnnouncement));
      setPhase((p) => (p.kind === "working" ? p : accepted.length < files.length ? { kind: "idle", notice: "too_many_files" } : { kind: "idle" }));
    },
    // `accept` is derived from input.kinds, which never changes for a tool.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [common.dropzone.addedAnnouncement, input.maxFileBytes, input.maxFiles, locale, nameEdited],
  );

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => addFiles(handed));
  }, [slug, addFiles]);

  function move(id: string, delta: -1 | 1) {
    setItems((list) => {
      const i = list.findIndex((x) => x.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      const atEdge = j === 0 || j === list.length - 1;
      focusAfterMove.current = { id, dir: atEdge ? (delta < 0 ? "down" : "up") : delta < 0 ? "up" : "down" };
      setAnnouncement(`${list[i].file.name}: ${format(t.position, { position: j + 1, total: list.length })}`);
      return next;
    });
  }

  function remove(id: string) {
    setItems((list) => {
      const gone = list.find((x) => x.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return list.filter((x) => x.id !== id);
    });
    setPhase({ kind: "idle" });
  }

  function sortByName() {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    setItems((list) => [...list].sort((a, b) => collator.compare(a.file.name, b.file.name)));
  }

  function reset() {
    abortRef.current?.abort();
    for (const item of itemsRef.current) URL.revokeObjectURL(item.url);
    setItems([]);
    setOutputName("");
    setNameEdited(false);
    setPhase({ kind: "idle" });
  }

  const valid = items.filter((x) => x.status === "ok");
  const checking = items.some((x) => x.status === "checking");
  const invalidCount = items.filter((x) => x.status === "error").length;
  const totalBytes = items.reduce((n, x) => n + x.file.size, 0);
  const working = phase.kind === "working";
  const canRun = valid.length >= input.minFiles && !checking && invalidCount === 0 && !working;

  async function run() {
    if (!canRun) return;
    const files = valid.map((x) => x.file);
    try {
      validateFileSet(files, input);
    } catch (err) {
      setPhase({ kind: "error", code: ToolError.from(err).code });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "working", done: 0, total: files.length + 1 });
    try {
      const buffers = await Promise.all(files.map((f) => f.arrayBuffer()));
      if (controller.signal.aborted) throw new ToolError("aborted");
      const onProgress = (done: number, total: number) => setPhase({ kind: "working", done, total });
      let out: { bytes: Uint8Array<ArrayBuffer>; pageCount: number };
      const client = clientRef.current;
      if (client) {
        const r = await client.call(
          "convert",
          { files: files.map((f, i) => ({ name: f.name, buffer: buffers[i] })), accept, layout },
          { signal: controller.signal, onProgress, transfer: buffers },
        );
        out = { bytes: new Uint8Array(r.buffer), pageCount: r.pageCount };
      } else {
        const [{ imagesToPdf }, { decodeWebp }] = await Promise.all([import("./engine"), import("./webp")]);
        const r = await imagesToPdf(
          files.map((f, i) => ({ name: f.name, bytes: new Uint8Array(buffers[i]) })),
          { ...layout, accept, decodeWebp, signal: controller.signal, onProgress },
        );
        out = { bytes: r.bytes as Uint8Array<ArrayBuffer>, pageCount: r.pageCount };
      }
      const blob = new Blob([out.bytes], { type: "application/pdf" });
      const name = sanitizeFileName(outputName, ".pdf", "images");
      setPhase({ kind: "done", url: URL.createObjectURL(blob), name, size: blob.size, pageCount: out.pageCount });
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "aborted") setPhase({ kind: "idle", notice: "aborted" });
      else {
        if (e.code === "unknown") console.error(`[${slug}]`, e.detail);
        setPhase({ kind: "error", code: e.code, fileName: e.fileIndex !== undefined ? files[e.fileIndex]?.name : undefined });
      }
    } finally {
      abortRef.current = null;
    }
  }

  const errorText = (code: ToolErrorCode) =>
    format(common.errors[code], {
      size: formatBytes(code === "total_too_large" ? input.maxTotalBytes : input.maxFileBytes, locale),
      min: input.minFiles,
      max: input.maxFiles,
      formats,
      pixels: Math.round(MAX_PNG_PIXELS / 1_000_000),
    });

  // ── Result view ──────────────────────────────────────────────────────────
  if (phase.kind === "done") {
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={resultHeadingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1 break-all" data-testid="result-summary">
              <span className="text-fg font-medium">{phase.name}</span> ·{" "}
              {format(t.resultSummary, { pages: plural(locale, phase.pageCount, common.counts.pages), size: formatBytes(phase.size, locale) })}
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={phase.url} download={phase.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => setPhase({ kind: "idle" })}>
            {common.actions.backToFiles}
          </button>
          <button type="button" className="btn btn-ghost" onClick={reset}>
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  // ── Input view ───────────────────────────────────────────────────────────
  const option = <K extends keyof LayoutOptions>(key: K, value: LayoutOptions[K]) => setLayout((l) => ({ ...l, [key]: value }));
  const fixedSize = layout.pageSize !== "fit";

  return (
    <div className="space-y-5">
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>

      <FileDropzone
        accept={[...input.extensions, ...input.mimeTypes].join(",")}
        title={ui.dropTitle}
        buttonLabel={ui.addFiles}
        hint={format(common.dropzone.accepted, { formats })}
        compact={items.length > 0}
        disabled={working}
        onFiles={addFiles}
      />

      {phase.kind === "idle" && phase.notice && (
        <p role="status" className="bg-surface-2 flex items-center gap-2 rounded-xl px-4 py-3 text-sm">
          <CircleAlert size={18} aria-hidden="true" className="shrink-0" /> {errorText(phase.notice)}
        </p>
      )}

      {items.length > 0 && (
        <div className="card">
          <div className="border-border flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <p className="text-sm font-medium">
              {format(t.summary, { files: plural(locale, items.length, common.counts.files), size: formatBytes(totalBytes, locale) })}
            </p>
            <div className="ml-auto flex gap-1">
              <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={sortByName} disabled={working || items.length < 2}>
                <ArrowDownAZ size={16} aria-hidden="true" /> {common.actions.sortByName}
              </button>
              <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={reset} disabled={working}>
                {common.actions.clearAll}
              </button>
            </div>
          </div>
          <p className="text-muted px-4 pt-3 text-xs">{t.orderHint}</p>
          <ol className="divide-border divide-y" data-testid="file-list">
            {items.map((item, index) => {
              const name = item.file.name;
              return (
                <li key={item.id} className="flex items-center gap-3 px-3 py-3 sm:px-4" data-testid="image-item">
                  <span className="text-muted w-6 shrink-0 text-right text-sm tabular-nums" aria-hidden="true">
                    {index + 1}
                  </span>
                  <div className="bg-surface-2 flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg">
                    {item.status === "error" ? (
                      <ImageIcon size={22} aria-hidden="true" className="text-danger" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- local blob: preview, not an optimizable asset
                      <img src={item.url} alt="" className="max-h-full max-w-full object-contain" draggable={false} />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium" title={name}>
                      {name}
                    </p>
                    <p className="text-muted text-xs">
                      {formatBytes(item.file.size, locale)}
                      {item.status === "ok" && item.width && <> · {item.width} × {item.height} px</>}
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
                  <div className="flex shrink-0 items-center">
                    {(["up", "down"] as const).map((dir) => (
                      <button
                        key={dir}
                        type="button"
                        ref={(el) => {
                          if (el) moveButtons.current.set(`${item.id}:${dir}`, el);
                          else moveButtons.current.delete(`${item.id}:${dir}`);
                        }}
                        className="btn btn-ghost btn-icon min-h-10 min-w-10"
                        onClick={() => move(item.id, dir === "up" ? -1 : 1)}
                        disabled={working || (dir === "up" ? index === 0 : index === items.length - 1)}
                        aria-label={format(dir === "up" ? common.actions.moveUp : common.actions.moveDown, { name })}
                      >
                        {dir === "up" ? <ArrowUp size={18} aria-hidden="true" /> : <ArrowDown size={18} aria-hidden="true" />}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon min-h-10 min-w-10"
                      onClick={() => remove(item.id)}
                      disabled={working}
                      aria-label={format(common.actions.remove, { name })}
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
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
          <div className="grid gap-4 sm:grid-cols-3">
            <Choice
              legend={t.pageSize}
              name="page-size"
              value={layout.pageSize}
              options={(["a4", "letter", "fit"] as PageSize[]).map((v) => [v, t.sizes[v]])}
              disabled={working}
              onChange={(v) => option("pageSize", v)}
            />
            <Choice
              legend={t.orientation}
              name="orientation"
              value={layout.orientation}
              options={(["auto", "portrait", "landscape"] as PageOrientation[]).map((v) => [v, t.orientations[v]])}
              disabled={working || !fixedSize}
              onChange={(v) => option("orientation", v)}
            />
            <Choice
              legend={t.margin}
              name="margin"
              value={layout.margin}
              options={(["none", "small", "large"] as Margin[]).map((v) => [v, t.margins[v]])}
              disabled={working}
              onChange={(v) => option("margin", v)}
            />
          </div>
          <p className="text-muted text-xs">{fixedSize ? t.fitNote : t.naturalNote}</p>

          <div className="max-w-sm">
            <label htmlFor={nameId} className="text-sm font-semibold">
              {t.outputName}
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input
                id={nameId}
                className="input"
                value={outputName}
                maxLength={120}
                disabled={working}
                onChange={(e) => {
                  setOutputName(e.target.value);
                  setNameEdited(true);
                }}
              />
              <span className="text-muted text-sm">.pdf</span>
            </div>
          </div>

          {working ? (
            <div className="space-y-3">
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={phase.total}
                aria-valuenow={phase.done}
                aria-valuetext={phase.done < phase.total - 1 ? format(t.progress, { done: phase.done + 1, total: phase.total - 1 }) : t.writing}
                className="bg-surface-2 h-2.5 overflow-hidden rounded-full"
              >
                <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
                  <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                  {phase.done < phase.total - 1 ? format(t.progress, { done: phase.done + 1, total: phase.total - 1 }) : t.writing}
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
              </button>
              {!canRun && !checking && invalidCount > 0 && <p className="text-muted text-sm">{t.removeInvalid}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** A labelled group of radio buttons. */
function Choice<T extends string>({
  legend,
  name,
  value,
  options,
  disabled,
  onChange,
}: {
  legend: string;
  name: string;
  value: T;
  options: [T, string][];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <fieldset disabled={disabled} className="space-y-2 disabled:opacity-60">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      {options.map(([v, label]) => (
        <label key={v} className="flex items-center gap-2 text-sm">
          <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} className="accent-[var(--color-accent)] size-4" />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
