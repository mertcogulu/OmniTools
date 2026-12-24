"use client";

/** Resume template builder: edit, preview in three templates, print or save as PDF. Nothing leaves the tab. */
import { ArrowDown, ArrowUp, Download, FileUp, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { defaultPaper, PrintBar, PrintSheet, SHEET_INK, type Paper } from "@/components/tool-ui/PrintSheet";
import { format } from "@/lib/i18n/format";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { bullets, contactHref, emptyEntry, emptySection, isEntryEmpty, isSectionEmpty, listItems, MAX_ENTRIES, MAX_SECTIONS, parseResumeJson, sampleResume, type Resume, type ResumeEntry, type ResumeSection, type SectionKind, type Template } from "./resume";

type Ui = Record<string, string>;
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const MAX_PHOTO = 5 * 1024 * 1024;
const ACCENTS = ["#1f4e79", "#0f766e", "#7c2d12", "#3f3f46"] as const;

const empty = (): Resume => ({ name: "", headline: "", contact: "", summary: "", sections: [] });

function moved<T>(list: T[], i: number, by: number): T[] {
  const out = [...list];
  const [x] = out.splice(i, 1);
  out.splice(i + by, 0, x!);
  return out;
}

function Field({ label, value, onChange, testId, rows, max = 200, className = "" }: { label: string; value: string; onChange: (v: string) => void; testId?: string; rows?: number; max?: number; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {rows ? (
        <textarea id={id} rows={rows} className="input mt-1 w-full resize-y" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
      ) : (
        <input id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value.slice(0, max))} data-testid={testId} />
      )}
    </div>
  );
}

