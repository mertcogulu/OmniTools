"use client";

/** CSS transform, clip-path, flexbox and grid playgrounds, and the SVG path preview, with a live preview. */
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { format } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { parseColor } from "@/tools/color/color";
import { ColorInput, cssColor, Preview, Slider, useTouch } from "./CssTools";
import { circleCss, CLIP_PRESETS, ellipseCss, FLEX_DEFAULT, flexCss, GRID_DEFAULT, gridColumns, gridCss, IDENTITY, insetCss, MAX_POINTS, polygonCss, transformCss, type Flex, type Grid, type Point, type Transform } from "./playground";
import { checkPath, MAX_PATH_CHARS, svgDocument } from "./svgpath";

type Ui = Record<string, string> & { presets?: Record<string, string>; values?: Record<string, string> };
const uiOf = (messages: unknown) => (messages as { ui: Ui }).ui;
const DL = { label: "", type: "text/css;charset=utf-8" };

function Select<T extends string>({ label, value, options, onChange, testId, names }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void; testId: string; names?: Record<string, string> }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 w-full font-mono" value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {options.map((o) => (
          <option key={o} value={o}>
            {names?.[o] ?? o}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ---------- T364 transform ---------- */

const TRANSFORM_FIELDS: { id: keyof Transform; min: number; max: number; step: number; unit: string }[] = [
  { id: "translateX", min: -200, max: 200, step: 1, unit: "px" },
  { id: "translateY", min: -200, max: 200, step: 1, unit: "px" },
  { id: "rotate", min: -360, max: 360, step: 1, unit: "°" },
  { id: "scaleX", min: 0, max: 3, step: 0.05, unit: "×" },
  { id: "scaleY", min: 0, max: 3, step: 0.05, unit: "×" },
  { id: "skewX", min: -60, max: 60, step: 1, unit: "°" },
  { id: "skewY", min: -60, max: 60, step: 1, unit: "°" },
];

export function TransformTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const touch = useTouch(slug);
  const [t, setT] = useState<Transform>({ ...IDENTITY, rotate: 15, scaleX: 1.2, scaleY: 1.2 });
  const [lockScale, setLockScale] = useState(true);
  const value = transformCss(t);
  const set = (k: keyof Transform) => (v: number) => {
    touch();
    setT((s) => (lockScale && (k === "scaleX" || k === "scaleY") ? { ...s, scaleX: v, scaleY: v } : { ...s, [k]: v }));
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {TRANSFORM_FIELDS.map((f) => (
            <Slider key={f.id} label={ui[f.id]!} value={t[f.id]} onChange={set(f.id)} min={f.min} max={f.max} step={f.step} unit={f.unit} testId={`tf-${f.id}`} />
          ))}
        </div>
        <div className="flex flex-wrap gap-4">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[var(--color-accent)] size-4" checked={lockScale} onChange={(e) => setLockScale(e.target.checked)} data-testid="tf-lock" />
            {ui.lockScale}
          </label>
          <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" onClick={() => setT(IDENTITY)} data-testid="tf-reset">
            {ui.reset}
          </button>
        </div>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <Preview label={ui.preview!}>
          <div className="relative size-32">
            <div className="border-border-strong absolute inset-0 rounded-lg border-2 border-dashed" aria-hidden="true" />
            <div className="flex size-32 items-center justify-center rounded-lg bg-[var(--color-accent)] text-lg font-bold text-white" style={{ transform: value === "none" ? undefined : value }} data-testid="css-preview">
              Aa
            </div>
          </div>
        </Preview>
        <Output label={ui.css!} text={`transform: ${value};`} testId="css-output" download={{ ...DL, name: "transform.css", label: ui.download! }} />
      </div>
    </div>
  );
}

/* ---------- T363 clip-path ---------- */

type ClipShape = "polygon" | "circle" | "ellipse" | "inset";
const SHAPES: ClipShape[] = ["polygon", "circle", "ellipse", "inset"];

