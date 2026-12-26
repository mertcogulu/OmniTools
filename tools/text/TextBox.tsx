"use client";

/** Text input with open-file and clear, shared by text and developer tools. */
import { FileText, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { readTextFile, TEXT_FILE_LIMIT } from "./read-text-file";

export function useTextBox(slug: string, maxChars: number, initial = "") {
  const { locale, common } = useI18n();
  const [text, setText] = useState(initial);
  const [notice, setNotice] = useState("");
  const recorded = useRef(false);
  const nf = new Intl.NumberFormat(locale);

  function change(value: string) {
    setText(value.slice(0, maxChars));
    setNotice(value.length > maxChars ? format(common.textTool.truncated, { chars: nf.format(maxChars) }) : "");
    if (!recorded.current && value && value !== initial) {
      recorded.current = true;
      recordRecent(slug);
    }
  }

  async function open(file: File | undefined) {
    if (!file) return;
    const result = await readTextFile(file);
    if (result.ok) change(result.text);
    else setNotice(result.reason === "too_large" ? format(common.textTool.fileTooLarge, { size: formatBytes(TEXT_FILE_LIMIT, locale) }) : common.textTool.notText);
  }
  return { text, change, open, notice };
}

export function TextBox({ box, label, placeholder, rows = "min-h-56", mono = false }: { box: ReturnType<typeof useTextBox>; label: string; placeholder: string; rows?: string; mono?: boolean }) {
  const { common } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <div className="card p-3 sm:p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
            <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
          </button>
          <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => box.change("")} disabled={!box.text}>
            <X size={16} aria-hidden="true" /> {common.textTool.clear}
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,.csv,.tsv,.html,.htm,.xml,.json,.yaml,.yml,.js,.mjs,.cjs,.css,.srt,.vcf,.eml,.log,text/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="text-file-input"
          onChange={(e) => {
            void box.open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      <textarea id={id} className={`input ${rows} w-full resize-y py-3 leading-relaxed ${mono ? "font-mono text-sm" : "font-[inherit]"}`} value={box.text} onChange={(e) => box.change(e.target.value)} placeholder={placeholder} spellCheck={false} data-testid="text-input" />
      {box.notice && (
        <p role="status" className="text-muted mt-2 text-sm">
          {box.notice}
        </p>
      )}
    </div>
  );
}
