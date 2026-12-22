"use client";

/** Mask email addresses and phone numbers in pasted text. */
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { DEFAULT_EMAIL_OPTIONS, DEFAULT_PHONE_OPTIONS, maskEmails, maskPhones, type EmailMaskOptions, type PhoneMaskOptions } from "./mask";

type Tools = Messages["tools"];
const MASK_CHARS = ["*", "•", "x", "#"];

function useRecent(slug: string, changed: boolean) {
  useEffect(() => {
    if (changed) recordRecent(slug);
  }, [changed, slug]);
}

function Shell({
  ui,
  text,
  setText,
  maxChars,
  options,
  result,
}: {
  ui: { input: string; placeholder: string; result: string; found: { other: string }; none: string; note: string };
  text: string;
  setText: (v: string) => void;
  maxChars: number;
  options: React.ReactNode;
  result: { text: string; count: number };
}) {
  const { locale } = useI18n();
  const id = useId();
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.input}
        </label>
        <textarea
          id={id}
          className="input min-h-36 w-full resize-y py-2 font-mono text-sm"
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, maxChars))}
          placeholder={ui.placeholder}
          spellCheck={false}
          data-testid="mask-input"
        />
        <div className="flex flex-wrap items-end gap-3">{options}</div>
      </div>
      {text.trim() && (
        <div className="card space-y-2 p-4 sm:p-5" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">{ui.result}</h2>
            <CopyButton text={result.text} />
          </div>
          <p className="text-sm" data-testid="mask-count">
            {result.count ? plural(locale, result.count, ui.found) : ui.none}
          </p>
          <output className="bg-surface-2 block max-h-[32rem] overflow-auto rounded-lg p-3 font-mono text-sm whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="mask-output">
            {result.text}
          </output>
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

function Select<T extends string | number>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select
        id={id}
        className="input mt-1"
        value={String(value)}
        onChange={(e) => onChange((typeof value === "number" ? Number(e.target.value) : e.target.value) as T)}
        data-testid={testId}
      >
        {options.map(([v, l]) => (
          <option key={String(v)} value={String(v)}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span>{label}</span>
    </label>
  );
}

export function MaskEmailsTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["mask-email-addresses"]).ui;
  const { common } = useI18n();
  const c = common.mask;
  const [text, setText] = useState("");
  const [o, setO] = useState<EmailMaskOptions>(DEFAULT_EMAIL_OPTIONS);
  const deferred = useDeferredValue(text);
  useRecent(slug, Boolean(text));
  const set = <K extends keyof EmailMaskOptions>(k: K) => (v: EmailMaskOptions[K]) => setO((p) => ({ ...p, [k]: v }));
  return (
    <Shell
      ui={ui}
      text={text}
      setText={setText}
      maxChars={input.maxChars}
      result={maskEmails(deferred, o)}
      options={
        <>
          <Select label={ui.keepStart} value={o.keepStart} onChange={set("keepStart")} options={[0, 1, 2, 3].map((n) => [n, String(n)])} testId="mask-keep-start" />
          <Select
            label={ui.domain}
            value={o.domain}
            onChange={set("domain")}
            options={[
              ["full", ui.domains.full],
              ["tld", ui.domains.tld],
              ["none", ui.domains.none],
            ]}
            testId="mask-domain"
          />
          <Select label={c.maskChar} value={o.maskChar} onChange={set("maskChar")} options={MASK_CHARS.map((m) => [m, m])} testId="mask-char" />
          <Check label={ui.fixedLength} checked={o.fixedLength} onChange={set("fixedLength")} testId="mask-fixed" />
        </>
      }
    />
  );
}

export function MaskPhonesTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["mask-phone-numbers"]).ui;
  const { common } = useI18n();
  const c = common.mask;
  const [text, setText] = useState("");
  const [o, setO] = useState<PhoneMaskOptions>(DEFAULT_PHONE_OPTIONS);
  const deferred = useDeferredValue(text);
  useRecent(slug, Boolean(text));
  const set = <K extends keyof PhoneMaskOptions>(k: K) => (v: PhoneMaskOptions[K]) => setO((p) => ({ ...p, [k]: v }));
  return (
    <Shell
      ui={ui}
      text={text}
      setText={setText}
      maxChars={input.maxChars}
      result={maskPhones(deferred, o)}
      options={
        <>
          <Select label={ui.keepLast} value={o.keepLast} onChange={set("keepLast")} options={[0, 1, 2, 3, 4].map((n) => [n, String(n)])} testId="mask-keep-last" />
          <Select label={c.maskChar} value={o.maskChar} onChange={set("maskChar")} options={MASK_CHARS.map((m) => [m, m])} testId="mask-char" />
          <Check label={ui.keepCountryCode} checked={o.keepCountryCode} onChange={set("keepCountryCode")} testId="mask-country" />
        </>
      }
    />
  );
}