export function ClipPathTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const touch = useTouch(slug);
  const [shape, setShape] = useState<ClipShape>("polygon");
  const [preset, setPreset] = useState("hexagon");
  const [points, setPoints] = useState<Point[]>(CLIP_PRESETS.hexagon!);
  const [circle, setCircle] = useState({ r: 50, cx: 50, cy: 50 });
  const [ellipse, setEllipse] = useState({ rx: 50, ry: 35, cx: 50, cy: 50 });
  const [inset, setInset] = useState({ top: 10, right: 10, bottom: 10, left: 10, round: 16 });
  const change = <T,>(set: (fn: (s: T) => T) => void, key: keyof T) => (v: number) => {
    touch();
    set((s) => ({ ...s, [key]: v }));
  };
  const value = shape === "polygon" ? polygonCss(points) : shape === "circle" ? circleCss(circle.r, circle.cx, circle.cy) : shape === "ellipse" ? ellipseCss(ellipse.rx, ellipse.ry, ellipse.cx, ellipse.cy) : insetCss(inset.top, inset.right, inset.bottom, inset.left, inset.round);
  const presetNames = Object.keys(CLIP_PRESETS);

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label={ui.shape!}
            value={shape}
            options={SHAPES}
            names={ui.values}
            onChange={(v) => {
              touch();
              setShape(v);
            }}
            testId="clip-shape"
          />
          {shape === "polygon" && (
            <Select
              label={ui.preset!}
              value={preset}
              options={presetNames}
              names={ui.presets}
              onChange={(v) => {
                touch();
                setPreset(v);
                setPoints(CLIP_PRESETS[v]!);
              }}
              testId="clip-preset"
            />
          )}
        </div>
        {shape === "polygon" && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{ui.points}</legend>
            <ol className="grid gap-2 sm:grid-cols-2">
              {points.map(([x, y], i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="text-muted w-6 text-right text-sm tabular-nums">{i + 1}</span>
                  {([0, 1] as const).map((axis) => (
                    <input
                      key={axis}
                      type="number"
                      min={0}
                      max={100}
                      className="input w-20 font-mono"
                      value={axis === 0 ? x : y}
                      aria-label={format(axis === 0 ? ui.pointX! : ui.pointY!, { n: i + 1 })}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (e.target.value === "" || !Number.isFinite(n)) return;
                        touch();
                        setPoints((ps) => ps.map((p, j) => (j === i ? (axis === 0 ? [Math.min(100, Math.max(0, n)), p[1]] : [p[0], Math.min(100, Math.max(0, n))]) : p)));
                      }}
                      data-testid={`clip-p${i}-${axis === 0 ? "x" : "y"}`}
                    />
                  ))}
                  <span className="text-muted text-sm">%</span>
                  <button
                    type="button"
                    className="btn btn-secondary min-h-10 px-2"
                    disabled={points.length <= 3}
                    onClick={() => {
                      touch();
                      setPoints((ps) => ps.filter((_, j) => j !== i));
                    }}
                    aria-label={format(ui.removePoint!, { n: i + 1 })}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ol>
            <button
              type="button"
              className="btn btn-secondary min-h-10 px-3 text-sm"
              disabled={points.length >= MAX_POINTS}
              onClick={() => {
                touch();
                setPoints((ps) => [...ps, [50, 50]]);
              }}
              data-testid="clip-add-point"
            >
              <Plus size={16} aria-hidden="true" /> {ui.addPoint}
            </button>
          </fieldset>
        )}
        {shape === "circle" && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Slider label={ui.radius!} value={circle.r} onChange={change(setCircle, "r")} min={0} max={100} unit="%" testId="clip-r" />
            <Slider label={ui.cx!} value={circle.cx} onChange={change(setCircle, "cx")} min={0} max={100} unit="%" testId="clip-cx" />
            <Slider label={ui.cy!} value={circle.cy} onChange={change(setCircle, "cy")} min={0} max={100} unit="%" testId="clip-cy" />
          </div>
        )}
        {shape === "ellipse" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Slider label={ui.rx!} value={ellipse.rx} onChange={change(setEllipse, "rx")} min={0} max={100} unit="%" testId="clip-rx" />
            <Slider label={ui.ry!} value={ellipse.ry} onChange={change(setEllipse, "ry")} min={0} max={100} unit="%" testId="clip-ry" />
            <Slider label={ui.cx!} value={ellipse.cx} onChange={change(setEllipse, "cx")} min={0} max={100} unit="%" testId="clip-ecx" />
            <Slider label={ui.cy!} value={ellipse.cy} onChange={change(setEllipse, "cy")} min={0} max={100} unit="%" testId="clip-ecy" />
          </div>
        )}
        {shape === "inset" && (
          <div className="grid gap-4 sm:grid-cols-2">
            {(["top", "right", "bottom", "left"] as const).map((k) => (
              <Slider key={k} label={ui[k]!} value={inset[k]} onChange={change(setInset, k)} min={0} max={50} unit="%" testId={`clip-${k}`} />
            ))}
            <Slider label={ui.round!} value={inset.round} onChange={change(setInset, "round")} min={0} max={100} unit="px" testId="clip-round" />
          </div>
        )}
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <Preview label={ui.preview!}>
          <div className="h-56 w-72 max-w-full bg-[linear-gradient(135deg,#3b82f6,#a855f7)]" style={{ clipPath: value }} data-testid="css-preview" />
        </Preview>
        <Output label={ui.css!} text={`clip-path: ${value};`} testId="css-output" download={{ ...DL, name: "clip-path.css", label: ui.download! }} />
      </div>
    </div>
  );
}

