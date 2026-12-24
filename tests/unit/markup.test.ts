import { describe, expect, it } from "vitest";
import { formatHtml, formatSql, htmlStats, HtmlSyntaxError, minifyHtml, renderInline, renderMarkdown, safeUrl } from "@/tools/dev/markup";

const md = (s: string) => renderMarkdown(s, { remoteImages: "keep" }).html;

describe("HTML formatter", () => {
  it("indents blocks and keeps inline content on one line", () => {
    const src = `<!DOCTYPE html><html><head><title>Hi</title><meta charset="utf-8"></head><body><div class="a"  id='b'><p>Hello <b>big</b>   world</p><ul><li>One<li>Two</ul></div><pre>  keep
   this </pre><script>if (a<b) { x() }</script></body></html>`;
    expect(formatHtml(src, { indent: 2, lineWidth: 80 })).toBe(`<!DOCTYPE html>
<html>
  <head>
    <title>Hi</title>
    <meta charset="utf-8">
  </head>
  <body>
    <div class="a" id='b'>
      <p>Hello <b>big</b> world</p>
      <ul>
        <li>One
        <li>Two
      </ul>
    </div>
    <pre>  keep
   this </pre>
    <script>if (a<b) { x() }</script>
  </body>
</html>
`);
  });
  it("breaks long inline content and reports errors", () => {
    const out = formatHtml(`<p>${"word ".repeat(30)}</p>`, { indent: 4, lineWidth: 40 });
    expect(out.split("\n")[0]).toBe("<p>");
    expect(out.split("\n")[1]!.startsWith("    word")).toBe(true);
    expect(() => formatHtml("<div><!-- open", { indent: 2, lineWidth: 80 })).toThrow(HtmlSyntaxError);
    expect(() => formatHtml('<div class="a', { indent: 2, lineWidth: 80 })).toThrow(HtmlSyntaxError);
    expect(htmlStats("<div><p>a</p><!-- c --><br></div>")).toEqual({ elements: 3, comments: 1 });
  });
});

describe("HTML minifier", () => {
  it("removes comments and collapses whitespace safely", () => {
    const src = `<div>
  <!-- note -->
  <!--[if IE]><p>old</p><![endif]-->
  <p>Hello   <b>big</b>
     world</p>
  <pre> a  b </pre>
  <style> .a { color : red ; } </style>
</div>`;
    expect(minifyHtml(src, { removeComments: true, minifyStyles: true })).toBe("<div><!--[if IE]><p>old</p><![endif]--><p>Hello <b>big</b> world</p><pre> a  b </pre><style>.a{color:red}</style></div>");
    expect(minifyHtml("<p>a</p> <!-- x --> <p>b</p>", { removeComments: false, minifyStyles: false })).toBe("<p>a</p><!-- x --><p>b</p>");
    expect(minifyHtml("<span>a</span> <span>b</span>", { removeComments: true, minifyStyles: false })).toBe("<span>a</span> <span>b</span>");
  });
});

describe("SQL formatter", () => {
  it("puts clauses on their own lines", () => {
    const sql = "select a, count(*) as n, coalesce(b,'x, y') from t left join u on t.id=u.id where a between 1 and 5 and b in (1,2) or c is not null group by a order by n desc limit 10;";
    expect(formatSql(sql, { indent: 2, keywordCase: "upper" })).toBe(`SELECT
  a,
  count(*) AS n,
  coalesce(b, 'x, y')
FROM
  t
  LEFT JOIN u ON t.id = u.id
WHERE
  a BETWEEN 1 AND 5
  AND b IN (1, 2)
  OR c IS NOT NULL
GROUP BY
  a
ORDER BY
  n DESC
LIMIT
  10;
`);
  });
  it("indents subqueries, keeps comments and strings", () => {
    const out = formatSql("SELECT * FROM (select id from x where y = 'it''s') s -- note\nWHERE s.id::int > 2", { indent: 4, keywordCase: "lower" });
    expect(out).toBe(`select
    *
from
    (
        select
            id
        from
            x
        where
            y = 'it''s'
    ) s -- note
where
    s.id::int > 2
`);
    expect(formatSql("update t set a = 1, b = 2 where id = 3", { indent: 2, keywordCase: "preserve" })).toBe("update\n  t\nset\n  a = 1,\n  b = 2\nwhere\n  id = 3\n");
    expect(formatSql("insert into t (a, b) values (1, 'x'), (2, 'y')", { indent: 2, keywordCase: "upper" })).toBe("INSERT INTO\n  t (a, b)\nVALUES\n  (1, 'x'),\n  (2, 'y')\n");
  });
});

