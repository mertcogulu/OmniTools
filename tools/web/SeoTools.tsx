"use client";

/** robots.txt generator and hreflang tag generator. */
import { Download, Plus, TriangleAlert, X } from "lucide-react";
import { useDeferredValue, useEffect, useId, useRef, useState } from "react";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { parseHreflang, writeHreflang, type HreflangFormat } from "./hreflang";
import { buildRobots, PRESETS, type RobotsInput } from "./robots";

type Tools = Messages["tools"];

export function Field({ label, value, onChange, testId, multiline, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; testId: string; multiline?: boolean; placeholder?: string; hint?: string }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1 basis-56">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {multiline ? (
        <textarea id={id} className="input mt-1 min-h-24 w-full resize-y py-2 font-mono text-sm" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={placeholder} data-testid={testId} />
      ) : (
        <input id={id} type="text" className="input mt-1 w-full font-mono text-sm" value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={placeholder} data-testid={testId} />
      )}
      {hint && <p className="text-muted mt-1 text-xs">{hint}</p>}
    </div>
  );
}

export function Issues({ items, testId }: { items: string[]; testId: string }) {
  if (!items.length) return null;
  return (
    <ul className="text-warning space-y-1 text-sm" data-testid={testId}>
      {items.map((t, i) => (
        <li key={i} className="flex items-start gap-1.5">
          <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
          {t}
        </li>
      ))}
    </ul>
  );
}

