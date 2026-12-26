"use client";

/**
 * Video tools that encode the picture again: compress, resize, flip, WebM to MP4, MP4 to WebM.
 * The engine (tools/video/transcode) decodes and encodes with WebCodecs in a worker; sound the
 * target can hold is copied unchanged.
 */
import { Download, FlipHorizontal2, LoaderCircle, Minimize2, Scaling, Square, ArrowRightLeft } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { VideoInfo } from "./container";
import type { RemuxCode } from "./remux/worker-api";
import { ErrorLine, stemOf, useVideoFile, VideoPicker } from "./shared";
import type { Target, TranscodeOptions } from "./transcode/engine";
import type { TranscodeMethods } from "./transcode/worker-api";

type M = TranscodeMethods;
type Res = M["transcode"]["result"];
type Result = { url: string; name: string; size: number; lines: string[] };
type Common = ReturnType<typeof useI18n>["common"];

/** Feature check on this side too, so the page says so before anyone waits for an error. */
const canEncode = () => typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined" && typeof OffscreenCanvas !== "undefined";

/** The target family that keeps the source's kind of file. */
const SAME: Record<VideoInfo["container"], Target> = { mp4: "mp4", mov: "mp4", webm: "webm", mkv: "mkv", avi: "mp4" };
const FAMILIES: Record<Target, TranscodeOptions["video"]> = { mp4: ["avc", "vp9"], webm: ["vp9", "vp8"], mkv: ["avc", "vp9"] };

/** The picture as players show it: pixel aspect applied and the rotation setting followed. */
function shownSize(info: VideoInfo): { width: number; height: number } | null {
  const v = info.tracks.find((t) => t.kind === "video");
  if (!v?.width || !v.height) return null;
  const w = v.displayWidth ?? v.width;
  const h = v.displayHeight ?? v.height;
  return v.rotation === 90 || v.rotation === 270 ? { width: h, height: w } : { width: w, height: h };
}

function useTranscoder() {
  const client = useRef<WorkerClient<M> | null>(null);
  useEffect(() => {
    const c = WorkerClient.isSupported() ? new WorkerClient<M>(() => new Worker(new URL("./transcode/transcode.worker.ts", import.meta.url), { type: "module", name: "video-transcode" })) : null;
    client.current = c;
    return () => c?.dispose();
  }, []);
  return async (payload: M["transcode"]["payload"], onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Res> => {
    if (client.current) return client.current.call("transcode", payload, { onProgress, signal });
    const run = await import("./transcode/run");
    return run.transcode(payload, onProgress);
  };
}

function resultLines(res: Res, common: Common): string[] {
  const t = common.transcode;
  const out: string[] = [];
  if (res.video) out.push(res.video.copied ? format(t.pictureCopied, { codec: res.video.codec }) : format(t.picture, { codec: res.video.codec, width: res.video.width, height: res.video.height }));
  for (const a of res.audio ?? []) out.push(format(a.copied ? t.soundCopied : t.soundEncoded, { codec: a.codec }));
  const left = res.left ?? [];
  if (!res.audio?.length && !left.some((l) => l.kind === "audio")) out.push(t.noSound);
  if (res.turned) out.push(t.turned);
  for (const l of left) out.push(format(t.leftOut, { kind: t.kinds[l.kind === "other" ? "misc" : l.kind], codec: l.codec }));
  return out;
}

function useTranscodeTool(slug: string, input: FileInputSpec) {
  const { common, locale } = useI18n();
  const t = common.transcode;
  const state = useVideoFile(slug, input);
  const call = useTranscoder();
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [keepTags, setKeepTags] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => queueMicrotask(() => setSupported(canEncode())), []);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (state.file) queueMicrotask(() => (setResult(null), setError(null), setNote(null)));
  }, [state.file]);
  useEffect(() => () => abort.current?.abort(), []);

  const messageFor = (code: RemuxCode, detail?: string) => {
    if (code === "not_supported" && detail === "encoder") return t.errors.encoder;
    if (code === "not_supported" && (detail === "webcodecs" || detail === "canvas")) return t.unsupported;
    if (code === "codec") return format(t.errors.codec, { codec: detail ?? "?" });
    if (code === "damaged") return t.errors.damaged;
    return common.remux.errors[code];
  };

  async function run(options: Omit<TranscodeOptions, "keepTags">, suffix: string, compare = false) {
    const file = state.file;
    if (!file) return;
    setError(null);
    setNote(null);
    setResult(null);
    setBusy(t.preparing);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await call({ file, options: { ...options, keepTags } }, (done, total) => total > 0 && setBusy(format(t.working, { percent: Math.round((done / total) * 100) })), controller.signal);
      if (res.error || !res.blob) return setError(messageFor(res.error ?? "damaged", res.detail));
      const ext = `.${options.target}`;
      const name = sanitizeFileName(`${stemOf(file)}${suffix}${ext}`, ext, "video");
      const sizes = format(t.sizes, { before: formatBytes(file.size, locale), after: formatBytes(res.blob.size, locale) });
      const change = Math.round(Math.abs(1 - res.blob.size / file.size) * 100);
      const verdict = compare ? (res.blob.size < file.size ? ` ${format(t.smaller, { percent: change })}` : ` ${format(t.larger, { percent: change })}`) : "";
      setResult({ url: URL.createObjectURL(res.blob), name, size: res.blob.size, lines: [sizes + verdict, ...resultLines(res, common)] });
      recordRecent(slug);
      requestAnimationFrame(() => heading.current?.focus());
    } catch {
      if (controller.signal.aborted) setNote(t.stopped);
      else setError(common.errors.unknown);
    } finally {
      abort.current = null;
      setBusy(null);
    }
  }

  return { state, supported, busy, error, note, result, keepTags, setKeepTags, heading, run, stop: () => abort.current?.abort() };
}
type Tool = ReturnType<typeof useTranscodeTool>;

