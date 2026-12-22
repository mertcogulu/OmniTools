"use client";

/** Character, sentence and paragraph counters, reading time, and text extractors. */
import { FileText, X } from "lucide-react";
import { useDeferredValue, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { charStats, countWords, paragraphs, readingSeconds, sentences, smsInfo, splitDuration, summarize, WPM_PRESETS, type Piece, type WpmPreset } from "./counters";
import { extractEmails, extractPhones, extractUrls } from "./extract";
import { readTextFile, TEXT_FILE_LIMIT } from "./read-text-file";

type Tools = Messages["tools"];

/** Textarea with open-file and clear, shared by every tool here. */
function useTextBox(slug: string, maxChars: number, initial = "") {
  const { locale, common } = useI18n();
  const [text, setText] = useState(initial);
  const [notice, setNotice] = useState("");
  const recorded = useRef(false);
  const nf = new Intl.NumberFormat(locale);

  function change(value: string) {
    setText(value.slice(0, maxChars));
    setNotice(value.length > maxChars ? format(common.textTool.truncated, { chars: nf.format(maxChars) }) : "");
    if (!recorded.current && value && value !== initial) {
      recorded.current = true;
      recordRecent(slug);
    }
  }

  async function open(file: File | undefined) {
    if (!file) return;
    const result = await readTextFile(file);
    if (result.ok) change(result.text);
    else setNotice(result.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
  }
  return { text, change, open, notice };
}

function TextBox({ box, label, placeholder, rows = "min-h-56" }: { box: ReturnType<typeof useTextBox>; label: string; placeholder: string; rows?: string }) {
  const { common } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <div className="card p-3 sm:p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
            <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
          </button>
          <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => box.change("")} disabled={!box.text}>
            <X size={16} aria-hidden="true" /> {common.textTool.clear}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,.csv,.tsv,.html,.htm,.xml,.json,.srt,.vcf,.eml,.log,text/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="text-file-input"
          onChange={(e) => {
            void box.open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <textarea id={id} className={`input ${rows} w-full resize-y py-3 font-[inherit] leading-relaxed`} value={box.text} onChange={(e) => box.change(e.target.value)} placeholder={placeholder} spellCheck={false} data-testid="text-input" />
      {box.notice && (
        <p role="status" className="text-muted mt-2 text-sm">
          {box.notice}
        </p>
      )}
    </div>
  );
}

function Stats({ label, cells }: { label: string; cells: [string, string, string][] }) {
  return (
    <section aria-label={label} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {cells.map(([key, l, value]) => (
        <div key={key} className="card px-3 py-2.5" data-testid={`stat-${key}`}>
          <p className="text-muted text-xs">{l}</p>
          <p className="text-xl font-bold tabular-nums">{value}</p>
        </div>
      ))}
    </section>
  );
}

function NumberField({ label, value, onChange, testId, min = 1, max = 100000 }: { label: string; value: number | ""; onChange: (v: number | "") => void; testId: string; min?: number; max?: number }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        className="input mt-1 w-28"
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "" ? "" : Math.min(max, Math.max(min, Math.round(Number(v)))));
        }}
        data-testid={testId}
      />
    </div>
  );
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

/* ---------------------------- Character counter ---------------------------- */

const LIMITS = [60, 100, 160, 280, 500, 2200] as const;

