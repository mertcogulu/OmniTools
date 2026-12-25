"use client";

/** T199 compare two Word documents (own code on the shared Myers diff). */
import { CircleAlert, Download } from "lucide-react";
import { useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { readDocx, type DocxDocument } from "./docx";
import { comparisonHtml, compareDocx, inlineChanges } from "./docx-compare";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const DOCX_ACCEPT = ".docx,.docm,.dotx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_ROWS = 2000;

function saveBlob(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Side = { name: string; doc: DocxDocument } | null;

export function DocxCompareTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const [a, setA] = useState<Side>(null);
  const [b, setB] = useState<Side>(null);
  const [error, setError] = useState<string | null>(null);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [ignoreSpace, setIgnoreSpace] = useState(true);
  const [showSame, setShowSame] = useState(false);
  const nf = new Intl.NumberFormat(locale);

  async function load(f: File | undefined, set: (s: Side) => void) {
    if (!f) return;
    setError(null);
    if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return setError(format(ui.err_legacy!, { name: f.name }));
      set({ name: f.name, doc: readDocx(bytes) });
      recordRecent(slug);
    } catch (e) {
      const code = e instanceof ToolError ? e.code : "";
      setError(format(code === "encrypted" || code === "encrypted_entry" ? ui.err_encrypted! : code === "wrong_format" ? ui.err_wrong_format! : ui.err_corrupt!, { name: f.name }));
    }
  }

  const result = useMemo(() => (a && b ? compareDocx(a.doc, b.doc, { ignoreCase, whitespace: ignoreSpace ? "all" : "exact" }) : null), [a, b, ignoreCase, ignoreSpace]);
  const summary = result ? format(ui.summary!, { changed: nf.format(result.changed), added: nf.format(result.added), removed: nf.format(result.removed), same: nf.format(result.unchanged) }) : "";
  const rows = result ? result.rows.filter((r) => showSame || r.kind !== "equal") : [];

  function download() {
    if (!result || !a || !b) return;
    const html = comparisonHtml(result, { title: ui.reportTitle!, summary, original: format(ui.originalIs!, { name: a.name }), revised: format(ui.revisedIs!, { name: b.name }) }, showSame);
    saveBlob(html, sanitizeFileName(`${a.name.replace(/\.[^.]+$/, "")}-comparison.html`, ".html", "comparison"), "text/html;charset=utf-8");
  }

  const drop = (label: string, side: Side, set: (s: Side) => void, testId: string) => (
    <div className="space-y-1" data-testid={testId}>
      <p className="text-sm font-semibold">{label}</p>
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={DOCX_ACCEPT} hint={side ? side.name : ui.hint!} compact onFiles={(f) => void load(f[0], set)} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {drop(ui.original!, a, setA, "cmp-a")}
        {drop(ui.revised!, b, setB, "cmp-b")}
      </div>
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="cmp-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {result && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold" role="status" data-testid="cmp-summary">
            {result.changed + result.added + result.removed ? summary : ui.identical}
          </p>
          <div className="flex flex-wrap gap-x-5">
            {[
              [ui.ignoreCase!, ignoreCase, setIgnoreCase, "cmp-case"],
              [ui.ignoreSpace!, ignoreSpace, setIgnoreSpace, "cmp-space"],
              [ui.showSame!, showSame, setShowSame, "cmp-same"],
            ].map(([label, checked, set, id]) => (
              <label key={id as string} className="flex min-h-10 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked as boolean} onChange={(e) => (set as (v: boolean) => void)(e.target.checked)} data-testid={id as string} />
                {label as string}
              </label>
            ))}
          </div>
          <p className="text-muted text-xs">{ui.note}</p>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
          {rows.length > 0 && (
            <ol className="max-h-[36rem] space-y-2 overflow-auto rounded-lg border border-[var(--color-border)] p-3 text-sm leading-relaxed" tabIndex={0} role="region" aria-label={ui.changes} data-testid="cmp-rows">
              {rows.slice(0, MAX_ROWS).map((r, i) => (
                <li key={i} className={r.kind === "equal" ? "text-muted" : "border-l-4 border-amber-500 pl-2"} data-kind={r.kind}>
                  {r.kind === "equal" && r.aText}
                  {r.kind === "delete" && (
                    <del className="bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200">
                      <span className="sr-only">{ui.removedLabel} </span>
                      {r.aText}
                    </del>
                  )}
                  {r.kind === "insert" && (
                    <ins className="bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200">
                      <span className="sr-only">{ui.addedLabel} </span>
                      {r.bText}
                    </ins>
                  )}
                  {r.kind === "change" &&
                    inlineChanges(r.aText, r.bText).map((s, k) =>
                      s.kind === "delete" ? (
                        <del key={k} className="bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200">
                          {s.text}
                        </del>
                      ) : s.kind === "insert" ? (
                        <ins key={k} className="bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200">
                          {s.text}
                        </ins>
                      ) : (
                        <span key={k}>{s.text}</span>
                      ),
                    )}
                </li>
              ))}
            </ol>
          )}
          {rows.length > MAX_ROWS && <p className="text-muted text-xs">{format(ui.truncated!, { n: nf.format(MAX_ROWS) })}</p>}
        </div>
      )}
    </div>
  );
}
