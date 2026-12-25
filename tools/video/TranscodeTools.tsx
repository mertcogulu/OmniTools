"use client";

/**
 * Video tools that encode the picture again: compress, resize, flip, crop, aspect ratio, speed,
 * frame rate, watermark, burned-in subtitles, merging, WebM to MP4 and MP4 to WebM.
 * The engine (tools/video/transcode) decodes and encodes with WebCodecs in a worker; sound the
 * target can hold is copied unchanged.
 */
import { ArrowDown, ArrowRightLeft, ArrowUp, Captions, Crop, Download, FastForward, FlipHorizontal2, Gauge, LoaderCircle, Merge, Minimize2, Proportions, Scaling, Square, Stamp, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import { CropFrame } from "@/tools/image/shared/CropFrame";
import { centredRect, type Rect } from "@/tools/image/shared/geometry";
import type { ToolUiProps } from "@/tools/types";
import type { VideoInfo } from "./container";
import type { RemuxCode } from "./remux/worker-api";
import { ErrorLine, stemOf, useObjectUrl, useVideoFile, VideoPicker } from "./shared";
import type { Target, TranscodeOptions } from "./transcode/engine";
import { cueText, drawCue, drawMark, type Cue, type Mark, type Spot, type SubtitleStyle } from "./transcode/paint";
import { parseSubtitles } from "./transcode/subtitles";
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
  type OnProgress = (done: number, total: number) => void;
  return {
    transcode: async (payload: M["transcode"]["payload"], onProgress: OnProgress, signal: AbortSignal): Promise<Res> => {
      if (client.current) return client.current.call("transcode", payload, { onProgress, signal });
      const run = await import("./transcode/run");
      return run.transcode(payload, onProgress);
    },
    merge: async (payload: M["merge"]["payload"], onProgress: OnProgress, signal: AbortSignal): Promise<M["merge"]["result"]> => {
      if (client.current) return client.current.call("merge", payload, { onProgress, signal });
      const run = await import("./transcode/run");
      return run.merge(payload, onProgress);
    },
  };
}

function resultLines(res: Res, common: Common): string[] {
  const t = common.transcode;
  const out: string[] = [];
  if (res.video) out.push(res.video.copied ? format(t.pictureCopied, { codec: res.video.codec }) : format(t.picture, { codec: res.video.codec, width: res.video.width, height: res.video.height }));
  if (res.video?.frameRate) out.push(format(t.frameRate, { fps: res.video.frameRate }));
  for (const a of res.audio ?? []) out.push(format(a.copied ? t.soundCopied : t.soundEncoded, { codec: a.codec }));
  const left = res.left ?? [];
  if (res.muted) out.push(t.soundRemoved);
  else if (!res.audio?.length && !left.some((l) => l.kind === "audio")) out.push(t.noSound);
  if (res.turned) out.push(t.turned);
  for (const l of left) out.push(format(t.leftOut, { kind: t.kinds[l.kind === "other" ? "misc" : l.kind], codec: l.codec }));
  return out;
}

function useTranscodeTool(slug: string, input: FileInputSpec) {
  const { common, locale } = useI18n();
  const t = common.transcode;
  const state = useVideoFile(slug, input);
  const call = useTranscoder().transcode;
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
    if (code === "not_supported" && detail === "image") return t.errors.image;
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

  return { state, common, supported, busy, error, note, result, keepTags, setKeepTags, heading, run, stop: () => abort.current?.abort() };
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

const evenSide = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** The chosen file's picture at a chosen moment, sized to `shown` so a crop frame can lie on it. */
function FramePreview({ file, shown, at, label }: { file: File; shown: { width: number; height: number }; at: number; label: string }) {
  const url = useObjectUrl(file);
  const [failed, setFailed] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current && video.current.readyState >= 1) video.current.currentTime = at;
  }, [at]);
  const style = { width: `calc(50vh * ${shown.width / shown.height})`, maxWidth: "100%", aspectRatio: `${shown.width} / ${shown.height}` };
  if (!url || failed === url) return <div className="block bg-black" style={style} role="img" aria-label={label} data-testid="crop-preview-missing" />;
  return (
    <video
      ref={video}
      src={url}
      muted
      playsInline
      preload="auto"
      className="block bg-black object-fill"
      style={style}
      aria-label={label}
      onLoadedMetadata={(e) => void (e.currentTarget.currentTime = at || 0.001)}
      onError={() => setFailed(url)}
      data-testid="crop-preview"
    />
  );
}

