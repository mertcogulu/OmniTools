"use client";

/** XML sitemap generator, HTML meta tag generator and canonical URL builder. */
import { CircleX } from "lucide-react";
import { useDeferredValue, useEffect, useId, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { canonicalizeAll, DEFAULT_CANONICAL, type CanonicalOptions } from "./canonical";
import { buildMeta, DESCRIPTION_MAX, metaIssues, TITLE_MAX, type MetaInput } from "./meta";
import { Field, Issues, Output } from "./SeoTools";
import { buildSitemap, CHANGEFREQ, MAX_SITEMAP_URLS, type Changefreq } from "./sitemap";

type Tools = Messages["tools"];

function useRecent(slug: string, used: boolean) {
  useEffect(() => {
    if (used) recordRecent(slug);
  }, [used, slug]);
}

function Select({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 max-w-72" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}>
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
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

/* --------------------------------- Sitemap --------------------------------- */

const SITEMAP_EXAMPLE = "https://example.com/\nhttps://example.com/about\nhttps://example.com/blog/first-post\nhttps://example.com/contact";

export function SitemapGeneratorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["sitemap-xml-generator"]).ui;
  const { locale } = useI18n();
  const [text, setText] = useState(SITEMAP_EXAMPLE);
  const [lastmod, setLastmod] = useState("");
  const [changefreq, setChangefreq] = useState<Changefreq | "">("");
  const [priority, setPriority] = useState("");
  const dateId = useId();
  const deferred = useDeferredValue(text);
  useRecent(slug, text !== SITEMAP_EXAMPLE);
  const { xml, urls, issues } = buildSitemap(deferred, { lastmod, changefreq, priority });
  const list = issues.map((i) =>
    format(ui.issues[i.kind], { line: "line" in i ? i.line : "", url: "url" in i ? i.url : "", host: "host" in i ? i.host : "", count: "count" in i ? i.count.toLocaleString(locale) : "", max: MAX_SITEMAP_URLS.toLocaleString(locale) }),
  );
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <Field label={ui.urls} value={text} onChange={(v) => setText(v.slice(0, input.maxChars))} testId="sm-input" multiline hint={ui.urlsHint} />
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <div>
            <label htmlFor={dateId} className="block text-sm font-semibold">
              {ui.lastmod}
            </label>
            <input id={dateId} type="date" className="input mt-1" value={lastmod} onChange={(e) => setLastmod(e.target.value)} data-testid="sm-lastmod" />
          </div>
          <Select label="changefreq" value={changefreq} onChange={(v) => setChangefreq(v as Changefreq | "")} options={[["", ui.none], ...CHANGEFREQ.map((c) => [c, c] as [string, string])]} testId="sm-changefreq" />
          <Select label="priority" value={priority} onChange={setPriority} options={[["", ui.none], ...["1.0", "0.9", "0.8", "0.7", "0.6", "0.5", "0.4", "0.3", "0.2", "0.1", "0.0"].map((p) => [p, p] as [string, string])]} testId="sm-priority" />
        </div>
        <p className="text-muted text-xs">{ui.optionalNote}</p>
      </div>
      <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
        <p className="text-sm" data-testid="sm-summary">
          {plural(locale, urls.length, ui.count)}
        </p>
        <Issues items={list} testId="sm-issues" />
        <Output label="sitemap.xml" text={xml} testId="sm-output" download={{ name: "sitemap.xml", label: ui.download, type: "application/xml;charset=utf-8" }} />
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* -------------------------------- Meta tags -------------------------------- */

const META_EXAMPLE: MetaInput = {
  title: "Handmade ceramic mugs | Clay & Co.",
  description: "Hand-thrown stoneware mugs, glazed in small batches and dishwasher safe. Free shipping on orders over €50.",
  url: "https://example.com/mugs",
  image: "https://example.com/images/mugs-1200x630.jpg",
  imageAlt: "Three blue ceramic mugs on a wooden table",
  siteName: "Clay & Co.",
  locale: "en_US",
  type: "website",
  card: "summary_large_image",
  index: true,
  follow: true,
  twitter: "",
};

function Counter({ n, max, testId }: { n: number; max: number; testId: string }) {
  return (
    <span className={`text-xs tabular-nums ${n > max ? "text-warning" : "text-muted"}`} data-testid={testId}>
      {n} / {max}
    </span>
  );
}

function Preview({ m, ui }: { m: MetaInput; ui: Tools["html-meta-tag-generator"]["ui"] }) {
  let host = "";
  try {
    host = new URL(m.url).host;
  } catch {
    host = m.url;
  }
  const cut = (s: string, n: number) => {
    const chars = [...s.replace(/\s+/g, " ").trim()];
    return chars.length > n ? chars.slice(0, n - 1).join("") + "…" : chars.join("");
  };
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {/* min-w-0: long unbroken titles must truncate, not widen the page. */}
      <div className="min-w-0">
        <p className="text-muted mb-1 text-xs font-semibold">{ui.searchPreview}</p>
        <div className="border-border rounded-xl border p-3" data-testid="meta-search-preview">
          <p className="text-muted truncate text-xs">{host || "example.com"}</p>
          <p className="truncate text-lg text-[#1a0dab] dark:text-[#8ab4f8]">{cut(m.title, TITLE_MAX) || ui.noTitle}</p>
          <p className="text-muted text-sm [overflow-wrap:anywhere]">{cut(m.description, DESCRIPTION_MAX)}</p>
        </div>
      </div>
      <div className="min-w-0">
        <p className="text-muted mb-1 text-xs font-semibold">{ui.sharePreview}</p>
        <div className="border-border overflow-hidden rounded-xl border" data-testid="meta-share-preview">
          {/* The image is not loaded: previews stay offline and nothing is fetched. */}
          <div className="bg-surface-2 text-muted flex aspect-[1.91/1] items-center justify-center p-2 text-center text-xs [overflow-wrap:anywhere]">{m.image.trim() ? m.image.trim() : ui.noImage}</div>
          <div className="p-3">
            <p className="text-muted truncate text-xs uppercase">{host}</p>
            <p className="truncate font-semibold">{m.title.trim() || ui.noTitle}</p>
            <p className="text-muted line-clamp-2 text-sm [overflow-wrap:anywhere]">{m.description}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MetaTagGeneratorTool({ slug, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["html-meta-tag-generator"]).ui;
  const [m, setM] = useState<MetaInput>(META_EXAMPLE);
  useRecent(slug, m !== META_EXAMPLE);
  const set = <K extends keyof MetaInput>(k: K) => (v: MetaInput[K]) => setM((x) => ({ ...x, [k]: v }));
  const issues = metaIssues(m).map((k) => format(ui.issues[k], { title: TITLE_MAX, min: 70, max: DESCRIPTION_MAX }));
  const titleLen = [...m.title.replace(/\s+/g, " ").trim()].length;
  const descLen = [...m.description.replace(/\s+/g, " ").trim()].length;
  const withCounter = (node: ReactNode, counter: ReactNode) => (
    <div className="relative">
      {node}
      <div className="mt-0.5 text-right">{counter}</div>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        {withCounter(<Field label={ui.fields.title} value={m.title} onChange={set("title")} testId="meta-title" />, <Counter n={titleLen} max={TITLE_MAX} testId="meta-title-count" />)}
        {withCounter(<Field label={ui.fields.description} value={m.description} onChange={set("description")} testId="meta-description" multiline />, <Counter n={descLen} max={DESCRIPTION_MAX} testId="meta-description-count" />)}
        <div className="flex flex-wrap gap-3">
          <Field label={ui.fields.url} value={m.url} onChange={set("url")} testId="meta-url" hint={ui.hints.url} />
          <Field label={ui.fields.siteName} value={m.siteName} onChange={set("siteName")} testId="meta-site" />
        </div>
        <div className="flex flex-wrap gap-3">
          <Field label={ui.fields.image} value={m.image} onChange={set("image")} testId="meta-image" hint={ui.hints.image} />
          <Field label={ui.fields.imageAlt} value={m.imageAlt} onChange={set("imageAlt")} testId="meta-image-alt" />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Select label="og:type" value={m.type} onChange={(v) => set("type")(v as MetaInput["type"])} options={(["website", "article", "product", "profile"] as const).map((t) => [t, t])} testId="meta-type" />
          <Select label="twitter:card" value={m.card} onChange={(v) => set("card")(v as MetaInput["card"])} options={[["summary_large_image", ui.cards.summary_large_image], ["summary", ui.cards.summary]]} testId="meta-card" />
          <div className="max-w-40">
            <Field label={ui.fields.locale} value={m.locale} onChange={set("locale")} testId="meta-locale" placeholder="tr_TR" />
          </div>
          <div className="max-w-48">
            <Field label={ui.fields.twitter} value={m.twitter} onChange={set("twitter")} testId="meta-twitter" placeholder="@" />
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5">
          <Check label={ui.index} checked={m.index} onChange={set("index")} testId="meta-index" />
          <Check label={ui.follow} checked={m.follow} onChange={set("follow")} testId="meta-follow" />
        </div>
      </div>
      <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
        <Preview m={m} ui={ui} />
        <Issues items={issues} testId="meta-issues" />
        <Output label={ui.output} text={buildMeta(m)} testId="meta-output" />
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}

/* -------------------------------- Canonical -------------------------------- */

const CANONICAL_EXAMPLE = "http://WWW.Example.com:80/shop/index.html?id=42&utm_source=newsletter&fbclid=abc#reviews\nhttps://example.com/Blog/Post/";

export function CanonicalUrlTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Tools["canonical-url-builder"]).ui;
  const [text, setText] = useState(CANONICAL_EXAMPLE);
  const [o, setO] = useState<CanonicalOptions>(DEFAULT_CANONICAL);
  const [tag, setTag] = useState(false);
  const deferred = useDeferredValue(text);
  useRecent(slug, text !== CANONICAL_EXAMPLE);
  const results = canonicalizeAll(deferred, o);
  const output = results
    .filter((r) => r.ok)
    .map((r) => (r.ok ? (tag ? `<link rel="canonical" href="${r.url.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" />` : r.url) : ""))
    .join("\n");
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <Field label={ui.urls} value={text} onChange={(v) => setText(v.slice(0, input.maxChars))} testId="cn-input" multiline hint={ui.urlsHint} />
        <div className="flex flex-wrap items-end gap-3">
          <Select label={ui.www} value={o.www} onChange={(v) => setO({ ...o, www: v as CanonicalOptions["www"] })} options={(["keep", "remove", "add"] as const).map((k) => [k, ui.wwwOptions[k]])} testId="cn-www" />
          <Select label={ui.slash} value={o.slash} onChange={(v) => setO({ ...o, slash: v as CanonicalOptions["slash"] })} options={(["keep", "remove", "add"] as const).map((k) => [k, ui.slashOptions[k]])} testId="cn-slash" />
          <Select label={ui.query} value={o.query} onChange={(v) => setO({ ...o, query: v as CanonicalOptions["query"] })} options={(["tracking", "keep", "all"] as const).map((k) => [k, ui.queryOptions[k]])} testId="cn-query" />
        </div>
        <div className="flex flex-wrap gap-x-5">
          <Check label={ui.https} checked={o.https} onChange={(v) => setO({ ...o, https: v })} testId="cn-https" />
          <Check label={ui.dropIndex} checked={o.dropIndex} onChange={(v) => setO({ ...o, dropIndex: v })} testId="cn-index" />
          <Check label={ui.sortQuery} checked={o.sortQuery} onChange={(v) => setO({ ...o, sortQuery: v })} testId="cn-sort" />
          <Check label={ui.lowerPath} checked={o.lowerPath} onChange={(v) => setO({ ...o, lowerPath: v })} testId="cn-lower" />
          <Check label={ui.asTag} checked={tag} onChange={setTag} testId="cn-tag" />
        </div>
      </div>
      {results.length > 0 && (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <ul className="space-y-2 text-sm" data-testid="cn-results">
            {results.map((r, i) => (
              <li key={`${i}-${r.input}`} className="border-border border-b pb-2 last:border-0" data-testid="cn-row">
                <p className="text-muted font-mono text-xs [overflow-wrap:anywhere]">{r.input}</p>
                {r.ok ? (
                  <>
                    <p className="font-mono [overflow-wrap:anywhere]">{r.url}</p>
                    <p className="text-muted text-xs">{r.changes.length ? r.changes.map((c) => ui.changes[c]).join(" · ") : ui.unchanged}</p>
                  </>
                ) : (
                  <p className="text-danger flex items-center gap-1">
                    <CircleX size={14} aria-hidden="true" /> {ui.invalid}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {output && <Output label={ui.output} text={output} testId="cn-output" />}
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}
