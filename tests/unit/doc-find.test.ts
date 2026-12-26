import { describe, expect, it } from "vitest";
import { findInBlocks, locate } from "@/tools/office/doc-find";

const loose = { matchCase: false, wholeWord: false };

describe("find in documents", () => {
  it("finds matches block by block, with or without case and whole-word matching", () => {
    const blocks = ["The cat sat.", "Concatenate CAT", "", "cat-like (cat)"];
    expect(findInBlocks(blocks, "cat", loose)).toEqual([
      { block: 0, start: 4, end: 7 },
      { block: 1, start: 3, end: 6 },
      { block: 1, start: 12, end: 15 },
      { block: 3, start: 0, end: 3 },
      { block: 3, start: 10, end: 13 },
    ]);
    expect(findInBlocks(blocks, "cat", { matchCase: true, wholeWord: false })).toHaveLength(4);
    expect(findInBlocks(blocks, "cat", { matchCase: false, wholeWord: true }).map((m) => `${m.block}:${m.start}`)).toEqual(["0:4", "1:12", "3:0", "3:10"]);
    // Letters of any script count as word characters; special characters are plain text.
    expect(findInBlocks(["şeker şekerli", "a+b (a+b)"], "şeker", { matchCase: false, wholeWord: true })).toEqual([{ block: 0, start: 0, end: 5 }]);
    expect(findInBlocks(["a+b (a+b)"], "(a+b)", loose)).toEqual([{ block: 0, start: 4, end: 9 }]);
    expect(findInBlocks(["aaaa"], "aa", loose).map((m) => m.start)).toEqual([0, 2]);
    expect(findInBlocks(blocks, "", loose)).toEqual([]);
    // A no-break space is found as a space.
    expect(findInBlocks(["a\u00a0cat"], "a cat", loose)).toEqual([{ block: 0, start: 0, end: 5 }]);
  });

  it("maps offsets in a block to its text nodes, keeping matches inside the nodes they touch", () => {
    // "he" + "llo" + " world"
    const lengths = [2, 3, 6];
    expect(locate(lengths, 0, false)).toEqual({ node: 0, offset: 0 });
    expect(locate(lengths, 2, false)).toEqual({ node: 1, offset: 0 });
    expect(locate(lengths, 2, true)).toEqual({ node: 0, offset: 2 });
    expect(locate(lengths, 5, true)).toEqual({ node: 1, offset: 3 });
    expect(locate(lengths, 7, false)).toEqual({ node: 2, offset: 2 });
    expect(locate(lengths, 11, true)).toEqual({ node: 2, offset: 6 });
    expect(locate([0, 3], 0, false)).toEqual({ node: 1, offset: 0 });
  });
});