type CropUi = Messages["tools"]["crop-video"]["ui"];
export function CropVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: CropUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const id = useId();
  const { file, info } = tool.state;
  const shown = info && shownSize(info);
  const [picked, setPicked] = useState<{ file: File; rect: Rect; aspect: string } | null>(null);
  const [at, setAt] = useState<{ file: File; time: number } | null>(null);
  const mine = picked && picked.file === file ? picked : null;
  const crop = mine?.rect ?? (shown ? { x: 0, y: 0, width: shown.width, height: shown.height } : null);
  const aspect = mine?.aspect ?? "free";
  const time = at && at.file === file ? at.time : 0;
  const duration = info?.duration ?? 0;
  const whole = !!crop && !!shown && crop.x === 0 && crop.y === 0 && crop.width === shown.width && crop.height === shown.height;
  const target = info ? SAME[info.container] : "mp4";
  return (
    <Shell
      tool={tool}
      input={input}
      hint={ui.hint}
      wrong={ui.wrongContainer}
      run={ui.run}
      icon={Crop}
      ready={!!crop && !whole}
      onRun={() => crop && void tool.run({ target, video: FAMILIES[target], quality: "keep", crop }, "-cropped")}
    >
      {file && shown && crop && (
        <>
          <CropFrame
            bounds={shown}
            crop={crop}
            setCrop={(rect) => setPicked((p) => ({ file, rect, aspect: p && p.file === file ? p.aspect : "free" }))}
            aspect={aspect}
            setAspect={(a) => setPicked((p) => ({ file, rect: p && p.file === file ? p.rect : crop, aspect: a }))}
            disabled={!!tool.busy}
            helpId={`${id}-help`}
          >
            <FramePreview file={file} shown={shown} at={time} label={ui.preview} />
          </CropFrame>
          {duration > 0 && (
            <div className="space-y-1">
              <label htmlFor={`${id}-at`} className="block text-sm font-medium">
                {format(ui.moment, { time: clock(time) })}
              </label>
              <input id={`${id}-at`} type="range" min={0} max={duration} step={0.01} value={time} onChange={(e) => setAt({ file, time: Number(e.target.value) })} className="w-full max-w-md accent-[var(--color-accent)]" data-testid="crop-moment" />
            </div>
          )}
          <p className="text-sm" data-testid="crop-size">
            {whole ? ui.wholePicture : format(ui.result, { width: evenSide(crop.width), height: evenSide(crop.height) })}
          </p>
        </>
      )}
    </Shell>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

const RATIOS = [
  { id: "wide", label: "16:9", ratio: 16 / 9 },
  { id: "tall", label: "9:16", ratio: 9 / 16 },
  { id: "square", label: "1:1", ratio: 1 },
  { id: "portrait", label: "4:5", ratio: 4 / 5 },
  { id: "classic", label: "4:3", ratio: 4 / 3 },
] as const;
type RatioId = (typeof RATIOS)[number]["id"];

type AspectUi = Messages["tools"]["change-video-aspect-ratio"]["ui"];
export function AspectVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: AspectUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const [choice, setChoice] = useState<RatioId>("tall");
  const [mode, setMode] = useState<"bars" | "crop">("bars");
  const info = tool.state.info;
  const shown = info && shownSize(info);
  const r = RATIOS.find((x) => x.id === choice)!;
  const same = !!shown && Math.abs(shown.width / shown.height - r.ratio) < 0.01;
  const short = shown ? Math.min(shown.width, shown.height) : 0;
  const pad = r.ratio >= 1 ? { width: evenSide(short * r.ratio), height: evenSide(short) } : { width: evenSide(short), height: evenSide(short / r.ratio) };
  const crop = shown ? centredRect(shown, r.ratio) : null;
  const out = mode === "bars" ? pad : crop ? { width: evenSide(crop.width), height: evenSide(crop.height) } : null;
  const target = info ? SAME[info.container] : "mp4";
  return (
    <Shell
      tool={tool}
      input={input}
      hint={ui.hint}
      wrong={ui.wrongContainer}
      run={ui.run}
      icon={Proportions}
      ready={!!shown && !same}
      onRun={() => {
        const suffix = `-${r.label.replace(":", "x")}`;
        if (mode === "bars") void tool.run({ target, video: FAMILIES[target], quality: "keep", pad }, suffix);
        else if (crop) void tool.run({ target, video: FAMILIES[target], quality: "keep", crop }, suffix);
      }}
    >
      {shown && <p className="text-sm">{format(ui.now, { width: shown.width, height: shown.height })}</p>}
      <Choice legend={ui.ratio} name="aspect-ratio" value={choice} onChange={setChoice} disabled={!!tool.busy} options={RATIOS.map((x) => ({ value: x.id, label: x.label, hint: ui.ratioHints[x.id] }))} />
      <Choice legend={ui.mode} name="aspect-mode" value={mode} onChange={setMode} disabled={!!tool.busy} options={(["bars", "crop"] as const).map((m) => ({ value: m, label: ui.modes[m], hint: ui.modeHints[m] }))} />
      {shown && out && (
        <p className="text-sm" data-testid="aspect-size">
          {same ? format(ui.already, { ratio: r.label }) : format(ui.result, { width: out.width, height: out.height })}
        </p>
      )}
    </Shell>
  );
}

