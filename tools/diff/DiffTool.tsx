"use client";

/** Text diff and code diff: one screen, different defaults. Comparison runs in a worker. */
import { ArrowLeftRight, Download, FileText } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import { readTextFile, TEXT_FILE_LIMIT } from "@/tools/text/read-text-file";
import type { ToolUiProps } from "@/tools/types";
import { createDiffClient } from "./client";
import { unifiedPatch, type DiffOptions, type LineDiff, type Row, type Segment } from "./diff";

const MAX_ROWS = 5000;
const CONTEXT = 3;

type Ui = Messages["tools"]["text-diff"]["ui"];
type View = "inline" | "split";
type Item = { type: "row"; row: Row } | { type: "skip"; count: number };

function Segs({ segs, side }: { segs: Segment[]; side: "a" | "b" }) {
  return (
    <>
      {segs.map((s, i) =>
        s.kind === "equal" ? (
          <span key={i}>{s.text}</span>
        ) : side === "a" ? (
          <del key={i} className="rounded-sm bg-[color-mix(in_oklab,var(--color-danger)_30%,transparent)] no-underline">
            {s.text}
          </del>
        ) : (
          <ins key={i} className="rounded-sm bg-[color-mix(in_oklab,var(--color-success)_30%,transparent)] no-underline">
            {s.text}
          </ins>
        ),
      )}
    </>
  );
}

/** Unchanged runs longer than 2 × context are folded when "only changes" is on. */
function fold(rows: Row[], collapse: boolean): Item[] {
  if (!collapse) return rows.map((row) => ({ type: "row", row }));
  const items: Item[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "equal") {
      items.push({ type: "row", row: rows[i++] });
      continue;
    }
    let j = i;
    while (j < rows.length && rows[j].kind === "equal") j++;
    const head = i === 0 ? 0 : CONTEXT;
    const tail = j === rows.length ? 0 : CONTEXT;
    if (j - i > head + tail) {
      for (let k = i; k < i + head; k++) items.push({ type: "row", row: rows[k] });
      items.push({ type: "skip", count: j - i - head - tail });
      for (let k = j - tail; k < j; k++) items.push({ type: "row", row: rows[k] });
    } else for (let k = i; k < j; k++) items.push({ type: "row", row: rows[k] });
    i = j;
  }
  return items;
}

const No = ({ n }: { n: number | null }) => <td className="text-muted w-px py-0.5 ps-2 pe-2 text-right align-top whitespace-nowrap select-none">{n ?? ""}</td>;

function InlineRows({ items, ui }: { items: Item[]; ui: Ui }) {
  const { locale } = useI18n();
  const out: ReactNode[] = [];
  items.forEach((it, i) => {
    if (it.type === "skip") {
      out.push(
        <tr key={i} className="bg-surface-2 text-muted">
          <td colSpan={4} className="py-1 text-center font-sans text-xs">
            {plural(locale, it.count, ui.skipped)}
          </td>
        </tr>,
      );
      return;
    }
    const r = it.row;
    if (r.kind === "equal")
      out.push(
        <tr key={i}>
          <No n={r.aNo} />
          <No n={r.bNo} />
          <td className="text-muted w-px px-1 select-none"> </td>
          <td className="py-0.5 pe-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{r.aText}</td>
        </tr>,
      );
    if (r.aNo !== null && r.kind !== "equal")
      out.push(
        <tr key={`${i}a`} className="bg-danger-soft" data-testid="diff-del">
          <No n={r.aNo} />
          <No n={null} />
          <td className="w-px px-1 select-none" aria-label={ui.removedLine}>
            −
          </td>
          <td className="py-0.5 pe-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{r.aSegs ? <Segs segs={r.aSegs} side="a" /> : r.aText}</td>
        </tr>,
      );
    if (r.bNo !== null && r.kind !== "equal")
      out.push(
        <tr key={`${i}b`} className="bg-success-soft" data-testid="diff-ins">
          <No n={null} />
          <No n={r.bNo} />
          <td className="w-px px-1 select-none" aria-label={ui.addedLine}>
            +
          </td>
          <td className="py-0.5 pe-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{r.bSegs ? <Segs segs={r.bSegs} side="b" /> : r.bText}</td>
        </tr>,
      );
  });
  return <>{out}</>;
}

