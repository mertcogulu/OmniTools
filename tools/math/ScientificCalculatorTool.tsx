"use client";

/** Scientific calculator: typed expressions or a keypad, degrees or radians, with a session history. */
import { Delete, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { CalcError, clean, displayNumber, evaluate, type AngleMode } from "./calc";

type Ui = Record<string, string> & { errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;

type Key = { label: string; insert: string; aria?: string; wide?: boolean; kind?: "op" | "fn" };
/** A key's accessible name starts with its visible text when that text has letters (WCAG 2.5.3). */
const ariaFor = (k: Key) => (k.aria && /\p{L}/u.test(k.label) && k.aria !== k.label ? `${k.label} (${k.aria})` : k.aria);

export function ScientificCalculatorTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const comma = locale !== "en";
  const sep = comma ? "; " : ", ";
  const [expr, setExpr] = useState("");
  const [angle, setAngle] = useState<AngleMode>("deg");
  const [ans, setAns] = useState(0);
  const [history, setHistory] = useState<{ expr: string; result: string; value: number }[]>([]);
  const [shown, setShown] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const used = useRef(false);
  const ids = { input: useId(), out: useId() };

  let preview: { ok: true; value: number } | { ok: false; error: CalcError } | null = null;
  if (expr.trim()) {
    try {
      preview = { ok: true, value: evaluate(expr, { angle, decimalComma: comma, ans }) };
    } catch (e) {
      preview = { ok: false, error: e instanceof CalcError ? e : new CalcError("syntax") };
    }
  }
  const errorText = (e: CalcError) => {
    const base = ui.errors![e.code] ?? ui.errors!.syntax!;
    return format(base, { name: e.name, pos: e.position + 1 });
  };

  const touch = () => {
    if (!used.current) {
      used.current = true;
      recordRecent(slug);
    }
  };
  function insert(text: string) {
    touch();
    const el = inputRef.current;
    const start = el?.selectionStart ?? expr.length;
    const end = el?.selectionEnd ?? expr.length;
    const base = shown !== null ? "" : expr;
    const s = shown !== null ? 0 : start;
    const e = shown !== null ? 0 : end;
    // After a result, an operator continues from "ans"; anything else starts fresh.
    const next = shown !== null && /^[+\-−×÷^!%]/.test(text) ? `ans${text}` : base.slice(0, s) + text + base.slice(e);
    setShown(null);
    setExpr(next);
    const caret = (shown !== null && /^[+\-−×÷^!%]/.test(text) ? 3 : s) + text.length - (text.endsWith("()") ? 1 : 0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(caret, caret);
    });
  }
  function equals() {
    if (!preview) return;
    touch();
    if (!preview.ok) return setShown(errorText(preview.error));
    const value = clean(preview.value);
    const result = displayNumber(value, comma);
    setHistory((h) => [{ expr, result, value }, ...h].slice(0, 30));
    setAns(value);
    setShown(result);
    setExpr(result.replace("−", "-"));
  }
  function backspace() {
    setShown(null);
    setExpr((x) => x.slice(0, -1));
    inputRef.current?.focus();
  }

  const fn = (name: string): Key => ({ label: name, insert: `${name}(`, kind: "fn" });
  const keys: Key[] = [
    fn("sin"),
    fn("cos"),
    fn("tan"),
    { label: "(", insert: "(" },
    { label: ")", insert: ")" },
    { label: "÷", insert: "÷", kind: "op", aria: ui.divide },
    fn("asin"),
    fn("acos"),
    fn("atan"),
    { label: "7", insert: "7" },
    { label: "8", insert: "8" },
    { label: "9", insert: "9" },
    fn("ln"),
    fn("log"),
    { label: "√", insert: "√", aria: ui.squareRoot },
    { label: "4", insert: "4" },
    { label: "5", insert: "5" },
    { label: "6", insert: "6" },
    { label: "x²", insert: "^2", aria: ui.square },
    { label: "xʸ", insert: "^", aria: ui.power },
    { label: "n!", insert: "!", aria: ui.factorial },
    { label: "1", insert: "1" },
    { label: "2", insert: "2" },
    { label: "3", insert: "3" },
    { label: "π", insert: "π", aria: "pi" },
    { label: "e", insert: "e" },
    { label: "%", insert: "%", aria: ui.percent },
    { label: "0", insert: "0" },
    { label: comma ? "," : ".", insert: comma ? "," : ".", aria: ui.decimal },
    { label: "×", insert: "×", kind: "op", aria: ui.multiply },
    { label: "ans", insert: "ans", aria: ui.ans },
    { label: comma ? ";" : ",", insert: sep.trim(), aria: ui.argSep },
    { label: "mod", insert: " mod ", aria: "mod" },
    { label: "x⁻¹", insert: "^-1", aria: ui.reciprocal },
    { label: "−", insert: "−", kind: "op", aria: ui.minus },
    { label: "+", insert: "+", kind: "op", aria: ui.plus },
  ];

  return (
    <div className="grid max-w-xl gap-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <fieldset className="flex items-center gap-3 text-sm">
            <legend className="sr-only">{ui.angle}</legend>
            {(["deg", "rad"] as const).map((a) => (
              <label key={a} className="flex min-h-10 items-center gap-1.5">
                <input type="radio" name="calc-angle" className="accent-[var(--color-accent)]" checked={angle === a} onChange={() => setAngle(a)} data-testid={`calc-${a}`} />
                {ui[a]}
              </label>
            ))}
          </fieldset>
        </div>
        <label htmlFor={ids.input} className="sr-only">
          {ui.expression}
        </label>
        <input
          ref={inputRef}
          id={ids.input}
          className="input w-full py-3 text-right font-mono text-xl"
          value={expr}
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          placeholder="2 × sin(30) + √16"
          aria-describedby={ids.out}
          onChange={(e) => {
            touch();
            setShown(null);
            setExpr(e.target.value.slice(0, 1000));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              equals();
            } else if (e.key === "Escape") setExpr("");
          }}
          data-testid="calc-input"
        />
        <output id={ids.out} className="block min-h-8 text-right font-mono text-lg" aria-live="polite" data-testid="calc-preview">
          {shown !== null ? (
            <span className={preview && !preview.ok ? "text-danger text-sm" : "font-bold"}>{shown}</span>
          ) : preview ? (
            preview.ok ? (
              <span className="text-muted">= {displayNumber(preview.value, comma)}</span>
            ) : (
              <span className="text-muted text-sm">{preview.error.code === "parens" || preview.error.code === "syntax" ? "…" : errorText(preview.error)}</span>
            )
          ) : null}
        </output>
        <div className="grid grid-cols-6 gap-1.5" role="group" aria-label={ui.keypad}>
          {keys.map((k, i) => (
            <button key={i} type="button" className={`btn min-h-11 px-0 font-mono text-base ${k.kind === "fn" ? "btn-ghost text-sm" : "btn-secondary"}`} aria-label={ariaFor(k)} onClick={() => insert(k.insert)} data-testid={`key-${k.label}`}>
              {k.label}
            </button>
          ))}
          <button type="button" className="btn btn-ghost col-span-2 min-h-11" onClick={() => (setExpr(""), setShown(null))} data-testid="calc-clear">
            AC
          </button>
          <button type="button" className="btn btn-ghost col-span-1 min-h-11" onClick={backspace} aria-label={ui.backspace}>
            <Delete size={18} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-primary col-span-3 min-h-11 text-lg" onClick={equals} data-testid="calc-equals">
            =
          </button>
        </div>
        <p className="text-muted text-xs">{format(ui.note!, { sep: sep.trim() })}</p>
      </div>
      <section className="card space-y-2 p-4" aria-labelledby={`${ids.out}-h`}>
        <div className="flex items-center gap-2">
          <h2 id={`${ids.out}-h`} className="text-sm font-semibold">
            {ui.history}
          </h2>
          {history.length > 0 && (
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2" onClick={() => setHistory([])} aria-label={ui.clearHistory}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="text-muted text-sm">{ui.noHistory}</p>
        ) : (
          <ol className="space-y-2" data-testid="calc-history">
            {history.map((h, i) => (
              <li key={history.length - i} className="border-b border-[var(--color-border)] pb-2 text-right">
                <button type="button" className="text-muted block w-full truncate text-right font-mono text-xs hover:underline" onClick={() => (setShown(null), setExpr(h.expr))} title={h.expr}>
                  {h.expr}
                </button>
                <span className="flex items-center justify-end gap-1">
                  <button type="button" className="font-mono font-semibold hover:underline" onClick={() => insert(h.result.replace("−", "-"))}>
                    {h.result}
                  </button>
                  <CopyButton text={h.result} />
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
