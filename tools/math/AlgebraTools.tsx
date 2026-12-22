"use client";

/** Fraction calculator, ratio calculator and quadratic equation solver. */
import { useEffect, useId, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber, plainNumber } from "@/tools/units/units";
import { CopyButton } from "./fields";
import { formatInteger } from "./integers";
import { exactRoots, solveQuadratic, vertex } from "./quadratic";
import { add, decimalExpansion, div, fraction, mixed, mul, parseFraction, simplifyRatio, solveProportion, sub, toNumber, type Fraction } from "./rational";

const ZERO = BigInt(0);

function useRecent(slug: string, changed: boolean) {
  useEffect(() => {
    if (changed) recordRecent(slug);
  }, [changed, slug]);
}

function Field({ label, value, onChange, testId, invalid, className = "w-36" }: { label: string; value: string; onChange: (v: string) => void; testId: string; invalid?: boolean; className?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} className={`input mt-1 font-mono ${className}`} value={value} onChange={(e) => onChange(e.target.value.slice(0, 64))} aria-invalid={invalid} data-testid={testId} />
    </div>
  );
}

/** A fraction drawn as numerator over denominator. */
function Frac({ f, big }: { f: Fraction; big?: boolean }) {
  const { locale } = useI18n();
  if (f.d === BigInt(1)) return <span>{formatInteger(f.n, locale)}</span>;
  const n = f.n < ZERO ? -f.n : f.n;
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      {f.n < ZERO && <span>−</span>}
      <span className={`inline-flex flex-col items-center leading-tight ${big ? "" : "text-[0.85em]"}`}>
        <span className="border-current px-1">{formatInteger(n, locale)}</span>
        <span className="w-full border-t-2 border-current" aria-hidden="true" />
        <span className="px-1">{formatInteger(f.d, locale)}</span>
      </span>
    </span>
  );
}

const fracPlain = (f: Fraction) => (f.d === BigInt(1) ? `${f.n}` : `${f.n}/${f.d}`);

function Decimal({ f }: { f: Fraction }) {
  const { locale } = useI18n();
  const sep = new Intl.NumberFormat(locale).format(1.5).replace(/\d/g, "");
  const e = decimalExpansion(f);
  return (
    <span className="font-mono">
      {e.sign}
      {formatInteger(BigInt(e.int), locale)}
      {(e.fixed || e.repeat) && sep}
      {e.fixed}
      {e.repeat && <span className="overline decoration-2">{e.repeat}</span>}
      {e.truncated && "…"}
    </span>
  );
}

type Op = "add" | "sub" | "mul" | "div";
const OPS: Record<Op, [string, (a: Fraction, b: Fraction) => Fraction]> = { add: ["+", add], sub: ["−", sub], mul: ["×", mul], div: ["÷", div] };

