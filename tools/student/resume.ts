/** Resume data model, sample content and JSON save/load (own code, unit-tested). */

export interface ResumeEntry {
  /** Role, degree or item name. */
  title: string;
  /** Company, school or detail. */
  org: string;
  place: string;
  /** Free text such as "2021 – present". */
  dates: string;
  /** One bullet per line. */
  details: string;
}

export type SectionKind = "entries" | "list";

export interface ResumeSection {
  heading: string;
  /** "entries" for experience-like sections, "list" for comma- or line-separated items such as skills. */
  kind: SectionKind;
  entries: ResumeEntry[];
  /** Items for list sections, one per line. */
  items: string;
}

export interface Resume {
  name: string;
  headline: string;
  /** Contact lines: email, phone, city, links. One per line. */
  contact: string;
  summary: string;
  sections: ResumeSection[];
}

export type Template = "classic" | "modern" | "compact";

export const MAX_SECTIONS = 12;
export const MAX_ENTRIES = 20;

export const emptyEntry = (): ResumeEntry => ({ title: "", org: "", place: "", dates: "", details: "" });
export const emptySection = (heading: string, kind: SectionKind): ResumeSection => ({ heading, kind, entries: kind === "entries" ? [emptyEntry()] : [], items: "" });

/** Non-empty trimmed lines. */
export const bullets = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);

/** Items of a list section: split on new lines, or on commas when written on one line. */
export function listItems(text: string): string[] {
  const parts = /\n/.test(text.trim()) ? text.split(/\r?\n/) : text.split(/[,;]/);
  return parts.map((p) => p.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
}

export function isEntryEmpty(e: ResumeEntry): boolean {
  return !e.title.trim() && !e.org.trim() && !e.place.trim() && !e.dates.trim() && !e.details.trim();
}

export function isSectionEmpty(s: ResumeSection): boolean {
  return s.kind === "list" ? !listItems(s.items).length : s.entries.every(isEntryEmpty);
}

/** Contact lines that look like links become clickable in the printed PDF. */
export function contactHref(line: string): string | null {
  const t = line.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return `mailto:${t}`;
  if (/^\+?[\d\s().-]{7,}$/.test(t)) return `tel:${t.replace(/[^\d+]/g, "")}`;
  if (/^https?:\/\/\S+$/i.test(t)) return t;
  if (/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t)) return `https://${t}`;
  return null;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Reads a resume saved by this tool; null if the data isn't one. */
export function parseResumeJson(text: string): Resume | null {
  try {
    const d = JSON.parse(text) as Record<string, unknown>;
    if (!d || typeof d !== "object" || Array.isArray(d) || !Array.isArray(d.sections)) return null;
    return {
      name: str(d.name, 100),
      headline: str(d.headline, 150),
      contact: str(d.contact, 600),
      summary: str(d.summary, 2000),
      sections: (d.sections as unknown[]).slice(0, MAX_SECTIONS).map((x) => {
        const s = (x ?? {}) as Record<string, unknown>;
        const kind: SectionKind = s.kind === "list" ? "list" : "entries";
        return {
          heading: str(s.heading, 60),
          kind,
          items: str(s.items, 2000),
          entries: (Array.isArray(s.entries) ? s.entries : []).slice(0, MAX_ENTRIES).map((y) => {
            const e = (y ?? {}) as Record<string, unknown>;
            return { title: str(e.title, 150), org: str(e.org, 150), place: str(e.place, 100), dates: str(e.dates, 60), details: str(e.details, 3000) };
          }),
        };
      }),
    };
  } catch {
    return null;
  }
}

export interface SampleText {
  name: string;
  headline: string;
  contact: string;
  summary: string;
  experience: string;
  education: string;
  skills: string;
  languages: string;
  job1: ResumeEntry;
  job2: ResumeEntry;
  school: ResumeEntry;
  skillItems: string;
  languageItems: string;
}

export function sampleResume(t: SampleText): Resume {
  return {
    name: t.name,
    headline: t.headline,
    contact: t.contact,
    summary: t.summary,
    sections: [
      { heading: t.experience, kind: "entries", entries: [t.job1, t.job2], items: "" },
      { heading: t.education, kind: "entries", entries: [t.school], items: "" },
      { heading: t.skills, kind: "list", entries: [], items: t.skillItems },
      { heading: t.languages, kind: "list", entries: [], items: t.languageItems },
    ],
  };
}
