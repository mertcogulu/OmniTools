import { describe, expect, it } from "vitest";
import { comparisonHtml, compareDocx, inlineChanges } from "@/tools/office/docx-compare";
import { readDocx } from "@/tools/office/docx";
import { textToDocx } from "@/tools/office/write-docx";

const doc = (text: string) => readDocx(textToDocx(text, { font: "Calibri", size: 11, paragraphs: "lines" }));
const EXACT = { ignoreCase: false, whitespace: "exact" as const };

describe("DOCX comparison", () => {
  it("merges word changes into one sequence, even when equal runs group differently", () => {
    expect(inlineChanges("A B", "A X B")).toEqual([
      { kind: "equal", text: "A " },
      { kind: "insert", text: "X " },
      { kind: "equal", text: "B" },
    ]);
    expect(inlineChanges("The cat sat.", "The dog sat down.")).toEqual([
      { kind: "equal", text: "The " },
      { kind: "delete", text: "cat" },
      { kind: "insert", text: "dog" },
      { kind: "equal", text: " sat" },
      { kind: "insert", text: " down" },
      { kind: "equal", text: "." },
    ]);
  });

  it("finds added, removed, changed and unchanged paragraphs", () => {
    const a = doc("Title\nFirst paragraph stays.\nPrice is 10 euros.\nThis line goes.\n\nEnd");
    const b = doc("Title\nFirst paragraph stays.\nPrice is 12 euros.\nA new line <here>.\nEnd");
    const c = compareDocx(a, b, EXACT);
    expect({ added: c.added, removed: c.removed, changed: c.changed, unchanged: c.unchanged }).toEqual({ added: 0, removed: 0, changed: 2, unchanged: 3 });
    const html = comparisonHtml(c, { title: "Comparison", summary: "2 changed", original: "a.docx", revised: "b.docx" }, false);
    expect(html).toContain('<p class="row">Price is <del>10</del><ins>12</ins> euros.</p>');
    expect(html).toContain("&lt;here&gt;");
    expect(html).not.toContain("<p>Title</p>");
    expect(comparisonHtml(c, { title: "C", summary: "", original: "", revised: "" }, true)).toContain("<p>Title</p>");
  });

  it("can ignore case and spacing", () => {
    const a = doc("Hello  World");
    const b = doc("hello world");
    expect(compareDocx(a, b, EXACT).changed).toBe(1);
    expect(compareDocx(a, b, { ignoreCase: true, whitespace: "all" }).changed).toBe(0);
  });

  it("reports pure insertions and deletions", () => {
    const c = compareDocx(doc("one\ntwo"), doc("one\ntwo\nthree\nfour"), EXACT);
    expect(c.added).toBe(2);
    expect(compareDocx(doc("one\ntwo\nthree"), doc("one"), EXACT).removed).toBe(2);
  });
});
