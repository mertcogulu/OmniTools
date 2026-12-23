"use client";

/**
 * View EXIF metadata and remove metadata. Files are read in this browser; the
 * remover copies the image data unchanged and only drops metadata blocks.
 */
import { CircleAlert, CircleCheck, Download, MapPin, RotateCcw, ShieldAlert, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import { zipFiles } from "@/tools/pdf/shared/zip";
import type { ToolUiProps } from "@/tools/types";
import { detectMetaFormat, readMetadata, stripMetadata, type ImageMetadata, type MetaBlock, type MetaTag, type TagGroup } from "./metadata";

type C = Messages["common"]["imageMeta"];
const GROUPS: TagGroup[] = ["camera", "exposure", "date", "image", "gps", "misc"];
const FORMAT_LABEL = { jpeg: "JPG", png: "PNG", webp: "WebP" } as const;
const IDENTIFYING = new Set(["BodySerialNumber", "LensSerialNumber", "CameraOwnerName", "Artist", "ImageUniqueID"]);
const EXT = { jpeg: ".jpg", png: ".png", webp: ".webp" } as const;

/** Read a file and its metadata, or say why not. */
async function inspect(file: File, c: C): Promise<{ meta: ImageMetadata; bytes: Uint8Array } | { error: string }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!detectMetaFormat(bytes)) return { error: c.unsupported };
  try {
    return { meta: readMetadata(bytes), bytes };
  } catch {
    return { error: c.damaged };
  }
}

const blockList = (blocks: MetaBlock[], c: C) => blocks.map((b) => c.blocks[b]).join(", ");

/* --------------------------------- Viewer --------------------------------- */

