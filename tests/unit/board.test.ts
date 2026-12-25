import { describe, expect, it } from "vitest";
import { boardFromJson, boardFromMarkdown, boardToJson, boardToMarkdown, layoutTimeline, moveCard, newBoard, newCard, tasksFromCsv, tasksToCsv, validateTasks, type Task } from "@/tools/student/board";

describe("kanban", () => {
  it("moves cards between and within columns", () => {
    let b = newBoard("B", ["To do", "Done"]);
    const a = newCard("a");
    const c = newCard("c");
    b.columns[0]!.cards.push(a, c);
    b = moveCard(b, a.id, b.columns[1]!.id, 0);
    expect(b.columns.map((col) => col.cards.map((k) => k.title))).toEqual([["c"], ["a"]]);
    b = moveCard(b, c.id, b.columns[1]!.id, 99);
    expect(b.columns[1]!.cards.map((k) => k.title)).toEqual(["a", "c"]);
    b = moveCard(b, c.id, b.columns[1]!.id, 0);
    expect(b.columns[1]!.cards.map((k) => k.title)).toEqual(["c", "a"]);
    expect(moveCard(b, 999, b.columns[0]!.id, 0)).toBe(b);
  });

  it("round-trips Markdown checklists", () => {
    const b = newBoard("Launch", ["To do", "Doing", "Done"]);
    b.columns[0]!.cards.push({ ...newCard("Write copy"), notes: "Short\nand clear", due: "2026-12-31" });
    b.columns[2]!.cards.push(newCard("Pick a name"));
    const md = boardToMarkdown(b);
    expect(md).toBe("# Launch\n\n## To do\n\n- [ ] Write copy (2026-12-31)\n  Short\n  and clear\n\n## Doing\n\n## Done\n\n- [x] Pick a name\n");
    const back = boardFromMarkdown(md, "Tasks")!;
    expect(back.title).toBe("Launch");
    expect(back.columns.map((c) => [c.title, c.cards.map((k) => [k.title, k.notes, k.due])])).toEqual([
      ["To do", [["Write copy", "Short\nand clear", "2026-12-31"]]],
      ["Doing", []],
      ["Done", [["Pick a name", "", ""]]],
    ]);
    expect(boardFromMarkdown("- one\n- two", "Tasks")!.columns).toMatchObject([{ title: "Tasks", cards: [{ title: "one" }, { title: "two" }] }]);
    expect(boardFromMarkdown("just text", "Tasks")).toBeNull();
  });

  it("round-trips JSON and sanitizes input", () => {
    const b = newBoard("X", ["A"]);
    b.columns[0]!.cards.push({ ...newCard("t"), label: 2, due: "2026-01-02" });
    const back = boardFromJson(boardToJson(b))!;
    expect(back.columns[0]!.cards[0]).toMatchObject({ title: "t", label: 2, due: "2026-01-02" });
    expect(boardFromJson('{"columns":[{"title":"A","cards":[{"title":"x","label":99,"due":"nope"}]}]}')!.columns[0]!.cards[0]).toMatchObject({ label: -1, due: "" });
    expect(boardFromJson('{"columns":[]}')).toBeNull();
    expect(boardFromJson("{")).toBeNull();
  });
});

describe("project timeline", () => {
  const t = (name: string, start: string, end: string, progress = 0, group = ""): Task => ({ name, start, end, progress, group });

  it("validates tasks", () => {
    expect(validateTasks([t("a", "2026-01-01", "2026-01-02"), t("", "x", "2026-01-01"), t("b", "2026-02-02", "2026-02-01")]).map((i) => [i.task, i.code])).toEqual([
      [1, "name"],
      [1, "start"],
      [2, "order"],
    ]);
  });

  it("lays out bars and picks a scale", () => {
    const l = layoutTimeline([t("a", "2026-01-05", "2026-01-09"), t("m", "2026-01-12", "2026-01-12"), t("bad", "x", "y")])!;
    expect(l.scale).toBe("day");
    expect(l.days).toBe(8);
    expect(l.bars).toEqual([
      { task: 0, x: 0, w: 5, milestone: false },
      { task: 1, x: 7, w: 1, milestone: true },
    ]);
    expect(l.ticks).toHaveLength(8);
    const w = layoutTimeline([t("a", "2026-01-07", "2026-03-31")])!;
    expect(w.scale).toBe("week");
    expect(w.ticks[0]).toEqual({ at: 5, date: { y: 2026, m: 1, d: 12 } });
    const m = layoutTimeline([t("a", "2026-01-15", "2026-12-31")])!;
    expect(m.scale).toBe("month");
    expect(m.ticks[0]).toEqual({ at: 17, date: { y: 2026, m: 2, d: 1 } });
    expect(m.ticks).toHaveLength(11);
    expect(layoutTimeline([t("bad", "", "")])).toBeNull();
  });

  it("reads and writes CSV", () => {
    const tasks = [t("Design, phase 1", "2026-01-01", "2026-01-10", 50, "Design"), t("Build", "2026-01-11", "2026-02-01")];
    const csv = tasksToCsv(tasks);
    expect(csv.split("\r\n")[1]).toBe('"Design, phase 1",2026-01-01,2026-01-10,50,Design');
    expect(tasksFromCsv(csv)).toEqual({ tasks, skipped: 0 });
    expect(tasksFromCsv("Task;Start;End;Progress\nA;2026-01-01;2026-01-03;150%\nB;bad;2026-01-01;0")).toEqual({ tasks: [t("A", "2026-01-01", "2026-01-03", 100)], skipped: 1 });
    expect(tasksFromCsv("a,b\n1,2")).toBeNull();
  });
});
