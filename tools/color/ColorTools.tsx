"use client";

/** HEX/RGB/HSL converters (one screen, different starting format) and the WCAG contrast checker. */
import { ArrowUpDown, Check, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { composite, contrastRatio, formatRatio, parseColor, roundRgb, suggestText, toHex, toHslString, toRgbString, WCAG_LEVELS, WHITE, type RGBA } from "./color";

type Target = "hex" | "rgb" | "hsl";
type Common = Messages["common"]["color"];

const checker = "bg-[conic-gradient(#ccc_25%,#fff_0_50%,#ccc_0_75%,#fff_0)] bg-[length:16px_16px]";

function Swatch({ color, label, className = "size-16" }: { color: RGBA | null; label: string; className?: string }) {
  return (
    <div className={`border-border-strong shrink-0 overflow-hidden rounded-lg border ${checker} ${className}`} role="img" aria-label={label}>
      <div className="size-full" style={{ background: color ? toRgbString(color) : "transparent" }} />
    </div>
  );
}

function ColorField({ label, value, onChange, testId, c }: { label: string; value: string; onChange: (v: string) => void; testId: string; c: Common }) {
  const id = useId();
  const parsed = parseColor(value);
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input
          type="color"
          className="border-border-strong h-11 w-12 shrink-0 cursor-pointer rounded-lg border bg-transparent p-1"
          value={parsed ? toHex({ ...parsed, a: 1 }) : "#000000"}
          onChange={(e) => onChange(e.target.value)}
          aria-label={format(c.picker, { label })}
        />
        <input id={id} className="input min-w-0 flex-1 font-mono" value={value} onChange={(e) => onChange(e.target.value.slice(0, 200))} spellCheck={false} autoComplete="off" autoCapitalize="off" aria-invalid={!parsed} data-testid={testId} />
      </div>
      {!parsed && value.trim() !== "" && <p className="text-danger mt-1 text-sm">{c.invalid}</p>}
    </div>
  );
}

