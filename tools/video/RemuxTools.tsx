"use client";

/**
 * Lossless video tools: mute, trim at keyframes, rotate (MP4/MOV flag), MOV ↔ MP4. The remux
 * engine (tools/video/remux) rewrites the container in a worker; the picture and sound bytes are
 * copied unchanged.
 */
import { Download, LoaderCircle, RotateCcw, RotateCw, Scissors, Timer, VolumeX, ArrowRightLeft } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { VideoInfo } from "./container";
import type { LeftTrack, RemuxCode, RemuxMethods } from "./remux/worker-api";
import { clock, ErrorLine, parseClock, stemOf, useObjectUrl, useVideoFile, VideoPicker } from "./shared";

type M = RemuxMethods;
type Method = keyof M;
type Result = { url: string; name: string; size: number; lines: string[] };
const EXT: Record<VideoInfo["container"], string> = { mp4: ".mp4", mov: ".mov", webm: ".webm", mkv: ".mkv", avi: ".avi" };

/** The remux worker, with a main-thread fallback where workers are unavailable. */
function useRemux() {
  const client = useRef<WorkerClient<M> | null>(null);
  useEffect(() => {
    const c = WorkerClient.isSupported() ? new WorkerClient<M>(() => new Worker(new URL("./remux/remux.worker.ts", import.meta.url), { type: "module", name: "video-remux" })) : null;
    client.current = c;
    return () => c?.dispose();
  }, []);
  // Stable, so effects that ask the engine (the cut plan) do not re-run on every render.
  return useCallback(async function call<K extends Method>(method: K, payload: M[K]["payload"], onProgress?: (done: number, total: number) => void): Promise<M[K]["result"]> {
    if (client.current) return client.current.call(method, payload, { onProgress });
    const run = (await import("./remux/run")) as unknown as Record<Method, (p: M[K]["payload"], progress?: (d: number, t: number) => void) => Promise<M[K]["result"]>>;
    return run[method](payload, onProgress);
  }, []);
}

/** Shared state and chrome of the five tools: picker, busy line, error, result card. */
function useRemuxTool(slug: string, input: FileInputSpec) {
  const { common } = useI18n();
  const r = common.remux;
  const state = useVideoFile(slug, input);
  const call = useRemux();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [keepTags, setKeepTags] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (state.file) queueMicrotask(() => (setResult(null), setError(null)));
  }, [state.file]);

  const messageFor = (code: RemuxCode, detail?: string) => (code === "codec" ? format(r.errors.codec, { codec: detail ?? "?" }) : r.errors[code]);

  async function run<K extends Method>(method: K, payload: M[K]["payload"], finish: (res: M[K]["result"]) => { blob: Blob; ext: string; suffix: string; lines: string[] } | null) {
    const file = state.file;
    if (!file) return;
    setError(null);
    setResult(null);
    setBusy(r.working);
    try {
      const res = await call(method, payload, (done, total) => setBusy(format(r.reading, { percent: Math.round((done / total) * 100) })));
      if (res.error) return setError(messageFor(res.error, res.detail));
      const out = finish(res);
      if (!out) return;
      const name = sanitizeFileName(`${stemOf(file)}${out.suffix}${out.ext}`, out.ext, "video");
      setResult({ url: URL.createObjectURL(out.blob), name, size: out.blob.size, lines: out.lines });
      recordRecent(slug);
      requestAnimationFrame(() => heading.current?.focus());
    } catch {
      setError(common.errors.unknown);
    } finally {
      setBusy(null);
    }
  }

  return { state, call, busy, error, setError, result, setResult, keepTags, setKeepTags, heading, run };
}
type Tool = ReturnType<typeof useRemuxTool>;

function KeepTags({ tool, label, hint }: { tool: Tool; label?: string; hint?: string }) {
  const { common } = useI18n();
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={tool.keepTags} onChange={(e) => tool.setKeepTags(e.target.checked)} disabled={!!tool.busy} data-testid="remux-keep-tags" />
      <span>
        {label ?? common.remux.keepTags}
        <span className="text-muted block text-xs">{hint ?? common.remux.keepTagsHint}</span>
      </span>
    </label>
  );
}