function Shell({ tool, input, hint, wrong, run, icon: Icon, onRun, ready = true, children }: { tool: Tool; input: FileInputSpec; hint: string; wrong: string; run: string; icon: typeof Scaling; onRun: () => void; ready?: boolean; children?: React.ReactNode }) {
  const { common } = useI18n();
  const t = common.transcode;
  return (
    <div className="space-y-5">
      {!tool.supported && <ErrorLine text={t.unsupported} testId="transcode-unsupported" />}
      <VideoPicker state={tool.state} input={input} disabled={!!tool.busy} hint={hint} wrongContainer={wrong} />
      {tool.state.file && tool.state.info && (
        <div className="card space-y-4 p-4 sm:p-5">
          {children}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={tool.keepTags} onChange={(e) => tool.setKeepTags(e.target.checked)} disabled={!!tool.busy} data-testid="transcode-keep-tags" />
            <span>
              {common.remux.keepTags}
              <span className="text-muted block text-xs">{common.remux.keepTagsHint}</span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-primary" onClick={onRun} disabled={!!tool.busy || !tool.supported || !ready} data-testid="transcode-run">
              {tool.busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : <Icon size={18} aria-hidden="true" />}
              <span aria-live="polite">{tool.busy ?? run}</span>
            </button>
            {tool.busy && (
              <button type="button" className="btn" onClick={tool.stop} data-testid="transcode-stop">
                <Square size={16} aria-hidden="true" /> {t.cancel}
              </button>
            )}
          </div>
          <p className="text-muted text-xs">{t.note}</p>
        </div>
      )}
      {tool.note && (
        <p className="text-muted text-sm" role="status" data-testid="transcode-note">
          {tool.note}
        </p>
      )}
      {tool.error && <ErrorLine text={tool.error} testId="transcode-error" />}
      <ResultCard res={tool.result} heading={tool.heading} />
    </div>
  );
}

