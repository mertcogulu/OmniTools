"use client";

/** Remove image location metadata and document metadata. Files are read and rewritten in this browser. */
import { CircleAlert, CircleCheck, Download, MapPin, X } from "lucide-react";
import { zipSync } from "fflate";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { readMetadata, removeLocation, type Gps } from "@/tools/image/metadata";
import type { ToolUiProps } from "@/tools/types";
import { cleanDocument, DocError, readDocument, type DocInfo } from "./docmeta";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

function saveBlob(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

/* ---------- T396 remove image location metadata ---------- */

interface Done {
  id: number;
  name: string;
  type: string;
  size: number;
  gps: Gps | null;
  result: { bytes: Uint8Array; fields: number; untouched: string[]; stillGps: boolean } | null;
  error: string | null;
}
let counter = 0;
const MIME = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

export function RemoveLocationTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const [places, setPlaces] = useState(true);
  const [files, setFiles] = useState<{ file: File; id: number }[]>([]);
  const [done, setDone] = useState<Done[]>([]);

  const add = useCallback((list: File[]) => setFiles((f) => [...f, ...list.slice(0, Math.max(0, input.maxFiles - f.length)).map((file) => ({ file, id: ++counter }))]), [input.maxFiles]);
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => add(handed));
  }, [slug, add]);

  // Process whenever the file list or the option changes.
  useEffect(() => {
    let live = true;
    void (async () => {
      const out: Done[] = [];
      for (const { file, id } of files) {
        const base: Done = { id, name: file.name, type: file.type, size: file.size, gps: null, result: null, error: null };
        if (file.size > input.maxFileBytes) {
          out.push({ ...base, error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
          continue;
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const meta = readMetadata(bytes);
          const r = removeLocation(bytes, { places });
          out.push({ ...base, type: MIME[meta.format], gps: meta.gps, result: { bytes: r.bytes, fields: r.gpsTags + r.xmpFields + r.iptcFields, untouched: r.untouched, stillGps: readMetadata(r.bytes).gps !== null } });
        } catch {
          out.push({ ...base, error: ui.notSupported! });
        }
      }
      if (live) {
        setDone(out);
        if (out.length) recordRecent(slug);
      }
    })();
    return () => {
      live = false;
    };
  }, [files, places, input.maxFileBytes, common.errors.file_too_large, locale, slug, ui.notSupported]);

  const ok = done.filter((d) => d.result);
  const cleaned = ok.filter((d) => d.result!.fields > 0);
  function downloadAll() {
    if (ok.length === 1) return saveBlob(ok[0]!.result!.bytes as Uint8Array<ArrayBuffer>, ok[0]!.name, ok[0]!.type);
    const used = new Set<string>();
    const zip: Record<string, Uint8Array> = {};
    for (const d of ok) {
      let name = d.name;
      for (let n = 2; used.has(name.toLowerCase()); n++) name = d.name.replace(/(\.[^.]+)?$/, ` (${n})$1`);
      used.add(name.toLowerCase());
      zip[name] = d.result!.bytes;
    }
    saveBlob(zipSync(zip, { level: 0 }), "no-location.zip", "application/zip");
  }
  const coord = (g: Gps) => `${g.latitude.toLocaleString(locale, { maximumFractionDigits: 5 })}, ${g.longitude.toLocaleString(locale, { maximumFractionDigits: 5 })}`;

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFiles!} multiple accept="image/jpeg,image/png,image/webp" hint={ui.hint!} compact={files.length > 0} onFiles={add} />
      <div className="card p-3 sm:p-4">
        <Check label={ui.places!} checked={places} onChange={setPlaces} testId="loc-places" />
        <p className="text-muted text-xs">{ui.keepsNote}</p>
      </div>
      {done.length > 0 && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold" data-testid="loc-summary" role="status">
              {format(ui.summary!, { n: done.length, cleaned: cleaned.length })}
            </p>
            <span className="ml-auto flex gap-2">
              <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => setFiles([])}>
                <X size={16} aria-hidden="true" /> {ui.clear}
              </button>
              {ok.length > 0 && (
                <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={downloadAll} data-testid="download-link">
                  <Download size={16} aria-hidden="true" /> {ok.length === 1 ? ui.downloadOne : format(ui.downloadZip!, { n: ok.length })}
                </button>
              )}
            </span>
          </div>
          <ul className="space-y-2" data-testid="loc-list">
            {done.map((d) => (
              <li key={d.id} className="rounded-lg border border-[var(--color-border)] p-2 text-sm">
                <p className="truncate font-semibold">{d.name}</p>
                {d.error ? (
                  <p className="text-danger flex items-center gap-1">
                    <CircleAlert size={14} aria-hidden="true" /> {d.error}
                  </p>
                ) : d.result!.fields > 0 ? (
                  <>
                    {d.gps && (
                      <p className="text-muted flex items-center gap-1">
                        <MapPin size={14} aria-hidden="true" /> {format(ui.wasAt!, { coords: coord(d.gps) })}
                      </p>
                    )}
                    <p className="flex items-center gap-1">
                      <CircleCheck size={14} className="text-success" aria-hidden="true" /> {format(ui.removed!, { n: d.result!.fields })}
                    </p>
                  </>
                ) : (
                  <p className="text-muted">{ui.noLocation}</p>
                )}
                {d.result && (d.result.untouched.length > 0 || d.result.stillGps) && <p className="text-warning text-xs">{format(ui.untouched!, { what: d.result.untouched.join(", ") || "GPS" })}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ---------- T397 remove document metadata ---------- */

export function RemoveDocumentMetadataTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array; info: DocInfo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keepTitle, setKeepTitle] = useState(false);
  const [removeThumbnail, setRemoveThumbnail] = useState(true);
  const [done, setDone] = useState<string | null>(null);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      setDone(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        setFile({ name: f.name, bytes, info: readDocument(bytes) });
        recordRecent(slug);
      } catch (e) {
        setError(e instanceof DocError ? ui[`err_${e.code}`]! : ui.err_corrupt!);
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  function clean() {
    if (!file) return;
    try {
      const r = cleanDocument(file.bytes, { keepTitle, removeThumbnail });
      const ext = /\.[^.]+$/.exec(file.name)?.[0] ?? (file.info.kind === "odf" ? ".odt" : ".docx");
      saveBlob(r.bytes as Uint8Array<ArrayBuffer>, sanitizeFileName(file.name, ext, "document"), "application/octet-stream");
      setDone(format(ui.done!, { n: r.removed }));
    } catch {
      setError(ui.err_corrupt!);
    }
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept=".docx,.docm,.xlsx,.xlsm,.pptx,.pptm,.odt,.ods,.odp,.odg" hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="dm-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold" data-testid="dm-summary">
            {format(ui.found!, { name: file.name, n: file.info.properties.length })}
          </p>
          {file.info.properties.length > 0 && (
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={ui.tableLabel}>
              <table className="w-full text-sm" data-testid="dm-table">
                <thead>
                  <tr className="text-left">
                    <th scope="col" className="px-2 py-1 font-semibold">
                      {ui.property}
                    </th>
                    <th scope="col" className="px-2 py-1 font-semibold">
                      {ui.value}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {file.info.properties.map((p, i) => (
                    <tr key={i} className="border-t border-[var(--color-border)]">
                      <th scope="row" className="px-2 py-1 text-left font-mono text-xs font-normal">
                        {p.name}
                      </th>
                      <td className="px-2 py-1 break-all">{p.value.slice(0, 300)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Check label={ui.keepTitle!} checked={keepTitle} onChange={setKeepTitle} testId="dm-keep-title" />
          {file.info.thumbnail && <Check label={ui.removeThumbnail!} checked={removeThumbnail} onChange={setRemoveThumbnail} testId="dm-thumb" />}
          {file.info.reviewAuthors.length > 0 && (
            <p className="text-warning text-sm" data-testid="dm-reviewers">
              {format(ui.reviewers!, { names: file.info.reviewAuthors.slice(0, 5).join(", ") })}
            </p>
          )}
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={clean} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.clean}
          </button>
          {done && (
            <p role="status" className="text-sm" data-testid="dm-done">
              {done}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