export function FractionTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["fraction-calculator"]).ui;
  const { locale } = useI18n();
  const [aText, setA] = useState("1 1/2");
  const [bText, setB] = useState("2/3");
  const [op, setOp] = useState<Op>("add");
  const opId = useId();
  useRecent(slug, aText !== "1 1/2" || bText !== "2/3" || op !== "add");
  const a = parseFraction(aText);
  const bEmpty = bText.trim() === "";
  const b = bEmpty ? null : parseFraction(bText);
  let result: Fraction | null = null;
  let error = "";
  if (a && bEmpty) result = a;
  else if (a && b) {
    if (op === "div" && b.n === ZERO) error = ui.divideByZero;
    else result = OPS[op][1](a, b);
  }
  const m = result ? mixed(result) : null;

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={ui.first} value={aText} onChange={setA} testId="frac-a" invalid={!a} />
          <div>
            <label htmlFor={opId} className="block text-sm font-semibold">
              {ui.operation}
            </label>
            <select id={opId} className="input mt-1" value={op} onChange={(e) => setOp(e.target.value as Op)} data-testid="frac-op">
              {(Object.keys(OPS) as Op[]).map((o) => (
                <option key={o} value={o}>
                  {OPS[o][0]} {ui.ops[o]}
                </option>
              ))}
            </select>
          </div>
          <Field label={ui.second} value={bText} onChange={setB} testId="frac-b" invalid={!bEmpty && !b} />
        </div>
        <p className="text-muted text-xs">{ui.hint}</p>
        {(!a || (!bEmpty && !b)) && <p className="text-danger text-sm">{ui.invalid}</p>}
        {error && <p className="text-danger text-sm">{error}</p>}
      </div>
      {result && m && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-3 text-2xl font-bold">
            {a && (
              <>
                <Frac f={a} />
                {!bEmpty && b && (
                  <>
                    <span className="text-muted">{OPS[op][0]}</span>
                    <Frac f={b} />
                  </>
                )}
                <span className="text-muted">=</span>
              </>
            )}
            <output data-testid="frac-result" className="text-3xl">
              <Frac f={result} big />
            </output>
            <CopyButton text={fracPlain(result)} />
          </div>
          <dl className="divide-border divide-y border-t text-sm">
            {m.whole !== ZERO && m.n !== ZERO && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <dt className="text-muted">{ui.mixed}</dt>
                <dd className="font-mono font-semibold" data-testid="frac-mixed">
                  {m.sign}
                  {m.whole.toString()} {m.n.toString()}/{m.d.toString()}
                </dd>
              </div>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <dt className="text-muted">{ui.decimal}</dt>
              <dd className="font-semibold [overflow-wrap:anywhere]" data-testid="frac-decimal">
                <Decimal f={result} />
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <dt className="text-muted">{ui.percent}</dt>
              <dd className="font-mono font-semibold" data-testid="frac-percent">
                {formatNumber(toNumber(result) * 100, locale)}%
              </dd>
            </div>
          </dl>
          <p className="text-muted text-xs">{ui.repeatNote}</p>
        </div>
      )}
    </div>
  );
}

