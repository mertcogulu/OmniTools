import { describe, expect, it } from "vitest";
import { myers, type Op } from "@/tools/diff/myers";

const ids = (s: string) => Int32Array.from(s, (ch) => ch.charCodeAt(0));

function lcsLength(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}

/** Rebuild both sides from the script and count edits. */
function check(a: string, b: string, ops: Op[]) {
  let ra = "";
  let rb = "";
  let edits = 0;
  let ax = 0;
  let by = 0;
  for (const op of ops) {
    if (op.kind !== "insert") expect(op.aStart).toBe(ax);
    if (op.kind !== "delete") expect(op.bStart).toBe(by);
    if (op.kind === "equal") {
      expect(a.slice(op.aStart, op.aEnd)).toBe(b.slice(op.bStart, op.bEnd));
      ra += a.slice(op.aStart, op.aEnd);
      rb += b.slice(op.bStart, op.bEnd);
      ax = op.aEnd;
      by = op.bEnd;
    } else if (op.kind === "delete") {
      ra += a.slice(op.aStart, op.aEnd);
      edits += op.aEnd - op.aStart;
      ax = op.aEnd;
    } else {
      rb += b.slice(op.bStart, op.bEnd);
      edits += op.bEnd - op.bStart;
      by = op.bEnd;
    }
  }
  expect(ra).toBe(a);
  expect(rb).toBe(b);
  return edits;
}

describe("Myers diff", () => {
  it("handles the classic example and edge cases", () => {
    for (const [a, b] of [
      ["ABCABBA", "CBABAC"],
      ["", ""],
      ["", "abc"],
      ["abc", ""],
      ["same", "same"],
      ["abc", "xabcx"],
      ["xabcx", "abc"],
    ]) {
      const ops = myers(ids(a), ids(b));
      expect(check(a, b, ops), `${a} → ${b}`).toBe(a.length + b.length - 2 * lcsLength(a, b));
    }
    expect(check("ABCABBA", "CBABAC", myers(ids("ABCABBA"), ids("CBABAC")))).toBe(5);
  });

  it("is minimal on thousands of random inputs (checked against brute-force LCS)", () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let t = 0; t < 3000; t++) {
      const alphabet = "abcd".slice(0, 1 + Math.floor(rand() * 4));
      const gen = () => Array.from({ length: Math.floor(rand() * 14) }, () => alphabet[Math.floor(rand() * alphabet.length)]).join("");
      const a = gen();
      const b = rand() < 0.3 ? a.slice(0, Math.floor(rand() * a.length)) + gen() + a.slice(Math.floor(rand() * a.length)) : gen();
      const edits = check(a, b, myers(ids(a), ids(b)));
      expect(edits, `${a} → ${b}`).toBe(a.length + b.length - 2 * lcsLength(a, b));
    }
  });

  it("is fast on large inputs with few changes", () => {
    const n = 200_000;
    const a = new Int32Array(n).map((_, i) => i);
    const b = a.slice();
    for (let i = 0; i < 100; i++) b[i * 1999] = -1;
    const t = performance.now();
    const ops = myers(a, b);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(ops.filter((o) => o.kind === "delete").reduce((s, o) => s + o.aEnd - o.aStart, 0)).toBe(100);
  });
});

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diffLines, splitLines, unifiedPatch, wordDiff } from "@/tools/diff/diff";

const exact = { ignoreCase: false, whitespace: "exact" as const };

