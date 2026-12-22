import { describe, expect, it } from "vitest";
import { checkCss, CssSyntaxError, cssStats, formatCss, minifyCss } from "@/tools/dev/css";

const SRC = `/*! License: MIT */
@import url("theme.css") screen;
:root{--gap:  8px ;--font:"Inter" , sans-serif}
/* buttons */
a:hover , .btn > span+i{color:red!important;margin:0 auto;background:url(data:image/png;base64,AAA//B=) no-repeat}
@media (min-width:600px) and (max-width : 900px){.a{width:calc(100% - 2 * var(--gap))}.b{}}
.n{&:hover{color:blue}content:"a;b{c}"}`;

describe("CSS formatter", () => {
  it("indents rules, at-rules, nested rules and declarations", () => {
    expect(formatCss(SRC, { indent: 2, selectorPerLine: true })).toBe(`/*! License: MIT */
@import url("theme.css") screen;

:root {
  --gap: 8px;
  --font: "Inter" , sans-serif;
}

/* buttons */
a:hover,
.btn > span+i {
  color: red !important;
  margin: 0 auto;
  background: url(data:image/png;base64,AAA//B=) no-repeat;
}

@media (min-width: 600px) and (max-width: 900px) {
  .a {
    width: calc(100% - 2 * var(--gap));
  }
  .b {}
}

.n {
  &:hover {
    color: blue;
  }
  content: "a;b{c}";
}
`);
  });

  it("supports tabs, four spaces and selectors on one line", () => {
    expect(formatCss("a,b{x:1}", { indent: "tab", selectorPerLine: false })).toBe("a, b {\n\tx: 1;\n}\n");
    expect(formatCss("a{x:1}", { indent: 4, selectorPerLine: true })).toBe("a {\n    x: 1;\n}\n");
    expect(formatCss("", { indent: 2, selectorPerLine: true })).toBe("");
  });
});

describe("CSS minifier", () => {
  it("removes whitespace and comments safely", () => {
    expect(minifyCss(SRC, { keepLicense: true, removeEmpty: true })).toBe(
      `/*! License: MIT */\n@import url("theme.css") screen;:root{--gap:8px;--font:"Inter" , sans-serif}a:hover,.btn>span+i{color:red!important;margin:0 auto;background:url(data:image/png;base64,AAA//B=) no-repeat}@media (min-width:600px) and (max-width:900px){.a{width:calc(100% - 2 * var(--gap))}}.n{&:hover{color:blue}content:"a;b{c}"}`,
    );
    const plain = minifyCss(SRC, { keepLicense: false, removeEmpty: false });
    expect(plain.startsWith("@import")).toBe(true);
    expect(plain).toContain(".b{}");
  });

  it("keeps spaces that matter", () => {
    expect(minifyCss("a  b  :not( .x , .y ) { margin : 1px  2px ; font: 12px / 1.5 'A B' }", { keepLicense: false, removeEmpty: true })).toBe("a b :not(.x,.y){margin:1px 2px;font:12px / 1.5 'A B'}");
    expect(minifyCss("li:nth-child( 2n + 1 ) ~ li{x:y}", { keepLicense: false, removeEmpty: true })).toBe("li:nth-child(2n+1)~li{x:y}");
  });
});

describe("CSS checks", () => {
  it("reports syntax errors with a line", () => {
    const err = (s: string) => {
      const e = checkCss(s);
      return e ? [e.reason, e.line] : null;
    };
    expect(err("a{x:1}")).toBeNull();
    expect(err("a{x:1}\n}")).toEqual(["unexpected_brace", 2]);
    expect(err("a{\nb{x:1}")).toEqual(["unclosed_block", 1]);
    expect(err("a{x:1}\n/* open")).toEqual(["unclosed_comment", 2]);
    expect(err('a{content:"x\n}')).toEqual(["unclosed_string", 1]);
    expect(() => formatCss("}", { indent: 2, selectorPerLine: true })).toThrow(CssSyntaxError);
  });

  it("counts rules and declarations", () => {
    expect(cssStats(SRC)).toEqual({ rules: 7, declarations: 9 });
  });
});
