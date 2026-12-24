"use client";

/** STL, OBJ, glTF and GLB viewers, and .gltf ↔ .glb conversion, all on the device. */
import { zipSync } from "fflate";
import { CircleAlert, Download } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { formatNumber } from "@/tools/units/units";
import { glbToGltf, gltfToGlb, gltfTriangles, GltfParseError, parseGlb, parseGltfJson, resolveBuffers, resourceKey, summarize, type GltfJson, type GltfSummary } from "./gltf";
import { MeshParseError, parseMesh } from "./mesh";
import { MeshViewer, type ViewerLabels } from "./MeshViewer";

type Ui = Record<string, string> & { errors?: Record<string, string> };
const uiOf = (m: unknown) => (m as { ui: Ui }).ui;
const MAX_TRIANGLES = 2_000_000;
const baseName = (name: string) => name.replace(/\.[^.]+$/, "");

const labelsOf = (ui: Ui): ViewerLabels => ({ canvas: ui.canvas!, instructions: ui.instructions!, reset: ui.resetView!, snapshot: ui.snapshot!, color: ui.color!, up: ui.up!, upZ: ui.upZ!, upY: ui.upY!, noWebgl: ui.noWebgl! });

function useUrl() {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);
  return [url, (b: Blob | null) => setUrl(b ? URL.createObjectURL(b) : null)] as const;
}

/** Size of the box around the triangles, in file units. */
function extent(p: Float32Array): [number, number, number] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let a = 0; a < 3; a++) {
      const v = p[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  return p.length ? [max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!] : [0, 0, 0];
}

function Rows({ rows, testId }: { rows: [string, ReactNode][]; testId: string }) {
  return (
    <dl className="divide-y divide-[var(--color-border)] rounded-lg border border-[var(--color-border)] text-sm" data-testid={testId}>
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[minmax(0,12rem)_minmax(0,1fr)] gap-3 px-3 py-2">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <p role="alert" className="text-danger flex items-start gap-2 font-semibold" data-testid="viewer-error">
      <CircleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" /> {message}
    </p>
  );
}

function errorText(e: unknown, ui: Ui): string {
  if (e instanceof MeshParseError) return ui.errors?.[e.reason] ?? e.reason;
  if (e instanceof GltfParseError) return e.detail === "too_many_triangles" ? format(ui.errors!.too_many!, { max: "2,000,000" }) : (ui.errors?.[e.reason] ?? e.reason);
  return ui.errors?.unknown ?? "";
}

function Pick({ ui, input, accept, multiple, onFiles, busy, compact }: { ui: Ui; input: FileInputSpec; accept: string; multiple: boolean; onFiles: (f: File[]) => void; busy: boolean; compact: boolean }) {
  const { locale } = useI18n();
  return <FileDropzone title={ui.dropTitle!} hint={format(ui.hint!, { size: formatBytes(input.maxFileBytes, locale) })} multiple={multiple} compact={compact} disabled={busy} accept={accept} onFiles={onFiles} />;
}

/* ---------- STL and OBJ viewers ---------- */

function MeshFileViewer({ slug, input, messages, kind }: ToolUiProps<FileInputSpec> & { kind: "stl" | "obj" }) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string } | { kind: "ready"; file: File; positions: Float32Array; objects: number }>({ kind: "idle" });
  async function pick(files: File[]) {
    const file = files[0];
    if (!file) return;
    if (file.size > input.maxFileBytes) return setState({ kind: "error", message: format(ui.errors!.too_large!, { size: formatBytes(input.maxFileBytes, locale) }) });
    setState({ kind: "busy" });
    recordRecent(slug);
    try {
      const mesh = parseMesh(new Uint8Array(await file.arrayBuffer()), file.name);
      const tris = mesh.positions.length / 9;
      if (!tris) return setState({ kind: "error", message: ui.errors!.empty! });
      if (tris > MAX_TRIANGLES) return setState({ kind: "error", message: format(ui.errors!.too_many!, { max: formatNumber(MAX_TRIANGLES, locale) }) });
      setState({ kind: "ready", file, positions: mesh.positions, objects: mesh.objects });
    } catch (e) {
      setState({ kind: "error", message: errorText(e, ui) });
    }
  }
  const n = (v: number) => formatNumber(Number(v.toPrecision(6)), locale);
  return (
    <div className="space-y-4">
      <Pick ui={ui} input={input} accept={kind === "stl" ? ".stl,model/stl" : ".obj"} multiple={false} onFiles={(f) => void pick(f)} busy={state.kind === "busy"} compact={state.kind === "ready"} />
      {state.kind === "busy" && <p className="text-muted text-sm">{ui.reading}</p>}
      {state.kind === "error" && <ErrorLine message={state.message} />}
      {state.kind === "ready" && (
        <div className="card space-y-4 p-4 sm:p-5">
          <MeshViewer positions={state.positions} labels={labelsOf(ui)} defaultUp={kind === "stl" ? "z" : "y"} snapshotName={sanitizeFileName(`${baseName(state.file.name)}-view`, ".png", "model-view")} />
          <Rows
            testId="viewer-stats"
            rows={[
              [ui.file!, `${state.file.name} · ${formatBytes(state.file.size, locale)}`],
              [ui.triangles!, formatNumber(state.positions.length / 9, locale)],
              ...(kind === "obj" ? ([[ui.objects!, formatNumber(state.objects, locale)]] as [string, string][]) : []),
              [ui.size!, `${extent(state.positions).map(n).join(" × ")} ${ui.units}`],
            ]}
          />
        </div>
      )}
    </div>
  );
}

