/** SVG path data checking (unit-tested): commands, argument counts and simple stats. */

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
export const MAX_PATH_CHARS = 100_000;

export type PathCheck = { ok: true; commands: number; counts: Record<string, number> } | { ok: false; error: "empty" | "start" | "unknown" | "args" | "flag"; at: string };

/**
 * Check path data the way the SVG 2 grammar reads it: it must start with M/m, each
 * command needs whole groups of arguments, and arc flags must be 0 or 1 (they may be
 * written without separators, e.g. "a1 1 0 011 1").
 */
export function checkPath(d: string): PathCheck {
  const s = d.trim();
  if (!s) return { ok: false, error: "empty", at: "" };
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([\s,]+)|(.)/g;
  const tokens: { cmd?: string; num?: string; at: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[4] !== undefined) return { ok: false, error: "unknown", at: s.slice(m.index, m.index + 12) };
    if (m[1]) tokens.push({ cmd: m[1], at: m.index });
    else if (m[2]) tokens.push({ num: m[2], at: m.index });
  }
  if (!tokens[0]?.cmd || tokens[0].cmd.toLowerCase() !== "m") return { ok: false, error: "start", at: s.slice(0, 12) };
  const counts: Record<string, number> = {};
  let commands = 0;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    const cmd = t.cmd!;
    const lower = cmd.toLowerCase();
    const need = ARGS[lower]!;
    i++;
    const args: string[] = [];
    while (i < tokens.length && tokens[i]!.num !== undefined) args.push(tokens[i++]!.num!);
    if (lower === "a") {
      // Split run-together flags: in each group of 7, items 4 and 5 are single 0/1 digits.
      const out: string[] = [];
      let q = 0;
      while (q < args.length) {
        const slot = out.length % 7;
        let a = args[q]!;
        if (slot === 3 || slot === 4) {
          if (!/^[01]/.test(a)) return { ok: false, error: "flag", at: s.slice(t.at, t.at + 20) };
          out.push(a[0]!);
          a = a.slice(1);
          if (a) {
            args[q] = a;
            continue;
          }
        } else out.push(a);
        q++;
      }
      args.splice(0, args.length, ...out);
    }
    if (need === 0 ? args.length !== 0 : args.length === 0 || args.length % need !== 0) return { ok: false, error: "args", at: s.slice(t.at, t.at + 20) };
    const groups = need === 0 ? 1 : args.length / need;
    counts[cmd.toUpperCase()] = (counts[cmd.toUpperCase()] ?? 0) + groups;
    commands += groups;
  }
  return { ok: true, commands, counts };
}

/** Collapse whitespace so the path can be pasted on one line. */
export const compactPath = (d: string) => d.trim().replace(/\s+/g, " ");

export function svgDocument(d: string, viewBox: [number, number, number, number], fill: string, stroke: string, strokeWidth: number): string {
  const vb = viewBox.map((x) => String(Number(x.toFixed(3)))).join(" ");
  const attrs = [`d="${compactPath(d).replace(/"/g, "")}"`, `fill="${fill}"`];
  if (strokeWidth > 0 && stroke !== "none") attrs.push(`stroke="${stroke}"`, `stroke-width="${Number(strokeWidth.toFixed(3))}"`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">\n  <path ${attrs.join(" ")}/>\n</svg>\n`;
}
