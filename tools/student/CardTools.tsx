"use client";

/** Flashcard editor, flashcard quiz and multiple-choice quiz builder. Everything stays in this tab. */
import { ArrowDown, ArrowUp, Check, CircleAlert, CircleCheck, CircleX, Download, FileUp, GraduationCap, Plus, RotateCcw, Shuffle, Trash2, Undo2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { handOffFiles, takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import {
  answer,
  checkTyped,
  MAX_CARDS,
  MAX_FIELD,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  optionLetter,
  parseAiken,
  parseDeck,
  parseQuizJson,
  quizMarkdown,
  scoreQuiz,
  serializeDeck,
  shuffle,
  startSession,
  toAiken,
  validateQuiz,
  type Card,
  type DeckFormat,
  type Question,
  type Separator,
  type Session,
} from "./cards";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function random(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0]! / 2 ** 32;
}

function save(content: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const FORMAT_INFO: Record<DeckFormat, { ext: string; type: string }> = {
  tsv: { ext: ".txt", type: "text/tab-separated-values" },
  csv: { ext: ".csv", type: "text/csv" },
  json: { ext: ".json", type: "application/json" },
  md: { ext: ".md", type: "text/markdown" },
};

/** A text area with a visible label. */
function Area({ label, value, onChange, testId, rows = 2, max = MAX_FIELD, className = "", placeholder }: { label: string; value: string; onChange: (v: string) => void; testId?: string; rows?: number; max?: number; className?: string; placeholder?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <textarea id={id} rows={rows} className="input mt-1 w-full resize-y" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
    </div>
  );
}

function TextField({ label, value, onChange, testId, className = "" }: { label: string; value: string; onChange: (v: string) => void; testId: string; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value.slice(0, 120))} data-testid={testId} />
    </div>
  );
}

