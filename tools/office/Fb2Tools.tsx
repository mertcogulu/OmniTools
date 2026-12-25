"use client";

/** FB2 to EPUB (own code): FictionBook 2 or .fb2.zip in, EPUB 3 out. */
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
import type { ToolUiProps } from "@/tools/types";
import { fb2Contents, fb2Stats, fb2ToEpub, readFb2, type Fb2Book } from "./fb2";

type Ui = Record<string, string>;
const CONTENTS_SHOWN = 100;

export function Fb2ToEpubTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [file, setFile] = useState<{ name: string; book: Fb2Book } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        setFile({ name: f.name, book: readFb2(new Uint8Array(await f.arrayBuffer())) });
        recordRecent(slug);
      } catch (e) {
        setError(format(e instanceof ToolError && e.code === "wrong_format" ? ui.err_wrong_format! : ui.err_corrupt!, { name: f.name }));
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const info = useMemo(() => (file ? { stats: fb2Stats(file.book), contents: fb2Contents(file.book) } : null), [file]);

  function download() {
    if (!file) return;
    const bytes = fb2ToEpub(file.book, { labels: { contents: ui.epubContents!, notes: ui.epubNotes!, cover: ui.epubCover!, titlePage: ui.epubTitlePage! } });
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/epub+zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(file.name.replace(/\.zip$/i, "").replace(/\.fb2$/i, "") + ".epub", ".epub", "book");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={[...input.extensions, ...input.mimeTypes].join(",")} hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="fb-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && info && (
        <div className="card space-y-3 p-3 sm:p-4">
          <div>
            <p className="font-semibold break-words" data-testid="fb-title">
              {file.book.title || ui.untitled}
            </p>
            {file.book.authors.length > 0 && (
              <p className="text-sm break-words" data-testid="fb-authors">
                {file.book.authors.join(", ")}
              </p>
            )}
            <p className="text-muted text-sm" data-testid="fb-stats">
              {format(ui.stats!, { chapters: nf.format(info.stats.chapters), images: nf.format(info.stats.images), words: nf.format(info.stats.words) })}
              {info.stats.notes > 0 && ` · ${ui.withNotes}`}
            </p>
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.download}
          </button>
          <p className="text-muted text-xs">{ui.note}</p>
          <details className="text-sm" open={info.contents.length <= 30}>
            <summary className="cursor-pointer font-semibold">{ui.contents}</summary>
            <ol className="mt-2 list-decimal space-y-0.5 ps-6" data-testid="fb-contents">
              {info.contents.slice(0, CONTENTS_SHOWN).map((t, i) => (
                <li key={i} className="break-words">
                  {t || <span className="text-muted">{ui.noTitle}</span>}
                </li>
              ))}
            </ol>
            {info.contents.length > CONTENTS_SHOWN && <p className="text-muted mt-1">{format(ui.more!, { count: nf.format(info.contents.length - CONTENTS_SHOWN) })}</p>}
          </details>
        </div>
      )}
    </div>
  );
}
