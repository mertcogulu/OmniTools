"use client";

/**
 * AVI to MP4 and MP4 to AVI. The engine (tools/video/avi) reads and writes AVI itself and copies
 * what the target holds; only what it cannot hold is decoded and encoded again with WebCodecs, in
 * the re-encoding worker.
 */
import { ArrowRightLeft, Download, LoaderCircle, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { WorkerClient } from "@/lib/workers/client";
import type { ToolUiProps } from "@/tools/types";
import type { RemuxCode } from "./remux/worker-api";
import { ErrorLine, stemOf, useVideoFile, VideoPicker } from "./shared";
import type { TranscodeMethods } from "./transcode/worker-api";

type M = TranscodeMethods;
type Res = M["avi"]["result"];
type Direction = M["avi"]["payload"]["direction"];
type Result = { url: string; name: string; size: number; lines: string[]; playable: boolean };
type AviUi = Messages["tools"]["avi-to-mp4"]["ui"] & Partial<Messages["tools"]["mp4-to-avi"]["ui"]>;

function useAviWorker() {
  const client = useRef<WorkerClient<M> | null>(null);
  useEffect(() => {
    const c = WorkerClient.isSupported() ? new WorkerClient<M>(() => new Worker(new URL("./transcode/transcode.worker.ts", import.meta.url), { type: "module", name: "video-avi" })) : null;
    client.current = c;
    return () => c?.dispose();
  }, []);
  return async (payload: M["avi"]["payload"], onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Res> => {
    if (client.current) return client.current.call("avi", payload, { onProgress, signal });
    const run = await import("./transcode/run");
    return run.avi(payload, onProgress);
  };
}

function AviTool({ slug, input, messages, direction }: ToolUiProps<FileInputSpec> & { direction: Direction }) {
  const ui = (messages as { ui: AviUi }).ui;
  const { common, locale } = useI18n();
  const t = common.transcode;
  const state = useVideoFile(slug, input);
  const call = useAviWorker();
  const [pcm, setPcm] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const abort = useRef<AbortController | null>(null);
  const toMp4 = direction === "avi-to-mp4";

  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (state.file) queueMicrotask(() => (setResult(null), setError(null), setNote(null)));
  }, [state.file]);
  useEffect(() => () => abort.current?.abort(), []);

  const messageFor = (code: RemuxCode, detail?: string) => {
    if (code === "codec") return format(ui.errCodec, { codec: detail ?? "?" });
    if (code === "not_supported" && detail === "encoder") return t.errors.encoder;
    if (code === "not_supported" && (detail === "webcodecs" || detail === "canvas")) return t.unsupported;
    if (code === "not_supported") return ui.wrongContainer;
    if (code === "damaged") return ui.errDamaged;
    return common.remux.errors[code];
  };

  const lines = (res: Res, file: File): string[] => {
    const out = [format(t.sizes, { before: formatBytes(file.size, locale), after: formatBytes(res.blob!.size, locale) })];
    if (res.video) out.push(res.video.copied ? format(t.pictureCopied, { codec: res.video.codec }) : format(t.picture, { codec: res.video.codec, width: res.video.width, height: res.video.height }));
    if (res.frameRate) out.push(format(t.frameRate, { fps: Math.round(res.frameRate * 1000) / 1000 }));
    if (res.dropped && ui.dropped) out.push(format(ui.dropped, { count: res.dropped }));
    for (const a of res.audio ?? []) out.push(format(a.copied ? t.soundCopied : t.soundEncoded, { codec: a.codec }));
    const left = res.left ?? [];
    if (!res.audio?.length && !left.some((l) => l.kind === "audio")) out.push(t.noSound);
    for (const l of left) out.push(format(t.leftOut, { kind: t.kinds[l.kind === "other" ? "misc" : l.kind], codec: l.codec }));
    if (res.indexed === false) out.push(ui.noIndex);
    return out;
  };

  async function run() {
    const file = state.file;
    if (!file) return;
    setError(null);
    setNote(null);
    setResult(null);
    setBusy(t.preparing);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const res = await call({ file, direction, pcm }, (done, total) => total > 0 && setBusy(format(t.working, { percent: Math.round((done / total) * 100) })), controller.signal);
      if (res.error || !res.blob) return setError(messageFor(res.error ?? "damaged", res.detail));
      const ext = toMp4 ? ".mp4" : ".avi";
      const name = sanitizeFileName(`${stemOf(file)}${ext}`, ext, "video");
      setResult({ url: URL.createObjectURL(res.blob), name, size: res.blob.size, lines: lines(res, file), playable: toMp4 });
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
      <VideoPicker state={state} input={input} disabled={!!busy} hint={ui.hint} wrongContainer={ui.wrongContainer} />
      {state.file && state.info && (
        <div className="card space-y-4 p-4 sm:p-5">
          <p className="text-sm">{ui.what}</p>
          {!toMp4 && ui.pcm && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={pcm} onChange={(e) => setPcm(e.target.checked)} disabled={!!busy} data-testid="avi-pcm" />
              <span>
                {ui.pcm}
                <span className="text-muted block text-xs">{ui.pcmHint}</span>
              </span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy} data-testid="avi-run">
              {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : <ArrowRightLeft size={18} aria-hidden="true" />}
              <span aria-live="polite">{busy ?? ui.run}</span>
            </button>
            {busy && (
              <button type="button" className="btn" onClick={() => abort.current?.abort()} data-testid="avi-stop">
                <Square size={16} aria-hidden="true" /> {t.cancel}
              </button>
            )}
          </div>
          <p className="text-muted text-xs">{ui.note}</p>
        </div>
      )}
      {note && (
        <p className="text-muted text-sm" role="status" data-testid="avi-note">
          {note}
        </p>
      )}
      {error && <ErrorLine text={error} testId="avi-error" />}
      {result && (
        <section className="card space-y-3 p-4 sm:p-5" aria-labelledby="avi-done" data-testid="avi-result">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="avi-done" ref={heading} tabIndex={-1} className="font-semibold outline-none">
              {common.remux.resultTitle}
            </h2>
            <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10" data-testid="download-link">
              <Download size={16} aria-hidden="true" /> {common.actions.download}
            </a>
          </div>
          <p className="text-muted text-sm" data-testid="avi-summary">
            {result.name} · {formatBytes(result.size, locale)}
          </p>
          {result.lines.map((l, i) => (
            <p key={i} className="text-sm" data-testid="avi-line">
              {l}
            </p>
          ))}
          {result.playable ? (
            <video src={result.url} controls muted playsInline preload="metadata" className="max-h-[320px] w-full rounded-lg bg-black" aria-label={common.remux.preview} data-testid="avi-preview" />
          ) : (
            ui.noPreview && (
              <p className="text-muted text-xs" data-testid="avi-no-preview">
                {ui.noPreview}
              </p>
            )
          )}
        </section>
      )}
    </div>
  );
}

export function AviToMp4Tool(props: ToolUiProps<FileInputSpec>) {
  return <AviTool {...props} direction="avi-to-mp4" />;
}
export function Mp4ToAviTool(props: ToolUiProps<FileInputSpec>) {
  return <AviTool {...props} direction="mp4-to-avi" />;
}