/** Paste box plus a file button, for importing decks or quizzes. */
function ImportBox({ ui, onText, accept, testId, extra }: { ui: Ui; onText: (text: string, replace: boolean) => void; accept: string; testId: string; extra?: React.ReactNode }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  async function openFile(f: File | undefined) {
    if (!f) return;
    setError(null);
    if (f.size > MAX_IMPORT_BYTES) return setError(ui.fileTooBig!);
    setText((await f.text()).slice(0, MAX_IMPORT_BYTES));
  }
  return (
    <details className="card p-3 sm:p-4" data-testid={`${testId}-box`}>
      <summary className="cursor-pointer text-sm font-semibold">{ui.importTitle}</summary>
      <div className="mt-3 space-y-3">
        <Area label={ui.pasteLabel!} value={text} onChange={setText} rows={5} max={MAX_IMPORT_BYTES} testId={`${testId}-text`} placeholder={ui.pastePlaceholder} />
        {extra}
        <div className="flex flex-wrap gap-2">
          <input ref={file} type="file" accept={accept} className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void openFile(e.target.files?.[0])} data-testid={`${testId}-file`} />
          <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => file.current?.click()}>
            <FileUp size={16} aria-hidden="true" /> {ui.openFile}
          </button>
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={!text.trim()} onClick={() => onText(text, false)} data-testid={`${testId}-add`}>
            <Plus size={16} aria-hidden="true" /> {ui.importAdd}
          </button>
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={!text.trim()} onClick={() => onText(text, true)} data-testid={`${testId}-replace`}>
            {ui.importReplace}
          </button>
        </div>
        {error && (
          <p role="alert" className="text-danger text-sm">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

function RowButtons({ ui, i, count, onMove, onRemove, min = 1 }: { ui: Ui; i: number; count: number; onMove: (by: number) => void; onRemove: () => void; min?: number }) {
  return (
    <div className="flex gap-1">
      <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={i === 0} onClick={() => onMove(-1)} aria-label={format(ui.moveUp!, { n: i + 1 })}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={i === count - 1} onClick={() => onMove(1)} aria-label={format(ui.moveDown!, { n: i + 1 })}>
        <ArrowDown size={16} aria-hidden="true" />
      </button>
      <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={count <= min} onClick={onRemove} aria-label={format(ui.remove!, { n: i + 1 })}>
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function moved<T>(list: T[], i: number, by: number): T[] {
  const out = [...list];
  const [x] = out.splice(i, 1);
  out.splice(i + by, 0, x!);
  return out;
}

type Keyed<T> = T & { key: number };
let keySeq = 0;
const keyed = <T extends object>(x: T): Keyed<T> => ({ ...x, key: ++keySeq });

/* ---------- T433 flashcard editor ---------- */

const PAGE = 100;

export function FlashcardEditorTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [cards, setCards] = useState<Keyed<Card>[]>(() => [keyed({ front: "", back: "" })]);
  const [sep, setSep] = useState<"auto" | Separator>("auto");
  const [note, setNote] = useState<string | null>(null);
  const [fmt, setFmt] = useState<DeckFormat>("tsv");
  const [shown, setShown] = useState(PAGE);
  const touch = () => recordRecent(slug);

  const complete = cards.filter((c) => c.front.trim() && c.back.trim()).map(({ front, back }) => ({ front: front.trim(), back: back.trim() }));
  const output = complete.length ? serializeDeck(complete, fmt, title.trim()) : "";
  const baseName = sanitizeFileName(`${title.trim() || ui.defaultName}${FORMAT_INFO[fmt].ext}`, FORMAT_INFO[fmt].ext, ui.defaultName!);

  function importText(text: string, replace: boolean) {
    touch();
    const r = parseDeck(text, sep === "auto" ? undefined : sep);
    const existing = replace ? [] : cards.filter((c) => c.front.trim() || c.back.trim());
    const room = MAX_CARDS - existing.length;
    const added = r.cards.slice(0, Math.max(0, room)).map(keyed);
    setCards(existing.length + added.length ? [...existing, ...added] : [keyed({ front: "", back: "" })]);
    setNote(format(ui.imported!, { n: added.length, skipped: r.skipped + Math.max(0, r.cards.length - added.length) + r.truncated }));
  }
  const update = (key: number, patch: Partial<Card>) => (touch(), setCards((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c))));

  function study() {
    const json = serializeDeck(complete, "json", title.trim());
    handOffFiles("flashcard-quiz", [new File([json], baseName.replace(/\.[^.]+$/, ".json"), { type: "application/json" })]);
    router.push(`/${locale}/tools/flashcard-quiz/`);
  }

  return (
    <div className="space-y-4">
      <div className="card p-3 sm:p-4">
        <TextField label={ui.title!} value={title} onChange={(v) => (touch(), setTitle(v))} testId="fc-title" />
      </div>
      <ImportBox
        ui={ui}
        onText={importText}
        accept=".txt,.tsv,.csv,.json,text/plain,text/csv,application/json"
        testId="fc-import"
        extra={
          <label className="flex flex-wrap items-center gap-2 text-sm">
            {ui.separator}
            <select className="input w-auto" value={sep} onChange={(e) => setSep(e.target.value as typeof sep)} data-testid="fc-sep">
              {(["auto", "tab", "comma", "semicolon"] as const).map((s) => (
                <option key={s} value={s}>
                  {ui[`sep_${s}`]}
                </option>
              ))}
            </select>
          </label>
        }
      />
      {note && (
        <p role="status" className="text-sm" data-testid="fc-note">
          {note}
        </p>
      )}
      <div className="card space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold" data-testid="fc-count">
            {format(ui.cardCount!, { n: complete.length })}
          </h2>
          <button type="button" className="btn btn-ghost ml-auto min-h-9 px-3 text-sm" disabled={!complete.length} onClick={() => (touch(), setCards((cs) => cs.map((c) => ({ ...c, front: c.back, back: c.front }))))} data-testid="fc-swap">
            <ArrowDown size={16} className="rotate-90" aria-hidden="true" /> {ui.swapAll}
          </button>
        </div>
        <ol className="space-y-3">
          {cards.slice(0, shown).map((c, i) => (
            <li key={c.key} className="grid gap-2 rounded-lg border border-[var(--color-border)] p-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <Area label={format(ui.frontOf!, { n: i + 1 })} value={c.front} onChange={(v) => update(c.key, { front: v })} testId={`fc-front-${i}`} />
              <Area label={format(ui.backOf!, { n: i + 1 })} value={c.back} onChange={(v) => update(c.key, { back: v })} testId={`fc-back-${i}`} />
              <RowButtons ui={ui} i={i} count={cards.length} onMove={(by) => (touch(), setCards((cs) => moved(cs, i, by)))} onRemove={() => (touch(), setCards((cs) => cs.filter((x) => x.key !== c.key)))} />
            </li>
          ))}
        </ol>
        {cards.length > shown && (
          <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => setShown(cards.length)}>
            {format(ui.showAll!, { n: cards.length })}
          </button>
        )}
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={cards.length >= MAX_CARDS} onClick={() => (touch(), setCards((cs) => [...cs, keyed({ front: "", back: "" })]), setShown((s) => Math.max(s, cards.length + 1)))} data-testid="fc-add">
          <Plus size={16} aria-hidden="true" /> {ui.addCard}
        </button>
      </div>
      <div className="card space-y-3 p-3 sm:p-4">
        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {ui.exportAs}
          <select className="input w-auto font-normal" value={fmt} onChange={(e) => setFmt(e.target.value as DeckFormat)} data-testid="fc-format">
            {(["tsv", "csv", "json", "md"] as const).map((f) => (
              <option key={f} value={f}>
                {ui[`fmt_${f}`]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary min-h-11 px-4" disabled={!output} onClick={() => save(output, baseName, FORMAT_INFO[fmt].type)} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
          <CopyButton text={output} />
          <button type="button" className="btn btn-secondary min-h-11 px-4" disabled={!complete.length} onClick={study} data-testid="fc-study">
            <GraduationCap size={18} aria-hidden="true" /> {ui.study}
          </button>
        </div>
        <p className="text-muted text-xs">{ui.notSaved}</p>
      </div>
    </div>
  );
}

/* ---------- T434 flashcard quiz ---------- */

type Direction = "front" | "back" | "mixed";
type Mode = "flip" | "type";

interface Run {
  /** Prompt/answer pairs for this run (direction applied). */
  items: Card[];
  session: Session;
  revealed: boolean;
  typed: string;
  verdict: "exact" | "close" | "wrong" | null;
}

export function FlashcardQuizTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [deck, setDeck] = useState<{ name: string; cards: Card[] } | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [direction, setDirection] = useState<Direction>("front");
  const [mode, setMode] = useState<Mode>("flip");
  const [mix, setMix] = useState(true);
  const [run, setRun] = useState<Run | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const answerRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    (raw: string, name: string) => {
      const r = parseDeck(raw);
      setRun(null);
      if (!r.cards.length) {
        setDeck(null);
        return setError(ui.noCards!);
      }
      setError(null);
      setDeck({ name, cards: r.cards });
      recordRecent(slug);
    },
    [slug, ui.noCards],
  );
  const loadFile = useCallback(
    async (f: File) => {
      if (f.size > MAX_IMPORT_BYTES) return setError(ui.fileTooBig!);
      load(await f.text(), f.name.replace(/\.[^.]+$/, ""));
    },
    [load, ui.fileTooBig],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void loadFile(handed));
  }, [slug, loadFile]);

  /** Starts a run; `directed` cards (a retry of missed ones) already face the way they were shown. */
  function begin(cards: Card[], directed = false) {
    const items = directed ? cards : cards.map((c) => (direction === "back" || (direction === "mixed" && random() < 0.5) ? { front: c.back, back: c.front } : c));
    const order = Array.from({ length: items.length }, (_, i) => i);
    setRun({ items, session: startSession(items.length, mix ? shuffle(order, random) : order), revealed: false, typed: "", verdict: null });
    queueMicrotask(() => answerRef.current?.focus());
  }
  function respond(known: boolean) {
    setRun((r) => (r ? { ...r, session: answer(r.session, known), revealed: false, typed: "", verdict: null } : r));
    queueMicrotask(() => answerRef.current?.focus());
  }

  const current = run && run.session.queue.length ? run.items[run.session.queue[0]!]! : null;
  const finished = run && !current;
  const missedCards = run ? run.session.missed.map((i) => run.items[i]!) : [];

  if (!deck)
    return (
      <div className="space-y-4">
        <div className="card space-y-3 p-3 sm:p-4">
          <Area label={ui.pasteDeck!} value={text} onChange={setText} rows={6} max={MAX_IMPORT_BYTES} testId="fq-text" placeholder={ui.pastePlaceholder} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-11 px-4" disabled={!text.trim()} onClick={() => load(text, ui.pastedDeck!)} data-testid="fq-load">
              {ui.loadDeck}
            </button>
            <input ref={fileRef} type="file" accept=".txt,.tsv,.csv,.json,text/plain,text/csv,application/json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => e.target.files?.[0] && void loadFile(e.target.files[0])} data-testid="fq-file" />
            <button type="button" className="btn btn-ghost min-h-11 px-4" onClick={() => fileRef.current?.click()}>
              <FileUp size={18} aria-hidden="true" /> {ui.openFile}
            </button>
            <button type="button" className="btn btn-ghost min-h-11 px-4" onClick={() => load(ui.sampleDeck!, ui.sampleName!)} data-testid="fq-sample">
              {ui.trySample}
            </button>
          </div>
          <p className="text-muted text-xs">{ui.formatsHint}</p>
          {error && (
            <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="fq-error">
              <CircleAlert size={16} aria-hidden="true" /> {error}
            </p>
          )}
        </div>
      </div>
    );

  return (
    <div className="space-y-4">
      {!run && (
        <div className="card space-y-4 p-3 sm:p-4">
          <p className="text-sm font-semibold" data-testid="fq-deck">
            {format(ui.deckLoaded!, { name: deck.name, n: deck.cards.length })}
          </p>
          <fieldset>
            <legend className="text-sm font-semibold">{ui.direction}</legend>
            <div className="mt-1 flex flex-wrap gap-x-4">
              {(["front", "back", "mixed"] as const).map((d) => (
                <label key={d} className="flex min-h-10 items-center gap-2 text-sm">
                  <input type="radio" name="fq-direction" checked={direction === d} onChange={() => setDirection(d)} data-testid={`fq-dir-${d}`} />
                  {ui[`dir_${d}`]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-semibold">{ui.mode}</legend>
            <div className="mt-1 flex flex-wrap gap-x-4">
              {(["flip", "type"] as const).map((m) => (
                <label key={m} className="flex min-h-10 items-center gap-2 text-sm">
                  <input type="radio" name="fq-mode" checked={mode === m} onChange={() => setMode(m)} data-testid={`fq-mode-${m}`} />
                  {ui[`mode_${m}`]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={mix} onChange={(e) => setMix(e.target.checked)} data-testid="fq-shuffle" />
            {ui.shuffle}
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => begin(deck.cards)} data-testid="fq-start">
              {ui.start}
            </button>
            <button type="button" className="btn btn-ghost min-h-11 px-4" onClick={() => setDeck(null)}>
              <Undo2 size={18} aria-hidden="true" /> {ui.otherDeck}
            </button>
          </div>
        </div>
      )}
      {run && current && (
        <div className="card space-y-4 p-4 sm:p-6">
          <p className="text-muted text-sm" data-testid="fq-progress" aria-live="polite">
            {format(ui.progress!, { left: run.session.queue.length, known: run.session.firstTry.length, total: run.items.length })}
          </p>
          <div className="flex min-h-40 items-center justify-center rounded-xl border border-[var(--color-border)] p-4 text-center">
            <p className="text-xl font-semibold break-words whitespace-pre-wrap sm:text-2xl" data-testid="fq-prompt">
              {current.front}
            </p>
          </div>
          {mode === "flip" ? (
            run.revealed ? (
              <>
                <p className="text-center text-lg break-words whitespace-pre-wrap" data-testid="fq-answer" role="status">
                  {current.back}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="btn btn-secondary min-h-12" onClick={() => respond(false)} data-testid="fq-again">
                    <RotateCcw size={18} aria-hidden="true" /> {ui.again}
                  </button>
                  <button type="button" className="btn btn-primary min-h-12" onClick={() => respond(true)} data-testid="fq-known">
                    <Check size={18} aria-hidden="true" /> {ui.knewIt}
                  </button>
                </div>
              </>
            ) : (
              <button type="button" className="btn btn-primary min-h-12 w-full" onClick={() => setRun({ ...run, revealed: true })} data-testid="fq-reveal">
                {ui.showAnswer}
              </button>
            )
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (run.verdict) respond(run.verdict !== "wrong");
                else setRun({ ...run, verdict: checkTyped(run.typed, current.back, locale) });
              }}
            >
              <label className="block text-sm font-semibold" htmlFor="fq-typed">
                {ui.yourAnswer}
              </label>
              <input id="fq-typed" ref={answerRef} className="input w-full" value={run.typed} readOnly={!!run.verdict} autoComplete="off" onChange={(e) => setRun({ ...run, typed: e.target.value.slice(0, MAX_FIELD) })} data-testid="fq-typed" />
              {run.verdict && (
                <p role="status" className={`flex items-start gap-2 text-sm ${run.verdict === "wrong" ? "text-danger" : "text-success"}`} data-testid="fq-verdict">
                  {run.verdict === "wrong" ? <CircleX size={18} aria-hidden="true" /> : <CircleCheck size={18} aria-hidden="true" />}
                  <span>
                    {ui[`verdict_${run.verdict}`]} <span className="text-[var(--color-text)]">{format(ui.correctWas!, { answer: current.back })}</span>
                  </span>
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn btn-primary min-h-11 px-4" data-testid="fq-check">
                  {run.verdict ? ui.next : ui.check}
                </button>
                {run.verdict === "wrong" && (
                  <button type="button" className="btn btn-ghost min-h-11 px-4" onClick={() => respond(true)} data-testid="fq-override">
                    {ui.iWasRight}
                  </button>
                )}
              </div>
            </form>
          )}
          <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => setRun(null)}>
            {ui.stop}
          </button>
        </div>
      )}
      {finished && (
        <div className="card space-y-3 p-4 sm:p-5">
          <p className="text-lg font-semibold" role="status" data-testid="fq-result">
            {format(ui.result!, { known: run.session.firstTry.length, total: run.items.length })}
          </p>
          {missedCards.length > 0 && (
            <>
              <h2 className="text-sm font-semibold">{format(ui.missedTitle!, { n: missedCards.length })}</h2>
              <ul className="space-y-1 text-sm" data-testid="fq-missed">
                {missedCards.slice(0, 100).map((c, i) => (
                  <li key={i}>
                    <span className="font-semibold">{c.front}</span> — {c.back}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {missedCards.length > 0 && (
              <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => begin(missedCards, true)} data-testid="fq-retry">
                <Shuffle size={18} aria-hidden="true" /> {ui.studyMissed}
              </button>
            )}
            <button type="button" className="btn btn-secondary min-h-11 px-4" onClick={() => setRun(null)} data-testid="fq-restart">
              <RotateCcw size={18} aria-hidden="true" /> {ui.restart}
            </button>
            {missedCards.length > 0 && (
              <button type="button" className="btn btn-ghost min-h-11 px-4" onClick={() => save(serializeDeck(missedCards, "tsv"), `${sanitizeFileName(deck.name, "", "deck")}-missed.txt`, "text/tab-separated-values")} data-testid="download-link">
                <Download size={18} aria-hidden="true" /> {ui.downloadMissed}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- T435 multiple-choice quiz builder ---------- */

type KQuestion = Keyed<Question>;
const blankQuestion = (): KQuestion => keyed({ text: "", options: ["", "", "", ""], correct: [0] });

export function QuizBuilderTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const [title, setTitle] = useState("");
  const [qs, setQs] = useState<KQuestion[]>(() => [blankQuestion()]);
  const [note, setNote] = useState<string | null>(null);
  const [view, setView] = useState<"edit" | "take">("edit");
  const [order, setOrder] = useState<number[]>([]);
  const [chosen, setChosen] = useState<number[][]>([]);
  const [checked, setChecked] = useState(false);
  const touch = () => recordRecent(slug);

  const issues = validateQuiz(qs);
  const issueOf = (i: number) => issues.filter((x) => x.question === i);
  const valid = qs.filter((_, i) => !issueOf(i).length).map(({ text, options, correct }) => ({ text: text.trim(), options: options.map((o) => o.trim()), correct }));
  const name = sanitizeFileName(title.trim() || ui.defaultName!, "", ui.defaultName!);

  const setQ = (key: number, f: (q: KQuestion) => KQuestion) => (touch(), setQs((list) => list.map((q) => (q.key === key ? f(q) : q))));

  function importText(text: string, replace: boolean) {
    touch();
    const json = /^\s*[[{]/.test(text) ? parseQuizJson(text) : null;
    const r = json ? { questions: json, skipped: 0 } : parseAiken(text);
    const existing = replace ? [] : qs.filter((q) => q.text.trim() || q.options.some((o) => o.trim()));
    const added = r.questions.slice(0, Math.max(0, MAX_QUESTIONS - existing.length)).map(keyed);
    setQs(existing.length + added.length ? [...existing, ...added] : [blankQuestion()]);
    setNote(format(ui.imported!, { n: added.length, skipped: r.skipped + r.questions.length - added.length }));
  }

  function take() {
    setOrder(Array.from({ length: valid.length }, (_, i) => i));
    setChosen(valid.map(() => []));
    setChecked(false);
    setView("take");
  }
  const score = checked ? scoreQuiz(order.map((i) => valid[i]!), chosen) : null;
  const aiken = toAiken(valid);

  return (
    <div className="space-y-4">
      <div className="flex gap-2" role="group" aria-label={ui.viewLabel}>
        <button type="button" className={`btn min-h-10 px-4 ${view === "edit" ? "btn-primary" : "btn-ghost"}`} aria-pressed={view === "edit"} onClick={() => setView("edit")} data-testid="qb-edit">
          {ui.edit}
        </button>
        <button type="button" className={`btn min-h-10 px-4 ${view === "take" ? "btn-primary" : "btn-ghost"}`} aria-pressed={view === "take"} disabled={!valid.length} onClick={take} data-testid="qb-take">
          {format(ui.take!, { n: valid.length })}
        </button>
      </div>

      {view === "edit" ? (
        <>
          <div className="card p-3 sm:p-4">
            <TextField label={ui.title!} value={title} onChange={(v) => (touch(), setTitle(v))} testId="qb-title" />
          </div>
          <ImportBox ui={ui} onText={importText} accept=".txt,.json,text/plain,application/json" testId="qb-import" />
          {note && (
            <p role="status" className="text-sm" data-testid="qb-note">
              {note}
            </p>
          )}
          <ol className="space-y-3">
            {qs.map((q, i) => {
              const problems = issueOf(i);
              return (
                <li key={q.key} className="card space-y-3 p-3 sm:p-4" data-testid={`qb-q-${i}`}>
                  <div className="flex items-start gap-2">
                    <Area className="flex-1" label={format(ui.questionOf!, { n: i + 1 })} value={q.text} onChange={(v) => setQ(q.key, (x) => ({ ...x, text: v }))} testId={`qb-text-${i}`} />
                    <div className="pt-6">
                      <RowButtons ui={ui} i={i} count={qs.length} onMove={(by) => (touch(), setQs((l) => moved(l, i, by)))} onRemove={() => (touch(), setQs((l) => l.filter((x) => x.key !== q.key)))} />
                    </div>
                  </div>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-semibold">{ui.optionsLegend}</legend>
                    {q.options.map((o, j) => (
                      <div key={j} className="flex items-center gap-2">
                        <label className="flex min-h-10 items-center gap-1 text-xs">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={q.correct.includes(j)}
                            onChange={(e) => setQ(q.key, (x) => ({ ...x, correct: e.target.checked ? [...x.correct, j].sort((a, b) => a - b) : x.correct.filter((c) => c !== j) }))}
                            aria-label={format(ui.markCorrect!, { letter: optionLetter(j), n: i + 1 })}
                            data-testid={`qb-correct-${i}-${j}`}
                          />
                          <span aria-hidden="true" className="w-4 font-mono font-semibold">
                            {optionLetter(j)}
                          </span>
                        </label>
                        <input
                          className="input flex-1"
                          value={o}
                          aria-label={format(ui.optionOf!, { letter: optionLetter(j), n: i + 1 })}
                          onChange={(e) => setQ(q.key, (x) => ({ ...x, options: x.options.map((v, k) => (k === j ? e.target.value.slice(0, MAX_FIELD) : v)) }))}
                          data-testid={`qb-opt-${i}-${j}`}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost min-h-10 px-2"
                          disabled={q.options.length <= 2}
                          onClick={() => setQ(q.key, (x) => ({ ...x, options: x.options.filter((_, k) => k !== j), correct: x.correct.filter((c) => c !== j).map((c) => (c > j ? c - 1 : c)) }))}
                          aria-label={format(ui.removeOption!, { letter: optionLetter(j), n: i + 1 })}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" disabled={q.options.length >= MAX_OPTIONS} onClick={() => setQ(q.key, (x) => ({ ...x, options: [...x.options, ""] }))} data-testid={`qb-addopt-${i}`}>
                      <Plus size={16} aria-hidden="true" /> {ui.addOption}
                    </button>
                  </fieldset>
                  {problems.length > 0 && (q.text.trim() || q.options.some((x) => x.trim())) && (
                    <ul className="text-warning text-xs" data-testid={`qb-issues-${i}`}>
                      {problems.map((p) => (
                        <li key={p.code}>{ui[`issue_${p.code}`]}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={qs.length >= MAX_QUESTIONS} onClick={() => (touch(), setQs((l) => [...l, blankQuestion()]))} data-testid="qb-add">
            <Plus size={16} aria-hidden="true" /> {ui.addQuestion}
          </button>
          <div className="card space-y-3 p-3 sm:p-4">
            <p className="text-sm font-semibold" data-testid="qb-ready">
              {format(ui.ready!, { n: valid.length, total: qs.length })}
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-primary min-h-11 px-4" disabled={!valid.length} onClick={() => save(JSON.stringify({ title: title.trim() || undefined, questions: valid }, null, 2) + "\n", `${name}.json`, "application/json")} data-testid="download-link">
                <Download size={18} aria-hidden="true" /> {ui.downloadJson}
              </button>
              <button type="button" className="btn btn-secondary min-h-11 px-4" disabled={!aiken.text} onClick={() => save(aiken.text, `${name}-aiken.txt`, "text/plain")} data-testid="qb-aiken">
                <Download size={18} aria-hidden="true" /> {ui.downloadAiken}
              </button>
              <button type="button" className="btn btn-secondary min-h-11 px-4" disabled={!valid.length} onClick={() => save(quizMarkdown(valid, title.trim(), ui.answerKey!), `${name}.md`, "text/markdown")} data-testid="qb-md">
                <Download size={18} aria-hidden="true" /> {ui.downloadMd}
              </button>
            </div>
            {aiken.left > 0 && <p className="text-muted text-xs">{format(ui.aikenLeft!, { n: aiken.left })}</p>}
            <p className="text-muted text-xs">{ui.notSaved}</p>
          </div>
        </>
      ) : (
        <div className="space-y-3">
          {title.trim() && <h2 className="text-lg font-semibold">{title.trim()}</h2>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost min-h-10 px-3 text-sm"
              onClick={() => {
                setOrder(shuffle(order, random));
                setChosen(valid.map(() => []));
                setChecked(false);
              }}
              data-testid="qb-shuffle"
            >
              <Shuffle size={16} aria-hidden="true" /> {ui.shuffleQuestions}
            </button>
          </div>
          <ol className="space-y-3">
            {order.map((qi, n) => {
              const q = valid[qi]!;
              const multi = q.correct.length > 1;
              const wrong = score?.wrong.includes(n);
              return (
                <li key={qi} className="card p-3 sm:p-4" data-testid={`qb-take-${n}`}>
                  <fieldset>
                    <legend className="font-semibold">
                      {n + 1}. {q.text}
                      {multi && <span className="text-muted ml-2 text-xs font-normal">{ui.chooseAll}</span>}
                    </legend>
                    <div className="mt-2 space-y-1">
                      {q.options.map((o, j) => {
                        const isCorrect = q.correct.includes(j);
                        const picked = chosen[n]?.includes(j) ?? false;
                        return (
                          <label key={j} className={`flex min-h-10 items-center gap-2 rounded-md px-2 text-sm ${checked && isCorrect ? "bg-[var(--color-success-soft,transparent)] font-semibold" : ""}`}>
                            <input
                              type={multi ? "checkbox" : "radio"}
                              name={`qb-take-${n}`}
                              checked={picked}
                              disabled={checked}
                              onChange={(e) => setChosen((c) => c.map((x, k) => (k !== n ? x : multi ? (e.target.checked ? [...x, j] : x.filter((v) => v !== j)) : [j])))}
                              data-testid={`qb-pick-${n}-${j}`}
                            />
                            <span className="font-mono">{optionLetter(j)})</span> {o}
                            {checked && isCorrect && <CircleCheck size={16} className="text-success" aria-label={ui.correctOption} />}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                  {checked && (
                    <p className={`mt-2 text-sm ${wrong ? "text-danger" : "text-success"}`} data-testid={`qb-mark-${n}`}>
                      {wrong ? ui.markWrong : ui.markRight}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="card flex flex-wrap items-center gap-3 p-3 sm:p-4">
            {score ? (
              <>
                <p className="font-semibold" role="status" data-testid="qb-score">
                  {format(ui.score!, { right: score.right, total: order.length, pct: Math.round((100 * score.right) / Math.max(1, order.length)) })}
                </p>
                <button
                  type="button"
                  className="btn btn-secondary min-h-11 px-4"
                  onClick={() => {
                    setChosen(valid.map(() => []));
                    setChecked(false);
                  }}
                  data-testid="qb-retry"
                >
                  <RotateCcw size={18} aria-hidden="true" /> {ui.tryAgain}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary min-h-11 px-4" onClick={() => setChecked(true)} data-testid="qb-check">
                {format(ui.checkAnswers!, { n: chosen.filter((c) => c.length).length, total: order.length })}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