export function CharacterCounterTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["character-counter"]).ui;
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const text = useDeferredValue(box.text);
  const s = useMemo(() => charStats(text, locale), [text, locale]);
  const sms = useMemo(() => smsInfo(text), [text]);
  const [limit, setLimit] = useState<number | "">("");
  const nf = new Intl.NumberFormat(locale);
  const left = limit === "" ? 0 : limit - s.graphemes;
  return (
    <div className="space-y-4">
      <Stats
        label={ui.statsLabel}
        cells={[
          ["characters", ui.characters, nf.format(s.graphemes)],
          ["no-spaces", ui.noSpaces, nf.format(s.noSpaces)],
          ["letters", ui.letters, nf.format(s.letters)],
          ["digits", ui.digits, nf.format(s.digits)],
          ["spaces", ui.spaces, nf.format(s.spaces)],
          ["punctuation", ui.punctuation, nf.format(s.punctuation)],
          ["emoji", ui.emoji, nf.format(s.emoji)],
          ["line-breaks", ui.lineBreaks, nf.format(s.lineBreaks)],
        ]}
      />
      <TextBox box={box} label={ui.inputLabel} placeholder={ui.placeholder} />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="card space-y-3 p-4" aria-live="polite">
          <h2 className="font-semibold">{ui.limitTitle}</h2>
          <div className="flex flex-wrap items-end gap-2">
            <NumberField label={ui.limit} value={limit} onChange={setLimit} testId="cc-limit" />
            {LIMITS.map((n) => (
              <button key={n} type="button" className={`btn min-h-10 px-3 text-sm ${limit === n ? "btn-primary" : "btn-secondary"}`} onClick={() => setLimit(n)} aria-pressed={limit === n}>
                {nf.format(n)}
              </button>
            ))}
          </div>
          {limit !== "" && (
            <>
              <div className="bg-surface-2 h-2 overflow-hidden rounded-full" aria-hidden="true">
                <div className={`h-full ${left < 0 ? "bg-danger" : "bg-success"}`} style={{ width: `${Math.min(100, (s.graphemes / limit) * 100)}%` }} />
              </div>
              <p className={`text-sm font-semibold ${left < 0 ? "text-danger" : ""}`} data-testid="cc-left">
                {left < 0 ? format(ui.over, { n: nf.format(-left) }) : format(ui.left, { n: nf.format(left) })}
              </p>
            </>
          )}
          <p className="text-muted text-xs">{ui.limitNote}</p>
        </div>
        <div className="card space-y-2 p-4" aria-live="polite">
          <h2 className="font-semibold">{ui.smsTitle}</h2>
          <p className="text-sm" data-testid="cc-sms">
            {sms.segments === 0
              ? ui.smsEmpty
              : format(plural(locale, sms.segments, ui.smsSegments), { count: nf.format(sms.segments), encoding: sms.encoding === "gsm7" ? "GSM-7" : "UCS-2", left: nf.format(sms.remaining) })}
          </p>
          {sms.encoding === "ucs2" && (
            <p className="text-warning text-sm" data-testid="cc-nongsm">
              {format(ui.nonGsm, { chars: sms.nonGsm.map((c) => (c === " " ? "␣" : c)).join(" ") })}
            </p>
          )}
          <p className="text-muted text-xs">{ui.smsNote}</p>
        </div>
      </div>
      <div className="card p-4">
        <h2 className="font-semibold">{ui.techTitle}</h2>
        <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
          {(
            [
              ["code-points", ui.codePoints, s.codePoints],
              ["utf16", ui.utf16, s.utf16],
              ["utf8", ui.utf8, s.utf8Bytes],
            ] as const
          ).map(([k, l, v]) => (
            <div key={k} className="flex justify-between gap-2 sm:block" data-testid={`tech-${k}`}>
              <dt className="text-muted">{l}</dt>
              <dd className="font-semibold tabular-nums">{nf.format(v)}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted mt-2 text-xs">{ui.techNote}</p>
      </div>
    </div>
  );
}

/* ------------------------ Sentence / paragraph lists ------------------------ */

const SHOW_MAX = 500;

function PieceList({ pieces, over, extra, testId, ui }: { pieces: Piece[]; over: number[]; extra?: (i: number) => string; testId: string; ui: { words: { one: string; other: string }; longOnly: string; showing: string } }) {
  const { locale } = useI18n();
  const [longOnly, setLongOnly] = useState(false);
  const overSet = new Set(over);
  const rows = pieces.map((p, i) => ({ p, i })).filter(({ i }) => !longOnly || overSet.has(i));
  const cut = (t: string) => (t.length > 280 ? t.slice(0, 279) + "…" : t);
  return (
    <div className="card p-4">
      <Check label={ui.longOnly} checked={longOnly} onChange={setLongOnly} testId={`${testId}-long-only`} />
      <ol className="mt-2 space-y-1.5 text-sm" data-testid={testId}>
        {rows.slice(0, SHOW_MAX).map(({ p, i }) => (
          <li key={i} className={`flex gap-3 rounded-lg px-2 py-1.5 ${overSet.has(i) ? "bg-warning-soft" : ""}`} data-testid={`${testId}-row`}>
            <span className="text-muted w-8 shrink-0 text-right tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{cut(p.text)}</span>
            <span className={`shrink-0 text-xs tabular-nums ${overSet.has(i) ? "text-warning font-semibold" : "text-muted"}`}>
              {plural(locale, p.words, ui.words)}
              {extra ? ` · ${extra(i)}` : ""}
            </span>
          </li>
        ))}
      </ol>
      {rows.length > SHOW_MAX && <p className="text-muted mt-2 text-xs">{format(ui.showing, { n: SHOW_MAX, total: rows.length })}</p>}
    </div>
  );
}

export function SentenceCounterTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["sentence-counter"]).ui;
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const text = useDeferredValue(box.text);
  const [limit, setLimit] = useState<number | "">(25);
  const list = useMemo(() => sentences(text, locale), [text, locale]);
  const sum = summarize(list, limit === "" ? Infinity : limit);
  const nf = new Intl.NumberFormat(locale);
  const nf1 = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return (
    <div className="space-y-4">
      <Stats
        label={ui.statsLabel}
        cells={[
          ["sentences", ui.sentences, nf.format(sum.count)],
          ["average", ui.average, nf1.format(sum.average)],
          ["longest", ui.longest, nf.format(sum.longest)],
          ["long", format(ui.overLimit, { n: limit === "" ? "—" : limit }), nf.format(sum.over.length)],
        ]}
      />
      <TextBox box={box} label={ui.inputLabel} placeholder={ui.placeholder} />
      <div className="card flex flex-wrap items-end gap-4 p-4">
        <NumberField label={ui.limit} value={limit} onChange={setLimit} testId="sc-limit" max={500} />
        <p className="text-muted max-w-prose flex-1 text-xs">{ui.note}</p>
      </div>
      {list.length > 0 && <PieceList pieces={list} over={sum.over} testId="sc-list" ui={ui} />}
    </div>
  );
}