export const StlViewerTool = (p: ToolUiProps<FileInputSpec>) => <MeshFileViewer {...p} kind="stl" />;
export const ObjViewerTool = (p: ToolUiProps<FileInputSpec>) => <MeshFileViewer {...p} kind="obj" />;

/* ---------- glTF loading shared by the viewers and converters ---------- */

type LoadedGltf = { main: File; json: GltfJson; bin: Uint8Array | null; resources: Map<string, Uint8Array>; others: File[] };

/** A .glb, or a .gltf plus the files it refers to. */
async function loadGltf(files: File[], want: "gltf" | "glb" | "either"): Promise<LoadedGltf | "no_main"> {
  const main = files.find((f) => (want !== "gltf" && /\.glb$/i.test(f.name)) || (want !== "glb" && /\.gltf$/i.test(f.name)));
  if (!main) return "no_main";
  const bytes = new Uint8Array(await main.arrayBuffer());
  const others = files.filter((f) => f !== main);
  const resources = new Map<string, Uint8Array>();
  for (const f of others) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const data = new Uint8Array(await f.arrayBuffer());
    resources.set(resourceKey(rel), data);
    resources.set(resourceKey(f.name), data);
  }
  if (/\.glb$/i.test(main.name)) {
    const { json, bin } = parseGlb(bytes);
    return { main, json, bin, resources, others };
  }
  return { main, json: parseGltfJson(new TextDecoder().decode(bytes)), bin: null, resources, others };
}

function summaryRows(ui: Ui, s: GltfSummary, locale: string, tris: number | null): [string, string][] {
  const f = (v: number) => formatNumber(v, locale);
  return [
    ...(tris !== null ? ([[ui.triangles!, f(tris)]] as [string, string][]) : []),
    [ui.meshes!, `${f(s.meshes)} · ${format(ui.primitives!, { n: f(s.primitives) })}`],
    [ui.nodes!, f(s.nodes)],
    [ui.materials!, `${f(s.materials)} · ${format(ui.texturesImages!, { t: f(s.textures), i: f(s.images) })}`],
    [ui.animations!, `${f(s.animations)} · ${format(ui.skins!, { n: f(s.skins) })}`],
    [ui.extensions!, s.extensionsUsed.length ? s.extensionsUsed.join(", ") : "—"],
    ...(s.generator ? ([[ui.generator!, s.generator]] as [string, string][]) : []),
  ];
}