const SPEEDS = [0.25, 0.5, 0.75, 1.25, 1.5, 2, 3, 4] as const;
const speedLabel = (v: number, locale: string) => `${v.toLocaleString(locale)}×`;

type SpeedUi = Messages["tools"]["change-video-speed"]["ui"];
export function SpeedVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: SpeedUi }).ui;
  const { locale } = useI18n();
  const tool = useTranscodeTool(slug, input);
  const [speed, setSpeed] = useState("2");
  const [sound, setSound] = useState(true);
  const info = tool.state.info;
  const v = Number(speed);
  const target = info ? SAME[info.container] : "mp4";
  const hasSound = !!info?.tracks.some((t) => t.kind === "audio");
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer} run={ui.run} icon={FastForward} onRun={() => info && void tool.run({ target, video: FAMILIES[target], quality: "keep", speed: v, mute: !sound }, `-${String(v).replace(".", "_")}x`)}>
      <Choice legend={ui.speed} name="speed" value={speed} onChange={setSpeed} disabled={!!tool.busy} options={SPEEDS.map((x) => ({ value: String(x), label: speedLabel(x, locale), hint: x < 1 ? ui.slower : ui.faster }))} />
      {info?.duration ? (
        <p className="text-sm" data-testid="speed-length">
          {format(ui.length, { before: clock(info.duration), after: clock(info.duration / v) })}
        </p>
      ) : null}
      {hasSound && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={sound} onChange={(e) => setSound(e.target.checked)} disabled={!!tool.busy} data-testid="speed-sound" />
          <span>
            {ui.keepSound}
            <span className="text-muted block text-xs">{ui.keepSoundHint}</span>
          </span>
        </label>
      )}
    </Shell>
  );
}

const RATES = [60, 50, 30, 25, 24, 15] as const;

