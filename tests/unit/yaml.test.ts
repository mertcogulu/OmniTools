import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatJson, parseJson } from "@/tools/dev/json-format";
import { formatYaml, jsonToYaml, parseYaml, validateYaml, YamlError, yamlToJson } from "@/tools/dev/yaml";

const ROOT = join(__dirname, "../..");
const json = (src: string) => JSON.parse(formatJson(yamlToJson(src).root, { indent: 2, sortKeys: false })) as unknown;
const O2 = { indent: 2, indentSequences: true } as const;

/** libyaml through the Ruby that ships with macOS, when it is there. */
const ruby = (() => {
  try {
    execFileSync("ruby", ["-e", "require 'yaml'"], { stdio: "ignore" });
    return (src: string) =>
      JSON.parse(
        execFileSync("ruby", ["-ryaml", "-rjson", "-e", "docs = YAML.parse_stream(STDIN.read).children.map(&:to_ruby); puts JSON.generate(docs.length == 1 ? docs[0] : docs)"], { input: src }).toString(),
      ) as unknown;
  } catch {
    return null;
  }
})();

const SAMPLES = [
  "a: 1\nb: [x, z]\nc:\n  d: true\n  e: ~\n",
  "- a\n- b: 1\n  c: 2\n- - x\n  - z\n-\n  nested: map\n",
  "key:\n- a\n- b\nother: |\n  line1\n  line2\nlast: end\n",
  "base: &b\n  x: 1\n  k: 2\nderived:\n  <<: *b\n  k: 3\nlist:\n  - *b\n",
  "s: 'it''s'\nd: \"tab\\tq\\\" \\u00e9 \\x41\"\nf: >\n  folded\n  text\n\n  para\n    more\n  back\n",
  "# top\nname: x # trailing\nlist:\n  # inside\n  - 1 # one\n  - 2\n",
  "plain: this is\n  multi line\n\n  with a break\nnum: 0x1F\nneg: -12\nflt: 1.5e3\n",
  "{a: 1, b: [1, 2, {c: d}], 'quoted key': \"v\", empty: }\n",
  "strip: |-\n  text\nkeep: |+\n  text\n\nclip: |\n  text\n\n\nnext: 1\n",
  "indicator: |2\n    two extra\n  base\n",
  "url: http://example.com:8080/path?q=1#frag\ntime: '12:30'\ncolon: a:b\nhash: a#b\n",
  "anchored: &a value\ncopy: *a\nflow: [*a, &b other, *b]\n",
  "? explicit key\n: explicit value\n? [flow, key]\n: v\n",
  "multi: \"line one\n  line two\n\n  line three\"\nsingle: 'a\n  b'\n",
  "empty_map: {}\nempty_seq: []\nnull_value:\ntilde: ~\nstr_null: 'null'\n",
  "unicode: Ğüşİöç 日本語 🎉\nkey with spaces: value with spaces\n",
  "%YAML 1.2\n---\ndoc: one\n...\n---\ndoc: two\n",
  "seq_of_seq:\n- [1, 2]\n- [3, 4]\nmap_in_seq:\n  - name: a\n    value: 1\n  - name: b\n    value: 2\n",
  "tagged: !!str 123\nint: !!int '42'\nfloat: !!float 1\n",
  "windows: line\r\nendings: yes please\r\n",
];

