"use client";

/**
 * Split a file into parts, join parts back, and rename many files at once.
 * Parts and joined files are Blob slices and concatenations, so nothing is
 * copied in memory; renamed files are zipped (stored) in the archive worker
 * or written straight into a folder the user picks.
 */
import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, Download, FileIcon, FolderDown, LoaderCircle, RotateCcw, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { DEFAULT_RULES, renameAll, renameCsv, sortFiles, type RenameRules, type SortOrder } from "./bulk-rename";
import { createArchiveClient } from "./client";
import { Picker, usePicked } from "./FileReportTools";
import { canPickFolder, downloadBlob, pickFolder, writeToFolder } from "./save-folder";
import { joinCommands, MAX_PARTS, partName, planJoin, planSplit, type SplitMode } from "./split-join";

const UNITS = { KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 } as const;
type Unit = keyof typeof UNITS;
const PRESETS: { value: number; unit: Unit }[] = [
  { value: 10, unit: "MB" },
  { value: 25, unit: "MB" },
  { value: 100, unit: "MB" },
  { value: 1, unit: "GB" },
];
const VISIBLE_ROWS = 200;

type SaveState = { kind: "idle"; note?: string } | { kind: "saving"; done: number; total: number };

/** "Save all to a folder" where the browser can, with progress and a summary line. */
function useFolderSave(id: string) {
  const { common, locale } = useI18n();
  const t = common.zipTool;
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    queueMicrotask(() => setSupported(canPickFolder()));
    return () => abortRef.current?.abort();
  }, []);
  const save = async (items: { path: string; blob: Blob }[]) => {
    const root = await pickFolder(id);
    if (!root) return;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const { written, failed } = await writeToFolder(root, items, (done, total) => setState({ kind: "saving", done, total }), controller.signal);
      setState({ kind: "idle", note: format(failed ? t.savedWithErrors : t.saved, { files: plural(locale, written, common.counts.files), folder: root.name, failed }) });
    } catch (err) {
      setState({ kind: "idle", note: ToolError.from(err).code === "aborted" ? common.errors.aborted : common.errors.unknown });
    } finally {
      abortRef.current = null;
    }
  };
  const cancel = useCallback(() => abortRef.current?.abort(), []);
  const reset = useCallback(() => setState({ kind: "idle" }), []);
  return { supported, state, save, cancel, reset };
}

function SaveProgress({ state, onCancel }: { state: Extract<SaveState, { kind: "saving" }>; onCancel: () => void }) {
  const { common, locale } = useI18n();
  const text = format(common.zipTool.savingProgress, { done: formatBytes(state.done, locale), total: formatBytes(state.total, locale) });
  return (
    <div className="flex items-center gap-3">
      <p className="text-muted flex flex-1 items-center gap-2 text-sm" aria-live="polite">
        <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {text}
      </p>
      <button type="button" className="btn btn-secondary" onClick={onCancel}>
        {common.actions.cancel}
      </button>
    </div>
  );
}

function ErrorLine({ text, testId }: { text: string; testId: string }) {
  return (
    <p role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{text}</span>
    </p>
  );
}

/* ------------------------------- Split file ------------------------------- */