export function ViewExifTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["view-exif-metadata"]).ui;
  const { common, locale } = useI18n();
  const c = common.imageMeta;
  const [state, setState] = useState<{ name: string; size: number; meta: ImageMetadata } | { error: string } | null>(null);

  const load = useCallback(
    async (file: File) => {
      if (file.size > input.maxFileBytes) {
        setState({ error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
        return;
      }
      const r = await inspect(file, c);
      setState("error" in r ? r : { name: file.name, size: file.size, meta: r.meta });
      if (!("error" in r)) recordRecent(slug);
    },
    [c, common.errors.file_too_large, input.maxFileBytes, locale, slug],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const done = state && "meta" in state ? state : null;
  const meta = done?.meta;
  const risks = meta
    ? [
        meta.gps && c.risks.gps,
        meta.tags.some((t) => IDENTIFYING.has(t.name)) && c.risks.identity,
        meta.blocks.includes("thumbnail") && c.risks.thumbnail,
        meta.tags.some((t) => t.group === "date") && c.risks.date,
      ].filter((x): x is string => !!x)
    : [];
  const valueOf = (t: MetaTag) => (t.name === "Orientation" ? `${t.value} · ${c.orientations[t.value as keyof C["orientations"]] ?? ""}` : t.value);
  const json = meta ? JSON.stringify({ file: done!.name, format: meta.format, contains: meta.blocks, gps: meta.gps, comments: meta.comments, tags: meta.tags.map((t) => ({ ifd: t.ifd, tag: `0x${t.tag.toString(16).padStart(4, "0")}`, name: t.name, value: t.value })) }, null, 2) : "";
  const coords = meta?.gps ? `${meta.gps.latitude.toFixed(6)}, ${meta.gps.longitude.toFixed(6)}` : "";

  function saveJson() {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(`${done!.name.replace(/\.[^.]+$/, "")}-metadata`, ".json", "metadata");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFile} multiple={false} accept="image/jpeg,image/png,image/webp" hint={c.accepted} compact={!!done} onFiles={(f) => f[0] && load(f[0])} />
      {state && "error" in state && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="meta-error">
          <CircleAlert size={18} aria-hidden="true" /> {state.error}
        </p>
      )}
      {done && meta && (
        <>
          <div className="card space-y-3 p-4 sm:p-5" data-testid="meta-summary">
            <p className="truncate font-medium" title={done.name}>
              {done.name}
            </p>
            <p className="text-muted text-sm">
              {FORMAT_LABEL[meta.format]} · {formatBytes(done.size, locale)}
            </p>
            {meta.blocks.length === 0 ? (
              <p className="flex items-center gap-2 text-sm" data-testid="meta-none">
                <CircleCheck size={18} aria-hidden="true" className="text-success" /> {c.none}
              </p>
            ) : (
              <p className="text-sm" data-testid="meta-contains">
                <span className="font-semibold">{c.contains}:</span> {blockList(meta.blocks, c)}
              </p>
            )}
            {risks.length > 0 && (
              <div className="bg-danger-soft space-y-1 rounded-lg p-3 text-sm" data-testid="meta-risks">
                <p className="flex items-center gap-2 font-semibold">
                  <ShieldAlert size={18} aria-hidden="true" /> {c.risksTitle}
                </p>
                <ul className="list-disc space-y-0.5 pl-6">
                  {risks.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {meta.blocks.length > 0 && (
                <Link href={`/${locale}/tools/remove-exif-metadata/`} className="btn btn-primary min-h-10 px-4 text-sm">
                  {c.removeLink}
                </Link>
              )}
              <button type="button" className="btn btn-secondary min-h-10 px-4 text-sm" onClick={saveJson}>
                <Download size={16} aria-hidden="true" /> {c.downloadJson}
              </button>
            </div>
          </div>

          {meta.gps && (
            <div className="card space-y-2 p-4 sm:p-5" data-testid="meta-gps">
              <p className="flex items-center gap-2 font-semibold">
                <MapPin size={18} aria-hidden="true" /> {c.location}
              </p>
              <div className="flex items-center gap-2">
                <code className="font-mono text-sm" data-testid="meta-coords">
                  {coords}
                </code>
                <CopyButton text={coords} />
              </div>
              {meta.gps.altitude !== null && <p className="text-muted text-sm">{format(c.altitude, { meters: Math.round(meta.gps.altitude) })}</p>}
            </div>
          )}

          {GROUPS.map((g) => {
            const tags = meta.tags.filter((t) => t.group === g);
            if (!tags.length) return null;
            return (
              <div key={g} className="card overflow-hidden" data-testid={`meta-group-${g}`}>
                <h3 className="border-border border-b px-4 py-2.5 text-sm font-semibold">{c.groups[g]}</h3>
                <dl className="divide-border divide-y text-sm">
                  {tags.map((t) => (
                    <div key={`${t.ifd}-${t.tag}`} className="grid gap-1 px-4 py-2 sm:grid-cols-[14rem_minmax(0,1fr)]">
                      <dt className="text-muted font-mono text-xs leading-5">{t.name}</dt>
                      <dd className="break-words" data-testid="meta-value" data-tag={t.name}>
                        {valueOf(t)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}

          {meta.comments.length > 0 && (
            <div className="card space-y-2 p-4 sm:p-5">
              <p className="text-sm font-semibold">{c.comments}</p>
              <ul className="space-y-1 text-sm break-words" data-testid="meta-comments">
                {meta.comments.map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* --------------------------------- Remover --------------------------------- */

interface Item {
  id: string;
  file: File;
  status: "ready" | "error" | "done";
  error?: string;
  found?: MetaBlock[];
  output?: { url: string; name: string; size: number; bytes: Uint8Array; removed: MetaBlock[] };
}

let counter = 0;

export function RemoveExifTool({ slug, input, messages: toolMessages }: ToolUiProps) {
  const ui = (toolMessages as Messages["tools"]["remove-exif-metadata"]).ui;
  const { common, locale } = useI18n();
  const c = common.imageMeta;
  const [items, setItems] = useState<Item[]>([]);
  const [keepOrientation, setKeepOrientation] = useState(true);
  const [keepColor, setKeepColor] = useState(true);
  const [zip, setZip] = useState<{ url: string; name: string } | null>(null);
  const [running, setRunning] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const orientationId = useId();
  const colorId = useId();
  const urls = useRef<string[]>([]);
  const revoke = () => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  };
  useEffect(() => revoke, []);

  const add = useCallback(
    async (files: File[]) => {
      revoke();
      setZip(null);
      const room = Math.max(0, input.maxFiles - items.length);
      const picked = files.slice(0, room);
      const next: Item[] = [];
      for (const file of picked) {
        const id = `m${++counter}`;
        if (file.size > input.maxFileBytes) {
          next.push({ id, file, status: "error", error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) });
          continue;
        }
        const r = await inspect(file, c);
        next.push("error" in r ? { id, file, status: "error", error: r.error } : { id, file, status: "ready", found: r.meta.blocks });
      }
      setItems((list) => [...list.map((x) => ({ ...x, status: x.status === "done" ? ("ready" as const) : x.status, output: undefined })), ...next]);
    },
    [c, common.errors.file_too_large, input.maxFileBytes, input.maxFiles, items.length, locale],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void add(handed));
    // Handed-off files are taken once, on load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const ready = items.filter((x) => x.status !== "error");
  const failed = items.length - ready.length;

  async function run() {
    setRunning(true);
    revoke();
    const out: Item[] = [];
    for (const item of items) {
      if (item.status === "error") {
        out.push(item);
        continue;
      }
      try {
        const bytes = new Uint8Array(await item.file.arrayBuffer());
        const kind = detectMetaFormat(bytes)!;
        const r = stripMetadata(bytes, { keepOrientation, keepColorProfile: keepColor });
        const name = sanitizeFileName(`${item.file.name.replace(/\.[^.]+$/, "")}-${ui.suffix}`, EXT[kind], "image");
        const url = URL.createObjectURL(new Blob([r.bytes as Uint8Array<ArrayBuffer>], { type: `image/${kind}` }));
        urls.current.push(url);
        out.push({ ...item, status: "done", output: { url, name, size: r.bytes.length, bytes: r.bytes, removed: r.removed } });
      } catch {
        out.push({ ...item, status: "error", error: c.damaged });
      }
    }
    const done = out.filter((x) => x.output);
    if (done.length > 1) {
      const url = URL.createObjectURL(new Blob([zipFiles(done.map((x) => ({ name: x.output!.name, bytes: x.output!.bytes }))) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
      urls.current.push(url);
      setZip({ url, name: `${ui.zipName}.zip` });
    } else setZip(null);
    setItems(out);
    setRunning(false);
    recordRecent(slug);
  }

  const finished = items.some((x) => x.status === "done");
  useEffect(() => {
    if (finished) headingRef.current?.focus();
  }, [finished]);
  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} accept="image/jpeg,image/png,image/webp" hint={c.accepted} compact={items.length > 0} disabled={running} onFiles={(f) => void add(f)} />
      {items.length > 0 && (
        <div className="card overflow-hidden">
          <div className="border-border flex items-center gap-2 border-b px-4 py-2.5">
            <p className="text-sm font-medium">{plural(locale, items.length, common.counts.files)}</p>
            <button
              type="button"
              className="btn btn-ghost ml-auto min-h-9 px-2.5 text-sm"
              onClick={() => {
                revoke();
                setItems([]);
                setZip(null);
              }}
              disabled={running}
            >
              <RotateCcw size={16} aria-hidden="true" /> {common.actions.clearAll}
            </button>
          </div>
          <ul className="divide-border divide-y" data-testid="meta-list">
            {items.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3" data-testid="meta-item">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.file.name}>
                    {item.file.name}
                  </p>
                  <p className={`text-xs ${item.status === "error" ? "text-danger" : "text-muted"}`}>
                    {item.status === "error"
                      ? item.error
                      : item.output
                        ? `${item.output.removed.length ? format(c.removed, { list: blockList(item.output.removed, c) }) : c.nothingRemoved} · ${formatBytes(item.file.size, locale)} → ${formatBytes(item.output.size, locale)}`
                        : item.found!.length
                          ? `${c.contains}: ${blockList(item.found!, c)}`
                          : c.none}
                  </p>
                </div>
                {item.output ? (
                  <a href={item.output.url} download={item.output.name} className="btn btn-secondary min-h-9 px-3 text-sm" data-testid="item-download">
                    <Download size={16} aria-hidden="true" /> {common.actions.download}
                  </a>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost min-h-9 px-2"
                    aria-label={`${common.actions.remove}: ${item.file.name}`}
                    onClick={() => setItems((list) => list.filter((x) => x.id !== item.id))}
                    disabled={running}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {items.length > 0 && (
        <div className="card space-y-4 p-4 sm:p-5">
          {finished ? (
            <>
              <h2 ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
                {ui.resultTitle}
              </h2>
              {zip && (
                <a href={zip.url} download={zip.name} className="btn btn-primary" data-testid="download-link">
                  <Download size={18} aria-hidden="true" /> {c.downloadAll}
                </a>
              )}
              {!zip && items.find((x) => x.output) && (
                <a href={items.find((x) => x.output)!.output!.url} download={items.find((x) => x.output)!.output!.name} className="btn btn-primary" data-testid="download-link">
                  <Download size={18} aria-hidden="true" /> {common.actions.download}
                </a>
              )}
              <p className="text-muted text-sm">{c.losslessNote}</p>
            </>
          ) : (
            <>
              <div className="space-y-3">
                <label htmlFor={orientationId} className="flex items-start gap-2 text-sm">
                  <input id={orientationId} type="checkbox" checked={keepOrientation} onChange={(e) => setKeepOrientation(e.target.checked)} className="accent-[var(--color-accent)] mt-0.5 size-4" />
                  <span>
                    <span className="font-semibold">{c.keepOrientation}</span>
                    <span className="text-muted block text-xs">{c.keepOrientationHint}</span>
                  </span>
                </label>
                <label htmlFor={colorId} className="flex items-start gap-2 text-sm">
                  <input id={colorId} type="checkbox" checked={keepColor} onChange={(e) => setKeepColor(e.target.checked)} className="accent-[var(--color-accent)] mt-0.5 size-4" />
                  <span>
                    <span className="font-semibold">{c.keepColor}</span>
                    <span className="text-muted block text-xs">{c.keepColorHint}</span>
                  </span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="btn btn-primary px-6" onClick={run} disabled={!ready.length || running}>
                  {ui.action}
                  {ready.length > 1 && ` (${ready.length})`}
                </button>
                {failed > 0 && <p className="text-muted text-sm">{c.skipInvalid}</p>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
