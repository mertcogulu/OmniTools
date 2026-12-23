"use client";

/**
 * CSS generators with a live preview (gradient, box shadow, border radius) and design
 * calculators (aspect ratio, type scale). Everything runs in the page; the CSS is text
 * to copy or download.
 */
import { Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { parseColor, toHex, toRgbString } from "@/tools/color/color";
import { makeCalculator } from "@/tools/finance/Calculator";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import { Output } from "@/tools/web/SeoTools";
import { aspectRatio, borderRadius, boxShadow, cssNum, gradient, MAX_SHADOWS, MAX_STOPS, resizeToRatio, SCALE_RATIOS, scaleCss, typeScale, type GradientKind, type Shadow, type Stop } from "./css";

type Ui = Record<string, string>;
const checker = "bg-[conic-gradient(#ddd_25%,#fff_0_50%,#ddd_0_75%,#fff_0)] bg-[length:16px_16px]";

/** Records the tool as recently used on the first change. */
export function useTouch(slug: string) {
  const done = useRef(false);
  return () => {
    if (!done.current) {
      done.current = true;
      recordRecent(slug);
    }
  };
}

/** A colour as CSS: #rrggbb when opaque, rgb(… / a) otherwise; null when it can't be read. */
export function cssColor(text: string): string | null {
  const c = parseColor(text);
  if (!c) return null;
  return c.a >= 1 ? toHex(c) : toRgbString(c);
}

export function Slider({ label, value, onChange, min, max, step = 1, unit, testId }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input type="range" className="accent-[var(--color-accent)] min-w-0 flex-1" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} tabIndex={-1} />
        <input
          id={id}
          type="number"
          className="input w-20 shrink-0 font-mono"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
          }}
          data-testid={testId}
        />
        {unit && <span className="text-muted w-6 text-sm">{unit}</span>}
      </div>
    </div>
  );
}

export function ColorInput({ label, value, onChange, testId, invalid }: { label: string; value: string; onChange: (v: string) => void; testId: string; invalid: string }) {
  const id = useId();
  const parsed = parseColor(value);
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input type="color" className="border-border-strong h-11 w-12 shrink-0 cursor-pointer rounded-lg border bg-transparent p-1" value={parsed ? toHex({ ...parsed, a: 1 }) : "#000000"} onChange={(e) => onChange(e.target.value)} aria-label={label} tabIndex={-1} />
        <input id={id} type="text" className="input min-w-0 flex-1 font-mono" value={value} onChange={(e) => onChange(e.target.value.slice(0, 80))} spellCheck={false} autoComplete="off" aria-invalid={!parsed} aria-describedby={parsed ? undefined : `${id}-error`} data-testid={testId} />
      </div>
      {!parsed && (
        <p id={`${id}-error`} className="text-danger mt-1 text-sm">
          {invalid}
        </p>
      )}
    </div>
  );
}

export function Preview({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={`border-border-strong flex min-h-56 items-center justify-center overflow-hidden rounded-xl border p-8 ${checker}`} role="img" aria-label={label}>
      {children}
    </div>
  );
}

/* ---------- T358 gradient ---------- */

