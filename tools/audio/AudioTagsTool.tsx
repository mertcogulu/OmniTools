"use client";

/**
 * Edit audio tags (title, artist, album, cover…) in MP3, FLAC and WAV files.
 * Only the tags are rewritten; the audio bytes are copied unchanged, on this device.
 */
import { CircleAlert, Download, FileAudio, ImagePlus, LoaderCircle, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { sniffBlob } from "@/lib/validation/signatures";
import type { ToolUiProps } from "@/tools/types";
import type { Ui } from "./AudioTools";
import { emptyValues, readTags, TAG_FIELDS, writeTags, type Cover, type TagKind, type TagValues } from "./tags";

const KINDS: TagKind[] = ["mp3", "flac", "wav"];
const MIME: Record<TagKind, string> = { mp3: "audio/mpeg", flac: "audio/flac", wav: "audio/wav" };
const MAX_COVER = 10 * 1024 * 1024;

type Loaded = { kind: TagKind; bytes: Uint8Array; found: string[] };

export function AudioTagsTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reading, setReading] = useState(false);
  const [values, setValues] = useState<TagValues>(emptyValues);
  const [cover, setCover] = useState<Cover | null>(null);
  const [error, setError] = useState<ToolErrorCode | null>(null);
  const [coverError, setCoverError] = useState(false);
  const [result, setResult] = useState<{ url: string; name: string; size: number } | null>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const token = useRef(0);
  const ids = useId();

  async function pick(f: File | undefined) {
    if (!f) return;
    const my = ++token.current;
    setFile(f);
    setLoaded(null);
    setResult(null);
    setError(null);
    if (f.size === 0) return setError("empty_file");
    if (f.size > input.maxFileBytes) return setError("file_too_large");
    setReading(true);
    try {
      const kind = (await sniffBlob(f)) as TagKind | null;
      if (!kind || !KINDS.includes(kind)) throw new ToolError("wrong_format");
      const bytes = new Uint8Array(await f.arrayBuffer());
      const tags = readTags(kind, bytes);
      if (my !== token.current) return;
      setLoaded({ kind, bytes, found: tags.found });
      setValues(tags.values);
      setCover(tags.cover);
      recordRecent(slug);
    } catch (err) {
      if (my === token.current) setError(ToolError.from(err).code);
    } finally {
      if (my === token.current) setReading(false);
    }
  }

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
    // Hand-off happens once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const coverUrl = useMemo(() => (cover ? URL.createObjectURL(new Blob([cover.data as Uint8Array<ArrayBuffer>], { type: cover.mime })) : null), [cover]);
  useEffect(() => () => void (coverUrl && URL.revokeObjectURL(coverUrl)), [coverUrl]);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  async function pickCover(f: File | undefined) {
    if (!f) return;
    setCoverError(false);
    const kind = f.size > 0 && f.size <= MAX_COVER ? await sniffBlob(f) : null;
    if (kind !== "jpeg" && kind !== "png") return setCoverError(true);
    setCover({ mime: kind === "png" ? "image/png" : "image/jpeg", data: new Uint8Array(await f.arrayBuffer()) });
    setResult(null);
  }

  function save() {
    if (!loaded || !file) return;
    try {
      const out = writeTags(loaded.kind, loaded.bytes, values, loaded.kind === "wav" ? null : cover);
      const blob = new Blob([out as Uint8Array<ArrayBuffer>], { type: MIME[loaded.kind] });
      const ext = file.name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? `.${loaded.kind}`;
      setResult({ url: URL.createObjectURL(blob), name: sanitizeFileName(file.name.slice(0, file.name.length - ext.length), ext.toLowerCase(), "audio"), size: blob.size });
    } catch (err) {
      setError(ToolError.from(err).code);
    }
  }

  const set = (k: keyof TagValues, v: string) => {
    setValues((old) => ({ ...old, [k]: v }));
    setResult(null);
  };
  const errorText = (code: ToolErrorCode) => (code === "corrupt" ? ui.err_corrupt! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: ui.formats!, pixels: 0 }));

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} compact={!!file} disabled={reading} onFiles={(f) => void pick(f[0])} />
      {file && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="au-file">
          <FileAudio size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {reading && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {ui.reading}
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="au-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {loaded && (
        <div className="space-y-4">
          <p className="text-muted text-sm" data-testid="tg-found">
            {loaded.found.length ? format(ui.found!, { tags: loaded.found.join(", ") }) : ui.foundNone}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            {TAG_FIELDS.map((k) => (
              <div key={k} className={k === "comment" ? "sm:col-span-2" : undefined}>
                <label htmlFor={`${ids}-${k}`} className="block text-sm font-semibold">
                  {ui[`field_${k}`]}
                </label>
                {k === "comment" ? (
                  <textarea id={`${ids}-${k}`} className="input mt-1 min-h-20 w-full" value={values[k]} onChange={(e) => set(k, e.target.value)} data-testid={`tg-${k}`} />
                ) : (
                  <input id={`${ids}-${k}`} className="input mt-1 w-full" value={values[k]} onChange={(e) => set(k, e.target.value)} inputMode={k === "year" || k === "track" ? "numeric" : undefined} data-testid={`tg-${k}`} />
                )}
              </div>
            ))}
          </div>
          {loaded.kind === "wav" ? (
            <p className="text-muted text-sm">{ui.wavNoCover}</p>
          ) : (
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold">{ui.cover}</legend>
              <div className="flex flex-wrap items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                {coverUrl ? <img src={coverUrl} alt={ui.coverAlt} className="size-28 rounded-lg border border-[var(--color-border)] object-cover" data-testid="tg-cover" /> : <span className="text-muted text-sm">{ui.noCover}</span>}
                <label className="btn btn-secondary min-h-10 cursor-pointer px-4">
                  <ImagePlus size={16} aria-hidden="true" /> {cover ? ui.replaceCover : ui.addCover}
                  <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="sr-only" onChange={(e) => void pickCover(e.target.files?.[0]).finally(() => (e.target.value = ""))} data-testid="tg-cover-input" />
                </label>
                {cover && (
                  <button type="button" className="btn btn-secondary min-h-10 px-4" onClick={() => (setCover(null), setResult(null))} data-testid="tg-remove-cover">
                    <Trash2 size={16} aria-hidden="true" /> {ui.removeCover}
                  </button>
                )}
              </div>
              {coverError && (
                <p className="text-danger text-sm" role="alert">
                  {ui.coverInvalid}
                </p>
              )}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-11 px-5" onClick={save} data-testid="au-make">
              {ui.make}
            </button>
            <button type="button" className="btn btn-secondary min-h-11 px-5" onClick={() => (setValues(emptyValues()), setCover(null), setResult(null))} data-testid="tg-clear">
              {ui.clearAll}
            </button>
          </div>
          <p className="text-muted text-xs">{ui.audioUntouched}</p>
        </div>
      )}
      {result && (
        <section className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--color-border)] p-4" aria-labelledby="tg-result-title" data-testid="au-result">
          <h3 id="tg-result-title" ref={resultRef} tabIndex={-1} className="font-semibold outline-none">
            {format(ui.ready!, { size: formatBytes(result.size, locale) })}
          </h3>
          <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
            <Download size={16} aria-hidden="true" /> {ui.download}
          </a>
        </section>
      )}
    </div>
  );
}