function Move({ ui, i, count, onMove, onRemove, what }: { ui: Ui; i: number; count: number; onMove: (by: number) => void; onRemove: () => void; what: string }) {
  return (
    <div className="flex gap-1">
      <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={i === 0} onClick={() => onMove(-1)} aria-label={format(ui.moveUp!, { what })}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
      <button type="button" className="btn btn-ghost min-h-10 px-2" disabled={i === count - 1} onClick={() => onMove(1)} aria-label={format(ui.moveDown!, { what })}>
        <ArrowDown size={16} aria-hidden="true" />
      </button>
      <button type="button" className="btn btn-ghost min-h-10 px-2" onClick={onRemove} aria-label={format(ui.remove!, { what })}>
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/* ---------- printed templates ---------- */

function ContactLine({ line }: { line: string }) {
  const href = contactHref(line);
  return href ? (
    <a href={href} style={{ color: "inherit", textDecoration: "none" }}>
      {line}
    </a>
  ) : (
    <>{line}</>
  );
}

function Entry({ e, accent, compact }: { e: ResumeEntry; accent: string; compact: boolean }) {
  const items = bullets(e.details);
  const sub = [e.org, e.place].map((x) => x.trim()).filter(Boolean).join(" · ");
  if (compact)
    return (
      <div className="keep grid grid-cols-[30mm_1fr] gap-[3mm]" style={{ marginBottom: "2.5mm" }}>
        <div style={{ color: "#57606a" }}>{e.dates}</div>
        <div>
          <div style={{ fontWeight: 700 }}>
            {e.title}
            {sub && <span style={{ fontWeight: 400 }}> — {sub}</span>}
          </div>
          {items.length > 0 && (
            <ul style={{ margin: "0.5mm 0 0 4mm", padding: 0, listStyle: "disc" }}>
              {items.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  return (
    <div className="keep" style={{ marginBottom: "3.5mm" }}>
      <div className="flex items-baseline justify-between gap-[4mm]">
        <span style={{ fontWeight: 700, fontSize: "10.5pt" }}>{e.title}</span>
        <span style={{ color: "#57606a", whiteSpace: "nowrap" }}>{e.dates}</span>
      </div>
      {sub && <div style={{ color: accent, fontStyle: "italic" }}>{sub}</div>}
      {items.length > 0 && (
        <ul style={{ margin: "1mm 0 0 4.5mm", padding: 0, listStyle: "disc" }}>
          {items.map((b, i) => (
            <li key={i} style={{ marginBottom: "0.5mm" }}>
              {b}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Heading({ children, accent, size = "11pt" }: { children: ReactNode; accent: string; size?: string }) {
  return <h2 style={{ fontSize: size, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: accent, borderBottom: `0.4mm solid ${accent}`, paddingBottom: "0.8mm", margin: "4mm 0 2.5mm", breakAfter: "avoid" }}>{children}</h2>;
}

function SectionBody({ s, accent, compact, inline }: { s: ResumeSection; accent: string; compact: boolean; inline: boolean }) {
  if (s.kind === "list") {
    const items = listItems(s.items);
    return inline ? (
      <p>{items.join(" · ")}</p>
    ) : (
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {items.map((x, i) => (
          <li key={i} style={{ marginBottom: "1mm" }}>
            {x}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      {s.entries
        .filter((e) => !isEntryEmpty(e))
        .map((e, i) => (
          <Entry key={i} e={e} accent={accent} compact={compact} />
        ))}
    </>
  );
}

function Photo({ src, size }: { src: string; size: number }) {
  // eslint-disable-next-line @next/next/no-img-element -- a local data URL chosen by the user
  return <img src={src} alt="" style={{ width: `${size}mm`, height: `${size}mm`, objectFit: "cover", borderRadius: "50%" }} />;
}

function Printed({ r, template, accent, photo }: { r: Resume; template: Template; accent: string; photo: string | null }) {
  const contact = r.contact
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sections = r.sections.filter((s) => !isSectionEmpty(s));
  if (template === "modern") {
    const side = sections.filter((s) => s.kind === "list");
    const main = sections.filter((s) => s.kind === "entries");
    return (
      <div className="grid grid-cols-[58mm_1fr] gap-[7mm]">
        <aside>
          {photo && (
            <div style={{ marginBottom: "4mm" }}>
              <Photo src={photo} size={34} />
            </div>
          )}
          {contact.length > 0 && (
            <div style={{ marginBottom: "2mm" }}>
              {contact.map((l, i) => (
                <div key={i} style={{ marginBottom: "1mm", wordBreak: "break-word" }}>
                  <ContactLine line={l} />
                </div>
              ))}
            </div>
          )}
          {side.map((s, i) => (
            <section key={i}>
              <Heading accent={accent} size="10pt">
                {s.heading}
              </Heading>
              <SectionBody s={s} accent={accent} compact={false} inline={false} />
            </section>
          ))}
        </aside>
        <main>
          <h1 style={{ fontSize: "24pt", fontWeight: 700, lineHeight: 1.1, color: accent }}>{r.name}</h1>
          {r.headline && <div style={{ fontSize: "12pt", marginTop: "1mm" }}>{r.headline}</div>}
          {r.summary && <p style={{ marginTop: "4mm" }}>{r.summary}</p>}
          {main.map((s, i) => (
            <section key={i}>
              <Heading accent={accent}>{s.heading}</Heading>
              <SectionBody s={s} accent={accent} compact={false} inline={false} />
            </section>
          ))}
        </main>
      </div>
    );
  }
  const compact = template === "compact";
  return (
    <div style={{ fontSize: compact ? "9pt" : "10pt" }}>
      <header className={`flex items-center gap-[5mm] ${compact ? "" : "justify-center text-center"}`}>
        {photo && !compact && <Photo src={photo} size={26} />}
        <div>
          <h1 style={{ fontSize: compact ? "18pt" : "22pt", fontWeight: 700, lineHeight: 1.1, color: SHEET_INK }}>{r.name}</h1>
          {r.headline && <div style={{ fontSize: compact ? "10.5pt" : "12pt", color: accent, marginTop: "1mm" }}>{r.headline}</div>}
          {contact.length > 0 && (
            <div style={{ marginTop: "1.5mm", color: "#57606a" }}>
              {contact.map((l, i) => (
                <span key={i}>
                  {i > 0 && " · "}
                  <ContactLine line={l} />
                </span>
              ))}
            </div>
          )}
        </div>
      </header>
      {r.summary && <p style={{ marginTop: "4mm" }}>{r.summary}</p>}
      {sections.map((s, i) => (
        <section key={i}>
          <Heading accent={accent} size={compact ? "10pt" : "11pt"}>
            {s.heading}
          </Heading>
          <SectionBody s={s} accent={accent} compact={compact} inline />
        </section>
      ))}
    </div>
  );
}

/* ---------- tool ---------- */

export function ResumeBuilderTool({ slug, messages }: ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const sample = () =>
    sampleResume({
      name: ui.s_name!,
      headline: ui.s_headline!,
      contact: ui.s_contact!,
      summary: ui.s_summary!,
      experience: ui.s_experience!,
      education: ui.s_education!,
      skills: ui.s_skills!,
      languages: ui.s_languages!,
      job1: { title: ui.s_job1_title!, org: ui.s_job1_org!, place: ui.s_job1_place!, dates: ui.s_job1_dates!, details: ui.s_job1_details! },
      job2: { title: ui.s_job2_title!, org: ui.s_job2_org!, place: ui.s_job2_place!, dates: ui.s_job2_dates!, details: ui.s_job2_details! },
      school: { title: ui.s_school_title!, org: ui.s_school_org!, place: ui.s_school_place!, dates: ui.s_school_dates!, details: "" },
      skillItems: ui.s_skill_items!,
      languageItems: ui.s_language_items!,
    });
  const [r, setR] = useState<Resume>(sample);
  const [template, setTemplate] = useState<Template>("classic");
  const [accent, setAccent] = useState<string>(ACCENTS[0]);
  const [paper, setPaper] = useState<Paper>(() => defaultPaper(locale));
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLInputElement>(null);
  const touch = () => recordRecent(slug);
  const set = (patch: Partial<Resume>) => (touch(), setR((x) => ({ ...x, ...patch })));
  const setSection = (i: number, patch: Partial<ResumeSection>) => set({ sections: r.sections.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const setEntry = (i: number, j: number, patch: Partial<ResumeEntry>) => setSection(i, { entries: r.sections[i]!.entries.map((e, k) => (k === j ? { ...e, ...patch } : e)) });

  function pickPhoto(f: File | undefined) {
    if (!f) return;
    setError(null);
    if (!/^image\/(jpeg|png|webp)$/.test(f.type) || f.size > MAX_PHOTO) return setError(ui.photoError!);
    const reader = new FileReader();
    reader.onload = () => (touch(), setPhoto(typeof reader.result === "string" ? reader.result : null));
    reader.readAsDataURL(f);
  }
  async function openDraft(f: File | undefined) {
    if (!f) return;
    setError(null);
    const parsed = f.size < 1_000_000 ? parseResumeJson(await f.text()) : null;
    if (!parsed) return setError(ui.openError!);
    touch();
    setR(parsed);
  }
  const fileBase = sanitizeFileName(r.name.trim() || ui.defaultName!, "", ui.defaultName!);
  const addSection = (kind: SectionKind) => set({ sections: [...r.sections, emptySection(kind === "list" ? ui.newList! : ui.newSection!, kind)] });

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap gap-2 p-3 sm:p-4">
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => (touch(), setR(sample()))} data-testid="rs-sample">
          {ui.example}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => (touch(), setR(empty()), setPhoto(null))} data-testid="rs-clear">
          <X size={16} aria-hidden="true" /> {ui.clear}
        </button>
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => saveJson(r, `${fileBase}.json`)} data-testid="download-link">
          <Download size={16} aria-hidden="true" /> {ui.saveDraft}
        </button>
        <input ref={openRef} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void openDraft(e.target.files?.[0])} data-testid="rs-open" />
        <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => openRef.current?.click()}>
          <FileUp size={16} aria-hidden="true" /> {ui.openDraft}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-danger text-sm" data-testid="rs-error">
          {error}
        </p>
      )}
      <div className="card grid gap-4 p-3 sm:grid-cols-2 sm:p-4">
        <Field label={ui.name!} value={r.name} onChange={(v) => set({ name: v })} testId="rs-name" max={100} />
        <Field label={ui.headline!} value={r.headline} onChange={(v) => set({ headline: v })} testId="rs-headline" max={150} />
        <Field label={ui.contact!} value={r.contact} onChange={(v) => set({ contact: v })} testId="rs-contact" rows={3} max={600} />
        <Field label={ui.summary!} value={r.summary} onChange={(v) => set({ summary: v })} testId="rs-summary" rows={3} max={2000} />
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <input ref={photoRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => pickPhoto(e.target.files?.[0])} data-testid="rs-photo" />
          <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => photoRef.current?.click()}>
            <ImagePlus size={16} aria-hidden="true" /> {photo ? ui.changePhoto : ui.addPhoto}
          </button>
          {photo && (
            <button type="button" className="btn btn-ghost min-h-10 px-3 text-sm" onClick={() => setPhoto(null)}>
              {ui.removePhoto}
            </button>
          )}
          <span className="text-muted text-xs">{ui.photoNote}</span>
        </div>
      </div>
      {r.sections.map((s, i) => (
        <section key={i} className="card space-y-3 p-3 sm:p-4" data-testid={`rs-section-${i}`}>
          <div className="flex items-end gap-2">
            <Field className="flex-1" label={format(ui.sectionHeading!, { n: i + 1 })} value={s.heading} onChange={(v) => setSection(i, { heading: v })} testId={`rs-heading-${i}`} max={60} />
            <Move ui={ui} i={i} count={r.sections.length} what={s.heading || format(ui.sectionN!, { n: i + 1 })} onMove={(by) => set({ sections: moved(r.sections, i, by) })} onRemove={() => set({ sections: r.sections.filter((_, k) => k !== i) })} />
          </div>
          {s.kind === "list" ? (
            <Field label={ui.items!} value={s.items} onChange={(v) => setSection(i, { items: v })} testId={`rs-items-${i}`} rows={3} max={2000} />
          ) : (
            <>
              {s.entries.map((e, j) => (
                <div key={j} className="grid gap-2 rounded-lg border border-[var(--color-border)] p-2 sm:grid-cols-2">
                  <Field label={ui.entryTitle!} value={e.title} onChange={(v) => setEntry(i, j, { title: v })} testId={`rs-title-${i}-${j}`} max={150} />
                  <Field label={ui.entryOrg!} value={e.org} onChange={(v) => setEntry(i, j, { org: v })} testId={`rs-org-${i}-${j}`} max={150} />
                  <Field label={ui.entryPlace!} value={e.place} onChange={(v) => setEntry(i, j, { place: v })} max={100} />
                  <Field label={ui.entryDates!} value={e.dates} onChange={(v) => setEntry(i, j, { dates: v })} testId={`rs-dates-${i}-${j}`} max={60} />
                  <Field className="sm:col-span-2" label={ui.entryDetails!} value={e.details} onChange={(v) => setEntry(i, j, { details: v })} testId={`rs-details-${i}-${j}`} rows={3} max={3000} />
                  <div className="sm:col-span-2">
                    <Move ui={ui} i={j} count={s.entries.length} what={e.title || format(ui.entryN!, { n: j + 1 })} onMove={(by) => setSection(i, { entries: moved(s.entries, j, by) })} onRemove={() => setSection(i, { entries: s.entries.filter((_, k) => k !== j) })} />
                  </div>
                </div>
              ))}
              <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={s.entries.length >= MAX_ENTRIES} onClick={() => setSection(i, { entries: [...s.entries, emptyEntry()] })} data-testid={`rs-add-entry-${i}`}>
                <Plus size={16} aria-hidden="true" /> {ui.addEntry}
              </button>
            </>
          )}
        </section>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={r.sections.length >= MAX_SECTIONS} onClick={() => addSection("entries")} data-testid="rs-add-section">
          <Plus size={16} aria-hidden="true" /> {ui.addSection}
        </button>
        <button type="button" className="btn btn-secondary min-h-10 px-3 text-sm" disabled={r.sections.length >= MAX_SECTIONS} onClick={() => addSection("list")} data-testid="rs-add-list">
          <Plus size={16} aria-hidden="true" /> {ui.addList}
        </button>
      </div>
      <div className="card grid gap-4 p-3 sm:grid-cols-3 sm:p-4">
        <SelectField
          label={ui.template!}
          value={template}
          options={[
            ["classic", ui.t_classic!],
            ["modern", ui.t_modern!],
            ["compact", ui.t_compact!],
          ]}
          onChange={(v) => (touch(), setTemplate(v as Template))}
          testId="rs-template"
        />
        <SelectField
          label={ui.paper!}
          value={paper}
          options={[
            ["a4", "A4"],
            ["letter", "Letter"],
          ]}
          onChange={(v) => setPaper(v as Paper)}
          testId="paper"
        />
        <fieldset>
          <legend className="text-sm font-semibold">{ui.accent}</legend>
          <div className="mt-1 flex gap-2">
            {ACCENTS.map((c, i) => (
              <label key={c} className="flex size-10 cursor-pointer items-center justify-center rounded-full border border-[var(--color-border)]">
                <input type="radio" name="rs-accent" className="sr-only" checked={accent === c} onChange={() => setAccent(c)} aria-label={format(ui.accentN!, { n: i + 1 })} />
                <span className="size-6 rounded-full" style={{ background: c, outline: accent === c ? "2px solid var(--color-accent)" : undefined, outlineOffset: 2 }} />
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <PrintBar label={ui.print!} hint={ui.printHint!} />
      <PrintSheet mode="flow" paper={paper} label={ui.preview!}>
        <Printed r={r} template={template} accent={accent} photo={photo} />
      </PrintSheet>
    </div>
  );
}

function SelectField({ label, value, options, onChange, testId }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 w-full" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function saveJson(data: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
