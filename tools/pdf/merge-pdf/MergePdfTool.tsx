"use client";

import { ArrowDown, ArrowDownAZ, ArrowUp, CircleAlert, CircleCheck, Download, FileText, GripVertical, LoaderCircle, RotateCcw, TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName, validateFileSet } from "@/lib/validation/files";
import { sniffBlob } from "@/lib/validation/signatures";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { MergeWarning } from "./engine";
import type { MergePdfWorkerMethods } from "./worker-api";

interface Item {
  id: string;
  file: File;
  status: "checking" | "ok" | "error";
  pageCount?: number;
  error?: ToolErrorCode;
}

type Phase =
  | { kind: "idle"; notice?: ToolErrorCode }
  | { kind: "merging"; done: number; total: number }
  | { kind: "done"; url: string; name: string; size: number; pageCount: number; warnings: MergeWarning[]; names: string[] }
  | { kind: "error"; code: ToolErrorCode; fileName?: string };

let idCounter = 0;
const nextId = () => `f${++idCounter}`;

function createClient() {
  if (!WorkerClient.isSupported()) return null;
  return new WorkerClient<MergePdfWorkerMethods>(
    () => new Worker(new URL("./merge-pdf.worker.ts", import.meta.url), { type: "module", name: "merge-pdf" }),
  );
}

