"use client";

/**
 * Compress audio (Opus in Ogg, or AAC in M4A) and MP3 to OGG (Opus). The browser decodes the file
 * and encodes it again with its own encoders (WebCodecs), on this device.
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
import { formatTime, type Audio } from "./audio";
import type { AudioKind } from "./audio-info";
import { formatNumber, stem, type Ui } from "./AudioTools";
import type { SoundCodec } from "./compress";

type Level = "small" | "balanced" | "high" | "96" | "128" | "160" | "192";

/** Bits per second, for stereo and mono. */
const BITRATES: Record<SoundCodec, Record<"small" | "balanced" | "high", [number, number]>> = {
  opus: { small: [48_000, 24_000], balanced: [96_000, 48_000], high: [160_000, 80_000] },
  aac: { small: [80_000, 48_000], balanced: [128_000, 64_000], high: [192_000, 96_000] },
};
const OGG_LEVELS = ["96", "128", "160", "192"] as const;

function RadioRow<V extends string>({ legend, name, value, options, onChange, disabled }: { legend: string; name: string; value: V; options: { value: V; label: string; hint?: string }[]; onChange: (v: V) => void; disabled?: boolean }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">{legend}</legend>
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

export function AudioOpusTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const toOgg = slug === "mp3-to-ogg";
  const [file, setFile] = useState<File | null>(null);
  const [audio, setAudio] = useState<Audio | null>(null);
  const [reading, setReading] = useState(false);
  const [can, setCan] = useState<{ opus: boolean; aac: boolean } | null>(null);
  const [codec, setCodec] = useState<SoundCodec>("opus");
  const [level, setLevel] = useState<Level>(toOgg ? "128" : "balanced");
  const [mono, setMono] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<ToolErrorCode | null>(null);
  const [result, setResult] = useState<{ url: string; name: string; size: number } | null>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const token = useRef(0);

  useEffect(() => {
    let live = true;
    void import("./compress").then(async ({ supports }) => {
      const found = { opus: await supports("opus", 2), aac: await supports("aac", 2, 44100) };
      if (live) setCan(found);
    });
    return () => {
      live = false;
    };
  }, []);

  async function pick(f: File | undefined) {
    if (!f) return;
    const my = ++token.current;
    setFile(f);
    setAudio(null);
    setResult(null);
    setError(null);
    if (f.size === 0) return setError("empty_file");
    if (f.size > input.maxFileBytes) return setError("file_too_large");
    setReading(true);
    try {
      const kind = await sniffBlob(f);
      const allowed: string[] = toOgg ? ["mp3"] : ["mp3", "wav", "ogg", "flac"];
      if (!kind || !allowed.includes(kind)) throw new ToolError("wrong_format");
      const { decodeAudio } = await import("./decode");
      const decoded = await decodeAudio(f, kind as AudioKind);
      if (my !== token.current) return;
      setAudio(decoded.audio);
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

  const sourceChannels = audio?.channels.length ?? 2;
  const channels: 1 | 2 = sourceChannels === 1 || (!toOgg && mono) ? 1 : 2;
  const useCodec: SoundCodec = toOgg ? "opus" : codec === "aac" && can?.aac ? "aac" : "opus";
  const bitrate = toOgg ? Number(level) * 1000 : BITRATES[useCodec][level as "small" | "balanced" | "high"][channels === 2 ? 0 : 1];
  const seconds = audio ? audio.channels[0]!.length / audio.sampleRate : 0;
  const estimate = Math.round((bitrate / 8) * seconds * 1.01 + 1000);
  const unsupported = can !== null && !can.opus && !can.aac;

  async function convert() {
    if (!audio || !file) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setProgress(0);
    try {
      const { compressAudio } = await import("./compress");
      const out = await compressAudio(audio, { codec: useCodec, bitrate, channels }, setProgress);
      const ext = useCodec === "opus" ? ".ogg" : ".m4a";
      const base = toOgg ? stem(file) : `${stem(file)}-compressed`;
      setResult({ url: URL.createObjectURL(out.blob), name: sanitizeFileName(`${base}${ext}`, ext, "audio"), size: out.blob.size });
    } catch (err) {
      const e = ToolError.from(err);
      setError(e.code === "unknown" ? "unsupported_output" : e.code);
    } finally {
      setBusy(false);
    }
  }

  const errorText = (code: ToolErrorCode) =>
    code === "output_too_large" ? ui.err_too_long! : code === "corrupt" ? ui.err_decode! : code === "unsupported_output" ? ui.err_failed! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: ui.formats!, pixels: 0 });
  const chText = sourceChannels === 1 ? ui.mono! : sourceChannels === 2 ? ui.stereo! : format(ui.channelsN!, { n: sourceChannels });
  const change = result && file ? Math.round(Math.abs(1 - result.size / file.size) * 100) : 0;

  return (
    <div className="space-y-5">
      {unsupported && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="au-unsupported">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{ui.unsupported}</span>
        </div>
      )}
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
      {audio && (
        <div className="space-y-4">
          <p className="text-muted text-sm" data-testid="au-info">
            {format(ui.info!, { duration: formatTime(seconds), channels: chText, rate: formatNumber(audio.sampleRate, locale) })}
          </p>
          {!toOgg && can?.aac && (
            <RadioRow
              legend={ui.format!}
              name="au-codec"
              value={codec}
              onChange={(v) => (setCodec(v), setResult(null))}
              disabled={busy}
              options={[
                { value: "opus", label: ui.formats_opus!, hint: ui.formats_opusHint },
                { value: "aac", label: ui.formats_aac!, hint: ui.formats_aacHint },
              ]}
            />
          )}
          <RadioRow
            legend={ui.quality!}
            name="au-level"
            value={level}
            onChange={(v) => (setLevel(v), setResult(null))}
            disabled={busy}
            options={toOgg ? OGG_LEVELS.map((l) => ({ value: l, label: ui[`levels_${l}`]!, hint: ui[`levels_${l}Hint`] })) : (["small", "balanced", "high"] as const).map((l) => ({ value: l, label: ui[`levels_${l}`]!, hint: ui[`levels_${l}Hint`] }))}
          />
          {!toOgg && sourceChannels > 1 && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={mono} onChange={(e) => (setMono(e.target.checked), setResult(null))} disabled={busy} data-testid="au-mono" />
              <span>
                {ui.monoMix}
                <span className="text-muted block text-xs">{ui.monoHint}</span>
              </span>
            </label>
          )}
          <p className="text-sm" data-testid="au-estimate">
            {format(ui.estimate!, { size: formatBytes(estimate, locale) })}
          </p>
          <button type="button" className="btn btn-primary min-h-11 px-5" onClick={() => void convert()} disabled={busy || unsupported || can === null} data-testid="au-make">
            {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : null}
            <span aria-live="polite">{busy ? format(ui.working!, { percent: Math.round(progress * 100) }) : ui.run}</span>
          </button>
        </div>
      )}
      {result && file && (
        <section className="space-y-3 rounded-xl border border-[var(--color-border)] p-4" aria-labelledby="op-result-title" data-testid="au-result">
          <div className="flex flex-wrap items-center gap-3">
            <h3 id="op-result-title" ref={resultRef} tabIndex={-1} className="font-semibold outline-none">
              {ui.resultTitle}
            </h3>
            <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
              <Download size={16} aria-hidden="true" /> {common.actions.download}
            </a>
          </div>
          <p className="text-sm" data-testid="au-note">
            {result.name} · {format(ui.sizes!, { before: formatBytes(file.size, locale), after: formatBytes(result.size, locale) })} {result.size < file.size ? format(ui.smaller!, { percent: change }) : format(ui.larger!, { percent: change })}
          </p>
          <audio controls src={result.url} className="w-full" aria-label={ui.preview} data-testid="au-preview" />
        </section>
      )}
    </div>
  );
}
