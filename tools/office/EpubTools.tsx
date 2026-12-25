"use client";

/** EPUB to TXT and EPUB to HTML (own code). */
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
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { epubToHtml, epubToText, epubWords, readEpub, type EpubBook } from "./epub";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const PREVIEW_CHARS = 100_000;

function saveBlob(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EpubConvertTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const html = slug === "epub-to-html";
  const [file, setFile] = useState<{ name: string; book: EpubBook } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState(true);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        setFile({ name: f.name, book: readEpub(new Uint8Array(await f.arrayBuffer())) });
        recordRecent(slug);
      } catch (e) {
        setError(e instanceof ToolError && (e.code === "encrypted" || e.code === "encrypted_entry") ? ui.err_drm! : e instanceof ToolError && e.code === "wrong_format" ? ui.err_wrong_format! : ui.err_corrupt!);
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const text = useMemo(() => (file ? epubToText(file.book) : ""), [file]);
  const page = useMemo(() => (file && html ? epubToHtml(file.book, { images }) : ""), [file, html, images]);

  function download() {
    if (!file) return;
    const base = file.name.replace(/\.[^.]+$/, "");
    if (html) saveBlob(page, sanitizeFileName(`${base}.html`, ".html", "book"), "text/html;charset=utf-8");
    else saveBlob(text, sanitizeFileName(`${base}.txt`, ".txt", "book"), "text/plain;charset=utf-8");
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept=".epub,application/epub+zip" hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="ep-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div>
            <p className="font-semibold break-words" data-testid="ep-title">
              {file.book.title || file.name}
            </p>
            {file.book.authors.length > 0 && (
              <p className="text-muted text-sm" data-testid="ep-authors">
                {file.book.authors.join(", ")}
              </p>
            )}
          </div>
          <p className="text-muted text-sm" data-testid="ep-stats">
            {format(ui.stats!, { chapters: nf.format(file.book.chapters.length), words: nf.format(epubWords(text)) })}
          </p>
          {html && (
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={images} onChange={(e) => setImages(e.target.checked)} data-testid="ep-images" />
              {ui.embedImages}
            </label>
          )}
          <p className="text-muted text-xs">{ui.note}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {ui.download}
            </button>
            {!html && <CopyButton text={text} label={ui.copy} />}
            {html && <span className="text-muted text-sm">{formatBytes(new Blob([page]).size, locale)}</span>}
          </div>
          <h3 className="text-sm font-semibold">{ui.preview}</h3>
          <pre className="max-h-[32rem] overflow-auto rounded-lg border border-[var(--color-border)] p-3 font-[inherit] text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0} role="region" aria-label={ui.preview} data-testid="ep-preview">
            {text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text}
          </pre>
          {text.length > PREVIEW_CHARS && <p className="text-muted text-xs">{ui.previewCut}</p>}
        </div>
      )}
    </div>
  );
}
