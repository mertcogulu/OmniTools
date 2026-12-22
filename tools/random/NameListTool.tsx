"use client";

/** Random name picker and team generator: a list of names in, a fair random draw out. */
import { Shuffle, Users } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { makeTeams, parseNames, pick, type TeamMode } from "./random";
import { ResultBox } from "./ResultBox";

type Kind = "picker" | "teams";

export function makeNameListTool(kind: Kind) {
  return function NameListTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
    const ui = (toolMessages as Messages["tools"]["random-name-picker"]).ui;
    const { locale, common } = useI18n();
    const c = common.randomTool;
    const [text, setText] = useState("");
    const [nText, setNText] = useState(kind === "picker" ? "1" : "2");
    const [mode, setMode] = useState<TeamMode>("teams");
    const [result, setResult] = useState<string[][] | null>(null);
    const listId = useId();
    const nId = useId();

    const names = useMemo(() => parseNames(text), [text]);
    const n = Math.max(1, Math.floor(Number(nText)) || 1);
    const nf = new Intl.NumberFormat(locale);
    const canRun = kind === "picker" ? names.length >= 1 : names.length >= 2;

    function run() {
      setNText(String(n));
      setResult(kind === "picker" ? [pick(names, n)] : makeTeams(names, mode, n));
      recordRecent(slug);
    }

    const output =
      result === null ? "" : kind === "picker" ? result[0].join("\n") : result.map((team, i) => `${format(c.team, { n: i + 1 })}\n${team.join("\n")}`).join("\n\n");

    return (
      <div className="space-y-4">
        <div className="card space-y-4 p-4 sm:p-5">
          <div>
            <label htmlFor={listId} className="text-sm font-semibold">
              {c.namesLabel}
            </label>
            <textarea
              id={listId}
              className="input mt-1 min-h-40 w-full resize-y py-3 text-sm"
              value={text}
              onChange={(e) => {
                setText(e.target.value.slice(0, input.maxChars));
                setResult(null);
              }}
              placeholder={c.namesPlaceholder}
              spellCheck={false}
              data-testid="names-input"
            />
            <p className="text-muted mt-1 text-xs" data-testid="names-count">
              {format(c.namesCount, { count: nf.format(names.length) })}
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            {kind === "teams" && (
              <fieldset>
                <legend className="mb-1.5 text-sm font-semibold">{c.splitBy}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {(["teams", "size"] as const).map((m) => (
                    <label key={m} className="flex items-center gap-2 text-sm">
                      <input type="radio" name="team-mode" checked={mode === m} onChange={() => setMode(m)} className="accent-[var(--color-accent)] size-4" />
                      {m === "teams" ? c.byTeams : c.bySize}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div>
              <label htmlFor={nId} className="block text-sm font-semibold">
                {kind === "picker" ? c.pickCount : mode === "teams" ? c.teamCount : c.teamSize}
              </label>
              <input id={nId} type="number" inputMode="numeric" min={1} className="input mt-1 w-24" value={nText} onChange={(e) => setNText(e.target.value)} onBlur={() => setNText(String(n))} />
            </div>
            <button type="button" className="btn btn-primary ml-auto" onClick={run} disabled={!canRun}>
              {kind === "picker" ? <Shuffle size={18} aria-hidden="true" /> : <Users size={18} aria-hidden="true" />} {ui.action}
            </button>
          </div>
        </div>

        {result && kind === "picker" && (
          <div className="card py-5 text-center" aria-live="polite" data-testid="pick-result">
            {result[0].map((name, i) => (
              <p key={i} className="text-2xl font-bold break-words sm:text-3xl">
                {name}
              </p>
            ))}
          </div>
        )}
        {result && kind === "teams" && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-live="polite" data-testid="teams-result">
            {result.map((team, i) => (
              <section key={i} className="card p-4" aria-label={format(c.team, { n: i + 1 })}>
                <h2 className="mb-2 font-semibold">
                  {format(c.team, { n: i + 1 })} <span className="text-muted text-sm font-normal">· {nf.format(team.length)}</span>
                </h2>
                <ul className="space-y-1 text-sm">
                  {team.map((name, j) => (
                    <li key={j} className="break-words">
                      {name}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {result && <ResultBox label={ui.outputLabel} text={output} fileName={ui.fileName} rows={kind === "picker" ? Math.min(8, Math.max(2, result[0].length)) : 8} testId="names-output" />}
        <p className="text-muted text-xs">{c.cryptoNote}</p>
      </div>
    );
  };
}