describe("YAML parser", () => {
  it("reads block and flow collections, scalars, anchors and merges", () => {
    expect(json(SAMPLES[0]!)).toEqual({ a: 1, b: ["x", "z"], c: { d: true, e: null } });
    expect(json(SAMPLES[1]!)).toEqual(["a", { b: 1, c: 2 }, ["x", "z"], { nested: "map" }]);
    expect(json(SAMPLES[2]!)).toEqual({ key: ["a", "b"], other: "line1\nline2\n", last: "end" });
    expect(json(SAMPLES[3]!)).toEqual({ base: { x: 1, k: 2 }, derived: { x: 1, k: 3 }, list: [{ x: 1, k: 2 }] });
    expect(json(SAMPLES[4]!)).toEqual({ s: "it's", d: 'tab\tq" é A', f: "folded text\npara\n  more\nback\n" });
    expect(json(SAMPLES[6]!)).toEqual({ plain: "this is multi line\nwith a break", num: 31, neg: -12, flt: 1.5e3 });
    expect(json(SAMPLES[8]!)).toEqual({ strip: "text", keep: "text\n\n", clip: "text\n", next: 1 });
    expect(json(SAMPLES[9]!)).toEqual({ indicator: "  two extra\nbase\n" });
    expect(json(SAMPLES[13]!)).toEqual({ multi: "line one line two\nline three", single: "a b" });
    expect(json(SAMPLES[16]!)).toEqual([{ doc: "one" }, { doc: "two" }]);
    expect(json(SAMPLES[18]!)).toEqual({ tagged: "123", int: 42, float: 1 });
  });

  it("keeps big integers exact and resolves the YAML 1.2 core schema", () => {
    expect(formatJson(yamlToJson("big: 123456789012345678901234567890\nhex: 0xFF\noct: 0o17\nlead: 007\nf: .5\nplus: +3").root, { indent: 2, sortKeys: false })).toBe(
      '{\n  "big": 123456789012345678901234567890,\n  "hex": 255,\n  "oct": 15,\n  "lead": 7,\n  "f": 0.5,\n  "plus": 3\n}',
    );
    const r = yamlToJson("country: NO\nmode: 0755\nflag: on\nratio: 1:30\nx: .nan\n");
    expect(r.warnings.map((w) => `${w.kind}:${w.text}`)).toEqual(["yaml11_bool:NO", "yaml11_number:0755", "yaml11_bool:on", "yaml11_number:1:30", "special_float:.nan"]);
    expect(JSON.parse(formatJson(r.root, { indent: 2, sortKeys: false }))).toEqual({ country: "NO", mode: 755, flag: "on", ratio: "1:30", x: null });
  });

  it("reports errors with their line and column", () => {
    const cases: [string, string, number, number][] = [
      ["a: 1\n\tb: 2", "tab_indent", 2, 1],
      ["a: 'x", "unclosed_quote", 1, 4],
      ["a: [1, 2", "unclosed_flow", 1, 4],
      ['a: "\\q"', "bad_escape", 1, 5],
      ["a: 1\na: 2", "duplicate_key", 2, 1],
      ["a: *nope", "undefined_alias", 1, 4],
      ["a: b: c", "colon_not_allowed", 1, 5],
      ["a:\n  - x\n y: 2", "bad_indent", 3, 2],
      ["- a\nb: 1", "unexpected", 2, 1],
      ["a: |x\n  t", "bad_block_scalar", 1, 5],
      ["<<: 5", "bad_merge", 1, 5],
      ["just a key\nother: 1", "colon_not_allowed", 2, 6],
      ["k: v\nnot a pair\n", "expected_colon", 2, 11],
    ];
    for (const [src, reason, line, column] of cases) {
      try {
        yamlToJson(src);
        throw new Error(`no error for ${src}`);
      } catch (e) {
        expect(e).toBeInstanceOf(YamlError);
        expect(e).toMatchObject({ reason, line, column });
      }
    }
    expect(() => yamlToJson(`a: &a [${"x,".repeat(99)}x]\nb: &b [${"*a,".repeat(99)}*a]\nc: &c [${"*b,".repeat(99)}*b]\nd: [${"*c,".repeat(99)}*c]`)).toThrow(/alias_limit/);
    expect(() => yamlToJson("[".repeat(1000))).toThrow(/too_deep/);
  });

  it("counts what a document holds", () => {
    expect(validateYaml("# c\na: &x 1\nb: [*x, 2]\n---\n- q\n").stats).toEqual({ documents: 2, mappings: 1, sequences: 2, scalars: 5, anchors: 1, aliases: 1, comments: 1, depth: 3 });
    expect(parseYaml("")).toEqual([]);
  });
});