function ResultCard({ res, heading }: { res: Result | null; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { common, locale } = useI18n();
  if (!res) return null;
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="transcode-done" data-testid="transcode-result">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="transcode-done" ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {common.remux.resultTitle}
        </h2>
        <a href={res.url} download={res.name} className="btn btn-primary ml-auto min-h-10" data-testid="download-link">
          <Download size={16} aria-hidden="true" /> {common.actions.download}
        </a>
      </div>
      <p className="text-muted text-sm" data-testid="transcode-summary">
        {res.name} · {formatBytes(res.size, locale)}
      </p>
      {res.lines.map((l, i) => (
        <p key={i} className="text-sm" data-testid="transcode-line">
          {l}
        </p>
      ))}
      <video src={res.url} controls muted playsInline preload="metadata" className="max-h-[320px] w-full rounded-lg bg-black" aria-label={common.remux.preview} data-testid="transcode-preview" />
    </section>
  );
}

function Choice<V extends string>({ legend, value, options, onChange, disabled, name }: { legend: string; value: V; options: { value: V; label: string; hint?: string }[]; onChange: (v: V) => void; disabled?: boolean; name: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${value === o.value ? "border-[var(--color-accent)]" : "border-[var(--color-border)]"}`}>
            <input type="radio" name={name} className="mt-0.5 accent-[var(--color-accent)]" checked={value === o.value} onChange={() => onChange(o.value)} disabled={disabled} data-testid={`${name}-${o.value}`} />
            <span>
              {o.label}
              {o.hint && <span className="text-muted block text-xs">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const SHORT_SIDES = [2160, 1440, 1080, 720, 480, 360, 240];

type CompressUi = Messages["tools"]["compress-video"]["ui"];
export function CompressVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: CompressUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const [quality, setQuality] = useState<"small" | "balanced" | "high">("balanced");
  const [size, setSize] = useState("keep");
  const id = useId();
  const info = tool.state.info;
  const shown = info && shownSize(info);
  const short = shown ? Math.min(shown.width, shown.height) : 0;
  const sides = SHORT_SIDES.filter((s) => s < short);
  const chosen = size !== "keep" && sides.includes(Number(size)) ? Number(size) : null;
  return (
    <Shell
      tool={tool}
      input={input}
      hint={ui.hint}
      wrong={ui.wrongContainer}
      run={ui.run}
      icon={Minimize2}
      onRun={() => info && void tool.run({ target: SAME[info.container], video: FAMILIES[SAME[info.container]], quality, shortSide: chosen }, "-compressed", true)}
    >
      <Choice
        legend={ui.quality}
        name="transcode-quality"
        value={quality}
        onChange={setQuality}
        disabled={!!tool.busy}
        options={[
          { value: "small", label: ui.qualities.small, hint: ui.qualityHints.small },
          { value: "balanced", label: ui.qualities.balanced, hint: ui.qualityHints.balanced },
          { value: "high", label: ui.qualities.high, hint: ui.qualityHints.high },
        ]}
      />
      {sides.length > 0 && (
        <div className="space-y-1">
          <label htmlFor={`${id}-size`} className="text-sm font-medium">
            {ui.size}
          </label>
          <select id={`${id}-size`} className="input max-w-xs" value={chosen ? String(chosen) : "keep"} onChange={(e) => setSize(e.target.value)} disabled={!!tool.busy} data-testid="transcode-size">
            <option value="keep">{shown && format(ui.keepSize, { width: shown.width, height: shown.height })}</option>
            {sides.map((s) => (
              <option key={s} value={s}>
                {format(ui.sizeOption, { p: s })}
              </option>
            ))}
          </select>
        </div>
      )}
    </Shell>
  );
}

type ResizeUi = Messages["tools"]["resize-video"]["ui"];
export function ResizeVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: ResizeUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const [choice, setChoice] = useState<string | null>(null);
  const [width, setWidth] = useState("");
  const id = useId();
  const info = tool.state.info;
  const shown = info && shownSize(info);
  const short = shown ? Math.min(shown.width, shown.height) : 0;
  const sides = SHORT_SIDES.filter((s) => s < short);
  const pick = choice ?? (sides.length ? String(sides[0]) : "custom");
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const sizeFor = (side: number) => (shown ? (shown.width <= shown.height ? { width: even(side), height: even((side * shown.height) / shown.width) } : { width: even((side * shown.width) / shown.height), height: even(side) }) : null);
  const customW = Math.round(Number(width));
  const customOk = shown && Number.isFinite(customW) && customW >= 16 && customW <= 7680;
  const custom = customOk ? { width: even(customW), height: even((customW * shown.height) / shown.width) } : null;
  const target = info ? SAME[info.container] : "mp4";
  return (
    <Shell
      tool={tool}
      input={input}
      hint={ui.hint}
      wrong={ui.wrongContainer}
      run={ui.run}
      icon={Scaling}
      ready={pick !== "custom" || !!custom}
      onRun={() => {
        if (!info) return;
        if (pick === "custom") {
          if (custom) void tool.run({ target, video: FAMILIES[target], quality: "keep", fit: custom, exact: true }, `-${custom.width}x${custom.height}`);
        } else void tool.run({ target, video: FAMILIES[target], quality: "keep", shortSide: Number(pick) }, `-${pick}p`);
      }}
    >
      {shown && <p className="text-sm">{format(ui.now, { width: shown.width, height: shown.height })}</p>}
      <Choice
        legend={ui.size}
        name="transcode-resize"
        value={pick}
        onChange={setChoice}
        disabled={!!tool.busy}
        options={[
          ...sides.map((s) => {
            const z = sizeFor(s);
            return { value: String(s), label: format(ui.preset, { p: s }), hint: z ? `${z.width} × ${z.height}` : undefined };
          }),
          { value: "custom", label: ui.custom },
        ]}
      />
      {pick === "custom" && (
        <div className="space-y-1">
          <label htmlFor={`${id}-w`} className="block text-sm font-medium">
            {ui.width}
          </label>
          <input id={`${id}-w`} type="number" inputMode="numeric" min={16} max={7680} className="input max-w-[10rem]" value={width} onChange={(e) => setWidth(e.target.value)} disabled={!!tool.busy} data-testid="transcode-width" />
          <p className="text-muted text-xs" data-testid="transcode-height">
            {custom ? format(ui.heightFollows, { width: custom.width, height: custom.height }) : ui.widthRange}
          </p>
        </div>
      )}
    </Shell>
  );
}

type FlipUi = Messages["tools"]["flip-video"]["ui"];
export function FlipVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: FlipUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const [way, setWay] = useState<"h" | "v" | "both">("h");
  const info = tool.state.info;
  const target = info ? SAME[info.container] : "mp4";
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer} run={ui.run} icon={FlipHorizontal2} onRun={() => info && void tool.run({ target, video: FAMILIES[target], quality: "keep", flipH: way !== "v", flipV: way !== "h" }, "-flipped")}>
      <Choice
        legend={ui.direction}
        name="transcode-flip"
        value={way}
        onChange={setWay}
        disabled={!!tool.busy}
        options={[
          { value: "h", label: ui.directions.h, hint: ui.directionHints.h },
          { value: "v", label: ui.directions.v, hint: ui.directionHints.v },
          { value: "both", label: ui.directions.both, hint: ui.directionHints.both },
        ]}
      />
    </Shell>
  );
}

type ConvertUi = Messages["tools"]["webm-to-mp4"]["ui"];
function ConvertTool({ slug, input, messages, target }: ToolUiProps<FileInputSpec> & { target: "mp4" | "webm" }) {
  const ui = (messages as { ui: ConvertUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const info = tool.state.info;
  const options: Omit<TranscodeOptions, "keepTags"> =
    target === "mp4"
      ? // H.264 and AAC play everywhere; H.264 sources are copied, and VP9 or AV1 too where no H.264 encoder exists.
        { target, video: ["avc", "vp9"], quality: "keep", copyVideo: ["avc1", "avc3"], copyIfNoEncoder: ["vp09", "av01"], compatibleAudio: true }
      : { target, video: ["vp9", "vp8"], quality: "keep", copyVideo: ["vp09", "vp8", "av01"] };
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer} run={ui.run} icon={ArrowRightLeft} onRun={() => info && void tool.run(options, "")}>
      <p className="text-sm">{ui.what}</p>
    </Shell>
  );
}

export function WebmToMp4Tool(props: ToolUiProps<FileInputSpec>) {
  return <ConvertTool {...props} target="mp4" />;
}
export function Mp4ToWebmTool(props: ToolUiProps<FileInputSpec>) {
  return <ConvertTool {...props} target="webm" />;
}
