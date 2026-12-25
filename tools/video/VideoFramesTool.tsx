"use client";

/** Extract video frames: the browser plays the video locally, each chosen moment is drawn onto a canvas and saved as an image. */
import { zipSync } from "fflate";
import { Camera, Download, LoaderCircle } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import { canvasBlob, drawFrame, evenTimes, everyTimes, fitWidth, openVideo, seek, VideoDecodeError } from "./capture";
import { clock, ErrorLine, parseClock, stemOf, useObjectUrl, useVideoFile, videoCodec, VideoPicker } from "./shared";

const MAX_FRAMES = 500;
type Mode = "interval" | "count" | "times";
type ImageFormat = "png" | "jpeg" | "webp";
type Size = "original" | "1280" | "640" | "320";
type Frame = { time: number; url: string; blob: Blob; name: string };
const EXT: Record<ImageFormat, string> = { png: "png", jpeg: "jpg", webp: "webp" };

export function VideoFramesTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["extract-video-frames"]).ui;
  const { common, locale } = useI18n();
  const v = common.video;
  const id = useId();
  const state = useVideoFile(slug, input);
  const { file, info } = state;
  const url = useObjectUrl(info ? file : null);
  const player = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>("count");
  const [interval, setIntervalText] = useState("1");
  const [count, setCount] = useState("10");
  const [times, setTimes] = useState("");
  const [fmt, setFmt] = useState<ImageFormat>("jpeg");
  const [size, setSize] = useState<Size>("original");
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const duration = info?.duration ?? 0;
  const videoTrack = info?.tracks.find((t) => t.kind === "video");
  const plan = useMemo(() => {
    if (!duration) return null;
    if (mode === "interval") {
      const step = Number(interval.replace(",", "."));
      if (!(step >= 0.04)) return null;
      const n = Math.ceil(duration / step - 1e-9);
      return n > MAX_FRAMES ? { tooMany: n } : { times: everyTimes(duration, step, MAX_FRAMES) };
    }
    if (mode === "count") {
      const n = Math.round(Number(count));
      if (!(n >= 1)) return null;
      return n > MAX_FRAMES ? { tooMany: n } : { times: evenTimes(duration, n) };
    }
    const list = times
      .split(/[\n,;]+/)
      .map((t) => parseClock(t))
      .filter((t): t is number => t !== null && t <= duration);
    const unique = [...new Set(list.map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
    return unique.length > MAX_FRAMES ? { tooMany: unique.length } : { times: unique };
  }, [mode, interval, count, times, duration]);

  // Release old images when the file changes or the component goes.
  useEffect(() => () => frames.forEach((f) => URL.revokeObjectURL(f.url)), [frames]);
  useEffect(() => {
    if (file) queueMicrotask(() => (setFrames([]), setError(null)));
  }, [file]);

  async function run() {
    if (!file || !info || !plan || !("times" in plan) || !plan.times?.length) return;
    cancel.current = false;
    setError(null);
    setFrames([]);
    setBusy({ done: 0, total: plan.times.length });
    let opened: Awaited<ReturnType<typeof openVideo>> | null = null;
    const out: Frame[] = [];
    try {
      opened = await openVideo(file, info.duration);
      const target = size === "original" ? { width: opened.width, height: opened.height } : fitWidth(opened.width, opened.height, Number(size));
      const stem = stemOf(file);
      for (const [i, t] of plan.times.entries()) {
        if (cancel.current) break;
        await seek(opened, t);
        const blob = await canvasBlob(drawFrame(opened, target.width, target.height), `image/${fmt}`, fmt === "png" ? undefined : 0.9);
        const label = clock(t, 3).replace(/:/g, "-");
        out.push({ time: t, blob, url: URL.createObjectURL(blob), name: sanitizeFileName(`${stem}-${String(i + 1).padStart(3, "0")}-${label}.${EXT[fmt]}`, `.${EXT[fmt]}`, "frame") });
        setBusy({ done: i + 1, total: plan.times.length });
      }
      setFrames(out);
      if (out.length) recordRecent(slug);
      requestAnimationFrame(() => heading.current?.focus());
    } catch (err) {
      out.forEach((f) => URL.revokeObjectURL(f.url));
      setError(err instanceof VideoDecodeError ? format(v.cannotDecode, { codec: videoCodec(info, v) }) : common.errors.unknown);
    } finally {
      opened?.close();
      setBusy(null);
    }
  }

  async function downloadZip() {
    const entries: Record<string, Uint8Array> = {};
    for (const f of frames) entries[f.name] = new Uint8Array(await f.blob.arrayBuffer());
    const zip = zipSync(entries, { level: 0 });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
    a.download = sanitizeFileName(`${file ? stemOf(file) : "video"}${ui.suffix}.zip`, ".zip", "frames");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function addCurrent() {
    const t = player.current?.currentTime ?? 0;
    setMode("times");
    setTimes((s) => (s.trim() ? `${s.trim()}\n${clock(t, 2)}` : clock(t, 2)));
  }

  const ready = !!plan && "times" in plan && !!plan.times?.length;
  return (
    <div className="space-y-5">
      <VideoPicker state={state} input={input} disabled={!!busy} />
      {file && info && url && (
        <div className="space-y-4">
          <div className="card space-y-3 p-4 sm:p-5">
            <video ref={player} src={url} controls muted playsInline preload="metadata" className="max-h-[360px] w-full rounded-lg bg-black" aria-label={v.preview} data-testid="video-player" />
            <button type="button" className="btn btn-secondary min-h-10" onClick={addCurrent} disabled={!!busy} data-testid="frames-add-current">
              <Camera size={16} aria-hidden="true" /> {ui.addCurrent}
            </button>
          </div>

          <div className="card space-y-4 p-4 sm:p-5">
            <fieldset disabled={!!busy}>
              <legend className="text-sm font-semibold">{ui.mode}</legend>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {(["count", "interval", "times"] as Mode[]).map((m) => (
                  <label key={m} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={`${id}-mode`} className="size-4 accent-[var(--color-accent)]" checked={mode === m} onChange={() => setMode(m)} data-testid={`frames-mode-${m}`} />
                    {ui.modes[m]}
                  </label>
                ))}
              </div>
            </fieldset>
            {mode === "interval" && (
              <label className="block text-sm font-semibold">
                {ui.intervalLabel}
                <input className="input mt-1 w-40" inputMode="decimal" value={interval} onChange={(e) => setIntervalText(e.target.value)} disabled={!!busy} data-testid="frames-interval" />
              </label>
            )}
            {mode === "count" && (
              <label className="block text-sm font-semibold">
                {ui.countLabel}
                <input className="input mt-1 w-40" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} disabled={!!busy} data-testid="frames-count" />
              </label>
            )}
            {mode === "times" && (
              <label className="block text-sm font-semibold">
                {ui.timesLabel}
                <textarea className="input mt-1 min-h-24 w-full font-mono" value={times} onChange={(e) => setTimes(e.target.value)} disabled={!!busy} aria-describedby={`${id}-times-hint`} data-testid="frames-times" />
                <span id={`${id}-times-hint`} className="text-muted mt-1 block text-xs font-normal">
                  {ui.timesHint}
                </span>
              </label>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm font-semibold">
                {ui.format}
                <select className="input mt-1 w-full" value={fmt} onChange={(e) => setFmt(e.target.value as ImageFormat)} disabled={!!busy} data-testid="frames-format">
                  {(["png", "jpeg", "webp"] as ImageFormat[]).map((f) => (
                    <option key={f} value={f}>
                      {ui.formats[f]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold">
                {ui.size}
                <select className="input mt-1 w-full" value={size} onChange={(e) => setSize(e.target.value as Size)} disabled={!!busy} data-testid="frames-size">
                  {(["original", "1280", "640", "320"] as Size[]).map((s) => (
                    <option key={s} value={s}>
                      {format(ui.sizes[s], { size: videoTrack?.width ? `${videoTrack.width} × ${videoTrack.height}` : "" })}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="text-sm" data-testid="frames-plan" role="status">
              {!plan ? (mode === "times" ? ui.noTimes : "") : "tooMany" in plan ? format(ui.tooMany, { count: plan.tooMany!, max: MAX_FRAMES }) : plan.times!.length ? format(ui.plan, { count: plan.times!.length }) : ui.noTimes}
            </p>
            <div className="flex flex-wrap gap-3">
              <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!ready || !!busy} data-testid="frames-run">
                {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
                {busy ? format(v.working, { stage: v.capturing, done: busy.done, total: busy.total }) : ui.run}
              </button>
              {busy && (
                <button type="button" className="btn btn-ghost" onClick={() => (cancel.current = true)}>
                  {v.cancel}
                </button>
              )}
            </div>
            <p className="text-muted text-xs">{v.privacy}</p>
          </div>
          {error && <ErrorLine text={error} testId="frames-error" />}

          {frames.length > 0 && (
            <section className="card space-y-4 p-4 sm:p-5" aria-labelledby={`${id}-result`} data-testid="frames-result">
              <div className="flex flex-wrap items-center gap-3">
                <h2 id={`${id}-result`} ref={heading} tabIndex={-1} className="font-semibold outline-none">
                  {format(ui.resultTitle, { count: frames.length })}
                </h2>
                <button type="button" className="btn btn-primary ml-auto min-h-10" onClick={() => void downloadZip()} data-testid="frames-zip">
                  <Download size={16} aria-hidden="true" /> {ui.zip}
                </button>
              </div>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {frames.map((f) => (
                  <li key={f.name} className="space-y-1" data-testid="frame-item">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.url} alt={format(ui.frameAlt, { time: clock(f.time, 2) })} className="w-full rounded-md border border-[var(--color-border)]" />
                    <a href={f.url} download={f.name} className="text-accent flex items-center gap-1 text-xs underline" data-testid="frame-download">
                      <Download size={12} aria-hidden="true" /> {clock(f.time, 2)} · {formatBytes(f.blob.size, locale)}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
