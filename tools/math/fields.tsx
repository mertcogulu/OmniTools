"use client";

/** Small shared pieces for the calculators. */
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";

export function NumberField({ label, value, onChange, testId, className = "w-32" }: { label: string; value: string; onChange: (v: string) => void; testId?: string; className?: string }) {
  return (
    <input
      type="text"
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      aria-label={label}
      className={`input font-mono ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value.slice(0, 64))}
      data-testid={testId}
    />
  );
}

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { common } = useI18n();
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const copied = copiedText === text;
  return (
    <button
      type="button"
      className="btn btn-ghost min-h-9 shrink-0 px-2"
      disabled={!text}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopiedText(text);
      }}
      aria-label={label ?? common.calculator.copy}
      title={label ?? common.calculator.copy}
    >
      {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
    </button>
  );
}