export function Output({ label, text, testId, download }: { label: string; text: string; testId: string; download?: { name: string; label: string; type?: string } }) {
  const id = useId();
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );
  function save() {
    if (!download) return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = URL.createObjectURL(new Blob([text], { type: download.type ?? "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = urlRef.current;
    a.download = download.name;
    a.click();
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <div className="ml-auto flex items-center gap-1">
          <CopyButton text={text} />
          {download && (
            <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={save} disabled={!text} data-testid="seo-download">
              <Download size={16} aria-hidden="true" /> {download.label}
            </button>
          )}
        </div>
      </div>
      <textarea id={id} readOnly className="input mt-1 min-h-48 w-full resize-y py-2 font-mono text-sm" value={text} data-testid={testId} />
    </div>
  );
}

/* -------------------------------- robots.txt -------------------------------- */

interface GroupForm {
  agents: string;
  disallow: string;
  allow: string;
  delay: string;
}

const toForm = (r: RobotsInput): { groups: GroupForm[]; sitemaps: string } => ({
  groups: r.groups.map((g) => ({ agents: g.agents.join("\n"), disallow: g.disallow.join("\n"), allow: g.allow.join("\n"), delay: g.crawlDelay === null ? "" : String(g.crawlDelay) })),
  sitemaps: r.sitemaps.join("\n"),
});
const lines = (s: string) => s.split(/[\n,]/);

export function RobotsGeneratorTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["robots-txt-generator"]).ui;
  const [form, setForm] = useState(() => ({ ...toForm(PRESETS.block_private), sitemaps: "https://example.com/sitemap.xml" }));
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) recordRecent(slug);
  }, [touched, slug]);
  const update = (f: typeof form) => {
    setForm(f);
    setTouched(true);
  };
  const setGroup = (i: number, patch: Partial<GroupForm>) => update({ ...form, groups: form.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  const delayOf = (s: string) => (s.trim() === "" ? null : Number(s));
  const badDelay = form.groups.some((g) => g.delay.trim() !== "" && !(Number(g.delay) >= 0 && Number(g.delay) <= 3600));
  const { text, issues } = buildRobots({
    groups: form.groups.map((g) => ({ agents: lines(g.agents), disallow: lines(g.disallow), allow: lines(g.allow), crawlDelay: delayOf(g.delay) !== null && Number.isFinite(delayOf(g.delay)) ? delayOf(g.delay) : null })),
    sitemaps: lines(form.sitemaps),
  });
  const messagesList = issues.map((i) => format(ui.issues[i.kind], { n: "group" in i ? i.group + 1 : "", path: "path" in i ? i.path : "", url: "url" in i ? i.url : "" }));
  if (badDelay) messagesList.push(ui.badDelay);

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <p className="text-sm font-semibold">{ui.presets}</p>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => (
            <button key={k} type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => update({ ...toForm(PRESETS[k]), sitemaps: form.sitemaps })} data-testid={`robots-preset-${k}`}>
              {ui.presetNames[k]}
            </button>
          ))}
        </div>
      </div>
      {form.groups.map((g, i) => (
        <fieldset key={i} className="card space-y-3 p-4 sm:p-5" data-testid={`robots-group-${i}`}>
          <legend className="sr-only">{format(ui.group, { n: i + 1 })}</legend>
          <div className="flex items-center">
            <p className="text-sm font-semibold" aria-hidden="true">
              {format(ui.group, { n: i + 1 })}
            </p>
            {form.groups.length > 1 && (
              <button type="button" className="btn btn-ghost ml-auto min-h-9 px-2 text-sm" onClick={() => update({ ...form, groups: form.groups.filter((_, j) => j !== i) })} aria-label={format(ui.removeGroup, { n: i + 1 })}>
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-3">
            <Field label={ui.agents} value={g.agents} onChange={(v) => setGroup(i, { agents: v })} testId={`robots-agents-${i}`} multiline hint={ui.agentsHint} />
            <Field label={ui.disallow} value={g.disallow} onChange={(v) => setGroup(i, { disallow: v })} testId={`robots-disallow-${i}`} multiline />
            <Field label={ui.allow} value={g.allow} onChange={(v) => setGroup(i, { allow: v })} testId={`robots-allow-${i}`} multiline />
          </div>
          <div className="max-w-48">
            <Field label={ui.crawlDelay} value={g.delay} onChange={(v) => setGroup(i, { delay: v })} testId={`robots-delay-${i}`} />
          </div>
        </fieldset>
      ))}
      <button type="button" className="btn btn-secondary min-h-9 px-3 text-sm" onClick={() => update({ ...form, groups: [...form.groups, { agents: "", disallow: "", allow: "", delay: "" }] })} data-testid="robots-add-group">
        <Plus size={16} aria-hidden="true" /> {ui.addGroup}
      </button>
      <div className="card space-y-3 p-4 sm:p-5">
        <Field label={ui.sitemaps} value={form.sitemaps} onChange={(v) => update({ ...form, sitemaps: v })} testId="robots-sitemaps" multiline hint={ui.sitemapsHint} />
      </div>
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        <Issues items={messagesList} testId="robots-issues" />
        <Output label="robots.txt" text={text} testId="robots-output" download={{ name: "robots.txt", label: ui.download }} />
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* --------------------------------- hreflang --------------------------------- */

const HREFLANG_EXAMPLE = "en https://example.com/en/page\ntr https://example.com/tr/sayfa\nru https://example.com/ru/stranitsa\nen-GB https://example.co.uk/page";

export function HreflangGeneratorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["hreflang-tag-generator"]).ui;
  const [text, setText] = useState(HREFLANG_EXAMPLE);
  const [xDefault, setXDefault] = useState("https://example.com/en/page");
  const [fmt, setFmt] = useState<HreflangFormat>("html");
  const fmtId = useId();
  const deferred = useDeferredValue(text);
  useEffect(() => {
    if (text !== HREFLANG_EXAMPLE) recordRecent(slug);
  }, [text, slug]);
  const { entries, issues } = parseHreflang(deferred, xDefault);
  const output = writeHreflang(entries, fmt);
  const list = issues.map((i) => {
    const vars = { line: "line" in i ? i.line : "", code: "code" in i ? i.code : "", url: "url" in i ? i.url : "", hint: "hint" in i && i.hint ? i.hint : "" };
    const key = i.kind === "bad_code" && !vars.hint ? "bad_code_nohint" : i.kind;
    // Line 0 is the x-default field.
    return format(i.kind === "bad_url" && i.line === 0 ? ui.issues.bad_default : ui.issues[key], vars);
  });
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <Field label={ui.versions} value={text} onChange={(v) => setText(v.slice(0, input.maxChars))} testId="hl-input" multiline hint={ui.versionsHint} />
        <Field label={ui.xDefault} value={xDefault} onChange={setXDefault} testId="hl-default" hint={ui.xDefaultHint} />
        <div>
          <label htmlFor={fmtId} className="block text-sm font-semibold">
            {ui.format}
          </label>
          <select id={fmtId} className="input mt-1 max-w-64" value={fmt} onChange={(e) => setFmt(e.target.value as HreflangFormat)} data-testid="hl-format">
            {(["html", "header", "sitemap"] as const).map((f) => (
              <option key={f} value={f}>
                {ui.formats[f]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        <Issues items={list} testId="hl-issues" />
        <Output label={ui.output} text={output} testId="hl-output" />
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}
