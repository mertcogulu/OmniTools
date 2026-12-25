/**
 * Kanban boards and project timelines (own code, unit-tested). Boards save as JSON or Markdown
 * checklists; timelines read and write CSV and are drawn as SVG Gantt charts.
 */
import { detectSeparator, splitDelimited } from "@/tools/student/cards";
import { addDays, parseIso, toIso, type Ymd } from "@/tools/student/planner";

/* ---------- kanban ---------- */

export interface KCard {
  id: number;
  title: string;
  notes: string;
  /** ISO date or "". */
  due: string;
  /** Index into LABEL_COLORS, or -1. */
  label: number;
}

export interface KColumn {
  id: number;
  title: string;
  cards: KCard[];
}

export interface Board {
  title: string;
  columns: KColumn[];
}

export const MAX_COLUMNS = 8;
export const MAX_CARDS_PER_COLUMN = 200;
/** Okabe–Ito colours, distinguishable with colour-vision deficiency. */
export const LABEL_COLORS = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7"] as const;

let seq = 0;
export const nextId = () => ++seq;

export function newBoard(title: string, columns: string[]): Board {
  return { title, columns: columns.map((t) => ({ id: nextId(), title: t, cards: [] })) };
}

export function newCard(title: string): KCard {
  return { id: nextId(), title, notes: "", due: "", label: -1 };
}

/** Moves a card to another column and position (clamped). Returns a new board; unknown ids leave it unchanged. */
export function moveCard(b: Board, cardId: number, toColumn: number, toIndex: number): Board {
  const from = b.columns.findIndex((c) => c.cards.some((k) => k.id === cardId));
  const to = b.columns.findIndex((c) => c.id === toColumn);
  if (from < 0 || to < 0) return b;
  const card = b.columns[from]!.cards.find((k) => k.id === cardId)!;
  const columns = b.columns.map((c) => ({ ...c, cards: c.cards.filter((k) => k.id !== cardId) }));
  const dest = columns[to]!;
  if (dest.cards.length >= MAX_CARDS_PER_COLUMN && from !== to) return b;
  const i = Math.max(0, Math.min(toIndex, dest.cards.length));
  dest.cards = [...dest.cards.slice(0, i), card, ...dest.cards.slice(i)];
  return { ...b, columns };
}

/** Markdown: "# Board", "## Column", "- [ ] card" (done column "- [x]"), notes indented below. */
export function boardToMarkdown(b: Board): string {
  const last = b.columns.length - 1;
  const out: string[] = [];
  if (b.title.trim()) out.push(`# ${b.title.trim()}`, "");
  b.columns.forEach((c, ci) => {
    out.push(`## ${c.title.trim() || "—"}`, "");
    for (const k of c.cards) {
      const due = k.due ? ` (${k.due})` : "";
      out.push(`- [${ci === last && last > 0 ? "x" : " "}] ${k.title.replace(/\r?\n/g, " ").trim()}${due}`);
      for (const n of k.notes.split(/\r?\n/).filter((l) => l.trim())) out.push(`  ${n.trim()}`);
    }
    if (c.cards.length) out.push("");
  });
  return out.join("\n").replace(/\n+$/, "\n");
}

