"use client";

/**
 * Compare binary files and inspect archive contents. Both read files in this
 * browser only, and only the parts they need: two files chunk by chunk for the
 * comparison, an archive's directory (ZIP) or headers (TAR) for the listing.
 */
import { CircleAlert, CircleCheck, CircleX, FileIcon, FolderIcon, Link2, LoaderCircle, RotateCcw, Search } from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { detectFormat, flagsOf, list7zBlob, listingCsv, listTarBlob, listZipBlob, ratioOf, summarize, type ArchiveItem, type ArchiveSummary, type Listing } from "./archive-inspect";
import { compareChunk, contextStart, finishCompare, hex2, hexOffset, hexRows, MAX_RANGES, newCompareState, rangesCsv, type CompareResult, type HexRow } from "./binary-compare";

const CHUNK = 4 * 1024 * 1024;
const CONTEXT_BYTES = 48;
const VISIBLE_ROWS = 500;
const MAX_ENTRIES = 50_000;

const fileKey = (f: File | null) => (f ? `${f.name}|${f.size}|${f.lastModified}` : "");

function ProgressLine({ done, total, text, onCancel }: { done: number; total: number; text: string; onCancel: () => void }) {
  const { common } = useI18n();
  return (
    <div className="space-y-2" data-testid="bin-progress">
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={total ? Math.round((done / total) * 100) : 0} aria-valuetext={text} className="bg-surface-2 h-2.5 overflow-hidden rounded-full">
        <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
      </div>
      <div className="flex items-center gap-3">
        <p className="text-muted flex min-w-0 flex-1 items-center gap-2 text-sm" aria-live="polite">
          <LoaderCircle size={16} aria-hidden="true" className="shrink-0 animate-spin" />
          <span className="truncate">{text}</span>
        </p>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {common.actions.cancel}
        </button>
      </div>
    </div>
  );
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="bg-surface-2 rounded-xl px-3 py-2">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="font-semibold tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

/* ------------------------------ Compare files ------------------------------ */

type CompareUi = Messages["tools"]["compare-binary-files"]["ui"];

function Slot({ label, title, file, onFiles, disabled, testId, ui }: { label: string; title: string; file: File | null; onFiles: (files: File[]) => void; disabled: boolean; testId: string; ui: CompareUi }) {
  const { locale } = useI18n();
  return (
    <div className="space-y-2" data-testid={testId}>
      <p className="text-sm font-semibold">{label}</p>
      <FileDropzone title={title} hint={ui.hint} multiple compact={!!file} disabled={disabled} onFiles={onFiles} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid={`${testId}-name`}>
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
    </div>
  );
}

function HexView({ rows, label }: { rows: HexRow[]; label: string }) {
  const cell = (x: number | null, other: number | null) => (
    <span className={x !== other ? "bg-danger-soft text-danger rounded-sm font-bold" : x === null ? "text-muted" : ""}>{x === null ? "··" : hex2(x)}</span>
  );
  return (
    <div className="overflow-x-auto" role="region" aria-label={label} tabIndex={0} data-testid="bin-hex">
      <table className="font-mono text-xs leading-6">
        <tbody>
          {rows.map((row) => (
            <Fragment key={row.offset}>
              <tr>
                <td className="text-muted pr-3">{hexOffset(row.offset)}</td>
                <td className="text-muted pr-2 font-sans font-semibold">A</td>
                {row.a.map((x, i) => (
                  <td key={i} className={`px-0.5 ${i === 8 ? "pl-2" : ""}`}>
                    {cell(x, row.b[i]!)}
                  </td>
                ))}
              </tr>
              <tr className="border-border border-b last:border-0">
                <td />
                <td className="text-muted pr-2 font-sans font-semibold">B</td>
                {row.b.map((x, i) => (
                  <td key={i} className={`px-0.5 ${i === 8 ? "pl-2" : ""}`}>
                    {cell(x, row.a[i]!)}
                  </td>
                ))}
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CompareBinaryTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["compare-binary-files"]).ui;
  const { common, locale } = useI18n();
  const [a, setA] = useState<File | null>(null);
  const [b, setB] = useState<File | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ key: string; r: CompareResult } | null>(null);
  const [context, setContext] = useState<{ key: string; offset: number; rows: HexRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const run = useRef(0);
  const key = a && b ? `${fileKey(a)}#${fileKey(b)}` : "";
  const current = result?.key === key ? result.r : null;
  const shown = context?.key === key ? context : null;
  const big = [a, b].find((f) => f && f.size > input.maxFileBytes);
  const num = new Intl.NumberFormat(locale);

  const pick = useCallback((slot: "a" | "b", files: File[]) => {
    if (!files.length) return;
    if (files.length >= 2) {
      setA(files[0]!);
      setB(files[1]!);
    } else if (slot === "a") setA(files[0]!);
    else setB(files[0]!);
  }, []);
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => pick("a", handed));
  }, [slug, pick]);
  useEffect(() => () => void run.current++, []);

  async function showContext(fa: File, fb: File, k: string, offset: number) {
    const start = contextStart(offset);
    const [x, y] = await Promise.all([fa.slice(start, start + CONTEXT_BYTES).arrayBuffer(), fb.slice(start, start + CONTEXT_BYTES).arrayBuffer()]);
    setContext({ key: k, offset, rows: hexRows(new Uint8Array(x), new Uint8Array(y), start) });
  }

  async function compare() {
    if (!a || !b) return;
    const token = ++run.current;
    const k = key;
    const total = Math.min(a.size, b.size);
    const state = newCompareState();
    setFailed(false);
    setProgress({ done: 0, total });
    try {
      for (let off = 0; off < total; off += CHUNK) {
        const end = Math.min(total, off + CHUNK);
        const [x, y] = await Promise.all([a.slice(off, end).arrayBuffer(), b.slice(off, end).arrayBuffer()]);
        if (run.current !== token) return;
        compareChunk(state, new Uint8Array(x), new Uint8Array(y));
        setProgress({ done: end, total });
      }
      const r = finishCompare(state, a.size, b.size);
      setResult({ key: k, r });
      recordRecent(slug);
      if (r.firstDifference !== null) await showContext(a, b, k, r.firstDifference);
    } catch {
      if (run.current === token) setFailed(true);
    } finally {
      if (run.current === token) setProgress(null);
    }
  }

  const busy = !!progress;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Slot label={ui.fileA} title={ui.dropA} file={a} onFiles={(f) => pick("a", f)} disabled={busy} testId="bin-a" ui={ui} />
        <Slot label={ui.fileB} title={ui.dropB} file={b} onFiles={(f) => pick("b", f)} disabled={busy} testId="bin-b" ui={ui} />
      </div>
      {big && (
        <p role="alert" className="text-danger text-sm">
          {big.name}: {format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) })}
        </p>
      )}
      {progress ? (
        <ProgressLine
          done={progress.done}
          total={progress.total}
          text={format(ui.progress, { done: formatBytes(progress.done, locale), total: formatBytes(progress.total, locale) })}
          onCancel={() => {
            run.current++;
            setProgress(null);
          }}
        />
      ) : (
        <button type="button" className="btn btn-primary px-6" onClick={compare} disabled={!a || !b || !!big} data-testid="bin-run">
          {ui.action}
        </button>
      )}
      {failed && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm font-semibold">
          <CircleAlert size={18} aria-hidden="true" /> {ui.failed}
        </p>
      )}
      {current && a && b && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <p className={`flex items-center gap-2 text-lg font-semibold ${current.identical ? "text-success" : "text-danger"}`} data-testid="bin-verdict">
            {current.identical ? <CircleCheck size={22} aria-hidden="true" /> : <CircleX size={22} aria-hidden="true" />}
            {current.identical ? ui.identical : ui.differ}
          </p>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={ui.sizeA} value={plural(locale, current.sizeA, ui.bytes)} />
            <Stat label={ui.sizeB} value={plural(locale, current.sizeB, ui.bytes)} />
            <Stat label={ui.differing} value={current.common ? `${num.format(current.differing)} · ${new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(current.differing / current.common)}` : "0"} testId="bin-differing" />
            <Stat label={ui.ranges} value={num.format(current.rangeCount)} testId="bin-ranges" />
          </dl>
          {current.sizeA !== current.sizeB && (
            <p className="text-sm" data-testid="bin-size-note">
              {format(current.differing ? ui.sizeDiffers : ui.sizeOnly, { file: current.sizeA > current.sizeB ? ui.fileA : ui.fileB, bytes: plural(locale, Math.abs(current.sizeA - current.sizeB), ui.bytes) })}
            </p>
          )}
          {current.firstDifference !== null && (
            <p className="text-sm" data-testid="bin-first">
              {ui.first}: <span className="font-mono font-semibold">{num.format(current.firstDifference)}</span> <span className="text-muted font-mono">(0x{current.firstDifference.toString(16)})</span>
            </p>
          )}
          {shown && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">{format(ui.context, { offset: `0x${shown.offset.toString(16)}` })}</p>
              <HexView rows={shown.rows} label={format(ui.context, { offset: `0x${shown.offset.toString(16)}` })} />
              <p className="text-muted text-xs">{ui.legend}</p>
            </div>
          )}
          {current.ranges.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">{ui.rangesTitle}</p>
              <ul className="divide-border max-h-72 divide-y overflow-y-auto text-sm" data-testid="bin-range-list">
                {current.ranges.map((r) => (
                  <li key={r.start} className="flex items-center gap-3 py-1.5">
                    <span className="font-mono">0x{r.start.toString(16)}</span>
                    <span className="text-muted flex-1">{plural(locale, r.length, ui.bytes)}</span>
                    <button type="button" className="btn btn-ghost min-h-8 px-2.5 text-sm" onClick={() => void showContext(a, b, key, r.start)} aria-pressed={shown?.offset === r.start}>
                      {ui.show}
                    </button>
                  </li>
                ))}
              </ul>
              {current.rangeCount > current.ranges.length && <p className="text-muted text-xs">{format(plural(locale, current.rangeCount - current.ranges.length, ui.moreRanges), { max: num.format(MAX_RANGES) })}</p>}
              <Output label={ui.csv} text={rangesCsv(current.ranges)} testId="bin-csv" download={{ name: "differences.csv", label: common.actions.download, type: "text/csv;charset=utf-8" }} />
            </div>
          )}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