export function makeColorConverter(from: Target, to: Target) {
  const EXAMPLES: Record<Target, string> = { hex: "#3b82f6", rgb: "rgb(59 130 246)", hsl: "hsl(217 91% 60%)" };
  return function ColorConverter({ slug, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["hex-to-rgb"]).ui;
    const { common } = useI18n();
    const c = common.color;
    const [text, setText] = useState(EXAMPLES[from]);
    const [touched, setTouched] = useState(false);
    useEffect(() => {
      if (touched) recordRecent(slug);
    }, [touched, slug]);
    const color = parseColor(text);
    const rows: [Target | "rgbLegacy" | "hslLegacy" | "hexUpper", string][] = color
      ? [
          ["hex", toHex(color)],
          ["hexUpper", toHex(color, true)],
          ["rgb", toRgbString(color)],
          ["rgbLegacy", toRgbString(color, true)],
          ["hsl", toHslString(color)],
          ["hslLegacy", toHslString(color, true)],
        ]
      : [];
    // The format this page converts to comes first.
    rows.sort((x, y) => Number(y[0].startsWith(to)) - Number(x[0].startsWith(to)));

    return (
      <div className="space-y-4">
        <div className="card space-y-3 p-4 sm:p-5">
          <ColorField
            label={ui.input}
            value={text}
            onChange={(v) => {
              setText(v);
              setTouched(true);
            }}
            testId="color-input"
            c={c}
          />
          <p className="text-muted text-xs">{c.accepts}</p>
        </div>
        {color && (
          <div className="card flex flex-col gap-4 p-4 sm:flex-row sm:p-5" aria-live="polite">
            <Swatch color={color} label={format(c.swatch, { color: toHex(color) })} className="h-24 w-full sm:h-auto sm:w-32" />
            <dl className="divide-border min-w-0 flex-1 divide-y">
              {rows.map(([k, v], i) => (
                <div key={k} className="flex items-center justify-between gap-2 py-1.5">
                  <dt className={`text-sm ${i === 0 ? "font-semibold" : "text-muted"}`}>{c.formats[k]}</dt>
                  <dd className="flex min-w-0 items-center gap-1">
                    <code className={`font-mono text-sm break-all ${i === 0 ? "text-base font-bold" : ""}`} data-testid={`color-out-${k}`}>
                      {v}
                    </code>
                    <CopyButton text={v} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {color && color.a < 1 && <p className="text-muted text-xs">{c.alphaNote}</p>}
      </div>
    );
  };
}

export function ContrastTool({ slug, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["color-contrast-checker"]).ui;
  const { common } = useI18n();
  const c = common.color;
  const [fgText, setFg] = useState("#6b7280");
  const [bgText, setBg] = useState("#ffffff");
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) recordRecent(slug);
  }, [touched, slug]);
  const fg = parseColor(fgText);
  const bg = parseColor(bgText);
  const ratio = fg && bg ? contrastRatio(fg, bg) : null;
  const flatBg = bg ? (bg.a < 1 ? composite(bg, WHITE) : bg) : null;
  const suggestion = fg && bg && ratio !== null && ratio < 4.5 ? suggestText(fg, bg, 4.5) : null;
  const set = (fn: (v: string) => void) => (v: string) => {
    fn(v);
    setTouched(true);
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <ColorField label={ui.text} value={fgText} onChange={set(setFg)} testId="contrast-fg" c={c} />
          <button
            type="button"
            className="btn btn-secondary min-h-11 shrink-0 px-3"
            onClick={() => {
              setFg(bgText);
              setBg(fgText);
            }}
            aria-label={ui.swap}
            title={ui.swap}
          >
            <ArrowUpDown size={18} aria-hidden="true" className="sm:rotate-90" />
          </button>
          <ColorField label={ui.background} value={bgText} onChange={set(setBg)} testId="contrast-bg" c={c} />
        </div>
        <p className="text-muted text-xs">{c.accepts}</p>
      </div>

      {ratio !== null && fg && flatBg && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-muted text-sm">{ui.ratio}</p>
            <p className="flex items-center gap-1">
              <output className="text-4xl font-bold" data-testid="contrast-ratio">
                {formatRatio(ratio)}:1
              </output>
            </p>
          </div>
          <div className="rounded-lg border p-4" style={{ background: toRgbString(flatBg), color: toRgbString(fg), borderColor: toRgbString(fg) }}>
            <p className="text-base">{ui.sampleNormal}</p>
            <p className="mt-2 text-2xl font-bold">{ui.sampleLarge}</p>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2" data-testid="contrast-levels">
            {WCAG_LEVELS.map((lvl) => {
              const pass = ratio >= lvl.min;
              return (
                <li key={lvl.id} className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm ${pass ? "bg-success-soft" : "bg-danger-soft"}`} data-testid={`level-${lvl.id}`}>
                  <span>
                    <span className="font-semibold">{ui.levels[lvl.id]}</span> <span className="text-muted">· {lvl.min}:1</span>
                  </span>
                  <span className="flex items-center gap-1 font-semibold">
                    {pass ? <Check size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
                    {pass ? ui.pass : ui.fail}
                  </span>
                </li>
              );
            })}
          </ul>
          {suggestion && (
            <div className="bg-surface-2 flex flex-wrap items-center gap-3 rounded-lg p-3 text-sm" data-testid="contrast-suggestion">
              <Swatch color={suggestion} label={toHex(suggestion)} className="size-8" />
              <span className="min-w-0 flex-1">{format(ui.suggestion, { color: toHex(suggestion), ratio: formatRatio(contrastRatio(suggestion, bg!)) })}</span>
              <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => set(setFg)(toHex(roundRgb(suggestion)))}>
                {ui.useSuggestion}
              </button>
            </div>
          )}
          {(fg.a < 1 || (bg && bg.a < 1)) && <p className="text-muted text-xs">{ui.alphaNote}</p>}
        </div>
      )}
      <p className="text-muted text-xs">{ui.note}</p>
    </div>
  );
}

export const HexToRgbTool = makeColorConverter("hex", "rgb");
export const RgbToHexTool = makeColorConverter("rgb", "hex");
export const RgbToHslTool = makeColorConverter("rgb", "hsl");
export const HslToRgbTool = makeColorConverter("hsl", "rgb");