function GltfViewer({ slug, input, messages, kind }: ToolUiProps<FileInputSpec> & { kind: "gltf" | "glb" }) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string } | { kind: "ready"; main: File; positions: Float32Array; colors: Float32Array; skipped: number; missing: string[]; summary: GltfSummary }>({ kind: "idle" });
  async function pick(files: File[]) {
    if (!files.length) return;
    const total = files.reduce((n, f) => n + f.size, 0);
    if (files.some((f) => f.size > input.maxFileBytes) || total > input.maxTotalBytes) return setState({ kind: "error", message: format(ui.errors!.too_large!, { size: formatBytes(input.maxFileBytes, locale) }) });
    setState({ kind: "busy" });
    recordRecent(slug);
    try {
      const g = await loadGltf(files, kind);
      if (g === "no_main") return setState({ kind: "error", message: ui.errors!.no_main! });
      const { buffers, missing } = resolveBuffers(g.json, g.bin, g.resources);
      const tri = gltfTriangles(g.json, buffers, MAX_TRIANGLES);
      if (!tri.positions.length) return setState({ kind: "error", message: missing.length ? format(ui.errors!.missing!, { files: missing.join(", ") }) : ui.errors!.empty! });
      setState({ kind: "ready", main: g.main, positions: tri.positions, colors: tri.colors, skipped: tri.skipped, missing, summary: summarize(g.json) });
    } catch (e) {
      setState({ kind: "error", message: errorText(e, ui) });
    }
  }
  return (
    <div className="space-y-4">
      <Pick ui={ui} input={input} accept={kind === "glb" ? ".glb,model/gltf-binary" : ".gltf,.bin,.png,.jpg,.jpeg,.webp,.ktx2,model/gltf+json"} multiple={kind === "gltf"} onFiles={(f) => void pick(f)} busy={state.kind === "busy"} compact={state.kind === "ready"} />
      {state.kind === "busy" && <p className="text-muted text-sm">{ui.reading}</p>}
      {state.kind === "error" && <ErrorLine message={state.message} />}
      {state.kind === "ready" && (
        <div className="card space-y-4 p-4 sm:p-5">
          <MeshViewer positions={state.positions} colors={state.colors} labels={labelsOf(ui)} defaultUp="y" snapshotName={sanitizeFileName(`${baseName(state.main.name)}-view`, ".png", "model-view")} />
          {state.missing.length > 0 && <p className="text-sm">{format(ui.errors!.missing!, { files: state.missing.join(", ") })}</p>}
          {state.skipped > 0 && <p className="text-muted text-sm">{format(ui.skipped!, { n: state.skipped })}</p>}
          <Rows testId="viewer-stats" rows={[[ui.file!, `${state.main.name} · ${formatBytes(state.main.size, locale)}`], ...summaryRows(ui, state.summary, locale, state.positions.length / 9)]} />
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
    </div>
  );
}

export const GltfViewerTool = (p: ToolUiProps<FileInputSpec>) => <GltfViewer {...p} kind="gltf" />;
export const GlbViewerTool = (p: ToolUiProps<FileInputSpec>) => <GltfViewer {...p} kind="glb" />;

/* ---------- converters ---------- */

function Result({ ui, url, name, size, children }: { ui: Ui; url: string; name: string; size: number; children?: ReactNode }) {
  const { locale } = useI18n();
  return (
    <div className="card space-y-3 p-4 sm:p-5" aria-live="polite">
      <p className="text-sm" data-testid="result-summary">
        <span className="font-semibold">{name}</span> · {formatBytes(size, locale)}
      </p>
      {children}
      <a href={url} download={name} className="btn btn-primary" data-testid="download-link">
        <Download size={18} aria-hidden="true" /> {ui.download}
      </a>
    </div>
  );
}

export function GltfToGlbTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [url, setBlob] = useUrl();
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string } | { kind: "ready"; name: string; size: number; missingImages: string[]; images: number; summary: GltfSummary; extra: number }>({ kind: "idle" });
  async function pick(files: File[]) {
    if (!files.length) return;
    setBlob(null);
    if (files.some((f) => f.size > input.maxFileBytes) || files.reduce((n, f) => n + f.size, 0) > input.maxTotalBytes) return setState({ kind: "error", message: format(ui.errors!.too_large!, { size: formatBytes(input.maxFileBytes, locale) }) });
    setState({ kind: "busy" });
    recordRecent(slug);
    try {
      const g = await loadGltf(files, "gltf");
      if (g === "no_main") return setState({ kind: "error", message: ui.errors!.no_main! });
      const bufferUris = new Set((g.json.buffers ?? []).map((b) => b.uri ?? "(buffer)"));
      const res = gltfToGlb(g.json, g.resources);
      const missingBuffers = res.missing.filter((m) => bufferUris.has(m));
      if (missingBuffers.length) return setState({ kind: "error", message: format(ui.errors!.missing!, { files: missingBuffers.join(", ") }) });
      const name = sanitizeFileName(baseName(g.main.name), ".glb", "model");
      setBlob(new Blob([res.glb as BlobPart], { type: "model/gltf-binary" }));
      const used = new Set([...(g.json.buffers ?? []), ...(g.json.images ?? [])].map((x) => (x.uri ? resourceKey(x.uri).split("/").pop() : "")));
      setState({ kind: "ready", name, size: res.glb.length, missingImages: res.missing.filter((m) => !bufferUris.has(m)), images: res.embeddedImages, summary: summarize(g.json), extra: g.others.filter((f) => !used.has(resourceKey(f.name))).length });
    } catch (e) {
      setState({ kind: "error", message: errorText(e, ui) });
    }
  }
  return (
    <div className="space-y-4">
      <Pick ui={ui} input={input} accept=".gltf,.bin,.png,.jpg,.jpeg,.webp,.ktx2,model/gltf+json" multiple onFiles={(f) => void pick(f)} busy={state.kind === "busy"} compact={state.kind === "ready"} />
      {state.kind === "busy" && <p className="text-muted text-sm">{ui.reading}</p>}
      {state.kind === "error" && <ErrorLine message={state.message} />}
      {state.kind === "ready" && url && (
        <Result ui={ui} url={url} name={state.name} size={state.size}>
          <p className="text-sm" data-testid="glb-images">
            {format(ui.embedded!, { n: state.images })}
          </p>
          {state.missingImages.length > 0 && (
            <p className="text-sm" data-testid="glb-missing">
              {format(ui.missingImages!, { files: state.missingImages.join(", ") })}
            </p>
          )}
          {state.extra > 0 && <p className="text-muted text-sm">{format(ui.unused!, { n: state.extra })}</p>}
          <Rows testId="viewer-stats" rows={summaryRows(ui, state.summary, locale, null)} />
        </Result>
      )}
    </div>
  );
}

