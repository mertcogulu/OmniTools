"use client";

/** MAC address validator, URL slug generator, HTTP header formatter and cookie inspector. */
import { CircleAlert, CircleCheck, CircleX, Info, TriangleAlert } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton, NumberField } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { cookieIssues, expiry, inspectCookies, ISSUE_LEVEL, type SetCookie } from "./cookies";
import { formatHeaders, parseHeaders, securityCheck, SECURITY_HEADERS, type FormatOptions } from "./headers";
import { parseMacs, type MacNotation } from "./mac";
import { DEFAULT_SLUG, slugify, type SlugOptions } from "./slug";

type T<K extends keyof Messages["tools"]> = Messages["tools"][K]["ui"];

function useText(slug: string, example: string, max: number) {
  const [text, setText] = useState(example);
  useEffect(() => {
    if (text !== example) recordRecent(slug);
  }, [text, slug, example]);
  return [text, (v: string) => setText(v.slice(0, max)), useDeferredValue(text)] as const;
}

function InputCard({ label, value, onChange, testId, hint, rows = "min-h-32", children }: { label: string; value: string; onChange: (v: string) => void; testId: string; hint?: string; rows?: string; children?: ReactNode }) {
  const id = useId();
  return (
    <div className="card space-y-3 p-4 sm:p-5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <textarea id={id} className={`input ${rows} w-full resize-y py-2 font-mono text-sm`} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-testid={testId} />
      {hint && <p className="text-muted text-xs">{hint}</p>}
      {children}
    </div>
  );
}