function SplitRows({ items, ui }: { items: Item[]; ui: Ui }) {
  const { locale } = useI18n();
  return (
    <>
      {items.map((it, i) =>
        it.type === "skip" ? (
          <tr key={i} className="bg-surface-2 text-muted">
            <td colSpan={4} className="py-1 text-center font-sans text-xs">
              {plural(locale, it.count, ui.skipped)}
            </td>
          </tr>
        ) : (
          <tr key={i} data-testid={it.row.kind === "equal" ? undefined : "diff-split-change"}>
            <No n={it.row.aNo} />
            <td className={`w-1/2 py-0.5 pe-2 align-top whitespace-pre-wrap [overflow-wrap:anywhere] ${it.row.kind === "change" || it.row.kind === "delete" ? "bg-danger-soft" : it.row.kind === "insert" ? "bg-surface-2" : ""}`}>
              {it.row.aSegs ? <Segs segs={it.row.aSegs} side="a" /> : it.row.aText}
            </td>
            <No n={it.row.bNo} />
            <td className={`w-1/2 py-0.5 pe-2 align-top whitespace-pre-wrap [overflow-wrap:anywhere] ${it.row.kind === "change" || it.row.kind === "insert" ? "bg-success-soft" : it.row.kind === "delete" ? "bg-surface-2" : ""}`}>
              {it.row.bSegs ? <Segs segs={it.row.bSegs} side="b" /> : it.row.bText}
            </td>
          </tr>
        ),
      )}
    </>
  );
}

function SideInput({ label, value, onChange, maxChars, testId }: { label: string; value: string; onChange: (v: string) => void; maxChars: number; testId: string }) {
  const { locale, common } = useI18n();
  const id = useId();
  const fileId = useId();
  const [notice, setNotice] = useState("");
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <label htmlFor={fileId} className="btn btn-secondary min-h-9 cursor-pointer px-3 text-sm">
          <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
        </label>
        <input
          id={fileId}
          type="file"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            const r = await readTextFile(file);
            if (!r.ok) setNotice(r.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
            else {
              setNotice(r.text.length > maxChars ? format(common.textTool.truncated, { chars: maxChars.toLocaleString(locale) }) : "");
              onChange(r.text.slice(0, maxChars));
            }
          }}
        />
      </div>
      <textarea id={id} className="input mt-1 min-h-40 w-full resize-y py-2 font-mono text-sm" value={value} onChange={(e) => onChange(e.target.value.slice(0, maxChars))} spellCheck={false} wrap="off" data-testid={testId} />
      {notice && <p className="text-muted mt-1 text-xs">{notice}</p>}
    </div>
  );
}

