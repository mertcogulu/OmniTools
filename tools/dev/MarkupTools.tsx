"use client";

/** HTML formatter, HTML minifier, SQL formatter and Markdown preview: paste or open a file, live result. */
import { CircleAlert, Download } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { CopyButton } from "@/tools/math/fields";
import { TextBox, useTextBox } from "@/tools/text/TextBox";
import type { ToolUiProps } from "@/tools/types";
import { Output } from "@/tools/web/SeoTools";
import { formatHtml, formatSql, htmlStats, HtmlSyntaxError, minifyHtml, renderMarkdown, type SqlFormatOptions } from "./markup";

type Ui = Record<string, string> & { errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const bytes = (s: string) => new TextEncoder().encode(s).length;

function Check({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId: string }) {
  return (
    <label className="flex min-h-10 items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      {label}
    </label>
  );
}

function Select<T extends string>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][]; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1" value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

const toIndent = (v: string) => (v === "tab" ? "tab" : (Number(v) as 2 | 4));

/* ---------- T237 / T241 HTML ---------- */

const HTML_EXAMPLE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Example page</title>
<style> body { font-family : system-ui , sans-serif ; margin : 0 } </style></head>
<body><!-- Main navigation --><nav class="top"><a href="/">Home</a> <a href="/about">About</a></nav>
<main><h1>Hello,   <em>world</em>!</h1><p>This paragraph has    extra   spaces
and a line break.</p><ul><li>First<li>Second</ul>
<pre>  preformatted   text
    stays as is</pre></main></body></html>`;

export const HtmlFormatterTool = (p: ToolUiProps<TextInputSpec>) => <HtmlScreen mode="format" {...p} />;
export const HtmlMinifierTool = (p: ToolUiProps<TextInputSpec>) => <HtmlScreen mode="minify" {...p} />;

function HtmlScreen({ mode, slug, input, messages }: ToolUiProps<TextInputSpec> & { mode: "format" | "minify" }) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const box = useTextBox(slug, input.maxChars, HTML_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [indent, setIndent] = useState("2");
  const [width, setWidth] = useState("100");
  const [comments, setComments] = useState(true);
  const [styles, setStyles] = useState(true);
  const nf = new Intl.NumberFormat(locale);

  const result = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const out = mode === "format" ? formatHtml(text, { indent: toIndent(indent), lineWidth: Number(width) }) : minifyHtml(text, { removeComments: comments, minifyStyles: styles });
      return { ok: true as const, out, stats: htmlStats(text) };
    } catch (e) {
      if (e instanceof HtmlSyntaxError) return { ok: false as const, reason: e.reason, line: e.line };
      throw e;
    }
  }, [text, mode, indent, width, comments, styles]);

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-64" mono />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        {mode === "format" ? (
          <>
            <Select label={ui.indent!} value={indent} onChange={setIndent} options={[["2", ui.indent2!], ["4", ui.indent4!], ["tab", ui.tab!]]} testId="html-indent" />
            <Select label={ui.width!} value={width} onChange={setWidth} options={["80", "100", "120", "160"].map((w) => [w, format(ui.widthOption!, { n: w })])} testId="html-width" />
          </>
        ) : (
          <>
            <Check label={ui.removeComments!} checked={comments} onChange={setComments} testId="html-comments" />
            <Check label={ui.minifyStyles!} checked={styles} onChange={setStyles} testId="html-styles" />
          </>
        )}
      </div>
      {result && (
        <div className="card space-y-3 p-4" aria-live="polite">
          {!result.ok ? (
            <p role="alert" className="text-danger flex items-start gap-2 font-semibold" data-testid="html-error">
              <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
              {format(ui.errorAt!, { line: nf.format(result.line) })} {ui.errors?.[result.reason]}
            </p>
          ) : (
            <>
              <p className="text-sm" data-testid="html-summary">
                {format(ui.summary!, { elements: nf.format(result.stats.elements), comments: nf.format(result.stats.comments) })}
                {mode === "minify" &&
                  ` · ${format(ui.saved!, {
                    before: formatBytes(bytes(text), locale),
                    after: formatBytes(bytes(result.out), locale),
                    percent: nf.format(Math.max(0, Math.round((1 - bytes(result.out) / Math.max(1, bytes(text))) * 100))),
                  })}`}
              </p>
              <Output label={ui.output!} text={result.out} testId="html-output" download={{ name: mode === "format" ? "page.html" : "page.min.html", label: common.actions.download, type: "text/html;charset=utf-8" }} />
              <p className="text-muted text-xs">{ui.note}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- T240 SQL ---------- */

const SQL_EXAMPLE = `select c.id, c.name, count(o.id) as orders, sum(o.total) as revenue from customers c left join orders o on o.customer_id = c.id where c.created_at >= '2026-01-01' and c.country in ('TR', 'DE') and o.status <> 'cancelled' group by c.id, c.name having count(o.id) > 2 order by revenue desc limit 20;
update products set price = price * 1.1, updated_at = now() where category_id in (select id from categories where name = 'Books');`;

export function SqlFormatterTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { common } = useI18n();
  const box = useTextBox(slug, input.maxChars, SQL_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [indent, setIndent] = useState("2");
  const [kcase, setKcase] = useState<SqlFormatOptions["keywordCase"]>("upper");
  const out = useMemo(() => (text.trim() ? formatSql(text, { indent: toIndent(indent), keywordCase: kcase }) : ""), [text, indent, kcase]);

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-56" mono />
      <div className="card flex flex-wrap items-end gap-x-5 gap-y-3 p-4">
        <Select label={ui.indent!} value={indent} onChange={setIndent} options={[["2", ui.indent2!], ["4", ui.indent4!], ["tab", ui.tab!]]} testId="sql-indent" />
        <Select label={ui.keywordCase!} value={kcase} onChange={setKcase} options={[["upper", "SELECT"], ["lower", "select"], ["preserve", ui.preserve!]]} testId="sql-case" />
      </div>
      {out && (
        <div className="card space-y-3 p-4" aria-live="polite">
          <Output label={ui.output!} text={out} testId="sql-output" download={{ name: "query.sql", label: common.actions.download, type: "application/sql;charset=utf-8" }} />
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

/* ---------- T248 Markdown preview ---------- */

const MD_EXAMPLE = `# Project notes