/* ---------- T361 flexbox ---------- */

const DIRECTIONS = ["row", "row-reverse", "column", "column-reverse"] as const;
const WRAPS = ["nowrap", "wrap", "wrap-reverse"] as const;
const JUSTIFY = ["flex-start", "center", "flex-end", "space-between", "space-around", "space-evenly"] as const;
const ALIGN = ["stretch", "flex-start", "center", "flex-end", "baseline"] as const;
const ALIGN_CONTENT = ["normal", "flex-start", "center", "flex-end", "space-between", "space-around", "stretch"] as const;
const ITEM_SIZES = [[72, 48], [96, 64], [56, 80], [120, 40], [80, 56], [64, 72]] as const;

export function FlexboxTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const touch = useTouch(slug);
  const [f, setF] = useState<Flex>({ ...FLEX_DEFAULT, justify: "space-between", align: "center", gap: 12 });
  const [items, setItems] = useState(5);
  const set =
    <K extends keyof Flex>(k: K) =>
    (v: Flex[K]) => {
      touch();
      setF((s) => ({ ...s, [k]: v }));
    };
  const css = flexCss(f);
  const column = f.direction.startsWith("column");

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <Select label="flex-direction" value={f.direction} options={DIRECTIONS} onChange={set("direction")} testId="flex-direction" />
        <Select label="flex-wrap" value={f.wrap} options={WRAPS} onChange={set("wrap")} testId="flex-wrap" />
        <Select label="justify-content" value={f.justify} options={JUSTIFY} onChange={set("justify")} testId="flex-justify" />
        <Select label="align-items" value={f.align} options={ALIGN} onChange={set("align")} testId="flex-align" />
        <Select label="align-content" value={f.alignContent} options={ALIGN_CONTENT} onChange={set("alignContent")} testId="flex-align-content" />
        <Slider label="gap" value={f.gap} onChange={set("gap")} min={0} max={64} unit="px" testId="flex-gap" />
        <Slider
          label={ui.items!}
          value={items}
          onChange={(v) => {
            touch();
            setItems(v);
          }}
          min={1}
          max={12}
          testId="flex-items"
        />
        <p className="text-muted self-end text-sm">{f.wrap === "nowrap" ? ui.alignContentHint : ui.hint}</p>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <div
          className={`border-border-strong bg-surface-2 overflow-auto rounded-xl border-2 border-dashed p-2 ${column ? "h-96" : "min-h-56"}`}
          style={{ display: "flex", flexDirection: f.direction, flexWrap: f.wrap, justifyContent: f.justify, alignItems: f.align, alignContent: f.alignContent, gap: f.gap }}
          role="img"
          aria-label={ui.preview}
          tabIndex={0}
          data-testid="css-preview"
        >
          {Array.from({ length: items }, (_, i) => {
            const [w, h] = ITEM_SIZES[i % ITEM_SIZES.length]!;
            return (
              <div key={i} className="flex shrink-0 items-center justify-center rounded-md bg-[var(--color-accent)] font-bold text-white" style={{ width: w, minHeight: f.align === "stretch" && !column ? undefined : h, height: f.align === "stretch" && !column ? undefined : h }}>
                {i + 1}
              </div>
            );
          })}
        </div>
        <Output label={ui.css!} text={css} testId="css-output" download={{ ...DL, name: "flexbox.css", label: ui.download! }} />
      </div>
    </div>
  );
}