export function makeDiffTool(variant: "text" | "code") {
  return function DiffTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["text-diff"]).ui;
    const { locale, common } = useI18n();
    const [a, setA] = useState("");
    const [b, setB] = useState("");
    const [options, setOptions] = useState<DiffOptions>({ ignoreCase: false, whitespace: "exact" });
    const [view, setView] = useState<View>(variant === "code" ? "split" : "inline");
    const [collapse, setCollapse] = useState(variant === "code");
    const [diff, setDiff] = useState<LineDiff | null>(null);
    const [busy, setBusy] = useState(false);
    const [touched, setTouched] = useState(false);
    const wsId = useId();
    const clientRef = useRef<ReturnType<typeof createDiffClient> | null>(null);
    const cancelRef = useRef<() => void>(() => {});

    useEffect(() => {
      clientRef.current = createDiffClient();
      return () => clientRef.current?.dispose();
    }, []);
    useEffect(() => {
      if (touched) recordRecent(slug);
    }, [touched, slug]);

    useEffect(() => {
      const client = clientRef.current;
      if (!client || (!a && !b)) return;
      const controller = new AbortController();
      const busyTimer = setTimeout(() => setBusy(true), 400);
      const start = setTimeout(() => {
        client
          .call("diff", { a, b, options }, { signal: controller.signal })
          .then(setDiff)
          .catch(() => {})
          .finally(() => {
            clearTimeout(busyTimer);
            if (!controller.signal.aborted) setBusy(false);
          });
      }, 200);
      cancelRef.current = () => {
        controller.abort();
        setBusy(false);
      };
      return () => {
        clearTimeout(start);
        clearTimeout(busyTimer);
        controller.abort();
      };
    }, [a, b, options]);

    const shownDiff = a || b ? diff : null;
    const patch = useMemo(() => (shownDiff ? unifiedPatch(shownDiff, ui.fileA, ui.fileB) : ""), [shownDiff, ui.fileA, ui.fileB]);
    const patchUrl = useMemo(() => (patch ? URL.createObjectURL(new Blob([patch], { type: "text/x-diff;charset=utf-8" })) : null), [patch]);
    useEffect(() => () => void (patchUrl && URL.revokeObjectURL(patchUrl)), [patchUrl]);
    const items = useMemo(() => (shownDiff ? fold(shownDiff.rows, collapse) : []), [shownDiff, collapse]);
    const same = shownDiff && shownDiff.added === 0 && shownDiff.removed === 0;

    const set = (fn: (v: string) => void) => (v: string) => {
      fn(v);
      setTouched(true);
    };

    return (
      <div className="space-y-4">
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row">
            <SideInput label={ui.original} value={a} onChange={set(setA)} maxChars={input.maxChars} testId="diff-a" />
            <SideInput label={ui.changed} value={b} onChange={set(setB)} maxChars={input.maxChars} testId="diff-b" />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <button
              type="button"
              className="btn btn-secondary min-h-9 px-3 text-sm"
              onClick={() => {
                setA(b);
                setB(a);
              }}
            >
              <ArrowLeftRight size={16} aria-hidden="true" /> {ui.swap}
            </button>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={options.ignoreCase} onChange={(e) => setOptions({ ...options, ignoreCase: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="diff-ignore-case" />
              {ui.ignoreCase}
            </label>
            <span className="flex items-center gap-2 text-sm">
              <label htmlFor={wsId}>{ui.whitespace}</label>
              <select id={wsId} className="input min-h-9 py-1" value={options.whitespace} onChange={(e) => setOptions({ ...options, whitespace: e.target.value as DiffOptions["whitespace"] })} data-testid="diff-whitespace">
                {(["exact", "trailing", "all"] as const).map((w) => (
                  <option key={w} value={w}>
                    {ui.whitespaceModes[w]}
                  </option>
                ))}
              </select>
            </span>
          </div>
        </div>

        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          {!a && !b ? (
            <p className="text-muted text-sm">{ui.prompt}</p>
          ) : busy || !shownDiff ? (
            <p className="text-muted flex items-center gap-3 text-sm" role="status">
              {ui.comparing}
              {busy && (
                <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => cancelRef.current()}>
                  {common.actions.cancel}
                </button>
              )}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-semibold" data-testid="diff-summary">
                  {same ? (
                    ui.identical
                  ) : (
                    <>
                      <span className="text-success">{plural(locale, shownDiff.added, ui.added)}</span>
                      {", "}
                      <span className="text-danger">{plural(locale, shownDiff.removed, ui.removed)}</span>
                    </>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <fieldset className="flex gap-1">
                    <legend className="sr-only">{ui.view}</legend>
                    {(["inline", "split"] as const).map((v) => (
                      <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`btn min-h-9 px-3 text-sm transition-none ${view === v ? "btn-primary" : "btn-secondary"}`}>
                        {ui.views[v]}
                      </button>
                    ))}
                  </fieldset>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={collapse} onChange={(e) => setCollapse(e.target.checked)} className="accent-[var(--color-accent)] size-4" data-testid="diff-collapse" />
                    {ui.onlyChanges}
                  </label>
                </div>
              </div>
              {same && shownDiff.aFinalNewline !== shownDiff.bFinalNewline && <p className="text-muted text-sm">{ui.newlineOnly}</p>}
              {!same && (
                <div className="border-border overflow-x-auto rounded-lg border">
                  <table className="w-full border-collapse font-mono text-xs sm:text-sm" data-testid="diff-table">
                    <caption className="sr-only">{ui.tableCaption}</caption>
                    <tbody>{view === "inline" ? <InlineRows items={items.slice(0, MAX_ROWS)} ui={ui} /> : <SplitRows items={items.slice(0, MAX_ROWS)} ui={ui} />}</tbody>
                  </table>
                </div>
              )}
              {items.length > MAX_ROWS && <p className="text-muted text-xs">{format(ui.rowLimit, { n: MAX_ROWS.toLocaleString(locale) })}</p>}
              {patch && (
                <div className="flex flex-wrap items-center gap-2">
                  <a href={patchUrl ?? undefined} download={`${ui.fileName}.diff`} className="btn btn-primary min-h-9 px-3 text-sm" data-testid="diff-download">
                    <Download size={16} aria-hidden="true" /> {ui.downloadPatch}
                  </a>
                  <CopyButton text={patch} label={ui.copyPatch} />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  };
}

export const TextDiffTool = makeDiffTool("text");
export const CodeDiffTool = makeDiffTool("code");