function hasPatch() {
  try {
    execFileSync("patch", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("line diff and unified patch", () => {
  it("splits lines and tracks the final newline", () => {
    expect(splitLines("a\nb\n")).toEqual({ lines: ["a", "b"], finalNewline: true });
    expect(splitLines("a\r\nb")).toEqual({ lines: ["a", "b"], finalNewline: false });
    expect(splitLines("")).toEqual({ lines: [], finalNewline: false });
  });

  it("pairs changed lines and highlights words", () => {
    const d = diffLines("one\ntwo\nthree\n", "one\n2\nthree\nfour\n", exact);
    expect(d.rows.map((r) => r.kind)).toEqual(["equal", "change", "equal", "insert"]);
    expect([d.added, d.removed]).toEqual([2, 1]);
    const w = wordDiff("The quick brown fox", "The slow brown fox!");
    expect(w.a).toEqual([{ kind: "equal", text: "The " }, { kind: "delete", text: "quick" }, { kind: "equal", text: " brown fox" }]);
    expect(w.b).toEqual([{ kind: "equal", text: "The " }, { kind: "insert", text: "slow" }, { kind: "equal", text: " brown fox" }, { kind: "insert", text: "!" }]);
  });

  it("ignores case and whitespace on request", () => {
    expect(diffLines("Hello  World\n", "hello world   \n", { ignoreCase: true, whitespace: "all" }).added).toBe(0);
    expect(diffLines("x  \n", "x\n", { ignoreCase: false, whitespace: "trailing" }).added).toBe(0);
    expect(diffLines("a b\n", "ab\n", { ignoreCase: false, whitespace: "trailing" }).added).toBe(1);
  });

  it("writes the same hunk header as diff -u", () => {
    const p = unifiedPatch(diffLines("a\nb\nc\n", "a\nB\nc\n", exact), "old.txt", "new.txt");
    expect(p).toBe("--- old.txt\n+++ new.txt\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n");
    expect(unifiedPatch(diffLines("same\n", "same\n", exact), "a", "b")).toBe("");
    expect(unifiedPatch(diffLines("", "new\n", exact), "a", "b")).toBe("--- a\n+++ b\n@@ -0,0 +1 @@\n+new\n");
  });

  it.skipIf(!hasPatch())("produces patches that `patch` applies exactly (random cases)", () => {
    const dir = mkdtempSync(join(tmpdir(), "tulyra-diff-"));
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const words = ["alpha", "beta", "gamma", "delta", "", "  indented", "end"];
    const gen = (n: number) => Array.from({ length: n }, () => words[Math.floor(rand() * words.length)]);
    for (let t = 0; t < 400; t++) {
      const base = gen(Math.floor(rand() * 40));
      const other = base.slice();
      for (let k = 0; k < 1 + Math.floor(rand() * 6); k++) {
        const pos = Math.floor(rand() * (other.length + 1));
        if (rand() < 0.5) other.splice(pos, 1);
        else other.splice(pos, 0, ...gen(1 + Math.floor(rand() * 3)));
      }
      const a = base.join("\n") + (rand() < 0.7 && base.length ? "\n" : "");
      const b = other.join("\n") + (rand() < 0.7 && other.length ? "\n" : "");
      const patchText = unifiedPatch(diffLines(a, b, exact), "a.txt", "b.txt");
      if (!patchText) {
        expect(a).toBe(b);
        continue;
      }
      writeFileSync(join(dir, "a.txt"), a);
      writeFileSync(join(dir, "p.diff"), patchText);
      try {
        execFileSync("patch", ["-s", "-o", join(dir, "out.txt"), join(dir, "a.txt"), join(dir, "p.diff")], { stdio: "pipe" });
      } catch (e) {
        throw new Error(`case ${t}: ${JSON.stringify(a)} → ${JSON.stringify(b)}\n${patchText}\n${String((e as { stderr?: Buffer }).stderr ?? e)}`);
      }
      expect(readFileSync(join(dir, "out.txt"), "utf8"), `case ${t}\n${patchText}`).toBe(b);
    }
  });

  it("handles very different large inputs quickly", () => {
    const a = Array.from({ length: 50_000 }, (_, i) => `left ${i}`).join("\n");
    const b = Array.from({ length: 50_000 }, (_, i) => `right ${i}`).join("\n");
    const t = performance.now();
    const d = diffLines(a, b, exact);
    expect(performance.now() - t).toBeLessThan(3000);
    expect([d.added, d.removed]).toEqual([50_000, 50_000]);
  });
});