function Run({ tool, label, icon: Icon, disabled, testId, onClick }: { tool: Tool; label: string; icon: typeof Scissors; disabled?: boolean; testId: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn-primary" onClick={onClick} disabled={disabled || !!tool.busy} data-testid={testId}>
      {tool.busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : <Icon size={18} aria-hidden="true" />}
      {tool.busy ?? label}
    </button>
  );
}

function ResultCard({ res, heading }: { res: Result | null; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { common, locale } = useI18n();
  const r = common.remux;
  if (!res) return null;
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="remux-done" data-testid="remux-result">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="remux-done" ref={heading} tabIndex={-1} className="font-semibold outline-none">
          {r.resultTitle}
        </h2>
        <a href={res.url} download={res.name} className="btn btn-primary ml-auto min-h-10" data-testid="download-link">
          <Download size={16} aria-hidden="true" /> {common.actions.download}
        </a>
      </div>
      <p className="text-muted text-sm" data-testid="remux-summary">
        {res.name} · {formatBytes(res.size, locale)}
      </p>
      {res.lines.map((l, i) => (
        <p key={i} className="text-sm" data-testid="remux-line">
          {l}
        </p>
      ))}
      <video src={res.url} controls muted playsInline preload="metadata" className="max-h-[320px] w-full rounded-lg bg-black" aria-label={r.preview} data-testid="remux-preview" />
    </section>
  );
}

function Shell({ tool, input, hint, wrong, children }: { tool: Tool; input: FileInputSpec; hint: string; wrong: string; children: React.ReactNode }) {
  const { common } = useI18n();
  return (
    <div className="space-y-5">
      <VideoPicker state={tool.state} input={input} disabled={!!tool.busy} hint={hint} wrongContainer={wrong} />
      {tool.state.file && tool.state.info && (
        <div className="card space-y-4 p-4 sm:p-5">
          {children}
          <p className="text-muted text-xs">{common.remux.lossless}</p>
        </div>
      )}
      {tool.error && <ErrorLine text={tool.error} testId="remux-error" />}
      <ResultCard res={tool.result} heading={tool.heading} />
    </div>
  );
}

const trackList = (info: VideoInfo, kind: "audio") =>
  info.tracks
    .filter((t) => t.kind === kind)
    .map((t) => t.codec)
    .join(", ");

export function MuteVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["mute-video"]).ui;
  const tool = useRemuxTool(slug, input);
  const { file, info } = tool.state;
  const audio = info ? trackList(info, "audio") : "";
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer}>
      {audio ? (
        <p className="text-sm" data-testid="mute-tracks">
          {format(ui.audioLine, { tracks: audio })}
        </p>
      ) : (
        <p className="text-sm" data-testid="mute-none">
          {ui.noAudio}
        </p>
      )}
      <KeepTags tool={tool} />
      <Run
        tool={tool}
        label={ui.run}
        icon={VolumeX}
        disabled={!audio}
        testId="mute-run"
        onClick={() =>
          file &&
          info &&
          void tool.run("mute", { file, keepTags: tool.keepTags }, (res) => (res.blob ? { blob: res.blob, ext: EXT[info.container], suffix: ui.suffix, lines: [format(ui.done, { tracks: (res.removed ?? []).join(", ") })] } : null))
        }
      />
    </Shell>
  );
}

