"use client";

/** Printable graph paper (square, dot, isometric) and lined paper as vector PDF. */
import { Download } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { recordRecent } from "@/lib/storage/local-prefs";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import { paperGeometry, paperPdf, type PaperKind, type PaperOptions, type PaperSize } from "./paper";

type Ui = Record<string, string> & { kinds?: Record<string, string>; sizes?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const SIZES: PaperSize[] = ["a4", "letter", "a5", "legal"];

function Num({ label, value, onChange, testId, suffix, bad }: { label: string; value: string; onChange: (v: string) => void; testId: string; suffix?: string; bad?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input id={id} className="input w-24 font-mono" inputMode="decimal" value={value} aria-invalid={bad} onChange={(e) => onChange(e.target.value.slice(0, 8))} data-testid={testId} />
        {suffix && <span className="text-muted text-sm">{suffix}</span>}
      </div>
    </div>
  );
}

function Sel<T extends string>({ label, value, onChange, options, testId }: { label: string; value: T; onChange: (v: T) => void; options: [T, string][]; testId: string }) {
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

const LINED_PRESETS: [string, string][] = [
  ["6.35", "narrow"],
  ["7.1", "college"],
  ["8.7", "wide"],
];

function PaperTool({ lined, slug, messages }: { lined: boolean } & ToolUiProps) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [kind, setKind] = useState<PaperKind>(lined ? "lined" : "grid");
  const [size, setSize] = useState<PaperSize>(locale === "en" ? "letter" : "a4");
  const [landscape, setLandscape] = useState(false);
  const [spacing, setSpacing] = useState(lined ? "7.1" : "5");
  const [major, setMajor] = useState("0");
  const [margin, setMargin] = useState(lined ? "12" : "10");
  const [weight, setWeight] = useState(lined ? "0.5" : "0.3");
  const [color, setColor] = useState(lined ? "#7aa6d6" : "#9ab0c4");
  const [header, setHeader] = useState("20");
  const [marginLine, setMarginLine] = useState("32");
  const [pages, setPages] = useState("1");
  const [busy, setBusy] = useState(false);
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const n = (s: string) => parseNumber(s, locale);
  const o: PaperOptions = { kind, size, landscape, spacing: n(spacing), majorEvery: Math.max(0, Math.round(n(major)) || 0), margin: n(margin), weight: n(weight), color, header: lined ? n(header) : 0, marginLine: lined ? n(marginLine) : 0 };
  const pageCount = Math.round(n(pages));
  const bad = {
    spacing: !(o.spacing >= 1 && o.spacing <= 50),
    margin: !(o.margin >= 0 && o.margin <= 40),
    weight: !(o.weight >= 0.05 && o.weight <= 3),
    pages: !(pageCount >= 1 && pageCount <= 50),
    header: lined && !(o.header >= 0 && o.header <= 100),
    marginLine: lined && !(o.marginLine >= 0 && o.marginLine <= 100),
  };
  const ok = !Object.values(bad).some(Boolean);
  const g = ok ? paperGeometry(o) : null;

  async function download() {
    if (!ok) return;
    setBusy(true);
    recordRecent(slug);
    try {
      const bytes = await paperPdf(o, pageCount);
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url.current;
      a.download = `${lined ? "lined" : kind}-paper-${size}.pdf`;
      a.click();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
      <div className="card grid content-start gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {!lined && <Sel label={ui.kind!} value={kind} onChange={setKind} options={(["grid", "dot", "isometric"] as const).map((k) => [k, ui.kinds![k]!])} testId="paper-kind" />}
        {lined && <Sel label={ui.preset!} value={LINED_PRESETS.some(([v]) => v === spacing) ? spacing : "custom"} onChange={(v) => v !== "custom" && setSpacing(v)} options={[...LINED_PRESETS.map(([v, k]) => [v, `${ui[k]} · ${formatNumber(Number(v), locale)} mm`] as [string, string]), ["custom", ui.custom!]]} testId="paper-preset" />}
        <Sel label={ui.size!} value={size} onChange={setSize} options={SIZES.map((s) => [s, ui.sizes![s]!])} testId="paper-size" />
        <Num label={lined ? ui.lineSpacing! : ui.spacing!} value={spacing} onChange={setSpacing} testId="paper-spacing" suffix="mm" bad={bad.spacing} />
        {!lined && kind === "grid" && <Num label={ui.major!} value={major} onChange={setMajor} testId="paper-major" />}
        <Num label={ui.margin!} value={margin} onChange={setMargin} testId="paper-margin" suffix="mm" bad={bad.margin} />
        {lined && <Num label={ui.header!} value={header} onChange={setHeader} testId="paper-header" suffix="mm" bad={bad.header} />}
        {lined && <Num label={ui.marginLine!} value={marginLine} onChange={setMarginLine} testId="paper-margin-line" suffix="mm" bad={bad.marginLine} />}
        <Num label={kind === "dot" ? ui.dotSize! : ui.weight!} value={weight} onChange={setWeight} testId="paper-weight" suffix="pt" bad={bad.weight} />
        <div>
          <label className="block text-sm font-semibold" htmlFor="paper-color">
            {ui.color}
          </label>
          <input id="paper-color" type="color" className="mt-1 h-11 w-20 cursor-pointer rounded border border-[var(--color-border)]" value={color} onChange={(e) => setColor(e.target.value)} data-testid="paper-color" />
        </div>
        <Num label={ui.pages!} value={pages} onChange={setPages} testId="paper-pages" bad={bad.pages} />
        <label className="flex min-h-10 items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={landscape} onChange={(e) => setLandscape(e.target.checked)} data-testid="paper-landscape" />
          {ui.landscape}
        </label>
        {!ok && <p className="text-danger text-sm sm:col-span-2">{ui.invalid}</p>}
        <button type="button" className="btn btn-primary sm:col-span-2" disabled={!ok || busy} onClick={() => void download()} data-testid="download-link">
          <Download size={18} aria-hidden="true" /> {ui.download}
        </button>
        <p className="text-muted text-xs sm:col-span-2">{ui.note}</p>
      </div>
      <figure className="card p-3">
        <figcaption className="text-muted mb-2 text-xs">{ui.preview}</figcaption>
        {g && (
          <svg viewBox={`0 0 ${g.width} ${g.height}`} className="h-auto w-full bg-white shadow-sm" role="img" aria-label={ui.preview} data-testid="paper-preview">
            {g.segments.map((sg, i) => (
              <line key={i} x1={sg.x1} y1={sg.y1} x2={sg.x2} y2={sg.y2} stroke={sg.accent ? "#dc3333" : color} strokeWidth={sg.width} />
            ))}
            {g.dots.slice(0, 20000).map((d, i) => (
              <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={color} />
            ))}
          </svg>
        )}
      </figure>
    </div>
  );
}

export const GraphPaperTool = (p: ToolUiProps) => <PaperTool lined={false} {...p} />;
export const LinedPaperTool = (p: ToolUiProps) => <PaperTool lined {...p} />;