type RateUi = Messages["tools"]["change-video-frame-rate"]["ui"];
export function FrameRateVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: RateUi }).ui;
  const { locale } = useI18n();
  const tool = useTranscodeTool(slug, input);
  const [choice, setChoice] = useState<string | null>(null);
  const info = tool.state.info;
  const now = info?.tracks.find((t) => t.kind === "video")?.frameRate;
  const options = RATES.filter((r) => !now || Math.abs(r - now) > 0.5);
  const lower = options.filter((r) => now && r < now);
  const pick = choice && options.some((r) => String(r) === choice) ? choice : String(lower.find((r) => r <= 30) ?? lower[0] ?? options[0]);
  const target = info ? SAME[info.container] : "mp4";
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer} run={ui.run} icon={Gauge} onRun={() => info && void tool.run({ target, video: FAMILIES[target], quality: "keep", frameRate: Number(pick) }, `-${pick}fps`)}>
      {info && <p className="text-sm">{now ? format(ui.now, { fps: Math.round(now * 100) / 100 }) : ui.unknown}</p>}
      <Choice
        legend={ui.rate}
        name="frame-rate"
        value={pick}
        onChange={setChoice}
        disabled={!!tool.busy}
        options={options.map((r) => ({ value: String(r), label: format(ui.rateOption, { fps: r.toLocaleString(locale) }), hint: now ? (r < now ? ui.lower : ui.higher) : undefined }))}
      />
    </Shell>
  );
}

/**
 * The chosen video's frame at `at` seconds with `draw` painted over it, at the output's size:
 * the same drawing code the encoder uses, so what is shown is what comes out.
 */
function PaintedPreview({ file, size, at, draw, label }: { file: File; size: { width: number; height: number }; at: number; draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void; label: string }) {
  const url = useObjectUrl(file);
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const W = evenSide(size.width);
  const H = evenSide(size.height);
  useEffect(() => {
    const v = video.current;
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const paint = () => {
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      if (v && v.readyState >= 2) ctx.drawImage(v, 0, 0, W, H);
      draw(ctx, W, H);
    };
    paint();
    if (!v) return;
    const seek = () => {
      if (Math.abs(v.currentTime - at) > 0.01) v.currentTime = at;
      else paint();
    };
    if (v.readyState >= 1) seek();
    v.addEventListener("loadeddata", seek);
    v.addEventListener("seeked", paint);
    return () => {
      v.removeEventListener("loadeddata", seek);
      v.removeEventListener("seeked", paint);
    };
  }, [url, at, draw, W, H]);
  return (
    <div className="bg-surface-2 flex justify-center rounded-xl p-3">
      {url && <video ref={video} src={url} muted playsInline preload="auto" className="hidden" aria-hidden="true" />}
      <canvas ref={canvas} width={W} height={H} role="img" aria-label={label} className="block bg-black" style={{ width: `calc(40vh * ${W / H})`, maxWidth: "100%", aspectRatio: `${W} / ${H}` }} data-testid="overlay-preview" />
    </div>
  );
}

const SPOTS: Spot[] = ["tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"];

