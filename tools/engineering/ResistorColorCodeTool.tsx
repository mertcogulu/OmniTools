"use client";

/**
 * Resistor colour code calculator: colours to value (with tolerance, range, temperature
 * coefficient, letter code and standard series) and value to colours, for 3 to 6 bands.
 */
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format } from "@/lib/i18n/format";
import type { ValuesInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { CopyButton } from "@/tools/math/fields";
import type { ToolUiProps } from "@/tools/types";
import { plainNumber } from "@/tools/units/units";
import { formatSI, parseSI } from "./electrical";
import { bandRoles, CODES, colorsFor, readBands, reversedReading, rkmCode, seriesOf, valueToBands, type BandColor, type BandCount, type BandRole, type Reading } from "./resistor-code";

type Ui = Record<string, string>;
const COUNTS: BandCount[] = [3, 4, 5, 6];
const DEFAULT_BANDS: Record<BandCount, BandColor[]> = {
  3: ["yellow", "violet", "red"],
  4: ["yellow", "violet", "red", "gold"],
  5: ["yellow", "violet", "black", "brown", "brown"],
  6: ["yellow", "violet", "black", "brown", "brown", "brown"],
};

function Resistor({ bands, label }: { bands: BandColor[]; label: string }) {
  // Value bands evenly from the left; tolerance and temperature bands set apart on the right.
  const roles = bands.length === 1 ? (["digit"] as BandRole[]) : bandRoles(bands.length as BandCount);
  const head = roles.filter((r) => r === "digit" || r === "multiplier").length;
  const xs = bands.map((_, i) => {
    if (bands.length === 1) return 154;
    if (i < head) return 80 + (i * (head > 3 ? 112 : 96)) / Math.max(head - 1, 1);
    return 218 + (i - head) * 24;
  });
  return (
    <svg viewBox="0 0 320 90" className="mx-auto block w-full max-w-md" role="img" aria-label={label} data-testid="rc-drawing">
      <line x1="0" y1="45" x2="320" y2="45" stroke="#9a9a9a" strokeWidth="5" strokeLinecap="round" />
      <rect x="56" y="18" width="208" height="54" rx="22" fill="#e3cf9f" stroke="#b39b62" strokeWidth="1.5" />
      {bands.map((c, i) => (
        <rect key={i} x={xs[i]} y="18" width="12" height="54" fill={CODES[c].hex} stroke="rgba(0,0,0,0.35)" strokeWidth="0.75" data-band={c} />
      ))}
    </svg>
  );
}

export function ResistorColorCodeTool({ slug, messages }: ToolUiProps<ValuesInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { locale } = useI18n();
  const baseId = useId();
  const [mode, setMode] = useState<"read" | "write">("read");
  const [count, setCount] = useState<BandCount>(4);
  const [bands, setBands] = useState<BandColor[]>(DEFAULT_BANDS[4]);
  const [valueText, setValueText] = useState("4.7k");
  const [tolerance, setTolerance] = useState<BandColor>("gold");
  const [tcr, setTcr] = useState<BandColor>("brown");
  const touched = useRef(false);
  const touch = () => {
    if (!touched.current) {
      touched.current = true;
      recordRecent(slug);
    }
  };
  useEffect(() => {
    touched.current = false;
  }, [slug]);

  const name = (c: BandColor) => ui[`c_${c}`] ?? c;
  const num = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(n);
  const percent = (n: number) => format(ui.percent!, { n: num(n) });
  const multiplier = (exp: number) => `×${exp >= 0 ? formatSI(10 ** exp, "", locale).replace(" ", "") : num(10 ** exp)}`;
  const meaning = (c: BandColor, role: BandRole) => {
    const code = CODES[c];
    if (role === "digit") return String(code.digit);
    if (role === "multiplier") return multiplier(code.exp!);
    if (role === "tolerance") return percent(code.tol!);
    return format(ui.ppm!, { n: num(code.tcr!) });
  };
  const roleName = (roles: BandRole[], i: number) => (roles[i] === "digit" ? ui[`role_d${i + 1}`] : ui[`role_${roles[i]}`])!;
  const ohms = (x: number) => formatSI(x, "Ω", locale);
  const drawingLabel = (list: BandColor[]) => format(ui.drawing!, { count: list.length, colors: list.map(name).join(", ") });

  function changeCount(next: BandCount) {
    touch();
    setCount(next);
    // Keep the value when the new band count can hold it.
    const reading = readBands(bands);
    const kept = reading && reading.ohms > 0 ? valueToBands(reading.ohms, next, next >= 4 ? (bands[bandRoles(count).indexOf("tolerance")] ?? DEFAULT_BANDS[next][next === 6 ? 4 : 3]!) : "gold", "brown") : null;
    setBands(kept && "bands" in kept ? (next === 3 ? kept.bands : kept.bands.slice(0, next)) : DEFAULT_BANDS[next]);
  }

  const roles = bandRoles(count);
  const reading = mode === "read" ? readBands(bands) : null;
  const reversed = reading ? reversedReading(bands) : null;

  const parsed = parseSI(valueText, locale);
  const coding = mode === "write" ? valueToBands(parsed, count, tolerance, tcr) : null;
  const written = coding && "bands" in coding ? coding.bands : null;
  const writtenRoles: BandRole[] = written ? (written.length === 1 ? ["digit"] : bandRoles(count)) : [];
  const writeError = coding && "error" in coding ? coding : null;
  const digitsFor = count >= 5 ? 3 : 2;
  const errorText = !writeError
    ? ""
    : writeError.error === "invalid"
      ? ui.err_invalid!
      : writeError.error === "too_many_digits"
        ? format(digitsFor === 2 && writeError.digits === 3 ? ui.err_digits_more! : ui.err_digits_round!, { digits: writeError.digits, max: digitsFor })
        : writeError.error === "too_small"
          ? format(ui.err_too_small!, { min: ohms(digitsFor === 2 ? 0.01 : 0.1), max: digitsFor })
          : format(ui.err_too_large!, { max: ohms(digitsFor === 2 ? 99e9 : 999e9), digits: digitsFor });

  const seriesText = (x: number) => {
    const list = seriesOf(x);
    return list.length ? list.join(", ") : ui.notStandard!;
  };
  const tolText = (r: Reading) => (count === 3 ? format(ui.noBand!, { tolerance: percent(r.tolerance) }) : percent(r.tolerance));
  const shownValue = mode === "write" && written ? parsed : null;

  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div role="group" aria-label={ui.mode} className="border-border inline-flex rounded-lg border p-0.5">
            {(["read", "write"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                className={`min-h-9 rounded-md px-3 text-sm font-semibold ${mode === m ? "bg-accent text-on-accent" : "hover:bg-surface-2"}`}
                onClick={() => {
                  touch();
                  setMode(m);
                }}
                data-testid={`rc-mode-${m}`}
              >
                {m === "read" ? ui.modeRead : ui.modeWrite}
              </button>
            ))}
          </div>
          <div>
            <label htmlFor={`${baseId}-count`} className="block text-sm font-semibold">
              {ui.bandCount}
            </label>
            <select id={`${baseId}-count`} className="input mt-1" value={count} onChange={(e) => changeCount(Number(e.target.value) as BandCount)} data-testid="rc-count">
              {COUNTS.map((n) => (
                <option key={n} value={n}>
                  {format(ui.bandsN!, { n })}
                </option>
              ))}
            </select>
          </div>
        </div>

        {mode === "read" ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {roles.map((role, i) => {
              const id = `${baseId}-band-${i}`;
              const color = bands[i]!;
              return (
                <div key={`${count}-${i}`}>
                  <label htmlFor={id} className="block text-sm font-semibold">
                    {format(ui.band!, { n: i + 1, role: roleName(roles, i) })}
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <span aria-hidden="true" className="h-9 w-6 shrink-0 rounded border border-black/30" style={{ background: CODES[color].hex }} />
                    <select
                      id={id}
                      className="input w-full"
                      value={color}
                      onChange={(e) => {
                        touch();
                        const next = [...bands];
                        next[i] = e.target.value as BandColor;
                        setBands(next);
                      }}
                      data-testid={`rc-band-${i}`}
                    >
                      {colorsFor(role).map((c) => (
                        <option key={c} value={c}>
                          {`${name(c)} · ${meaning(c, role)}`}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
            <p className="text-muted text-xs sm:col-span-2 lg:col-span-3">{ui.hint}</p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor={`${baseId}-value`} className="block text-sm font-semibold">
                {ui.value}
              </label>
              <div className="relative mt-1">
                <input
                  id={`${baseId}-value`}
                  type="text"
                  inputMode="decimal"
                  className="input w-full pr-10 font-mono"
                  value={valueText}
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={Boolean(writeError)}
                  aria-describedby={writeError ? "rc-error" : undefined}
                  onChange={(e) => {
                    touch();
                    setValueText(e.target.value.slice(0, 32));
                  }}
                  data-testid="rc-value"
                />
                <span className="text-muted pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm">Ω</span>
              </div>
            </div>
            {count >= 4 && (
              <div>
                <label htmlFor={`${baseId}-tol`} className="block text-sm font-semibold">
                  {ui.tolerance}
                </label>
                <select id={`${baseId}-tol`} className="input mt-1 w-full" value={tolerance} onChange={(e) => setTolerance(e.target.value as BandColor)} data-testid="rc-tolerance">
                  {colorsFor("tolerance").map((c) => (
                    <option key={c} value={c}>{`${percent(CODES[c].tol!)} · ${name(c)}`}</option>
                  ))}
                </select>
              </div>
            )}
            {count === 6 && (
              <div>
                <label htmlFor={`${baseId}-tcr`} className="block text-sm font-semibold">
                  {ui.tcr}
                </label>
                <select id={`${baseId}-tcr`} className="input mt-1 w-full" value={tcr} onChange={(e) => setTcr(e.target.value as BandColor)} data-testid="rc-tcr">
                  {colorsFor("tcr").map((c) => (
                    <option key={c} value={c}>{`${format(ui.ppm!, { n: num(CODES[c].tcr!) })} · ${name(c)}`}</option>
                  ))}
                </select>
              </div>
            )}
            <p className="text-muted text-xs sm:col-span-2 lg:col-span-3">{ui.valueHint}</p>
          </div>
        )}
      </div>

      <div className="card space-y-4 p-4 sm:p-5" aria-live="polite">
        {mode === "read" && reading && (
          <>
            <Resistor bands={bands} label={drawingLabel(bands)} />
            <div>
              <p className="text-muted text-sm">{ui.value}</p>
              <p className="flex items-center gap-1">
                <output className="text-3xl font-bold tabular-nums" data-testid="rc-out-value">
                  {ohms(reading.ohms)}
                </output>
                <CopyButton text={plainNumber(reading.ohms)} />
              </p>
            </div>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted">{ui.tolerance}</dt>
                <dd className="font-semibold tabular-nums" data-testid="rc-out-tolerance">
                  {tolText(reading)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{ui.range}</dt>
                <dd className="font-semibold tabular-nums" data-testid="rc-out-range">
                  {format(ui.rangeValue!, { min: ohms(reading.min), max: ohms(reading.max) })}
                </dd>
              </div>
              {reading.tcr !== undefined && (
                <div>
                  <dt className="text-muted">{ui.tcr}</dt>
                  <dd className="font-semibold tabular-nums" data-testid="rc-out-tcr">
                    {format(ui.ppm!, { n: num(reading.tcr) })}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-muted">{ui.code}</dt>
                <dd className="font-mono font-semibold" data-testid="rc-out-code">
                  {rkmCode(reading.ohms) + reading.toleranceLetter}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{ui.series}</dt>
                <dd className="font-semibold" data-testid="rc-out-series">
                  {seriesText(reading.ohms)}
                </dd>
              </div>
            </dl>
            {bands[0] === "black" && reading.ohms > 0 && (
              <p className="text-warning text-sm" data-testid="rc-warning">
                {ui.firstBlack}
              </p>
            )}
            {reversed && (
              <p className="text-sm" data-testid="rc-reversed">
                {format(ui.reversed!, { value: ohms(reversed.ohms), tolerance: percent(reversed.tolerance) })}
              </p>
            )}
          </>
        )}
        {mode === "write" && written && shownValue !== null && (
          <>
            <Resistor bands={written} label={drawingLabel(written)} />
            {written.length === 1 ? (
              <p className="font-semibold" data-testid="rc-zero">
                {ui.zeroOhm}
              </p>
            ) : (
              <ol className="grid gap-2 text-sm sm:grid-cols-2" data-testid="rc-band-list">
                {written.map((c, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-6 w-4 shrink-0 rounded-sm border border-black/30" style={{ background: CODES[c].hex }} />
                    <span>
                      <span className="text-muted block text-xs">{format(ui.band!, { n: i + 1, role: roleName(writtenRoles, i) })}</span>
                      <strong>{name(c)}</strong> · {meaning(c, writtenRoles[i]!)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted">{ui.code}</dt>
                <dd className="font-mono font-semibold" data-testid="rc-out-code">
                  {rkmCode(shownValue) + (written.length === 1 ? "" : count >= 4 ? CODES[tolerance].tolLetter! : "M")}
                </dd>
              </div>
              {shownValue > 0 && (
                <div>
                  <dt className="text-muted">{ui.series}</dt>
                  <dd className="font-semibold" data-testid="rc-out-series">
                    {seriesText(shownValue)}
                  </dd>
                </div>
              )}
            </dl>
          </>
        )}
        {mode === "write" && writeError && (
          <p id="rc-error" className="text-danger font-semibold" data-testid="rc-error">
            {errorText}
          </p>
        )}
      </div>
    </div>
  );
}
