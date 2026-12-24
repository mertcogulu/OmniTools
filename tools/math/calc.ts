/**
 * Scientific calculator: a small recursive-descent parser and evaluator
 * (own code, unit-tested). Never uses eval or Function.
 *
 * Grammar, loosest first:
 *   expr   := term (("+" | "−") term)*
 *   term   := unary (("×" | "÷" | "mod") unary | implicit-multiplication)*
 *   unary  := ("+" | "−") unary | power
 *   power  := postfix ("^" unary)?          right-associative, so -2^2 = -4 and 2^-1 = 0.5
 *   postfix:= atom ("!" | "%")*
 *   atom   := number | constant | function "(" args ")" | "(" expr ")" | "√" atom
 */

export type AngleMode = "deg" | "rad";
export type CalcErrorCode = "empty" | "syntax" | "unknown_name" | "div_zero" | "domain" | "overflow" | "bad_args" | "parens";

export class CalcError extends Error {
  constructor(
    readonly code: CalcErrorCode,
    readonly position = -1,
    readonly name = "",
  ) {
    super(code);
  }
}

export interface CalcOptions {
  angle: AngleMode;
  /** Accept "," as the decimal separator (arguments are then separated by ";" only). */
  decimalComma: boolean;
  /** The previous result, used for "ans". */
  ans: number;
}

type Tok = { t: "num"; v: number; p: number } | { t: "id"; v: string; p: number } | { t: "op"; v: string; p: number };

const OPS: Record<string, string> = { "+": "+", "-": "-", "−": "-", "–": "-", "*": "*", "×": "*", "·": "*", "/": "/", "÷": "/", "^": "^", "!": "!", "%": "%", "(": "(", ")": ")", "√": "√", ";": ";", ",": "," };

function tokenize(src: string, decimalComma: boolean): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "*" && src[i + 1] === "*") {
      out.push({ t: "op", v: "^", p: i });
      i += 2;
      continue;
    }
    const num = decimalComma ? /^(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?/i.exec(src.slice(i)) : /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      const text = num[0].replace(",", ".");
      out.push({ t: "num", v: Number(text), p: i });
      i += num[0].length;
      continue;
    }
    const id = /^[a-zA-Zπφτ][a-zA-Z0-9]*/.exec(src.slice(i));
    if (id) {
      out.push({ t: "id", v: id[0].toLowerCase(), p: i });
      i += id[0].length;
      continue;
    }
    const op = OPS[c];
    if (op) {
      out.push({ t: "op", v: op, p: i });
      i++;
      continue;
    }
    throw new CalcError("syntax", i);
  }
  return out;
}

const CONSTANTS: Record<string, number> = { pi: Math.PI, π: Math.PI, e: Math.E, tau: 2 * Math.PI, τ: 2 * Math.PI, phi: (1 + Math.sqrt(5)) / 2, φ: (1 + Math.sqrt(5)) / 2 };

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new CalcError("domain");
  if (n > 170) throw new CalcError("overflow");
  let r = 1;
  for (let k = 2; k <= n; k++) r *= k;
  return r;
}

