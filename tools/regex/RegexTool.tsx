"use client";

/** Regex tester: the browser's JavaScript engine, run in a worker that is stopped after 2 seconds. */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, plural } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { createRegexClient } from "./client";
import { compile, MAX_MATCHES, REGEX_FLAGS, type RegexFlag, type RegexResult } from "./regex";

const TIME_LIMIT_MS = 2000;
const MAX_TABLE_ROWS = 500;
const MAX_HIGHLIGHT_CHARS = 200_000;

type State = { kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string } | { kind: "timeout" } | { kind: "done"; result: RegexResult };

function Highlighted({ text, result }: { text: string; result: RegexResult }) {
  const shown = text.slice(0, MAX_HIGHLIGHT_CHARS);
  const parts: ReactNode[] = [];
  let at = 0;
  result.matches.forEach((m, i) => {
    if (m.index >= shown.length) return;
    if (m.index > at) parts.push(shown.slice(at, m.index));
    const end = Math.min(m.end, shown.length);
    parts.push(
      m.end === m.index ? (
        <span key={i} className="border-accent mx-px inline-block h-4 border-l-2 align-middle" />
      ) : (
        <mark key={i} className={`rounded-sm ${i % 2 ? "bg-[color-mix(in_oklab,var(--color-accent)_35%,transparent)]" : "bg-[color-mix(in_oklab,var(--color-accent)_20%,transparent)]"} text-fg`}>
          {shown.slice(m.index, end)}
        </mark>
      ),
    );
    at = Math.max(at, end);
  });
  if (at < shown.length) parts.push(shown.slice(at));
  return <>{parts}</>;
}