export function GlbToGltfTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = uiOf(messages);
  const { locale } = useI18n();
  const [url, setBlob] = useUrl();
  const [mode, setMode] = useState<"embedded" | "separate">("embedded");
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "error"; message: string } | { kind: "ready"; name: string; size: number; files: string[]; summary: GltfSummary }>({ kind: "idle" });
  async function convert(f: File, m: typeof mode) {
    setBlob(null);
    if (f.size > input.maxFileBytes) return setState({ kind: "error", message: format(ui.errors!.too_large!, { size: formatBytes(input.maxFileBytes, locale) }) });
    setState({ kind: "busy" });
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const base = baseName(f.name);
      const res = glbToGltf(bytes, m, base);
      const summary = summarize(parseGltfJson(res.gltf));
      const gltfName = sanitizeFileName(base, ".gltf", "model");
      if (m === "embedded" || !res.files.length) {
        setBlob(new Blob([res.gltf], { type: "model/gltf+json" }));
        setState({ kind: "ready", name: gltfName, size: new TextEncoder().encode(res.gltf).length, files: [gltfName], summary });
      } else {
        const entries: Record<string, Uint8Array> = { [gltfName]: new TextEncoder().encode(res.gltf) };
        for (const x of res.files) entries[x.name] = x.bytes;
        const zip = zipSync(entries, { level: 0 });
        setBlob(new Blob([zip as BlobPart], { type: "application/zip" }));
        setState({ kind: "ready", name: sanitizeFileName(base, ".zip", "model"), size: zip.length, files: Object.keys(entries), summary });
      }
    } catch (e) {
      setState({ kind: "error", message: errorText(e, ui) });
    }
  }
  return (
    <div className="space-y-4">
      <Pick
        ui={ui}
        input={input}
        accept=".glb,model/gltf-binary"
        multiple={false}
        onFiles={(f) => {
          if (!f[0]) return;
          setFile(f[0]);
          recordRecent(slug);
          void convert(f[0], mode);
        }}
        busy={state.kind === "busy"}
        compact={!!file}
      />
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="mb-1 font-semibold">{ui.output}</legend>
        {(["embedded", "separate"] as const).map((m) => (
          <label key={m} className="flex min-h-10 items-center gap-2">
            <input
              type="radio"
              name="glb-mode"
              className="accent-[var(--color-accent)]"
              checked={mode === m}
              onChange={() => {
                setMode(m);
                if (file) void convert(file, m);
              }}
              data-testid={`glb-mode-${m}`}
            />
            {ui[m]}
          </label>
        ))}
      </fieldset>
      {state.kind === "busy" && <p className="text-muted text-sm">{ui.reading}</p>}
      {state.kind === "error" && <ErrorLine message={state.message} />}
      {state.kind === "ready" && url && (
        <Result ui={ui} url={url} name={state.name} size={state.size}>
          <p className="text-muted text-sm [overflow-wrap:anywhere]" data-testid="gltf-files">
            {state.files.join(", ")}
          </p>
          <Rows testId="viewer-stats" rows={summaryRows(ui, state.summary, locale, null)} />
        </Result>
      )}
    </div>
  );
}

