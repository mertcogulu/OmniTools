"use client";

/** JavaScript formatter and JavaScript minifier: paste or type, live result. */
import { CircleAlert } from "lucide-react";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { formatJs, jsStats, JsSyntaxError, minifyJs, type JsFormatOptions } from "./js";

const EXAMPLE = `/*! Counter v1 — MIT */
// Counts clicks and shows them
const counter = { count: 0, label: \`Clicked \${0} times\` }
function render(el){el.textContent=\`Clicked \${counter.count} time\${counter.count===1?"":"s"}\`}
document.querySelector("#btn")?.addEventListener("click",(e)=>{counter.count++;if(counter.count>10&&!/test/i.test(location.search)){alert("That's a lot of clicks")}render(e.target)})`;

type Ui = Record<string, string>;

export const JsFormatterTool = make("format");
export const JsMinifierTool = make("minify");

function make(mode: "format" | "minify") {
  return function JsTool(props: ToolUiProps<TextInputSpec>) {
    return <JsScreen mode={mode} {...props} />;
  };
}

function JsScreen({ mode, slug, input, messages }: ToolUiProps<TextInputSpec> & { mode: "format" | "minify" }) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const box = useTextBox(slug, input.maxChars, EXAMPLE);
  const text = useDeferredValue(box.text);
  const [indent, setIndent] = useState<JsFormatOptions["indent"]>(2);
  const [keepLicense, setKeepLicense] = useState(true);
  const indentId = useId();
  const nf = new Intl.NumberFormat(locale);

  const result = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const out = mode === "format" ? formatJs(text, { indent }) : minifyJs(text, { keepLicense });
      return { ok: true as const, out, stats: jsStats(text) };
    } catch (e) {
      if (e instanceof JsSyntaxError) return { ok: false as const, reason: e.reason, line: e.line };
      throw e;
    }
  }, [text, mode, indent, keepLicense]);

  const bytes = (s: string) => new TextEncoder().encode(s).length;

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-64" mono />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        {mode === "format" ? (
          <div>
            <label htmlFor={indentId} className="block text-sm font-semibold">
              {ui.indent}
            </label>
            <select id={indentId} className="input mt-1" value={String(indent)} onChange={(e) => setIndent(e.target.value === "tab" ? "tab" : (Number(e.target.value) as 2 | 4))} data-testid="js-indent">
              <option value="2">{ui.indent2}</option>
              <option value="4">{ui.indent4}</option>
              <option value="tab">{ui.tab}</option>
            </select>
          </div>
        ) : (
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={keepLicense} onChange={(e) => setKeepLicense(e.target.checked)} data-testid="js-license" />
            {ui.keepLicense}
          </label>
        )}
      </div>
      {result && (
        <div className="card space-y-3 p-4" aria-live="polite">
          {!result.ok ? (
            <p role="alert" className="text-danger flex items-start gap-2 font-semibold" data-testid="js-error">
              <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              {format(ui.errorAt!, { line: nf.format(result.line) })} {ui[`error_${result.reason}`]}
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="js-summary">
                {format(ui.summary!, { lines: nf.format(result.stats.lines), tokens: nf.format(result.stats.tokens), comments: nf.format(result.stats.comments) })}
                {mode === "minify" && (
                  <>
                    {" · "}
                    {format(ui.saved!, {
                      before: formatBytes(bytes(text), locale),
                      after: formatBytes(bytes(result.out), locale),
                      percent: nf.format(Math.max(0, Math.round((1 - bytes(result.out) / Math.max(1, bytes(text))) * 100))),
                    })}
                  </>
                )}
              </p>
              <Output label={ui.output!} text={result.out} testId="js-output" download={{ name: mode === "format" ? "script.js" : "script.min.js", label: common.actions.download, type: "text/javascript;charset=utf-8" }} />
              <p className="text-muted text-xs">{ui.note}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
