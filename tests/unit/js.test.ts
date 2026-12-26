import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { formatJs, jsStats, JsSyntaxError, minifyJs, tokenize } from "@/tools/dev/js";

const nodeRequire = createRequire(import.meta.url);
const kinds = (src: string) => tokenize(src).map((t) => `${t.type}:${t.text}`);
const code = (src: string) => tokenize(src).filter((t) => t.type !== "comment").map((t) => t.text);
/** Runs a script that leaves its answer in `result`. */
const run = (src: string) => {
  const ctx: { result?: unknown } = {};
  vm.runInNewContext(src, ctx);
  return JSON.stringify(ctx.result);
};

describe("JavaScript tokenizer", () => {
  it("tells regular expressions from division", () => {
    expect(kinds("a = b / c / d")).toEqual(["word:a", "punct:=", "word:b", "punct:/", "word:c", "punct:/", "word:d"]);
    expect(kinds("x = /[/]+/g.test(s)")[2]).toBe("regex:/[/]+/g");
    expect(kinds("return /a\\/b/i")[1]).toBe("regex:/a\\/b/i");
    expect(kinds("if (x) /re/.exec(y)")[4]).toBe("regex:/re/");
    expect(kinds("f(x) / 2")[4]).toBe("punct:/");
    expect(kinds("a[0] / 2")[4]).toBe("punct:/");
    expect(kinds("i++ / 2")[2]).toBe("punct:/");
    expect(kinds("x /= 2")[1]).toBe("punct:/=");
  });

  it("reads templates with nested expressions, numbers and private names", () => {
    expect(kinds("`a${b + `c${d}`}e`")).toEqual(["template:`a${", "word:b", "punct:+", "template:`c${", "word:d", "template:}`", "template:}e`"]);
    expect(kinds("`x${ {a:1}.a }`")).toEqual(["template:`x${", "punct:{", "word:a", "punct::", "number:1", "punct:}", "punct:.", "word:a", "template:}`"]);
    expect(code("1..toString() + 0x1F + 1e-7 + .5 + 10n + 1_000")).toEqual(["1.", ".", "toString", "(", ")", "+", "0x1F", "+", "1e-7", "+", ".5", "+", "10n", "+", "1_000"]);
    expect(kinds("this.#count++")).toEqual(["word:this", "punct:.", "private:#count", "punct:++"]);
    expect(code("a?.b ?? c ? .5 : d")).toEqual(["a", "?.", "b", "??", "c", "?", ".5", ":", "d"]);
  });

  it("marks line breaks and reports unclosed constructs with their line", () => {
    const t = tokenize("a\n/* x\n */ b // c\n\nd");
    expect(t.map((x) => [x.text.slice(0, 2), x.nl, x.blank])).toEqual([
      ["a", false, false],
      ["/*", true, false],
      ["b", true, false],
      ["//", false, false],
      ["d", true, true],
    ]);
    expect(() => tokenize("a = 'b\nc'")).toThrow(JsSyntaxError);
    for (const [src, reason, line] of [
      ["x\n/* never", "unclosed_comment", 2],
      ["`a ${b}", "unclosed_template", 1],
      ["a = /abc\n", "unclosed_regex", 1],
      ['x = "abc', "unclosed_string", 1],
      ["a # b", "unexpected_char", 1],
    ] as const) {
      try {
        tokenize(src);
        throw new Error("no error");
      } catch (e) {
        expect(e).toMatchObject({ reason, line });
      }
    }
  });
});