export function TrimVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["trim-video"]).ui;
  const { common, locale } = useI18n();
  const id = useId();
  const tool = useRemuxTool(slug, input);
  const { file, info } = tool.state;
  const url = useObjectUrl(info ? file : null);
  const player = useRef<HTMLVideoElement>(null);
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("");
  const [cut, setCut] = useState<{ start: number; end: number; asked: number } | null>(null);
  const [planning, setPlanning] = useState<number | null>(null);
  const duration = info?.duration ?? 0;
  const s = parseClock(start);
  const e = parseClock(end);
  const badTime = s === null || e === null || s < 0 || e > duration + 0.05;
  const badRange = !badTime && e! <= s!;

  useEffect(() => {
    if (!info) return;
    queueMicrotask(() => {
      setStart("0");
      setEnd(clock(info.duration ?? 0, 2));
      setCut(null);
    });
  }, [info]);

  // Ask the engine where the cut can really start (the keyframe at or before the chosen start).
  const { call, setError: setToolError } = tool;
  useEffect(() => {
    if (!file || !info || badTime || badRange) {
      queueMicrotask(() => setCut(null));
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      const res = await call("plan", { file, start: s!, end: Math.min(e!, duration) }, (done, total) => !stale && setPlanning(Math.round((done / total) * 100)));
      if (stale) return;
      setPlanning(null);
      if (res.start !== undefined && res.end !== undefined) setCut({ start: res.start, end: res.end, asked: s! });
      else if (res.error) setToolError(res.error === "codec" ? format(common.remux.errors.codec, { codec: res.detail ?? "?" }) : common.remux.errors[res.error]);
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [file, info, s, e, badTime, badRange, duration, call, setToolError, common.remux.errors]);

  const field = (label: string, value: string, set: (v: string) => void, testId: string) => (
    <div>
      <label htmlFor={`${id}-${testId}`} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input id={`${id}-${testId}`} className="input w-full font-mono" inputMode="decimal" value={value} onChange={(ev) => set(ev.target.value)} disabled={!!tool.busy} aria-describedby={`${id}-hint`} data-testid={testId} />
        <button type="button" className="btn btn-ghost min-h-10 shrink-0 px-2" onClick={() => set(clock(player.current?.currentTime ?? 0, 2))} disabled={!!tool.busy} aria-label={`${label}: ${common.video.useCurrent}`} title={common.video.useCurrent} data-testid={`${testId}-current`}>
          <Timer size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
  const seconds = (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n);

  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer}>
      {url && <video ref={player} src={url} controls muted playsInline preload="metadata" className="max-h-[320px] w-full rounded-lg bg-black" aria-label={common.video.preview} data-testid="video-player" />}
      <div className="grid gap-4 sm:grid-cols-2">
        {field(ui.start, start, setStart, "trim-start")}
        {field(ui.end, end, setEnd, "trim-end")}
      </div>
      <p id={`${id}-hint`} className="text-muted -mt-2 text-xs">
        {common.video.timeHint}
      </p>
      <div role="status" className="space-y-1 text-sm" data-testid="trim-plan">
        {badTime ? (
          <p>{format(common.video.badTime, { max: clock(duration) })}</p>
        ) : badRange ? (
          <p>{ui.badRange}</p>
        ) : planning !== null ? (
          <p className="text-muted">{format(common.remux.reading, { percent: planning })}</p>
        ) : cut ? (
          <>
            <p>{format(ui.plan, { start: clock(cut.start, 2), end: clock(cut.end, 2), length: seconds(cut.end - cut.start) })}</p>
            {Math.abs(cut.start - cut.asked) > 0.005 && (
              <p className="text-muted" data-testid="trim-snapped">
                {format(ui.snapped, { start: clock(cut.start, 2), asked: clock(cut.asked, 2) })}
              </p>
            )}
          </>
        ) : null}
      </div>
      <KeepTags tool={tool} />
      <Run
        tool={tool}
        label={ui.run}
        icon={Scissors}
        disabled={badTime || badRange || !cut}
        testId="trim-run"
        onClick={() =>
          file &&
          info &&
          void tool.run("trim", { file, start: s!, end: Math.min(e!, duration), keepTags: tool.keepTags }, (res) =>
            res.blob ? { blob: res.blob, ext: EXT[info.container], suffix: ui.suffix, lines: [format(ui.done, { start: clock(res.start ?? 0, 2), end: clock(res.end ?? 0, 2) })] } : null,
          )
        }
      />
    </Shell>
  );
}