export function RegexTool({ slug, input, messages: toolMessages }: ToolUiProps<TextInputSpec>) {
  const ui = (toolMessages as Messages["tools"]["regex-tester"]).ui;
  const { locale } = useI18n();
  const [pattern, setPattern] = useState("(\\w+)@(\\w+)\\.com");
  const [flags, setFlags] = useState<Set<RegexFlag>>(() => new Set(["g"]));
  const [text, setText] = useState("Write to anna@example.com or ben@test.com.");
  const [useReplace, setUseReplace] = useState(false);
  const [replacement, setReplacement] = useState("$2: $1");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [touched, setTouched] = useState(false);
  const ids = { pattern: useId(), text: useId(), replace: useId() };
  const clientRef = useRef<ReturnType<typeof createRegexClient> | null>(null);
  // Resolves once the current worker has started and answered; the time limit only
  // counts after that, so loading the worker on a slow device is never mistaken for a slow pattern.
  const readyRef = useRef<Promise<unknown> | null>(null);
  const ready = () => (readyRef.current ??= clientRef.current!.call("run", { pattern: "", flags: "", text: "", replacement: null }).catch(() => {}));

  useEffect(() => {
    clientRef.current = createRegexClient();
    readyRef.current = null;
    void ready();
    return () => clientRef.current?.dispose();
  }, []);
  useEffect(() => {
    if (touched) recordRecent(slug);
  }, [touched, slug]);

  const flagString = REGEX_FLAGS.filter((f) => flags.has(f)).join("");
  const compiled = useMemo(() => compile(pattern, flagString), [pattern, flagString]);

  useEffect(() => {
    if (!compiled.ok) return;
    const client = clientRef.current;
    if (!client) return;
    const controller = new AbortController();
    let timedOut = false;
    let settled = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    // Aborting a pending call terminates the worker; the next call starts a fresh one.
    const abort = () => {
      if (settled) return;
      controller.abort();
      readyRef.current = null;
    };
    const start = setTimeout(() => {
      setState((s) => (s.kind === "done" ? s : { kind: "busy" }));
      const warm = ready();
      client
        .call("run", { pattern, flags: flagString, text, replacement: useReplace ? replacement : null }, { signal: controller.signal })
        .then((result) => setState({ kind: "done", result }))
        .catch((e: { message?: string }) => {
          if (timedOut) setState({ kind: "timeout" });
          else if (!controller.signal.aborted) setState({ kind: "error", message: e.message ?? String(e) });
        })
        .finally(() => {
          settled = true;
          clearTimeout(limit);
        });
      void warm.then(() => {
        if (settled || controller.signal.aborted) return;
        limit = setTimeout(() => {
          timedOut = true;
          abort();
        }, TIME_LIMIT_MS);
      });
    }, 150);
    return () => {
      clearTimeout(start);
      clearTimeout(limit);
      if (!timedOut) abort();
    };
  }, [compiled, pattern, flagString, text, useReplace, replacement]);

  const toggle = (f: RegexFlag) => {
    setTouched(true);
    setFlags((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  };

  const result = compiled.ok && state.kind === "done" ? state.result : null;
  const count = result?.matches.length ?? 0;

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div>
          <label htmlFor={ids.pattern} className="text-sm font-semibold">
            {ui.pattern}
          </label>
          <div className="input mt-1 flex items-center gap-1 font-mono focus-within:outline-2 focus-within:outline-[var(--color-accent)]">
            <span className="text-muted" aria-hidden="true">
              /
            </span>
            <input
              id={ids.pattern}
              className="min-w-0 flex-1 bg-transparent outline-none"
              value={pattern}
              onChange={(e) => {
                setPattern(e.target.value.slice(0, 10_000));
                setTouched(true);
              }}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              aria-invalid={!compiled.ok}
              data-testid="regex-pattern"
            />
            <span className="text-muted" aria-hidden="true">
              /{flagString}
            </span>
          </div>
          {!compiled.ok && (
            <p className="text-danger mt-1 text-sm" data-testid="regex-error">
              {ui.invalid} <code className="font-mono text-xs">{compiled.message}</code>
            </p>
          )}
        </div>
        <fieldset>
          <legend className="text-sm font-semibold">{ui.flags}</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
            {REGEX_FLAGS.map((f) => (
              <label key={f} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={flags.has(f)} onChange={() => toggle(f)} className="accent-[var(--color-accent)] size-4" data-testid={`regex-flag-${f}`} />
                <code className="font-mono font-semibold">{f}</code> {ui.flagNames[f]}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor={ids.text} className="text-sm font-semibold">
            {ui.text}
          </label>
          <textarea
            id={ids.text}
            className="input mt-1 min-h-32 w-full resize-y py-2 font-mono text-sm"
            value={text}
            onChange={(e) => {
              setText(e.target.value.slice(0, input.maxChars));
              setTouched(true);
            }}
            spellCheck={false}
            data-testid="regex-text"
          />
        </div>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={useReplace} onChange={(e) => setUseReplace(e.target.checked)} className="accent-[var(--color-accent)] size-4" data-testid="regex-use-replace" />
            {ui.useReplace}
          </label>
          {useReplace && (
            <div>
              <label htmlFor={ids.replace} className="text-sm font-semibold">
                {ui.replacement}
              </label>
              <input id={ids.replace} className="input mt-1 w-full font-mono" value={replacement} onChange={(e) => setReplacement(e.target.value.slice(0, 10_000))} spellCheck={false} autoComplete="off" data-testid="regex-replacement" />
              <p className="text-muted mt-1 text-xs">{ui.replacementHint}</p>
            </div>
          )}
        </div>
      </div>

      {compiled.ok && (
        <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
          {state.kind === "timeout" ? (
            <p className="text-danger text-sm" role="status" data-testid="regex-timeout">
              {ui.timeout}
            </p>
          ) : state.kind === "error" ? (
            <p className="text-danger text-sm">{state.message}</p>
          ) : !result ? (
            <p className="text-muted text-sm">{ui.running}</p>
          ) : (
            <>
              <p className="font-semibold" data-testid="regex-count">
                {count === 0 ? ui.noMatch : plural(locale, count, ui.matches)}
                {result.truncated && <span className="text-muted ms-2 text-sm font-normal">{format(ui.truncated, { n: MAX_MATCHES.toLocaleString(locale) })}</span>}
              </p>
              {!flags.has("g") && count > 0 && <p className="text-muted text-xs">{ui.firstOnly}</p>}
              <pre className="bg-surface-2 max-h-80 overflow-auto rounded-lg p-3 font-mono text-sm break-words whitespace-pre-wrap" data-testid="regex-highlight">
                <Highlighted text={text} result={result} />
              </pre>
              {count > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <caption className="sr-only">{ui.tableCaption}</caption>
                    <thead className="text-muted">
                      <tr>
                        <th scope="col" className="py-1 pe-3 font-medium">
                          #
                        </th>
                        <th scope="col" className="py-1 pe-3 font-medium whitespace-nowrap">
                          {ui.position}
                        </th>
                        <th scope="col" className="py-1 pe-3 font-medium">
                          {ui.match}
                        </th>
                        {Array.from({ length: result.groupCount }, (_, g) => (
                          <th key={g} scope="col" className="py-1 pe-3 font-medium whitespace-nowrap">
                            {format(ui.group, { n: g + 1 })}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-border divide-y font-mono">
                      {result.matches.slice(0, MAX_TABLE_ROWS).map((m, i) => (
                        <tr key={i} data-testid="regex-row">
                          <td className="text-muted py-1 pe-3">{i + 1}</td>
                          <td className="py-1 pe-3 whitespace-nowrap">
                            {m.index}–{m.end}
                          </td>
                          <td className="py-1 pe-3 break-all whitespace-pre-wrap">{m.text === "" ? <span className="text-muted font-sans">{ui.empty}</span> : m.text}</td>
                          {m.groups.map((g, gi) => (
                            <td key={gi} className="py-1 pe-3 break-all whitespace-pre-wrap">
                              {g === undefined ? <span className="text-muted font-sans">—</span> : g}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {count > MAX_TABLE_ROWS && <p className="text-muted mt-2 text-xs">{format(ui.tableLimit, { n: MAX_TABLE_ROWS })}</p>}
                </div>
              )}
              {result.groupNames.length > 0 && <p className="text-muted text-xs">{format(ui.namedGroups, { names: result.groupNames.join(", ") })}</p>}
              {result.replaced !== null && (
                <div>
                  <p className="flex items-center gap-1 text-sm font-semibold">
                    {ui.replaced}
                    <CopyButton text={result.replaced} />
                  </p>
                  <pre className="bg-surface-2 mt-1 max-h-80 overflow-auto rounded-lg p-3 font-mono text-sm break-words whitespace-pre-wrap" data-testid="regex-replaced">
                    {result.replaced}
                  </pre>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <p className="text-muted text-xs">{ui.engineNote}</p>
    </div>
  );
}
