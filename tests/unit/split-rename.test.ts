import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, findPattern, renameAll, renameCsv, safeName, sortFiles, splitName, type RenameFile, type RenameRules } from "@/tools/archive/bulk-rename";
import { joinCommands, parseChunkName, partName, planJoin, planSplit, shellQuote } from "@/tools/archive/split-join";

describe("planSplit", () => {
  it("splits by size and by count, covering every byte once", () => {
    const plan = planSplit(10_000, { by: "size", bytes: 4096 });
    expect(plan.ok && plan.parts.map((p) => [p.start, p.end])).toEqual([
      [0, 4096],
      [4096, 8192],
      [8192, 10_000],
    ]);
    const byCount = planSplit(10_001, { by: "count", count: 3 });
    expect(byCount.ok && byCount.parts.map((p) => p.end - p.start)).toEqual([3334, 3334, 3333]);
  });

  it("refuses plans that make no sense", () => {
    expect(planSplit(10_000, { by: "size", bytes: 100 })).toEqual({ ok: false, reason: "too_small" });
    expect(planSplit(10_000, { by: "size", bytes: 20_000 })).toEqual({ ok: false, reason: "one_part" });
    expect(planSplit(10_000, { by: "count", count: 1 })).toEqual({ ok: false, reason: "one_part" });
    expect(planSplit(10 ** 9, { by: "count", count: 5000 })).toEqual({ ok: false, reason: "too_many" });
    expect(planSplit(10 ** 9, { by: "size", bytes: 1024 })).toEqual({ ok: false, reason: "too_many" });
    expect(planSplit(3000, { by: "count", count: 5 })).toEqual({ ok: false, reason: "too_small" });
  });

  it("names parts so they sort and join with standard commands", () => {
    expect(partName("movie.mp4", 0, 12)).toBe("movie.mp4.001");
    expect(partName("movie.mp4", 999, 1000)).toBe("movie.mp4.1000");
    expect(partName("a", 9, 1000)).toBe("a.0010");
    expect(joinCommands("my movie.mp4", 3)).toEqual({ windows: 'copy /b "my movie.mp4.*" "my movie.mp4"', unix: "cat './my movie.mp4'.??? > './my movie.mp4'" });
    expect(joinCommands("big.iso", 1000).unix).toBe("cat './big.iso'.???? > './big.iso'");
  });

  it("quotes hostile file names so a shell can't run them", () => {
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    const evil = joinCommands("$(rm -rf ~)`id`.bin", 2);
    expect(evil.unix).toBe("cat './$(rm -rf ~)`id`.bin'.??? > './$(rm -rf ~)`id`.bin'");
    expect(evil.windows).toBe('copy /b "$(rm -rf ~)`id`.bin.*" "$(rm -rf ~)`id`.bin"');
    expect(joinCommands("-n.bin", 2).unix).toBe("cat './-n.bin'.??? > './-n.bin'");
    expect(joinCommands("it's.bin", 2).unix).toBe("cat './it'\\''s.bin'.??? > './it'\\''s.bin'");
    // cmd.exe expands %VAR% and !VAR! even inside quotes: no Windows command then.
    expect(joinCommands("100%sure.bin", 2).windows).toBeNull();
    expect(joinCommands("wow!.bin", 2).windows).toBeNull();
    expect(joinCommands("a\nb.bin", 2)).toEqual({ windows: null, unix: null });
  });
});

describe("planJoin", () => {
  it("reads common part names", () => {
    expect(parseChunkName("movie.mp4.001")).toEqual({ base: "movie.mp4", number: 1 });
    expect(parseChunkName("backup.part12")).toEqual({ base: "backup", number: 12 });
    expect(parseChunkName("data_03")).toEqual({ base: "data", number: 3 });
    expect(parseChunkName("readme.txt")).toBeNull();
    expect(parseChunkName("001")).toBeNull();
  });

  it("orders parts by number, not by name, and reports gaps", () => {
    const plan = planJoin(["x.bin.010", "x.bin.002", "x.bin.001", "x.bin.009", "notes.txt"], (n) => n);
    expect(plan.ordered).toEqual(["x.bin.001", "x.bin.002", "x.bin.009", "x.bin.010", "notes.txt"]);
    expect(plan.base).toBe("x.bin");
    expect(plan.missing).toEqual([3, 4, 5, 6, 7, 8]);
    expect(plan.unnumbered).toBe(1);
    expect(plan).toMatchObject({ mixed: false, startsLate: false, duplicates: [] });
  });

  it("flags mixed sets, duplicates and a late start", () => {
    const plan = planJoin(["a.003", "b.004", "a.003"], (n) => n);
    expect(plan).toMatchObject({ mixed: true, duplicates: [3], startsLate: true, missing: [] });
    expect(planJoin(["a.000", "a.001"], (n) => n).startsLate).toBe(false);
  });
});

