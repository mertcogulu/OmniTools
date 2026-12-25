"use client";

/** HTML to DOCX (own code): headings, formatting, links, lists, tables and embedded images. */
import { Download } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { sanitizeFileName } from "@/lib/validation/files";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import type { Block } from "./docx";
import { writeDocx } from "./docx-writer";
import { htmlToDocxModel } from "./html-to-docx";

type Ui = Record<string, string>;
const FONTS = ["Calibri", "Arial", "Times New Roman", "Georgia", "Verdana", "Courier New"];
const SIZES = [9, 10, 10.5, 11, 12, 14, 16];

/** Headings and paragraphs of the body (not inside tables); images anywhere. */
function countBlocks(blocks: Block[], acc = { paragraphs: 0, headings: 0, tables: 0, images: 0 }, inTable = false) {
  for (const b of blocks) {
    if (b.type === "table") {
      acc.tables++;
      for (const r of b.rows) for (const c of r.cells) countBlocks(c.blocks, acc, true);
    } else {
      if (!inTable) {
        if (b.heading) acc.headings++;
        else acc.paragraphs++;
      }
      acc.images += b.runs.filter((r) => r.image).length;
    }
  }
  return acc;
}

export function HtmlToDocxTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { locale } = useI18n();
  const box = useTextBox(slug, input.maxChars);
  const html = useDeferredValue(box.text);
  const [font, setFont] = useState("Calibri");
  const [size, setSize] = useState(11);
  const [title, setTitle] = useState<string | null>(null);
  const [name, setName] = useState("document");
  const nf = new Intl.NumberFormat(locale);
  const model = useMemo(() => (html.trim() ? htmlToDocxModel(html) : null), [html]);
  const stats = useMemo(() => (model ? countBlocks(model.blocks) : null), [model]);
  const docTitle = title ?? model?.title ?? "";

  function make() {
    if (!model) return;
    const bytes = writeDocx(model.blocks, model.media, { font, size, title: docTitle.trim() || undefined, lang: { tr: "tr-TR", ru: "ru-RU" }[locale as string] ?? "en-US" });
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = sanitizeFileName(`${name.trim() || "document"}.docx`, ".docx", "document");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const empty = !model || model.blocks.length === 0;
  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-64" mono />
      <div className="card grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.font}</span>
          <select className="input min-h-11" value={font} onChange={(e) => setFont(e.target.value)} data-testid="hd-font">
            {FONTS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.size}</span>
          <select className="input min-h-11" value={size} onChange={(e) => setSize(Number(e.target.value))} data-testid="hd-size">
            {SIZES.map((s) => (
              <option key={s} value={s}>
                {format(ui.points!, { n: nf.format(s) })}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.docTitle}</span>
          <input className="input min-h-11" value={docTitle} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={ui.docTitlePlaceholder} data-testid="hd-title" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-semibold">{ui.fileName}</span>
          <input className="input min-h-11" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="hd-name" />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="button" className="btn btn-primary min-h-11 px-4" onClick={make} disabled={empty} data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {ui.make}
          </button>
          <span className="text-muted text-sm" role="status" data-testid="hd-stats">
            {stats && !empty
              ? format(ui.stats!, { headings: nf.format(stats.headings), paragraphs: nf.format(stats.paragraphs), tables: nf.format(stats.tables), images: nf.format(stats.images) })
              : box.text.trim()
                ? ui.noContent
                : ui.empty}
          </span>
        </div>
        {model && model.skippedImages > 0 && (
          <p className="text-muted text-sm sm:col-span-2" data-testid="hd-skipped">
            {format(ui.skipped!, { n: nf.format(model.skippedImages) })}
          </p>
        )}
        <p className="text-muted text-xs sm:col-span-2">{ui.note}</p>
      </div>
    </div>
  );
}