function choose(n: number, k: number, perm: boolean): number {
  if (![n, k].every(Number.isInteger) || n < 0 || k < 0) throw new CalcError("domain");
  if (k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = perm ? r * (n - i) : (r * (n - i)) / (i + 1);
  if (!Number.isFinite(r)) throw new CalcError("overflow");
  return Math.round(r);
}

/** Trigonometry in degrees gives exact zeros and ones at multiples of 90° (sin 180° = 0, not 1.2e-16). */
function trig(fn: "sin" | "cos" | "tan", x: number, angle: AngleMode): number {
  if (angle === "deg") {
    const d = ((x % 360) + 360) % 360;
    if (fn === "sin") {
      if (d === 0 || d === 180) return 0;
      if (d === 90) return 1;
      if (d === 270) return -1;
      if (d === 30 || d === 150) return 0.5;
      if (d === 210 || d === 330) return -0.5;
    } else if (fn === "cos") {
      if (d === 90 || d === 270) return 0;
      if (d === 0) return 1;
      if (d === 180) return -1;
      if (d === 60 || d === 300) return 0.5;
      if (d === 120 || d === 240) return -0.5;
    } else {
      if (d === 0 || d === 180) return 0;
      if (d === 90 || d === 270) throw new CalcError("domain");
      if (d === 45 || d === 225) return 1;
      if (d === 135 || d === 315) return -1;
    }
    x = (x * Math.PI) / 180;
  }
  return Math[fn](x);
}

const toAngle = (r: number, angle: AngleMode) => (angle === "deg" ? (r * 180) / Math.PI : r);

function callFn(name: string, a: number[], o: CalcOptions, p: number): number {
  const one = () => {
    if (a.length !== 1) throw new CalcError("bad_args", p, name);
    return a[0]!;
  };
  const domain = (ok: boolean) => {
    if (!ok) throw new CalcError("domain", p, name);
  };
  switch (name) {
    case "sin":
    case "cos":
    case "tan":
      return trig(name, one(), o.angle);
    case "asin":
    case "arcsin": {
      const x = one();
      domain(x >= -1 && x <= 1);
      return toAngle(Math.asin(x), o.angle);
    }
    case "acos":
    case "arccos": {
      const x = one();
      domain(x >= -1 && x <= 1);
      return toAngle(Math.acos(x), o.angle);
    }
    case "atan":
    case "arctan":
      return toAngle(Math.atan(one()), o.angle);
    case "sinh":
    case "cosh":
    case "tanh":
    case "asinh":
      return Math[name](one());
    case "acosh": {
      const x = one();
      domain(x >= 1);
      return Math.acosh(x);
    }
    case "atanh": {
      const x = one();
      domain(x > -1 && x < 1);
      return Math.atanh(x);
    }
    case "sqrt": {
      const x = one();
      domain(x >= 0);
      return Math.sqrt(x);
    }
    case "cbrt":
      return Math.cbrt(one());
    case "root": {
      if (a.length !== 2) throw new CalcError("bad_args", p, name);
      const [x, n] = a as [number, number];
      domain(n !== 0 && (x >= 0 || (Number.isInteger(n) && Math.abs(n) % 2 === 1)));
      return x < 0 ? -Math.pow(-x, 1 / n) : Math.pow(x, 1 / n);
    }
    case "ln": {
      const x = one();
      domain(x > 0);
      return Math.log(x);
    }
    case "log": {
      if (a.length === 2) {
        const [x, b] = a as [number, number];
        domain(x > 0 && b > 0 && b !== 1);
        return Math.log(x) / Math.log(b);
      }
      const x = one();
      domain(x > 0);
      return Math.log10(x);
    }
    case "log2": {
      const x = one();
      domain(x > 0);
      return Math.log2(x);
    }
    case "exp":
      return Math.exp(one());
    case "abs":
      return Math.abs(one());
    case "floor":
      return Math.floor(one());
    case "ceil":
      return Math.ceil(one());
    case "sign":
      return Math.sign(one());
    case "round": {
      if (a.length === 1) return Math.round(a[0]!);
      if (a.length !== 2 || !Number.isInteger(a[1]) || a[1]! < 0 || a[1]! > 15) throw new CalcError("bad_args", p, name);
      return Number(a[0]!.toFixed(a[1]!));
    }
    case "min":
    case "max":
      if (!a.length) throw new CalcError("bad_args", p, name);
      return Math[name](...a);
    case "ncr":
    case "npr":
      if (a.length !== 2) throw new CalcError("bad_args", p, name);
      return choose(a[0]!, a[1]!, name === "npr");
    case "fact":
      return factorial(one());
  }
  throw new CalcError("unknown_name", p, name);
}

const FUNCTIONS = new Set(["sin", "cos", "tan", "asin", "acos", "atan", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "sqrt", "cbrt", "root", "ln", "log", "log2", "exp", "abs", "floor", "ceil", "sign", "round", "min", "max", "ncr", "npr", "fact"]);
export const FUNCTION_NAMES = [...FUNCTIONS];

export function evaluate(src: string, o: CalcOptions): number {
  if (!src.trim()) throw new CalcError("empty");
  const toks = tokenize(src, o.decimalComma);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v: string) => {
    const t = toks[i];
    return t?.t === "op" && t.v === v;
  };
  const argSep = (t: Tok | undefined) => t?.t === "op" && (t.v === ";" || (!o.decimalComma && t.v === ","));
  const fail = (): never => {
    const t = toks[i];
    if (!t) throw new CalcError(toks.some((x) => x.t === "op" && x.v === "(") ? "parens" : "syntax", src.length);
    throw new CalcError(t.t === "op" && t.v === ")" ? "parens" : "syntax", t.p);
  };
  /** Can the token start an atom (for implicit multiplication such as 2π or 3(4))? */
  const startsAtom = (t: Tok | undefined) => !!t && (t.t === "num" || t.t === "id" || (t.t === "op" && (t.v === "(" || t.v === "√")));

  function expr(): number {
    let v = term();
    while (isOp("+") || isOp("-")) {
      const op = toks[i++]!.v;
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  function term(): number {
    let v = unary();
    for (;;) {
      const t = peek();
      if (t?.t === "op" && (t.v === "*" || t.v === "/")) {
        i++;
        const r = unary();
        if (t.v === "/") {
          if (r === 0) throw new CalcError("div_zero", t.p);
          v /= r;
        } else v *= r;
      } else if (t?.t === "id" && t.v === "mod") {
        i++;
        const r = unary();
        if (r === 0) throw new CalcError("div_zero", t.p);
        v = ((v % r) + r) % r;
      } else if (startsAtom(t)) v *= unary();
      else return v;
    }
  }
  function unary(): number {
    if (isOp("-")) {
      i++;
      return -unary();
    }
    if (isOp("+")) {
      i++;
      return unary();
    }
    return power();
  }
  function power(): number {
    const base = postfix();
    if (isOp("^")) {
      const p = toks[i++]!.p;
      const ex = unary();
      if (base === 0 && ex < 0) throw new CalcError("div_zero", p);
      if (base < 0 && !Number.isInteger(ex)) throw new CalcError("domain", p);
      const r = Math.pow(base, ex);
      if (!Number.isFinite(r)) throw new CalcError("overflow", p);
      return r;
    }
    return base;
  }
  function postfix(): number {
    let v = atom();
    for (;;) {
      if (isOp("!")) {
        i++;
        v = factorial(v);
      } else if (isOp("%")) {
        i++;
        v /= 100;
      } else return v;
    }
  }
  function atom(): number {
    const t = peek();
    if (!t) return fail();
    if (t.t === "num") {
      i++;
      return t.v;
    }
    if (t.t === "op" && t.v === "(") {
      i++;
      const v = expr();
      if (!isOp(")")) {
        if (!peek()) throw new CalcError("parens", src.length);
        return fail();
      }
      i++;
      return v;
    }
    if (t.t === "op" && t.v === "√") {
      i++;
      const x = postfix();
      if (x < 0) throw new CalcError("domain", t.p, "sqrt");
      return Math.sqrt(x);
    }
    if (t.t === "id") {
      i++;
      if (t.v === "ans") return o.ans;
      if (t.v in CONSTANTS) return CONSTANTS[t.v]!;
      if (FUNCTIONS.has(t.v)) {
        if (!isOp("(")) {
          // sin 30, √-style shorthand: one argument without parentheses.
          return callFn(t.v, [power()], o, t.p);
        }
        i++;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (argSep(peek())) {
            i++;
            args.push(expr());
          }
        }
        if (!isOp(")")) {
          if (!peek()) throw new CalcError("parens", src.length);
          return fail();
        }
        i++;
        return callFn(t.v, args, o, t.p);
      }
      throw new CalcError("unknown_name", t.p, t.v);
    }
    return fail();
  }

  const v = expr();
  if (i < toks.length) fail();
  if (Number.isNaN(v)) throw new CalcError("domain");
  if (!Number.isFinite(v)) throw new CalcError("overflow");
  return v;
}

/** Remove floating-point noise: 0.1 + 0.2 → 0.3, 1e-17 → 0. */
export function clean(x: number): number {
  if (Math.abs(x) < 1e-15) return 0;
  return Number(x.toPrecision(14));
}

/** Display text: up to 12 significant digits, exponent form for very large or small numbers. */
export function displayNumber(x: number, decimalComma: boolean): string {
  const v = clean(x);
  const a = Math.abs(v);
  let s = a !== 0 && (a >= 1e15 || a < 1e-9) ? v.toExponential(10).replace(/\.?0+e/, "e") : String(Number(v.toPrecision(12)));
  if (decimalComma) s = s.replace(".", ",");
  return s.replace(/^-/, "−");
}