export function GradientTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as unknown as { ui: Ui }).ui;
  const touch = useTouch(slug);
  const [kind, setKind] = useState<GradientKind>("linear");
  const [angle, setAngle] = useState(90);
  const [shape, setShape] = useState<"circle" | "ellipse">("circle");
  const [stops, setStops] = useState<{ key: number; color: string; at: number }[]>([
    { key: 1, color: "#3b82f6", at: 0 },
    { key: 2, color: "#a855f7", at: 100 },
  ]);
  const next = useRef(3);
  const kindId = useId();
  const shapeId = useId();
  const update = (fn: () => void) => {
    touch();
    fn();
  };
  const valid: Stop[] = stops.flatMap((s) => {
    const c = cssColor(s.color);
    return c ? [{ color: c, at: s.at }] : [];
  });
  const ok = valid.length === stops.length && valid.length >= 2;
  const value = ok ? gradient(kind, angle, valid, shape) : "";
  const css = ok ? `background: ${value};` : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={kindId} className="text-sm font-semibold">
              {ui.type}
            </label>
            <select id={kindId} className="input mt-1 w-full" value={kind} onChange={(e) => update(() => setKind(e.target.value as GradientKind))} data-testid="css-kind">
              {(["linear", "radial", "conic"] as const).map((k) => (
                <option key={k} value={k}>
                  {ui[k]}
                </option>
              ))}
            </select>
          </div>
          {kind === "radial" ? (
            <div>
              <label htmlFor={shapeId} className="text-sm font-semibold">
                {ui.shape}
              </label>
              <select id={shapeId} className="input mt-1 w-full" value={shape} onChange={(e) => update(() => setShape(e.target.value as "circle" | "ellipse"))} data-testid="css-shape">
                <option value="circle">{ui.circle}</option>
                <option value="ellipse">{ui.ellipse}</option>
              </select>
            </div>
          ) : (
            <Slider label={ui.angle!} value={angle} onChange={(v) => update(() => setAngle(v))} min={0} max={360} unit="°" testId="css-angle" />
          )}
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-semibold">{ui.stops}</legend>
          {stops.map((s, i) => (
            <div key={s.key} className="border-border grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_auto]">
              <ColorInput label={format(ui.stopColor!, { n: i + 1 })} value={s.color} onChange={(v) => update(() => setStops((list) => list.map((x) => (x.key === s.key ? { ...x, color: v } : x))))} testId={`css-stop-color-${i}`} invalid={ui.invalidColor!} />
              <Slider label={format(ui.stopAt!, { n: i + 1 })} value={s.at} onChange={(v) => update(() => setStops((list) => list.map((x) => (x.key === s.key ? { ...x, at: v } : x))))} min={0} max={100} unit="%" testId={`css-stop-at-${i}`} />
              <button type="button" className="btn btn-secondary min-h-11 px-3" onClick={() => update(() => setStops((list) => list.filter((x) => x.key !== s.key)))} disabled={stops.length <= 2} aria-label={format(ui.removeStop!, { n: i + 1 })}>
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-secondary min-h-10 px-3 text-sm"
            disabled={stops.length >= MAX_STOPS}
            onClick={() =>
              update(() => {
                const key = next.current++;
                setStops((list) => [...list, { key, color: "#ffffff", at: 50 }]);
              })
            }
            data-testid="css-add-stop"
          >
            <Plus size={16} aria-hidden="true" /> {ui.addStop}
          </button>
        </fieldset>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <Preview label={ui.preview!}>
          <div className="h-48 w-full rounded-lg" style={{ background: value || "transparent" }} data-testid="css-preview" />
        </Preview>
        <Output label={ui.css!} text={css} testId="css-output" download={{ name: "gradient.css", label: ui.download!, type: "text/css;charset=utf-8" }} />
      </div>
    </div>
  );
}

/* ---------- T359 box shadow ---------- */

export function BoxShadowTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as unknown as { ui: Ui }).ui;
  const touch = useTouch(slug);
  const [layers, setLayers] = useState<(Omit<Shadow, "color"> & { key: number; color: string })[]>([{ key: 1, x: 0, y: 8, blur: 24, spread: -4, color: "rgb(15 23 42 / 0.25)", inset: false }]);
  const [radius, setRadius] = useState(12);
  const next = useRef(2);
  const set = (key: number, patch: Partial<Shadow>) => {
    touch();
    setLayers((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };
  const parsed = layers.map((l) => ({ ...l, color: cssColor(l.color) }));
  const ok = parsed.every((l) => l.color);
  const value = ok ? boxShadow(parsed.map((l) => ({ ...l, color: l.color! }))) : "";
  const css = ok ? `box-shadow: ${value};` : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        {layers.map((l, i) => (
          <fieldset key={l.key} className="border-border space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-semibold">{format(ui.layer!, { n: i + 1 })}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <Slider label={ui.x!} value={l.x} onChange={(v) => set(l.key, { x: v })} min={-100} max={100} unit="px" testId={`css-x-${i}`} />
              <Slider label={ui.y!} value={l.y} onChange={(v) => set(l.key, { y: v })} min={-100} max={100} unit="px" testId={`css-y-${i}`} />
              <Slider label={ui.blur!} value={l.blur} onChange={(v) => set(l.key, { blur: v })} min={0} max={200} unit="px" testId={`css-blur-${i}`} />
              <Slider label={ui.spread!} value={l.spread} onChange={(v) => set(l.key, { spread: v })} min={-100} max={100} unit="px" testId={`css-spread-${i}`} />
              <ColorInput label={ui.color!} value={l.color} onChange={(v) => {
                  touch();
                  setLayers((list) => list.map((x) => (x.key === l.key ? { ...x, color: v } : x)));
                }} testId={`css-color-${i}`} invalid={ui.invalidColor!} />
              <div className="flex items-end justify-between gap-3">
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="accent-[var(--color-accent)] size-4" checked={l.inset} onChange={(e) => set(l.key, { inset: e.target.checked })} data-testid={`css-inset-${i}`} />
                  {ui.inset}
                </label>
                <button
                  type="button"
                  className="btn btn-secondary min-h-11 px-3"
                  disabled={layers.length <= 1}
                  onClick={() => {
                    touch();
                    setLayers((list) => list.filter((x) => x.key !== l.key));
                  }}
                  aria-label={format(ui.removeLayer!, { n: i + 1 })}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </fieldset>
        ))}
        <div className="flex flex-wrap items-end gap-4">
          <button
            type="button"
            className="btn btn-secondary min-h-10 px-3 text-sm"
            disabled={layers.length >= MAX_SHADOWS}
            onClick={() => {
              touch();
              const key = next.current++;
              setLayers((list) => [...list, { key, x: 0, y: 2, blur: 4, spread: 0, color: "rgb(15 23 42 / 0.15)", inset: false }]);
            }}
            data-testid="css-add-layer"
          >
            <Plus size={16} aria-hidden="true" /> {ui.addLayer}
          </button>
          <div className="min-w-56 flex-1">
            <Slider label={ui.previewRadius!} value={radius} onChange={setRadius} min={0} max={100} unit="px" testId="css-preview-radius" />
          </div>
        </div>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <Preview label={ui.preview!}>
          <div className="size-40 bg-white" style={{ boxShadow: value || undefined, borderRadius: radius }} data-testid="css-preview" />
        </Preview>
        <Output label={ui.css!} text={css} testId="css-output" download={{ name: "box-shadow.css", label: ui.download!, type: "text/css;charset=utf-8" }} />
      </div>
    </div>
  );
}

