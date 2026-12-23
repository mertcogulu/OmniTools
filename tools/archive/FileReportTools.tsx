"use client";

/**
 * File checksum list, checksum verification, duplicate finder and size
 * analyzer. Files and folders are read only in this browser: hashes run in the
 * hash worker one file at a time, and the size analyzer reads names and sizes only.
 */
import { CircleAlert, CircleCheck, CircleHelp, CircleX, FileUp, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { relativePath } from "@/lib/validation/relative-path";
import { createHashClient } from "@/tools/security/client";
import { MAX_HASH_FILE_BYTES, STREAMING_ALGORITHMS, toHex, type HashAlgorithm } from "@/tools/security/hash";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { analyzeSizes, duplicateGroups, formatSums, matchFiles, parseSums, sameSizeCandidates, sizesCsv, type SumEntry } from "./file-report";

type C = Messages["common"]["fileReport"];

interface Item {
  id: string;
  file: File;
  path: string;
  size: number;
}

const VISIBLE_ROWS = 200;
let counter = 0;

/** Picked files (one by one, folders or handed off from the home page), capped at maxFiles. */
export function usePicked(slug: string, input: ToolUiProps["input"]) {
  const { common, locale } = useI18n();
  const maxFiles = input.maxFiles;
  const [items, setItems] = useState<Item[]>([]);
  const [capped, setCapped] = useState(false);
  const add = useCallback(
    (files: File[]) => {
      setItems((list) => {
        const room = Math.max(0, maxFiles - list.length);
        setCapped(files.length > room);
        return [...list, ...files.slice(0, room).map((file) => ({ id: `f${++counter}`, file, path: relativePath(file), size: file.size }))];
      });
    },
    [maxFiles],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => add(handed));
  }, [slug, add]);
  const clear = () => {
    setItems([]);
    setCapped(false);
  };
  const total = items.reduce((n, i) => n + i.size, 0);
  const bigFile = items.find((i) => i.size > input.maxFileBytes);
  const blocked = bigFile
    ? `${bigFile.path}: ${format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) })}`
    : total > input.maxTotalBytes
      ? format(common.errors.total_too_large, { size: formatBytes(input.maxTotalBytes, locale) })
      : null;
  return { items, add, clear, capped, blocked };
}

type Progress = { done: number; total: number; file: string } | null;

/** Hash files one after another in the worker, reporting bytes done across all of them. */
function useHasher() {
  const clientRef = useRef<ReturnType<typeof createHashClient> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<Progress>(null);
  useEffect(() => {
    const client = createHashClient();
    clientRef.current = client;
    return () => {
      abortRef.current?.abort();
      client.dispose();
    };
  }, []);
  async function hashAll<T extends { file: File; path: string }>(list: T[], algorithmOf: (item: T) => HashAlgorithm): Promise<Map<T, string> | null> {
    const client = clientRef.current;
    if (!client) return null;
    const controller = new AbortController();
    abortRef.current = controller;
    const total = list.reduce((n, i) => n + i.file.size, 0);
    let before = 0;
    const out = new Map<T, string>();
    try {
      for (const item of list) {
        setProgress({ done: before, total, file: item.path });
        const bytes = await client.call("hashFile", { file: item.file, algorithm: algorithmOf(item) }, { signal: controller.signal, onProgress: (done) => setProgress({ done: before + done, total, file: item.path }) });
        out.set(item, toHex(bytes));
        before += item.file.size;
      }
      return out;
    } catch (err) {
      if (ToolError.from(err).code === "aborted") return null;
      throw err;
    } finally {
      setProgress(null);
    }
  }
  return { progress, hashAll, cancel: () => abortRef.current?.abort() };
}

function ProgressBar({ progress, onCancel, c }: { progress: NonNullable<Progress>; onCancel: () => void; c: C }) {
  const { locale, common } = useI18n();
  const text = format(c.hashing, { done: formatBytes(progress.done, locale), total: formatBytes(progress.total, locale) });
  return (
    <div className="space-y-2" data-testid="fr-progress">
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.total ? Math.round((progress.done / progress.total) * 100) : 0} aria-valuetext={text} className="bg-surface-2 h-2.5 overflow-hidden rounded-full">
        <div className="bg-accent h-full rounded-full transition-[width]" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
      </div>
      <div className="flex items-center gap-3">
        <p className="text-muted flex min-w-0 flex-1 items-center gap-2 text-sm" aria-live="polite">
          <LoaderCircle size={16} aria-hidden="true" className="shrink-0 animate-spin" />
          <span className="truncate">
            {text} · {progress.file}
          </span>
        </p>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>
          {common.actions.cancel}
        </button>
      </div>
    </div>
  );
}

