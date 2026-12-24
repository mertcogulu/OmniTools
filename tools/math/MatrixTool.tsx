"use client";

/** Matrix calculator: exact fractions for sums, products, determinant, inverse, rank, RREF, transpose and powers. */
import { useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { addM, cellText, determinant, inverse, isMatrix, matrixText, mulM, parseMatrix, power, rref, scale, trace, transpose, type Matrix, type OpResult, type ParseError } from "./matrix";
import { fractionText, parseFraction } from "./rational";

type Ui = Record<string, string> & { ops?: Record<string, string>; errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

type Op = "add" | "sub" | "mul" | "scale" | "det" | "inv" | "transpose" | "rank" | "rref" | "power" | "trace";
const TWO: Op[] = ["add", "sub", "mul"];
const OPS: Op[] = ["mul", "add", "sub", "det", "inv", "transpose", "rank", "rref", "power", "trace", "scale"];

function MatrixInput({ label, value, onChange, testId, parsed, ui }: { label: string; value: string; onChange: (v: string) => void; testId: string; parsed: Matrix | ParseError; ui: Ui }) {
  const id = useId();
  const err = !isMatrix(parsed) ? parsed : null;
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
        {isMatrix(parsed) && <span className="text-muted ml-2 font-normal">{format(ui.size!, { r: parsed.length, c: parsed[0]!.length })}</span>}
      </label>
      <textarea id={id} className="input mt-1 min-h-32 w-full py-2 font-mono text-sm" value={value} onChange={(e) => onChange(e.target.value.slice(0, 5000))} spellCheck={false} aria-invalid={!!err} aria-describedby={`${id}-e`} data-testid={testId} />
      <p id={`${id}-e`} className={`mt-1 text-xs ${err ? "text-danger" : "text-muted"}`}>
        {err ? (err.error === "bad_entry" ? format(ui.errors!.bad_entry!, { row: err.row, col: err.col, text: err.text }) : err.error === "ragged" ? format(ui.errors!.ragged!, { row: err.row }) : ui.errors![err.error]) : ui.inputHint}
      </p>
    </div>
  );
}

function MatrixView({ m, mode, testId }: { m: Matrix; mode: "fraction" | "decimal"; testId: string }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Matrix">
      <table className="border-x-2 border-[var(--color-text)] font-mono text-sm" data-testid={testId}>
        <tbody>
          {m.map((row, i) => (
            <tr key={i}>
              {row.map((x, j) => (
                <td key={j} className="px-3 py-1 text-right whitespace-nowrap">
                  {cellText(x, mode)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MatrixCalculatorTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [a, setA] = useState("1 2\n3 4");
  const [b, setB] = useState("5 6\n7 8");
  const [op, setOp] = useState<Op>("mul");
  const [k, setK] = useState("2");
  const [mode, setMode] = useState<"fraction" | "decimal">("fraction");
  const opId = useId();
  const kId = useId();
  useEffect(() => {
    if (a !== "1 2\n3 4" || b !== "5 6\n7 8") recordRecent(slug);
  }, [a, b, slug]);
  const pa = parseMatrix(a);
  const pb = parseMatrix(b);
  const needsB = TWO.includes(op);
  const kf = parseFraction(k);
  const kn = Number(k);

  let result: OpResult | { ok: true; rank: number } | null = null;
  if (isMatrix(pa) && (!needsB || isMatrix(pb))) {
    const A = pa;
    const B = pb as Matrix;
    if (op === "add" || op === "sub") result = addM(A, B, op === "sub");
    else if (op === "mul") result = mulM(A, B);
    else if (op === "det") result = determinant(A);
    else if (op === "inv") result = inverse(A);
    else if (op === "transpose") result = { ok: true, matrix: transpose(A) };
    else if (op === "rank") result = { ok: true, rank: rref(A).rank };
    else if (op === "rref") result = { ok: true, matrix: rref(A).matrix };
    else if (op === "trace") result = trace(A);
    else if (op === "power") result = Number.isInteger(kn) && k.trim() ? power(A, kn) : { ok: false, error: "bad_power" };
    else if (op === "scale") result = kf ? { ok: true, matrix: scale(A, kf) } : { ok: false, error: "bad_power" };
  }
  const copyText = result && result.ok ? ("matrix" in result ? matrixText(result.matrix, mode) : "scalar" in result ? (mode === "fraction" ? fractionText(result.scalar) : cellText(result.scalar, "decimal")) : String(result.rank)) : "";

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row">
          <MatrixInput label="A" value={a} onChange={setA} testId="mx-a" parsed={pa} ui={ui} />
          {needsB && <MatrixInput label="B" value={b} onChange={setB} testId="mx-b" parsed={pb} ui={ui} />}
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor={opId} className="block text-sm font-semibold">
              {ui.operation}
            </label>
            <select id={opId} className="input mt-1" value={op} onChange={(e) => setOp(e.target.value as Op)} data-testid="mx-op">
              {OPS.map((o) => (
                <option key={o} value={o}>
                  {ui.ops![o]}
                </option>
              ))}
            </select>
          </div>
          {(op === "power" || op === "scale") && (
            <div>
              <label htmlFor={kId} className="block text-sm font-semibold">
                {op === "power" ? ui.exponent : ui.scalar}
              </label>
              <input id={kId} className="input mt-1 w-28 font-mono" value={k} onChange={(e) => setK(e.target.value.slice(0, 20))} data-testid="mx-k" />
            </div>
          )}
          <fieldset className="flex items-center gap-3 text-sm">
            <legend className="sr-only">{ui.display}</legend>
            {(["fraction", "decimal"] as const).map((m) => (
              <label key={m} className="flex min-h-10 items-center gap-1.5">
                <input type="radio" name="mx-mode" className="accent-[var(--color-accent)]" checked={mode === m} onChange={() => setMode(m)} data-testid={`mx-mode-${m}`} />
                {ui[m]}
              </label>
            ))}
          </fieldset>
        </div>
      </div>
      {result && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{ui.result}</h2>
            {result.ok && (
              <span className="ml-auto">
                <CopyButton text={copyText} />
              </span>
            )}
          </div>
          {!result.ok ? (
            <p className="text-danger font-semibold" data-testid="mx-error">
              {result.error === "size_mismatch" && isMatrix(pa) && isMatrix(pb)
                ? format(ui.errors![op === "mul" ? "size_mul" : "size_add"]!, { a: `${pa.length}×${pa[0]!.length}`, b: `${pb.length}×${pb[0]!.length}` })
                : ui.errors![result.error]}
            </p>
          ) : "matrix" in result ? (
            <MatrixView m={result.matrix} mode={mode} testId="mx-result" />
          ) : (
            <p className="font-mono text-2xl font-bold" data-testid="mx-scalar">
              {"scalar" in result ? (mode === "fraction" ? fractionText(result.scalar) : cellText(result.scalar, "decimal")) : new Intl.NumberFormat(locale).format(result.rank)}
            </p>
          )}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