/* ---------- T362 grid ---------- */

const GRID_MODES = ["fr", "auto", "minmax"] as const;
const PLACE = ["stretch", "start", "center", "end"] as const;

export function GridTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const touch = useTouch(slug);
  const [g, setG] = useState<Grid>(GRID_DEFAULT);
  const [items, setItems] = useState(7);
  const set =
    <K extends keyof Grid>(k: K) =>
    (v: Grid[K]) => {
      touch();
      setG((s) => ({ ...s, [k]: v }));
    };
  const css = gridCss(g);

  return (
    <div className="space-y-4">
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        <Select label={ui.mode!} value={g.mode} options={GRID_MODES} names={ui.values} onChange={set("mode")} testId="grid-mode" />
        {g.mode === "minmax" ? <Slider label={ui.minWidth!} value={g.minWidth} onChange={set("minWidth")} min={40} max={400} unit="px" testId="grid-min" /> : <Slider label={ui.columns!} value={g.columns} onChange={set("columns")} min={1} max={12} testId="grid-columns" />}
        <Slider label={ui.rows!} value={g.rows} onChange={set("rows")} min={0} max={12} testId="grid-rows" />
        <Slider
          label={ui.items!}
          value={items}
          onChange={(v) => {
            touch();
            setItems(v);
          }}
          min={1}
          max={24}
          testId="grid-items"
        />
        <Slider label="column-gap" value={g.columnGap} onChange={set("columnGap")} min={0} max={64} unit="px" testId="grid-column-gap" />
        <Slider label="row-gap" value={g.rowGap} onChange={set("rowGap")} min={0} max={64} unit="px" testId="grid-row-gap" />
        <Select label="justify-items" value={g.justifyItems} options={PLACE} onChange={set("justifyItems")} testId="grid-justify" />
        <Select label="align-items" value={g.alignItems} options={PLACE} onChange={set("alignItems")} testId="grid-align" />
        <p className="text-muted text-sm sm:col-span-2">{ui.hint}</p>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <div
          className="border-border-strong bg-surface-2 min-h-56 overflow-auto rounded-xl border-2 border-dashed p-2"
          style={{ display: "grid", gridTemplateColumns: gridColumns(g), gridTemplateRows: g.rows > 0 ? `repeat(${g.rows}, auto)` : undefined, columnGap: g.columnGap, rowGap: g.rowGap, justifyItems: g.justifyItems, alignItems: g.alignItems }}
          role="img"
          aria-label={ui.preview}
          tabIndex={0}
          data-testid="css-preview"
        >
          {Array.from({ length: items }, (_, i) => (
            <div key={i} className="flex min-w-10 items-center justify-center rounded-md bg-[var(--color-accent)] px-3 font-bold text-white" style={{ minHeight: 40 + (i % 3) * 16 }}>
              {i + 1}
            </div>
          ))}
        </div>
        <Output label={ui.css!} text={css} testId="css-output" download={{ ...DL, name: "grid.css", label: ui.download! }} />
      </div>
    </div>
  );
}

/* ---------- T366 SVG path preview ---------- */

const SAMPLE_PATH = "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";