function SpotPicker({ legend, value, onChange, names, disabled }: { legend: string; value: Spot; onChange: (s: Spot) => void; names: Record<Spot, string>; disabled?: boolean }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="grid w-fit grid-cols-3 gap-1.5">
        {SPOTS.map((s) => (
          <label key={s} title={names[s]} className={`flex size-9 cursor-pointer items-center justify-center rounded-md border ${value === s ? "border-[var(--color-accent)] bg-[var(--color-accent)]" : "border-[var(--color-border)]"}`}>
            <input type="radio" name="spot" className="sr-only" checked={value === s} onChange={() => onChange(s)} disabled={disabled} aria-label={names[s]} data-testid={`spot-${s}`} />
            <span aria-hidden="true" className={`size-2 rounded-full ${value === s ? "bg-white" : "bg-[var(--color-muted)]"}`} />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** A second file (an image or subtitles) picked with a plain button. */
function SidePicker({ label, accept, file, onPick, disabled, testId }: { label: string; accept: string; file: File | null; onPick: (f: File) => void; disabled?: boolean; testId: string }) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor={id} className={`btn btn-secondary min-h-10 ${disabled ? "pointer-events-none opacity-60" : "cursor-pointer"}`}>
        <Upload size={16} aria-hidden="true" /> {label}
      </label>
      <input id={id} type="file" accept={accept} className="sr-only" disabled={disabled} onChange={(e) => e.target.files?.[0] && onPick(e.target.files[0])} data-testid={testId} />
      {file && <span className="text-muted text-sm">{file.name}</span>}
    </div>
  );
}

const MARK_SIZES = { text: { small: 0.04, medium: 0.06, large: 0.09 }, image: { small: 0.12, medium: 0.2, large: 0.3 } } as const;
type SizeId = "small" | "medium" | "large";

type MarkUi = Messages["tools"]["add-video-watermark"]["ui"];
export function WatermarkVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: MarkUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const id = useId();
  const [kind, setKind] = useState<"text" | "image">("text");
  const [text, setText] = useState("");
  const [size, setSize] = useState<SizeId>("medium");
  const [colour, setColour] = useState<"white" | "black">("white");
  const [opacity, setOpacity] = useState(80);
  const [spot, setSpot] = useState<Spot>("br");
  const [image, setImage] = useState<{ file: File; bitmap: ImageBitmap } | null>(null);
  const [imageError, setImageError] = useState(false);
  const { file, info } = tool.state;
  const shown = info && shownSize(info);
  const target = info ? SAME[info.container] : "mp4";
  const mark = useMemo<Mark | null>(
    () => (kind === "text" ? (text.trim() ? { kind: "text", text: text.trim(), size: MARK_SIZES.text[size], colour, opacity: opacity / 100, spot } : null) : image ? { kind: "image", image: image.file, size: MARK_SIZES.image[size], opacity: opacity / 100, spot } : null),
    [kind, text, size, colour, opacity, spot, image],
  );
  const draw = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number) => void (mark && drawMark(ctx, w, h, mark, mark.kind === "image" ? (image?.bitmap ?? null) : null)), [mark, image]);
  async function pickImage(f: File) {
    setImageError(false);
    try {
      const bitmap = await createImageBitmap(f);
      setImage({ file: f, bitmap });
    } catch {
      setImage(null);
      setImageError(true);
    }
  }
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer} run={ui.run} icon={Stamp} ready={!!mark} onRun={() => mark && void tool.run({ target, video: FAMILIES[target], quality: "keep", watermark: mark }, "-watermarked")}>
      <Choice legend={ui.kind} name="mark-kind" value={kind} onChange={setKind} disabled={!!tool.busy} options={[{ value: "text", label: ui.kinds.text }, { value: "image", label: ui.kinds.image }]} />
      {kind === "text" ? (
        <div className="space-y-1">
          <label htmlFor={`${id}-text`} className="block text-sm font-medium">
            {ui.text}
          </label>
          <input id={`${id}-text`} className="input max-w-md" value={text} maxLength={120} placeholder={ui.textPlaceholder} onChange={(e) => setText(e.target.value)} disabled={!!tool.busy} data-testid="mark-text" />
        </div>
      ) : (
        <div className="space-y-1">
          <SidePicker label={ui.chooseImage} accept="image/png,image/jpeg,image/webp" file={image?.file ?? null} onPick={(f) => void pickImage(f)} disabled={!!tool.busy} testId="mark-image" />
          <p className="text-muted text-xs">{ui.imageHint}</p>
          {imageError && <ErrorLine text={tool.common.transcode.errors.image} testId="mark-image-error" />}
        </div>
      )}
      <Choice legend={ui.size} name="mark-size" value={size} onChange={setSize} disabled={!!tool.busy} options={(["small", "medium", "large"] as const).map((s) => ({ value: s, label: ui.sizes[s] }))} />
      {kind === "text" && <Choice legend={ui.colour} name="mark-colour" value={colour} onChange={setColour} disabled={!!tool.busy} options={[{ value: "white", label: ui.colours.white }, { value: "black", label: ui.colours.black }]} />}
      <div className="space-y-1">
        <label htmlFor={`${id}-opacity`} className="block text-sm font-medium">
          {format(ui.opacity, { percent: opacity })}
        </label>
        <input id={`${id}-opacity`} type="range" min={10} max={100} step={5} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} disabled={!!tool.busy} className="w-full max-w-xs accent-[var(--color-accent)]" data-testid="mark-opacity" />
      </div>
      <SpotPicker legend={ui.spot} value={spot} onChange={setSpot} names={ui.spots} disabled={!!tool.busy} />
      {file && shown && <PaintedPreview file={file} size={shown} at={Math.min(1, (info?.duration ?? 0) / 2)} draw={draw} label={ui.preview} />}
    </Shell>
  );
}

