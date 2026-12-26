"use client";

/** ODT to DOCX, DOCX to ODT, RTF to DOCX and DOC to DOCX (own code) through one document model. */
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
import { docxStats, readDocx, type DocxDocument } from "./docx";
import { imageInfo, writeDocx } from "./docx-writer";
import { mediaMap, readOdt, writeOdt } from "./odt";
import { OldWordError, readDoc } from "./doc";
import { readRtf } from "./rtf";

type Ui = Record<string, string>;
const FONTS = ["Calibri", "Arial", "Liberation Serif", "Liberation Sans", "Times New Roman", "Georgia"];
const SIZES = [9, 10, 10.5, 11, 12, 14];
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const ODT_MIME = "application/vnd.oasis.opendocument.text";

export function OdtConvertTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const toOdt = slug === "docx-to-odt";
  const [file, setFile] = useState<{ name: string; doc: DocxDocument } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [font, setFont] = useState(toOdt ? "Liberation Serif" : "Calibri");
  const [size, setSize] = useState(toOdt ? 12 : 11);
  const nf = new Intl.NumberFormat(locale);

  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        const fromDoc = slug === "doc-to-docx";
        // Word 97–2003 (.doc) files are OLE containers, not ZIP packages.
        if (!fromDoc && bytes[0] === 0xd0 && bytes[1] === 0xcf) return setError(format(ui.err_legacy!, { name: f.name }));
        const doc = fromDoc ? readDoc(bytes) : toOdt ? readDocx(bytes) : slug === "rtf-to-docx" ? readRtf(bytes) : readOdt(bytes);
        setFile({ name: f.name, doc });
        // The size most of the text has; text in other sizes keeps its own.
        if (doc.size) setSize(doc.size);
        if (doc.font) setFont(doc.font);
        recordRecent(slug);
      } catch (e) {
        if (e instanceof OldWordError) return setError(format(ui.err_old!, { name: f.name }));
        const key = e instanceof ToolError ? (e.code === "encrypted" || e.code === "encrypted_entry" ? "err_encrypted" : e.code === "wrong_format" ? "err_wrong_format" : "err_corrupt") : "err_corrupt";
        setError(format(ui[key]!, { name: f.name }));
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, toOdt, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);

  const media = useMemo(() => (file ? mediaMap(file.doc) : new Map<string, Uint8Array>()), [file]);
  const stats = useMemo(() => (file ? docxStats(file.doc) : null), [file]);
  const skipped = useMemo(() => [...media.values()].filter((b) => !imageInfo(b)).length + (file?.doc.skippedImages ?? 0), [media, file]);

  function download() {
    if (!file) return;
    const opts = { font, size, title: file.doc.title || undefined, lang: { tr: "tr-TR", ru: "ru-RU" }[locale as string] ?? "en-US" };
    const bytes = toOdt ? writeOdt(file.doc.blocks, media, opts) : writeDocx(file.doc.blocks, media, opts);
    const ext = toOdt ? ".odt" : ".docx";
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: toOdt ? ODT_MIME : DOCX_MIME }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(file.name.replace(/\.[^.]+$/, "") + ext, ext, "document");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} accept={input.extensions.join(",") + "," + input.mimeTypes.join(",")} hint={ui.hint} onFiles={(fs) => fs[0] && void load(fs[0])} />
      {error && (
        <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="od-error">
          <CircleAlert size={18} aria-hidden="true" /> {error}
        </p>
      )}
      {file && stats && (
        <div className="card grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
          <div className="sm:col-span-2">
            <p className="font-semibold [overflow-wrap:anywhere]" data-testid="od-name">
              {file.name}
            </p>
            {file.doc.title && (
              <p className="text-muted text-sm [overflow-wrap:anywhere]" data-testid="od-title">
                {format(ui.titleIs!, { title: file.doc.title })}
              </p>
            )}
            <p className="text-muted text-sm" data-testid="od-stats">
              {format(ui.stats!, { paragraphs: nf.format(stats.paragraphs), tables: nf.format(stats.tables), images: nf.format(stats.images), words: nf.format(stats.words) })}
            </p>
          </div>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{ui.font}</span>
            <select className="input min-h-11" value={font} onChange={(e) => setFont(e.target.value)} data-testid="od-font">
              {(FONTS.includes(font) ? FONTS : [font, ...FONTS]).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-semibold">{ui.size}</span>
            <select className="input min-h-11" value={size} onChange={(e) => setSize(Number(e.target.value))} data-testid="od-size">
              {(SIZES.includes(size) ? SIZES : [...SIZES, size].sort((a, b) => a - b)).map((s) => (
                <option key={s} value={s}>
                  {format(ui.points!, { n: nf.format(s) })}
                </option>
              ))}
            </select>
          </label>
          <div className="sm:col-span-2">
            <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
              <Download size={18} aria-hidden="true" /> {ui.download}
            </button>
          </div>
          {skipped > 0 && (
            <p className="text-muted text-sm sm:col-span-2" data-testid="od-skipped">
              {format(ui.skipped!, { n: nf.format(skipped) })}
            </p>
          )}
          <p className="text-muted text-xs sm:col-span-2">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