export function SplitFileTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["split-binary-file"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [by, setBy] = useState<SplitMode["by"]>("size");
  const [value, setValue] = useState("25");
  const [unit, setUnit] = useState<Unit>("MB");
  const [count, setCount] = useState("4");
  const [done, setDone] = useState(false);
  const folder = useFolderSave("tulyra-split");
  const resetFolder = folder.reset;

  const pick = useCallback(
    (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setDone(false);
      resetFolder();
    },
    [resetFolder],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => pick(handed[0]));
  }, [slug, pick]);

  const mode: SplitMode = by === "size" ? { by, bytes: Number(value.replace(",", ".")) * UNITS[unit] } : { by, count: Number(count) };
  const plan = file && file.size > 0 ? planSplit(file.size, mode) : null;
  const parts = plan?.ok ? plan.parts.map((p) => ({ ...p, name: partName(file!.name, p.index, plan.parts.length), blob: file!.slice(p.start, p.end) })) : [];
  const planError = !file
    ? null
    : file.size === 0
      ? common.errors.empty_file
      : file.size > input.maxFileBytes
        ? format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) })
        : plan && !plan.ok
          ? format(ui.errors[plan.reason], { min: formatBytes(1024, locale), max: MAX_PARTS.toLocaleString(locale) })
          : null;
  const commands = file && parts.length ? joinCommands(file.name, parts.length) : null;

  const saving = folder.state.kind === "saving";
  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} hint={ui.hint} multiple={false} compact={!!file} disabled={saving} onFiles={(f) => pick(f[0])} />
      {file && (
        <p className="flex items-center gap-2 text-sm" data-testid="sp-file">
          <FileIcon size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted shrink-0">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {file && file.size > 0 && file.size <= input.maxFileBytes && !done && (
        <div className="card space-y-4 p-4 sm:p-5">
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">{ui.splitBy}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {(["size", "count"] as const).map((b) => (
                <label key={b} className="flex items-center gap-2 text-sm">
                  <input type="radio" name={`${id}-by`} checked={by === b} onChange={() => setBy(b)} className="accent-[var(--color-accent)] size-4" />
                  {ui.by[b]}
                </label>
              ))}
            </div>
          </fieldset>
          {by === "size" ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-sm font-medium">
                  {ui.partSize}
                  <input type="number" min={1} step="any" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="input mt-1 block w-32" data-testid="sp-size" />
                </label>
                <label className="text-sm font-medium">
                  <span className="sr-only">{ui.unit}</span>
                  <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)} className="input block" data-testid="sp-unit">
                    {(Object.keys(UNITS) as Unit[]).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                {PRESETS.map((p) => (
                  <button
                    key={`${p.value}${p.unit}`}
                    type="button"
                    className="btn btn-ghost min-h-9 px-2.5 text-sm"
                    aria-pressed={value === String(p.value) && unit === p.unit}
                    onClick={() => {
                      setValue(String(p.value));
                      setUnit(p.unit);
                    }}
                  >
                    {formatBytes(p.value * UNITS[p.unit], locale)}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <label className="block text-sm font-medium">
              {ui.parts}
              <input type="number" min={2} max={MAX_PARTS} step={1} value={count} onChange={(e) => setCount(e.target.value)} className="input mt-1 block w-32" data-testid="sp-count" />
            </label>
          )}
          {planError ? (
            <ErrorLine text={planError} testId="sp-error" />
          ) : (
            plan?.ok && (
              <p className="text-sm" aria-live="polite" data-testid="sp-preview">
                {format(plural(locale, plan.parts.length, ui.preview), { size: formatBytes(plan.partSize, locale) })}
              </p>
            )
          )}
          <button type="button" className="btn btn-primary px-6" disabled={!plan?.ok} onClick={() => {
              setDone(true);
              recordRecent(slug);
            }} data-testid="sp-run">
            {ui.action}
          </button>
        </div>
      )}
      {done && file && parts.length > 0 && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <CircleCheck size={24} aria-hidden="true" className="text-success shrink-0" />
            <div>
              <h2 className="text-lg font-bold">{plural(locale, parts.length, ui.resultTitle)}</h2>
              <p className="text-muted text-sm">{ui.resultHint}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            {folder.supported ? (
              <button type="button" className="btn btn-primary" disabled={saving} onClick={() => void folder.save(parts.map((p) => ({ path: p.name, blob: p.blob })))} data-testid="sp-save-all">
                <FolderDown size={18} aria-hidden="true" /> {common.zipTool.saveAll}
              </button>
            ) : (
              <p className="text-muted text-sm">{ui.noFolder}</p>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => setDone(false)}>
              <RotateCcw size={18} aria-hidden="true" /> {ui.change}
            </button>
          </div>
          {folder.state.kind === "saving" && <SaveProgress state={folder.state} onCancel={folder.cancel} />}
          {folder.state.kind === "idle" && folder.state.note && (
            <p role="status" className="text-sm font-medium">
              {folder.state.note}
            </p>
          )}
          <ol className="divide-border divide-y text-sm" data-testid="sp-parts">
            {parts.slice(0, VISIBLE_ROWS).map((p) => (
              <li key={p.index} className="flex items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{p.name}</span>
                <span className="text-muted shrink-0 tabular-nums">{formatBytes(p.end - p.start, locale)}</span>
                <button type="button" className="btn btn-ghost min-h-9 px-2" onClick={() => downloadBlob(p.blob, p.name)} aria-label={format(common.zipTool.downloadEntry, { name: p.name })} data-testid="sp-part">
                  <Download size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
          {parts.length > VISIBLE_ROWS && <p className="text-muted text-sm">{format(ui.moreParts, { count: (parts.length - VISIBLE_ROWS).toLocaleString(locale) })}</p>}
          {commands?.unix && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold">{ui.joinTitle}</h3>
              <p className="text-muted text-sm">{ui.joinHint}</p>
              {commands.windows && <Output label="Windows (cmd)" text={commands.windows} testId="sp-cmd-windows" />}
              <Output label="macOS, Linux" text={commands.unix} testId="sp-cmd-unix" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------- Join parts ------------------------------- */

let partCounter = 0;

export function JoinFilesTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["join-binary-file-chunks"]).ui;
  const { common, locale } = useI18n();
  const nameId = useId();
  const [items, setItems] = useState<{ id: string; file: File }[]>([]);
  const [name, setName] = useState("");
  const [result, setResult] = useState<{ url: string; name: string; size: number } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const add = useCallback(
    (files: File[]) => {
      setResult(null);
      setItems((list) => {
        const next = [...list, ...files.map((file) => ({ id: `p${++partCounter}`, file }))].slice(0, input.maxFiles);
        const plan = planJoin(next, (i) => i.file.name);
        setName(plan.base);
        return plan.ordered;
      });
    },
    [input.maxFiles],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => add(handed));
  }, [slug, add]);
  const resultUrl = result?.url;
  useEffect(() => {
    if (!resultUrl) return;
    headingRef.current?.focus();
    return () => URL.revokeObjectURL(resultUrl);
  }, [resultUrl]);

  const plan = useMemo(() => planJoin(items, (i) => i.file.name), [items]);
  const total = items.reduce((n, i) => n + i.file.size, 0);
  const blocked = total > input.maxTotalBytes ? format(common.errors.total_too_large, { size: formatBytes(input.maxTotalBytes, locale) }) : null;
  const warnings = [
    plan.missing.length > 0 && format(ui.warnings.missing, { list: plan.missing.slice(0, 20).join(", ") + (plan.missing.length > 20 ? "…" : "") }),
    plan.duplicates.length > 0 && format(ui.warnings.duplicates, { list: plan.duplicates.join(", ") }),
    plan.mixed && ui.warnings.mixed,
    plan.startsLate && ui.warnings.startsLate,
    plan.unnumbered > 0 && plural(locale, plan.unnumbered, ui.warnings.unnumbered),
  ].filter((w): w is string => typeof w === "string");

  const move = (index: number, by: -1 | 1) =>
    setItems((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(index + by, 0, item!);
      return next;
    });

  const join = () => {
    const blob = new Blob(items.map((i) => i.file));
    const out = sanitizeFileName(name || plan.base, ".tmp", "joined").slice(0, -4);
    setResult({ url: URL.createObjectURL(blob), name: out, size: blob.size });
    recordRecent(slug);
  };

  if (result)
    return (
      <div className="card p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <CircleCheck size={28} aria-hidden="true" className="text-success shrink-0" />
          <div className="min-w-0">
            <h2 ref={headingRef} tabIndex={-1} className="text-xl font-bold outline-none">
              {ui.resultTitle}
            </h2>
            <p className="text-muted mt-1 break-all" data-testid="result-summary">
              {result.name} · {formatBytes(result.size, locale)} · {plural(locale, items.length, ui.partsCount)}
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href={result.url} download={result.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setResult(null);
              setItems([]);
            }}
          >
            <RotateCcw size={18} aria-hidden="true" /> {common.actions.startOver}
          </button>
        </div>
      </div>
    );

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} hint={ui.hint} compact={items.length > 0} onFiles={add} />
      {items.length > 0 && (
        <div className="card space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium" data-testid="jn-summary">
              {plural(locale, items.length, ui.partsCount)} · {formatBytes(total, locale)}
            </p>
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm" onClick={() => setItems([])}>
              {common.actions.clearAll}
            </button>
          </div>
          {warnings.length > 0 && (
            <ul className="bg-surface-2 space-y-1 rounded-xl px-4 py-3 text-sm" data-testid="jn-warnings">
              {warnings.map((w) => (
                <li key={w} className="flex items-start gap-2">
                  <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> {w}
                </li>
              ))}
            </ul>
          )}
          <ol className="divide-border divide-y text-sm" data-testid="jn-list">
            {items.slice(0, VISIBLE_ROWS).map((item, i) => (
              <li key={item.id} className="flex items-center gap-2 py-1.5">
                <span className="text-muted w-8 shrink-0 text-right tabular-nums">{i + 1}.</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs">{item.file.name}</span>
                <span className="text-muted shrink-0 tabular-nums">{formatBytes(item.file.size, locale)}</span>
                <button type="button" className="btn btn-ghost min-h-9 px-2" disabled={i === 0} onClick={() => move(i, -1)} aria-label={format(common.actions.moveUp, { name: item.file.name })}>
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-ghost min-h-9 px-2" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={format(common.actions.moveDown, { name: item.file.name })}>
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
          <label htmlFor={nameId} className="block text-sm font-medium">
            {ui.outputName}
          </label>
          <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} className="input w-full max-w-md" data-testid="jn-name" />
          {blocked && <ErrorLine text={blocked} testId="jn-error" />}
          <button type="button" className="btn btn-primary px-6" disabled={!!blocked || items.length < 2} onClick={join} data-testid="jn-run">
            {ui.action}
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- Bulk rename ------------------------------- */

export function BulkRenameTool({ slug, input, messages }: ToolUiProps) {
  const ui = (messages as Messages["tools"]["bulk-rename-files"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const picked = usePicked(slug, input);
  const [rules, setRules] = useState<RenameRules>(DEFAULT_RULES);
  const [order, setOrder] = useState<SortOrder>("name");
  const [zipping, setZipping] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const folder = useFolderSave("tulyra-rename");
  const clientRef = useRef<ReturnType<typeof createArchiveClient> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const client = createArchiveClient();
    clientRef.current = client;
    return () => {
      abortRef.current?.abort();
      client.dispose();
    };
  }, []);

  const files = useMemo(
    () =>
      sortFiles(
        picked.items.map((i) => {
          const slash = i.path.lastIndexOf("/");
          return { item: i, folder: slash > 0 ? i.path.slice(0, slash) : "", name: i.file.name, size: i.size, lastModified: i.file.lastModified };
        }),
        order,
        locale,
      ),
    [picked.items, order, locale],
  );
  const renamed = useMemo(() => renameAll(files, rules), [files, rules]);
  const ok = !("error" in renamed) ? renamed : null;
  const changed = ok ? ok.filter((r) => r.changed || r.deduplicated).length : 0;
  const outputs = ok ? files.map((f, i) => ({ path: f.folder ? `${f.folder}/${ok[i]!.name}` : ok[i]!.name, blob: f.item.file as Blob, lastModified: f.lastModified })) : [];

  const set = <K extends keyof RenameRules>(key: K, value: RenameRules[K]) => setRules((r) => ({ ...r, [key]: value }));
  const setNum = (patch: Partial<RenameRules["numbering"]>) => setRules((r) => ({ ...r, numbering: { ...r.numbering, ...patch } }));

  const zip = async () => {
    const client = clientRef.current;
    if (!client) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    setZipping({ done: 0, total: 1 });
    try {
      const blob = await client.call(
        "create",
        { inputs: outputs.map((o) => ({ file: o.blob, path: o.path, lastModified: o.lastModified })), level: "store" },
        { signal: controller.signal, onProgress: (done, total) => setZipping({ done, total }) },
      );
      downloadBlob(blob, "renamed-files.zip");
      recordRecent(slug);
    } catch (err) {
      const code = ToolError.from(err).code;
      if (code !== "aborted") setError(common.errors[code] ?? common.errors.unknown);
    } finally {
      abortRef.current = null;
      setZipping(null);
    }
  };

  const text = (key: "find" | "replace" | "prefix" | "suffix", label: string) => (
    <label className="text-sm font-medium">
      {label}
      <input value={rules[key]} onChange={(e) => set(key, e.target.value)} className="input mt-1 block w-full" data-testid={`rn-${key}`} spellCheck={false} />
    </label>
  );
  const select = <V extends string>(label: string, value: V, options: Record<V, string>, onChange: (v: V) => void, testId: string) => (
    <label className="text-sm font-medium">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as V)} className="input mt-1 block w-full" data-testid={testId}>
        {(Object.keys(options) as V[]).map((k) => (
          <option key={k} value={k}>
            {options[k]}
          </option>
        ))}
      </select>
    </label>
  );

  const busy = !!zipping || folder.state.kind === "saving";
  return (
    <div className="space-y-4">
      <Picker picked={picked} c={common.fileReport} title={ui.dropTitle} disabled={busy} />
      {picked.items.length > 0 && !picked.blocked && (
        <>
          <div className="card space-y-4 p-4 sm:p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              {text("find", ui.find)}
              {text("replace", ui.replace)}
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={rules.matchCase} onChange={(e) => set("matchCase", e.target.checked)} className="accent-[var(--color-accent)] size-4" />
                {ui.matchCase}
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={rules.regex} onChange={(e) => set("regex", e.target.checked)} className="accent-[var(--color-accent)] size-4" data-testid="rn-regex" />
                {ui.regex}
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {text("prefix", ui.prefix)}
              {text("suffix", ui.suffix)}
              {select(ui.caseLabel, rules.caseMode, ui.caseModes, (v) => set("caseMode", v), "rn-case")}
              {select(ui.spacesLabel, rules.spaces, ui.spaceModes, (v) => set("spaces", v), "rn-spaces")}
              {select(ui.extensionLabel, rules.extension.mode, ui.extensionModes, (v) => set("extension", { ...rules.extension, mode: v }), "rn-ext")}
              {rules.extension.mode === "set" && (
                <label className="text-sm font-medium">
                  {ui.newExtension}
                  <input value={rules.extension.value} onChange={(e) => set("extension", { ...rules.extension, value: e.target.value })} className="input mt-1 block w-full" data-testid="rn-ext-value" spellCheck={false} />
                </label>
              )}
            </div>
            <fieldset className="space-y-3">
              <legend className="sr-only">{ui.numbering}</legend>
              <label className="flex items-center gap-2 text-sm font-semibold">
                <input type="checkbox" checked={rules.numbering.enabled} onChange={(e) => setNum({ enabled: e.target.checked })} className="accent-[var(--color-accent)] size-4" data-testid="rn-number" />
                {ui.numbering}
              </label>
              {rules.numbering.enabled && (
                <div className="grid gap-3 sm:grid-cols-3">
                  {select(ui.position, rules.numbering.position, ui.positions, (v) => setNum({ position: v }), "rn-position")}
                  {(["start", "step", "digits"] as const).map((k) => (
                    <label key={k} className="text-sm font-medium">
                      {ui[k]}
                      <input
                        type="number"
                        value={rules.numbering[k]}
                        min={k === "digits" ? 1 : undefined}
                        max={k === "digits" ? 10 : undefined}
                        onChange={(e) => setNum({ [k]: Math.trunc(Number(e.target.value)) || (k === "start" ? 0 : 1) })}
                        className="input mt-1 block w-full"
                        data-testid={`rn-${k}`}
                      />
                    </label>
                  ))}
                  <label className="text-sm font-medium">
                    {ui.separator}
                    <input value={rules.numbering.separator} onChange={(e) => setNum({ separator: e.target.value })} className="input mt-1 block w-full" spellCheck={false} />
                  </label>
                </div>
              )}
            </fieldset>
            {select(ui.orderLabel, order, ui.orders, setOrder, "rn-order")}
          </div>

          <div className="card space-y-4 p-4 sm:p-5">
            {"error" in renamed ? (
              <ErrorLine text={format(ui.badRegex, { detail: renamed.error })} testId="rn-error" />
            ) : (
              <p className="font-semibold" aria-live="polite" data-testid="rn-count">
                {plural(locale, changed, ui.changedCount)}
              </p>
            )}
            {ok && (
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={ui.preview}>
                <table className="w-full min-w-[22rem] text-sm" data-testid="rn-preview">
                  <caption className="sr-only">{ui.preview}</caption>
                  <thead>
                    <tr className="text-muted text-left text-xs">
                      <th scope="col" className="py-1 pr-3 font-semibold">
                        {ui.before}
                      </th>
                      <th scope="col" className="py-1 font-semibold">
                        {ui.after}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {files.slice(0, VISIBLE_ROWS).map((f, i) => (
                      <tr key={f.item.id} className="border-border border-t">
                        <td className="max-w-[14rem] truncate py-1.5 pr-3" title={f.item.path}>
                          {f.folder && <span className="text-muted">{f.folder}/</span>}
                          {f.name}
                        </td>
                        <td className={`max-w-[14rem] truncate py-1.5 ${ok[i]!.changed || ok[i]!.deduplicated ? "font-semibold" : "text-muted"}`} title={ok[i]!.name} data-testid="rn-new">
                          {ok[i]!.name}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {files.length > VISIBLE_ROWS && <p className="text-muted text-sm">{format(common.zipTool.moreFiles, { count: (files.length - VISIBLE_ROWS).toLocaleString(locale) })}</p>}
            {ok && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void zip()} data-testid="rn-zip">
                    <Download size={18} aria-hidden="true" /> {ui.downloadZip}
                  </button>
                  {folder.supported && (
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void folder.save(outputs.map((o) => ({ path: o.path, blob: o.blob }))).then(() => recordRecent(slug))}>
                      <FolderDown size={18} aria-hidden="true" /> {common.zipTool.saveAll}
                    </button>
                  )}
                </div>
                {zipping && (
                  <div className="flex items-center gap-3">
                    <p className="text-muted flex flex-1 items-center gap-2 text-sm" aria-live="polite">
                      <LoaderCircle size={16} aria-hidden="true" className="animate-spin" />
                      {format(common.zipTool.progress, { done: formatBytes(zipping.done, locale), total: formatBytes(zipping.total, locale) })}
                    </p>
                    <button type="button" className="btn btn-secondary" onClick={() => abortRef.current?.abort()}>
                      {common.actions.cancel}
                    </button>
                  </div>
                )}
                {folder.state.kind === "saving" && <SaveProgress state={folder.state} onCancel={folder.cancel} />}
                {folder.state.kind === "idle" && folder.state.note && (
                  <p role="status" className="text-sm font-medium">
                    {folder.state.note}
                  </p>
                )}
                {error && <ErrorLine text={error} testId="rn-zip-error" />}
                <p className="text-muted text-xs" id={`${id}-note`}>
                  {ui.note}
                </p>
                <Output label={ui.csv} text={renameCsv(files, ok)} testId="rn-csv" download={{ name: "renamed-files.csv", label: common.actions.download, type: "text/csv;charset=utf-8" }} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
