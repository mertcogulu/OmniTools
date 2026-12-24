import { describe, expect, it } from "vitest";
import { bullets, contactHref, emptySection, isSectionEmpty, listItems, parseResumeJson, type Resume } from "@/tools/student/resume";

describe("resume model", () => {
  it("splits bullets and list items", () => {
    expect(bullets("- Led a team\n• Shipped v2\n\n  plain  ")).toEqual(["Led a team", "Shipped v2", "plain"]);
    expect(listItems("TypeScript, React; SQL")).toEqual(["TypeScript", "React", "SQL"]);
    expect(listItems("Turkish (native)\nEnglish, fluent")).toEqual(["Turkish (native)", "English, fluent"]);
  });

  it("recognizes contact links", () => {
    expect(contactHref("ada@example.com")).toBe("mailto:ada@example.com");
    expect(contactHref("+90 (555) 123 45 67")).toBe("tel:+905551234567");
    expect(contactHref("github.com/ada")).toBe("https://github.com/ada");
    expect(contactHref("https://ada.dev")).toBe("https://ada.dev");
    expect(contactHref("İstanbul, Türkiye")).toBeNull();
  });

  it("detects empty sections", () => {
    expect(isSectionEmpty(emptySection("Skills", "list"))).toBe(true);
    expect(isSectionEmpty(emptySection("Work", "entries"))).toBe(true);
    expect(isSectionEmpty({ ...emptySection("Work", "entries"), entries: [{ title: "Dev", org: "", place: "", dates: "", details: "" }] })).toBe(false);
  });

  it("round-trips JSON safely", () => {
    const r: Resume = { name: "Ada", headline: "Engineer", contact: "ada@example.com", summary: "Hi", sections: [{ heading: "Skills", kind: "list", entries: [], items: "TS" }, { heading: "Work", kind: "entries", entries: [{ title: "Dev", org: "Acme", place: "Remote", dates: "2020–", details: "x" }], items: "" }] };
    expect(parseResumeJson(JSON.stringify(r))).toEqual(r);
    expect(parseResumeJson('{"sections":[{"kind":"weird","entries":[{"title":5}]}]}')).toEqual({ name: "", headline: "", contact: "", summary: "", sections: [{ heading: "", kind: "entries", items: "", entries: [{ title: "", org: "", place: "", dates: "", details: "" }] }] });
    expect(parseResumeJson("[]")).toBeNull();
    expect(parseResumeJson("{")).toBeNull();
  });
});
