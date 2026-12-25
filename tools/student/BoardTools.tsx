"use client";

/** Kanban board and project timeline (Gantt). Everything stays in this tab; save boards and plans as files. */
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Download, FileUp, Pencil, Plus, Trash2, X } from "lucide-react";
import { useId, useRef, useState, type DragEvent } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { defaultPaper, PrintBar, PrintSheet, type Paper } from "@/components/tool-ui/PrintSheet";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { addDays, formatDay, parseIso, today, toIso } from "./planner";
import {
  boardFromJson,
  boardFromMarkdown,
  boardToJson,
  boardToMarkdown,
  LABEL_COLORS,
  layoutTimeline,
  MAX_CARDS_PER_COLUMN,
  MAX_COLUMNS,
  MAX_TASKS,
  moveCard,
  newBoard,
  newCard,
  nextId,
  tasksFromCsv,
  tasksToCsv,
  validateTasks,
  type Board,
  type KCard,
  type Layout,
  type Task,
} from "./board";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const MAX_IMPORT = 2 * 1024 * 1024;

function save(content: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function IconButton({ label, onClick, disabled, children, testId }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode; testId?: string }) {
  return (
    <button type="button" className="btn btn-ghost min-h-9 min-w-9 px-1.5" disabled={disabled} onClick={onClick} aria-label={label} title={label} data-testid={testId}>
      {children}
    </button>
  );
}

function OpenButton({ label, accept, onText, testId, tooBig }: { label: string; accept: string; onText: (text: string, name: string) => void; testId: string; tooBig: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (f.size > MAX_IMPORT) return tooBig();
          onText(await f.text(), f.name);
        }}
        data-testid={testId}
      />
      <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => ref.current?.click()}>
        <FileUp size={16} aria-hidden="true" /> {label}
      </button>
    </>
  );
}

/* ---------- T448 kanban board ---------- */