export function RatioTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["ratio-calculator"]).ui;
  const { locale } = useI18n();
  const [aText, setA] = useState("16");
  const [bText, setB] = useState("9");
  const [cText, setC] = useState("1920");
  useRecent(slug, aText !== "16" || bText !== "9" || cText !== "1920");
  const a = parseFraction(aText);
  const b = parseFraction(bText);
  const c = cText.trim() ? parseFraction(cText) : null;
  const valid = a && b && a.n > ZERO && b.n > ZERO;
  const simple = valid ? simplifyRatio(a, b) : null;
  const x = valid && c ? solveProportion(a, b, c) : null;
  const total = valid ? toNumber(a) + toNumber(b) : 0;
  const f = (n: number) => formatNumber(n, locale);

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="A" value={aText} onChange={setA} testId="ratio-a" invalid={!a} className="w-28" />
          <span className="pb-2 text-2xl font-bold">:</span>
          <Field label="B" value={bText} onChange={setB} testId="ratio-b" invalid={!b} className="w-28" />
        </div>
        {!valid && <p className="text-danger text-sm">{ui.positive}</p>}
      </div>
      {valid && simple && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-muted text-sm">{ui.simplified}</p>
          <p className="flex items-center gap-1">
            <output className="text-3xl font-bold [overflow-wrap:anywhere]" data-testid="ratio-simple">
              {formatInteger(simple[0], locale)} : {formatInteger(simple[1], locale)}
            </output>
            <CopyButton text={`${simple[0]}:${simple[1]}`} />
          </p>
          <dl className="divide-border divide-y border-t text-sm">
            {(
              [
                [ui.asOneToX, `1 : ${f(toNumber(b) / toNumber(a))}`, "ratio-1x"],
                [ui.asXToOne, `${f(toNumber(a) / toNumber(b))} : 1`, "ratio-x1"],
                [ui.shares, `${f((toNumber(a) / total) * 100)}% : ${f((toNumber(b) / total) * 100)}%`, "ratio-shares"],
              ] as const
            ).map(([label, value, id]) => (
              <div key={id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <dt className="text-muted">{label}</dt>
                <dd className="font-mono font-semibold" data-testid={id}>
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className="card space-y-3 p-4 sm:p-5">
        <h2 className="font-semibold">{ui.solveTitle}</h2>
        <div className="flex flex-wrap items-end gap-2 font-mono">
          <span className="pb-2">
            {aText || "A"} : {bText || "B"} =
          </span>
          <Field label="C" value={cText} onChange={setC} testId="ratio-c" invalid={cText.trim() !== "" && !c} className="w-28" />
          <span className="pb-2">: x</span>
        </div>
        {x && (
          <p className="flex flex-wrap items-center gap-2" aria-live="polite">
            <span className="text-muted text-sm">x =</span>
            <output className="text-2xl font-bold" data-testid="ratio-x">
              {x.d === BigInt(1) ? formatInteger(x.n, locale) : formatNumber(toNumber(x), locale)}
            </output>
            {x.d !== BigInt(1) && (
              <span className="text-muted text-sm">
                = <Frac f={x} />
              </span>
            )}
            <CopyButton text={x.d === BigInt(1) ? x.n.toString() : plainNumber(toNumber(x))} />
          </p>
        )}
        <p className="text-muted text-xs">{ui.solveHint}</p>
      </div>
    </div>
  );
}

function Term({ coef, power, first }: { coef: number; power: 0 | 1 | 2; first: boolean }) {
  const { locale } = useI18n();
  if (coef === 0) return null;
  const sign = coef < 0 ? "−" : first ? "" : "+";
  const abs = Math.abs(coef);
  const num = abs === 1 && power > 0 ? "" : formatNumber(abs, locale);
  return (
    <>
      {first ? sign : ` ${sign} `}
      {num}
      {power > 0 && <i>x</i>}
      {power === 2 && <sup>2</sup>}
    </>
  );
}

function Plot({ a, b, c, roots }: { a: number; b: number; c: number; roots: number[] }) {
  const W = 320;
  const H = 180;
  const v = a !== 0 ? vertex(a, b, c) : { x: 0, y: c };
  const spread = Math.max(2, ...roots.map((r) => Math.abs(r - v.x) * 1.4));
  const [x0, x1] = [v.x - spread, v.x + spread];
  const f = (x: number) => a * x * x + b * x + c;
  const ys = Array.from({ length: 81 }, (_, i) => f(x0 + ((x1 - x0) * i) / 80));
  let [y0, y1] = [Math.min(0, ...ys), Math.max(0, ...ys)];
  if (y1 - y0 < 1e-9) [y0, y1] = [y0 - 1, y1 + 1];
  const pad = (y1 - y0) * 0.08;
  [y0, y1] = [y0 - pad, y1 + pad];
  const px = (x: number) => ((x - x0) / (x1 - x0)) * W;
  const py = (y: number) => H - ((y - y0) / (y1 - y0)) * H;
  const path = ys.map((y, i) => `${i ? "L" : "M"}${px(x0 + ((x1 - x0) * i) / 80).toFixed(1)},${py(y).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="bg-surface-2 h-auto w-full max-w-md rounded-lg" aria-hidden="true">
      <line x1={0} x2={W} y1={py(0)} y2={py(0)} stroke="currentColor" strokeOpacity={0.35} />
      {x0 < 0 && x1 > 0 && <line y1={0} y2={H} x1={px(0)} x2={px(0)} stroke="currentColor" strokeOpacity={0.35} />}
      <path d={path} fill="none" stroke="var(--color-accent)" strokeWidth={2.5} />
      {roots.map((r, i) => (
        <circle key={i} cx={px(r)} cy={py(0)} r={4.5} fill="var(--color-accent)" />
      ))}
    </svg>
  );
}

export function QuadraticTool({ slug, messages: toolMessages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["quadratic-equation-solver"]).ui;
  const { locale } = useI18n();
  const [aText, setA] = useState("2");
  const [bText, setB] = useState("3");
  const [cText, setC] = useState("-1");
  useRecent(slug, aText !== "2" || bText !== "3" || cText !== "-1");
  const [a, b, c] = [aText, bText, cText].map((t) => parseNumber(t, locale));
  const valid = [a, b, c].every(Number.isFinite);
  const r = valid ? solveQuadratic(a, b, c) : null;
  const exact = valid ? exactRoots(a, b, c) : null;
  const f = (n: number) => formatNumber(n, locale);

  let exactText: ReactNode = null;
  if (exact && r && (r.kind === "two" || r.kind === "complex")) {
    const { p, q, r: rad, s } = exact;
    if (rad === 1) {
      const roots = [fraction(BigInt(p - q), BigInt(s)), fraction(BigInt(p + q), BigInt(s))];
      exactText = (
        <>
          <Frac f={roots[0]} />, <Frac f={roots[1]} />
        </>
      );
    } else {
      const surd = `${q === 1 ? "" : q}${rad === -1 ? "" : `√${Math.abs(rad)}`}${rad < 0 ? "i" : ""}`;
      const top = p === 0 ? `± ${surd}` : `${p < 0 ? "−" : ""}${Math.abs(p)} ± ${surd}`;
      exactText = s === 1 ? top : `(${top}) / ${s}`;
    }
  }

  const rootRows: [string, string][] = !r
    ? []
    : r.kind === "two"
      ? [
          ["x₁", f(r.x1)],
          ["x₂", f(r.x2)],
        ]
      : r.kind === "double"
        ? [["x", f(r.x)]]
        : r.kind === "complex"
          ? [
              ["x₁", `${f(r.re)} − ${f(r.im)}i`],
              ["x₂", `${f(r.re)} + ${f(r.im)}i`],
            ]
          : r.kind === "linear"
            ? [["x", f(r.x)]]
            : [];

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="a" value={aText} onChange={setA} testId="quad-a" invalid={!Number.isFinite(a)} className="w-24" />
          <Field label="b" value={bText} onChange={setB} testId="quad-b" invalid={!Number.isFinite(b)} className="w-24" />
          <Field label="c" value={cText} onChange={setC} testId="quad-c" invalid={!Number.isFinite(c)} className="w-24" />
        </div>
        {valid ? (
          <p className="text-lg" data-testid="quad-equation">
            <Term coef={a} power={2} first />
            <Term coef={b} power={1} first={a === 0} />
            <Term coef={c} power={0} first={a === 0 && b === 0} />
            {a === 0 && b === 0 && c === 0 && "0"} = 0
          </p>
        ) : (
          <p className="text-danger text-sm">{ui.invalid}</p>
        )}
      </div>
      {r && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          <p className="font-semibold" data-testid="quad-kind">
            {ui.kinds[r.kind]}
          </p>
          {rootRows.length > 0 && (
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              {rootRows.map(([label, value]) => (
                <div key={label}>
                  <p className="text-muted text-sm">{label}</p>
                  <p className="flex items-center gap-1">
                    <output className="text-2xl font-bold tabular-nums" data-testid={`quad-${label === "x₂" ? "x2" : "x1"}`}>
                      {value}
                    </output>
                    <CopyButton text={value} />
                  </p>
                </div>
              ))}
            </div>
          )}
          <dl className="divide-border divide-y border-t text-sm">
            {exactText && (
              <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <dt className="text-muted">{ui.exact}</dt>
                <dd className="font-mono font-semibold" data-testid="quad-exact">
                  x = {exactText}
                </dd>
              </div>
            )}
            {a !== 0 && (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <dt className="text-muted">{ui.discriminant}</dt>
                  <dd className="font-mono font-semibold" data-testid="quad-disc">
                    {f(r.discriminant)}
                  </dd>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <dt className="text-muted">{ui.vertex}</dt>
                  <dd className="font-mono font-semibold" data-testid="quad-vertex">
                    ({f(vertex(a, b, c).x)}, {f(vertex(a, b, c).y)})
                  </dd>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <dt className="text-muted">{ui.opens}</dt>
                  <dd className="font-semibold">{a > 0 ? ui.up : ui.down}</dd>
                </div>
              </>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-2 py-2">
              <dt className="text-muted">{ui.yIntercept}</dt>
              <dd className="font-mono font-semibold">(0, {f(c)})</dd>
            </div>
          </dl>
          {(a !== 0 || b !== 0) && (
            <figure>
              <Plot a={a} b={b} c={c} roots={r.kind === "two" ? [r.x1, r.x2] : r.kind === "double" || r.kind === "linear" ? [r.x] : []} />
              <figcaption className="text-muted mt-1 text-xs">{ui.plotCaption}</figcaption>
            </figure>
          )}
          {a !== 0 && <p className="text-muted text-xs">{ui.formula}</p>}
        </div>
      )}
    </div>
  );
}
