import { describe, expect, it } from "vitest";
import { agendaMarkdown, cite, decisionMatrix, emptySource, formatAccess, initials, parsePeople, parsePerson, runsToHtml, runsToMarkdown, runsToText, scheduleAgenda, sortBibliography, type Source } from "@/tools/student/study";

const book: Source = { ...emptySource("book"), authors: parsePeople("Kahneman, Daniel"), title: "Thinking, fast and slow", publisher: "Farrar, Straus and Giroux", city: "New York", year: "2011" };
const article: Source = {
  ...emptySource("article"),
  authors: parsePeople("Watson, James D.\nCrick, Francis"),
  title: "Molecular structure of nucleic acids",
  container: "Nature",
  volume: "171",
  issue: "4356",
  pages: "737-738",
  year: "1953",
  doi: "10.1038/171737a0",
};
const site: Source = { ...emptySource("website"), organization: "World Health Organization", title: "Malaria", container: "WHO", year: "2023", month: "12", day: "4", url: "https://www.who.int/news-room/fact-sheets/detail/malaria", accessed: "2024-03-05" };
const chapter: Source = {
  ...emptySource("chapter"),
  authors: parsePeople("Ada Lovelace"),
  title: "Notes on the engine",
  container: "Collected papers",
  editors: parsePeople("Mary Somerville"),
  publisher: "Example Press",
  city: "London",
  pages: "10–25",
  year: "1843",
};

describe("names", () => {
  it("parses people and initials", () => {
    expect(parsePerson("Ada Lovelace")).toEqual({ last: "Lovelace", first: "Ada" });
    expect(parsePerson("Ludwig van Beethoven")).toEqual({ last: "van Beethoven", first: "Ludwig" });
    expect(parsePerson("Lovelace, Ada A.")).toEqual({ last: "Lovelace", first: "Ada A." });
    expect(initials("Jean-Paul Charles")).toBe("J.-P. C.");
    expect(initials("J. D.")).toBe("J. D.");
    expect(parsePeople("A B; C D\n\n")).toHaveLength(2);
  });
});

describe("APA 7", () => {
  it("formats the four source types", () => {
    expect(runsToText(cite(book, "apa"))).toBe("Kahneman, D. (2011). Thinking, fast and slow. Farrar, Straus and Giroux.");
    expect(runsToHtml(cite(book, "apa"))).toBe("Kahneman, D. (2011). <i>Thinking, fast and slow</i>. Farrar, Straus and Giroux.");
    expect(runsToHtml(cite(article, "apa"))).toBe("Watson, J. D., &amp; Crick, F. (1953). Molecular structure of nucleic acids. <i>Nature</i>, <i>171</i>(4356), 737–738. https://doi.org/10.1038/171737a0");
    expect(runsToText(cite(site, "apa"))).toBe("World Health Organization. (2023, December 4). Malaria. WHO. https://www.who.int/news-room/fact-sheets/detail/malaria");
    expect(runsToText(cite(chapter, "apa"))).toBe("Lovelace, A. (1843). Notes on the engine. In M. Somerville (Ed.), Collected papers (pp. 10–25). Example Press.");
    expect(runsToText(cite({ ...book, authors: [], year: "" }, "apa"))).toBe("Thinking, fast and slow. (n.d.). Farrar, Straus and Giroux.");
  });
  it("lists many authors with an ellipsis", () => {
    const many = { ...book, authors: Array.from({ length: 22 }, (_, i) => ({ last: `L${i + 1}`, first: "A" })) };
    const t = runsToText(cite(many, "apa"));
    expect(t).toContain("L19, A., . . . L22, A.");
    expect(t).not.toContain("L20");
  });
});

describe("MLA 9", () => {
  it("formats the four source types", () => {
    expect(runsToMarkdown(cite(book, "mla"))).toBe("Kahneman, Daniel. *Thinking, fast and slow*. Farrar, Straus and Giroux, 2011.");
    expect(runsToText(cite(article, "mla"))).toBe("Watson, James D., and Francis Crick. “Molecular structure of nucleic acids.” Nature, vol. 171, no. 4356, 1953, pp. 737–738, https://doi.org/10.1038/171737a0.");
    expect(runsToText(cite(site, "mla"))).toBe("World Health Organization. “Malaria.” WHO, 4 Dec. 2023, www.who.int/news-room/fact-sheets/detail/malaria. Accessed 5 Mar. 2024.");
    expect(runsToText(cite(chapter, "mla"))).toBe("Lovelace, Ada. “Notes on the engine.” Collected papers, edited by Mary Somerville, Example Press, 1843, pp. 10–25.");
    expect(runsToText(cite({ ...book, authors: parsePeople("A B; C D; E F") }, "mla"))).toMatch(/^B, A, et al\. /);
  });
});

