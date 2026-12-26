"use client";

/**
 * Annotate PDF: highlight, draw, box, circle, point with arrows and leave notes on the page
 * preview; the marks are saved as standard PDF annotations (or painted into the page).
 */
import { ChevronLeft, ChevronRight, Circle, CircleAlert, CircleCheck, Download, Eraser, FileIcon, Highlighter, Info, LoaderCircle, MoveUpRight, PenLine, RotateCcw, Square, StickyNote, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import { arrowHead, type Annot, type AnnotKind } from "./annotate";
import type { AnnotateWorkerMethods } from "./worker-api";

type Done = { url: string; name: string; size: number; added: number; pages: number; total: number; flatten: boolean };
type Point = { x: number; y: number };
type Draft = { start: Point; end: Point; points: [number, number][] };

const PREVIEW = 760;
const TOOLS: { kind: AnnotKind; icon: LucideIcon }[] = [
  { kind: "highlight", icon: Highlighter },
  { kind: "ink", icon: PenLine },
  { kind: "rect", icon: Square },
  { kind: "ellipse", icon: Circle },
  { kind: "arrow", icon: MoveUpRight },
  { kind: "note", icon: StickyNote },
];
const COLORS = [
  { key: "yellow", hex: "#ffd400" },
  { key: "red", hex: "#e53935" },
  { key: "blue", hex: "#1e66f5" },
  { key: "green", hex: "#2e9d4a" },
  { key: "black", hex: "#111111" },
] as const;
const WIDTHS = { thin: 1, medium: 2, thick: 4 } as const;
type WidthKey = keyof typeof WIDTHS;
const NOTE_PT = 20;

export function AnnotatePdfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["annotate-pdf"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ToolErrorCode | undefined>();
  const [doc, setDoc] = useState<PdfJsDocument | null>(null);
  const [page, setPage] = useState(0);
  const [thumb, setThumb] = useState<{ index: number; url: string; ratio: number; w: number; h: number } | null>(null);
  const [annots, setAnnots] = useState<Annot[]>([]);
  const [tool, setTool] = useState<AnnotKind>("highlight");
  const [color, setColor] = useState<string>(COLORS[0].hex);
  const [widthKey, setWidthKey] = useState<WidthKey>("medium");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pendingNote, setPendingNote] = useState<Point | null>(null);
  const [noteText, setNoteText] = useState("");
  const [flatten, setFlatten] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const clientRef = useRef<WorkerClient<AnnotateWorkerMethods> | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const live = useRef<Draft | null>(null);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<AnnotateWorkerMethods>(() => new Worker(new URL("./annotate.worker.ts", import.meta.url), { type: "module", name: "pdf-annotate" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setDoc(null);
      setAnnots([]);
      setPage(0);
      setPendingNote(null);
      setError(f.size === 0 ? "empty_file" : f.size > input.maxFileBytes ? "file_too_large" : undefined);
    },
    [input.maxFileBytes],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => pick(handed));
  }, [slug, pick]);

  // Open the PDF once; PDF.js refuses encrypted and broken files.
  useEffect(() => {
    if (!file || error) return;
    let alive = true;
    let opened: PdfJsDocument | null = null;
    void (async () => {
      try {
        const buf = await file.arrayBuffer();
        const head = new TextDecoder("latin1").decode(new Uint8Array(buf.slice(0, 1024)));
        if (!head.includes("%PDF-")) throw new ToolError("not_pdf");
        opened = await PdfJsDocument.open(buf);
        if (alive) setDoc(opened);
        else void opened.destroy();
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (alive) setError(name === "PasswordException" ? "encrypted" : err instanceof ToolError ? err.code : "corrupt");
      }
    })();
    return () => {
      alive = false;
      void opened?.destroy();
    };
  }, [file, error]);

  // The current page, large.
  useEffect(() => {
    if (!doc) return;
    let alive = true;
    void doc.render(page, PREVIEW).then((t) => {
      if (alive && t) setThumb({ index: page, url: t.url, ratio: t.height / t.width, w: t.widthPt ?? 612, h: t.heightPt ?? (612 * t.height) / t.width });
    });
    return () => {
      alive = false;
    };
  }, [doc, page]);

  useEffect(() => {
    if (pendingNote) noteBox.current?.focus();
  }, [pendingNote]);

  const share = (e: ReactPointerEvent): Point => {
    const r = surface.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const add = (a: Annot) => setAnnots((all) => [...all, a]);

  function onDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const p = share(e);
    if (tool === "note") {
      setPendingNote(p);
      setNoteText("");
      return;
    }
    surface.current!.setPointerCapture(e.pointerId);
    live.current = { start: p, end: p, points: [[p.x, p.y]] };
    setDraft(live.current);
  }
  function onMove(e: ReactPointerEvent<HTMLDivElement>) {
    const d = live.current;
    if (!d) return;
    const p = share(e);
    if (tool === "ink") {
      const last = d.points[d.points.length - 1]!;
      const ratio = thumb?.ratio ?? 1.414;
      if (Math.hypot(p.x - last[0], (p.y - last[1]) * ratio) < 0.002) return;
      live.current = { ...d, end: p, points: [...d.points, [p.x, p.y]] };
    } else live.current = { ...d, end: p };
    setDraft(live.current);
  }
  function onUp() {
    const d = live.current;
    if (!d) return;
    live.current = null;
    setDraft(null);
    const base = { page, color, width: WIDTHS[widthKey] };
    if (tool === "ink") {
      add({ ...base, kind: "ink", points: [d.points.length === 1 ? [d.points[0]!, d.points[0]!] : d.points] });
      return;
    }
    if (tool === "arrow") {
      if (Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y) > 0.01) add({ ...base, kind: "arrow", points: [[[d.start.x, d.start.y], [d.end.x, d.end.y]]] });
      return;
    }
    const x = Math.min(d.start.x, d.end.x);
    const y = Math.min(d.start.y, d.end.y);
    const w = Math.abs(d.end.x - d.start.x);
    const h = Math.abs(d.end.y - d.start.y);
    if (w > 0.005 && h > 0.004) add({ ...base, kind: tool, x, y, w, h });
  }

  function saveNote() {
    if (!pendingNote || !noteText.trim()) return;
    add({ page, color, width: 1, kind: "note", x: pendingNote.x, y: pendingNote.y, text: noteText.trim() });
    setPendingNote(null);
    setNoteText("");
  }

  const onPage = annots.map((a, i) => ({ a, i })).filter(({ a }) => a.page === page);
  const pagesWith = [...new Set(annots.map((a) => a.page))].sort((a, b) => a - b);
  const removeAt = (i: number) => setAnnots((all) => all.filter((_, k) => k !== i));

  async function run() {
    if (!file || !annots.length) return;
    setBusy(true);
    try {
      const payload = { buffer: await file.arrayBuffer(), options: { annotations: annots, flatten, date: new Date().toISOString() } };
      const r = clientRef.current ? await clientRef.current.call("annotate", payload, { transfer: [payload.buffer] }) : await (await import("./run")).annotate(payload);
      const name = sanitizeFileName(`${file.name.replace(/\.pdf$/i, "")}${ui.suffix}`, ".pdf", "document");
      setDone({ url: URL.createObjectURL(new Blob([r.buffer], { type: "application/pdf" })), name, size: r.buffer.byteLength, added: r.added, pages: r.pages, total: r.pageCount, flatten });
      recordRecent(slug);
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!done) return;
    heading.current?.focus();
    return () => URL.revokeObjectURL(done.url);
  }, [done]);

  if (done) {
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted break-all text-sm" data-testid="annotate-summary">
              {done.name} · {format(ui.resultLine, { count: done.added, pages: done.pages, total: done.total, size: formatBytes(done.size, locale) })}
            </p>
          </div>
        </div>
        <p className="text-muted flex items-start gap-2 text-sm">
          <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {done.flatten ? ui.resultNotes.flatten : ui.resultNotes.annotations}
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={done.url} download={done.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => setDone(null)} data-testid="annotate-back">
            {ui.backToEditing}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setDone(null);
              setFile(null);
              setDoc(null);
              setAnnots([]);
            }}
          >
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  const errorText = (code: ToolErrorCode) => format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  const pageCount = doc?.pageCount ?? 0;
  const shown = thumb && thumb.index === page ? thumb : null;
  const W = shown?.w ?? 600;
  const H = shown?.h ?? 848;
  const strokeOf = (a: Pick<Annot, "color" | "width">) => ({ stroke: a.color, strokeWidth: a.width, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const });

  const drawShape = (a: Annot, key: string | number, ghost = false) => {
    const op = ghost ? 0.7 : 1;
    if (a.kind === "rect") return <rect key={key} x={a.x! * W} y={a.y! * H} width={a.w! * W} height={a.h! * H} {...strokeOf(a)} opacity={op} />;
    if (a.kind === "ellipse") return <ellipse key={key} cx={(a.x! + a.w! / 2) * W} cy={(a.y! + a.h! / 2) * H} rx={(a.w! / 2) * W} ry={(a.h! / 2) * H} {...strokeOf(a)} opacity={op} />;
    if (a.kind === "ink") return <polyline key={key} points={(a.points?.[0] ?? []).map(([u, v]) => `${u * W},${v * H}`).join(" ")} {...strokeOf(a)} opacity={op} />;
    if (a.kind === "arrow") {
      const [[x1, y1] = [0, 0], [x2, y2] = [0, 0]] = a.points?.[0] ?? [];
      const [h1, h2] = arrowHead(x1 * W, y1 * H, x2 * W, y2 * H, a.width);
      return (
        <g key={key} {...strokeOf(a)} opacity={op}>
          <line x1={x1 * W} y1={y1 * H} x2={x2 * W} y2={y2 * H} />
          <polyline points={`${h1!.x},${h1!.y} ${x2 * W},${y2 * H} ${h2!.x},${h2!.y}`} />
        </g>
      );
    }
    return null;
  };
  const draftAnnot: Annot | null = draft
    ? tool === "ink"
      ? { kind: "ink", page, color, width: WIDTHS[widthKey], points: [draft.points] }
      : tool === "arrow"
        ? { kind: "arrow", page, color, width: WIDTHS[widthKey], points: [[[draft.start.x, draft.start.y], [draft.end.x, draft.end.y]]] }
        : { kind: tool, page, color, width: WIDTHS[widthKey], x: Math.min(draft.start.x, draft.end.x), y: Math.min(draft.start.y, draft.end.y), w: Math.abs(draft.end.x - draft.start.x), h: Math.abs(draft.end.y - draft.start.y) }
    : null;
  const highlights = [...onPage.map(({ a, i }) => ({ a, key: i })), ...(draftAnnot?.kind === "highlight" ? [{ a: draftAnnot, key: -1 }] : [])].filter(({ a }) => a.kind === "highlight");

  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={busy} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="annotate-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="annotate-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {file && !error && !doc && <p className="text-muted text-sm">{common.pdfMeta.reading}</p>}
      {doc && !error && (
        <div className="space-y-4">
          <div className="card space-y-3 p-4 sm:p-5">
            <div role="radiogroup" aria-label={ui.tool} className="flex flex-wrap gap-2">
              {TOOLS.map(({ kind, icon: Ico }) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={tool === kind}
                  className={`btn min-h-10 px-3 text-sm ${tool === kind ? "btn-primary" : "btn-secondary"}`}
                  onClick={() => {
                    setTool(kind);
                    setPendingNote(null);
                  }}
                  data-testid={`annotate-tool-${kind}`}
                >
                  <Ico size={16} aria-hidden="true" /> {ui.toolNames[kind]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div role="radiogroup" aria-label={ui.color} className="flex items-center gap-2">
                <span className="text-sm font-semibold" aria-hidden="true">
                  {ui.color}
                </span>
                {COLORS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    role="radio"
                    aria-checked={color === c.hex}
                    aria-label={ui.colorNames[c.key]}
                    title={ui.colorNames[c.key]}
                    className={`size-7 rounded-full border ${color === c.hex ? "outline-accent outline outline-2 outline-offset-2" : "border-border"}`}
                    style={{ background: c.hex }}
                    onClick={() => setColor(c.hex)}
                    data-testid={`annotate-color-${c.key}`}
                  />
                ))}
                <input type="color" className="size-7 cursor-pointer rounded" value={color} onChange={(e) => setColor(e.target.value)} aria-label={ui.customColor} title={ui.customColor} />
              </div>
              {tool !== "highlight" && tool !== "note" && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="font-semibold">{ui.width}</span>
                  <select className="input min-h-10 w-auto py-1" value={widthKey} onChange={(e) => setWidthKey(e.target.value as WidthKey)} data-testid="annotate-width">
                    {(Object.keys(WIDTHS) as WidthKey[]).map((k) => (
                      <option key={k} value={k}>
                        {ui.widths[k]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <p className="text-muted text-xs" data-testid="annotate-hint">
              {ui.hints[tool]}
            </p>
          </div>

          <div className="card space-y-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button type="button" className="btn btn-ghost min-h-10 px-2" onClick={() => {
                    setPage((p) => Math.max(0, p - 1));
                    setPendingNote(null);
                  }} disabled={page === 0} aria-label={ui.previousPage}>
                  <ChevronLeft size={18} aria-hidden="true" />
                </button>
                <span className="text-sm tabular-nums" data-testid="annotate-page">
                  {format(ui.pageOf, { page: page + 1, total: pageCount })}
                </span>
                <button type="button" className="btn btn-ghost min-h-10 px-2" onClick={() => {
                    setPage((p) => Math.min(pageCount - 1, p + 1));
                    setPendingNote(null);
                  }} disabled={page >= pageCount - 1} aria-label={ui.nextPage}>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setAnnots((all) => all.slice(0, -1))} disabled={!annots.length} data-testid="annotate-undo">
                  <Undo2 size={16} aria-hidden="true" /> {ui.undo}
                </button>
                <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setAnnots((all) => all.filter((a) => a.page !== page))} disabled={!onPage.length} data-testid="annotate-clear">
                  <Eraser size={16} aria-hidden="true" /> {ui.clearPage}
                </button>
              </div>
            </div>
            <div className="mx-auto w-full max-w-[640px]">
              <div
                ref={surface}
                className="border-border relative w-full cursor-crosshair touch-none select-none overflow-hidden border bg-white"
                style={{ aspectRatio: shown ? `1 / ${shown.ratio}` : "1 / 1.414" }}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
                    e.preventDefault();
                    setAnnots((all) => all.slice(0, -1));
                  }
                }}
                tabIndex={0}
                role="application"
                aria-label={ui.surfaceLabel}
                data-testid="annotate-surface"
              >
                {shown ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={shown.url} alt="" className="pointer-events-none absolute inset-0 h-full w-full" draggable={false} />
                ) : (
                  <LoaderCircle size={24} aria-hidden="true" className="text-muted absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-spin" />
                )}
                <svg className="pointer-events-none absolute inset-0 h-full w-full mix-blend-multiply" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
                  {highlights.map(({ a, key }) => (
                    <rect key={key} x={a.x! * W} y={a.y! * H} width={a.w! * W} height={a.h! * H} fill={a.color} opacity={key === -1 ? 0.7 : 1} />
                  ))}
                </svg>
                <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true" data-testid="annotate-shapes">
                  {onPage.map(({ a, i }) => drawShape(a, i))}
                  {draftAnnot && draftAnnot.kind !== "highlight" && drawShape(draftAnnot, "draft", true)}
                </svg>
                {onPage
                  .filter(({ a }) => a.kind === "note")
                  .map(({ a, i }) => (
                    <span
                      key={i}
                      className="pointer-events-none absolute flex items-center justify-center rounded-sm border border-black/40 shadow-sm"
                      style={{ left: `${a.x! * 100}%`, top: `${a.y! * 100}%`, width: `${(NOTE_PT / W) * 100}%`, aspectRatio: "1", background: a.color }}
                      title={a.text}
                      data-testid="annotate-note-marker"
                    >
                      <StickyNote size={12} aria-hidden="true" className="text-black/70" />
                    </span>
                  ))}
                {pendingNote && <span className="border-accent pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-white" style={{ left: `${pendingNote.x * 100}%`, top: `${pendingNote.y * 100}%` }} />}
              </div>
            </div>
            {pendingNote && (
              <div className="space-y-2" data-testid="annotate-note-form">
                <label htmlFor={`${id}-note`} className="block text-sm font-semibold">
                  {ui.noteLabel}
                </label>
                <textarea
                  id={`${id}-note`}
                  ref={noteBox}
                  className="input min-h-20 w-full"
                  maxLength={2000}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setPendingNote(null);
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) saveNote();
                  }}
                  placeholder={ui.notePlaceholder}
                  data-testid="annotate-note-text"
                />
                <div className="flex gap-2">
                  <button type="button" className="btn btn-primary min-h-10 text-sm" onClick={saveNote} disabled={!noteText.trim()} data-testid="annotate-note-add">
                    {ui.addNote}
                  </button>
                  <button type="button" className="btn btn-ghost min-h-10 text-sm" onClick={() => setPendingNote(null)}>
                    {ui.cancel}
                  </button>
                </div>
              </div>
            )}
            <div>
              <h3 className="text-sm font-semibold">{ui.listTitle}</h3>
              {onPage.length ? (
                <ul className="mt-2 space-y-1" data-testid="annotate-list">
                  {onPage.map(({ a, i }, k) => (
                    <li key={i} className="flex items-center gap-2 text-sm">
                      <span className="border-border size-3 shrink-0 rounded-full border" style={{ background: a.color }} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">
                        {k + 1}. {ui.toolNames[a.kind]}
                        {a.text ? ` — ${a.text}` : ""}
                      </span>
                      <button type="button" className="btn btn-ghost min-h-9 px-2" onClick={() => removeAt(i)} aria-label={format(ui.remove, { item: `${k + 1}. ${ui.toolNames[a.kind]}` })} data-testid="annotate-remove">
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted mt-1 text-sm">{ui.listEmpty}</p>
              )}
            </div>
            <p className="text-sm" data-testid="annotate-pages-line">
              {pagesWith.length ? format(ui.pagesWith, { list: pagesWith.map((p) => p + 1).join(", ") }) : ui.noneYet}
            </p>
          </div>

          <div className="card space-y-4 p-4 sm:p-5">
            <fieldset>
              <legend className="text-sm font-semibold">{ui.saveAs}</legend>
              <div className="mt-2 space-y-2">
                {(["annotations", "flatten"] as const).map((k) => (
                  <label key={k} className="flex items-start gap-2 text-sm">
                    <input type="radio" name={`${id}-out`} className="accent-[var(--color-accent)] mt-0.5 size-4 shrink-0" checked={flatten === (k === "flatten")} onChange={() => setFlatten(k === "flatten")} data-testid={`annotate-out-${k}`} />
                    <span>
                      <span className="font-medium">{ui.outputs[k]}</span>
                      <span className="text-muted block text-xs">{ui.outputNotes[k]}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!annots.length || busy} data-testid="annotate-run">
                {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
                {busy ? ui.working : format(ui.run, { count: annots.length })}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
