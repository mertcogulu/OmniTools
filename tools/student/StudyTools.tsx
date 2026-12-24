"use client";

/** Citation formatters (APA, MLA, Chicago), bibliography sorter, meeting agenda maker and decision matrix. */
import { ArrowDown, ArrowUp, Check, ClipboardCopy, Download, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import {
  agendaMarkdown,
  cite,
  decisionMatrix,
  emptySource,
  parsePeople,
  runsToHtml,
  runsToMarkdown,
  runsToText,
  scheduleAgenda,
  sortBibliography,
  type CitationStyle,
  type Source,
  type SourceType,
} from "./study";

type Ui = Record<string, string> & { [k: string]: string | Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const sub = (ui: Ui, key: string) => (ui[key] ?? {}) as Record<string, string>;
const s = (ui: Ui, key: string) => ui[key] as string;

/* ---------- shared ---------- */

function useDownload() {
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  return (content: string, name: string, type: string) => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url.current;
    a.download = name;
    a.click();
  };
}

function useRows<T extends object>(initial: T[], max: number) {
  const next = useRef(initial.length);
  const [rows, setRows] = useState(() => initial.map((r, i) => ({ ...r, key: i })));
  return {
    rows,
    setRows,
    update: (k: number, patch: Partial<T>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r))),
    add: (row: T) => setRows((rs) => (rs.length >= max ? rs : [...rs, { ...row, key: next.current++ }])),
    remove: (k: number) => setRows((rs) => rs.filter((r) => r.key !== k)),
    move: (i: number, by: number) =>
      setRows((rs) => {
        const out = [...rs];
        const [x] = out.splice(i, 1);
        out.splice(i + by, 0, x!);
        return out;
      }),
  };
}