describe("bulk rename", () => {
  const f = (name: string, folder = "", size = 1, lastModified = 0): RenameFile => ({ name, folder, size, lastModified });
  const rules = (r: Partial<RenameRules>): RenameRules => ({ ...DEFAULT_RULES, ...r, numbering: { ...DEFAULT_RULES.numbering, ...r.numbering }, extension: { ...DEFAULT_RULES.extension, ...r.extension } });
  const names = (files: RenameFile[], r: Partial<RenameRules>) => {
    const out = renameAll(files, rules(r));
    if ("error" in out) throw new Error(out.error);
    return out.map((x) => x.name);
  };

  it("splits names into stem and extension", () => {
    expect(splitName("photo.final.JPG")).toEqual({ stem: "photo.final", ext: "JPG" });
    expect(splitName(".gitignore")).toEqual({ stem: ".gitignore", ext: "" });
    expect(splitName("README")).toEqual({ stem: "README", ext: "" });
  });

  it("finds and replaces text or regular expressions in the name only", () => {
    expect(names([f("IMG_2041.JPG"), f("img_2042.jpg")], { find: "img_", replace: "Holiday " })).toEqual(["Holiday 2041.JPG", "Holiday 2042.jpg"]);
    expect(names([f("IMG_2041.JPG")], { find: "img_", replace: "x", matchCase: true })).toEqual(["IMG_2041.JPG"]);
    expect(names([f("report (1).pdf")], { find: "(1)", replace: "final" })).toEqual(["report final.pdf"]);
    expect(names([f("2024-05-06 notes.txt")], { find: "(\\d{4})-(\\d\\d)-(\\d\\d)", replace: "$3.$2.$1", regex: true })).toEqual(["06.05.2024 notes.txt"]);
    expect(renameAll([f("a")], rules({ find: "(", regex: true }))).toHaveProperty("error");
    expect(findPattern({ find: "", regex: false, matchCase: false })).toBeNull();
  });

  it("changes case and spaces, adds text and numbers", () => {
    expect(names([f("my HOLIDAY photo.jpg")], { caseMode: "title" })).toEqual(["My Holiday Photo.jpg"]);
    expect(names([f("My File.TXT")], { caseMode: "lower", spaces: "dash", extension: { mode: "lower", value: "" } })).toEqual(["my-file.txt"]);
    const files = [f("b.jpg"), f("a.jpg"), f("c.jpg")];
    expect(names(files, { numbering: { enabled: true, start: 1, step: 1, digits: 3, position: "replace", separator: "" }, prefix: "Trip " })).toEqual(["Trip 001.jpg", "Trip 002.jpg", "Trip 003.jpg"]);
    expect(names(files, { numbering: { enabled: true, start: 10, step: 10, digits: 1, position: "suffix", separator: "_" } })).toEqual(["b_10.jpg", "a_20.jpg", "c_30.jpg"]);
    expect(names([f("x.jpeg")], { extension: { mode: "set", value: ".jpg" } })).toEqual(["x.jpg"]);
    expect(names([f("x.tmp")], { extension: { mode: "remove", value: "" } })).toEqual(["x"]);
  });

  it("keeps names safe and unique per folder, case-insensitively", () => {
    expect(names([f("a.txt"), f("A.TXT"), f("a.txt", "sub")], { caseMode: "lower", extension: { mode: "lower", value: "" } })).toEqual(["a.txt", "a (2).txt", "a.txt"]);
    expect(names([f("x.txt")], { find: "x", replace: 'a:b/c*"' })).toEqual(["a_b_c__.txt"]);
    expect(safeName("CON.txt")).toBe("_CON.txt");
    expect(safeName("name. ")).toBe("name");
    expect(safeName("")).toBe("_");
    const out = renameAll([f("same.txt"), f("same.txt")], DEFAULT_RULES);
    expect(out).toEqual([
      { name: "same.txt", changed: false, deduplicated: false },
      { name: "same (2).txt", changed: false, deduplicated: true },
    ]);
  });

  it("sorts for numbering and records the renaming as CSV", () => {
    const files = [f("img10.jpg", "", 3, 2), f("img2.jpg", "", 1, 3), f("img1.jpg", "", 2, 1)];
    expect(sortFiles(files, "name").map((x) => x.name)).toEqual(["img1.jpg", "img2.jpg", "img10.jpg"]);
    expect(sortFiles(files, "modified").map((x) => x.name)).toEqual(["img1.jpg", "img10.jpg", "img2.jpg"]);
    expect(sortFiles(files, "size").map((x) => x.name)).toEqual(["img2.jpg", "img1.jpg", "img10.jpg"]);
    expect(sortFiles(files, "added")).toEqual(files);
    const renamed = renameAll([f("a,b.txt", "dir")], rules({ prefix: "new " }));
    expect(renameCsv([f("a,b.txt", "dir")], renamed as never)).toBe('old_path,new_path\r\n"dir/a,b.txt","dir/new a,b.txt"');
  });
});
