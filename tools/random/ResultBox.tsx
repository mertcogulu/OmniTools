"use client";

/** Read-only result with copy and download, shared by the random generators. */
import { Check, Copy, Download } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";

export function ResultBox({ label, text, fileName, rows, onUse, testId }: { label: string; text: string; fileName: string; rows: number; onUse?: () => void; testId: string }) {
  const { common } = useI18n();
  const c = common.randomTool;
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const id = useId();
  const url = useMemo(() => URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" })), [text]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const copied = copiedText === text;

  return (
    <div className="card p-3 sm:p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            className="btn btn-secondary min-h-9 px-3 text-sm"
            disabled={!text}
            onClick={async () => {
              await navigator.clipboard.writeText(text);
              setCopiedText(text);
              onUse?.();
            }}
          >
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? c.copied : c.copy}
          </button>
          <a href={text ? url : undefined} aria-disabled={!text} download={`${fileName}.txt`} className={`btn btn-primary min-h-9 px-3 text-sm ${text ? "" : "pointer-events-none opacity-50"}`} data-testid="download-link" onClick={onUse}>
            <Download size={16} aria-hidden="true" /> {common.actions.download}
          </a>
        </div>
      </div>
      <textarea id={id} readOnly rows={rows} className="input w-full resize-y py-3 font-mono text-sm" value={text} spellCheck={false} data-testid={testId} />
    </div>
  );
}
