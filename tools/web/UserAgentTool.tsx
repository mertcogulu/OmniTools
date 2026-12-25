"use client";

/** User agent parser: browser, engine, OS, device and bots from one or more User-Agent strings, plus this browser's client hints. */
import { Bot, Info, MonitorSmartphone } from "lucide-react";
import { useDeferredValue, useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { TextInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { parseUserAgent, type UaResult } from "./user-agent";

type Ui = Record<string, string>;

/** Chromium's User-Agent Client Hints, read only from this browser and only when asked. */
interface UaData {
  getHighEntropyValues(hints: string[]): Promise<Record<string, unknown>>;
}

const MAX_LINES = 200;

export function UserAgentParserTool({ slug, input, messages }: ToolUiProps<TextInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { locale } = useI18n();
  const own = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const [text, setText] = useState(own);
  const deferred = useDeferredValue(text);
  const [hints, setHints] = useState<[string, string][] | "none" | null>(null);
  const id = useId();
  const nf = new Intl.NumberFormat(locale);

  useEffect(() => {
    if (text !== own) recordRecent(slug);
  }, [text, own, slug]);

  const lines = useMemo(() => deferred.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), [deferred]);
  const results = useMemo(() => lines.slice(0, MAX_LINES).map((ua) => ({ ua, r: parseUserAgent(ua) })), [lines]);
  const json = useMemo(() => JSON.stringify(results.length === 1 ? results[0]!.r : results.map(({ ua, r }) => ({ userAgent: ua, ...r })), null, 2), [results]);

  async function readHints() {
    const data = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
    if (!data) {
      setHints("none");
      return;
    }
    try {
      const v = await data.getHighEntropyValues(["platform", "platformVersion", "architecture", "bitness", "model", "fullVersionList", "formFactors"]);
      const list = (v.fullVersionList as { brand: string; version: string }[] | undefined)?.filter((b) => !/Not.?A.?Brand/i.test(b.brand)).map((b) => `${b.brand} ${b.version}`).join(", ");
      const rows: [string, string][] = [];
      const add = (k: string, val: unknown) => {
        const s = Array.isArray(val) ? val.join(", ") : String(val ?? "");
        if (s) rows.push([k, s]);
      };
      add(ui.hintBrands!, list);
      add(ui.hintPlatform!, `${v.platform ?? ""} ${v.platformVersion ?? ""}`.trim());
      if (v.platform === "Windows" && typeof v.platformVersion === "string") add(ui.hintWindows!, Number(v.platformVersion.split(".")[0]) >= 13 ? "Windows 11" : Number(v.platformVersion.split(".")[0]) > 0 ? "Windows 10" : "Windows 7, 8 or 8.1");
      add(ui.hintArch!, [v.architecture, v.bitness ? `${v.bitness}-bit` : ""].filter(Boolean).join(" "));
      add(ui.hintModel!, v.model);
      add(ui.hintMobile!, (v.mobile ?? (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile) ? ui.yes : ui.no);
      add(ui.hintFormFactors!, v.formFactors);
      setHints(rows);
    } catch {
      setHints("none");
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="text-sm font-semibold">
            {ui.input}
          </label>
          <span className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setText(own)} disabled={!own} data-testid="ua-mine">
              <MonitorSmartphone size={16} aria-hidden="true" />
              {ui.useMine}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setText("")} disabled={!text} data-testid="ua-clear">
              {ui.clear}
            </button>
          </span>
        </div>
        <textarea id={id} className="input min-h-28 w-full resize-y py-2 font-mono text-sm" value={text} onChange={(e) => setText(e.target.value.slice(0, input.maxChars))} placeholder={ui.placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-testid="ua-input" />
        <p className="text-muted text-xs">{ui.hint}</p>
      </div>

      {results.length > 0 && (
        <div className="space-y-3" aria-live="polite">
          {lines.length > 1 && (
            <p className="text-sm" data-testid="ua-count">
              {format(ui.count!, { count: nf.format(results.length) })}
              {lines.length > MAX_LINES && <span className="text-warning"> · {format(ui.tooMany!, { max: nf.format(MAX_LINES) })}</span>}
            </p>
          )}
          {results.map(({ ua, r }, i) => (
            <Result key={i} ua={ua} r={r} ui={ui} showUa={results.length > 1} />
          ))}
          <details className="card p-4">
            <summary className="cursor-pointer text-sm font-semibold">{ui.json}</summary>
            <div className="mt-2 flex justify-end">
              <CopyButton text={json} />
            </div>
            <pre className="bg-surface-2 mt-2 max-h-80 overflow-auto rounded-md p-3 text-xs" data-testid="ua-json">
              {json}
            </pre>
          </details>
        </div>
      )}

      <div className="card space-y-2 p-4 sm:p-5">
        <h2 className="text-sm font-semibold">{ui.hintsTitle}</h2>
        <p className="text-muted text-sm">{ui.hintsIntro}</p>
        <button type="button" className="btn btn-secondary" onClick={readHints} data-testid="ua-hints">
          {ui.readHints}
        </button>
        {hints === "none" && (
          <p className="text-muted text-sm" data-testid="ua-hints-none">
            {ui.hintsNone}
          </p>
        )}
        {Array.isArray(hints) && (
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]" data-testid="ua-hints-list">
            {hints.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="font-medium break-words">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

function Result({ ua, r, ui, showUa }: { ua: string; r: UaResult; ui: Ui; showUa: boolean }) {
  const nv = (x: { name: string; version: string } | null) => (x ? `${x.name}${x.version ? ` ${x.version}` : ""}` : ui.unknown);
  const device = [ui[`device_${r.device.type}`], r.device.vendor, r.device.vendor === "Apple" && r.device.model ? "" : r.device.model].filter(Boolean).join(" · ");
  return (
    <section className="card space-y-3 p-4 sm:p-5" data-testid="ua-result">
      {showUa && <p className="text-muted font-mono text-xs break-all">{ua}</p>}
      {r.bot && (
        <p className="text-warning flex items-center gap-2 font-semibold" data-testid="ua-bot">
          <Bot size={18} aria-hidden="true" />
          {format(ui.bot!, { name: r.bot })}
        </p>
      )}
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
        <dt className="text-muted">{ui.browser}</dt>
        <dd className="font-medium" data-testid="ua-browser">
          {nv(r.browser)}
        </dd>
        <dt className="text-muted">{ui.engine}</dt>
        <dd className="font-medium" data-testid="ua-engine">
          {nv(r.engine)}
        </dd>
        <dt className="text-muted">{ui.os}</dt>
        <dd className="font-medium" data-testid="ua-os">
          {r.os ? `${r.os.name}${r.os.version ? ` ${r.os.version === "10 or 11" ? ui.win1011 : r.os.version}` : ""}` : ui.unknown}
        </dd>
        <dt className="text-muted">{ui.device}</dt>
        <dd className="font-medium" data-testid="ua-device">
          {r.device.vendor === "Apple" && r.device.model ? `${ui[`device_${r.device.type}`]} · ${r.device.model}` : device}
        </dd>
      </dl>
      {r.notes.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="ua-notes">
          {r.notes.map((n) => (
            <li key={n} className="text-muted flex items-start gap-1.5">
              <Info size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
              {ui[`note_${n}`]}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
