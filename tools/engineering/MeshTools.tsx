"use client";

/** STL and OBJ converters, model dimensions, triangle counter, bounding box and 3D-print material estimator. */
import { Box, CircleAlert, Download } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber, parseNumber } from "@/tools/units/units";
import { estimatePrint, MATERIALS, meshStats, MeshParseError, MM_PER, parseMesh, transformMesh, writeObj, writeStlAscii, writeStlBinary, type LengthUnit, type Mesh, type MeshStats } from "./mesh";

type Ui = Record<string, string> & { errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const UNITS: LengthUnit[] = ["mm", "cm", "m", "in"];

/* ---------- shared ---------- */

type Loaded = { file: File; mesh: Mesh; stats: MeshStats };

function useMeshFile(slug: string, input: FileInputSpec, ui: Ui) {
  const { locale, common } = useI18n();
  const [state, setState] = useState<{ kind: "idle" } | { kind: "working" } | { kind: "error"; message: string } | ({ kind: "ready" } & Loaded)>({ kind: "idle" });
  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > input.maxFileBytes) return setState({ kind: "error", message: format(ui.tooLarge!, { size: formatBytes(input.maxFileBytes, locale) }) });
    setState({ kind: "working" });
    recordRecent(slug);
    try {
      const mesh = parseMesh(new Uint8Array(await file.arrayBuffer()), file.name);
      if (!mesh.positions.length) return setState({ kind: "error", message: ui.errors?.empty ?? "" });
      setState({ kind: "ready", file, mesh, stats: meshStats(mesh) });
    } catch (e) {
      setState({ kind: "error", message: e instanceof MeshParseError ? (ui.errors?.[e.reason] ?? e.reason) : (common.errors.unknown ?? "") });
    }
  }
  return { state, pick, reset: () => setState({ kind: "idle" }) };
}

function MeshSource({ m, ui, accept, children }: { m: ReturnType<typeof useMeshFile>; ui: Ui; accept: string; children?: ReactNode }) {
  const { locale } = useI18n();
  const s = m.state;
  return (
    <>
      <FileDropzone title={ui.dropTitle!} hint={ui.hint} multiple={false} compact={s.kind === "ready"} disabled={s.kind === "working"} accept={accept} onFiles={(f) => void m.pick(f[0])} />
      {s.kind === "working" && (
        <p className="text-muted text-sm" role="status">
          {ui.reading}
        </p>
      )}
      {s.kind === "error" && (
        <p role="alert" className="text-danger flex items-start gap-2 font-semibold" data-testid="mesh-error">
          <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" /> {s.message}
        </p>
      )}
      {s.kind === "ready" && (
        <div className="card space-y-4 p-4 sm:p-5">
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="mesh-file">
            <Box size={16} aria-hidden="true" /> <span className="font-semibold [overflow-wrap:anywhere]">{s.file.name}</span>
            <span className="text-muted">
              {formatBytes(s.file.size, locale)} · {format(ui.triangleCount!, { n: formatNumber(s.stats.triangles, locale) })}
            </span>
            <button type="button" className="btn btn-ghost ml-auto min-h-9 px-3 text-sm" onClick={m.reset}>
              {ui.another}
            </button>
          </p>
          {children}
        </div>
      )}
    </>
  );
}

function useBlobLink() {
  const url = useRef<string | null>(null);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  return (data: BlobPart, type: string) => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = URL.createObjectURL(new Blob([data], { type }));
    return url.current;
  };
}

