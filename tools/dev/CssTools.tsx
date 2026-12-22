"use client";

/** CSS formatter and CSS minifier: paste or type, live result. */
import { CircleAlert } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { CssSyntaxError, cssStats, formatCss, minifyCss, type CssFormatOptions } from "./css";

const EXAMPLE = `/*! Theme v2 — MIT */
:root{--brand:#4f46e5;--radius:  12px}
/* Buttons */
.btn , .btn-link{display:inline-flex;align-items:center;padding:.5rem 1rem;border-radius:var(--radius);background:var(--brand);color:#fff!important}
.btn:hover>svg{transform:translateX(2px)}
@media (max-width:600px){.btn{width:100%;padding:calc(.5rem + 2px) 1rem}}`;

export const CssFormatterTool = make("format");
export const CssMinifierTool = make("minify");

function make(mode: "format" | "minify") {
  return function CssTool(props: ToolUiProps<TextInputSpec>) {
    return <CssScreen mode={mode} {...props} />;
  };
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

function CssScreen({ mode, slug, input, messages }: ToolUiProps<TextInputSpec> & { mode: "format" | "minify" }) {
  const toolUi = (messages as Messages["tools"]["css-formatter"]).ui;
  const { common, locale } = useI18n();
  const ui = common.css;
  const box = useTextBox(slug, input.maxChars, EXAMPLE);
  const text = useDeferredValue(box.text);
  const [indent, setIndent] = useState<CssFormatOptions["indent"]>(2);
  const [perLine, setPerLine] = useState(true);
  const [keepLicense, setKeepLicense] = useState(true);
  const [removeEmpty, setRemoveEmpty] = useState(true);
  const indentId = useId();
  const nf = new Intl.NumberFormat(locale);

  const result = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const out = mode === "format" ? formatCss(text, { indent, selectorPerLine: perLine }) : minifyCss(text, { keepLicense, removeEmpty });
      return { ok: true as const, out, stats: cssStats(text) };
    } catch (e) {
      if (e instanceof CssSyntaxError) return { ok: false as const, reason: e.reason, line: e.line };
      throw e;
    }
  }, [text, mode, indent, perLine, keepLicense, removeEmpty]);

  const bytes = (s: string) => new TextEncoder().encode(s).length;

  return (
    <div className="space-y-4">
      <TextBox box={box} label={toolUi.inputLabel} placeholder={toolUi.placeholder} rows="min-h-64" mono />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        {mode === "format" ? (
          <>
            <div>
              <label htmlFor={indentId} className="block text-sm font-semibold">
                {ui.indent}
              </label>
              <select id={indentId} className="input mt-1" value={String(indent)} onChange={(e) => setIndent(e.target.value === "tab" ? "tab" : (Number(e.target.value) as 2 | 4))} data-testid="css-indent">
                <option value="2">{ui.indent2}</option>
                <option value="4">{ui.indent4}</option>
                <option value="tab">{ui.tab}</option>
              </select>
            </div>
            <Check label={ui.selectorPerLine} checked={perLine} onChange={setPerLine} testId="css-per-line" />
          </>
        ) : (
          <>
            <Check label={ui.keepLicense} checked={keepLicense} onChange={setKeepLicense} testId="css-license" />
            <Check label={ui.removeEmpty} checked={removeEmpty} onChange={setRemoveEmpty} testId="css-empty" />
          </>
        )}
      </div>
      {result && (
        <div className="card space-y-3 p-4" aria-live="polite">
          {!result.ok ? (
            <p role="alert" className="text-danger flex items-start gap-2 font-semibold" data-testid="css-error">
              <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              {format(ui.errorAt, { line: nf.format(result.line) })} {ui.errors[result.reason]}
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="css-summary">
                {format(ui.summary, { rules: nf.format(result.stats.rules), declarations: nf.format(result.stats.declarations) })}
                {mode === "minify" && (
                  <>
                    {" · "}
                    {format(ui.saved, {
                      before: formatBytes(bytes(text), locale),
                      after: formatBytes(bytes(result.out), locale),
                      percent: nf.format(Math.max(0, Math.round((1 - bytes(result.out) / Math.max(1, bytes(text))) * 100))),
                    })}
                  </>
                )}
              </p>
              <Output label={toolUi.output} text={result.out} testId="css-output" download={{ name: mode === "format" ? "styles.css" : "styles.min.css", label: common.actions.download, type: "text/css;charset=utf-8" }} />
              <p className="text-muted text-xs">{ui.note}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