export function SvgPathTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = uiOf(messages);
  const touch = useTouch(slug);
  const [d, setD] = useState(SAMPLE_PATH);
  const [fill, setFill] = useState("#3b82f6");
  const [stroke, setStroke] = useState("#0f172a");
  const [strokeWidth, setStrokeWidth] = useState(0);
  const [box, setBox] = useState<[number, number, number, number] | null>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const id = useId();
  const check = checkPath(d);
  const fillOk = fill === "none" || Boolean(parseColor(fill));
  const strokeOk = Boolean(parseColor(stroke));

  // Fit the view box to the drawn path (with room for the stroke) after each change.
  useEffect(() => {
    if (!check.ok || !pathRef.current) return;
    const frame = requestAnimationFrame(() => {
      try {
        const b = pathRef.current!.getBBox();
        const pad = strokeWidth / 2 + Math.max(b.width, b.height) * 0.02;
        setBox([b.x - pad, b.y - pad, Math.max(b.width + 2 * pad, 1e-6), Math.max(b.height + 2 * pad, 1e-6)]);
      } catch {
        setBox(null);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [d, check.ok, strokeWidth]);

  const viewBox = box ?? [0, 0, 24, 24];
  const svg = check.ok && fillOk && strokeOk ? svgDocument(d, viewBox, fill === "none" ? "none" : (cssColor(fill) ?? fill), cssColor(stroke) ?? stroke, strokeWidth) : "";
  const errorText = check.ok ? null : format(ui[`error_${check.error}`] ?? check.error, { at: check.at });

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <label htmlFor={id} className="text-sm font-semibold">
            {ui.path}
          </label>
          <textarea
            id={id}
            className="input mt-1 min-h-32 w-full py-2 font-mono text-sm"
            value={d}
            onChange={(e) => {
              touch();
              setD(e.target.value.slice(0, MAX_PATH_CHARS));
            }}
            spellCheck={false}
            aria-invalid={!check.ok}
            aria-describedby={`${id}-status`}
            data-testid="path-input"
          />
          <p id={`${id}-status`} className={check.ok ? "text-muted mt-1 text-sm" : "text-danger mt-1 text-sm"} data-testid="path-status">
            {check.ok
              ? format(ui.stats!, {
                  count: check.commands,
                  list: Object.entries(check.counts)
                    .map(([k, n]) => `${k} ×${n}`)
                    .join(", "),
                })
              : errorText}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <ColorInput
            label={ui.fill!}
            value={fill}
            onChange={(v) => {
              touch();
              setFill(v);
            }}
            testId="path-fill"
            invalid={ui.invalidColor!}
          />
          <ColorInput
            label={ui.stroke!}
            value={stroke}
            onChange={(v) => {
              touch();
              setStroke(v);
            }}
            testId="path-stroke"
            invalid={ui.invalidColor!}
          />
          <Slider
            label={ui.strokeWidth!}
            value={strokeWidth}
            onChange={(v) => {
              touch();
              setStrokeWidth(v);
            }}
            min={0}
            max={20}
            step={0.25}
            testId="path-stroke-width"
          />
        </div>
        <p className="text-muted text-xs">{ui.fillHint}</p>
      </div>
      <div className="card space-y-4 p-4 sm:p-5">
        <Preview label={ui.preview!}>
          <svg viewBox={viewBox.join(" ")} className="h-64 w-full max-w-md" data-testid="css-preview">
            {check.ok && <path ref={pathRef} d={d} fill={fillOk ? (fill === "none" ? "none" : (cssColor(fill) ?? "none")) : "none"} stroke={strokeWidth > 0 && strokeOk ? (cssColor(stroke) ?? undefined) : undefined} strokeWidth={strokeWidth || undefined} />}
          </svg>
        </Preview>
        {box && check.ok && (
          <p className="text-muted font-mono text-xs" data-testid="path-viewbox">
            {`viewBox="${viewBox.map((x) => Number(x.toFixed(3))).join(" ")}"`}
          </p>
        )}
        <Output label={ui.svg!} text={svg} testId="svg-output" download={{ name: "path.svg", label: ui.downloadSvg!, type: "image/svg+xml" }} />
      </div>
    </div>
  );
}