Markdown turns **plain text** into formatted pages. Write *emphasis*, \`inline code\` and [links](https://example.com).

## Checklist

- [x] Write the outline
- [ ] Add screenshots
- [ ] Share with the team

## Steps

1. Install the dependencies
2. Run the tests
   - unit tests
   - browser tests

> Tip: end a line with a backslash\\
> to start a new line.

| Tool | Runs in | Price |
|:-----|:-------:|------:|
| Tulyra | browser | free |

\`\`\`js
const greet = (name) => \`Hello, \${name}!\`;
\`\`\`

~~Old idea~~ replaced by a better one.`;

const PROSE =
  "space-y-3 leading-relaxed [overflow-wrap:anywhere] [&_a]:text-[var(--color-accent)] [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-[var(--color-border)] [&_blockquote]:pl-4 [&_blockquote]:text-[var(--color-muted)] [&_code]:rounded [&_code]:bg-[var(--color-surface-2)] [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:mt-5 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:font-semibold [&_hr]:border-[var(--color-border)] [&_img]:max-w-full [&_li]:my-0.5 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:whitespace-pre-wrap [&_pre]:rounded-lg [&_pre]:bg-[var(--color-surface-2)] [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--color-border)] [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-[var(--color-border)] [&_th]:bg-[var(--color-surface-2)] [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-6 [&_.contains-task-list]:list-none [&_.contains-task-list]:pl-1 [&_input]:mr-1 [&_input]:align-middle";

export function MarkdownPreviewTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = uiOf(messages);
  const { common, locale } = useI18n();
  const box = useTextBox(slug, input.maxChars, MD_EXAMPLE);
  const text = useDeferredValue(box.text);
  const [view, setView] = useState<"preview" | "html">("preview");
  const [fullDoc, setFullDoc] = useState(false);
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const preview = useMemo(() => renderMarkdown(text, { remoteImages: "link", taskLabels: [ui.taskDone!, ui.taskTodo!] }), [text]);
  const exported = useMemo(() => renderMarkdown(text, { remoteImages: "keep", taskLabels: [ui.taskDone!, ui.taskTodo!] }).html, [text]);
  const title = preview.headings[0]?.text ?? "Document";
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const html = fullDoc
    ? `<!DOCTYPE html>\n<html lang="${locale}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>body{font-family:system-ui,sans-serif;line-height:1.6;max-width:46rem;margin:2rem auto;padding:0 1rem}pre{background:#f4f4f5;padding:.75rem;overflow-x:auto}code{font-family:ui-monospace,monospace}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.25rem .5rem}blockquote{border-left:4px solid #ccc;margin-left:0;padding-left:1rem;color:#555}</style>\n</head>\n<body>\n${exported}</body>\n</html>\n`
    : exported;
  const words = (text.match(/[\p{L}\p{N}]+/gu) ?? []).length;
  const nf = new Intl.NumberFormat(locale);
  function save() {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url.current;
    a.download = "document.html";
    a.click();
  }

  return (
    <div className="space-y-4">
      <TextBox box={box} label={ui.inputLabel!} placeholder={ui.placeholder!} rows="min-h-64" mono />
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label={ui.viewLabel} className="flex rounded-lg border border-[var(--color-border)] p-0.5">
            {(["preview", "html"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} className={`min-h-9 rounded-md px-3 text-sm ${view === v ? "bg-[var(--color-accent)] text-white" : ""}`} onClick={() => setView(v)} data-testid={`md-view-${v}`}>
                {v === "preview" ? ui.preview : "HTML"}
              </button>
            ))}
          </div>
          <span className="text-muted text-sm" data-testid="md-stats">
            {format(ui.stats!, { words: nf.format(words), headings: nf.format(preview.headings.length) })}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <CopyButton text={html} />
            <button type="button" className="btn btn-primary min-h-9 px-3 text-sm" onClick={save} disabled={!exported} data-testid="md-download">
              <Download size={16} aria-hidden="true" /> {common.actions.download}
            </button>
          </div>
        </div>
        <Check label={ui.fullDoc!} checked={fullDoc} onChange={setFullDoc} testId="md-full" />
        {view === "preview" ? (
          <div className={`rounded-lg border border-[var(--color-border)] p-4 ${PROSE}`} data-testid="md-preview" dangerouslySetInnerHTML={{ __html: preview.html }} />
        ) : (
          <pre className="bg-surface-2 max-h-[32rem] overflow-auto rounded-lg p-3 font-mono text-xs whitespace-pre-wrap" tabIndex={0} role="region" aria-label="HTML" data-testid="md-html">
            {html}
          </pre>
        )}
        <p className="text-muted text-xs">{ui.note}</p>
      </div>
    </div>
  );
}
