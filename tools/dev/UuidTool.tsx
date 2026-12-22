"use client";

/** UUID generator: version 4 or 7, up to a few thousand at once. */
import { Check, Copy, Download, RefreshCw } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { NoInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { generateUuids, type UuidVersion } from "./uuid";

export function UuidTool({ slug, input, messages: toolMessages }: ToolUiProps<NoInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["uuid-generator"]).ui;
  const { common } = useI18n();
  const [version, setVersion] = useState<UuidVersion>(4);
  const [countText, setCountText] = useState("1");
  const [uppercase, setUppercase] = useState(false);
  const [hyphens, setHyphens] = useState(true);
  const [round, setRound] = useState(0);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const countId = useId();
  const outputId = useId();

  const count = Math.min(input.maxCount, Math.max(1, Math.floor(Number(countText)) || 1));
  // `round` makes a new batch on request.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ids = useMemo(() => generateUuids(count, { version, uppercase, hyphens }), [count, version, uppercase, hyphens, round]);
  const text = ids.join("\n");
  const url = useMemo(() => URL.createObjectURL(new Blob([text + "\n"], { type: "text/plain" })), [text]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const copied = copiedText === text;

  async function copy() {
    await navigator.clipboard.writeText(text);
    setCopiedText(text);
    recordRecent(slug);
  }

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-x-6 gap-y-4 p-4 sm:p-5">
        <fieldset>
          <legend className="mb-1.5 text-sm font-semibold">{ui.version}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {([4, 7] as const).map((v) => (
              <label key={v} className="flex items-center gap-2 text-sm">
                <input type="radio" name="uuid-version" checked={version === v} onChange={() => setVersion(v)} className="accent-[var(--color-accent)] size-4" />
                {v === 4 ? ui.v4 : ui.v7}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor={countId} className="text-sm font-semibold">
            {ui.count}
          </label>
          <input
            id={countId}
            type="number"
            inputMode="numeric"
            min={1}
            max={input.maxCount}
            className="input mt-1 w-28"
            value={countText}
            onChange={(e) => setCountText(e.target.value)}
            onBlur={() => setCountText(String(count))}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={uppercase} onChange={(e) => setUppercase(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
            {ui.uppercase}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={hyphens} onChange={(e) => setHyphens(e.target.checked)} className="accent-[var(--color-accent)] size-4" />
            {ui.hyphens}
          </label>
        </div>
        <button type="button" className="btn btn-primary ml-auto" onClick={() => setRound((r) => r + 1)}>
          <RefreshCw size={18} aria-hidden="true" /> {ui.action}
        </button>
      </div>

      <div className="card p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <label htmlFor={outputId} className="text-sm font-semibold">
            {ui.outputLabel}
          </label>
          <div className="ml-auto flex gap-2">
            <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={copy}>
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? ui.copied : ui.copy}
            </button>
            <a href={url} download={`${ui.fileName}.txt`} className="btn btn-primary min-h-9 px-3 text-sm" data-testid="download-link" onClick={() => recordRecent(slug)}>
              <Download size={16} aria-hidden="true" /> {common.actions.download}
            </a>
          </div>
        </div>
        <textarea
          id={outputId}
          readOnly
          rows={Math.min(12, Math.max(3, count))}
          className="input w-full resize-y py-3 font-mono text-sm"
          value={text}
          spellCheck={false}
          data-testid="uuid-output"
        />
        {version === 7 && <p className="text-muted mt-2 text-xs">{ui.v7Note}</p>}
      </div>
    </div>
  );
}