function Select({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 max-w-64" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

function OutputBox({ label, text, testId, tall }: { label: string; text: string; testId: string; tall?: boolean }) {
  const id = useId();
  return (
    <div>
      <div className="flex items-center gap-2">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <span className="ml-auto">
          <CopyButton text={text} />
        </span>
      </div>
      <textarea id={id} readOnly className={`input mt-1 ${tall ? "min-h-48" : "min-h-24"} w-full resize-y py-2 font-mono text-sm`} value={text} data-testid={testId} />
    </div>
  );
}

/* ---------------------------------- MAC ---------------------------------- */

const MAC_EXAMPLE = "00:1A:2B:3C:4D:5E\nda-a1-19-00-00-01\n0100.5e00.00fb\nFF:FF:FF:FF:FF:FF\n00:1A:2B:3C:4D";

export function MacValidatorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["mac-address-validator"]).ui;
  const { locale } = useI18n();
  const [text, setText, deferred] = useText(slug, MAC_EXAMPLE, input.maxChars);
  const [notation, setNotation] = useState<MacNotation>("colon");
  const results = useMemo(() => parseMacs(deferred), [deferred]);
  const valid = results.filter((r) => r.ok).length;
  const output = results.map((r) => (r.ok ? r.formats[notation] : "")).filter(Boolean).join("\n");
  return (
    <div className="space-y-4">
      <InputCard label={ui.input} value={text} onChange={setText} testId="mac-input" hint={ui.hint}>
        <Select label={ui.notation} value={notation} onChange={(v) => setNotation(v as MacNotation)} options={(["colon", "hyphen", "dot", "bare"] as const).map((n) => [n, ui.notations[n]])} testId="mac-format" />
      </InputCard>
      {results.length > 0 && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-sm" data-testid="mac-summary">
            {format(ui.summary, { valid: plural(locale, valid, ui.validCount), invalid: plural(locale, results.length - valid, ui.invalidCount) })}
          </p>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={ui.input}>
            <table className="w-full text-sm">
              <thead className="bg-surface-2">
                <tr>
                  {[ui.columns.input, ui.columns.result, ui.columns.type, ui.columns.admin, ui.columns.oui].map((h) => (
                    <th key={h} scope="col" className="px-3 py-2 text-left font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={`${i}-${r.input}`} className="border-border border-t align-top" data-testid="mac-row">
                    <td className="max-w-[24ch] px-3 py-1.5 font-mono break-all sm:whitespace-nowrap">{r.input}</td>
                    {r.ok ? (
                      <>
                        <td className="text-success px-3 py-1.5 font-mono whitespace-nowrap">
                          <CircleCheck size={14} aria-hidden="true" className="mr-1 inline" />
                          <span className="sr-only">{ui.valid} </span>
                          {r.formats[notation]}
                        </td>
                        <td className="px-3 py-1.5">{r.broadcast ? ui.types.broadcast : r.zero ? ui.types.zero : r.multicast ? ui.types.multicast : ui.types.unicast}</td>
                        {/* The administration bit means nothing for the broadcast and all-zero addresses. */}
                        <td className="px-3 py-1.5">
                          {r.broadcast || r.zero ? "—" : r.local ? ui.admin.local : ui.admin.universal}
                          {r.local && !r.multicast && <span className="text-muted block text-xs">{ui.randomHint}</span>}
                        </td>
                        <td className="px-3 py-1.5 font-mono whitespace-nowrap">{r.local || r.broadcast || r.zero ? "—" : r.oui}</td>
                      </>
                    ) : (
                      <td colSpan={4} className="text-danger px-3 py-1.5">
                        <CircleX size={14} aria-hidden="true" className="mr-1 inline" />
                        {ui.errors[r.error]}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {output && <OutputBox label={ui.output} text={output} testId="mac-output" />}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

/* --------------------------------- Slugs --------------------------------- */

const SLUG_EXAMPLE = "10 Tips for Better Sleep in 2026!\nİstanbul'da Gezilecek En Güzel 15 Yer\nКак выбрать ноутбук: полное руководство";

export function SlugGeneratorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["url-slug-generator"]).ui;
  const { locale } = useI18n();
  const [text, setText, deferred] = useText(slug, SLUG_EXAMPLE, input.maxChars);
  const [o, setO] = useState<SlugOptions>(DEFAULT_SLUG);
  const [max, setMax] = useState("");
  const opts = { ...o, maxLength: Math.max(0, Math.floor(Number(max) || 0)) };
  const results = deferred.split(/\r?\n/).map((l) => (l.trim() ? slugify(l, opts) : { slug: "", dropped: 0 }));
  const output = results.map((r) => r.slug).join("\n").replace(/\n+$/, "");
  const dropped = results.reduce((s, r) => s + r.dropped, 0);
  return (
    <div className="space-y-4">
      <InputCard label={ui.input} value={text} onChange={setText} testId="slug-input" hint={ui.hint}>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <Select label={ui.separator} value={o.separator} onChange={(v) => setO({ ...o, separator: v as "-" | "_" })} options={[["-", ui.separators.hyphen], ["_", ui.separators.underscore]]} testId="slug-sep" />
          <NumberField label={ui.maxLength} value={max} onChange={setMax} testId="slug-max" className="w-28" />
          <Check label={ui.lowercase} checked={o.lowercase} onChange={(v) => setO({ ...o, lowercase: v })} testId="slug-lower" />
          <Check label={ui.unicode} checked={o.unicode} onChange={(v) => setO({ ...o, unicode: v })} testId="slug-unicode" />
        </div>
      </InputCard>
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        <OutputBox label={ui.output} text={output} testId="slug-output" />
        {dropped > 0 && (
          <p className="text-warning text-sm" data-testid="slug-dropped">
            {plural(locale, dropped, ui.dropped)}
          </p>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* -------------------------------- Headers -------------------------------- */

const HEADER_EXAMPLE = `HTTP/2 200
content-type: text/html; charset=utf-8
cache-control: max-age=0, private
strict-transport-security: max-age=63072000; includeSubDomains; preload
x-content-type-options: nosniff
set-cookie: session=abc123; Path=/; Secure; HttpOnly; SameSite=Lax
set-cookie: theme=dark; Path=/; Max-Age=31536000
vary: Accept-Encoding
server: example`;

export function HeaderFormatterTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["http-header-formatter"]).ui;
  const { locale } = useI18n();
  const [text, setText, deferred] = useText(slug, HEADER_EXAMPLE, input.maxChars);
  const [o, setO] = useState<FormatOptions>({ output: "text", nameCase: "canonical", sort: false, dropPseudo: true });
  const parsed = useMemo(() => parseHeaders(deferred), [deferred]);
  const output = parsed.headers.length ? formatHeaders(parsed, o) : "";
  const sec = securityCheck(parsed);
  return (
    <div className="space-y-4">
      <InputCard label={ui.input} value={text} onChange={setText} testId="hdr-input" hint={ui.hint} rows="min-h-48">
        <div className="flex flex-wrap items-end gap-x-5 gap-y-2">
          <Select label={ui.outputFormat} value={o.output} onChange={(v) => setO({ ...o, output: v as FormatOptions["output"] })} options={(["text", "json", "curl", "fetch"] as const).map((k) => [k, ui.outputs[k]])} testId="hdr-output-format" />
          <Select label={ui.nameCase} value={o.nameCase} onChange={(v) => setO({ ...o, nameCase: v as FormatOptions["nameCase"] })} options={(["canonical", "lower", "keep"] as const).map((k) => [k, ui.cases[k]])} testId="hdr-case" />
          <Check label={ui.sort} checked={o.sort} onChange={(v) => setO({ ...o, sort: v })} testId="hdr-sort" />
          <Check label={ui.dropPseudo} checked={o.dropPseudo} onChange={(v) => setO({ ...o, dropPseudo: v })} testId="hdr-pseudo" />
        </div>
      </InputCard>
      {deferred.trim() && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-sm" data-testid="hdr-summary">
            {plural(locale, parsed.headers.length, ui.count)} · {ui.kinds[parsed.kind]}
            {parsed.startLine && <span className="text-muted"> · {parsed.startLine}</span>}
          </p>
          {parsed.problems.length > 0 && (
            <ul className="text-warning space-y-1 text-sm" data-testid="hdr-problems">
              {parsed.problems.slice(0, 20).map((p, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <TriangleAlert size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                  {format(ui.problems[p.kind], { line: p.line, name: p.name ?? "" })}
                </li>
              ))}
            </ul>
          )}
          {output && <OutputBox label={ui.output} text={output} testId="hdr-output" tall />}
          {parsed.kind === "response" && (
            <div data-testid="hdr-security">
              <h2 className="text-sm font-semibold">{ui.securityTitle}</h2>
              <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
                {SECURITY_HEADERS.map((h) => (
                  <li key={h} className={`flex items-start gap-1.5 ${sec[h] ? "text-success" : "text-muted"}`} data-testid={`hdr-sec-${h}`} data-present={sec[h]}>
                    {sec[h] ? <CircleCheck size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> : <CircleX size={14} aria-hidden="true" className="mt-0.5 shrink-0" />}
                    <span>
                      <span className="sr-only">{sec[h] ? ui.present : ui.missing}: </span>
                      {ui.security[h]}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-muted mt-1 text-xs">{ui.securityNote}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Cookies -------------------------------- */

const COOKIE_EXAMPLE = `Set-Cookie: session=8f2a91c4; Path=/; Secure; HttpOnly; SameSite=Lax
Set-Cookie: tracker=xyz; Domain=.example.com; SameSite=None; Max-Age=63072000
Set-Cookie: __Host-csrf=k3y; Path=/; Secure; SameSite=Strict`;

const LEVEL_ICON = { error: CircleAlert, warn: TriangleAlert, info: Info } as const;
const LEVEL_STYLE = { error: "text-danger", warn: "text-warning", info: "text-muted" } as const;

function CookieCard({ c, ui, now }: { c: SetCookie; ui: T<"cookie-attribute-inspector">; now: number }) {
  const { locale } = useI18n();
  const id = useId();
  const e = expiry(c, now);
  const issues = cookieIssues(c, now);
  const date = (d: Date) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(d);
  const yes = (b: boolean) => (b ? ui.yes : ui.no);
  const rows: [string, ReactNode][] = [
    [ui.attrs.value, <span key="v" className="font-mono [overflow-wrap:anywhere]">{c.value || "—"}</span>],
    [ui.attrs.expires, <span key="e" data-testid="ck-expiry">{e.kind === "session" ? ui.session : e.kind === "delete" ? ui.deleted : `${date(e.date)} (${e.from === "max-age" ? "Max-Age" : "Expires"})`}</span>],
    [ui.attrs.domain, c.domain ?? ui.hostOnly],
    [ui.attrs.path, c.path ?? ui.defaultPath],
    ["Secure", yes(c.secure)],
    ["HttpOnly", yes(c.httpOnly)],
    ["SameSite", c.sameSite ?? (c.sameSiteRaw === null ? ui.sameSiteDefault : c.sameSiteRaw)],
    ["Partitioned", yes(c.partitioned)],
    ...(c.priority ? [["Priority", c.priority] as [string, ReactNode]] : []),
    ...(c.unknown.length ? [[ui.attrs.unknown, <span key="u" className="font-mono">{c.unknown.join("; ")}</span>] as [string, ReactNode]] : []),
  ];
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-labelledby={id} data-testid="ck-card">
      <h2 id={id} className="font-mono font-semibold [overflow-wrap:anywhere]" data-testid="ck-name">
        {c.name || ui.noName}
      </h2>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {issues.length > 0 && (
        <ul className="space-y-1 text-sm">
          {issues.map((k) => {
            const level = ISSUE_LEVEL[k];
            const Icon = LEVEL_ICON[level];
            return (
              <li key={k} className={`flex items-start gap-1.5 ${LEVEL_STYLE[level]}`} data-testid={`ck-issue-${k}`}>
                <Icon size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
                <span>
                  <span className="sr-only">{ui.levels[level]}: </span>
                  {format(ui.issues[k], { days: 400 })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function CookieInspectorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["cookie-attribute-inspector"]).ui;
  const { locale } = useI18n();
  const [text, setText, deferred] = useText(slug, COOKIE_EXAMPLE, input.maxChars);
  // Expiry is computed against the moment the page opened.
  const [now] = useState(() => Date.now());
  const result = useMemo(() => inspectCookies(deferred), [deferred]);
  return (
    <div className="space-y-4">
      <InputCard label={ui.input} value={text} onChange={setText} testId="ck-input" hint={ui.hint} />
      {result.kind === "set-cookie" && (
        <>
          <p className="text-sm" data-testid="ck-summary" aria-live="polite">
            {plural(locale, result.cookies.length, ui.count)}
          </p>
          {result.cookies.map((c) => (
            <CookieCard key={`${c.line}-${c.name}`} c={c} ui={ui} now={now} />
          ))}
        </>
      )}
      {result.kind === "cookie" && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-sm" data-testid="ck-summary">
            {plural(locale, result.pairs.length, ui.count)} · {ui.requestHeader}
          </p>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={ui.requestHeader}>
            <table className="w-full text-sm" data-testid="ck-pairs">
              <thead className="bg-surface-2">
                <tr>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">
                    {ui.attrs.name}
                  </th>
                  <th scope="col" className="px-3 py-2 text-left font-semibold">
                    {ui.attrs.value}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.pairs.map((p, i) => (
                  <tr key={i} className="border-border border-t align-top" data-testid="ck-pair-row">
                    <td className="px-3 py-1.5 font-mono">
                      {p.name || ui.noName}
                      {p.duplicate && <span className="text-warning block text-xs">{ui.duplicate}</span>}
                    </td>
                    <td className="px-3 py-1.5 font-mono [overflow-wrap:anywhere]">{p.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-muted text-xs">{ui.requestNote}</p>
        </div>
      )}
      {result.kind !== "empty" && <p className="text-muted text-xs">{ui.note}</p>}
    </div>
  );
}
