"use client";

/** Explains the tracking parameters in one or more links and shows each link without them. */
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { inspectUrls, MAX_URLS, type Inspection } from "./tracking";

type Ui = Messages["tools"]["inspect-url-tracking-parameters"]["ui"];

const EXAMPLE = "https://shop.example.com/item?id=12&utm_source=newsletter&utm_medium=email&mc_eid=8f3a2b&fbclid=IwAR0xyz#reviews";

const KIND_STYLE = { campaign: "bg-surface-2", click: "bg-warning-soft text-warning", recipient: "bg-warning-soft text-danger", analytics: "bg-warning-soft text-warning" } as const;

function Card({ r, ui, n }: { r: Inspection; ui: Ui; n: number }) {
  const { locale } = useI18n();
  const id = useId();
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-labelledby={id} data-testid="trk-card">
      <h2 id={id} className="font-semibold [overflow-wrap:anywhere]">
        {format(ui.linkTitle, { n, host: r.url.hostname || r.url.protocol })}
      </h2>
      <p className="text-sm" data-testid="trk-summary">
        {r.tracking ? plural(locale, r.tracking, ui.found) : ui.clean}
      </p>
      {r.params.length > 0 && (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-labelledby={id}>
          <table className="w-full text-sm" data-testid="trk-table">
            <thead className="bg-surface-2">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-semibold">
                  {ui.columns.parameter}
                </th>
                <th scope="col" className="px-3 py-2 text-left font-semibold">
                  {ui.columns.value}
                </th>
                <th scope="col" className="px-3 py-2 text-left font-semibold">
                  {ui.columns.what}
                </th>
              </tr>
            </thead>
            <tbody>
              {r.params.map((p, i) => (
                <tr key={`${p.raw}-${i}`} className="border-border border-t align-top" data-testid={`trk-row-${p.key}`}>
                  <td className="px-3 py-1.5 font-mono font-semibold">{p.key}</td>
                  <td className="min-w-[12ch] px-3 py-1.5 font-mono [overflow-wrap:anywhere]">{p.value}</td>
                  <td className="px-3 py-1.5">
                    {p.info ? (
                      <>
                        <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${KIND_STYLE[p.info.kind]}`}>{ui.kinds[p.info.kind]}</span>{" "}
                        <span className="text-muted">{p.info.source ?? ui.unknownSource}</span>
                        <span className="text-muted block text-xs">{ui.explain[p.info.kind]}</span>
                      </>
                    ) : (
                      <span className="text-muted">{ui.notTracking}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.tracking > 0 && (
        <div>
          <p className="text-sm font-semibold">{ui.cleaned}</p>
          <div className="mt-1 flex items-start gap-1">
            <output className="bg-surface-2 block min-w-0 flex-1 rounded-lg p-3 font-mono text-sm [overflow-wrap:anywhere]" data-testid="trk-cleaned">
              {r.cleaned}
            </output>
            <CopyButton text={r.cleaned} />
          </div>
        </div>
      )}
    </section>
  );
}

export function TrackingInspectorTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as Messages["tools"]["inspect-url-tracking-parameters"]).ui;
  const { locale } = useI18n();
  const [text, setText] = useState(EXAMPLE);
  const id = useId();
  const deferred = useDeferredValue(text);
  useEffect(() => {
    if (text !== EXAMPLE) recordRecent(slug);
  }, [text, slug]);
  const { results, skipped, truncated } = inspectUrls(deferred);

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <label htmlFor={id} className="block text-sm font-semibold">
          {ui.urls}
        </label>
        <textarea id={id} className="input min-h-28 w-full resize-y py-2 font-mono text-sm" value={text} onChange={(e) => setText(e.target.value.slice(0, input.maxChars))} spellCheck={false} data-testid="trk-input" />
        <p className="text-muted text-xs">{ui.hint}</p>
        {text.trim() && results.length === 0 && <p className="text-danger text-sm">{ui.noUrls}</p>}
        {skipped > 0 && results.length > 0 && <p className="text-muted text-xs">{plural(locale, skipped, ui.skipped)}</p>}
        {truncated && <p className="text-warning text-xs">{format(ui.truncated, { n: MAX_URLS })}</p>}
      </div>
      {results.map((r, i) => (
        <Card key={`${i}-${r.input}`} r={r} ui={ui} n={i + 1} />
      ))}
      {results.length > 0 && <p className="text-muted text-xs">{ui.note}</p>}
    </div>
  );
}
