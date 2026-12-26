"use client";

/** Extract audio from video: the browser decodes the sound track on this device; we write it as WAV or FLAC. */
import { Download, LoaderCircle } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import { encodeWav, MAX_SAMPLES } from "@/tools/audio/audio";
import type { ToolUiProps } from "@/tools/types";
import { clock, ErrorLine, stemOf, useVideoFile, VideoPicker } from "./shared";

type Fmt = "wav16" | "wav24" | "flac16" | "flac24";
type Result = { url: string; name: string; size: number; duration: number; type: string };

/** Float samples to signed integers at `bits`, clipped. */
function toInt(channels: Float32Array[], bits: 16 | 24): Int32Array[] {
  const pos = 2 ** (bits - 1) - 1;
  const neg = 2 ** (bits - 1);
  return channels.map((c) => Int32Array.from(c, (s) => (s < 0 ? Math.max(-neg, Math.round(s * neg)) : Math.min(pos, Math.round(s * pos)))));
}

export function VideoAudioTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["extract-audio-from-video"]).ui;
  const { common, locale } = useI18n();
  const v = common.video;
  const id = useId();
  const state = useVideoFile(slug, input);
  const { file, info } = state;
  const [fmt, setFmt] = useState<Fmt>("wav16");
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const audio = info?.tracks.find((t) => t.kind === "audio");

  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (file) queueMicrotask(() => (setResult(null), setError(null)));
  }, [file]);

  async function run() {
    if (!file || !info || !audio) return;
    setError(null);
    setResult(null);
    const rate = Math.min(192_000, Math.max(8000, audio.sampleRate ?? 48_000));
    const channels = audio.channels ?? 2;
    if (info.duration && info.duration * rate * channels > MAX_SAMPLES * 1.05) return setError(ui.tooLong);
    setBusy(v.decoding);
    try {
      let buffer: AudioBuffer;
      try {
        buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
      } catch {
        throw new Error("decode");
      }
      if (!buffer.length) throw new Error("decode");
      if (buffer.length * buffer.numberOfChannels > MAX_SAMPLES * 1.05) {
        setError(ui.tooLong);
        return;
      }
      const ch = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
      setBusy(v.encoding);
      const bits = fmt.endsWith("24") ? 24 : 16;
      let bytes: Uint8Array;
      let type: string;
      let ext: string;
      if (fmt.startsWith("flac")) {
        const { encodeFlac } = await import("@/tools/audio/flac");
        bytes = await encodeFlac({ sampleRate: buffer.sampleRate, bits, channels: toInt(ch, bits) });
        type = "audio/flac";
        ext = ".flac";
      } else {
        bytes = encodeWav({ channels: ch, sampleRate: buffer.sampleRate }, bits === 24 ? "pcm24" : "pcm16");
        type = "audio/wav";
        ext = ".wav";
      }
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
      setResult({ url: URL.createObjectURL(blob), name: sanitizeFileName(`${stemOf(file)}${ext}`, ext, "audio"), size: blob.size, duration: buffer.length / buffer.sampleRate, type });
      recordRecent(slug);
      requestAnimationFrame(() => heading.current?.focus());
    } catch (err) {
      setError((err as Error).message === "decode" ? format(ui.cannotDecode, { codec: audio.codec }) : common.errors.unknown);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <VideoPicker state={state} input={input} disabled={!!busy} />
      {file && info && !audio && <ErrorLine text={ui.noAudio} testId="audio-none" />}
      {file && info && audio && (
        <div className="card space-y-4 p-4 sm:p-5">
          <p className="text-sm" data-testid="audio-track">
            {format(ui.trackLine, { codec: audio.codec, channels: audio.channels ?? "?", rate: new Intl.NumberFormat(locale).format(audio.sampleRate ?? 0) })}
          </p>
          <fieldset disabled={!!busy}>
            <legend className="text-sm font-semibold">{ui.format}</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(["wav16", "wav24", "flac16", "flac24"] as Fmt[]).map((f) => (
                <label key={f} className="flex items-center gap-2 text-sm">
                  <input type="radio" name={`${id}-fmt`} className="size-4 accent-[var(--color-accent)]" checked={fmt === f} onChange={() => setFmt(f)} data-testid={`audio-format-${f}`} />
                  {ui.formats[f]}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!!busy} data-testid="audio-run">
            {busy && <LoaderCircle size={18} aria-hidden="true" className="animate-spin" />}
            {busy ? `${busy}…` : ui.run}
          </button>
          <p className="text-muted text-xs">{v.privacy}</p>
        </div>
      )}
      {error && <ErrorLine text={error} testId="audio-error" />}
      {result && (
        <section className="card space-y-3 p-4 sm:p-5" aria-labelledby={`${id}-done`} data-testid="audio-result">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id={`${id}-done`} ref={heading} tabIndex={-1} className="font-semibold outline-none">
              {ui.resultTitle}
            </h2>
            <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10" data-testid="download-link">
              <Download size={16} aria-hidden="true" /> {common.actions.download}
            </a>
          </div>
          <p className="text-muted text-sm" data-testid="audio-summary">
            {result.name} · {format(ui.resultLine, { duration: clock(result.duration, 2), size: formatBytes(result.size, locale) })}
          </p>
          <audio controls src={result.url} className="w-full" aria-label={ui.preview} />
        </section>
      )}
    </div>
  );
}