function DownloadButton({ make, name, label }: { make: () => string; name: string; label: string }) {
  // The file is built on click, so large models aren't converted until asked for.
  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={() => {
        const a = document.createElement("a");
        a.href = make();
        a.download = name;
        a.click();
      }}
      data-testid="download-link"
    >
      <Download size={18} aria-hidden="true" /> {label}
    </button>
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

function NumberField({ label, value, onChange, testId, suffix, invalid }: { label: string; value: string; onChange: (v: string) => void; testId: string; suffix?: string; invalid?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input id={id} className="input w-32 font-mono" inputMode="decimal" value={value} aria-invalid={invalid} onChange={(e) => onChange(e.target.value.slice(0, 16))} data-testid={testId} />
        {suffix && <span className="text-muted text-sm">{suffix}</span>}
      </div>
    </div>
  );
}

function Rows({ rows, testId }: { rows: [string, ReactNode, string?][]; testId: string }) {
  return (
    <dl className="divide-border divide-y text-sm" data-testid={testId}>
      {rows.map(([k, v, id]) => (
        <div key={k} className="flex flex-wrap justify-between gap-x-4 py-1.5">
          <dt className="text-muted">{k}</dt>
          <dd className="font-mono font-semibold" data-testid={id}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const useNum = () => {
  const { locale } = useI18n();
  return (x: number, digits = 3) => formatNumber(Number(x.toFixed(digits)), locale);
};
const baseName = (name: string) => name.replace(/\.[^.]+$/, "");
const unitOptions = (ui: Ui): [LengthUnit, string][] => UNITS.map((u) => [u, ui[`unit_${u}`] ?? u]);

/* ---------- T480 / T481 converters ---------- */

export function StlToObjTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const m = useMeshFile(slug, input, ui);
  const link = useBlobLink();
  const { locale } = useI18n();
  const s = m.state;
  return (
    <div className="space-y-4">
      <MeshSource m={m} ui={ui} accept=".stl,model/stl,application/sla">
        {s.kind === "ready" && (
          <>
            <p className="text-sm" data-testid="mesh-summary">
              {format(ui.summary!, { vertices: formatNumber(s.stats.vertices, locale), triangles: formatNumber(s.stats.triangles, locale) })}
            </p>
            <DownloadButton make={() => link(writeObj(s.mesh, s.mesh.name || baseName(s.file.name)), "model/obj")} name={sanitizeFileName(baseName(s.file.name), ".obj", "model")} label={ui.download!} />
            <p className="text-muted text-xs">{ui.note}</p>
          </>
        )}
      </MeshSource>
    </div>
  );
}

export function ObjToStlTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const m = useMeshFile(slug, input, ui);
  const link = useBlobLink();
  const [kind, setKind] = useState<"binary" | "ascii">("binary");
  const { locale } = useI18n();
  const s = m.state;
  return (
    <div className="space-y-4">
      <MeshSource m={m} ui={ui} accept=".obj,model/obj,text/plain">
        {s.kind === "ready" && (
          <>
            <p className="text-sm" data-testid="mesh-summary">
              {format(ui.summary!, { vertices: formatNumber(s.stats.vertices, locale), triangles: formatNumber(s.stats.triangles, locale) })}
            </p>
            <Select label={ui.format!} value={kind} onChange={setKind} options={[["binary", ui.binary!], ["ascii", ui.ascii!]]} testId="stl-kind" />
            <DownloadButton
              make={() => {
                const name = s.mesh.name || baseName(s.file.name);
                return kind === "binary" ? link(writeStlBinary(s.mesh, name) as BlobPart, "model/stl") : link(writeStlAscii(s.mesh, name), "model/stl");
              }}
              name={sanitizeFileName(baseName(s.file.name), ".stl", "model")}
              label={ui.download!}
            />
            <p className="text-muted text-xs">{ui.note}</p>
          </>
        )}
      </MeshSource>
    </div>
  );
}

/* ---------- T484 dimensions ---------- */

export function ModelDimensionsTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const m = useMeshFile(slug, input, ui);
  const link = useBlobLink();
  const n = useNum();
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const [axis, setAxis] = useState<"0" | "1" | "2">("2");
  const [target, setTarget] = useState("");
  const s = m.state;
  const t = parseNumber(target, locale);
  return (
    <div className="space-y-4">
      <MeshSource m={m} ui={ui} accept=".stl,.obj">
        {s.kind === "ready" &&
          (() => {
            const mm = s.stats.size.map((x) => x * MM_PER[unit]) as [number, number, number];
            const scale = target.trim() && t > 0 && s.stats.size[Number(axis)]! > 0 ? t / s.stats.size[Number(axis)]! : null;
            const dims = (f: number, u: string) => `${n(mm[0] / f, 2)} × ${n(mm[1] / f, 2)} × ${n(mm[2] / f, 2)} ${u}`;
            return (
              <>
                <Select label={ui.modelUnit!} value={unit} onChange={setUnit} options={unitOptions(ui)} testId="mesh-unit" />
                <Rows
                  testId="mesh-dims"
                  rows={[
                    [ui.sizeXYZ!, dims(1, "mm"), "dims-mm"],
                    ["", dims(10, "cm")],
                    ["", dims(25.4, "in"), "dims-in"],
                    [ui.longest!, `${n(Math.max(...mm), 2)} mm`],
                    [ui.footprint!, `${n((mm[0] * mm[1]) / 100, 2)} cm²`],
                  ]}
                />
                <div className="flex flex-wrap items-end gap-3">
                  <Select label={ui.scaleAxis!} value={axis} onChange={setAxis} options={[["0", "X"], ["1", "Y"], ["2", "Z"]]} testId="mesh-axis" />
                  <NumberField label={ui.target!} value={target} onChange={setTarget} testId="mesh-target" suffix={unit} invalid={!!target.trim() && !(t > 0)} />
                </div>
                {scale !== null && (
                  <>
                    <p className="font-semibold" data-testid="mesh-scale">
                      {format(ui.scaleResult!, { percent: n(scale * 100, 2), dims: dims(1 / scale, "mm") })}
                    </p>
                    <DownloadButton make={() => link(writeStlBinary(transformMesh(s.mesh, "keep", scale), s.mesh.name) as BlobPart, "model/stl")} name={sanitizeFileName(`${baseName(s.file.name)}-scaled`, ".stl", "model")} label={ui.downloadScaled!} />
                  </>
                )}
                <p className="text-muted text-xs">{ui.note}</p>
              </>
            );
          })()}
      </MeshSource>
    </div>
  );
}

/* ---------- T485 triangle counter ---------- */

export function MeshTriangleCounterTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const m = useMeshFile(slug, input, ui);
  const n = useNum();
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const s = m.state;
  const i = (x: number) => formatNumber(x, locale);
  return (
    <div className="space-y-4">
      <MeshSource m={m} ui={ui} accept=".stl,.obj">
        {s.kind === "ready" && (
          <>
            <p className={`font-semibold ${s.stats.watertight ? "text-[var(--color-success)]" : "text-[var(--color-warning)]"}`} data-testid="mesh-watertight">
              {s.stats.watertight ? ui.watertight : format(ui.notWatertight!, { open: i(s.stats.openEdges), nonManifold: i(s.stats.nonManifoldEdges) })}
            </p>
            <Rows
              testId="mesh-counts"
              rows={[
                [ui.triangles!, i(s.stats.triangles), "count-triangles"],
                [ui.vertices!, i(s.stats.vertices), "count-vertices"],
                [ui.edges!, i(s.stats.edges)],
                [ui.objects!, i(s.mesh.objects)],
                [ui.openEdges!, i(s.stats.openEdges)],
                [ui.nonManifold!, i(s.stats.nonManifoldEdges)],
                [ui.degenerate!, i(s.stats.degenerate)],
              ]}
            />
            <Select label={ui.modelUnit!} value={unit} onChange={setUnit} options={unitOptions(ui)} testId="mesh-unit" />
            <Rows
              testId="mesh-measures"
              rows={[
                [ui.area!, `${n((s.stats.area * MM_PER[unit] ** 2) / 100, 3)} cm²`],
                [ui.volume!, `${n((s.stats.volume * MM_PER[unit] ** 3) / 1000, 3)} cm³`, "mesh-volume"],
              ]}
            />
            <p className="text-muted text-xs">{ui.note}</p>
          </>
        )}
      </MeshSource>
    </div>
  );
}

/* ---------- T486 bounding box ---------- */

export function BoundingBoxTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const m = useMeshFile(slug, input, ui);
  const link = useBlobLink();
  const n = useNum();
  const [place, setPlace] = useState<"origin" | "center">("origin");
  const s = m.state;
  const v = (p: number[]) => p.map((x) => n(x, 4)).join(", ");
  return (
    <div className="space-y-4">
      <MeshSource m={m} ui={ui} accept=".stl,.obj">
        {s.kind === "ready" && (
          <>
            <Rows
              testId="mesh-bbox"
              rows={[
                [ui.min!, `(${v(s.stats.min)})`, "bbox-min"],
                [ui.max!, `(${v(s.stats.max)})`, "bbox-max"],
                [ui.center!, `(${v(s.stats.center)})`, "bbox-center"],
                [ui.size!, `${v(s.stats.size).replace(/, /g, " × ")}`, "bbox-size"],
                [ui.diagonal!, n(Math.hypot(...s.stats.size), 4)],
                [ui.boxVolume!, n(s.stats.size[0] * s.stats.size[1] * s.stats.size[2], 3)],
                [ui.fill!, `${n(s.stats.size.every((x) => x > 0) ? (s.stats.volume / (s.stats.size[0] * s.stats.size[1] * s.stats.size[2])) * 100 : 0, 1)} %`],
              ]}
            />
            <p className="text-muted text-xs">{ui.unitsNote}</p>
            <div className="flex flex-wrap items-end gap-3">
              <Select label={ui.place!} value={place} onChange={setPlace} options={[["origin", ui.placeOrigin!], ["center", ui.placeCenter!]]} testId="bbox-place" />
              <DownloadButton make={() => link(writeStlBinary(transformMesh(s.mesh, place), s.mesh.name) as BlobPart, "model/stl")} name={sanitizeFileName(`${baseName(s.file.name)}-${place}`, ".stl", "model")} label={ui.download!} />
            </div>
          </>
        )}
      </MeshSource>
    </div>
  );
}

/* ---------- T487 print material estimator ---------- */

export function PrintMaterialTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const m = useMeshFile(slug, input, ui);
  const n = useNum();
  const [unit, setUnit] = useState<LengthUnit>("mm");
  const [manual, setManual] = useState({ volume: "50", area: "100" });
  const [material, setMaterial] = useState("PLA");
  const [infill, setInfill] = useState("20");
  const [shell, setShell] = useState("1.2");
  const [diameter, setDiameter] = useState<"1.75" | "2.85">("1.75");
  const [price, setPrice] = useState("20");
  const s = m.state;
  const mat = MATERIALS.find((x) => x.id === material)!;
  const fromFile = s.kind === "ready";
  const volume = fromFile ? (s.stats.volume * MM_PER[unit] ** 3) / 1000 : parseNumber(manual.volume, locale);
  const area = fromFile ? (s.stats.area * MM_PER[unit] ** 2) / 100 : parseNumber(manual.area, locale);
  const nums = { infill: parseNumber(infill, locale), shell: parseNumber(shell, locale), price: parseNumber(price, locale) };
  const resin = material === "Resin";
  const ok = volume > 0 && area >= 0 && nums.infill >= 0 && nums.infill <= 100 && nums.shell >= 0 && nums.price >= 0;
  const e = ok ? estimatePrint({ volume, area, shell: resin ? 0 : nums.shell, infill: resin ? 100 : nums.infill, density: mat.density, diameter: resin ? 0 : Number(diameter), pricePerKg: nums.price }) : null;

  return (
    <div className="space-y-4">
      <MeshSource m={m} ui={ui} accept=".stl,.obj">
        {fromFile && (
          <>
            <Select label={ui.modelUnit!} value={unit} onChange={setUnit} options={unitOptions(ui)} testId="mesh-unit" />
            {!s.stats.watertight && <p className="text-sm text-[var(--color-warning)]">{ui.openWarning}</p>}
          </>
        )}
      </MeshSource>
      <div className="card grid gap-4 p-4 sm:grid-cols-2 sm:p-5">
        {!fromFile && (
          <>
            <p className="text-muted text-sm sm:col-span-2">{ui.manualHint}</p>
            <NumberField label={ui.volume!} value={manual.volume} onChange={(v) => setManual((x) => ({ ...x, volume: v }))} testId="print-volume" suffix="cm³" />
            <NumberField label={ui.area!} value={manual.area} onChange={(v) => setManual((x) => ({ ...x, area: v }))} testId="print-area" suffix="cm²" />
          </>
        )}
        <Select label={ui.material!} value={material} onChange={setMaterial} options={MATERIALS.map((x) => [x.id, `${x.id} · ${formatNumber(x.density, locale)} g/cm³`])} testId="print-material" />
        {!resin && <NumberField label={ui.infill!} value={infill} onChange={setInfill} testId="print-infill" suffix="%" invalid={!(nums.infill >= 0 && nums.infill <= 100)} />}
        {!resin && <NumberField label={ui.shell!} value={shell} onChange={setShell} testId="print-shell" suffix="mm" />}
        {!resin && <Select label={ui.diameter!} value={diameter} onChange={setDiameter} options={[["1.75", "1.75 mm"], ["2.85", "2.85 mm"]]} testId="print-diameter" />}
        <NumberField label={resin ? ui.pricePerLiterKg! : ui.pricePerKg!} value={price} onChange={setPrice} testId="print-price" />
      </div>
      {e ? (
        <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
          <p className="text-2xl font-bold" data-testid="print-grams">
            {n(e.grams, 1)} g
          </p>
          <Rows
            testId="print-result"
            rows={[
              ...(!resin ? ([[ui.length!, `${n(e.meters, 2)} m`, "print-meters"]] as [string, string, string][]) : []),
              [ui.printed!, `${n(e.printed, 2)} cm³`],
              [ui.partVolume!, `${n(volume, 2)} cm³`],
              [ui.cost!, n(e.cost, 2), "print-cost"],
            ]}
          />
          <p className="text-muted text-xs">{resin ? ui.resinNote : ui.note}</p>
        </div>
      ) : (
        <p className="text-danger text-sm">{ui.invalid}</p>
      )}
    </div>
  );
}
