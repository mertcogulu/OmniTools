"use client";

/** CSV to XLSX and XLSX to CSV (own code). */
import { CircleAlert, Download } from "lucide-react";
import { zipSync } from "fflate";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec, TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { detectDelimiter, parseCsv, writeCsv, type Delimiter } from "@/tools/data/csv";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { readXlsx, writeXlsx, type XlsxBook } from "./xlsx";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const PREVIEW_ROWS = 50;
const PREVIEW_COLS = 20;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function saveBlob(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Preview({ rows, label }: { rows: string[][]; label: string }) {
  const shown = rows.slice(0, PREVIEW_ROWS);
  return (
    <div className="max-h-[28rem] overflow-auto rounded-lg border border-[var(--color-border)]" tabIndex={0} role="region" aria-label={label} data-testid="xl-preview">
      <table className="w-full text-sm">
        <tbody>
          {shown.map((row, r) => (
            <tr key={r} className={r ? "border-t border-[var(--color-border)]" : "bg-surface-2 font-semibold"}>
              {row.slice(0, PREVIEW_COLS).map((cell, c) => (
                <td key={c} className="max-w-[16rem] truncate px-2 py-1 align-top whitespace-pre" title={cell.length > 30 ? cell : undefined}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const DELIMS: { value: Delimiter; key: string }[] = [
  { value: ",", key: "delimComma" },
  { value: ";", key: "delimSemicolon" },
  { value: "\t", key: "delimTab" },
  { value: "|", key: "delimPipe" },
];

/* ---------- T253 CSV to XLSX ---------- */

export function CsvToXlsxTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const [delimiter, setDelimiter] = useState<Delimiter | "auto">("auto");
  const [numbers, setNumbers] = useState(true);
  const [header, setHeader] = useState(true);
  const [decimalComma, setDecimalComma] = useState(false);
  const [sheet, setSheet] = useState("");
  const [name, setName] = useState("table");
  const nf = new Intl.NumberFormat(locale);
  const used = delimiter === "auto" ? detectDelimiter(box.text) : delimiter;
  const parsed = useMemo(() => (box.text ? parseCsv(box.text, used) : null), [box.text, used]);
  const rows = parsed?.rows ?? [];
  const cols = rows.reduce((w, r) => Math.max(w, r.length), 0);

  function make() {
    // "12,50" → "12.50" when the data uses a decimal comma (thousands separators stay text).
    const data = numbers && decimalComma ? rows.map((r) => r.map((v) => (/^-?(?:0|[1-9]\d*),\d+$/.test(v) ? v.replace(",", ".") : v))) : rows;
    const bytes = writeXlsx([{ name: sheet.trim() || "Sheet1", rows: data }], { numbers, header });
    saveBlob(bytes as Uint8Array<ArrayBuffer>, sanitizeFileName(`${name.trim() || "table"}.xlsx`, ".xlsx", "table"), XLSX_MIME);
  }

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-56" mono />
      <div className="card grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.delimiter}</span>
          <select className="input min-h-11" value={delimiter} onChange={(e) => setDelimiter(e.target.value as Delimiter | "auto")} data-testid="xl-delimiter">
            <option value="auto">{box.text ? format(ui.delimAutoFound!, { found: ui[DELIMS.find((d) => d.value === used)!.key]! }) : ui.delimAuto}</option>
            {DELIMS.map((d) => (
              <option key={d.key} value={d.value}>
                {ui[d.key]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.sheetName}</span>
          <input className="input min-h-11" value={sheet} maxLength={31} placeholder="Sheet1" onChange={(e) => setSheet(e.target.value)} data-testid="xl-sheet" />
        </label>
        <label className="flex min-h-10 items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} data-testid="xl-numbers" />
          {ui.numbers}
        </label>
        {numbers && (
          <label className="flex min-h-10 items-center gap-2 pl-6 text-sm sm:col-span-2">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={decimalComma} onChange={(e) => setDecimalComma(e.target.checked)} data-testid="xl-decimal-comma" />
            {ui.decimalComma}
          </label>
        )}
        <label className="flex min-h-10 items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={header} onChange={(e) => setHeader(e.target.checked)} data-testid="xl-header" />
          {ui.header}
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.fileName}</span>
          <input className="input min-h-11" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="xl-name" />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={make} disabled={!rows.length} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.make}
          </button>
        </div>
        <p className="text-muted text-sm sm:col-span-2" role="status" data-testid="xl-count">
          {rows.length ? format(ui.size!, { rows: nf.format(rows.length), cols: nf.format(cols) }) : ui.empty}
          {parsed && parsed.problems.length > 0 && ` ${format(ui.problems!, { line: parsed.problems[0]!.line })}`}
        </p>
      </div>
      {rows.length > 0 && (
        <div className="card space-y-2 p-3 sm:p-4">
          <h3 className="text-sm font-semibold">{format(ui.previewOf!, { n: nf.format(Math.min(rows.length, PREVIEW_ROWS)) })}</h3>
          <Preview rows={rows} label={ui.preview!} />
        </div>
      )}
    </div>
  );
}

/* ---------- T254 XLSX to CSV ---------- */

export function XlsxToCsvTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array; book: XlsxBook } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [delimiter, setDelimiter] = useState<Delimiter>(",");
  const [bom, setBom] = useState(true);
  const [serial, setSerial] = useState(false);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      setIndex(0);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        setFile({ name: f.name, bytes, book: readXlsx(bytes) });
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        setError(code === "encrypted" || code === "encrypted_entry" ? ui.err_encrypted! : code === "wrong_format" ? ui.err_wrong_format! : code === "output_too_large" ? ui.err_too_large! : ui.err_corrupt!);
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const book = useMemo(() => (file ? (serial ? readXlsx(file.bytes, { dates: "serial" }) : file.book) : null), [file, serial]);
  const sheet = book?.sheets[index];
  const base = file ? file.name.replace(/\.[^.]+$/, "") : "";
  const csvOf = (rows: string[][]) => (bom ? "\ufeff" : "") + writeCsv(rows, { delimiter, lineEnding: "\r\n" });
  const ext = delimiter === "\t" ? ".tsv" : ".csv";

  function downloadOne() {
    if (!sheet || !book) return;
    const suffix = book.sheets.length > 1 ? `-${sheet.name}` : "";
    saveBlob(csvOf(sheet.rows), sanitizeFileName(`${base}${suffix}${ext}`, ext, "sheet"), "text/csv;charset=utf-8");
  }
  function downloadAll() {
    if (!book) return;
    const enc = new TextEncoder();
    const files: Record<string, Uint8Array> = {};
    for (const s of book.sheets) files[sanitizeFileName(`${s.name}${ext}`, ext, "sheet")] = enc.encode(csvOf(s.rows));
    saveBlob(zipSync(files) as Uint8Array<ArrayBuffer>, sanitizeFileName(`${base}.zip`, ".zip", "sheets"), "application/zip");
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={`.xlsx,.xlsm,${XLSX_MIME}`} hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="xl-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && book && sheet && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold break-all">{file.name}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{ui.sheet}</span>
              <select className="input min-h-11" value={index} onChange={(e) => setIndex(Number(e.target.value))} data-testid="xl-sheet-select">
                {book.sheets.map((s, i) => (
                  <option key={i} value={i}>
                    {format(ui.sheetOption!, { name: s.name, rows: nf.format(s.rows.length) })}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-semibold">{ui.delimiter}</span>
              <select className="input min-h-11" value={delimiter} onChange={(e) => setDelimiter(e.target.value as Delimiter)} data-testid="xl-delimiter">
                {DELIMS.map((d) => (
                  <option key={d.key} value={d.value}>
                    {ui[d.key]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={bom} onChange={(e) => setBom(e.target.checked)} data-testid="xl-bom" />
            {ui.bom}
          </label>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={serial} onChange={(e) => setSerial(e.target.checked)} data-testid="xl-serial" />
            {ui.serialDates}
          </label>
          <p className="text-muted text-xs">{ui.note}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-11 px-4" onClick={downloadOne} disabled={!sheet.rows.length} data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {ui.download}
            </button>
            {book.sheets.length > 1 && (
              <button type="button" className="btn btn-secondary min-h-11 px-4" onClick={downloadAll} data-testid="xl-all">
                <Download size={18} aria-hidden="true" /> {ui.downloadAll}
              </button>
            )}
          </div>
          {sheet.rows.length ? (
            <>
              <h3 className="text-sm font-semibold">{format(ui.previewOf!, { n: nf.format(Math.min(sheet.rows.length, PREVIEW_ROWS)) })}</h3>
              <Preview rows={sheet.rows} label={ui.preview!} />
            </>
          ) : (
            <p role="status" className="text-sm" data-testid="xl-empty">
              {ui.emptySheet}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
