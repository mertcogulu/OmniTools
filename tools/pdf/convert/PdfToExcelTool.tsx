"use client";

/**
 * PDF to Excel: tables are found in the positioned text PDF.js reports for each page and written
 * as an XLSX workbook with our own writer, numbers as numbers. Everything happens on the device.
 */
import { CircleAlert, CircleCheck, Download, FileIcon, Info, LoaderCircle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { PdfJsDocument } from "@/tools/pdf/shared/pdfjs-document";
import type { ToolUiProps } from "@/tools/types";
import type { LayoutPage } from "./layout";
import { tablesToXlsx } from "./pdf-to-excel";
import { extractTables, type FoundTable, type TableOptions, type TableStats } from "./tables";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
type Ui = Messages["tools"]["pdf-to-excel"]["ui"];
type Done = { url: string; name: string; size: number; stats: TableStats; first: FoundTable | null; mode: TableOptions["mode"] };
type Problem = ToolErrorCode | "no_text" | "no_tables";

export function PdfToExcelTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<Problem | undefined>();
  const [mode, setMode] = useState<TableOptions["mode"]>("tables");
  const [sheets, setSheets] = useState<"one" | "page">("one");
  const [decimal, setDecimal] = useState<TableOptions["decimal"]>("auto");
  const [dropRepeated, setDropRepeated] = useState(true);
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const cancelled = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setDone(null);
      setError(f.size === 0 ? "empty_file" : f.size > input.maxFileBytes ? "file_too_large" : undefined);
    },
    [input.maxFileBytes],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => pick(handed));
  }, [slug, pick]);
  useEffect(
    () => () => {
      cancelled.current = true;
    },
    [],
  );

  async function run() {
    if (!file) return;
    cancelled.current = false;
    setError(undefined);
    let doc: PdfJsDocument | null = null;
    try {
      const buf = await file.arrayBuffer();
      const head = new TextDecoder("latin1").decode(new Uint8Array(buf.slice(0, 1024)));
      if (!head.includes("%PDF-")) throw new ToolError("not_pdf");
      try {
        doc = await PdfJsDocument.open(buf);
      } catch (err) {
        throw new ToolError((err as { name?: string })?.name === "PasswordException" ? "encrypted" : "corrupt");
      }
      const pages: LayoutPage[] = [];
      for (let i = 0; i < doc.pageCount; i++) {
        setBusy({ done: i, total: doc.pageCount });
        const p = await doc.layoutPage(i);
        if (!p || cancelled.current) return;
        pages.push(p.layout);
      }
      const result = extractTables(pages, { mode, dropRepeated, decimal });
      if (result.stats.textlessPages === pages.length) {
        setError("no_text");
        return;
      }
      if (!result.tables.length) {
        setError("no_tables");
        return;
      }
      const bytes = tablesToXlsx(result.tables, { sheets, pageLabel: ui.pageSheet });
      const name = sanitizeFileName(file.name.replace(/\.pdf$/i, ""), ".xlsx", "tables");
      setDone({ url: URL.createObjectURL(new Blob([bytes as BlobPart], { type: XLSX_MIME })), name, size: bytes.byteLength, stats: result.stats, first: result.tables[0] ?? null, mode });
      recordRecent(slug);
    } catch (err) {
      setError(ToolError.from(err).code);
    } finally {
      setBusy(null);
      void doc?.destroy();
    }
  }

  useEffect(() => {
    if (!done) return;
    heading.current?.focus();
    return () => URL.revokeObjectURL(done.url);
  }, [done]);

  if (done) {
    const s = done.stats;
    const preview = done.first ? done.first.rows.slice(0, 8).map((r) => r.slice(0, 6)) : [];
    return (
      <div className="card space-y-5 p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted break-all text-sm" data-testid="pdfxls-summary">
              {done.name} · {formatBytes(done.size, locale)}
            </p>
          </div>
        </div>
        <p className="text-sm" data-testid="pdfxls-stats">
          {format(ui.resultLine, { pages: s.pages, tables: s.tables, rows: s.rows, numbers: s.numbers, decimal: s.decimal === "," ? ui.decimalComma : ui.decimalDot })}
        </p>
        {preview.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-full border-collapse text-left text-xs" data-testid="pdfxls-preview">
              <caption className="text-muted mb-1 text-left text-xs">{format(done.mode === "tables" ? ui.previewTable : ui.previewPage, { page: done.first!.page + 1 })}</caption>
              <tbody>
                {preview.map((r, i) => (
                  <tr key={i} className="border-b border-[var(--color-border)]">
                    {r.map((c, j) => (
                      <td key={j} className="max-w-[12rem] truncate px-2 py-1">
                        {c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ul className="text-muted space-y-1 text-sm" data-testid="pdfxls-notes">
          {s.removedLines > 0 && <li>{format(ui.removedNote, { count: s.removedLines })}</li>}
          {s.textlessPages > 0 && <li>{format(ui.textlessNote, { count: s.textlessPages })}</li>}
          <li className="flex items-start gap-2">
            <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.resultNote}
          </li>
        </ul>
        <div className="flex flex-wrap gap-3">
          <a href={done.url} download={done.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setDone(null);
              setFile(null);
            }}
          >
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );
  }

  const errorText = (code: Problem) =>
    code === "no_text" ? common.pageTool.warnings.no_text : code === "no_tables" ? ui.noTables : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: "PDF", pixels: 0 });
  const radio = "accent-[var(--color-accent)] mt-0.5 size-4 shrink-0";
  return (
    <div className="space-y-5">
      <FileDropzone title={common.pdfMeta.dropTitle} buttonLabel={common.pdfMeta.addFile} hint={common.pdfMeta.hint} accept=".pdf,application/pdf" multiple={false} compact={!!file} disabled={!!busy} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="pdfxls-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="pdfxls-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {file && (!error || error === "no_tables") && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{ui.content}</legend>
              {(["tables", "all"] as const).map((m) => (
                <label key={m} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="pdfxls-mode" className={radio} checked={mode === m} onChange={() => setMode(m)} data-testid={`pdfxls-mode-${m}`} />
                  {m === "tables" ? ui.modeTables : ui.modeAll}
                </label>
              ))}
            </fieldset>
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{ui.sheets}</legend>
              {(["one", "page"] as const).map((v) => (
                <label key={v} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="pdfxls-sheets" className={radio} checked={sheets === v} onChange={() => setSheets(v)} data-testid={`pdfxls-sheets-${v}`} />
                  {v === "one" ? ui.sheetsOne : ui.sheetsPage}
                </label>
              ))}
            </fieldset>
          </div>
          <label className="block max-w-xs space-y-1 text-sm">
            <span className="font-semibold">{ui.decimal}</span>
            <select className="input w-full" value={decimal} onChange={(e) => setDecimal(e.target.value as TableOptions["decimal"])} data-testid="pdfxls-decimal">
              <option value="auto">{ui.decimalAuto}</option>
              <option value=".">{ui.decimalDot}</option>
              <option value=",">{ui.decimalComma}</option>
            </select>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={radio} checked={dropRepeated} onChange={(e) => setDropRepeated(e.target.checked)} data-testid="pdfxls-repeated" />
            {ui.dropRepeated}
          </label>
          <p className="text-muted flex items-start gap-2 text-xs">
            <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.note}
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy} data-testid="pdfxls-run">
            {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
            {busy ? format(ui.reading, { done: busy.done + 1, total: busy.total }) : ui.run}
          </button>
        </div>
      )}
    </div>
  );
}
