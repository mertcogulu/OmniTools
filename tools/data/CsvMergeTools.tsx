"use client";

/** CSV merge, CSV split and CSV header editor. */
import { CircleAlert, Download, FilePlus, Plus, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { zipFiles } from "@/tools/pdf/shared/zip";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { detectDelimiter, parseCsv, writeCsv, type Delimiter } from "./csv";
import { editHeaders, mergeCsv, safeFilePart, splitCsv, convertHeader, type HeaderCase, type SplitBy } from "./csv-merge";
import { columnNames } from "./csv-ops";
import { Check, DelimiterSelect, Preview } from "./CsvTools";

type Tools = Messages["tools"];
const BOM = "﻿";

function useDownloader() {
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );
  return (name: string, data: BlobPart, type: string) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement("a");
    a.href = urlRef.current;
    a.download = name;
    a.click();
  };
}

function Select({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 max-w-64" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function NumberInput({ label, value, onChange, testId, max }: { label: string; value: number; onChange: (n: number) => void; testId: string; max: number }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="number" min={1} max={max} inputMode="numeric" className="input mt-1 w-32" value={value} onChange={(e) => onChange(Math.min(max, Math.max(1, Math.round(Number(e.target.value) || 1))))} data-testid={testId} />
    </div>
  );
}

/* ---------------------------------- Merge ---------------------------------- */

interface Src {
  id: number;
  name: string;
  text: string;
}

const MERGE_EXAMPLE: Src[] = [
  { id: 1, name: "january.csv", text: "Name,City,Amount\nAda Lovelace,London,120\nAlan Turing,Manchester,80\n" },
  { id: 2, name: "february.csv", text: "name,amount,city,Note\nGrace Hopper,95,New York,first order\nAda Lovelace,40,London,\n" },
];
const MAX_SOURCES = 50;

