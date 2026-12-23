"use client";

/** CMYK approximation, colour palette generator and CSS colour name finder. */
import { useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { ColorInput, Slider, useTouch } from "@/tools/css/CssTools";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber } from "@/tools/units/units";
import { Output } from "@/tools/web/SeoTools";
import { parseColor, roundRgb, toHex, toRgbString, type RGBA } from "./color";
import { cmykToRgb, namedColor, nearestNamed, palette, rgbToCmyk, SCHEMES, tintsAndShades, type CMYK, type Scheme } from "./palette";

type Ui = Record<string, string>;
const uiOf = (messages: unknown) => (messages as { ui: Ui & { schemes?: Record<string, string> } }).ui;

function Swatch({ color, label, testId, small }: { color: RGBA; label: string; testId?: string; small?: boolean }) {
  const hex = toHex(roundRgb(color));
  return (
    <div className="min-w-0" data-testid={testId}>
      <div className="border-border-strong h-16 rounded-lg border" style={{ background: hex }} role="img" aria-label={label} />
      <p className={`mt-1 flex items-center gap-1 font-mono ${small ? "text-xs" : "text-sm"}`}>
        {hex}
        <CopyButton text={hex} />
      </p>
    </div>
  );
}

/* ---------- T355 CMYK ---------- */

const round1 = (x: number) => Math.round(x * 10) / 10;