export function ParagraphCounterTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["paragraph-counter"]).ui;
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const text = useDeferredValue(box.text);
  const [limit, setLimit] = useState<number | "">(150);
  const list = useMemo(() => paragraphs(text, locale), [text, locale]);
  const sum = summarize(list, limit === "" ? Infinity : limit);
  const nf = new Intl.NumberFormat(locale);
  const nf1 = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  return (
    <div className="space-y-4">
      <Stats
        label={ui.statsLabel}
        cells={[
          ["paragraphs", ui.paragraphs, nf.format(sum.count)],
          ["average", ui.average, nf1.format(sum.average)],
          ["longest", ui.longest, nf.format(sum.longest)],
          ["long", format(ui.overLimit, { n: limit === "" ? "—" : limit }), nf.format(sum.over.length)],
        ]}
      />
      <TextBox box={box} label={ui.inputLabel} placeholder={ui.placeholder} />
      <div className="card flex flex-wrap items-end gap-4 p-4">
        <NumberField label={ui.limit} value={limit} onChange={setLimit} testId="pc-limit" max={5000} />
        <p className="text-muted max-w-prose flex-1 text-xs">{ui.note}</p>
      </div>
      {list.length > 0 && <PieceList pieces={list} over={sum.over} extra={(i) => plural(locale, list[i].sentences, ui.sentencesCount)} testId="pc-list" ui={ui} />}
    </div>
  );
}

/* ------------------------------- Reading time ------------------------------ */

