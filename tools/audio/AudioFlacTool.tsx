"use client";

/**
 * WAV to FLAC (bit-exact, from the file's own samples) and MP3 to FLAC (decoded
 * by the browser). Encoding uses our own FLAC encoder, on this device.
 */
import { CircleAlert, Download, FileAudio, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { ToolError, type ToolErrorCode } from "@/lib/validation/errors";
import { sanitizeFileName } from "@/lib/validation/files";
import { sniffBlob } from "@/lib/validation/signatures";
import type { ToolUiProps } from "@/tools/types";
import { formatTime, MAX_SAMPLES } from "./audio";
import { Choice, formatNumber, stem, type Ui } from "./AudioTools";
import type { PcmAudio } from "./flac";

type Source = { kind: "wav"; pcm: PcmAudio; sourceBits: number; float: boolean } | { kind: "mp3"; channels: Float32Array[]; sampleRate: number };

/** Float samples to integers, the same scaling our WAV writer uses. */
function toInt(channels: Float32Array[], bits: 16 | 24): Int32Array[] {
  const pos = bits === 16 ? 0x7fff : 0x7fffff;
  const neg = bits === 16 ? 0x8000 : 0x800000;
  return channels.map((c) => Int32Array.from(c, (s) => (s < 0 ? Math.max(-neg, Math.round(s * neg)) : Math.min(pos, Math.round(s * pos)))));
}

export function AudioFlacTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const fromMp3 = slug === "mp3-to-flac";
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [reading, setReading] = useState(false);
  const [depth, setDepth] = useState<16 | 24>(16);
  const [level, setLevel] = useState<8 | 12>(8);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<ToolErrorCode | null>(null);
  const [result, setResult] = useState<{ url: string; name: string; size: number } | null>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const token = useRef(0);

  async function pick(f: File | undefined) {
    if (!f) return;
    const my = ++token.current;
    setFile(f);
    setSource(null);
    setResult(null);
    setError(null);
    if (f.size === 0) return setError("empty_file");
    if (f.size > input.maxFileBytes) return setError("file_too_large");
    setReading(true);
    try {
      const kind = await sniffBlob(f);
      if (kind !== (fromMp3 ? "mp3" : "wav")) throw new ToolError("wrong_format");
      let src: Source;
      if (fromMp3) {
        const { decodeAudio } = await import("./decode");
        const { audio } = await decodeAudio(f, "mp3");
        src = { kind: "mp3", channels: audio.channels, sampleRate: audio.sampleRate };
      } else {
        const { readPcmWav } = await import("./wav-pcm");
        const pcm = readPcmWav(new Uint8Array(await f.arrayBuffer()));
        if (pcm.channels[0]!.length * pcm.channels.length > MAX_SAMPLES * 2) throw new ToolError("output_too_large");
        src = { kind: "wav", pcm, sourceBits: pcm.sourceBits, float: pcm.float };
      }
      if (my !== token.current) return;
      setSource(src);
      recordRecent(slug);
    } catch (err) {
      if (my === token.current) setError(ToolError.from(err).code);
    } finally {
      if (my === token.current) setReading(false);
    }
  }

  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
    // Hand-off happens once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  async function convert() {
    if (!source || !file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setProgress(0);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const { encodeFlac } = await import("./flac");
      const pcm: PcmAudio = source.kind === "wav" ? source.pcm : { sampleRate: source.sampleRate, bits: depth, channels: toInt(source.channels, depth) };
      const bytes = await encodeFlac(pcm, { maxLpcOrder: level, onProgress: setProgress });
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/flac" });
      setResult({ url: URL.createObjectURL(blob), name: sanitizeFileName(stem(file), ".flac", "audio"), size: blob.size });
    } catch (err) {
      const e = ToolError.from(err);
      setError(e.code === "unknown" ? "out_of_memory" : e.code);
    } finally {
      setBusy(false);
    }
  }

  const info = (() => {
    if (!source) return "";
    const rate = source.kind === "wav" ? source.pcm.sampleRate : source.sampleRate;
    const ch = source.kind === "wav" ? source.pcm.channels.length : source.channels.length;
    const n = source.kind === "wav" ? source.pcm.channels[0]!.length : source.channels[0]!.length;
    const chText = ch === 1 ? ui.mono! : ch === 2 ? ui.stereo! : format(ui.channelsN!, { n: ch });
    const fmt = source.kind === "wav" ? format(source.float ? ui.floatBits! : ui.intBits!, { bits: source.sourceBits }) : "MP3";
    return format(ui.info!, { duration: formatTime(n / rate), channels: chText, rate: formatNumber(rate, locale), format: fmt });
  })();
  const errorText = (code: ToolErrorCode) =>
    code === "output_too_large" ? ui.err_too_long! : code === "corrupt" ? ui.err_decode! : code === "unsupported_output" ? ui.err_unsupported! : code === "out_of_memory" ? ui.err_out_of_memory! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: ui.formats!, pixels: 0 });

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} compact={!!file} disabled={reading || busy} onFiles={(f) => void pick(f[0])} />
      {file && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="au-file">
          <FileAudio size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {reading && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {ui.reading}
        </p>
      )}
      {error && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="au-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(error)}</span>
        </div>
      )}
      {source && (
        <div className="space-y-4">
          <p className="text-muted text-sm" data-testid="au-info">
            {info}
          </p>
          {source.kind === "wav" ? (
            <p className="text-sm" data-testid="fl-note">
              {source.float || source.sourceBits === 32 ? format(ui.reducedNote!, { bits: source.sourceBits }) : ui.losslessNote}
            </p>
          ) : (
            <p className="text-sm" data-testid="fl-note">
              {ui.mp3Note}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {source.kind === "mp3" && (
              <Choice
                label={ui.depth!}
                value={depth}
                onChange={setDepth}
                testId="fl-depth"
                options={[
                  { value: 16 as const, label: ui.depth16! },
                  { value: 24 as const, label: ui.depth24! },
                ]}
              />
            )}
            <Choice
              label={ui.level!}
              value={level}
              onChange={setLevel}
              testId="fl-level"
              options={[
                { value: 8 as const, label: ui.levelStandard! },
                { value: 12 as const, label: ui.levelBest! },
              ]}
            />
          </div>
          <button type="button" className="btn btn-primary min-h-11 px-5" onClick={() => void convert()} disabled={busy} data-testid="au-make">
            {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : null}
            {busy ? format(ui.workingPercent!, { percent: Math.round(progress * 100) }) : ui.make}
          </button>
        </div>
      )}
      {result && file && (
        <section className="space-y-3 rounded-xl border border-[var(--color-border)] p-4" aria-labelledby="fl-result-title" data-testid="au-result">
          <div className="flex flex-wrap items-center gap-3">
            <h3 id="fl-result-title" ref={resultRef} tabIndex={-1} className="font-semibold outline-none">
              {format(ui.ready!, { size: formatBytes(result.size, locale) })}
            </h3>
            <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
              <Download size={16} aria-hidden="true" /> {ui.download}
            </a>
          </div>
          <p className="text-sm" data-testid="au-note">
            {format(ui.ratio!, { percent: formatNumber(Math.round((result.size / file.size) * 1000) / 10, locale) })}
          </p>
          <audio controls src={result.url} className="w-full" aria-label={ui.preview} data-testid="au-preview" />
        </section>
      )}
    </div>
  );
}