function Field({ label, value, onChange, testId, hint, mono, type = "text", className = "" }: { label: string; value: string; onChange: (v: string) => void; testId: string; hint?: string; mono?: boolean; type?: string; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type={type} className={`input mt-1 w-full ${mono ? "font-mono" : ""}`} value={value} onChange={(e) => onChange(e.target.value.slice(0, 500))} aria-describedby={hint ? `${id}-h` : undefined} spellCheck={false} data-testid={testId} />
      {hint && (
        <p id={`${id}-h`} className="text-muted mt-1 text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

/** Copies the formatted (HTML) version with a plain-text fallback, so italics survive a paste into a word processor. */
function RichCopyButton({ html, text, label, done }: { html: string; text: string; label: string; done: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      } else await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={() => void copy()} data-testid="cite-copy-rich">
      {copied ? <Check size={16} aria-hidden="true" /> : <ClipboardCopy size={16} aria-hidden="true" />} {copied ? done : label}
    </button>
  );
}

/* ---------- T436–T438 citations ---------- */

const TYPES: SourceType[] = ["book", "article", "website", "chapter"];
const SAMPLE: Record<SourceType, Partial<Source> & { authorsText: string; editorsText: string }> = {
  book: { authorsText: "Kahneman, Daniel", editorsText: "", title: "Thinking, fast and slow", publisher: "Farrar, Straus and Giroux", city: "New York", year: "2011" },
  article: { authorsText: "Watson, James D.\nCrick, Francis", editorsText: "", title: "Molecular structure of nucleic acids", container: "Nature", volume: "171", issue: "4356", pages: "737-738", year: "1953", doi: "10.1038/171737a0" },
  website: { authorsText: "", editorsText: "", organization: "World Health Organization", title: "Malaria", container: "WHO", year: "2023", month: "12", day: "4", url: "https://www.who.int/news-room/fact-sheets/detail/malaria" },
  chapter: { authorsText: "Lovelace, Ada", editorsText: "Somerville, Mary", title: "Notes on the engine", container: "Collected papers", publisher: "Example Press", city: "London", pages: "10-25", year: "1843" },
};

function CitationTool({ style, slug, messages }: { style: CitationStyle } & ToolUiProps) {
  const ui = uiOf(messages);
  const [type, setType] = useState<SourceType>("book");
  const [form, setForm] = useState(() => ({ ...emptySource("book"), ...SAMPLE.book }));
  const [touched, setTouched] = useState(false);
  const id = useId();
  const f = sub(ui, "fields");
  const types = sub(ui, "types");
  const set = (k: keyof typeof form) => (v: string) => {
    if (!touched) {
      setTouched(true);
      recordRecent(slug);
    }
    setForm((x) => ({ ...x, [k]: v }));
  };
  function changeType(t: SourceType) {
    setType(t);
    // Until the user types, switching type shows that type's example.
    setForm((x) => (touched ? { ...x, type: t } : { ...emptySource(t), ...SAMPLE[t] }));
  }
  const source: Source = { ...form, type, authors: parsePeople(form.authorsText), editors: parsePeople(form.editorsText) };
  const runs = form.title.trim() ? cite(source, style) : [];
  const text = runsToText(runs);
  const html = runsToHtml(runs);
  const show = {
    container: type !== "book",
    editors: type === "chapter",
    publisher: type === "book" || type === "chapter" || (type === "website" && style === "mla"),
    city: style === "chicago" && (type === "book" || type === "chapter"),
    edition: type === "book",
    volume: type === "article",
    pages: type === "article" || type === "chapter",
    monthDay: type === "website" || (type === "article" && style !== "apa"),
    doi: type === "article" || type === "book" || type === "chapter",
    url: true,
    accessed: type === "website" && style !== "apa",
  };
  const containerLabel = type === "article" ? f.journal! : type === "website" ? f.site! : f.book!;

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <label htmlFor={id} className="block text-sm font-semibold">
            {f.type}
          </label>
          <select id={id} className="input mt-1 max-w-72" value={type} onChange={(e) => changeType(e.target.value as SourceType)} data-testid="cite-type">
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {types[t]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-authors`} className="block text-sm font-semibold">
              {f.authors}
            </label>
            <textarea id={`${id}-authors`} className="input mt-1 min-h-20 w-full py-2" value={form.authorsText} onChange={(e) => set("authorsText")(e.target.value.slice(0, 5000))} aria-describedby={`${id}-ah`} spellCheck={false} data-testid="cite-authors" />
            <p id={`${id}-ah`} className="text-muted mt-1 text-xs">
              {f.authorsHint}
            </p>
          </div>
          <Field label={f.organization!} value={form.organization} onChange={set("organization")} testId="cite-org" hint={f.organizationHint} />
          <Field label={f.title!} value={form.title} onChange={set("title")} testId="cite-title" hint={f.titleHint} className="sm:col-span-2" />
          {show.container && <Field label={containerLabel} value={form.container} onChange={set("container")} testId="cite-container" />}
          {show.editors && (
            <div>
              <label htmlFor={`${id}-eds`} className="block text-sm font-semibold">
                {f.editors}
              </label>
              <textarea id={`${id}-eds`} className="input mt-1 min-h-11 w-full py-2" value={form.editorsText} onChange={(e) => set("editorsText")(e.target.value.slice(0, 2000))} spellCheck={false} data-testid="cite-editors" />
            </div>
          )}
          {show.publisher && <Field label={f.publisher!} value={form.publisher} onChange={set("publisher")} testId="cite-publisher" />}
          {show.city && <Field label={f.city!} value={form.city} onChange={set("city")} testId="cite-city" />}
          {show.edition && <Field label={f.edition!} value={form.edition} onChange={set("edition")} testId="cite-edition" hint={f.editionHint} />}
          {show.volume && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={f.volume!} value={form.volume} onChange={set("volume")} testId="cite-volume" />
              <Field label={f.issue!} value={form.issue} onChange={set("issue")} testId="cite-issue" />
            </div>
          )}
          {show.pages && <Field label={f.pages!} value={form.pages} onChange={set("pages")} testId="cite-pages" mono />}
          <div className="grid grid-cols-3 gap-3">
            <Field label={f.year!} value={form.year} onChange={set("year")} testId="cite-year" mono />
            {show.monthDay && <Field label={f.month!} value={form.month} onChange={set("month")} testId="cite-month" mono />}
            {show.monthDay && type === "website" && <Field label={f.day!} value={form.day} onChange={set("day")} testId="cite-day" mono />}
          </div>
          {show.doi && <Field label="DOI" value={form.doi} onChange={set("doi")} testId="cite-doi" mono />}
          {show.url && <Field label="URL" value={form.url} onChange={set("url")} testId="cite-url" mono />}
          {show.accessed && <Field label={f.accessed!} value={form.accessed} onChange={set("accessed")} testId="cite-accessed" type="date" />}
        </div>
      </div>
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        <h2 className="text-sm font-semibold">{ui.result}</h2>
        {runs.length ? (
          <>
            <p className="bg-surface-2 rounded-lg py-3 pr-3 pl-10 -indent-7 leading-relaxed [overflow-wrap:anywhere]" data-testid="cite-output">
              {runs.map((r, i) => (r.italic ? <i key={i}>{r.text}</i> : <span key={i}>{r.text}</span>))}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <RichCopyButton html={html} text={text} label={s(ui, "copyFormatted")} done={s(ui, "copied")} />
              <span className="text-muted text-sm">{ui.plainText}</span>
              <CopyButton text={text} />
              <span className="text-muted text-sm">Markdown</span>
              <CopyButton text={runsToMarkdown(runs)} />
            </div>
          </>
        ) : (
          <p className="text-muted">{ui.needTitle}</p>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

export const ApaCitationTool = (p: ToolUiProps) => <CitationTool style="apa" {...p} />;
export const MlaCitationTool = (p: ToolUiProps) => <CitationTool style="mla" {...p} />;
export const ChicagoCitationTool = (p: ToolUiProps) => <CitationTool style="chicago" {...p} />;

/* ---------- T439 bibliography sorter ---------- */

const BIB_SAMPLE = `Zola, É. (1885). Germinal. Charpentier.
The Royal Society. (2019). Annual review. The Royal Society.
Adams, D. (1979). The hitchhiker's guide to the galaxy. Pan Books.
Çelik, A. (2020). Veri bilimine giriş. Örnek Yayınları.
Adams, D. (1979). The hitchhiker's guide to the galaxy. Pan Books.
Baker, M., & Chen, L. (2021). Sorting things out. Journal of Order, 4(2), 1–9.`;

export function BibliographySorterTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [text, setText] = useState(BIB_SAMPLE);
  const [blank, setBlank] = useState(false);
  const [dedupe, setDedupe] = useState(true);
  const [articles, setArticles] = useState(true);
  const [numbering, setNumbering] = useState<"none" | "numbers" | "brackets">("none");
  const download = useDownload();
  const ids = { in: useId(), out: useId(), num: useId() };
  useEffect(() => {
    if (text !== BIB_SAMPLE) recordRecent(slug);
  }, [text, slug]);
  const r = sortBibliography(text, { blankLineSeparated: blank, dedupe, ignoreArticles: articles, numbering, locale });
  const out = r.entries.join(blank ? "\n\n" : "\n");
  const opts = sub(ui, "numbering");
  const box = (label: string, v: boolean, on: (v: boolean) => void, testId: string) => (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={v} onChange={(e) => on(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <label htmlFor={ids.in} className="text-sm font-semibold">
          {ui.input}
        </label>
        <textarea id={ids.in} className="input min-h-48 w-full py-2 text-sm" value={text} onChange={(e) => setText(e.target.value.slice(0, 500_000))} data-testid="bib-input" />
        <div className="flex flex-wrap items-end gap-x-5 gap-y-1">
          {box(s(ui, "blank"), blank, setBlank, "bib-blank")}
          {box(s(ui, "dedupe"), dedupe, setDedupe, "bib-dedupe")}
          {box(s(ui, "articles"), articles, setArticles, "bib-articles")}
          <div>
            <label htmlFor={ids.num} className="block text-sm font-semibold">
              {ui.numberingLabel}
            </label>
            <select id={ids.num} className="input mt-1" value={numbering} onChange={(e) => setNumbering(e.target.value as typeof numbering)} data-testid="bib-numbering">
              {(["none", "numbers", "brackets"] as const).map((n) => (
                <option key={n} value={n}>
                  {opts[n]}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={ids.out} className="text-sm font-semibold">
            {ui.output}
          </label>
          <span className="text-muted text-sm" role="status" data-testid="bib-count">
            {plural(locale, r.entries.length, sub(ui, "entries") as never)}
            {r.removed > 0 && ` · ${plural(locale, r.removed, sub(ui, "removed") as never)}`}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <CopyButton text={out} />
            <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={() => download(out + "\n", "bibliography.txt", "text/plain;charset=utf-8")} disabled={!out} data-testid="bib-download">
              <Download size={16} aria-hidden="true" /> {ui.download}
            </button>
          </div>
        </div>
        <textarea id={ids.out} readOnly className="input min-h-48 w-full py-2 text-sm" value={out} data-testid="bib-output" />
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* ---------- T445 meeting agenda ---------- */

const MAX_ITEMS = 40;

export function MeetingAgendaTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const f = sub(ui, "fields");
  const [meta, setMeta] = useState({ title: s(ui, "sampleTitle"), date: "", start: "09:30", location: "", attendees: "", goal: "" });
  const [notes, setNotes] = useState(true);
  const items = useRows(
    [
      { topic: s(ui, "sample1"), owner: "", minutes: "5" },
      { topic: s(ui, "sample2"), owner: "", minutes: "20" },
      { topic: s(ui, "sample3"), owner: "", minutes: "10" },
    ],
    MAX_ITEMS,
  );
  const download = useDownload();
  const touch = () => recordRecent(slug);
  const parsed = items.rows.map((r) => ({ topic: r.topic, owner: r.owner, minutes: parseNumber(r.minutes, locale) }));
  const bad = parsed.map((p) => !(Number.isInteger(p.minutes) && p.minutes >= 0 && p.minutes <= 600));
  const sched = !bad.some(Boolean) ? scheduleAgenda(meta.start, parsed) : null;
  const md = sched
    ? agendaMarkdown(
        { ...meta, labels: { date: f.date!, location: f.location!, attendees: f.attendees!, goal: f.goal!, total: s(ui, "total"), minutes: s(ui, "min"), notes: s(ui, "notesLabel") } },
        sched,
        notes,
      )
    : "";
  const setM = (k: keyof typeof meta) => (v: string) => (touch(), setMeta((m) => ({ ...m, [k]: v })));

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <Field label={f.title!} value={meta.title} onChange={setM("title")} testId="ag-title" className="sm:col-span-2" />
        <Field label={f.date!} value={meta.date} onChange={setM("date")} testId="ag-date" type="date" />
        <Field label={f.start!} value={meta.start} onChange={setM("start")} testId="ag-start" type="time" />
        <Field label={f.location!} value={meta.location} onChange={setM("location")} testId="ag-location" />
        <Field label={f.attendees!} value={meta.attendees} onChange={setM("attendees")} testId="ag-attendees" />
        <Field label={f.goal!} value={meta.goal} onChange={setM("goal")} testId="ag-goal" className="sm:col-span-2" />
      </div>
      <div className="card space-y-3 p-4 sm:p-5">
        <h2 className="text-sm font-semibold">{ui.items}</h2>
        {items.rows.map((r, i) => (
          <div key={r.key} className="grid grid-cols-[1fr_5rem] gap-2 sm:grid-cols-[1fr_10rem_5rem_auto]">
            <input className="input" value={r.topic} aria-label={format(s(ui, "topicOf"), { n: i + 1 })} onChange={(e) => (touch(), items.update(r.key, { topic: e.target.value.slice(0, 200) }))} data-testid={`ag-topic-${i}`} />
            <input className="input order-3 sm:order-none" value={r.owner} placeholder={f.owner} aria-label={format(s(ui, "ownerOf"), { n: i + 1 })} onChange={(e) => (touch(), items.update(r.key, { owner: e.target.value.slice(0, 80) }))} data-testid={`ag-owner-${i}`} />
            <input className="input font-mono" inputMode="numeric" value={r.minutes} aria-label={format(s(ui, "minutesOf"), { n: i + 1 })} aria-invalid={bad[i]} onChange={(e) => (touch(), items.update(r.key, { minutes: e.target.value.slice(0, 4) }))} data-testid={`ag-min-${i}`} />
            <div className="order-4 flex gap-1 sm:order-none">
              <button type="button" className="btn btn-ghost min-h-11 px-2" disabled={i === 0} onClick={() => (touch(), items.move(i, -1))} aria-label={format(s(ui, "moveUp"), { n: i + 1 })}>
                <ArrowUp size={16} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-ghost min-h-11 px-2" disabled={i === items.rows.length - 1} onClick={() => (touch(), items.move(i, 1))} aria-label={format(s(ui, "moveDown"), { n: i + 1 })}>
                <ArrowDown size={16} aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-ghost min-h-11 px-2" disabled={items.rows.length <= 1} onClick={() => (touch(), items.remove(r.key))} aria-label={format(s(ui, "remove"), { n: i + 1 })}>
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        ))}
        {bad.some(Boolean) && <p className="text-danger text-sm">{ui.badMinutes}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={items.rows.length >= MAX_ITEMS} onClick={() => (touch(), items.add({ topic: "", owner: "", minutes: "10" }))} data-testid="ag-add">
            <Plus size={16} aria-hidden="true" /> {ui.add}
          </button>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={notes} onChange={(e) => setNotes(e.target.checked)} data-testid="ag-notes" />
            {ui.withNotes}
          </label>
        </div>
      </div>
      {sched && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="font-semibold" data-testid="ag-total">
            {format(s(ui, "summary"), { total: sched.total, start: sched.items[0]?.start ?? meta.start, end: sched.end })}
          </p>
          <ol className="divide-border divide-y text-sm" data-testid="ag-schedule">
            {sched.items.map((it, i) => (
              <li key={i} className="flex gap-3 py-1.5">
                <span className="font-mono whitespace-nowrap">
                  {it.start}–{it.end}
                </span>
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {it.topic || "—"}
                  {it.owner && <span className="text-muted"> · {it.owner}</span>}
                </span>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">Markdown</span>
            <span className="ml-auto flex items-center gap-1">
              <CopyButton text={md} />
              <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={() => download(md, "agenda.md", "text/markdown;charset=utf-8")} data-testid="ag-download">
                <Download size={16} aria-hidden="true" /> {ui.download}
              </button>
            </span>
          </div>
          <pre className="bg-surface-2 rounded-lg p-3 font-mono text-xs whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="ag-markdown">
            {md}
          </pre>
        </div>
      )}
    </div>
  );
}

/* ---------- T446 decision matrix ---------- */

const MAX_DIM = 10;

export function DecisionMatrixTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [criteria, setCriteria] = useState([
    { name: s(ui, "c1"), weight: "3" },
    { name: s(ui, "c2"), weight: "2" },
    { name: s(ui, "c3"), weight: "1" },
  ]);
  const [options, setOptions] = useState([s(ui, "o1"), s(ui, "o2"), s(ui, "o3")]);
  const [scores, setScores] = useState<string[][]>([
    ["8", "6", "9"],
    ["9", "9", "2"],
    ["5", "5", "5"],
  ]);
  const [max, setMax] = useState(10);
  const download = useDownload();
  const maxId = useId();
  const touch = () => recordRecent(slug);
  const w = criteria.map((c) => parseNumber(c.weight, locale));
  const sc = scores.map((row) => row.map((x) => parseNumber(x, locale)));
  const badW = w.map((x) => !(x >= 0 && x <= 100));
  const badS = sc.map((row) => row.map((x) => !(x >= 0 && x <= max)));
  const ok = !badW.some(Boolean) && !badS.flat().some(Boolean) && w.some((x) => x > 0);
  const r = ok ? decisionMatrix(w, sc, max) : null;
  const n = (x: number) => formatNumber(Math.round(x * 10) / 10, locale);

  const addCriterion = () => {
    touch();
    setCriteria((c) => [...c, { name: format(s(ui, "criterion"), { n: c.length + 1 }), weight: "1" }]);
    setScores((rows) => rows.map((row) => [...row, "5"]));
  };
  const removeCriterion = (j: number) => {
    touch();
    setCriteria((c) => c.filter((_, k) => k !== j));
    setScores((rows) => rows.map((row) => row.filter((_, k) => k !== j)));
  };
  const addOption = () => {
    touch();
    setOptions((o) => [...o, format(s(ui, "option"), { n: o.length + 1 })]);
    setScores((rows) => [...rows, criteria.map(() => "5")]);
  };
  const removeOption = (i: number) => {
    touch();
    setOptions((o) => o.filter((_, k) => k !== i));
    setScores((rows) => rows.filter((_, k) => k !== i));
  };
  const csv = r
    ? [["", ...criteria.map((c) => c.name), s(ui, "total"), "%", s(ui, "rank")], [s(ui, "weight"), ...criteria.map((c) => c.weight), "", "", ""], ...options.map((o, i) => [o, ...scores[i]!, n(r.totals[i]!), n(r.percent[i]!), String(r.rank[i])])]
        .map((row) => row.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
        .join("\n") + "\n"
    : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={maxId} className="block text-sm font-semibold">
              {ui.scale}
            </label>
            <select id={maxId} className="input mt-1" value={max} onChange={(e) => (touch(), setMax(Number(e.target.value)))} data-testid="dm-max">
              {[5, 10, 100].map((m) => (
                <option key={m} value={m}>
                  {format(s(ui, "scaleOption"), { max: m })}
                </option>
              ))}
            </select>
          </div>
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={criteria.length >= MAX_DIM} onClick={addCriterion} data-testid="dm-add-criterion">
            <Plus size={16} aria-hidden="true" /> {ui.addCriterion}
          </button>
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={options.length >= MAX_DIM} onClick={addOption} data-testid="dm-add-option">
            <Plus size={16} aria-hidden="true" /> {ui.addOption}
          </button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-[var(--color-border)]" tabIndex={0} role="region" aria-label={s(ui, "tableLabel")}>
          <table className="w-full min-w-[32rem] text-sm" data-testid="dm-table">
            <thead>
              <tr className="bg-surface-2">
                <th scope="col" className="p-2 text-left font-semibold">
                  {ui.optionHeader}
                </th>
                {criteria.map((c, j) => (
                  <th key={j} scope="col" className="p-2 align-bottom font-normal">
                    <div className="flex items-center gap-1">
                      <input className="input min-h-9 w-full min-w-24 text-sm font-semibold" value={c.name} aria-label={format(s(ui, "criterionName"), { n: j + 1 })} onChange={(e) => (touch(), setCriteria((cs) => cs.map((x, k) => (k === j ? { ...x, name: e.target.value.slice(0, 60) } : x))))} data-testid={`dm-crit-${j}`} />
                      <button type="button" className="btn btn-ghost min-h-9 px-1.5" disabled={criteria.length <= 1} onClick={() => removeCriterion(j)} aria-label={format(s(ui, "removeCriterion"), { name: c.name })}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                    <label className="text-muted mt-1 flex items-center gap-1 text-xs">
                      {ui.weight}
                      <input className="input min-h-8 w-16 font-mono text-xs" inputMode="decimal" value={c.weight} aria-invalid={badW[j]} onChange={(e) => (touch(), setCriteria((cs) => cs.map((x, k) => (k === j ? { ...x, weight: e.target.value.slice(0, 6) } : x))))} data-testid={`dm-weight-${j}`} />
                    </label>
                  </th>
                ))}
                <th scope="col" className="p-2 text-right font-semibold">
                  {ui.total}
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {options.map((o, i) => (
                <tr key={i} className={r && r.rank[i] === 1 ? "bg-[var(--color-success)]/10" : ""}>
                  <th scope="row" className="p-2 text-left font-normal">
                    <div className="flex items-center gap-1">
                      <input className="input min-h-9 w-full min-w-32 text-sm" value={o} aria-label={format(s(ui, "optionName"), { n: i + 1 })} onChange={(e) => (touch(), setOptions((os) => os.map((x, k) => (k === i ? e.target.value.slice(0, 60) : x))))} data-testid={`dm-opt-${i}`} />
                      <button type="button" className="btn btn-ghost min-h-9 px-1.5" disabled={options.length <= 1} onClick={() => removeOption(i)} aria-label={format(s(ui, "removeOption"), { name: o })}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </th>
                  {criteria.map((c, j) => (
                    <td key={j} className="p-2">
                      <input
                        className="input min-h-9 w-16 font-mono"
                        inputMode="decimal"
                        value={scores[i]?.[j] ?? ""}
                        aria-label={format(s(ui, "scoreOf"), { option: o, criterion: c.name })}
                        aria-invalid={badS[i]?.[j]}
                        onChange={(e) => (touch(), setScores((rows) => rows.map((row, k) => (k === i ? row.map((x, m) => (m === j ? e.target.value.slice(0, 6) : x)) : row))))}
                        data-testid={`dm-score-${i}-${j}`}
                      />
                    </td>
                  ))}
                  <td className="p-2 text-right font-mono font-semibold whitespace-nowrap" data-testid={`dm-total-${i}`}>
                    {r ? n(r.totals[i]!) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!ok && <p className="text-danger text-sm">{format(s(ui, "invalid"), { max })}</p>}
      </div>
      {r && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <ol className="space-y-2" data-testid="dm-ranking">
            {options
              .map((o, i) => ({ o, i }))
              .sort((a, b) => r.rank[a.i]! - r.rank[b.i]! || a.i - b.i)
              .map(({ o, i }) => (
                <li key={i} className="flex flex-wrap items-center gap-3">
                  <span className="w-8 font-mono font-semibold">{r.rank[i]}.</span>
                  <span className="min-w-32 flex-1 font-semibold">{o}</span>
                  <span className="bg-surface-2 h-2 w-40 overflow-hidden rounded" aria-hidden="true">
                    <span className="block h-full bg-[var(--color-accent)]" style={{ width: `${r.percent[i]}%` }} />
                  </span>
                  <span className="w-28 text-right font-mono text-sm">
                    {n(r.totals[i]!)} · {n(r.percent[i]!)}%
                  </span>
                </li>
              ))}
          </ol>
          <p className="text-muted text-xs">{format(s(ui, "note"), { weights: criteria.map((c, j) => `${c.name} ${Math.round(r.weightShare[j]!)}%`).join(", ") })}</p>
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => download("﻿" + csv, "decision-matrix.csv", "text/csv;charset=utf-8")} data-testid="dm-download">
            <Download size={16} aria-hidden="true" /> {ui.download}
          </button>
        </div>
      )}
    </div>
  );
}