export function RotateVideoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["rotate-video"]).ui;
  const { common } = useI18n();
  const id = useId();
  const tool = useRemuxTool(slug, input);
  const { file, info } = tool.state;
  const url = useObjectUrl(info ? file : null);
  const [turn, setTurn] = useState<90 | 180 | 270>(90);
  const current = info?.tracks.find((t) => t.kind === "video")?.rotation ?? 0;
  const turns = [
    [90, ui.turns.right, RotateCw],
    [270, ui.turns.left, RotateCcw],
    [180, ui.turns.half, RotateCw],
  ] as const;
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer}>
      {url && (
        <div className="flex h-[260px] items-center justify-center overflow-hidden rounded-lg bg-black" aria-label={ui.previewLabel}>
          {/* The browser already applies the file's rotation; CSS adds the turn being chosen. */}
          <video src={url} muted playsInline preload="metadata" className="max-h-[200px] max-w-[200px] transition-transform" style={{ transform: `rotate(${turn}deg)` }} aria-label={common.video.preview} data-testid="rotate-preview" />
        </div>
      )}
      <p className="text-sm" data-testid="rotate-current">
        {format(ui.current, { deg: current })}
      </p>
      <fieldset disabled={!!tool.busy}>
        <legend className="text-sm font-semibold">{ui.turn}</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {turns.map(([deg, label]) => (
            <label key={deg} className="flex items-center gap-2 text-sm">
              <input type="radio" name={`${id}-turn`} className="size-4 accent-[var(--color-accent)]" checked={turn === deg} onChange={() => setTurn(deg)} data-testid={`rotate-${deg}`} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-muted text-xs">{ui.note}</p>
      <Run
        tool={tool}
        label={ui.run}
        icon={RotateCw}
        testId="rotate-run"
        onClick={() => file && info && void tool.run("rotate", { file, deg: turn }, (res) => (res.blob ? { blob: res.blob, ext: EXT[info.container], suffix: ui.suffix, lines: [format(ui.done, { deg: res.to ?? 0 })] } : null))}
      />
    </Shell>
  );
}

type ConvertUi = Messages["tools"]["mov-to-mp4"]["ui"] & Partial<Pick<Messages["tools"]["mp4-to-mkv"]["ui"], "keepDate" | "keepDateHint" | "rotationLost">>;

function ConvertTool({ slug, input, messages, target }: ToolUiProps<FileInputSpec> & { target: "mp4" | "mov" | "mkv" }) {
  const ui = (messages as { ui: ConvertUi }).ui;
  const tool = useRemuxTool(slug, input);
  const { file, info } = tool.state;
  const leftLine = (l: LeftTrack) => format(ui.reasons[l.reason], { kind: ui.kinds[l.kind === "other" ? "misc" : l.kind], codec: l.codec.trim() });
  return (
    <Shell tool={tool} input={input} hint={ui.hint} wrong={ui.wrongContainer}>
      <p className="text-sm">{ui.what}</p>
      <KeepTags tool={tool} label={ui.keepDate} hint={ui.keepDateHint} />
      <Run
        tool={tool}
        label={ui.run}
        icon={ArrowRightLeft}
        testId="convert-run"
        onClick={() =>
          file &&
          info &&
          void tool.run("convert", { file, target, keepTags: tool.keepTags }, (res) =>
            res.blob
              ? {
                  blob: res.blob,
                  ext: `.${target}`,
                  suffix: "",
                  lines: [...(res.left ?? []).map((l) => `${ui.leftTitle}: ${leftLine(l)}`), ...(res.rotation && ui.rotationLost ? [format(ui.rotationLost, { deg: res.rotation })] : [])],
                }
              : null,
          )
        }
      />
    </Shell>
  );
}

export function MovToMp4Tool(props: ToolUiProps<FileInputSpec>) {
  return <ConvertTool {...props} target="mp4" />;
}
export function Mp4ToMovTool(props: ToolUiProps<FileInputSpec>) {
  return <ConvertTool {...props} target="mov" />;
}
export function MkvToMp4Tool(props: ToolUiProps<FileInputSpec>) {
  return <ConvertTool {...props} target="mp4" />;
}
export function Mp4ToMkvTool(props: ToolUiProps<FileInputSpec>) {
  return <ConvertTool {...props} target="mkv" />;
}