function CardView({ ui, card, ci, i, count, cols, onMove, onChange, onDelete, locale }: { ui: Ui; card: KCard; ci: number; i: number; count: number; cols: number; onMove: (dc: number, di: number) => void; onChange: (c: KCard) => void; onDelete: () => void; locale: string }) {
  const [editing, setEditing] = useState(false);
  const id = useId();
  const due = parseIso(card.due);
  const overdue = due && toIso(due) < toIso(today());
  return (
    <li
      className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-sm shadow-sm"
      draggable={!editing}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-tulyra-card", String(card.id));
        e.dataTransfer.effectAllowed = "move";
      }}
      data-card={card.id}
      data-testid={`kb-card-${ci}-${i}`}
    >
      {editing ? (
        <div className="space-y-2">
          <label className="block text-xs font-semibold" htmlFor={`${id}-t`}>
            {ui.cardTitle}
          </label>
          <input id={`${id}-t`} className="input w-full" value={card.title} onChange={(e) => onChange({ ...card, title: e.target.value.slice(0, 300) })} data-testid="kb-edit-title" />
          <label className="block text-xs font-semibold" htmlFor={`${id}-n`}>
            {ui.notes}
          </label>
          <textarea id={`${id}-n`} rows={3} className="input w-full" value={card.notes} onChange={(e) => onChange({ ...card, notes: e.target.value.slice(0, 2000) })} data-testid="kb-edit-notes" />
          <label className="block text-xs font-semibold" htmlFor={`${id}-d`}>
            {ui.due}
          </label>
          <input id={`${id}-d`} type="date" className="input w-full" value={card.due} onChange={(e) => onChange({ ...card, due: e.target.value })} data-testid="kb-edit-due" />
          <fieldset>
            <legend className="text-xs font-semibold">{ui.label}</legend>
            <div className="mt-1 flex flex-wrap gap-1">
              {[-1, ...LABEL_COLORS.map((_, k) => k)].map((k) => (
                <label key={k} className="flex size-8 cursor-pointer items-center justify-center rounded-full border border-[var(--color-border)]">
                  <input type="radio" name={`${id}-l`} className="sr-only" checked={card.label === k} onChange={() => onChange({ ...card, label: k })} aria-label={k < 0 ? ui.noLabel : format(ui.labelN!, { n: k + 1 })} />
                  <span className="size-5 rounded-full" style={{ background: k < 0 ? "transparent" : LABEL_COLORS[k], outline: card.label === k ? "2px solid var(--color-accent)" : undefined, outlineOffset: 2 }}>
                    {k < 0 && <X size={20} aria-hidden="true" />}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => setEditing(false)} data-testid="kb-edit-done">
            {ui.done}
          </button>
        </div>
      ) : (
        <>
          <div className="flex items-start gap-2">
            {card.label >= 0 && <span className="mt-1 size-3 shrink-0 rounded-full" style={{ background: LABEL_COLORS[card.label] }} aria-hidden="true" />}
            <span className="flex-1 font-medium break-words">{card.title}</span>
          </div>
          {card.notes && <p className="text-muted mt-1 line-clamp-3 text-xs whitespace-pre-line">{card.notes}</p>}
          {due && (
            <p className={`mt-1 text-xs ${overdue ? "text-danger font-semibold" : "text-muted"}`}>
              {format(overdue ? ui.overdue! : ui.dueOn!, { date: formatDay(locale, due, { day: "numeric", month: "short", year: "numeric" }) })}
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-0.5">
            <IconButton label={format(ui.moveLeft!, { card: card.title })} disabled={ci === 0} onClick={() => onMove(ci - 1, Infinity)} testId={`kb-left-${ci}-${i}`}>
              <ArrowLeft size={15} aria-hidden="true" />
            </IconButton>
            <IconButton label={format(ui.moveRight!, { card: card.title })} disabled={ci === cols - 1} onClick={() => onMove(ci + 1, Infinity)} testId={`kb-right-${ci}-${i}`}>
              <ArrowRight size={15} aria-hidden="true" />
            </IconButton>
            <IconButton label={format(ui.moveUp!, { card: card.title })} disabled={i === 0} onClick={() => onMove(ci, i - 1)} testId={`kb-up-${ci}-${i}`}>
              <ArrowUp size={15} aria-hidden="true" />
            </IconButton>
            <IconButton label={format(ui.moveDown!, { card: card.title })} disabled={i === count - 1} onClick={() => onMove(ci, i + 1)}>
              <ArrowDown size={15} aria-hidden="true" />
            </IconButton>
            <IconButton label={format(ui.edit!, { card: card.title })} onClick={() => setEditing(true)} testId={`kb-edit-${ci}-${i}`}>
              <Pencil size={15} aria-hidden="true" />
            </IconButton>
            <IconButton label={format(ui.deleteCard!, { card: card.title })} onClick={onDelete} testId={`kb-delete-${ci}-${i}`}>
              <Trash2 size={15} aria-hidden="true" />
            </IconButton>
          </div>
        </>
      )}
    </li>
  );
}

function AddCard({ ui, onAdd, disabled, testId }: { ui: Ui; onAdd: (title: string) => void; disabled: boolean; testId: string }) {
  const [text, setText] = useState("");
  return (
    <form
      className="flex gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text.trim());
        setText("");
      }}
    >
      <input className="input min-w-0 flex-1 text-sm" value={text} placeholder={ui.newCard} aria-label={ui.newCard} onChange={(e) => setText(e.target.value.slice(0, 300))} disabled={disabled} data-testid={`${testId}-input`} />
      <button type="submit" className="btn btn-secondary min-h-10 px-2" disabled={disabled || !text.trim()} aria-label={ui.addCard} data-testid={`${testId}-button`}>
        <Plus size={16} aria-hidden="true" />
      </button>
    </form>
  );
}