export function CmykTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const [color, setColor] = useState("#3b82f6");
  const [cmyk, setCmyk] = useState<CMYK>({ c: 0, m: 60, y: 100, k: 0 });
  const parsed = parseColor(color);
  const fromColor = parsed ? rgbToCmyk(parsed) : null;
  const cmykText = fromColor ? `cmyk(${[fromColor.c, fromColor.m, fromColor.y, fromColor.k].map((x) => `${Math.round(x)}%`).join(" ")})` : "";
  const fromCmyk = roundRgb(cmykToRgb(cmyk));
  const setPart = (k: keyof CMYK) => (v: number) => {
    touch();
    setCmyk((s) => ({ ...s, [k]: v }));
  };

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="cmyk-a">
        <h2 id="cmyk-a" className="text-base font-semibold">
          {ui.toCmyk}
        </h2>
        <ColorInput
          label={ui.color!}
          value={color}
          onChange={(v) => {
            touch();
            setColor(v);
          }}
          testId="cmyk-color"
          invalid={ui.invalidColor!}
        />
        {fromColor && (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-live="polite">
              {(["c", "m", "y", "k"] as const).map((k) => (
                <div key={k} className="border-border rounded-lg border p-3">
                  <dt className="text-muted text-sm">{ui[k]}</dt>
                  <dd className="text-2xl font-bold tabular-nums" data-testid={`cmyk-out-${k}`}>
                    {formatNumber(round1(fromColor[k]), locale)}%
                  </dd>
                </div>
              ))}
            </dl>
            <p className="flex items-center gap-1 font-mono text-sm" data-testid="cmyk-text">
              {cmykText}
              <CopyButton text={cmykText} />
            </p>
          </>
        )}
      </section>
      <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="cmyk-b">
        <h2 id="cmyk-b" className="text-base font-semibold">
          {ui.fromCmyk}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {(["c", "m", "y", "k"] as const).map((k) => (
            <Slider key={k} label={ui[k]!} value={cmyk[k]} onChange={setPart(k)} min={0} max={100} unit="%" testId={`cmyk-in-${k}`} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4" aria-live="polite">
          <div className="border-border-strong size-16 rounded-lg border" style={{ background: toHex(fromCmyk) }} role="img" aria-label={format(ui.swatch!, { color: toHex(fromCmyk) })} />
          <div className="font-mono text-sm">
            <p className="flex items-center gap-1" data-testid="cmyk-hex">
              {toHex(fromCmyk)}
              <CopyButton text={toHex(fromCmyk)} />
            </p>
            <p className="flex items-center gap-1">
              {toRgbString(fromCmyk)}
              <CopyButton text={toRgbString(fromCmyk)} />
            </p>
          </div>
        </div>
        <p className="text-muted text-sm">{ui.note}</p>
      </section>
    </div>
  );
}

/* ---------- T356 palette ---------- */

export function PaletteTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const touch = useTouch(slug);
  const [color, setColor] = useState("#3b82f6");
  const [scheme, setScheme] = useState<Scheme>("analogous");
  const schemeId = useId();
  const base = parseColor(color);
  const colors = base ? palette(base, scheme).map(roundRgb) : [];
  const tones = base ? tintsAndShades(base, 4).map(roundRgb) : [];
  const css = base ? `:root {\n${colors.map((c, i) => `  --color-${i + 1}: ${toHex(c)};`).join("\n")}\n${tones.map((c, i) => `  --tone-${(i + 1) * 100}: ${toHex(c)};`).join("\n")}\n}` : "";

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <ColorInput
          label={ui.base!}
          value={color}
          onChange={(v) => {
            touch();
            setColor(v);
          }}
          testId="pal-color"
          invalid={ui.invalidColor!}
        />
        <div>
          <label htmlFor={schemeId} className="text-sm font-semibold">
            {ui.scheme}
          </label>
          <select
            id={schemeId}
            className="input mt-1 w-full"
            value={scheme}
            onChange={(e) => {
              touch();
              setScheme(e.target.value as Scheme);
            }}
            data-testid="pal-scheme"
          >
            {SCHEMES.map((s) => (
              <option key={s} value={s}>
                {ui.schemes?.[s]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {base && (
        <div className="card space-y-5 p-4 sm:p-5">
          <section aria-labelledby="pal-a">
            <h2 id="pal-a" className="mb-2 text-base font-semibold">
              {ui.schemes?.[scheme]}
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-6" data-testid="pal-colors">
              {colors.map((c, i) => (
                <Swatch key={i} color={c} label={format(ui.swatch!, { color: toHex(c) })} />
              ))}
            </div>
          </section>
          <section aria-labelledby="pal-b">
            <h2 id="pal-b" className="mb-2 text-base font-semibold">
              {ui.tones}
            </h2>
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9" data-testid="pal-tones">
              {tones.map((c, i) => (
                <Swatch key={i} color={c} label={format(ui.swatch!, { color: toHex(c) })} small />
              ))}
            </div>
          </section>
          <Output label={ui.css!} text={css} testId="css-output" download={{ name: "palette.css", label: ui.download!, type: "text/css;charset=utf-8" }} />
        </div>
      )}
    </div>
  );
}

/* ---------- T375 colour name finder ---------- */

export function ColorNameTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const [text, setText] = useState("#6a5acd");
  const id = useId();
  const named = namedColor(text.trim());
  const color = named ?? parseColor(text);
  const matches = color ? nearestNamed(color, 6) : [];
  const verdict = (d: number) => (d < 0.05 ? ui.exact : d < 2 ? ui.veryClose : d < 5 ? ui.close : ui.far);

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <label htmlFor={id} className="text-sm font-semibold">
          {ui.input}
        </label>
        <div className="flex gap-2">
          <input
            type="color"
            className="border-border-strong h-11 w-12 shrink-0 cursor-pointer rounded-lg border bg-transparent p-1"
            value={color ? toHex({ ...roundRgb(color), a: 1 }) : "#000000"}
            onChange={(e) => {
              touch();
              setText(e.target.value);
            }}
            aria-label={ui.input}
            tabIndex={-1}
          />
          <input
            id={id}
            type="text"
            className="input min-w-0 flex-1 font-mono"
            value={text}
            onChange={(e) => {
              touch();
              setText(e.target.value.slice(0, 80));
            }}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={!color}
            aria-describedby={`${id}-hint`}
            data-testid="name-input"
          />
        </div>
        <p id={`${id}-hint`} className={color ? "text-muted text-sm" : "text-danger text-sm"}>
          {color ? (named ? format(ui.isNamed!, { hex: toHex(named) }) : ui.hint) : ui.invalid}
        </p>
      </div>
      {color && (
        <div className="card p-4 sm:p-5" aria-live="polite">
          <h2 className="mb-3 text-base font-semibold">{ui.nearest}</h2>
          <ol className="divide-border divide-y" data-testid="name-results">
            {matches.map((m) => (
              <li key={m.name} className="flex flex-wrap items-center gap-3 py-2">
                <span className="border-border-strong size-10 shrink-0 rounded-md border" style={{ background: m.hex }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1 font-mono font-semibold">
                    {m.name}
                    <CopyButton text={m.name} />
                  </span>
                  <span className="text-muted font-mono text-xs">{m.hex}</span>
                </span>
                <span className="text-sm">
                  {verdict(m.distance)}
                  <span className="text-muted"> · ΔE {formatNumber(Math.round(m.distance * 10) / 10, locale)}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
