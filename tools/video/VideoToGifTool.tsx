"use client";

/** Video to GIF: frames of a clip captured by the browser's own decoder, encoded by our GIF writer in a worker. */
import { Download, LoaderCircle, RotateCcw, Timer } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import { drawFrame, fitWidth, openVideo, seek, VideoDecodeError } from "./capture";
import { frameDelays } from "./gif-encode";
import { clock, ErrorLine, parseClock, stemOf, useObjectUrl, useVideoFile, videoCodec, VideoPicker } from "./shared";
import type { GifWorkerMethods } from "./worker-api";

const MAX_FRAMES = 300;
const MAX_PIXELS = 60_000_000;
const FPS = [5, 8, 10, 12, 15, 20, 25];
const WIDTHS = [160, 240, 320, 480, 640, 800];
const COLOURS = [255, 128, 64, 32, 16];
type Result = { url: string; name: string; size: number; frames: number; width: number; height: number };

export function VideoToGifTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["video-to-gif"]).ui;
  const { common, locale } = useI18n();
  const v = common.video;
  const id = useId();
  const state = useVideoFile(slug, input);
  const { file, info } = state;
  const url = useObjectUrl(info ? file : null);
  const player = useRef<HTMLVideoElement>(null);
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState("");
  const [fps, setFps] = useState(10);
  const [width, setWidth] = useState(480);
  const [colours, setColours] = useState(255);
  const [dither, setDither] = useState(true);
  const [loop, setLoop] = useState<"forever" | "once">("forever");
  const [busy, setBusy] = useState<{ stage: string; done: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clientRef = useRef<WorkerClient<GifWorkerMethods> | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const client = WorkerClient.isSupported() ? new WorkerClient<GifWorkerMethods>(() => new Worker(new URL("./gif.worker.ts", import.meta.url), { type: "module", name: "video-gif" })) : null;
    clientRef.current = client;
    return () => client?.dispose();
  }, []);

  const duration = info?.duration ?? 0;
  const track = info?.tracks.find((t) => t.kind === "video");
  // A new file: the first five seconds, at most 480 px wide.
  useEffect(() => {
    if (!info) return;
    const w = track?.displayWidth ?? track?.width ?? 480;
    queueMicrotask(() => {
      setStart("0");
      setEnd(clock(Math.min(info.duration ?? 5, 5), 1));
      setWidth(WIDTHS.filter((x) => x <= Math.max(w, 160)).pop() ?? 160);
      setResult(null);
      setError(null);
    });
  }, [info, track?.width, track?.displayWidth]);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);

  const plan = useMemo(() => {
    const s = parseClock(start);
    const e = parseClock(end);
    if (s === null || e === null || s < 0 || e > duration + 0.05) return { error: format(v.badTime, { max: clock(duration) }) };
    if (e <= s) return { error: ui.badRange };
    const count = Math.max(1, Math.round((e - s) * fps));
    const srcW = track?.displayWidth ?? track?.width ?? width;
    const srcH = track?.displayHeight ?? track?.height ?? Math.round((width * 9) / 16);
    // Rotated videos are shown turned; the browser reports the turned size.
    const turned = track?.rotation === 90 || track?.rotation === 270;
    const size = fitWidth(turned ? srcH : srcW, turned ? srcW : srcH, width);
    if (count > MAX_FRAMES) return { error: format(ui.tooMany, { count, max: MAX_FRAMES }) };
    if (count * size.width * size.height > MAX_PIXELS) return { error: ui.tooBig };
    return { start: s, end: Math.min(e, duration), count, ...size };
  }, [start, end, fps, width, duration, track, ui, v]);

  async function run() {
    if (!file || !info || "error" in plan) return;
    setError(null);
    setResult(null);
    const times = Array.from({ length: plan.count }, (_, k) => plan.start + k / fps);
    setBusy({ stage: v.capturing, done: 0, total: times.length });
    let opened: Awaited<ReturnType<typeof openVideo>> | null = null;
    try {
      opened = await openVideo(file, info.duration);
      const size = fitWidth(opened.width, opened.height, width);
      const frames: ArrayBuffer[] = [];
      for (const [i, t] of times.entries()) {
        await seek(opened, t);
        const canvas = drawFrame(opened, size.width, size.height);
        frames.push(canvas.getContext("2d")!.getImageData(0, 0, size.width, size.height).data.buffer as ArrayBuffer);
        setBusy({ stage: v.capturing, done: i + 1, total: times.length });
      }
      opened.close();
      opened = null;
      const payload = { frames, delays: frameDelays(frames.length, fps), width: size.width, height: size.height, colours, dither, loop: loop === "forever" ? 0 : 1 };
      const onProgress = (done: number, total: number) => setBusy({ stage: v.encoding, done, total });
      setBusy({ stage: v.encoding, done: 0, total: frames.length });
      const r = clientRef.current ? await clientRef.current.call("encode", payload, { transfer: frames, onProgress }) : (await import("./run")).encode(payload, onProgress);
      const name = sanitizeFileName(`${stemOf(file)}.gif`, ".gif", "animation");
      setResult({ url: URL.createObjectURL(new Blob([r.buffer], { type: "image/gif" })), name, size: r.buffer.byteLength, frames: frames.length, ...size });
      recordRecent(slug);
      requestAnimationFrame(() => heading.current?.focus());
    } catch (err) {
      setError(err instanceof VideoDecodeError ? format(v.cannotDecode, { codec: videoCodec(info, v) }) : common.errors.unknown);
    } finally {
      opened?.close();
      setBusy(null);
    }
  }

  const takeCurrent = (set: (s: string) => void) => set(clock(player.current?.currentTime ?? 0, 2));

  if (result) {
    return (
      <div className="card space-y-4 p-6" data-testid="gif-result">
        <h2 ref={heading} tabIndex={-1} className="text-xl font-bold outline-none">
          {ui.resultTitle}
        </h2>
        <p className="text-muted text-sm" data-testid="gif-summary">
          {result.name} · {format(ui.resultLine, { count: result.frames, width: result.width, height: result.height, size: formatBytes(result.size, locale) })}
        </p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={result.url} alt={ui.gifAlt} width={result.width} height={result.height} className="max-w-full rounded-md border border-[var(--color-border)]" data-testid="gif-preview" />
        <div className="flex flex-wrap gap-3">
          <a href={result.url} download={result.name} className="btn btn-primary" data-testid="download-link">
            <Download size={18} aria-hidden="true" /> {common.actions.download}
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => setResult(null)} data-testid="gif-again">
            <RotateCcw size={18} aria-hidden="true" /> {ui.again}
          </button>
        </div>
      </div>
    );
  }

  const field = (label: string, value: string, set: (s: string) => void, testId: string) => (
    <div>
      <label htmlFor={`${id}-${testId}`} className="block text-sm font-semibold">
        {label}
      </label>
      <div className="mt-1 flex gap-2">
        <input id={`${id}-${testId}`} className="input w-full font-mono" inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} disabled={!!busy} aria-describedby={`${id}-time-hint`} data-testid={testId} />
        <button type="button" className="btn btn-ghost min-h-10 shrink-0 px-2" onClick={() => takeCurrent(set)} disabled={!!busy} aria-label={`${label}: ${v.useCurrent}`} title={v.useCurrent} data-testid={`${testId}-current`}>
          <Timer size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
  const select = <T extends string | number>(label: string, value: T, options: { value: T; label: string }[], set: (v: T) => void, testId: string) => (
    <label className="block text-sm font-semibold">
      {label}
      <select className="input mt-1 w-full" value={String(value)} disabled={!!busy} onChange={(e) => set(options.find((o) => String(o.value) === e.target.value)!.value)} data-testid={testId}>
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-5">
      <VideoPicker state={state} input={input} disabled={!!busy} />
      {file && info && url && (
        <div className="space-y-4">
          <div className="card p-4 sm:p-5">
            <video ref={player} src={url} controls muted playsInline preload="metadata" className="max-h-[360px] w-full rounded-lg bg-black" aria-label={v.preview} data-testid="video-player" />
          </div>
          <div className="card space-y-4 p-4 sm:p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              {field(ui.start, start, setStart, "gif-start")}
              {field(ui.end, end, setEnd, "gif-end")}
            </div>
            <p id={`${id}-time-hint`} className="text-muted -mt-2 text-xs">
              {v.timeHint}
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              {select(ui.fps, fps, FPS.map((x) => ({ value: x, label: format(ui.fpsValue, { value: x }) })), setFps, "gif-fps")}
              {select(ui.width, width, WIDTHS.map((x) => ({ value: x, label: format(ui.widthValue, { value: x }) })), setWidth, "gif-width")}
              {select(ui.colours, colours, COLOURS.map((x) => ({ value: x, label: format(ui.coloursValue, { value: x === 255 ? 256 : x }) })), setColours, "gif-colours")}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--color-accent)]" checked={dither} onChange={(e) => setDither(e.target.checked)} disabled={!!busy} data-testid="gif-dither" />
                {ui.dither}
              </label>
              <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2" disabled={!!busy}>
                <legend className="sr-only">{ui.loop}</legend>
                {(["forever", "once"] as const).map((l) => (
                  <label key={l} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-loop`} className="size-4 accent-[var(--color-accent)]" checked={loop === l} onChange={() => setLoop(l)} data-testid={`gif-loop-${l}`} />
                    {ui.loops[l]}
                  </label>
                ))}
              </fieldset>
            </div>
            <p className="text-sm" role="status" data-testid="gif-plan">
              {"error" in plan ? plan.error : format(ui.plan, { count: plan.count, width: plan.width, height: plan.height, seconds: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(plan.end - plan.start) })}
            </p>
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={"error" in plan || !!busy} data-testid="gif-run">
              {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
              {busy ? format(v.working, { stage: busy.stage, done: busy.done, total: busy.total }) : ui.run}
            </button>
            <p className="text-muted text-xs">{v.privacy}</p>
          </div>
          {error && <ErrorLine text={error} testId="gif-error" />}
        </div>
      )}
    </div>
  );
}