describe("YAML formatter", () => {
  it("re-indents and keeps comments, anchors, tags and block scalars", () => {
    const src = "# Config\nserver:\n    host: example.com   # where\n    ports:\n    - 80\n    - 443\n    tls: &tls {cert: a.pem,  key: b.pem}\nbackup:\n    <<: *tls\n    note: |\n        first\n          indented\n    tag: !!str 08\n";
    expect(formatYaml(src, O2)).toBe(
      "# Config\nserver:\n  host: example.com # where\n  ports:\n    - 80\n    - 443\n  tls: &tls { cert: a.pem, key: b.pem }\nbackup:\n  <<: *tls\n  note: |\n    first\n      indented\n  tag: !!str 08\n",
    );
    expect(formatYaml(src, { indent: 4, indentSequences: false })).toContain("    ports:\n    - 80\n    - 443\n");
  });

  it.each(SAMPLES.map((s, i) => [i, s] as const))("sample %i keeps its data and is stable", (_, src) => {
    const out = formatYaml(src, O2);
    expect(json(out)).toEqual(json(src));
    expect(formatYaml(out, O2)).toBe(out);
    const four = formatYaml(src, { indent: 4, indentSequences: false });
    expect(json(four)).toEqual(json(src));
  });
});

describe("JSON to YAML", () => {
  it("quotes only strings that would read as something else", () => {
    const { root } = parseJson('{"name":"Ada","on":"yes","n":"123","no":"null","date":"2024-01-01","multi":"a\\nb\\n","colon":"a: b","list":[1,true,null,"#x"],"empty":{},"big":123456789012345678901234567890,"k: x":""}');
    expect(jsonToYaml(root, O2).text).toBe(
      "name: Ada\n'on': 'yes'\n'n': '123'\n'no': 'null'\ndate: 2024-01-01\nmulti: |\n  a\n  b\ncolon: 'a: b'\nlist:\n  - 1\n  - true\n  - null\n  - '#x'\nempty: {}\nbig: 123456789012345678901234567890\n'k: x': ''\n",
    );
    expect(jsonToYaml(parseJson('[{"a":1,"b":[2,3]},[]]').root, { indent: 4, indentSequences: false }).text).toBe("- a: 1\n  b:\n  - 2\n  - 3\n- []\n");
    expect(jsonToYaml(parseJson('{"a":1,"a":2}').root, O2)).toEqual({ text: "a: 2\n", warnings: [{ kind: "duplicate_json_key", line: 0, text: "a" }] });
  });

  it("round-trips through our own parser", () => {
    for (const file of ["package.json", "tsconfig.json", "messages/tr.json"]) {
      const text = readFileSync(join(ROOT, file), "utf8");
      const yaml = jsonToYaml(parseJson(text).root, O2).text;
      expect(json(yaml)).toEqual(JSON.parse(text));
    }
  });
});

describe.skipIf(!ruby)("agreement with libyaml (Ruby)", () => {
  const corpus: [string, string][] = SAMPLES.filter((s) => !/yes please|0x1F|0o|1\.5e3|!!float|%YAML|\? \[flow/.test(s)).map((s, i) => [`sample ${i}`, s]);
  const dirs = [join(ROOT, ".github/workflows")];
  for (const d of dirs) if (existsSync(d)) for (const f of readdirSync(d)) if (/\.ya?ml$/.test(f)) corpus.push([f, readFileSync(join(d, f), "utf8")]);
  for (const f of ["node_modules/fast-json-stable-stringify/.travis.yml", "node_modules/json-schema-traverse/.eslintrc.yml", "node_modules/reusify/.github/dependabot.yml", "node_modules/call-bind/.github/FUNDING.yml"]) {
    if (existsSync(join(ROOT, f))) corpus.push([f, readFileSync(join(ROOT, f), "utf8")]);
  }

  it.each(corpus)("%s reads the same", (_, file) => {
    // GitHub workflows use the key "on", which YAML 1.1 reads as true.
    const src = file.replace(/^on:/m, "'on':");
    expect(json(src)).toEqual(ruby!(src));
    expect(ruby!(formatYaml(src, O2))).toEqual(ruby!(src));
  });

  it("JSON written as YAML reads back the same in YAML 1.1 readers too", () => {
    const text = '{"on":"yes","n":"0755","t":"12:30","f":"1e5","u":"1_000","y":"y","nul":"~","s":" lead","e":"","q":"\'","dq":"\\"","nl":"a\\nb","ctl":"\\u0001","emoji":"🎉","k":[{"x":[]}]}';
    expect(ruby!(jsonToYaml(parseJson(text).root, O2).text)).toEqual(JSON.parse(text));
  });
});
