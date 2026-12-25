"use client";

/** MOBI to EPUB (own code): Mobipocket (.mobi, .prc, .azw without DRM) in, EPUB 3 out. */
import { CircleAlert, Download, Info } from "lucide-react";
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
import { mobiStats, mobiToEpub, readMobi, type MobiBook } from "./mobi";

type Ui = Record<string, string>;
const CONTENTS_SHOWN = 100;

export function MobiToEpubTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<{ name: string; book: MobiBook } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        setFile({ name: f.name, book: readMobi(new Uint8Array(await f.arrayBuffer())) });
        recordRecent(slug);
      } catch (e) {
        const err = e instanceof ToolError ? e : null;
        const key = err?.code === "encrypted" ? "err_drm" : err?.code === "wrong_format" ? (err.detail === "kf8" ? "err_kf8" : "err_wrong_format") : "err_corrupt";
        setError(format(ui[key]!, { name: f.name }));
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const stats = useMemo(() => (file ? mobiStats(file.book) : null), [file]);
  const contents = useMemo(() => (file ? (file.book.toc.length ? file.book.toc.map((t) => t.title) : file.book.chapters.map((c) => c.title)) : []), [file]);

  function download() {
    if (!file) return;
    const bytes = mobiToEpub(file.book, { labels: { contents: ui.epubContents!, cover: ui.epubCover! } });
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/epub+zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(file.name.replace(/\.(mobi|prc|azw)$/i, "") + ".epub", ".epub", "book");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-start gap-2 text-sm" data-testid="mobi-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{error}</span>
        </p>
      )}
      {file && stats && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div>
            <p className="font-semibold break-words" data-testid="mobi-title">
              {file.book.title || ui.untitled}
            </p>
            {file.book.authors.length > 0 && (
              <p className="text-sm break-words" data-testid="mobi-authors">
                {file.book.authors.join(", ")}
              </p>
            )}
            <p className="text-muted text-sm" data-testid="mobi-stats">
              {format(ui.stats!, { chapters: nf.format(stats.chapters), images: nf.format(stats.images), words: nf.format(stats.words) })}
            </p>
          </div>
          {file.book.combined && (
            <p className="text-muted flex items-start gap-2 text-sm" data-testid="mobi-combined">
              <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{ui.combinedNote}</span>
            </p>
          )}
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
          <p className="text-muted text-xs">{ui.note}</p>
          <details className="text-sm" open={contents.length <= 30}>
            <summary className="cursor-pointer font-semibold">{ui.contents}</summary>
            <ol className="mt-2 list-decimal space-y-0.5 ps-6" data-testid="mobi-contents">
              {contents.slice(0, CONTENTS_SHOWN).map((t, i) => (
                <li key={i} className="break-words">
                  {t || <span className="text-muted">{ui.noTitle}</span>}
                </li>
              ))}
            </ol>
            {contents.length > CONTENTS_SHOWN && <p className="text-muted mt-1">{format(ui.more!, { count: nf.format(contents.length - CONTENTS_SHOWN) })}</p>}
          </details>
        </div>
      )}
    </div>
  );
}
