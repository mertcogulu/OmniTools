"use client";

/** URL parser, query string builder, UTM link builder and tracking-parameter remover. */
import { Plus, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { format, plural } from "@/lib/i18n/format";
import { useI18n } from "@/components/layout/I18nProvider";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { buildUrl, buildUtmUrl, parseUrl, stripTrackingLines, UTM_FIELDS, type UtmField } from "./url";

type Tools = Messages["tools"];

function useRecent(slug: string, changed: boolean) {
  useEffect(() => {
    if (changed) recordRecent(slug);
  }, [changed, slug]);
}

function TextField({ label, value, onChange, testId, placeholder, hint, max }: { label: string; value: string; onChange: (v: string) => void; testId: string; placeholder?: string; hint?: string; max: number }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        className="input mt-1 w-full font-mono text-sm"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.slice(0, max))}
        aria-describedby={hint ? `${id}-hint` : undefined}
        data-testid={testId}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-muted mt-1 text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

function Result({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="card space-y-2 p-4 sm:p-5" aria-live="polite">
      <p className="text-sm font-semibold">{label}</p>
      <div className="flex items-start gap-1">
        <output className="bg-surface-2 block min-w-0 flex-1 rounded-lg p-3 font-mono text-sm [overflow-wrap:anywhere]" data-testid={testId}>
          {value}
        </output>
        <CopyButton text={value} />
      </div>
    </div>
  );
}

