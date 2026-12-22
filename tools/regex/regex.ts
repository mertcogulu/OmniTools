/** Regular-expression testing with the browser's own JavaScript engine. */
export const REGEX_FLAGS = ["g", "i", "m", "s", "u", "y"] as const;
export type RegexFlag = (typeof REGEX_FLAGS)[number];
export const MAX_MATCHES = 10_000;

export interface RegexMatch {
  index: number;
  end: number;
  text: string;
  /** Numbered groups 1…n; undefined where a group did not take part. */
  groups: (string | undefined)[];
  named: Record<string, string | undefined> | null;
}

export interface RegexResult {
  matches: RegexMatch[];
  truncated: boolean;
  groupNames: string[];
  groupCount: number;
  replaced: string | null;
}

export type CompileResult = { ok: true; re: RegExp } | { ok: false; message: string };

export function compile(pattern: string, flags: string): CompileResult {
  try {
    return { ok: true, re: new RegExp(pattern, flags) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Number of capturing groups, found by matching the pattern against the empty alternative. */
function groupCount(re: RegExp): number {
  return (new RegExp(`${re.source}|`, re.flags.replace(/[gy]/g, "")).exec("")?.length ?? 1) - 1;
}

/** Every match (or the first one without the g flag), and the replacement if one is given. */
export function runRegex(pattern: string, flags: string, text: string, replacement: string | null, maxMatches = MAX_MATCHES): RegexResult {
  const compiled = compile(pattern, flags);
  if (!compiled.ok) throw new SyntaxError(compiled.message);
  const re = compiled.re;
  const matches: RegexMatch[] = [];
  let truncated = false;
  const unicode = re.unicode || re.unicodeSets;
  const add = (m: RegExpExecArray) => matches.push({ index: m.index, end: m.index + m[0].length, text: m[0], groups: m.slice(1), named: m.groups ? { ...m.groups } : null });
  if (re.global || re.sticky) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (matches.length >= maxMatches) {
        truncated = true;
        break;
      }
      add(m);
      if (!re.global) break;
      // An empty match would repeat forever: step past it (by a whole code point in unicode mode).
      if (m[0] === "") re.lastIndex += unicode && (text.codePointAt(re.lastIndex) ?? 0) > 0xffff ? 2 : 1;
    }
  } else {
    const m = re.exec(text);
    if (m) add(m);
  }
  const names = [...new Set([...re.source.matchAll(/\(\?<([A-Za-z_$][\w$]*)>/g)].map((x) => x[1]))];
  return {
    matches,
    truncated,
    groupNames: names,
    groupCount: groupCount(re),
    replaced: replacement === null ? null : text.replace(new RegExp(re.source, re.flags), replacement),
  };
}