describe("JavaScript minifier", () => {
  it("removes comments and whitespace but keeps what separates tokens", () => {
    expect(minifyJs("// hello\nconst  a = 1 ;  /* x */ let b = a + +c - -d;", { keepLicense: false })).toBe("const a=1;let b=a+ +c- -d;");
    expect(minifyJs("x = a / /re/.source; y = 1 .toString(); z = typeof `t`", { keepLicense: false })).toBe("x=a/ /re/.source;y=1 .toString();z=typeof`t`");
    expect(minifyJs("/*! (c) Me */\nvar a = 1; /* plain */", { keepLicense: true })).toBe("/*! (c) Me */\nvar a=1;");
    expect(minifyJs("/*! (c) Me */\nvar a = 1;", { keepLicense: false })).toBe("var a=1;");
    expect(minifyJs("#!/usr/bin/env node\nrun ( )", { keepLicense: false })).toBe("#!/usr/bin/env node\nrun()");
  });

  it("keeps line breaks that automatic semicolon insertion depends on", () => {
    const cases = [
      "let a = 1\nlet b = a\n++b\nresult = [a, b]",
      "function f() { return\n42 }\nresult = f()",
      "let x = 1\n;[x] = [2]\nresult = x",
      "let s = 'a'\n// note\n;(function () { s += 'b' })()\nresult = s",
      "let i = 0\nlet j = i\n--i\nresult = [i, j]",
      "const o = { a: 1 }\nconst k = 'a'\nresult = o[k]",
      "let n = 5\nn\n++\nn\nresult = n",
    ];
    for (const src of cases) {
      const min = minifyJs(src, { keepLicense: false });
      expect(run(min)).toBe(run(src));
      expect(min.length).toBeLessThan(src.length);
    }
    expect(minifyJs("a = {\n  b: 1,\n  c: 2\n}\nfoo(a)", { keepLicense: false })).toBe("a={b:1,c:2}\nfoo(a)");
  });
});

describe("JavaScript formatter", () => {
  it("indents blocks, spaces operators and keeps statements apart", () => {
    const out = formatJs("function f(a,b){if(a>b){return a-b}else{return -a}}const o={x:1,y:[1,2,3]};for(let i=0;i<3;i++){o.x+=i}switch(o.x){case 1:f(1,2);break;default:f(2,1)}", { indent: 2 });
    expect(out).toBe(
      [
        "function f(a, b) {",
        "  if (a > b) {",
        "    return a - b",
        "  } else {",
        "    return -a",
        "  }",
        "}",
        "const o = {",
        "  x: 1,",
        "  y: [1, 2, 3]",
        "};",
        "for (let i = 0; i < 3; i++) {",
        "  o.x += i",
        "}",
        "switch (o.x) {",
        "  case 1:",
        "    f(1, 2);",
        "    break;",
        "  default:",
        "    f(2, 1)",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("keeps comments, templates, arrows, ternaries and statement breaks of code without semicolons", () => {
    const src = "// top\nconst t = `a ${x + 1} b`\nconst g = (a) => a ? b : c /* why */\nlet n = 1\n\n++n";
    const out = formatJs(src, { indent: 4 });
    expect(out).toBe(["// top", "const t = `a ${x + 1} b`", "const g = (a) => a ? b : c /* why */", "let n = 1", "", "++n", ""].join("\n"));
    expect(formatJs("x\t=\t{}", { indent: "tab" })).toBe("x = {}\n");
  });
});

describe("real libraries", () => {
  const files = ["node_modules/react/cjs/react.development.js", "node_modules/scheduler/cjs/scheduler.development.js", "node_modules/fflate/lib/index.cjs", "node_modules/react-dom/cjs/react-dom.development.js"].map((f) => join(__dirname, "../..", f)).filter((f) => existsSync(f));

  it.each(files)("%s: same tokens, still compiles and runs after minifying and formatting", (file) => {
    const src = readFileSync(file, "utf8");
    const want = code(src);
    const exportsOf = (js: string) => {
      const mod = { exports: {} as Record<string, unknown> };
      const fn = new vm.Script(`(function (module, exports, require, process) {${js}\n})`).runInThisContext() as (m: typeof mod, e: unknown, r: (id: string) => unknown, p: unknown) => void;
      fn(mod, mod.exports, (id) => (id === "react" || id.startsWith(".") ? {} : nodeRequire(id)), { env: { NODE_ENV: "development" } });
      return Object.keys(mod.exports).sort();
    };
    const keys = exportsOf(src);
    const min = minifyJs(src, { keepLicense: true });
    expect(code(min)).toEqual(want);
    expect(min.length).toBeLessThan(src.length * 0.75);
    expect(exportsOf(min)).toEqual(keys);
    const pretty = formatJs(src, { indent: 2 });
    expect(code(pretty)).toEqual(want);
    expect(exportsOf(pretty)).toEqual(keys);
    // Formatting is stable.
    expect(formatJs(pretty, { indent: 2 })).toBe(pretty);
  });

  it("counts tokens, comments and lines", () => {
    expect(jsStats("// a\nlet x = 1\n")).toEqual({ tokens: 4, comments: 1, lines: 3 });
  });
});