export function KanbanBoardTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const fresh = () => newBoard("", [ui.colTodo!, ui.colDoing!, ui.colDone!]);
  const [board, setBoard] = useState<Board>(() => {
    const b = fresh();
    b.columns[0]!.cards.push(newCard(ui.sample1!), newCard(ui.sample2!));
    b.columns[1]!.cards.push(newCard(ui.sample3!));
    return b;
  });
  const [note, setNote] = useState<string | null>(null);
  const touch = () => recordRecent(slug);
  const update = (b: Board) => (touch(), setBoard(b));
  const setCard = (cardId: number, f: (c: KCard) => KCard | null) =>
    update({ ...board, columns: board.columns.map((c) => ({ ...c, cards: c.cards.flatMap((k) => (k.id === cardId ? (f(k) ? [f(k)!] : []) : [k])) })) });
  const md = boardToMarkdown(board);
  const name = sanitizeFileName(board.title.trim() || ui.defaultName!, "", ui.defaultName!);
  const total = board.columns.reduce((n, c) => n + c.cards.length, 0);

  function onDrop(e: DragEvent, colId: number) {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData("text/x-tulyra-card"));
    if (!id) return;
    const target = (e.target as HTMLElement).closest("[data-card]");
    const col = board.columns.find((c) => c.id === colId)!;
    const idx = target ? col.cards.findIndex((k) => k.id === Number(target.getAttribute("data-card"))) : col.cards.length;
    update(moveCard(board, id, colId, idx < 0 ? col.cards.length : idx));
  }
  function open(text: string, file: string) {
    const b = /\.json$/i.test(file) || /^\s*\{/.test(text) ? boardFromJson(text) : boardFromMarkdown(text, ui.colTodo!);
    if (!b) return setNote(ui.openError!);
    setNote(null);
    update(b);
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-2 p-3 sm:p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="kb-title" className="block text-sm font-semibold">
            {ui.boardTitle}
          </label>
          <input id="kb-title" className="input mt-1 w-full" value={board.title} onChange={(e) => update({ ...board, title: e.target.value.slice(0, 100) })} data-testid="kb-title" />
        </div>
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => save(boardToJson(board), `${name}.json`, "application/json")} data-testid="download-link">
          <Download size={16} aria-hidden="true" /> {ui.saveJson}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => save(md, `${name}.md`, "text/markdown")} data-testid="kb-save-md">
          <Download size={16} aria-hidden="true" /> {ui.saveMd}
        </button>
        <CopyButton text={md} />
        <OpenButton label={ui.open!} accept=".json,.md,.txt,application/json,text/markdown,text/plain" onText={open} testId="kb-open" tooBig={() => setNote(ui.tooBig!)} />
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => update(fresh())} data-testid="kb-clear">
          <X size={16} aria-hidden="true" /> {ui.clear}
        </button>
      </div>
      {note && (
        <p role="alert" className="text-danger text-sm" data-testid="kb-note">
          {note}
        </p>
      )}
      <p className="text-muted text-sm" data-testid="kb-summary" aria-live="polite">
        {format(ui.summary!, { n: total })} {ui.notSaved}
      </p>
      <div className="overflow-x-auto pb-2" role="region" aria-label={ui.boardLabel} tabIndex={0}>
        <div className="flex items-start gap-3">
          {board.columns.map((c, ci) => (
            <section key={c.id} className="card w-72 shrink-0 space-y-2 p-2" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDrop(e, c.id)} aria-label={c.title || format(ui.columnN!, { n: ci + 1 })} data-testid={`kb-col-${ci}`}>
              <div className="flex items-center gap-1">
                <input className="input min-w-0 flex-1 font-semibold" value={c.title} aria-label={format(ui.columnName!, { n: ci + 1 })} onChange={(e) => update({ ...board, columns: board.columns.map((x) => (x.id === c.id ? { ...x, title: e.target.value.slice(0, 60) } : x)) })} data-testid={`kb-colname-${ci}`} />
                <span className="text-muted px-1 text-xs" data-testid={`kb-count-${ci}`}>
                  {c.cards.length}
                </span>
                <IconButton label={format(ui.moveColLeft!, { col: c.title })} disabled={ci === 0} onClick={() => update({ ...board, columns: swap(board.columns, ci, ci - 1) })}>
                  <ArrowLeft size={15} aria-hidden="true" />
                </IconButton>
                <IconButton label={format(ui.moveColRight!, { col: c.title })} disabled={ci === board.columns.length - 1} onClick={() => update({ ...board, columns: swap(board.columns, ci, ci + 1) })}>
                  <ArrowRight size={15} aria-hidden="true" />
                </IconButton>
                <IconButton label={format(ui.deleteCol!, { col: c.title })} disabled={board.columns.length <= 1} onClick={() => update({ ...board, columns: board.columns.filter((x) => x.id !== c.id) })} testId={`kb-delcol-${ci}`}>
                  <Trash2 size={15} aria-hidden="true" />
                </IconButton>
              </div>
              <ul className="min-h-12 space-y-2">
                {c.cards.map((k, i) => (
                  <CardView
                    key={k.id}
                    ui={ui}
                    card={k}
                    ci={ci}
                    i={i}
                    count={c.cards.length}
                    cols={board.columns.length}
                    locale={locale}
                    onMove={(dc, di) => update(moveCard(board, k.id, board.columns[dc]!.id, di))}
                    onChange={(n) => setCard(k.id, () => n)}
                    onDelete={() => setCard(k.id, () => null)}
                  />
                ))}
              </ul>
              <AddCard ui={ui} disabled={c.cards.length >= MAX_CARDS_PER_COLUMN} onAdd={(t) => update({ ...board, columns: board.columns.map((x) => (x.id === c.id ? { ...x, cards: [...x.cards, newCard(t)] } : x)) })} testId={`kb-add-${ci}`} />
            </section>
          ))}
          <button type="button" className="btn btn-secondary min-h-10 shrink-0 px-3 text-sm" disabled={board.columns.length >= MAX_COLUMNS} onClick={() => update({ ...board, columns: [...board.columns, { id: nextId(), title: ui.newColumn!, cards: [] }] })} data-testid="kb-add-col">
            <Plus size={16} aria-hidden="true" /> {ui.addColumn}
          </button>
        </div>
      </div>
    </div>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const out = [...list];
  [out[a], out[b]] = [out[b]!, out[a]!];
  return out;
}