export default function MergePdfTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const messages = toolMessages as Messages["tools"]["merge-pdf"];
  const { locale, common } = useI18n();
  const ui = messages.ui;
  const [items, setItems] = useState<Item[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [outputName, setOutputName] = useState("merged");
  const [announcement, setAnnouncement] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);

  const clientRef = useRef<ReturnType<typeof createClient>>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusAfterMove = useRef<{ id: string; dir: "up" | "down" } | null>(null);
  const moveButtons = useRef(new Map<string, HTMLButtonElement>());
  const inspectQueue = useRef<Promise<void>>(Promise.resolve());
  const nameId = useId();

  // Start the worker as soon as the tool loads, so its code (and pdf-lib) are
  // already downloaded: the tool then works even if the connection drops.
  useEffect(() => {
    const client = createClient();
    clientRef.current = client;
    client?.warm();
    return () => client?.dispose();
  }, []);

  // Revoke the previous download URL whenever the result changes or on unmount.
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

  const inspect = useCallback(async (item: Item) => {
    try {
      const kind = await sniffBlob(item.file);
      if (kind !== "pdf") throw new ToolError("not_pdf");
      const buffer = await item.file.arrayBuffer();
      let pageCount: number;
      const client = clientRef.current;
      if (client) {
        pageCount = (await client.call("inspect", { buffer }, { transfer: [buffer] })).pageCount;
      } else {
        const { inspectPdf } = await import("./engine");
        pageCount = (await inspectPdf(new Uint8Array(buffer))).pageCount;
      }
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, status: "ok", pageCount } : x)));
    } catch (err) {
      const code = ToolError.from(err).code;
      if (code === "aborted") return;
      setItems((list) => list.map((x) => (x.id === item.id ? { ...x, status: "error", error: code } : x)));
    }
  }, []);

  // Mirror of `items` for event handlers, so side effects stay out of state updaters.
  const itemsRef = useRef<Item[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const addFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      const room = Math.max(0, input.maxFiles - itemsRef.current.length);
      const accepted = files.slice(0, room);
      const added: Item[] = accepted.map((file) => {
        let error: ToolErrorCode | undefined;
        if (file.size === 0) error = "empty_file";
        else if (file.size > input.maxFileBytes) error = "file_too_large";
        return { id: nextId(), file, status: error ? "error" : "checking", error };
      });
      itemsRef.current = [...itemsRef.current, ...added];
      setItems(itemsRef.current);
      // Inspect one file at a time to bound memory use.
      for (const item of added) {
        if (item.status === "checking") inspectQueue.current = inspectQueue.current.then(() => inspect(item));
      }
      setAnnouncement(plural(locale, added.length, common.dropzone.addedAnnouncement));
      setPhase((p) =>
        p.kind === "merging" ? p : accepted.length < files.length ? { kind: "idle", notice: "too_many_files" } : { kind: "idle" },
      );
    },
    [common.dropzone.addedAnnouncement, input.maxFileBytes, input.maxFiles, inspect, locale],
  );

  // Files handed over from the home page's universal drop.
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) addFiles(handed);
  }, [slug, addFiles]);

  function move(id: string, delta: -1 | 1) {
    setItems((list) => {
      const i = list.findIndex((x) => x.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return list;
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      // Keep focus on a usable control for the moved item.
      const atEdge = j === 0 || j === list.length - 1;
      focusAfterMove.current = { id, dir: atEdge ? (delta < 0 ? "down" : "up") : delta < 0 ? "up" : "down" };
      setAnnouncement(`${list[i].file.name}: ${format(ui.position, { position: j + 1, total: list.length })}`);
      return next;
    });
  }

  function remove(id: string) {
    setItems((list) => list.filter((x) => x.id !== id));
    setPhase({ kind: "idle" });
  }

  function sortByName() {
    const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
    setItems((list) => [...list].sort((a, b) => collator.compare(a.file.name, b.file.name)));
  }

  function reset() {
    abortRef.current?.abort();
    setItems([]);
    setPhase({ kind: "idle" });
  }

  function onItemDrop(e: DragEvent, targetId: string) {
    e.preventDefault();
    if (!dragId || dragId === targetId) return;
    setItems((list) => {
      const from = list.findIndex((x) => x.id === dragId);
      const to = list.findIndex((x) => x.id === targetId);
      if (from < 0 || to < 0) return list;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setDragId(null);
  }

  const valid = items.filter((x) => x.status === "ok");
  const checking = items.some((x) => x.status === "checking");
  const invalidCount = items.filter((x) => x.status === "error").length;
  const totalPages = valid.reduce((n, x) => n + (x.pageCount ?? 0), 0);
  const totalBytes = items.reduce((n, x) => n + x.file.size, 0);
  const canMerge = valid.length >= input.minFiles && !checking && invalidCount === 0 && phase.kind !== "merging";

  async function merge() {
    if (!canMerge) return;
    const files = valid.map((x) => x.file);
    try {
      validateFileSet(files, input);
    } catch (err) {
      setPhase({ kind: "error", code: ToolError.from(err).code });
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "merging", done: 0, total: files.length + 1 });
    try {
      const buffers = await Promise.all(files.map((f) => f.arrayBuffer()));
      if (controller.signal.aborted) throw new ToolError("aborted");
      const onProgress = (done: number, total: number) => setPhase({ kind: "merging", done, total });
      let out: { bytes: Uint8Array<ArrayBuffer>; pageCount: number; warnings: MergeWarning[] };
      const client = clientRef.current;
      if (client) {
        const r = await client.call(
          "merge",
          { files: files.map((f, i) => ({ name: f.name, buffer: buffers[i] })) },
          { signal: controller.signal, onProgress, transfer: buffers },
        );
        out = { bytes: new Uint8Array(r.buffer), pageCount: r.pageCount, warnings: r.warnings };
      } else {
        const { mergePdfs } = await import("./engine");
        const r = await mergePdfs(
          files.map((f, i) => ({ name: f.name, bytes: new Uint8Array(buffers[i]) })),
          { signal: controller.signal, onProgress: (p) => onProgress(p.done, p.total) },
        );
        out = { bytes: r.bytes as Uint8Array<ArrayBuffer>, pageCount: r.pageCount, warnings: r.warnings };
      }
      const blob = new Blob([out.bytes], { type: "application/pdf" });
      const name = sanitizeFileName(outputName, ".pdf", "merged");
      setPhase({
        kind: "done",
        url: URL.createObjectURL(blob),
        name,
        size: blob.size,
        pageCount: out.pageCount,
        warnings: out.warnings,
        names: files.map((f) => f.name),
      });
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      if (e.code === "aborted") {
        setPhase({ kind: "idle", notice: "aborted" });
      } else {
        if (e.code === "unknown") console.error("[merge-pdf]", e.detail);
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
            <p className="text-muted mt-1 break-all">
              <span className="text-fg font-medium">{phase.name}</span> ·{" "}
              {format(ui.resultSummary, {
                pages: plural(locale, phase.pageCount, common.counts.pages),
                size: formatBytes(phase.size, locale),
              })}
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
        {phase.warnings.length > 0 && (
          <div className="bg-warning-soft mt-6 rounded-xl p-4" role="note">
            <h3 className="text-warning flex items-center gap-2 text-sm font-semibold">
              <TriangleAlert size={18} aria-hidden="true" /> {ui.notices}
            </h3>
            <ul className="mt-2 space-y-1 text-sm">
              {phase.warnings.map((w, i) => (
                <li key={i}>{format(messages.warnings[w.code], { file: phase.names[w.fileIndex] ?? "" })}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  // ── Input / editing view ─────────────────────────────────────────────────
  const merging = phase.kind === "merging";
  return (
    <div className="space-y-5">
      <p className="sr-only" aria-live="polite" role="status">
        {announcement}
      </p>

      <FileDropzone
        accept={[...input.extensions, ...input.mimeTypes].join(",")}
        title={ui.dropTitle}
        buttonLabel={ui.addFiles}
        hint={format(common.dropzone.accepted, { formats: "PDF" })}
        compact={items.length > 0}
        disabled={merging}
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
              {format(ui.summary, {
                files: plural(locale, items.length, common.counts.files),
                pages: plural(locale, totalPages, common.counts.pages),
                size: formatBytes(totalBytes, locale),
              })}
            </p>
            <div className="ml-auto flex gap-1">
              <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={sortByName} disabled={merging || items.length < 2}>
                <ArrowDownAZ size={16} aria-hidden="true" /> {common.actions.sortByName}
              </button>
              <button type="button" className="btn btn-ghost min-h-9 px-2.5 text-sm" onClick={reset} disabled={merging}>
                {common.actions.clearAll}
              </button>
            </div>
          </div>
          <p className="text-muted px-4 pt-3 text-xs">{ui.orderHint}</p>
          <ol className="divide-border divide-y" data-testid="file-list">
            {items.map((item, index) => {
              const name = item.file.name;
              return (
                <li
                  key={item.id}
                  draggable={!merging}
                  onDragStart={(e) => {
                    setDragId(item.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (dragId) e.preventDefault();
                  }}
                  onDrop={(e) => onItemDrop(e, item.id)}
                  onDragEnd={() => setDragId(null)}
                  className={`flex items-center gap-3 px-3 py-3 sm:px-4 ${dragId === item.id ? "opacity-50" : ""}`}
                >
                  <GripVertical size={18} aria-hidden="true" className="text-muted hidden shrink-0 cursor-grab sm:block" />
                  <span className="text-muted w-6 shrink-0 text-right text-sm tabular-nums" aria-hidden="true">
                    {index + 1}
                  </span>
                  <FileText size={22} aria-hidden="true" className={`shrink-0 ${item.status === "error" ? "text-danger" : "text-accent-text"}`} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium" title={name}>
                      {name}
                    </p>
                    <p className="text-muted text-xs">
                      {formatBytes(item.file.size, locale)}
                      {item.status === "ok" && item.pageCount !== undefined && <> · {plural(locale, item.pageCount, common.counts.pages)}</>}
                      {item.status === "checking" && (
                        <>
                          {" · "}
                          <LoaderCircle size={12} aria-hidden="true" className="inline animate-spin" /> {ui.checking}
                        </>
                      )}
                    </p>
                    {item.status === "error" && item.error && (
                      <p className="text-danger mt-0.5 text-xs font-medium">
                        {ui.fileError}: {errorText(item.error)}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center">
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) moveButtons.current.set(`${item.id}:up`, el);
                        else moveButtons.current.delete(`${item.id}:up`);
                      }}
                      className="btn btn-ghost btn-icon min-h-10 min-w-10"
                      onClick={() => move(item.id, -1)}
                      disabled={merging || index === 0}
                      aria-label={format(common.actions.moveUp, { name })}
                    >
                      <ArrowUp size={18} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      ref={(el) => {
                        if (el) moveButtons.current.set(`${item.id}:down`, el);
                        else moveButtons.current.delete(`${item.id}:down`);
                      }}
                      className="btn btn-ghost btn-icon min-h-10 min-w-10"
                      onClick={() => move(item.id, 1)}
                      disabled={merging || index === items.length - 1}
                      aria-label={format(common.actions.moveDown, { name })}
                    >
                      <ArrowDown size={18} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon min-h-10 min-w-10"
                      onClick={() => remove(item.id)}
                      disabled={merging}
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
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="max-w-sm">
            <label htmlFor={nameId} className="text-sm font-semibold">
              {ui.outputName}
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input
                id={nameId}
                className="input"
                value={outputName}
                maxLength={120}
                disabled={merging}
                onChange={(e) => setOutputName(e.target.value)}
              />
              <span className="text-muted text-sm">.pdf</span>
            </div>
          </div>

          {merging ? (
            <div className="space-y-3">
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={phase.total}
                aria-valuenow={phase.done}
                aria-valuetext={phase.done < phase.total - 1 ? format(ui.progress, { done: phase.done + 1, total: phase.total - 1 }) : ui.writing}
                className="bg-surface-2 h-2.5 overflow-hidden rounded-full"
              >
                <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${(phase.done / phase.total) * 100}%` }} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
                  <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                  {phase.done < phase.total - 1 ? format(ui.progress, { done: phase.done + 1, total: phase.total - 1 }) : ui.writing}
                </p>
                <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                  {common.actions.cancel}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary px-6" onClick={merge} disabled={!canMerge}>
                {ui.merge}
              </button>
              {!canMerge && !checking && (
                <p className="text-muted text-sm">{invalidCount > 0 ? ui.removeInvalid : valid.length < input.minFiles ? ui.needMore : null}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