export function Picker({ picked, c, title, disabled }: { picked: ReturnType<typeof usePicked>; c: C; title: string; disabled?: boolean }) {
  const { locale, common } = useI18n();
  const total = picked.items.reduce((n, i) => n + i.size, 0);
  return (
    <>
      <FileDropzone title={title} folderButtonLabel={c.addFolder} hint={c.anyFile} compact={picked.items.length > 0} disabled={disabled} onFiles={picked.add} />
      {picked.capped && (
        <p role="status" className="bg-surface-2 flex items-center gap-2 rounded-xl px-4 py-3 text-sm">
          <CircleAlert size={18} aria-hidden="true" className="shrink-0" /> {common.errors.too_many_files}
        </p>
      )}
      {picked.blocked && (
        <p role="alert" className="text-danger text-sm" data-testid="fr-blocked">
          {picked.blocked}
        </p>
      )}
      {picked.items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium" data-testid="fr-summary">
            {plural(locale, picked.items.length, common.counts.files)} · {formatBytes(total, locale)}
          </p>
          <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={picked.clear} disabled={disabled}>
            {common.actions.clearAll}
          </button>
        </div>
      )}
    </>
  );
}

function Failed({ c }: { c: C }) {
  return (
    <p role="alert" className="text-danger flex items-center gap-2 text-sm font-semibold">
      <CircleAlert size={18} aria-hidden="true" /> {c.failed}
    </p>
  );
}

const SUMS_NAME: Record<HashAlgorithm, string> = { MD5: "MD5SUMS.txt", "SHA-1": "SHA1SUMS.txt", "SHA-256": "SHA256SUMS.txt", "SHA-512": "SHA512SUMS.txt" };
const ALGORITHMS: HashAlgorithm[] = ["SHA-256", "SHA-512", "SHA-1", "MD5"];
const tooBigFor = (algorithm: HashAlgorithm, size: number) => !STREAMING_ALGORITHMS.includes(algorithm) && size > MAX_HASH_FILE_BYTES;

/* ------------------------------ Checksum list ------------------------------ */

