"use client";

/** XLSX ⇄ ODS and XLS ⇄ XLSX (own code): cell values with their types, every sheet. */
import { CircleAlert, Download } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { readOds, writeOds } from "./ods";
import { readXls, writeXls, xlsLimits, type XlsInfo } from "./xls";
import { readXlsx, writeXlsx, type XlsxBook } from "./xlsx";

type Ui = Record<string, string>;
const PREVIEW_ROWS = 30;
const PREVIEW_COLS = 15;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ODS_MIME = "application/vnd.oasis.opendocument.spreadsheet";
const XLS_MIME = "application/vnd.ms-excel";

type Direction = { read: (b: Uint8Array) => XlsxBook & { info?: XlsInfo }; ext: ".ods" | ".xlsx" | ".xls"; mime: string; legacyIn: boolean };
const DIRECTIONS: Record<string, Direction> = {
  "xlsx-to-ods": { read: (b) => readXlsx(b), ext: ".ods", mime: ODS_MIME, legacyIn: false },
  "ods-to-xlsx": { read: (b) => readOds(b), ext: ".xlsx", mime: XLSX_MIME, legacyIn: false },
  "xls-to-xlsx": { read: (b) => readXls(b), ext: ".xlsx", mime: XLSX_MIME, legacyIn: true },
  "xlsx-to-xls": { read: (b) => readXlsx(b), ext: ".xls", mime: XLS_MIME, legacyIn: false },
};

export function SheetConvertTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const dir = DIRECTIONS[slug] ?? DIRECTIONS["xlsx-to-ods"]!;
  const [file, setFile] = useState<{ name: string; book: XlsxBook & { info?: XlsInfo } } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(0);
  const [types, setTypes] = useState(true);
  const [header, setHeader] = useState(false);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      setSheet(0);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        // Excel 97–2003 (.xls) and password-protected workbooks are OLE containers, not ZIP packages.
        if (!dir.legacyIn && bytes[0] === 0xd0 && bytes[1] === 0xcf) return setError(format(ui.err_legacy!, { name: f.name }));
        setFile({ name: f.name, book: dir.read(bytes) });
        recordRecent(slug);
      } catch (e) {
        const code = e instanceof ToolError ? e.code : "";
        const key = code === "encrypted" || code === "encrypted_entry" ? "err_encrypted" : code === "wrong_format" ? "err_wrong_format" : code === "too_many_entries" ? "err_too_big" : "err_corrupt";
        setError(format(ui[key]!, { name: f.name }));
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, dir, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const current = file?.book.sheets[sheet];
  const totals = useMemo(() => {
    if (!file) return null;
    return { sheets: file.book.sheets.length, cells: file.book.sheets.reduce((n, s) => n + s.rows.reduce((m, r) => m + r.filter((c) => c !== "").length, 0), 0) };
  }, [file]);
  const limits = useMemo(() => (file && dir.ext === ".xls" ? xlsLimits(file.book.sheets) : null), [file, dir]);
  const info = file?.book.info;

  function download() {
    if (!file) return;
    const bytes = dir.ext === ".ods" ? writeOds(file.book.sheets, { types, header }) : dir.ext === ".xls" ? writeXls(file.book.sheets, { types, header }) : writeXlsx(file.book.sheets, { numbers: types, dates: types, booleans: types, header });
    const ext = dir.ext;
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: dir.mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(file.name.replace(/\.[^.]+$/, "") + ext, ext, "spreadsheet");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint} compact={!!file} onFiles={(fs) => fs[0] && void load(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="ss-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && totals && current && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div>
            <p className="font-semibold [overflow-wrap:anywhere]">{file.name}</p>
            <p className="text-muted text-sm" data-testid="ss-stats">
              {format(ui.stats!, { sheets: nf.format(totals.sheets), cells: nf.format(totals.cells) })}
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={types} onChange={(e) => setTypes(e.target.checked)} data-testid="ss-types" />
              <span>{ui.keepTypes}</span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={header} onChange={(e) => setHeader(e.target.checked)} data-testid="ss-header" />
              <span>{ui.boldHeader}</span>
            </label>
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
          <p className="text-muted text-xs">{ui.note}</p>
          {(info?.formulas || info?.skippedSheets || info?.merged || (limits && (limits.rows || limits.columns || limits.longText))) && (
            <ul className="text-muted list-disc space-y-1 ps-5 text-xs" data-testid="ss-notes">
              {info?.formulas ? <li>{format(ui.formulasNote!, { count: nf.format(info.formulas) })}</li> : null}
              {info?.merged ? <li>{format(ui.mergedNote!, { count: nf.format(info.merged) })}</li> : null}
              {info?.skippedSheets ? <li>{format(ui.skippedNote!, { count: nf.format(info.skippedSheets) })}</li> : null}
              {limits?.rows ? <li className="text-danger">{format(ui.limitRows!, { count: nf.format(limits.rows) })}</li> : null}
              {limits?.columns ? <li className="text-danger">{format(ui.limitCols!, { count: nf.format(limits.columns) })}</li> : null}
              {limits?.longText ? <li className="text-danger">{format(ui.limitText!, { count: nf.format(limits.longText) })}</li> : null}
            </ul>
          )}
          {file.book.sheets.length > 1 && (
            <label className="flex flex-col gap-1 text-sm sm:max-w-xs">
              <span className="font-semibold">{ui.previewSheet}</span>
              <select className="input min-h-11" value={sheet} onChange={(e) => setSheet(Number(e.target.value))} data-testid="ss-sheet">
                {file.book.sheets.map((s, i) => (
                  <option key={i} value={i}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p className="text-muted text-sm" data-testid="ss-size">
            {current.rows.length ? format(ui.size!, { name: current.name, rows: nf.format(current.rows.length), cols: nf.format(current.rows[0]?.length ?? 0) }) : format(ui.emptySheet!, { name: current.name })}
          </p>
          {current.rows.length > 0 && (
            <div className="max-h-[24rem] overflow-auto rounded-lg border border-[var(--color-border)]" tabIndex={0} role="region" aria-label={ui.preview} data-testid="ss-preview">
              <table className="w-full text-sm">
                <tbody>
                  {current.rows.slice(0, PREVIEW_ROWS).map((row, r) => (
                    <tr key={r} className={r ? "border-t border-[var(--color-border)]" : "bg-surface-2"}>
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
          )}
        </div>
      )}
    </div>
  );
}