export function UrlParserTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Tools["url-parser"]).ui;
  const { locale } = useI18n();
  const initial = "https://shop.example.com:8443/products/blue%20shoes?size=42&color=navy&utm_source=newsletter#reviews";
  const [text, setText] = useState(initial);
  useRecent(slug, text !== initial);
  const p = parseUrl(text);
  const rows: [string, string][] = p
    ? (
        [
          [ui.parts.protocol, p.protocol],
          [ui.parts.username, p.username],
          [ui.parts.password, p.password],
          [ui.parts.hostname, p.hostname],
          [ui.parts.port, p.port ? p.port : p.effectivePort ? format(ui.defaultPort, { port: p.effectivePort }) : ""],
          [ui.parts.origin, p.origin],
          [ui.parts.path, p.pathname],
          [ui.parts.hash, p.hash],
        ] as [string, string][]
      ).filter(([, v]) => v !== "")
    : [];
  const id = useId();

  return (
    <div className="space-y-4">
      <div className="card space-y-2 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.url}
        </label>
        <textarea id={id} className="input min-h-20 w-full resize-y py-2 font-mono text-sm" value={text} onChange={(e) => setText(e.target.value.slice(0, input.maxChars))} spellCheck={false} data-testid="url-input" />
        {text.trim() && !p && <p className="text-danger text-sm">{ui.invalid}</p>}
        {p?.addedScheme && <p className="text-muted text-sm">{ui.addedScheme}</p>}
      </div>
      {p && (
        <>
          <div className="card p-4 sm:p-5">
            <dl className="divide-border divide-y text-sm">
              {rows.map(([label, value]) => (
                <div key={label} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <dt className="text-muted">{label}</dt>
                  <dd className="flex min-w-0 items-center gap-1 font-mono font-semibold [overflow-wrap:anywhere]" data-testid={`url-${label}`}>
                    {value}
                    <CopyButton text={value} />
                  </dd>
                </div>
              ))}
            </dl>
            {p.segments.length > 0 && (
              <div className="mt-3">
                <p className="text-muted text-sm">{ui.segments}</p>
                <ol className="mt-1 flex flex-wrap gap-1.5" data-testid="url-segments">
                  {p.segments.map((s, i) => (
                    <li key={i} className="bg-surface-2 rounded-md px-2 py-0.5 font-mono text-sm">
                      {s}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
          <section className="card overflow-hidden" aria-labelledby={`${id}-q`}>
            <h2 id={`${id}-q`} className="px-4 pt-4 text-sm font-semibold">
              {plural(locale, p.params.length, ui.paramCount)}
            </h2>
            {p.params.length > 0 && (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm" data-testid="url-params">
                  <thead className="bg-surface-2">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {ui.key}
                      </th>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        {ui.value}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="font-mono">
                    {p.params.map((q, i) => (
                      <tr key={i} className="border-border border-t align-top">
                        <td className="px-3 py-1.5 [overflow-wrap:anywhere]">
                          {q.key}
                          {q.tracking && <span className="bg-warning-soft text-warning ml-2 rounded px-1.5 py-0.5 font-sans text-xs font-semibold">{ui.tracking}</span>}
                        </td>
                        <td className="px-3 py-1.5 [overflow-wrap:anywhere]">{q.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="text-muted px-4 py-3 text-xs">{ui.decodedNote}</p>
          </section>
        </>
      )}
    </div>
  );
}

export function QueryBuilderTool({ slug, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Tools["url-query-builder"]).ui;
  const [base, setBase] = useState("https://api.example.com/search");
  const [rows, setRows] = useState([
    { key: "q", value: "blue shoes" },
    { key: "page", value: "2" },
  ]);
  const [touched, setTouched] = useState(false);
  useRecent(slug, touched);
  const url = buildUrl(base, rows);
  const update = (i: number, field: "key" | "value", v: string) => {
    setRows((r) => r.map((row, j) => (j === i ? { ...row, [field]: v.slice(0, 2000) } : row)));
    setTouched(true);
  };

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <TextField
          label={ui.base}
          value={base}
          onChange={(v) => {
            setBase(v);
            setTouched(true);
          }}
          testId="qb-base"
          hint={ui.baseHint}
          max={8000}
        />
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">{ui.params}</legend>
          {rows.map((row, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <input className="input min-w-0 flex-1 font-mono text-sm" aria-label={format(ui.keyN, { n: i + 1 })} value={row.key} onChange={(e) => update(i, "key", e.target.value)} spellCheck={false} data-testid={`qb-key-${i}`} />
              <span aria-hidden="true">=</span>
              <input className="input min-w-0 flex-[2] font-mono text-sm" aria-label={format(ui.valueN, { n: i + 1 })} value={row.value} onChange={(e) => update(i, "value", e.target.value)} spellCheck={false} data-testid={`qb-value-${i}`} />
              <button
                type="button"
                className="btn-ghost size-9 p-0"
                aria-label={format(ui.removeN, { n: i + 1 })}
                onClick={() => {
                  setRows((r) => r.filter((_, j) => j !== i));
                  setTouched(true);
                }}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          <button type="button" className="btn-secondary" onClick={() => rows.length < 100 && setRows((r) => [...r, { key: "", value: "" }])} data-testid="qb-add">
            <Plus className="size-4" aria-hidden="true" />
            {ui.add}
          </button>
        </fieldset>
        {url === null && <p className="text-danger text-sm">{ui.invalidBase}</p>}
      </div>
      {url && <Result label={ui.result} value={url} testId="qb-result" />}
      <p className="text-muted text-xs">{ui.encodingNote}</p>
    </div>
  );
}

export function UtmBuilderTool({ slug, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Tools["utm-link-builder"]).ui;
  const [base, setBase] = useState("https://www.example.com/spring-sale");
  const [values, setValues] = useState<Record<UtmField, string>>({ source: "newsletter", medium: "email", campaign: "spring_sale", term: "", content: "", id: "" });
  const [touched, setTouched] = useState(false);
  useRecent(slug, touched);
  const url = buildUtmUrl(base, values);
  const upper = UTM_FIELDS.some((f) => /[A-ZÇĞİÖŞÜ]/.test(values[f]));
  const missing = (["source", "medium", "campaign"] as const).filter((f) => !values[f].trim());

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <TextField
          label={ui.base}
          value={base}
          onChange={(v) => {
            setBase(v);
            setTouched(true);
          }}
          testId="utm-base"
          max={8000}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {UTM_FIELDS.map((f) => (
            <TextField
              key={f}
              label={`${ui.fields[f].label}${f === "source" || f === "medium" || f === "campaign" ? " *" : ""}`}
              value={values[f]}
              onChange={(v) => {
                setValues((s) => ({ ...s, [f]: v }));
                setTouched(true);
              }}
              testId={`utm-${f}`}
              placeholder={ui.fields[f].example}
              hint={`utm_${f}`}
              max={500}
            />
          ))}
        </div>
        {base.trim() !== "" && url === null && <p className="text-danger text-sm">{ui.invalidBase}</p>}
        {missing.length > 0 && <p className="text-warning text-sm">{format(ui.missing, { fields: missing.map((f) => ui.fields[f].label).join(", ") })}</p>}
        {upper && (
          <p className="text-muted text-sm" data-testid="utm-case">
            {ui.caseNote}
          </p>
        )}
      </div>
      {url && <Result label={ui.result} value={url} testId="utm-result" />}
    </div>
  );
}

export function RemoveUtmTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Tools["remove-utm-parameters"]).ui;
  const { locale } = useI18n();
  const initial = "https://www.example.com/article?id=12&utm_source=twitter&utm_medium=social&fbclid=IwAR0abc";
  const [text, setText] = useState(initial);
  const [all, setAll] = useState(false);
  const id = useId();
  useRecent(slug, text !== initial || all);
  const r = stripTrackingLines(text, all ? "tracking" : "utm");

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.urls}
        </label>
        <textarea id={id} className="input min-h-28 w-full resize-y py-2 font-mono text-sm" value={text} onChange={(e) => setText(e.target.value.slice(0, input.maxChars))} spellCheck={false} data-testid="rm-input" />
        <p className="text-muted text-xs">{ui.hint}</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="accent-[var(--color-accent)] mt-0.5 size-4" checked={all} onChange={(e) => setAll(e.target.checked)} data-testid="rm-all" />
          <span>{ui.alsoTrackers}</span>
        </label>
      </div>
      {text.trim() && (
        <>
          <p className="text-sm" data-testid="rm-summary" aria-live="polite">
            {r.urls === 0 ? ui.noUrls : format(plural(locale, r.removed, ui.summary), { changed: r.changed, urls: r.urls })}
          </p>
          {r.urls > 0 && <Result label={ui.result} value={r.text} testId="rm-result" />}
        </>
      )}
    </div>
  );
}