export function FileChecksumTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["file-sha-256-checksum"]).ui;
  const { common, locale } = useI18n();
  const c = common.fileReport;
  const picked = usePicked(slug, input);
  const hasher = useHasher();
  const [algorithm, setAlgorithm] = useState<HashAlgorithm>("SHA-256");
  const [style, setStyle] = useState<"gnu" | "bsd">("gnu");
  const [result, setResult] = useState<{ key: string; rows: { path: string; hex: string }[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const ids = { alg: useId(), style: useId() };
  const key = `${algorithm}|${picked.items.map((i) => i.id).join(",")}`;
  const rows = result?.key === key ? result.rows : null;
  const big = picked.items.find((i) => tooBigFor(algorithm, i.size));

  async function run() {
    setFailed(false);
    try {
      const map = await hasher.hashAll(picked.items, () => algorithm);
      if (!map) return;
      setResult({ key, rows: picked.items.map((i) => ({ path: i.path, hex: map.get(i)! })) });
      recordRecent(slug);
    } catch {
      setFailed(true);
    }
  }

  return (
    <div className="space-y-4">
      <Picker picked={picked} c={c} title={ui.dropTitle} disabled={!!hasher.progress} />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4 sm:p-5">
        <div>
          <label htmlFor={ids.alg} className="block text-sm font-semibold">
            {c.algorithm}
          </label>
          <select id={ids.alg} className="input mt-1" value={algorithm} onChange={(e) => setAlgorithm(e.target.value as HashAlgorithm)} data-testid="fr-algorithm">
            {ALGORITHMS.map((a) => (
              <option key={a} value={a}>
                {a === "MD5" || a === "SHA-1" ? format(c.legacy, { name: a }) : a}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={ids.style} className="block text-sm font-semibold">
            {ui.style}
          </label>
          <select id={ids.style} className="input mt-1" value={style} onChange={(e) => setStyle(e.target.value as "gnu" | "bsd")} data-testid="fr-style">
            <option value="gnu">{ui.styles.gnu}</option>
            <option value="bsd">{ui.styles.bsd}</option>
          </select>
        </div>
        {!hasher.progress && (
          <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!picked.items.length || !!big || !!picked.blocked} data-testid="fr-run">
            {ui.action}
          </button>
        )}
      </div>
      {big && (
        <p role="alert" className="text-danger text-sm">
          {format(c.tooBig, { name: big.path, size: formatBytes(MAX_HASH_FILE_BYTES, locale), algorithm })}
        </p>
      )}
      {hasher.progress && <ProgressBar progress={hasher.progress} onCancel={hasher.cancel} c={c} />}
      {failed && <Failed c={c} />}
      {rows && (
        <div className="card space-y-3 p-4 sm:p-5">
          <Output label={ui.output} text={formatSums(rows, algorithm, style)} testId="fr-sums" download={{ name: SUMS_NAME[algorithm], label: common.actions.download }} />
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

/* --------------------------------- Verify ---------------------------------- */

type Verdict = { entry: SumEntry; path: string | null; state: "ok" | "bad" | "missing"; actual?: string };

export function VerifyChecksumTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["verify-file-checksum"]).ui;
  const { common, locale } = useI18n();
  const c = common.fileReport;
  const picked = usePicked(slug, input);
  const hasher = useHasher();
  const [expected, setExpected] = useState("");
  const [result, setResult] = useState<{ key: string; verdicts: Verdict[]; extra: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const listRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const parsed = parseSums(expected);
  const key = `${expected}|${picked.items.map((i) => i.id).join(",")}`;
  const current = result?.key === key ? result : null;
  const pairs = matchFiles(parsed.entries, picked.items);
  const big = pairs.find((p) => p.file && tooBigFor(p.entry.algorithm, p.file.size));

  async function run() {
    setFailed(false);
    const withFile = pairs.filter((p): p is { entry: SumEntry; file: Item } => p.file !== null);
    try {
      const jobs = withFile.map((p) => ({ ...p, path: p.file.path, file: p.file.file }));
      const map = await hasher.hashAll(jobs, (j) => j.entry.algorithm);
      if (!map) return;
      const verdicts: Verdict[] = pairs.map((p) => {
        const job = jobs.find((j) => j.entry === p.entry);
        if (!job) return { entry: p.entry, path: null, state: "missing" };
        const actual = map.get(job)!;
        return { entry: p.entry, path: job.path, state: actual === p.entry.hex ? "ok" : "bad", actual };
      });
      const used = new Set(withFile.map((p) => p.file.id));
      setResult({ key, verdicts, extra: picked.items.filter((i) => !used.has(i.id)).map((i) => i.path) });
      recordRecent(slug);
    } catch {
      setFailed(true);
    }
  }

  const counts = current ? { ok: current.verdicts.filter((v) => v.state === "ok").length, bad: current.verdicts.filter((v) => v.state === "bad").length, missing: current.verdicts.filter((v) => v.state === "missing").length } : null;
  const icon: Record<Verdict["state"], ReactNode> = {
    ok: <CircleCheck size={18} className="text-success shrink-0" aria-hidden="true" />,
    bad: <CircleX size={18} className="text-danger shrink-0" aria-hidden="true" />,
    missing: <CircleHelp size={18} className="text-muted shrink-0" aria-hidden="true" />,
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="text-sm font-semibold">
            {ui.expected}
          </label>
          <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={() => listRef.current?.click()}>
            <FileUp size={16} aria-hidden="true" /> {ui.openList}
          </button>
          <input
            ref={listRef}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            accept=".sha256,.sha512,.sha1,.md5,.txt,.sum,text/plain"
            data-testid="fr-list-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f && f.size <= input.maxFileBytes && f.size < 10 * 1024 * 1024) void f.text().then(setExpected);
            }}
          />
        </div>
        <textarea id={id} className="input min-h-28 w-full font-mono text-sm" rows={4} value={expected} onChange={(e) => setExpected(e.target.value.slice(0, 2_000_000))} placeholder={ui.placeholder} spellCheck={false} data-testid="fr-expected" />
        <p className="text-muted text-xs" data-testid="fr-parsed">
          {parsed.entries.length ? format(plural(locale, parsed.entries.length, ui.parsed), { algorithms: [...new Set(parsed.entries.map((e) => e.algorithm))].join(", ") }) : ui.formats}
          {parsed.invalid > 0 && <> · {plural(locale, parsed.invalid, ui.invalid)}</>}
        </p>
      </div>
      <Picker picked={picked} c={c} title={ui.dropTitle} disabled={!!hasher.progress} />
      {!hasher.progress && (
        <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!parsed.entries.length || !pairs.some((p) => p.file) || !!big || !!picked.blocked} data-testid="fr-run">
          {ui.action}
        </button>
      )}
      {parsed.entries.length > 0 && picked.items.length > 0 && !pairs.some((p) => p.file) && <p className="text-warning text-sm">{ui.noMatch}</p>}
      {big?.file && (
        <p role="alert" className="text-danger text-sm">
          {format(c.tooBig, { name: big.file.path, size: formatBytes(MAX_HASH_FILE_BYTES, locale), algorithm: big.entry.algorithm })}
        </p>
      )}
      {hasher.progress && <ProgressBar progress={hasher.progress} onCancel={hasher.cancel} c={c} />}
      {failed && <Failed c={c} />}
      {current && counts && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className={`flex items-center gap-2 text-lg font-semibold ${counts.bad ? "text-danger" : counts.ok ? "text-success" : ""}`} data-testid="fr-verdict">
            {counts.bad ? <CircleX size={22} aria-hidden="true" /> : <CircleCheck size={22} aria-hidden="true" />}
            {counts.bad ? plural(locale, counts.bad, ui.someBad) : plural(locale, counts.ok, ui.allOk)}
          </p>
          {counts.missing > 0 && <p className="text-muted text-sm">{plural(locale, counts.missing, ui.missing)}</p>}
          <ul className="divide-border max-h-96 divide-y overflow-y-auto text-sm" data-testid="fr-results">
            {current.verdicts.slice(0, VISIBLE_ROWS).map((v, i) => (
              <li key={i} className="flex items-start gap-2 py-2" data-state={v.state}>
                {icon[v.state]}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{v.path ?? (v.entry.path || ui.unnamed)}</p>
                  <p className="text-muted text-xs">{ui.states[v.state]}</p>
                  {v.state === "bad" && (
                    <p className="font-mono text-xs break-all">
                      {ui.expectedShort}: {v.entry.hex}
                      <br />
                      {ui.actualShort}: {v.actual}
                    </p>
                  )}
                </div>
                <span className="text-muted shrink-0 text-xs">{v.entry.algorithm}</span>
              </li>
            ))}
          </ul>
          {current.extra.length > 0 && <p className="text-muted text-sm">{format(ui.extra, { files: current.extra.slice(0, 20).join(", ") + (current.extra.length > 20 ? "…" : "") })}</p>}
        </div>
      )}
    </div>
  );
}

/* ------------------------------- Duplicates -------------------------------- */

export function DuplicateFilesTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["find-duplicate-files"]).ui;
  const { common, locale } = useI18n();
  const c = common.fileReport;
  const picked = usePicked(slug, input);
  const hasher = useHasher();
  const [result, setResult] = useState<{ key: string; report: ReturnType<typeof duplicateGroups<Item>>; hashed: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const key = picked.items.map((i) => i.id).join(",");
  const current = result?.key === key ? result : null;

  async function run() {
    setFailed(false);
    const candidates = sameSizeCandidates(picked.items);
    try {
      const map = await hasher.hashAll(candidates, () => "SHA-256");
      if (!map) return;
      setResult({ key, report: duplicateGroups(candidates.map((file) => ({ file, hex: map.get(file)! }))), hashed: candidates.length });
      recordRecent(slug);
    } catch {
      setFailed(true);
    }
  }

  const reportText = current
    ? current.report.groups.map((g) => `# ${format(ui.groupTitle, { count: g.files.length, size: formatBytes(g.size, locale) })} · SHA-256 ${g.hex}\n${g.files.map((f) => f.path).join("\n")}`).join("\n\n") + (current.report.groups.length ? "\n" : "")
    : "";

  return (
    <div className="space-y-4">
      <Picker picked={picked} c={c} title={ui.dropTitle} disabled={!!hasher.progress} />
      {!hasher.progress && (
        <button type="button" className="btn btn-primary px-6" onClick={run} disabled={picked.items.length < 2 || !!picked.blocked} data-testid="fr-run">
          {ui.action}
        </button>
      )}
      {hasher.progress && <ProgressBar progress={hasher.progress} onCancel={hasher.cancel} c={c} />}
      {failed && <Failed c={c} />}
      {current && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-lg font-semibold" data-testid="fr-dup-summary">
            {current.report.groups.length ? format(ui.found, { groups: plural(locale, current.report.groups.length, ui.groups), size: formatBytes(current.report.wasted, locale) }) : ui.none}
          </p>
          <p className="text-muted text-xs">{format(ui.method, { hashed: plural(locale, current.hashed, common.counts.files) })}</p>
          {current.report.groups.length > 0 && (
            <>
              <ul className="space-y-3" data-testid="fr-groups">
                {current.report.groups.slice(0, VISIBLE_ROWS).map((g) => (
                  <li key={`${g.size}:${g.hex}`} className="border-border rounded-xl border p-3">
                    <p className="text-sm font-semibold">{format(ui.groupTitle, { count: g.files.length, size: formatBytes(g.size, locale) })}</p>
                    <ul className="mt-1 text-sm">
                      {g.files.map((f) => (
                        <li key={f.id} className="truncate" title={f.path}>
                          {f.path}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
              <Output label={ui.report} text={reportText} testId="fr-dup-report" download={{ name: "duplicates.txt", label: common.actions.download }} />
            </>
          )}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------- Sizes ---------------------------------- */

export function FileSizeTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["file-size-analyzer"]).ui;
  const { common, locale } = useI18n();
  const c = common.fileReport;
  const picked = usePicked(slug, input);
  const report = picked.items.length && !picked.blocked ? analyzeSizes(picked.items) : null;
  useEffect(() => {
    if (picked.items.length) recordRecent(slug);
  }, [picked.items.length, slug]);

  const table = (title: string, rows: { key: string; files: number; bytes: number }[], empty: string, testId: string) => (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
      <table className="w-full min-w-[20rem] text-sm" data-testid={testId}>
        <caption className="mb-1 text-left font-semibold">{title}</caption>
        <thead>
          <tr className="text-muted text-left text-xs">
            <th scope="col" className="py-1 pr-3 font-semibold">
              {ui.name}
            </th>
            <th scope="col" className="py-1 pr-3 text-right font-semibold">
              {ui.files}
            </th>
            <th scope="col" className="py-1 pr-3 text-right font-semibold">
              {ui.size}
            </th>
            <th scope="col" className="w-1/4 py-1 font-semibold">
              <span className="sr-only">{ui.share}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 50).map((r) => {
            const share = report!.bytes ? r.bytes / report!.bytes : 0;
            return (
              <tr key={r.key} className="border-border border-t">
                <th scope="row" className="max-w-[16rem] truncate py-1.5 pr-3 text-left font-medium" title={r.key || empty}>
                  {r.key || empty}
                </th>
                <td className="py-1.5 pr-3 text-right tabular-nums">{r.files.toLocaleString(locale)}</td>
                <td className="py-1.5 pr-3 text-right whitespace-nowrap tabular-nums">{formatBytes(r.bytes, locale)}</td>
                <td className="py-1.5">
                  <div className="flex items-center gap-2">
                    <div className="bg-surface-2 h-2 flex-1 overflow-hidden rounded-full" aria-hidden="true">
                      <div className="bg-accent h-full rounded-full" style={{ width: `${share * 100}%` }} />
                    </div>
                    <span className="text-muted w-12 text-right text-xs tabular-nums">{(share * 100).toLocaleString(locale, { maximumFractionDigits: 1 })}%</span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-4">
      <Picker picked={picked} c={c} title={ui.dropTitle} />
      {report && (
        <div className="card space-y-5 p-4 sm:p-5" aria-live="polite">
          <p className="text-lg font-semibold" data-testid="fr-size-total">
            {format(ui.total, { files: plural(locale, report.files, common.counts.files), size: formatBytes(report.bytes, locale) })}
            {report.empty > 0 && <span className="text-muted text-sm font-normal"> · {plural(locale, report.empty, ui.empty)}</span>}
          </p>
          {table(ui.byType, report.byExtension, ui.noExtension, "fr-by-type")}
          {table(ui.byFolder, report.byFolder, ui.topLevel, "fr-by-folder")}
          <div>
            <h2 className="mb-1 text-sm font-semibold">{ui.largest}</h2>
            <ol className="divide-border divide-y text-sm" data-testid="fr-largest">
              {report.largest.map((f) => (
                <li key={f.id} className="flex gap-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate" title={f.path}>
                    {f.path}
                  </span>
                  <span className="text-muted shrink-0 tabular-nums">{formatBytes(f.size, locale)}</span>
                </li>
              ))}
            </ol>
          </div>
          <Output label={ui.csv} text={sizesCsv(picked.items)} testId="fr-size-csv" download={{ name: "file-sizes.csv", label: common.actions.download, type: "text/csv;charset=utf-8" }} />
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