const SUB_SIZES = { small: 0.045, medium: 0.06, large: 0.075 } as const;

type SubsUi = Messages["tools"]["add-subtitles-to-video"]["ui"];
export function SubtitlesVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: SubsUi }).ui;
  const tool = useTranscodeTool(slug, input);
  const [subs, setSubs] = useState<{ file: File; cues: Cue[] } | null>(null);
  const [subsError, setSubsError] = useState(false);
  const [size, setSize] = useState<SizeId>("medium");
  const [where, setWhere] = useState<"bottom" | "top">("bottom");
  const { file, info } = tool.state;
  const shown = info && shownSize(info);
  const target = info ? SAME[info.container] : "mp4";
  const style: SubtitleStyle = { size: SUB_SIZES[size], spot: where };
  const cues = useMemo(() => subs?.cues ?? [], [subs]);
  const first = cues[0];
  const at = first ? (first.start + first.end) / 2 : 0;
  const draw = useCallback((ctx: CanvasRenderingContext2D, w: number, h: number) => drawCue(ctx, w, h, first ? cueText(cues, at) : "", { size: SUB_SIZES[size], spot: where }), [cues, first, at, size, where]);
  async function pick(f: File) {
    setSubsError(false);
    const parsed = f.size <= 8 * 1024 * 1024 ? parseSubtitles(await f.text()) : [];
    if (parsed.length) setSubs({ file: f, cues: parsed });
    else {
      setSubs(null);
      setSubsError(true);
    }
  }
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer} run={ui.run} icon={Captions} ready={cues.length > 0} onRun={() => cues.length && void tool.run({ target, video: FAMILIES[target], quality: "keep", subtitles: { cues, style } }, "-subtitled")}>
      <div className="space-y-1">
        <SidePicker label={ui.chooseSubtitles} accept=".srt,.vtt,text/vtt,application/x-subrip" file={subs?.file ?? null} onPick={(f) => void pick(f)} disabled={!!tool.busy} testId="subs-file" />
        {subs && first ? (
          <p className="text-sm" data-testid="subs-summary">
            {format(ui.loaded, { count: cues.length, first: clock(first.start), last: clock(Math.max(...cues.map((c) => c.end))) })}
          </p>
        ) : (
          <p className="text-muted text-xs">{ui.subtitlesHint}</p>
        )}
        {subsError && <ErrorLine text={ui.noCues} testId="subs-error" />}
      </div>
      <Choice legend={ui.size} name="subs-size" value={size} onChange={setSize} disabled={!!tool.busy} options={(["small", "medium", "large"] as const).map((s) => ({ value: s, label: ui.sizes[s] }))} />
      <Choice legend={ui.spot} name="subs-spot" value={where} onChange={setWhere} disabled={!!tool.busy} options={[{ value: "bottom", label: ui.spots.bottom }, { value: "top", label: ui.spots.top }]} />
      {file && shown && first && <PaintedPreview file={file} size={shown} at={at} draw={draw} label={ui.preview} />}
    </Shell>
  );
}

interface MergeClip {
  id: number;
  file: File;
  info: VideoInfo | null;
  error: string | null;
}

/** MP4 unless every clip is WebM (then WebM) or every clip is Matroska or WebM (then MKV). */
function mergeTarget(infos: VideoInfo[]): Target {
  if (infos.every((i) => i.container === "webm")) return "webm";
  if (infos.every((i) => i.container === "webm" || i.container === "mkv")) return "mkv";
  return "mp4";
}

/** True when the clips look alike enough to be joined without encoding again. */
function lookAlike(infos: VideoInfo[]): boolean {
  const key = (i: VideoInfo) => {
    const v = i.tracks.find((t) => t.kind === "video");
    const a = i.tracks.find((t) => t.kind === "audio");
    return JSON.stringify([i.container === "mov" ? "mp4" : i.container, v?.codec, v?.mime, v?.width, v?.height, v?.rotation ?? 0, a?.codec ?? null, a?.sampleRate ?? null, a?.channels ?? null]);
  };
  return infos.every((i) => key(i) === key(infos[0]));
}