/* ---------- T447 project timeline ---------- */

const LABEL_W = 190;
const ROW_H = 30;
const HEAD_H = 44;

function groupColors(tasks: Task[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of tasks) if (t.group.trim() && !m.has(t.group.trim())) m.set(t.group.trim(), LABEL_COLORS[m.size % LABEL_COLORS.length]!);
  return m;
}

function Gantt({ tasks, layout, locale, title, showToday, svgRef, fitWidth = false }: { tasks: Task[]; layout: Layout; locale: string; title: string; showToday: boolean; svgRef?: React.Ref<SVGSVGElement>; fitWidth?: boolean }) {
  const dayW = Math.max(3, Math.min(36, 860 / layout.days));
  const titleH = title ? 34 : 0;
  const rows = layout.bars.length;
  const width = Math.round(LABEL_W + layout.days * dayW + 24);
  const height = titleH + HEAD_H + rows * ROW_H + 12;
  const colors = groupColors(tasks);
  const x0 = LABEL_W;
  const tickLabel = (d: (typeof layout.ticks)[number]["date"]) =>
    layout.scale === "day" ? String(d.d) : layout.scale === "week" ? formatDay(locale, d, { day: "numeric", month: "short" }) : formatDay(locale, d, { month: "short", year: "numeric" });
  const now = today();
  const todayAt = (Date.UTC(now.y, now.m - 1, now.d) - Date.UTC(layout.start.y, layout.start.m - 1, layout.start.d)) / 86_400_000;
  const fit = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  return (
    <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={title || "Gantt"} fontFamily="system-ui, -apple-system, Segoe UI, sans-serif" fontSize="12" style={fitWidth ? { maxWidth: "100%", height: "auto" } : { display: "block" }}>
      <rect width={width} height={height} fill="#ffffff" />
      {title && (
        <text x={12} y={24} fontSize="18" fontWeight="700" fill="#1f2328">
          {title}
        </text>
      )}
      <g transform={`translate(0 ${titleH})`}>
        {layout.scale === "day" && layout.ticks.filter((t) => t.date.d === 1 || t.at === 0).map((t) => (
          <text key={`m${t.at}`} x={x0 + t.at * dayW + 2} y={14} fontSize="11" fontWeight="600" fill="#57606a">
            {formatDay(locale, t.date, { month: "long", year: "numeric" })}
          </text>
        ))}
        {layout.ticks.map((t) => (
          <g key={t.at}>
            <line x1={x0 + t.at * dayW} x2={x0 + t.at * dayW} y1={HEAD_H - 14} y2={HEAD_H + rows * ROW_H} stroke="#d0d7de" strokeWidth={1} />
            {(layout.scale !== "day" || dayW >= 14) && (
              <text x={x0 + t.at * dayW + 3} y={HEAD_H - 4} fontSize="11" fill="#57606a">
                {tickLabel(t.date)}
              </text>
            )}
          </g>
        ))}
        <line x1={0} x2={width} y1={HEAD_H} y2={HEAD_H} stroke="#8c959f" />
        {layout.bars.map((b, r) => {
          const t = tasks[b.task]!;
          const y = HEAD_H + r * ROW_H;
          const color = colors.get(t.group.trim()) ?? "#0072B2";
          const bx = x0 + b.x * dayW;
          const bw = Math.max(2, b.w * dayW - 1);
          return (
            <g key={r}>
              {r % 2 === 1 && <rect x={0} y={y} width={width} height={ROW_H} fill="#f6f8fa" />}
              <text x={12} y={y + ROW_H / 2 + 4} fill="#1f2328">
                {fit(t.name, 26)}
              </text>
              {b.milestone ? (
                <path d={`M${bx + dayW / 2} ${y + 6} l9 9 l-9 9 l-9 -9 z`} fill={color} stroke="#1f2328" strokeWidth={0.8} />
              ) : (
                <>
                  <rect x={bx} y={y + 7} width={bw} height={ROW_H - 14} rx={3} fill={color} opacity={0.45} />
                  <rect x={bx} y={y + 7} width={(bw * t.progress) / 100} height={ROW_H - 14} rx={3} fill={color} />
                  {t.progress > 0 && bw > 34 && (
                    <text x={bx + 4} y={y + ROW_H / 2 + 4} fontSize="10" fill="#1f2328">
                      {t.progress}%
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}
        {showToday && todayAt >= 0 && todayAt < layout.days && <line x1={x0 + todayAt * dayW} x2={x0 + todayAt * dayW} y1={HEAD_H - 14} y2={HEAD_H + rows * ROW_H} stroke="#D55E00" strokeWidth={2} strokeDasharray="4 3" />}
      </g>
    </svg>
  );
}

const blankTask = (prev?: Task): Task => {
  const end = prev ? parseIso(prev.end) : null;
  const s = end ? addDays(end, 1) : today();
  return { name: "", start: toIso(s), end: toIso(addDays(s, 4)), progress: 0, group: prev?.group ?? "" };
};

export function ProjectTimelineTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [title, setTitle] = useState(ui.sampleTitle!);
  const [tasks, setTasks] = useState<Task[]>(() => {
    const s = today();
    const d = (n: number) => toIso(addDays(s, n));
    return [
      { name: ui.sampleT1!, start: d(0), end: d(6), progress: 100, group: ui.sampleG1! },
      { name: ui.sampleT2!, start: d(5), end: d(16), progress: 40, group: ui.sampleG1! },
      { name: ui.sampleT3!, start: d(14), end: d(30), progress: 0, group: ui.sampleG2! },
      { name: ui.sampleT4!, start: d(31), end: d(31), progress: 0, group: ui.sampleG2! },
    ];
  });
  const [showToday, setShowToday] = useState(true);
  const [paper, setPaper] = useState<Paper>(() => defaultPaper(locale));
  const [note, setNote] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const touch = () => recordRecent(slug);
  const setTask = (i: number, patch: Partial<Task>) => (touch(), setTasks((ts) => ts.map((t, k) => (k === i ? { ...t, ...patch } : t))));
  const issues = validateTasks(tasks);
  const layout = layoutTimeline(tasks);
  const name = sanitizeFileName(title.trim() || ui.defaultName!, "", ui.defaultName!);
  const svgText = () => (svgRef.current ? new XMLSerializer().serializeToString(svgRef.current) : "");

  async function png() {
    const svg = svgRef.current;
    if (!svg) return;
    const w = Number(svg.getAttribute("width"));
    const h = Number(svg.getAttribute("height"));
    const url = URL.createObjectURL(new Blob([svgText()], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = w * 2;
      canvas.height = h * 2;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      if (blob) save(blob, `${name}.png`, "image/png");
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  function importCsv(text: string) {
    const r = tasksFromCsv(text);
    if (!r || !r.tasks.length) return setNote(ui.csvError!);
    touch();
    setTasks(r.tasks);
    setNote(format(ui.imported!, { n: r.tasks.length, skipped: r.skipped }));
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-2 p-3 sm:p-4">
        <div className="min-w-48 flex-1">
          <label htmlFor="pt-title" className="block text-sm font-semibold">
            {ui.title}
          </label>
          <input id="pt-title" className="input mt-1 w-full" value={title} onChange={(e) => (touch(), setTitle(e.target.value.slice(0, 100)))} data-testid="pt-title" />
        </div>
        <OpenButton label={ui.openCsv!} accept=".csv,.tsv,.txt,text/csv,text/plain" onText={importCsv} testId="pt-open" tooBig={() => setNote(ui.tooBig!)} />
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => save(tasksToCsv(tasks), `${name}.csv`, "text/csv")} data-testid="pt-csv">
          <Download size={16} aria-hidden="true" /> CSV
        </button>
      </div>
      {note && (
        <p role="status" className="text-sm" data-testid="pt-note">
          {note}
        </p>
      )}
      <div className="card space-y-2 p-3 sm:p-4">
        <h2 className="text-sm font-semibold">{format(ui.tasks!, { n: tasks.length })}</h2>
        {tasks.map((t, i) => {
          const bad = issues.filter((x) => x.task === i);
          return (
            <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--color-border)] p-2 sm:grid-cols-4" data-testid={`pt-task-${i}`}>
              <Small label={format(ui.taskName!, { n: i + 1 })} className="col-span-2">
                {(id) => <input id={id} className="input w-full" value={t.name} onChange={(e) => setTask(i, { name: e.target.value.slice(0, 120) })} aria-invalid={bad.some((b) => b.code === "name")} data-testid={`pt-name-${i}`} />}
              </Small>
              <Small label={ui.group!} className="col-span-2 sm:col-span-1">{(id) => <input id={id} className="input w-full" value={t.group} onChange={(e) => setTask(i, { group: e.target.value.slice(0, 40) })} data-testid={`pt-group-${i}`} />}</Small>
              <div className="col-span-2 flex items-end justify-end gap-0.5 sm:col-span-1">
                <IconButton label={format(ui.moveUp!, { n: i + 1 })} disabled={i === 0} onClick={() => (touch(), setTasks((ts) => swap(ts, i, i - 1)))}>
                  <ArrowUp size={15} aria-hidden="true" />
                </IconButton>
                <IconButton label={format(ui.moveDown!, { n: i + 1 })} disabled={i === tasks.length - 1} onClick={() => (touch(), setTasks((ts) => swap(ts, i, i + 1)))}>
                  <ArrowDown size={15} aria-hidden="true" />
                </IconButton>
                <IconButton label={format(ui.remove!, { n: i + 1 })} disabled={tasks.length <= 1} onClick={() => (touch(), setTasks((ts) => ts.filter((_, k) => k !== i)))}>
                  <Trash2 size={15} aria-hidden="true" />
                </IconButton>
              </div>
              <Small label={ui.start!}>{(id) => <input id={id} type="date" className="input w-full" value={t.start} onChange={(e) => setTask(i, { start: e.target.value })} data-testid={`pt-start-${i}`} />}</Small>
              <Small label={ui.end!}>{(id) => <input id={id} type="date" className="input w-full" value={t.end} onChange={(e) => setTask(i, { end: e.target.value })} aria-invalid={bad.some((b) => b.code === "order")} data-testid={`pt-end-${i}`} />}</Small>
              <Small label={ui.progress!}>
                {(id) => <input id={id} type="number" min={0} max={100} className="input w-full" value={t.progress} onChange={(e) => setTask(i, { progress: Math.max(0, Math.min(100, Math.round(Number(e.target.value)) || 0)) })} data-testid={`pt-progress-${i}`} />}
              </Small>
              {bad.length > 0 && (
                <p className="text-warning col-span-2 text-xs sm:col-span-4" data-testid={`pt-issue-${i}`}>
                  {bad.map((b) => ui[`issue_${b.code}`]).join(" ")}
                </p>
              )}
            </div>
          );
        })}
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={tasks.length >= MAX_TASKS} onClick={() => (touch(), setTasks((ts) => [...ts, blankTask(ts.at(-1))]))} data-testid="pt-add">
          <Plus size={16} aria-hidden="true" /> {ui.addTask}
        </button>
      </div>
      <div className="card flex flex-wrap items-center gap-3 p-3 sm:p-4">
        <label className="flex min-h-10 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={showToday} onChange={(e) => setShowToday(e.target.checked)} data-testid="pt-today" />
          {ui.showToday}
        </label>
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={!layout} onClick={() => save(svgText(), `${name}.svg`, "image/svg+xml")} data-testid="download-link">
          <Download size={16} aria-hidden="true" /> SVG
        </button>
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={!layout} onClick={() => void png()} data-testid="pt-png">
          <Download size={16} aria-hidden="true" /> PNG
        </button>
        <label className="flex items-center gap-2 text-sm">
          {ui.paper}
          <select className="input w-auto" value={paper} onChange={(e) => setPaper(e.target.value as Paper)} data-testid="paper">
            <option value="a4">A4</option>
            <option value="letter">Letter</option>
          </select>
        </label>
      </div>
      {layout ? (
        <>
          <div className="card overflow-x-auto p-2" role="region" aria-label={ui.chartLabel} tabIndex={0} data-testid="pt-chart">
            <Gantt tasks={tasks} layout={layout} locale={locale} title={title.trim()} showToday={showToday} svgRef={svgRef} />
          </div>
          <PrintBar label={ui.print!} hint={ui.printHint!} />
          <div hidden>
            <PrintSheet
              paper={paper}
              landscape
              label={ui.chartLabel!}
              pages={[
                <div key="p" className="flex h-full items-center justify-center">
                  <Gantt tasks={tasks} layout={layout} locale={locale} title={title.trim()} showToday={showToday} fitWidth />
                </div>,
              ]}
            />
          </div>
        </>
      ) : (
        <p className="text-muted text-sm" data-testid="pt-empty">
          {ui.empty}
        </p>
      )}
    </div>
  );
}

function Small({ label, children, className = "" }: { label: string; children: (id: string) => React.ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-xs font-semibold">
        {label}
      </label>
      <div className="mt-0.5">{children(id)}</div>
    </div>
  );
}