/* ---------- T360 border radius ---------- */

const CORNERS = ["tl", "tr", "br", "bl"] as const;

export function BorderRadiusTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as unknown as { ui: Ui }).ui;
  const touch = useTouch(slug);
  const [unit, setUnit] = useState<"px" | "%" | "rem">("px");
  const [linked, setLinked] = useState(true);
  const [r, setR] = useState<Record<(typeof CORNERS)[number], number>>({ tl: 16, tr: 16, br: 16, bl: 16 });
  const unitId = useId();
  const max = unit === "px" ? 200 : unit === "%" ? 50 : 12;
  const step = unit === "rem" ? 0.125 : 1;
  const value = borderRadius(r.tl, r.tr, r.br, r.bl, unit);
  const css = `border-radius: ${value};`;

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={unitId} className="text-sm font-semibold">
              {ui.unit}
            </label>
            <select
              id={unitId}
              className="input mt-1 w-28"
              value={unit}
              onChange={(e) => {
                touch();
                const u = e.target.value as "px" | "%" | "rem";
                const m = u === "px" ? 200 : u === "%" ? 50 : 12;
                setUnit(u);
                setR((cur) => Object.fromEntries(CORNERS.map((k) => [k, Math.min(m, cur[k])])) as typeof cur);
              }}
              data-testid="css-unit"
            >
              <option value="px">px</option>
              <option value="%">%</option>
              <option value="rem">rem</option>
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[var(--color-accent)] size-4" checked={linked} onChange={(e) => setLinked(e.target.checked)} data-testid="css-linked" />
            {ui.linked}
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {CORNERS.map((k) => (
            <Slider
              key={k}
              label={ui[k]!}
              value={r[k]}
              min={0}
              max={max}
              step={step}
              unit={unit}
              testId={`css-${k}`}
              onChange={(v) => {
                touch();
                setR((cur) => (linked ? { tl: v, tr: v, br: v, bl: v } : { ...cur, [k]: v }));
              }}
            />
          ))}
        </div>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <Preview label={ui.preview!}>
          <div className="h-40 w-56 bg-[var(--color-accent)]" style={{ borderRadius: value }} data-testid="css-preview" />
        </Preview>
        <Output label={ui.css!} text={css} testId="css-output" download={{ name: "border-radius.css", label: ui.download!, type: "text/css;charset=utf-8" }} />
      </div>
    </div>
  );
}