/** Reads Markdown written by boardToMarkdown, or any "##" headings with "-" list items. */
export function boardFromMarkdown(text: string, fallbackTitle: string): Board | null {
  const b: Board = { title: "", columns: [] };
  let card: KCard | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    let m: RegExpExecArray | null;
    if ((m = /^#\s+(.+)$/.exec(line))) b.title = m[1]!.trim().slice(0, 100);
    else if ((m = /^##\s+(.+)$/.exec(line))) {
      if (b.columns.length >= MAX_COLUMNS) break;
      b.columns.push({ id: nextId(), title: m[1]!.trim().slice(0, 60), cards: [] });
      card = null;
    } else if ((m = /^\s{0,1}[-*+]\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line))) {
      if (!b.columns.length) b.columns.push({ id: nextId(), title: fallbackTitle, cards: [] });
      const col = b.columns.at(-1)!;
      if (col.cards.length >= MAX_CARDS_PER_COLUMN) continue;
      const due = /\s\((\d{4}-\d{2}-\d{2})\)$/.exec(m[1]!);
      card = { ...newCard(m[1]!.replace(/\s\(\d{4}-\d{2}-\d{2}\)$/, "").trim().slice(0, 300)), due: due && parseIso(due[1]!) ? due[1]! : "" };
      col.cards.push(card);
    } else if (card && /^\s{2,}\S/.test(line)) card.notes = (card.notes ? card.notes + "\n" : "") + line.trim();
  }
  return b.columns.length ? b : null;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export function boardToJson(b: Board): string {
  return JSON.stringify({ title: b.title, columns: b.columns.map((c) => ({ title: c.title, cards: c.cards.map(({ title, notes, due, label }) => ({ title, notes, due, label })) })) }, null, 2) + "\n";
}

export function boardFromJson(text: string): Board | null {
  try {
    const d = JSON.parse(text) as Record<string, unknown>;
    if (!d || typeof d !== "object" || !Array.isArray(d.columns)) return null;
    const columns = (d.columns as unknown[]).slice(0, MAX_COLUMNS).map((x) => {
      const c = (x ?? {}) as Record<string, unknown>;
      return {
        id: nextId(),
        title: str(c.title, 60),
        cards: (Array.isArray(c.cards) ? c.cards : []).slice(0, MAX_CARDS_PER_COLUMN).map((y) => {
          const k = (y ?? {}) as Record<string, unknown>;
          const label = Number.isInteger(k.label) && (k.label as number) >= 0 && (k.label as number) < LABEL_COLORS.length ? (k.label as number) : -1;
          return { id: nextId(), title: str(k.title, 300), notes: str(k.notes, 2000), due: parseIso(str(k.due, 10)) ? str(k.due, 10) : "", label };
        }),
      };
    });
    return columns.length ? { title: str(d.title, 100), columns } : null;
  } catch {
    return null;
  }
}

/* ---------- project timeline ---------- */

export interface Task {
  name: string;
  start: string;
  end: string;
  /** 0–100. */
  progress: number;
  /** Group name; tasks of a group share a colour. */
  group: string;
}

export const MAX_TASKS = 150;

export interface TaskIssue {
  task: number;
  code: "name" | "start" | "end" | "order";
}

export function validateTasks(tasks: Task[]): TaskIssue[] {
  const out: TaskIssue[] = [];
  tasks.forEach((t, i) => {
    if (!t.name.trim()) out.push({ task: i, code: "name" });
    const s = parseIso(t.start);
    const e = parseIso(t.end);
    if (!s) out.push({ task: i, code: "start" });
    if (!e) out.push({ task: i, code: "end" });
    if (s && e && toIso(e) < toIso(s)) out.push({ task: i, code: "order" });
  });
  return out;
}

const dayNum = (v: Ymd) => Date.UTC(v.y, v.m - 1, v.d) / 86_400_000;

export type Scale = "day" | "week" | "month";

export interface Layout {
  start: Ymd;
  /** Days covered, inclusive of the last day. */
  days: number;
  scale: Scale;
  bars: { task: number; x: number; w: number; milestone: boolean }[];
  /** Tick marks: day offset and label date. */
  ticks: { at: number; date: Ymd }[];
}

/**
 * Lays out valid tasks on a day axis. The scale is picked from the span: days up to 6 weeks,
 * weeks up to 8 months, months beyond. A task whose start equals its end is a milestone.
 */
export function layoutTimeline(tasks: Task[]): Layout | null {
  const valid = tasks.map((t, i) => ({ i, s: parseIso(t.start), e: parseIso(t.end) })).filter((x) => x.s && x.e && toIso(x.e) >= toIso(x.s));
  if (!valid.length) return null;
  const min = Math.min(...valid.map((v) => dayNum(v.s!)));
  const max = Math.max(...valid.map((v) => dayNum(v.e!)));
  const start = valid.find((v) => dayNum(v.s!) === min)!.s!;
  const days = max - min + 1;
  const scale: Scale = days <= 42 ? "day" : days <= 245 ? "week" : "month";
  const bars = valid.map((v) => {
    const x = dayNum(v.s!) - min;
    const w = dayNum(v.e!) - dayNum(v.s!) + 1;
    return { task: v.i, x, w, milestone: toIso(v.s!) === toIso(v.e!) };
  });
  const ticks: { at: number; date: Ymd }[] = [];
  if (scale === "day") for (let d = 0; d < days; d++) ticks.push({ at: d, date: addDays(start, d) });
  else if (scale === "week") {
    // Mondays on or after the start.
    const wd = (new Date(Date.UTC(start.y, start.m - 1, start.d)).getUTCDay() + 6) % 7;
    for (let d = wd === 0 ? 0 : 7 - wd; d < days; d += 7) ticks.push({ at: d, date: addDays(start, d) });
  } else {
    let m = { y: start.y, m: start.m, d: 1 };
    if (start.d !== 1) m = start.m === 12 ? { y: start.y + 1, m: 1, d: 1 } : { y: start.y, m: start.m + 1, d: 1 };
    while (dayNum(m) - min < days) {
      ticks.push({ at: dayNum(m) - min, date: m });
      m = m.m === 12 ? { y: m.y + 1, m: 1, d: 1 } : { y: m.y, m: m.m + 1, d: 1 };
    }
  }
  return { start, days, scale, bars, ticks };
}

export function tasksToCsv(tasks: Task[]): string {
  const q = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ["name,start,end,progress,group", ...tasks.map((t) => [q(t.name), t.start, t.end, String(t.progress), q(t.group)].join(","))].join("\r\n") + "\r\n";
}

/** Reads CSV with a header naming at least name, start and end (any order, case-insensitive). */
export function tasksFromCsv(text: string): { tasks: Task[]; skipped: number } | null {
  const rows = splitDelimited(text, { tab: "\t", comma: ",", semicolon: ";" }[detectSeparator(text)]);
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const col = (names: string[]) => head.findIndex((h) => names.includes(h));
  const ni = col(["name", "task", "title"]);
  const si = col(["start", "start date", "begin"]);
  const ei = col(["end", "end date", "finish", "due"]);
  if (ni < 0 || si < 0 || ei < 0) return null;
  const pi = col(["progress", "%", "done"]);
  const gi = col(["group", "phase", "category"]);
  const tasks: Task[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    if (r.every((c) => !c.trim())) continue;
    const name = (r[ni] ?? "").trim();
    const start = (r[si] ?? "").trim();
    const end = (r[ei] ?? "").trim();
    if (!name || !parseIso(start) || !parseIso(end)) {
      skipped++;
      continue;
    }
    const p = Number((r[pi] ?? "").replace("%", "").trim());
    tasks.push({ name: name.slice(0, 120), start, end, progress: Number.isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : 0, group: (r[gi] ?? "").trim().slice(0, 40) });
  }
  return { tasks: tasks.slice(0, MAX_TASKS), skipped: skipped + Math.max(0, tasks.length - MAX_TASKS) };
}
