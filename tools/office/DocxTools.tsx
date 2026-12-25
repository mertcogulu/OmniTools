"use client";

/** DOCX to TXT, DOCX to HTML, extract DOCX images and TXT to DOCX (own code). */
import { CircleAlert, Download, FileDown } from "lucide-react";
import { zipSync } from "fflate";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec, TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { CopyButton } from "@/tools/math/fields";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { docxStats, docxToHtml, docxToText, readDocx, type DocxDocument } from "./docx";
import { textToDocx } from "./write-docx";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const DOCX_ACCEPT = ".docx,.docm,.dotx,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function saveBlob(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function errorKey(e: unknown) {
  if (e instanceof ToolError) return e.code === "encrypted" || e.code === "encrypted_entry" ? "err_encrypted" : e.code === "wrong_format" ? "err_wrong_format" : "err_corrupt";
  return "err_corrupt";
}

function Alert({ text }: { text: string }) {
  return (
    <p role="alert" className="text-danger flex items-center gap-2 text-sm" data-testid="dx-error">
      <CircleAlert size={18} aria-hidden="true" /> {text}
    </p>
  );
}

/** Load one DOCX from the dropzone (or a hand-off) with size and format checks. */
function useDocx(slug: string, input: FileInputSpec, ui: Ui) {
  const { common, locale } = useI18n();
  const [file, setFile] = useState<{ name: string; doc: DocxDocument } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (f: File) => {
      setError(null);
      setFile(null);
      if (f.size > input.maxFileBytes) return setError(format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }));
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        // Word 97–2003 (.doc) files are OLE containers, not ZIP packages.
        if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return setError(ui.err_legacy!);
        setFile({ name: f.name, doc: readDocx(bytes) });
        recordRecent(slug);
      } catch (e) {
        setError(ui[errorKey(e)]!);
      }
    },
    [common.errors.file_too_large, input.maxFileBytes, locale, slug, ui],
  );
  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void load(handed));
  }, [slug, load]);
  return { file, error, load };
}

const PROSE =
  "space-y-3 leading-relaxed [overflow-wrap:anywhere] [&_a]:text-[var(--color-accent)] [&_a]:underline [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:text-xl [&_h2]:font-bold [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:font-semibold [&_img]:max-w-full [&_img]:h-auto [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6 [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--color-border)] [&_td]:px-2 [&_td]:py-1 [&_td_p]:m-0";

/* ---------- T179 DOCX to TXT, T183 DOCX to HTML ---------- */