describe("Markdown", () => {
  it("renders blocks", () => {
    expect(md("# Title\n\nSome *em* and **strong** and `co*de`.\n\n---\n\n> quote\n> more")).toBe('<h1 id="title">Title</h1>\n<p>Some <em>em</em> and <strong>strong</strong> and <code>co*de</code>.</p>\n<hr>\n<blockquote>\n<p>quote\nmore</p>\n</blockquote>\n');
    expect(md("- one\n- two\n  - nested\n\n1. a\n2. b")).toBe("<ul>\n<li>one</li>\n<li>two\n<ul>\n<li>nested</li>\n</ul></li>\n</ul>\n<ol>\n<li>a</li>\n<li>b</li>\n</ol>\n");
    expect(md("3. x\n4. y")).toContain('<ol start="3">');
    expect(md("- [x] done\n- [ ] todo")).toBe('<ul class="contains-task-list">\n<li class="task-list-item"><input type="checkbox" disabled checked aria-label="Done"> done</li>\n<li class="task-list-item"><input type="checkbox" disabled aria-label="Not done"> todo</li>\n</ul>\n');
    expect(md("```js\nlet a = 1 < 2;\n```")).toBe('<pre><code class="language-js">let a = 1 &lt; 2;\n</code></pre>\n');
    expect(md("| A | B |\n|:--|--:|\n| 1 | 2 \\| 3 |")).toBe('<table>\n<thead>\n<tr><th style="text-align:left">A</th><th style="text-align:right">B</th></tr>\n</thead>\n<tbody>\n<tr><td style="text-align:left">1</td><td style="text-align:right">2 | 3</td></tr>\n</tbody>\n</table>\n');
    expect(md("Title\n===\nSub\n---")).toBe('<h1 id="title">Title</h1>\n<h2 id="sub">Sub</h2>\n');
    expect(md("- a\n\n- b")).toBe("<ul>\n<li><p>a</p></li>\n<li><p>b</p></li>\n</ul>\n");
  });
  it("renders inline elements safely", () => {
    const o = { remoteImages: "link" as const };
    expect(renderInline("<script>alert(1)</script>", o)).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(renderInline('[x](javascript:alert(1)) [y](https://e.com "T")', o)).toBe('x <a href="https://e.com" title="T">y</a>');
    expect(renderInline("![cat](https://e.com/c.png)", o)).toBe('<a href="https://e.com/c.png" class="md-image-link">🖼 cat</a>');
    expect(renderInline("![dot](data:image/png;base64,AAAA)", o)).toBe('<img src="data:image/png;base64,AAAA" alt="dot">');
    expect(renderInline("snake_case_name and ~~old~~ and \\*lit\\*", o)).toBe("snake_case_name and <del>old</del> and *lit*");
    expect(renderInline("see https://example.com/a. or <me@example.com>", o)).toBe('see <a href="https://example.com/a">https://example.com/a</a>. or <a href="mailto:me@example.com">me@example.com</a>');
    expect(renderInline("line  \nbreak", o)).toBe("line<br>\nbreak");
    expect(safeUrl("vbscript:x")).toBeNull();
    expect(renderInline("[a](<java\tscript:alert(1)>)", o)).toBe("a");
    expect(renderInline("[a](<java\nscript:alert(1)>)", o)).toBe("a");
    expect(renderInline("[a](\u0001javascript:alert(1))", o)).toBe("a");
    expect(safeUrl(" JAVASCRIPT:x")).toBeNull();
    expect(safeUrl("a/b:c")).toBe("a/b:c");
    expect(safeUrl("docs/a.md")).toBe("docs/a.md");
  });
  it("never emits markup from the input", () => {
    const attacks = ['<img src=x onerror="alert(1)">', '[a](javascript:alert(1))', '[a](JaVaScRiPt:alert(1))', '![x" onerror="alert(1)](data:image/png;base64,AA)', '[x](https://e.com "a\" onclick=\"alert(1)")', "```\"><script>\nalert(1)\n```", '# <svg onload=alert(1)>', '| <b onmouseover=x> |\n|---|\n| <i> |', "<!-- --><script>x</script>"];
    for (const a of attacks) {
      const out = renderMarkdown(a, { remoteImages: "keep" }).html;
      expect(out).not.toMatch(/<(?:script|svg|img src=x|b |i>)/i);
      expect(out).not.toMatch(/\son\w+="/i);
      expect(out).not.toMatch(/href="javascript:/i);
    }
  });
  it("gives headings unique ids", () => {
    const r = renderMarkdown("# Intro\n## Intro\n## Çay & kahve", { remoteImages: "link" });
    expect(r.headings.map((h) => h.id)).toEqual(["intro", "intro-1", "çay-kahve"]);
  });
});
