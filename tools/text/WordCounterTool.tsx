"use client";

/** Word counter: live counts for typed, pasted or opened text. */
import { FileText, X } from "lucide-react";
import { useDeferredValue, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { readTextFile, TEXT_FILE_LIMIT } from "./read-text-file";
import { textStats } from "./word-count";

export function WordCounterTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["word-counter"]).ui;
  const { locale, common } = useI18n();
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const deferred = useDeferredValue(text);
  const stats = useMemo(() => textStats(deferred, locale), [deferred, locale]);
  const fileRef = useRef<HTMLInputElement>(null);
  const recorded = useRef(false);
  const id = useId();
  const nf = new Intl.NumberFormat(locale);

  function change(value: string) {
    setText(value.slice(0, input.maxChars));
    setNotice(value.length > input.maxChars ? format(common.textTool.truncated, { chars: nf.format(input.maxChars) }) : "");
    if (!recorded.current && value) {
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

  const minutes = (m: number) => (m === 0 ? "0" : m < 1 ? common.textTool.underMinute : format(common.textTool.minutes, { n: nf.format(Math.round(m)) }));
  const cells: [string, string, string][] = [
    ["words", ui.words, nf.format(stats.words)],
    ["characters", ui.characters, nf.format(stats.characters)],
    ["characters-no-spaces", ui.charactersNoSpaces, nf.format(stats.charactersNoSpaces)],
    ["sentences", ui.sentences, nf.format(stats.sentences)],
    ["paragraphs", ui.paragraphs, nf.format(stats.paragraphs)],
    ["lines", ui.lines, nf.format(stats.lines)],
    ["reading", ui.readingTime, minutes(stats.readingMinutes)],
    ["speaking", ui.speakingTime, minutes(stats.speakingMinutes)],
  ];

  return (
    <div className="space-y-4">
      <section aria-label={ui.statsLabel} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {cells.map(([key, label, value]) => (
          <div key={key} className="card px-3 py-2.5" data-testid={`stat-${key}`}>
            <p className="text-muted text-xs">{label}</p>
            <p className="text-xl font-bold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

      <div className="card p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="text-sm font-semibold">
            {ui.inputLabel}
          </label>
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => fileRef.current?.click()}>
              <FileText size={16} aria-hidden="true" /> {common.textTool.openFile}
            </button>
            <button type="button" className="btn btn-ghost min-h-9 px-3 text-sm" onClick={() => change("")} disabled={!text}>
              <X size={16} aria-hidden="true" /> {common.textTool.clear}
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.csv,.html,.srt,text/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="text-file-input"
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        <textarea
          id={id}
          className="input min-h-72 w-full resize-y py-3 font-[inherit] leading-relaxed"
          value={text}
          onChange={(e) => change(e.target.value)}
          placeholder={ui.placeholder}
          spellCheck
          data-testid="text-input"
        />
        {notice && (
          <p role="status" className="text-muted mt-2 text-sm">
            {notice}
          </p>
        )}
      </div>
    </div>
  );
}