describe("Chicago 17", () => {
  it("formats the four source types", () => {
    expect(runsToText(cite(book, "chicago"))).toBe("Kahneman, Daniel. Thinking, fast and slow. New York: Farrar, Straus and Giroux, 2011.");
    expect(runsToText(cite(article, "chicago"))).toBe("Watson, James D., and Francis Crick. “Molecular structure of nucleic acids.” Nature 171, no. 4356 (1953): 737–738. https://doi.org/10.1038/171737a0.");
    expect(runsToText(cite(site, "chicago"))).toBe("World Health Organization. “Malaria.” WHO. December 4, 2023. https://www.who.int/news-room/fact-sheets/detail/malaria.");
    expect(runsToText(cite(chapter, "chicago"))).toBe("Lovelace, Ada. “Notes on the engine.” In Collected papers, edited by Mary Somerville, 10–25. London: Example Press, 1843.");
    expect(formatAccess("2024-03-05", "chicago")).toBe("March 5, 2024");
  });
});

describe("bibliography sorter", () => {
  const o = { blankLineSeparated: false, dedupe: true, ignoreArticles: true, numbering: "none" as const, locale: "en" };
  it("sorts by author, ignoring articles and old numbering, and removes duplicates", () => {
    const r = sortBibliography("2. Zola, É. (1885). Germinal.\nThe Beatles. (1969). Abbey Road.\n1. Adams, D. (1979). The Hitchhiker's Guide.\nadams, d. (1979). the hitchhiker's guide.\nÇelik, A. (2020). Kitap.", o);
    expect(r.removed).toBe(1);
    expect(r.entries).toEqual(["Adams, D. (1979). The Hitchhiker's Guide.", "The Beatles. (1969). Abbey Road.", "Çelik, A. (2020). Kitap.", "Zola, É. (1885). Germinal."]);
    expect(sortBibliography("b\na", { ...o, numbering: "brackets" }).entries).toEqual(["[1] a", "[2] b"]);
    expect(sortBibliography("Beta entry\nwraps\n\nAlpha entry", { ...o, blankLineSeparated: true }).entries).toEqual(["Alpha entry", "Beta entry wraps"]);
  });
});

describe("agenda and decision matrix", () => {
  it("schedules agenda items", () => {
    const s = scheduleAgenda("9:45", [
      { topic: "Welcome", owner: "Ada", minutes: 5 },
      { topic: "Roadmap", owner: "", minutes: 25 },
      { topic: "Wrap-up", owner: "Alan", minutes: 10 },
    ])!;
    expect(s.items.map((i) => `${i.start}-${i.end}`)).toEqual(["09:45-09:50", "09:50-10:15", "10:15-10:25"]);
    expect(s.total).toBe(40);
    expect(s.end).toBe("10:25");
    expect(scheduleAgenda("25:00", [])).toBeNull();
    expect(scheduleAgenda("23:50", [{ topic: "x", owner: "", minutes: 20 }])!.end).toBe("00:10");
    const md = agendaMarkdown(
      { title: "Weekly sync", date: "2026-12-24", location: "", attendees: "Ada, Alan", goal: "", labels: { date: "Date", location: "Location", attendees: "Attendees", goal: "Goal", total: "Total", minutes: "min", notes: "Notes" } },
      s,
      false,
    );
    expect(md).toBe("# Weekly sync\n\n**Date:** 2026-12-24  \n**Attendees:** Ada, Alan  \n\n1. **09:45–09:50** Welcome — Ada (5 min)\n2. **09:50–10:15** Roadmap (25 min)\n3. **10:15–10:25** Wrap-up — Alan (10 min)\n\nTotal: 40 min (09:45–10:25)\n");
  });
  it("weights and ranks options", () => {
    const r = decisionMatrix([3, 2, 1], [[8, 6, 9], [9, 9, 2], [5, 5, 5]], 10);
    expect(r.totals).toEqual([45, 47, 30]);
    expect(r.rank).toEqual([2, 1, 3]);
    expect(r.percent[1]).toBeCloseTo(78.33, 2);
    expect(r.weightShare.map(Math.round)).toEqual([50, 33, 17]);
    expect(decisionMatrix([1], [[5], [5]], 10).rank).toEqual([1, 1]);
  });
});