/* ---------- T370 aspect ratio ---------- */

export function AspectRatioTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as unknown as { ui: Ui }).ui;
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const [w, setW] = useState("1920");
  const [h, setH] = useState("1080");
  const [known, setKnown] = useState<"width" | "height">("width");
  const [size, setSize] = useState("1280");
  const ids = { w: useId(), h: useId(), known: useId(), size: useId() };
  const W = parseNumber(w, locale);
  const H = parseNumber(h, locale);
  const S = parseNumber(size, locale);
  const ratio = aspectRatio(W, H);
  const resized = ratio ? resizeToRatio(W, H, known, S) : null;
  const ratioText = ratio ? `${ratio.w}:${ratio.h}` : "";
  const field = (id: string, label: string, value: string, set: (v: string) => void, testId: string, ok: boolean) => (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        className="input mt-1 w-full font-mono"
        value={value}
        onChange={(e) => {
          touch();
          set(e.target.value.slice(0, 20));
        }}
        aria-invalid={!ok}
        aria-describedby={ok ? undefined : `${id}-error`}
        data-testid={testId}
      />
      {!ok && (
        <p id={`${id}-error`} className="text-danger mt-1 text-sm">
          {ui.positive}
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {field(ids.w, ui.width!, w, setW, "ar-width", W > 0)}
        {field(ids.h, ui.height!, h, setH, "ar-height", H > 0)}
        <div className="sm:col-span-2" aria-live="polite">
          <p className="text-muted text-sm">{ui.ratio}</p>
          <p className="flex items-center gap-1">
            <output className="text-3xl font-bold tabular-nums" data-testid="ar-ratio">
              {ratioText || "—"}
            </output>
            {ratioText && <CopyButton text={ratioText} />}
          </p>
          {ratio && (
            <p className="text-muted text-sm" data-testid="ar-decimal">
              {format(ui.decimal!, { value: formatNumber(Number(ratio.decimal.toFixed(4)), locale), css: `aspect-ratio: ${ratio.w} / ${ratio.h};` })}
            </p>
          )}
        </div>
      </div>
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <h2 className="text-base font-semibold sm:col-span-2">{ui.resize}</h2>
        <div>
          <label htmlFor={ids.known} className="text-sm font-semibold">
            {ui.known}
          </label>
          <select id={ids.known} className="input mt-1 w-full" value={known} onChange={(e) => setKnown(e.target.value as "width" | "height")} data-testid="ar-known">
            <option value="width">{ui.newWidth}</option>
            <option value="height">{ui.newHeight}</option>
          </select>
        </div>
        {field(ids.size, known === "width" ? ui.newWidth! : ui.newHeight!, size, setSize, "ar-size", S > 0)}
        <p className="sm:col-span-2" aria-live="polite">
          <span className="text-muted text-sm">{ui.result} </span>
          <output className="font-mono text-xl font-semibold" data-testid="ar-result">
            {resized ? `${formatNumber(Number(resized.width.toFixed(2)), locale)} × ${formatNumber(Number(resized.height.toFixed(2)), locale)}` : "—"}
          </output>
          {resized && !(Number.isInteger(resized.width) && Number.isInteger(resized.height)) && <span className="text-muted block text-sm">{ui.notWhole}</span>}
        </p>
      </div>
    </div>
  );
}

/* ---------- T371 px ↔ rem ---------- */

export const PxRemTool = makeCalculator(
  [
    { id: "direction", kind: "choice", options: ["pxToRem", "remToPx"], default: "pxToRem" },
    { id: "value", kind: "number", default: "24", min: 0 },
    { id: "base", kind: "number", default: "16", min: 1, max: 100 },
  ],
  (v) => {
    const base = v.base as number;
    const x = v.value as number;
    const toRem = v.direction === "pxToRem";
    return {
      outputs: [{ id: toRem ? "rem" : "px", value: toRem ? x / base : x * base, kind: "number", main: true }],
      note: { key: toRem ? "cssRem" : "cssPx", vars: { css: toRem ? `${cssNum(x / base, 4)}rem` : `${cssNum(x * base, 2)}px` } },
    };
  },
);

/* ---------- T372 type scale ---------- */

export function TypeScaleTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as unknown as { ui: Ui & { ratios: Record<string, string> } }).ui;
  const { locale } = useI18n();
  const touch = useTouch(slug);
  const [base, setBase] = useState(16);
  const [ratio, setRatio] = useState("majorThird");
  const [up, setUp] = useState(5);
  const [down, setDown] = useState(2);
  const [unit, setUnit] = useState<"rem" | "px">("rem");
  const [sample, setSample] = useState(ui.sampleText!);
  const ids = { ratio: useId(), unit: useId(), sample: useId() };
  const steps = typeScale(base, SCALE_RATIOS[ratio]!, up, down);
  const css = steps ? scaleCss(steps, unit) : "";
  const change =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      touch();
      set(v);
    };

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <Slider label={ui.base!} value={base} onChange={change(setBase)} min={8} max={32} unit="px" testId="ts-base" />
        <div>
          <label htmlFor={ids.ratio} className="text-sm font-semibold">
            {ui.ratio}
          </label>
          <select id={ids.ratio} className="input mt-1 w-full" value={ratio} onChange={(e) => change(setRatio)(e.target.value)} data-testid="ts-ratio">
            {Object.entries(SCALE_RATIOS).map(([k, x]) => (
              <option key={k} value={k}>
                {`${ui.ratios[k]} (${formatNumber(x, locale)})`}
              </option>
            ))}
          </select>
        </div>
        <Slider label={ui.up!} value={up} onChange={change(setUp)} min={0} max={12} testId="ts-up" />
        <Slider label={ui.down!} value={down} onChange={change(setDown)} min={0} max={6} testId="ts-down" />
        <div>
          <label htmlFor={ids.unit} className="text-sm font-semibold">
            {ui.unit}
          </label>
          <select id={ids.unit} className="input mt-1 w-full" value={unit} onChange={(e) => change(setUnit)(e.target.value as "rem" | "px")} data-testid="ts-unit">
            <option value="rem">rem</option>
            <option value="px">px</option>
          </select>
        </div>
        <div>
          <label htmlFor={ids.sample} className="text-sm font-semibold">
            {ui.sample}
          </label>
          <input id={ids.sample} type="text" className="input mt-1 w-full" value={sample} onChange={(e) => setSample(e.target.value.slice(0, 80))} />
        </div>
      </div>
      {steps && (
        <div className="card space-y-4 p-4 sm:p-5">
          <ol className="divide-border divide-y" data-testid="ts-steps">
            {steps.map((s) => (
              <li key={s.step} className="flex items-baseline gap-4 py-2">
                <span className="text-muted w-28 shrink-0 font-mono text-xs">
                  {`--step-${s.step}`}
                  <br />
                  {`${formatNumber(Number(s.px.toFixed(2)), locale)}px · ${formatNumber(Number(s.rem.toFixed(4)), locale)}rem`}
                </span>
                <span className="min-w-0 truncate leading-tight" style={{ fontSize: `${s.px}px` }}>
                  {sample}
                </span>
              </li>
            ))}
          </ol>
          <Output label={ui.css!} text={css} testId="css-output" download={{ name: "type-scale.css", label: ui.download!, type: "text/css;charset=utf-8" }} />
        </div>
      )}
    </div>
  );
}