export function CsvMergeTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["csv-merge"]).ui;
  const { locale, common } = useI18n();
  const c = common.csv;
  const [sources, setSources] = useState<Src[]>(MERGE_EXAMPLE);
  const [header, setHeader] = useState(true);
  const [by, setBy] = useState<"name" | "position">("name");
  const [addSource, setAddSource] = useState(false);
  const [outDelim, setOutDelim] = useState<Delimiter>(",");
  const [notice, setNotice] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(3);
  const deferred = useDeferredValue(sources);
  const save = useDownloader();
  useEffect(() => {
    if (sources !== MERGE_EXAMPLE) recordRecent(slug);
  }, [sources, slug]);

  const result = useMemo(() => {
    const parsed = deferred.map((s) => ({ name: s.name, rows: s.text.trim() ? parseCsv(s.text, detectDelimiter(s.text)).rows : [] }));
    return mergeCsv(parsed, { header, by, sourceColumn: addSource ? ui.sourceTitle : null });
  }, [deferred, header, by, addSource, ui.sourceTitle]);
  const output = writeCsv(result.rows, { delimiter: outDelim });
  const total = sources.reduce((n, s) => n + s.text.length, 0);

  async function addFiles(files: FileList | null) {
    if (!files) return;
    const added: Src[] = [];
    let used = total;
    for (const f of Array.from(files).slice(0, MAX_SOURCES - sources.length)) {
      const r = await readTextFile(f);
      if (!r.ok) {
        setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : `${f.name}: ${common.textTool.notText}`);
        continue;
      }
      if (used + r.text.length > input.maxChars) {
        setNotice(format(common.textTool.truncated, { chars: input.maxChars.toLocaleString(locale) }));
        break;
      }
      used += r.text.length;
      added.push({ id: nextId.current++, name: f.name, text: r.text });
    }
    // Replace the example on the first real upload.
    setSources((prev) => (prev === MERGE_EXAMPLE ? added : [...prev, ...added]));
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">{plural(locale, sources.length, ui.sources)}</h2>
          <div className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-10 px-3 text-sm" onClick={() => fileRef.current?.click()} disabled={sources.length >= MAX_SOURCES} data-testid="merge-add-files">
              <FilePlus size={16} aria-hidden="true" /> {ui.addFiles}
            </button>
            <button
              type="button"
              className="btn btn-secondary min-h-10 px-3 text-sm"
              onClick={() => setSources((p) => [...p, { id: nextId.current++, name: format(ui.pasted, { n: p.length + 1 }), text: "" }])}
              disabled={sources.length >= MAX_SOURCES}
              data-testid="merge-add-empty"
            >
              <Plus size={16} aria-hidden="true" /> {ui.addEmpty}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="merge-file-input"
            onChange={(e) => {
              void addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        {notice && (
          <p role="status" className="text-warning text-sm">
            {notice}
          </p>
        )}
        <ol className="space-y-3">
          {sources.map((s, i) => (
            <li key={s.id} className="border-border rounded-xl border p-3" data-testid="merge-source">
              <div className="mb-1 flex items-center gap-2">
                <label htmlFor={`src-${s.id}`} className="min-w-0 truncate text-sm font-semibold">
                  {i + 1}. {s.name}
                </label>
                <span className="text-muted text-xs">{result.perSource[i] !== undefined && s.text.trim() ? plural(locale, result.perSource[i], c.records) : ""}</span>
                <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2" onClick={() => setSources((p) => p.filter((x) => x.id !== s.id))} aria-label={format(ui.remove, { name: s.name })}>
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <textarea
                id={`src-${s.id}`}
                className="input min-h-28 w-full resize-y py-2 font-mono text-sm"
                value={s.text}
                spellCheck={false}
                onChange={(e) => {
                  const v = e.target.value;
                  setSources((p) => p.map((x) => (x.id === s.id ? { ...x, text: v.slice(0, input.maxChars) } : x)));
                }}
                data-testid="merge-source-text"
              />
            </li>
          ))}
        </ol>
      </div>
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        <Check label={c.header} checked={header} onChange={setHeader} testId="merge-header" />
        {header && <Select label={ui.matchBy} value={by} onChange={(v) => setBy(v as "name" | "position")} options={[["name", ui.byName], ["position", ui.byPosition]]} testId="merge-by" />}
        <Check label={ui.addSource} checked={addSource} onChange={setAddSource} testId="merge-source-col" />
        <DelimiterSelect label={c.outputDelimiter} value={outDelim} onChange={(d) => setOutDelim(d as Delimiter)} testId="merge-out-delim" />
      </div>
      <div className="card space-y-3 p-4" aria-live="polite">
        <p className="font-semibold" data-testid="merge-summary">
          {format(ui.summary, { rows: plural(locale, result.rows.length - (header && result.rows.length ? 1 : 0), c.records), columns: plural(locale, result.rows[0]?.length ?? 0, c.columns) })}
        </p>
        {result.missing.length > 0 && (
          <ul className="text-muted list-disc space-y-1 pl-5 text-sm" data-testid="merge-missing">
            {result.missing.map((m) => (
              <li key={m.source}>{format(ui.missing, { source: m.source, columns: m.columns.join(", ") })}</li>
            ))}
          </ul>
        )}
        <Preview rows={result.rows} c={c} header={header} />
        {output && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-10 px-3 text-sm" onClick={() => save("merged.csv", BOM + output, "text/csv;charset=utf-8")} data-testid="merge-download">
              <Download size={16} aria-hidden="true" /> {format(c.download, { ext: "merged.csv" })}
            </button>
          </div>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* ---------------------------------- Split ---------------------------------- */

const SPLIT_EXAMPLE = "order,region,amount\n1001,North,120\n1002,South,80\n1003,North,45\n1004,East,300\n1005,South,60\n1006,North,75\n1007,East,20\n";
const SHOW_PARTS = 200;

export function CsvSplitTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["csv-split"]).ui;
  const { locale, common } = useI18n();
  const c = common.csv;
  const box = useTextBox(slug, input.maxChars, SPLIT_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [inDelim, setInDelim] = useState<Delimiter | "auto">("auto");
  const [header, setHeader] = useState(true);
  const [mode, setMode] = useState<SplitBy["kind"]>("rows");
  const [size, setSize] = useState(3);
  const [count, setCount] = useState(2);
  const [column, setColumn] = useState(1);
  const save = useDownloader();
  const delimiter = inDelim === "auto" ? detectDelimiter(text) : inDelim;
  const parsed = useMemo(() => parseCsv(text, delimiter), [text, delimiter]);
  const names = columnNames(parsed.rows, header, (n) => format(common.csvOps.column, { n }));
  const col = Math.min(column, Math.max(0, names.length - 1));
  const by: SplitBy = mode === "rows" ? { kind: "rows", size } : mode === "parts" ? { kind: "parts", count } : { kind: "column", column: col };
  const result = useMemo(() => splitCsv(parsed.rows, header, by), [parsed, header, by.kind, size, count, col]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = "split";
  const fileName = (label: string, i: number) => (mode === "column" ? `${base}-${safeFilePart(label, ui.empty)}.csv` : `${base}-${String(i + 1).padStart(String(result.ok ? result.parts.length : 1).length, "0")}.csv`);
  const csv = (rows: string[][]) => BOM + writeCsv(rows, { delimiter });

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel} placeholder={ui.placeholder} rows="min-h-48" mono />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        <DelimiterSelect label={c.inputDelimiter} value={inDelim} onChange={setInDelim} auto={c.auto} testId="split-delim" />
        <Check label={c.header} checked={header} onChange={setHeader} testId="split-header" />
        <Select label={ui.splitBy} value={mode} onChange={(v) => setMode(v as SplitBy["kind"])} options={[["rows", ui.modes.rows], ["parts", ui.modes.parts], ["column", ui.modes.column]]} testId="split-mode" />
        {mode === "rows" && <NumberInput label={ui.rowsPerFile} value={size} onChange={setSize} testId="split-size" max={10_000_000} />}
        {mode === "parts" && <NumberInput label={ui.numberOfFiles} value={count} onChange={setCount} testId="split-count" max={1000} />}
        {mode === "column" && <Select label={ui.column} value={String(col)} onChange={(v) => setColumn(Number(v))} options={names.map((n, i) => [String(i), n])} testId="split-column" />}
      </div>
      <div className="card space-y-3 p-4" aria-live="polite">
        {!result.ok ? (
          <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="split-error">
            <CircleAlert size={16} aria-hidden="true" /> {format(ui.tooMany, { count: result.count.toLocaleString(locale), max: "1,000" })}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold" data-testid="split-summary">
                {plural(locale, result.parts.length, ui.files)}
              </p>
              {result.parts.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary ml-auto min-h-10 px-3 text-sm"
                  data-testid="split-zip"
                  onClick={() => {
                    const enc = new TextEncoder();
                    const zip = zipFiles(result.parts.map((p, i) => ({ name: fileName(p.label, i), bytes: enc.encode(csv(p.rows)) })));
                    save(`${base}.zip`, zip as BlobPart, "application/zip");
                  }}
                >
                  <Download size={16} aria-hidden="true" /> {ui.downloadZip}
                </button>
              )}
            </div>
            <ul className="divide-border divide-y text-sm" data-testid="split-parts">
              {result.parts.slice(0, SHOW_PARTS).map((p, i) => (
                <li key={`${i}-${p.label}`} className="flex flex-wrap items-center gap-2 py-1.5" data-testid="split-part">
                  <span className="min-w-0 flex-1 truncate font-mono">{fileName(p.label, i)}</span>
                  <span className="text-muted tabular-nums">{plural(locale, p.rows.length - (header ? 1 : 0), c.records)}</span>
                  <button type="button" className="btn btn-ghost min-h-9 px-2" onClick={() => save(fileName(p.label, i), csv(p.rows), "text/csv;charset=utf-8")} aria-label={format(ui.downloadOne, { name: fileName(p.label, i) })}>
                    <Download size={16} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {result.parts.length > SHOW_PARTS && <p className="text-muted text-xs">{format(ui.showing, { n: SHOW_PARTS, total: result.parts.length })}</p>}
          </>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* --------------------------------- Headers --------------------------------- */

const HEADER_EXAMPLE = "Customer Name,E-mail Address,Sipariş Tarihi,orderTotal,orderTotal\nAda Lovelace,ada@example.com,2026-12-01,120,EUR\nAlan Turing,alan@example.com,2026-12-03,80,GBP\n";
const CASES: HeaderCase[] = ["keep", "snake", "camel", "pascal", "kebab", "title", "lower", "upper"];

export function CsvHeaderEditorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["csv-header-editor"]).ui;
  const { locale, common } = useI18n();
  const c = common.csv;
  const box = useTextBox(slug, input.maxChars, HEADER_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [inDelim, setInDelim] = useState<Delimiter | "auto">("auto");
  const [hasHeader, setHasHeader] = useState(true);
  const [style, setStyle] = useState<HeaderCase>("snake");
  const [ascii, setAscii] = useState(true);
  const [unique, setUnique] = useState(true);
  const [renames, setRenames] = useState<Record<number, string>>({});
  const save = useDownloader();
  const delimiter = inDelim === "auto" ? detectDelimiter(text) : inDelim;
  const parsed = useMemo(() => parseCsv(text, delimiter), [text, delimiter]);
  const width = Math.max(0, ...parsed.rows.map((r) => r.length));
  const original = hasHeader ? Array.from({ length: width }, (_, i) => parsed.rows[0]?.[i] ?? "") : Array.from({ length: width }, () => "");
  const opts = { case: style, ascii, unique };
  const header = editHeaders(original, renames, opts, locale);
  const body = hasHeader ? parsed.rows.slice(1) : parsed.rows;
  const rows = width ? [header, ...body] : [];
  const output = writeCsv(rows, { delimiter });
  const changed = header.filter((h, i) => h !== original[i]).length;

  return (
    <div className="space-y-4">
      <TextBox
        box={{
          ...box,
          change: (v: string) => {
            setRenames({});
            box.change(v);
          },
        }}
        label={ui.inputLabel}
        placeholder={ui.placeholder}
        rows="min-h-40"
        mono
      />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        <DelimiterSelect label={c.inputDelimiter} value={inDelim} onChange={setInDelim} auto={c.auto} testId="hdr-delim" />
        <Check label={ui.hasHeader} checked={hasHeader} onChange={setHasHeader} testId="hdr-has" />
        <Select label={ui.style} value={style} onChange={(v) => setStyle(v as HeaderCase)} options={CASES.map((k) => [k, ui.cases[k]])} testId="hdr-style" />
        <Check label={ui.ascii} checked={ascii} onChange={setAscii} testId="hdr-ascii" />
        <Check label={ui.unique} checked={unique} onChange={setUnique} testId="hdr-unique" />
      </div>
      {width > 0 && (
        <div className="card p-4">
          <h2 className="font-semibold">{ui.columns}</h2>
          <div className="mt-2 overflow-x-auto" tabIndex={0} role="region" aria-label={ui.columns}>
            <table className="w-full min-w-[34rem] text-sm" data-testid="hdr-table">
              <thead>
                <tr className="text-muted text-left text-xs">
                  <th scope="col" className="py-1 pr-3 font-semibold">
                    #
                  </th>
                  <th scope="col" className="py-1 pr-3 font-semibold">
                    {ui.current}
                  </th>
                  <th scope="col" className="py-1 pr-3 font-semibold">
                    {ui.rename}
                  </th>
                  <th scope="col" className="py-1 font-semibold">
                    {ui.result}
                  </th>
                </tr>
              </thead>
              <tbody>
                {header.map((h, i) => (
                  <tr key={i} className="border-border border-t" data-testid="hdr-row">
                    <td className="text-muted py-1.5 pr-3 tabular-nums">{i + 1}</td>
                    <td className="max-w-48 py-1.5 pr-3 break-words">{original[i] || <span className="text-muted">—</span>}</td>
                    <td className="py-1.5 pr-3">
                      <input
                        className="input min-h-9 w-44 py-1 text-sm"
                        value={renames[i] ?? ""}
                        placeholder={original[i] || convertHeader(`column ${i + 1}`, opts, locale)}
                        aria-label={format(ui.renameColumn, { n: i + 1 })}
                        onChange={(e) => {
                          const v = e.target.value.slice(0, 200);
                          setRenames((r) => {
                            const next = { ...r };
                            if (v) next[i] = v;
                            else delete next[i];
                            return next;
                          });
                        }}
                        data-testid={`hdr-rename-${i}`}
                      />
                    </td>
                    <td className={`py-1.5 font-mono break-all ${h !== original[i] ? "font-semibold" : "text-muted"}`} data-testid={`hdr-result-${i}`}>
                      {h}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted mt-2 text-sm" data-testid="hdr-changed">
            {plural(locale, changed, ui.changed)}
          </p>
        </div>
      )}
      {output && (
        <div className="card space-y-3 p-4">
          <Output label={ui.output} text={output} testId="hdr-output" />
          <button type="button" className="btn btn-primary min-h-10 px-3 text-sm" onClick={() => save("renamed.csv", BOM + output, "text/csv;charset=utf-8")} data-testid="hdr-download">
            <Download size={16} aria-hidden="true" /> {format(c.download, { ext: "renamed.csv" })}
          </button>
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