type MergeUi = Messages["tools"]["merge-videos"]["ui"];
export function MergeVideosTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: MergeUi }).ui;
  const { common, locale } = useI18n();
  const t = common.transcode;
  const worker = useTranscoder();
  const [clips, setClips] = useState<MergeClip[]>([]);
  const [supported, setSupported] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [keepTags, setKeepTags] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);
  const abort = useRef<AbortController | null>(null);
  const nextId = useRef(1);

  useEffect(() => queueMicrotask(() => setSupported(canEncode())), []);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => () => abort.current?.abort(), []);

  const changed = () => (setResult(null), setNote(null), setError(null));
  async function add(files: File[]) {
    const room = input.maxFiles - clips.length;
    const added = files.slice(0, Math.max(0, room)).map((file) => ({ id: nextId.current++, file, info: null, error: null }));
    changed();
    if (files.length > room) setError(format(common.errors.too_many_files, { max: input.maxFiles }));
    if (!added.length) return;
    setClips((c) => [...c, ...added]);
    const { blobReader, readVideoInfo, VideoFormatError } = await import("./container");
    for (const clip of added) {
      let update: Partial<MergeClip>;
      if (clip.file.size === 0) update = { error: common.errors.empty_file };
      else if (clip.file.size > input.maxFileBytes) update = { error: format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) }) };
      else {
        try {
          const info = await readVideoInfo(blobReader(clip.file), clip.file.size);
          update = (input.kinds as string[]).includes(info.container) && info.tracks.some((x) => x.kind === "video") ? { info } : { error: ui.wrongContainer };
        } catch (err) {
          update = { error: err instanceof VideoFormatError && err.message === "not a video container" ? ui.wrongContainer : common.video.damaged };
        }
      }
      setClips((c) => c.map((x) => (x.id === clip.id ? { ...x, ...update } : x)));
    }
  }
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed.length) queueMicrotask(() => void add(handed));
    // Hand-off happens once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const move = (i: number, d: number) => {
    changed();
    setClips((c) => {
      const n = [...c];
      [n[i], n[i + d]] = [n[i + d]!, n[i]!];
      return n;
    });
  };
  const remove = (id: number) => {
    changed();
    setClips((c) => c.filter((x) => x.id !== id));
  };

  const infos = clips.map((c) => c.info).filter((x): x is VideoInfo => !!x);
  const reading = clips.some((c) => !c.info && !c.error);
  const bad = clips.some((c) => c.error);
  const total = clips.reduce((n, c) => n + c.file.size, 0);
  const tooBig = total > input.maxTotalBytes;
  const ready = infos.length >= input.minFiles && !reading && !bad && !tooBig;
  const target = infos.length ? mergeTarget(infos) : "mp4";
  const frame = infos[0] ? shownSize(infos[0]) : null;
  const alike = infos.length >= 2 && lookAlike(infos);

  async function run() {
    if (!ready) return;
    changed();
    setBusy(t.preparing);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await worker.merge({ files: clips.map((c) => c.file), options: { target, video: FAMILIES[target], keepTags } }, (done, n) => n > 0 && setBusy(format(t.working, { percent: Math.round((done / n) * 100) })), controller.signal);
      if (res.error || !res.blob) return setError(res.error === "not_supported" && res.detail === "encoder" ? t.errors.encoder : res.error === "codec" ? format(t.errors.codec, { codec: res.detail ?? "?" }) : res.error === "damaged" || !res.error ? t.errors.damaged : res.error === "not_supported" && res.detail === "webcodecs" ? t.unsupported : common.remux.errors[res.error]);
      const ext = `.${target}`;
      const name = sanitizeFileName(`${stemOf(clips[0].file)}-merged${ext}`, ext, "video");
      const lines = [format(ui.joined, { count: res.clips ?? clips.length, length: clock(res.duration ?? 0) })];
      if (res.video) lines.push(res.video.copied ? format(t.pictureCopied, { codec: res.video.codec }) : format(t.picture, { codec: res.video.codec, width: res.video.width, height: res.video.height }));
      if (res.audio) lines.push(format(res.audio.copied ? t.soundCopied : t.soundEncoded, { codec: res.audio.codec }));
      else if (!(res.left ?? []).some((l) => l.kind === "audio")) lines.push(ui.noSound);
      if (res.silent) lines.push(format(ui.silent, { count: res.silent }));
      for (const l of res.left ?? []) lines.push(format(t.leftOut, { kind: t.kinds[l.kind === "other" ? "misc" : l.kind], codec: l.codec }));
      setResult({ url: URL.createObjectURL(res.blob), name, size: res.blob.size, lines });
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

  return (
    <div className="space-y-5">
      {!supported && <ErrorLine text={t.unsupported} testId="transcode-unsupported" />}
      <FileDropzone title={ui.dropTitle} buttonLabel={ui.addFiles} hint={ui.hint} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple compact={clips.length > 0} disabled={!!busy} onFiles={(f) => void add(f)} />
      {clips.length > 0 && (
        <ol className="space-y-2" data-testid="merge-list">
          {clips.map((c, i) => {
            const v = c.info?.tracks.find((x) => x.kind === "video");
            const size = c.info && shownSize(c.info);
            return (
              <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm" data-testid="merge-item">
                <span className="text-muted w-6 font-mono">{i + 1}.</span>
                <span className="min-w-0 flex-1 truncate font-medium">{c.file.name}</span>
                <span className={c.error ? "text-danger" : "text-muted"}>{c.error ?? (c.info ? [clock(c.info.duration ?? 0), size ? `${size.width} × ${size.height}` : null, v?.codec?.split(" ")[0]].filter(Boolean).join(" · ") : common.remux.reading)}</span>
                <span className="flex gap-1">
                  <button type="button" className="btn btn-secondary size-9 p-0" onClick={() => move(i, -1)} disabled={i === 0 || !!busy} aria-label={format(ui.moveUp, { name: c.file.name })}>
                    <ArrowUp size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn btn-secondary size-9 p-0" onClick={() => move(i, 1)} disabled={i === clips.length - 1 || !!busy} aria-label={format(ui.moveDown, { name: c.file.name })}>
                    <ArrowDown size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="btn btn-secondary size-9 p-0" onClick={() => remove(c.id)} disabled={!!busy} aria-label={format(ui.remove, { name: c.file.name })}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {tooBig && <ErrorLine text={format(ui.tooBig, { size: formatBytes(input.maxTotalBytes, locale) })} testId="merge-too-big" />}
      {clips.length > 0 && (
        <div className="card space-y-4 p-4 sm:p-5">
          {infos.length < input.minFiles && !reading ? (
            <p className="text-muted text-sm">{ui.needTwo}</p>
          ) : (
            infos.length >= 2 && (
              <p className="text-sm" data-testid="merge-plan">
                {alike ? format(ui.planCopy, { format: target.toUpperCase() === "WEBM" ? "WebM" : target.toUpperCase() }) : format(ui.planEncode, { format: target.toUpperCase() === "WEBM" ? "WebM" : target.toUpperCase(), width: frame ? evenSide(frame.width) : 0, height: frame ? evenSide(frame.height) : 0 })}
              </p>
            )
          )}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={keepTags} onChange={(e) => setKeepTags(e.target.checked)} disabled={!!busy} data-testid="transcode-keep-tags" />
            <span>
              {common.remux.keepTags}
              <span className="text-muted block text-xs">{ui.keepTagsHint}</span>
            </span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy || !supported || !ready} data-testid="transcode-run">
              {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : <Merge size={18} aria-hidden="true" />}
              <span aria-live="polite">{busy ?? ui.run}</span>
            </button>
            {busy && (
              <button type="button" className="btn" onClick={() => abort.current?.abort()} data-testid="transcode-stop">
                <Square size={16} aria-hidden="true" /> {t.cancel}
              </button>
            )}
          </div>
        </div>
      )}
      {note && (
        <p className="text-muted text-sm" role="status" data-testid="transcode-note">
          {note}
        </p>
      )}
      {error && <ErrorLine text={error} testId="transcode-error" />}
      <ResultCard res={result} heading={heading} />
    </div>
  );
}