export function DocxConvertTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const html = slug === "docx-to-html";
  const { file, error, load } = useDocx(slug, input, ui);
  const [listMarkers, setListMarkers] = useState(true);
  const [images, setImages] = useState(true);
  const nf = new Intl.NumberFormat(locale);

  const result = useMemo(() => {
    if (!file) return null;
    try {
      const text = docxToText(file.doc, { listMarkers });
      const page = html ? docxToHtml(file.doc, { images, lang: undefined }) : "";
      return { text, page, stats: docxStats(file.doc) };
    } catch {
      return null;
    }
  }, [file, html, images, listMarkers]);
  const body = result && html ? (/<body>\n([\s\S]*)\n<\/body>/.exec(result.page)?.[1] ?? "") : "";
  const empty = !!result && !result.text.trim() && !result.stats.images;

  function download() {
    if (!file || !result) return;
    const base = file.name.replace(/\.[^.]+$/, "");
    if (html) saveBlob(result.page, sanitizeFileName(`${base}.html`, ".html", "document"), "text/html;charset=utf-8");
    else saveBlob(result.text, sanitizeFileName(`${base}.txt`, ".txt", "document"), "text/plain;charset=utf-8");
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={DOCX_ACCEPT} hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && <Alert text={error} />}
      {file && result && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold break-all">{file.name}</p>
          <p className="text-muted text-sm" data-testid="dx-stats">
            {format(ui.stats!, { paragraphs: nf.format(result.stats.paragraphs), words: nf.format(result.stats.words), tables: nf.format(result.stats.tables), images: nf.format(result.stats.images) })}
          </p>
          {html ? (
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={images} onChange={(e) => setImages(e.target.checked)} data-testid="dx-images" />
              {ui.embedImages}
            </label>
          ) : (
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={listMarkers} onChange={(e) => setListMarkers(e.target.checked)} data-testid="dx-markers" />
              {ui.listMarkers}
            </label>
          )}
          <p className="text-muted text-xs">{ui.note}</p>
          {empty ? (
            <p role="status" className="text-sm" data-testid="dx-empty">
              {ui.empty}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-primary min-h-11 px-4" onClick={download} data-testid="download-link">
                  <Download size={18} aria-hidden="true" /> {ui.download}
                </button>
                {!html && <CopyButton text={result.text} label={ui.copy} />}
              </div>
              <h3 className="text-sm font-semibold">{ui.preview}</h3>
              {html ? (
                // Safe: docxToHtml escapes all text and attributes, keeps only http(s)/mailto links and raster data: images.
                <div className={`max-h-[32rem] overflow-auto rounded-lg border border-[var(--color-border)] p-4 ${PROSE}`} tabIndex={0} role="region" aria-label={ui.preview} data-testid="dx-preview" dangerouslySetInnerHTML={{ __html: body }} />
              ) : (
                <pre className="max-h-[32rem] overflow-auto rounded-lg border border-[var(--color-border)] p-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]" tabIndex={0} role="region" aria-label={ui.preview} data-testid="dx-preview">
                  {result.text.length > 200_000 ? `${result.text.slice(0, 200_000)}…` : result.text}
                </pre>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- T200 extract DOCX images ---------- */

const PREVIEWABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/bmp", "image/webp"]);

export function DocxImagesTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const { file, error, load } = useDocx(slug, input, ui);
  const items = useMemo(() => (file ? file.doc.media.map((m) => ({ ...m, bytes: file.doc.read(m.path) })) : []), [file]);
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const list = items.map((m) => (m.bytes && PREVIEWABLE.has(m.mime) ? URL.createObjectURL(new Blob([m.bytes as Uint8Array<ArrayBuffer>], { type: m.mime })) : ""));
    queueMicrotask(() => setUrls(list));
    return () => list.forEach((u) => u && URL.revokeObjectURL(u));
  }, [items]);
  const base = file ? file.name.replace(/\.[^.]+$/, "") : "";

  function downloadAll() {
    const zip: Record<string, Uint8Array> = {};
    for (const m of items) if (m.bytes) zip[m.name] = m.bytes;
    saveBlob(zipSync(zip, { level: 0 }) as Uint8Array<ArrayBuffer>, sanitizeFileName(`${base}-images.zip`, ".zip", "images"), "application/zip");
  }

  return (
    <div className="space-y-4">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} multiple={false} accept={DOCX_ACCEPT} hint={ui.hint!} compact={!!file} onFiles={(f) => f[0] && void load(f[0])} />
      {error && <Alert text={error} />}
      {file && (
        <div className="card space-y-3 p-3 sm:p-4">
          <p className="text-sm font-semibold" data-testid="dx-found">
            {items.length ? format(ui.found!, { n: items.length, size: formatBytes(items.reduce((s, m) => s + m.size, 0), locale) }) : ui.none}
          </p>
          {items.length > 0 && (
            <>
              <button type="button" className="btn btn-primary min-h-11 px-4" onClick={downloadAll} data-testid="download-link">
                <Download size={18} aria-hidden="true" /> {ui.downloadAll}
              </button>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="dx-list">
                {items.map((m, i) => (
                  <li key={m.path} className="flex flex-col gap-2 rounded-lg border border-[var(--color-border)] p-2">
                    <div className="bg-surface-2 flex aspect-square items-center justify-center overflow-hidden rounded">
                      {urls[i] ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={urls[i]} alt={m.name} className="max-h-full max-w-full object-contain" />
                      ) : (
                        <span className="text-muted p-2 text-center text-xs">{ui.noPreview}</span>
                      )}
                    </div>
                    <p className="text-xs break-all">
                      {m.name} · {formatBytes(m.size, locale)}
                    </p>
                    <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" disabled={!m.bytes} onClick={() => m.bytes && saveBlob(m.bytes as Uint8Array<ArrayBuffer>, sanitizeFileName(`${base}-${m.name}`, `.${m.name.split(".").pop()}`, "image"), m.mime)} aria-label={format(ui.downloadOne!, { name: m.name })} data-testid="dx-one">
                      <FileDown size={16} aria-hidden="true" /> {ui.download}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- T181 TXT to DOCX ---------- */

const FONTS = ["Calibri", "Arial", "Times New Roman", "Georgia", "Verdana", "Courier New"];
const SIZES = [9, 10, 10.5, 11, 12, 14, 16];

export function TxtToDocxTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const [font, setFont] = useState("Calibri");
  const [size, setSize] = useState(11);
  const [paragraphs, setParagraphs] = useState<"blocks" | "lines">("blocks");
  const [title, setTitle] = useState("");
  const [name, setName] = useState("document");
  const nf = new Intl.NumberFormat(locale);
  const count = useMemo(() => {
    const t = box.text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
    return t ? (paragraphs === "lines" ? t.split("\n").length : t.split(/\n[ \t]*\n/).length) : 0;
  }, [box.text, paragraphs]);

  function make() {
    const bytes = textToDocx(box.text, { font, size, paragraphs, title: title.trim() || undefined, lang: { tr: "tr-TR", ru: "ru-RU" }[locale as string] ?? "en-US" });
    saveBlob(bytes as Uint8Array<ArrayBuffer>, sanitizeFileName(`${name.trim() || "document"}.docx`, ".docx", "document"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  }

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-64" />
      <div className="card grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.font}</span>
          <select className="input min-h-11" value={font} onChange={(e) => setFont(e.target.value)} data-testid="dx-font">
            {FONTS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.size}</span>
          <select className="input min-h-11" value={size} onChange={(e) => setSize(Number(e.target.value))} data-testid="dx-size">
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {format(ui.points!, { n: nf.format(s) })}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="font-semibold">{ui.paragraphs}</span>
          <select className="input min-h-11" value={paragraphs} onChange={(e) => setParagraphs(e.target.value as "blocks" | "lines")} data-testid="dx-paragraphs">
            <option value="blocks">{ui.paraBlocks}</option>
            <option value="lines">{ui.paraLines}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.docTitle}</span>
          <input className="input min-h-11" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={ui.docTitlePlaceholder} data-testid="dx-title" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.fileName}</span>
          <input className="input min-h-11" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="dx-name" />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={make} disabled={!box.text} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.make}
          </button>
          <span className="text-muted text-sm" role="status" data-testid="dx-count">
            {box.text ? format(ui.count!, { n: nf.format(count) }) : ui.empty}
          </span>
        </div>
      </div>
    </div>
  );
}