export function ReadingTimeTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["reading-time-estimator"]).ui;
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const text = useDeferredValue(box.text);
  const words = useMemo(() => countWords(text, locale), [text, locale]);
  const [preset, setPreset] = useState<WpmPreset | "custom">("average");
  const [custom, setCustom] = useState<number | "">(250);
  const wpm = preset === "custom" ? (custom === "" ? 0 : custom) : WPM_PRESETS[preset];
  const nf = new Intl.NumberFormat(locale);
  const selectId = useId();
  const duration = (sec: number) => {
    const { h, m, s } = splitDuration(sec);
    return format(h ? ui.hms : m ? ui.ms : ui.s, { h, m, s });
  };
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={selectId} className="block text-sm font-semibold">
              {ui.speed}
            </label>
            <select id={selectId} className="input mt-1" value={preset} onChange={(e) => setPreset(e.target.value as WpmPreset | "custom")} data-testid="rt-preset">
              {(Object.keys(WPM_PRESETS) as WpmPreset[]).map((k) => (
                <option key={k} value={k}>
                  {format(ui.presets[k], { wpm: WPM_PRESETS[k] })}
                </option>
              ))}
              <option value="custom">{ui.presets.custom}</option>
            </select>
          </div>
          {preset === "custom" && <NumberField label={ui.wpm} value={custom} onChange={setCustom} testId="rt-wpm" min={20} max={2000} />}
        </div>
        <p className="text-3xl font-bold tabular-nums" data-testid="rt-result">
          {duration(readingSeconds(words, wpm))}
        </p>
        <p className="text-muted text-sm" data-testid="rt-words">
          {format(ui.summary, { words: nf.format(words), wpm: nf.format(wpm) })}
        </p>
      </div>
      <TextBox box={box} label={ui.inputLabel} placeholder={ui.placeholder} />
      {words > 0 && (
        <div className="card p-4">
          <h2 className="font-semibold">{ui.allSpeeds}</h2>
          <table className="mt-2 w-full text-sm" data-testid="rt-table">
            <tbody>
              {(Object.keys(WPM_PRESETS) as WpmPreset[]).map((k) => (
                <tr key={k} className="border-border border-b last:border-0">
                  <td className="py-1.5">{format(ui.presets[k], { wpm: WPM_PRESETS[k] })}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{duration(readingSeconds(words, WPM_PRESETS[k]))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted text-xs">{ui.note}</p>
    </div>
  );
}

/* -------------------------------- Extractors ------------------------------- */

type Sep = "newline" | "comma" | "semicolon";
const SEPS: Record<Sep, string> = { newline: "\n", comma: ", ", semicolon: "; " };

function ExtractLayout({
  slug,
  input,
  ui,
  example,
  extra,
  run,
  file,
}: {
  slug: string;
  input: TextInputSpec;
  ui: Omit<Tools["extract-email-addresses"]["ui"], "lowercase">;
  example: string;
  extra?: (o: { set: (v: boolean) => void; value: boolean }) => ReactNode;
  run: (text: string, o: { unique: boolean; sort: boolean; extra: boolean }) => string[];
  file: string;
}) {
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars, example);
  const text = useDeferredValue(box.text);
  const [unique, setUnique] = useState(true);
  const [sort, setSort] = useState(false);
  const [more, setMore] = useState(false);
  const [sep, setSep] = useState<Sep>("newline");
  const sepId = useId();
  const items = useMemo(() => run(text, { unique, sort, extra: more }), [run, text, unique, sort, more]);
  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel} placeholder={ui.placeholder} rows="min-h-48" />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-2 p-4">
        <Check label={ui.unique} checked={unique} onChange={setUnique} testId="ex-unique" />
        <Check label={ui.sort} checked={sort} onChange={setSort} testId="ex-sort" />
        {extra?.({ set: setMore, value: more })}
        <div>
          <label htmlFor={sepId} className="block text-sm font-semibold">
            {ui.separator}
          </label>
          <select id={sepId} className="input mt-1" value={sep} onChange={(e) => setSep(e.target.value as Sep)} data-testid="ex-sep">
            {(Object.keys(SEPS) as Sep[]).map((k) => (
              <option key={k} value={k}>
                {ui.separators[k]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="card space-y-3 p-4" aria-live="polite">
        <p className="font-semibold" data-testid="ex-count">
          {plural(locale, items.length, ui.found)}
        </p>
        {items.length > 0 && <Output label={ui.output} text={items.join(SEPS[sep])} testId="ex-output" download={{ name: file, label: ui.download }} />}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

const EMAIL_EXAMPLE = "Hi team — please contact Ayşe (ayse.yilmaz@example.com) or sales@example.org.\nOld address: Sales@Example.org; support: help+billing@mail.example.net.";

export function ExtractEmailsTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["extract-email-addresses"]).ui;
  const run = useMemo(() => (text: string, o: { unique: boolean; sort: boolean; extra: boolean }) => extractEmails(text, { unique: o.unique, sort: o.sort, lowercase: o.extra }).map((h) => h.email), []);
  return (
    <ExtractLayout
      slug={slug}
      input={input}
      ui={ui}
      example={EMAIL_EXAMPLE}
      run={run}
      file="emails.txt"
      extra={({ set, value }) => <Check label={ui.lowercase} checked={value} onChange={set} testId="ex-extra" />}
    />
  );
}

const URL_EXAMPLE = "Docs: https://example.com/docs/start?ref=nav. Mirror at www.example.org/files, and the spec (https://en.wikipedia.org/wiki/URL_(disambiguation)).\nDuplicate: https://example.com/docs/start?ref=nav";

export function ExtractUrlsTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["extract-urls"]).ui;
  const run = useMemo(() => (text: string, o: { unique: boolean; sort: boolean; extra: boolean }) => extractUrls(text, { unique: o.unique, sort: o.sort, hostsOnly: o.extra }).map((h) => h.url), []);
  return <ExtractLayout slug={slug} input={input} ui={ui} example={URL_EXAMPLE} run={run} file="urls.txt" extra={({ set, value }) => <Check label={ui.hostsOnly} checked={value} onChange={set} testId="ex-extra" />} />;
}

const PHONE_EXAMPLE = "Office: +90 212 555 01 23 · Mobile: 0532 123 45 67\nUS support (555) 010-4477, fax 555.010.4478. Order no. 2026-12-23 / ref 48213.";

export function ExtractPhonesTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["extract-phone-number-candidates"]).ui;
  const run = useMemo(() => (text: string, o: { unique: boolean; sort: boolean; extra: boolean }) => extractPhones(text, { unique: o.unique, sort: o.sort }).map((h) => (o.extra ? h.raw : h.normalized)), []);
  return <ExtractLayout slug={slug} input={input} ui={ui} example={PHONE_EXAMPLE} run={run} file="phone-numbers.txt" extra={({ set, value }) => <Check label={ui.asWritten} checked={value} onChange={set} testId="ex-extra" />} />;
}