/* ----------------------------- Inspect archive ----------------------------- */

type InspectUi = Messages["tools"]["inspect-archive-contents"]["ui"];
const ratioText = (r: number, locale: string) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: r < 10 ? 2 : r < 100 ? 1 : 0 }).format(r)}×`;
type Phase = { kind: "empty"; error?: string } | { kind: "reading"; name: string } | { kind: "ready"; listing: Listing; summary: ArchiveSummary };

function Warnings({ s, ui }: { s: ArchiveSummary; ui: InspectUi }) {
  const { locale } = useI18n();
  const items: [number, Parameters<typeof plural>[2], boolean][] = [
    [s.unsafe, ui.warnUnsafe, true],
    [s.highRatio, ui.warnRatio, true],
    [s.encrypted, ui.warnEncrypted, false],
    [s.duplicates, ui.warnDuplicates, false],
    [s.links, ui.infoLinks, false],
  ];
  const shown = items.filter(([n]) => n > 0);
  if (!shown.length) return null;
  return (
    <ul className="space-y-1.5" data-testid="ai-warnings">
      {shown.map(([n, forms, strong], i) => (
        <li key={i} className={`flex items-start gap-2 text-sm ${strong ? "text-warning font-medium" : ""}`}>
          <CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {plural(locale, n, forms)}
        </li>
      ))}
    </ul>
  );
}

function Row({ item, ui, date }: { item: ArchiveItem; ui: InspectUi; date: Intl.DateTimeFormat }) {
  const { locale } = useI18n();
  const flags = flagsOf(item);
  const r = ratioOf(item);
  const Icon = item.kind === "dir" ? FolderIcon : item.kind === "symlink" || item.kind === "hardlink" ? Link2 : FileIcon;
  const badges = [flags.unsafe && ui.badges.unsafe, flags.highRatio && ui.badges.highRatio, flags.encrypted && ui.badges.encrypted].filter(Boolean) as string[];
  return (
    <li className="flex items-start gap-2 py-2" data-kind={item.kind}>
      <Icon size={16} aria-hidden="true" className="text-muted mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-medium break-all">
          {item.name}
          {badges.map((b) => (
            <span key={b} className="bg-warning-soft text-warning ml-2 inline-block rounded px-1.5 py-0.5 text-xs font-normal">
              {b}
            </span>
          ))}
        </p>
        <p className="text-muted text-xs">
          {[
            item.kind === "file" ? formatBytes(item.size, locale) : ui.kinds[item.kind === "other" ? "special" : item.kind],
            item.kind === "file" && item.compressedSize !== null ? format(ui.packed, { size: formatBytes(item.compressedSize, locale) }) + (r && r >= 1.05 ? ` · ${ratioText(r, locale)}` : "") : null,
            item.method,
            item.link ? `→ ${item.link}` : null,
            item.modified ? date.format(item.modified) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    </li>
  );
}

export function InspectArchiveTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["inspect-archive-contents"]).ui;
  const { common, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>({ kind: "empty" });
  const [query, setQuery] = useState("");
  const token = useRef(0);
  const id = useId();

  const open = useCallback(
    async (file: File) => {
      const t = ++token.current;
      setQuery("");
      if (file.size === 0) return setPhase({ kind: "empty", error: common.errors.empty_file });
      if (file.size > input.maxFileBytes) return setPhase({ kind: "empty", error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
      setPhase({ kind: "reading", name: file.name });
      try {
        const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
        const detected = detectFormat(head);
        let listing: Listing;
        if (detected === "tar") listing = await listTarBlob(file, MAX_ENTRIES);
        else if (detected === "zip") listing = await listZipBlob(file, MAX_ENTRIES);
        else if (detected === "gzip" || detected === "bzip2" || detected === "xz") throw new Error(format(ui.compressed, { format: detected.toUpperCase() }));
        else if (detected === "7z") listing = await list7zBlob(file, MAX_ENTRIES);
        else if (detected === "rar") throw new Error(format(ui.otherFormat, { format: "RAR" }));
        else {
          // Self-extracting and prefixed ZIPs start with other data.
          try {
            listing = await listZipBlob(file, MAX_ENTRIES);
          } catch {
            throw new Error(ui.unknownFormat);
          }
        }
        if (token.current !== t) return;
        setPhase({ kind: "ready", listing, summary: summarize(listing) });
        recordRecent(slug);
      } catch (err) {
        if (token.current !== t) return;
        if (err instanceof ToolError) {
          const msg =
            err.code === "too_many_entries"
              ? format(common.errors.too_many_entries, { max: new Intl.NumberFormat(locale).format(MAX_ENTRIES) })
              : err.code === "corrupt_archive"
                ? ui.corrupt
                : err.code === "encrypted"
                  ? ui.namesEncrypted
                  : err.code === "unsupported_method"
                    ? common.errors.unsupported_method
                    : common.errors.unknown;
          setPhase({ kind: "empty", error: msg });
        } else setPhase({ kind: "empty", error: err instanceof Error && err.message ? err.message : common.errors.unknown });
      }
    },
    [common, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void open(handed[0]!));
  }, [slug, open]);

  if (phase.kind !== "ready") {
    return (
      <div className="space-y-4">
        <FileDropzone title={ui.dropTitle} hint={ui.hint} multiple={false} disabled={phase.kind === "reading"} onFiles={(f) => f[0] && void open(f[0])} />
        {phase.kind === "reading" && (
          <p className="text-muted flex items-center gap-2 text-sm" aria-live="polite">
            <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {format(ui.reading, { name: phase.name })}
          </p>
        )}
        {phase.kind === "empty" && phase.error && (
          <p role="alert" className="text-danger flex items-center gap-2 text-sm font-semibold" data-testid="ai-error">
            <CircleAlert size={18} aria-hidden="true" className="shrink-0" /> {phase.error}
          </p>
        )}
      </div>
    );
  }

  const { listing, summary: s } = phase;
  const q = query.trim().toLowerCase();
  const filtered = q ? listing.items.filter((i) => i.name.toLowerCase().includes(q)) : listing.items;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const ratio = s.compressedSize ? s.totalSize / s.compressedSize : null;

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
        <div className="flex flex-wrap items-center gap-2">
          <span className="bg-accent-soft text-accent-text rounded px-2 py-0.5 text-sm font-semibold" data-testid="ai-format">
            {listing.format.toUpperCase()}
          </span>
          <p className="font-semibold" data-testid="ai-counts">
            {plural(locale, s.files, common.counts.files)} · {plural(locale, s.folders, ui.folders)}
          </p>
          <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={() => setPhase({ kind: "empty" })}>
            <RotateCcw size={16} aria-hidden="true" /> {ui.another}
          </button>
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={ui.totalSize} value={formatBytes(s.totalSize, locale)} testId="ai-total" />
          {s.compressedSize !== null && <Stat label={ui.compressedSize} value={formatBytes(s.compressedSize, locale)} testId="ai-compressed" />}
          {ratio !== null && <Stat label={ui.ratio} value={ratioText(ratio, locale)} />}
          {s.methods.length > 0 && <Stat label={ui.methods} value={s.methods.join(", ")} />}
        </dl>
        {listing.items.length === 0 ? <p className="text-muted text-sm">{ui.emptyArchive}</p> : <Warnings s={s} ui={ui} />}
      </div>
      {listing.items.length > 0 && (
        <div className="card space-y-3 p-4 sm:p-5">
          <label htmlFor={id} className="block text-sm font-semibold">
            {ui.filter}
          </label>
          <div className="relative">
            <Search size={18} className="text-muted pointer-events-none absolute top-1/2 left-3 -translate-y-1/2" aria-hidden="true" />
            <input id={id} type="search" className="input w-full pl-10" value={query} onChange={(e) => setQuery(e.target.value.slice(0, 500))} autoComplete="off" spellCheck={false} data-testid="ai-filter" />
          </div>
          <ul className="divide-border max-h-[32rem] divide-y overflow-y-auto text-sm" data-testid="ai-list">
            {filtered.slice(0, VISIBLE_ROWS).map((item, i) => (
              <Row key={i} item={item} ui={ui} date={date} />
            ))}
          </ul>
          {filtered.length > VISIBLE_ROWS && <p className="text-muted text-xs">{plural(locale, filtered.length - VISIBLE_ROWS, ui.moreRows)}</p>}
          {q && filtered.length === 0 && <p className="text-muted text-sm">{ui.noMatch}</p>}
          <Output label={ui.csv} text={listingCsv(listing)} testId="ai-csv" download={{ name: "archive-contents.csv", label: common.actions.download, type: "text/csv;charset=utf-8" }} />
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
