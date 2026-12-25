"use client";

/**
 * Audio tools on the browser's Web Audio API: MP3 to WAV, trim, fade in and
 * out, reverse, stereo to mono, peak normalization and sample rate change.
 * The file is decoded on this device and the result written as WAV; nothing
 * is uploaded.
 */
import { CircleAlert, Download, FileAudio, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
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
import { duration, encodeWav, fade, formatTime, normalize, parseTime, peak, removeSilence, reverse, silentSpans, toDb, toMono, trim, waveform, type Audio, type FadeCurve, type WavFormat } from "./audio";
import type { AudioKind } from "./audio-info";

export type Ui = Record<string, string>;
type Mode = "convert" | "trim" | "fade" | "reverse" | "mono" | "normalize" | "rate" | "silence" | "speed" | "pitch";

const MODES: Record<string, Mode> = {
  "mp3-to-wav": "convert",
  "trim-audio": "trim",
  "fade-audio-in-and-out": "fade",
  "reverse-audio": "reverse",
  "convert-stereo-to-mono": "mono",
  "normalize-volume": "normalize",
  "change-audio-sample-rate": "rate",
  "remove-audio-silence": "silence",
  "adjust-audio-speed": "speed",
  "adjust-audio-pitch": "pitch",
};
const SUFFIX: Record<Mode, string> = { convert: "", trim: "-trimmed", fade: "-faded", reverse: "-reversed", mono: "-mono", normalize: "-normalized", rate: "", silence: "-no-silence", speed: "", pitch: "" };
const THRESHOLDS = [-60, -50, -40, -30];
const MIN_SILENCE = [0.3, 0.5, 1, 2];
const KEEP = [0, 0.1, 0.25, 0.5];
const SPEEDS = [0.5, 0.75, 0.8, 0.9, 1.1, 1.25, 1.5, 1.75, 2];
const SEMITONES = [-12, -7, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 7, 12];
const RATES = [8000, 11025, 16000, 22050, 32000, 44100, 48000, 88200, 96000];
const TARGETS = [-0.1, -1, -3, -6];
const AUDIO_KINDS: AudioKind[] = ["mp3", "wav", "ogg", "flac"];

type Loaded = { kind: "idle"; error?: ToolErrorCode } | { kind: "reading" } | { kind: "ready"; audio: Audio };
type Result = { url: string; name: string; size: number; note?: string };

export const formatNumber = (n: number, locale: string) => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n);
export const stem = (file: File) => file.name.replace(/\.[a-z0-9]{2,5}$/i, "") || "audio";

export function useAudioFile(slug: string, input: FileInputSpec) {
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<Loaded>({ kind: "idle" });
  const token = useRef(0);
  const pick = useCallback(
    async (f: File | undefined) => {
      if (!f) return;
      const my = ++token.current;
      setFile(f);
      if (f.size === 0) return setState({ kind: "idle", error: "empty_file" });
      if (f.size > input.maxFileBytes) return setState({ kind: "idle", error: "file_too_large" });
      setState({ kind: "reading" });
      try {
        const kind = await sniffBlob(f);
        if (!kind || !input.kinds.includes(kind) || !AUDIO_KINDS.includes(kind as AudioKind)) throw new ToolError("wrong_format");
        const { decodeAudio } = await import("./decode");
        const { audio } = await decodeAudio(f, kind as AudioKind);
        if (my !== token.current) return;
        setState({ kind: "ready", audio });
        recordRecent(slug);
      } catch (err) {
        if (my === token.current) setState({ kind: "idle", error: ToolError.from(err).code });
      }
    },
    [input.kinds, input.maxFileBytes, slug],
  );
  useEffect(() => {
    const handed = takeHandedOffFiles(slug);
    if (handed[0]) queueMicrotask(() => void pick(handed[0]));
  }, [slug, pick]);
  useEffect(
    () => () => {
      token.current++;
    },
    [],
  );
  return { file, state, pick };
}

/** Waveform as SVG; for Trim, the part that is cut away is dimmed. */
export function Waveform({ audio, label, keep, dim }: { audio: Audio; label: string; keep?: [number, number]; dim?: [number, number][] }) {
  const W = 600;
  const H = 96;
  const path = useMemo(() => {
    const { min, max } = waveform(audio.channels, W);
    let d = "";
    for (let x = 0; x < W; x++) d += `M${x + 0.5} ${(H / 2 - max[x]! * (H / 2 - 2)).toFixed(1)}V${(H / 2 - min[x]! * (H / 2 - 2) + 0.5).toFixed(1)}`;
    return d;
  }, [audio]);
  const len = duration(audio);
  const a = keep ? Math.max(0, Math.min(W, (keep[0] / len) * W)) : 0;
  const b = keep ? Math.max(a, Math.min(W, (keep[1] / len) * W)) : W;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="bg-surface-2 h-24 w-full rounded-lg" role="img" aria-label={label} data-testid="au-waveform">
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="var(--color-border)" strokeWidth="1" />
      <path d={path} stroke="var(--color-accent)" strokeWidth="1" fill="none" />
      {dim?.map(([x0, x1], i) => {
        const n = audio.channels[0]!.length;
        return <rect key={i} x={(x0 / n) * W} y="0" width={Math.max(0.5, ((x1 - x0) / n) * W)} height={H} fill="var(--color-surface)" opacity="0.75" />;
      })}
      {keep && (
        <>
          <rect x="0" y="0" width={a} height={H} fill="var(--color-surface)" opacity="0.75" />
          <rect x={b} y="0" width={W - b} height={H} fill="var(--color-surface)" opacity="0.75" />
        </>
      )}
    </svg>
  );
}

export function Choice<T extends string | number>({ label, value, options, onChange, testId }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1 w-full" value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)} data-testid={testId}>
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function TimeField({ label, hint, value, onChange, invalid, testId }: { label: string; hint: string; value: string; onChange: (v: string) => void; invalid: boolean; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} className="input mt-1 w-full font-mono" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} aria-describedby={`${id}-hint`} data-testid={testId} />
      <p id={`${id}-hint`} className="text-muted mt-1 text-xs">
        {hint}
      </p>
    </div>
  );
}

export function AudioEditTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const mode = MODES[slug] ?? "convert";
  const { common, locale } = useI18n();
  const { file, state, pick } = useAudioFile(slug, input);
  const audio = state.kind === "ready" ? state.audio : null;

  const [wav, setWav] = useState<WavFormat>("pcm16");
  const [start, setStart] = useState("0:00.0");
  const [end, setEnd] = useState("");
  const [fadeIn, setFadeIn] = useState("3");
  const [fadeOut, setFadeOut] = useState("3");
  const [curve, setCurve] = useState<FadeCurve>("linear");
  const [target, setTarget] = useState(-1);
  const [rate, setRate] = useState(44100);
  const [threshold, setThreshold] = useState(-50);
  const [minSilence, setMinSilence] = useState(0.5);
  const [keepPad, setKeepPad] = useState(0.1);
  const [edgesOnly, setEdgesOnly] = useState(false);
  const [speed, setSpeed] = useState(1.25);
  const [keepPitch, setKeepPitch] = useState(true);
  const [semitones, setSemitones] = useState(2);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ToolErrorCode | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);

  // New file: reset times and the result to suit it.
  useEffect(() => {
    if (!audio) return;
    queueMicrotask(() => {
      setStart(formatTime(0));
      setEnd(formatTime(duration(audio)));
      // Default fades of up to 3 s, never more than a quarter of the audio.
      const f = String(Math.min(3, Math.floor((duration(audio) / 4) * 10) / 10));
      setFadeIn(f);
      setFadeOut(f);
      setRate(audio.sampleRate === 44100 ? 48000 : 44100);
      setResult(null);
      setError(null);
    });
  }, [audio]);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  const len = audio ? duration(audio) : 0;
  const startS = parseTime(start);
  const endS = parseTime(end);
  const trimOk = startS !== null && endS !== null && startS >= 0 && endS <= len + 0.05 && endS - startS >= 0.01;
  const fadeInS = Number(fadeIn.replace(",", "."));
  const fadeOutS = Number(fadeOut.replace(",", "."));
  const fadeOk = Number.isFinite(fadeInS) && Number.isFinite(fadeOutS) && fadeInS >= 0 && fadeOutS >= 0 && fadeInS + fadeOutS > 0 && fadeInS <= len && fadeOutS <= len;
  const peakDb = useMemo(() => (audio ? toDb(peak(audio)) : -Infinity), [audio]);
  const spans = useMemo(() => (audio && mode === "silence" ? silentSpans(audio, threshold, minSilence) : []), [audio, mode, threshold, minSilence]);
  const silentFrames = spans.reduce((n, [x0, x1]) => n + x1 - x0, 0);
  const valid = mode === "trim" ? trimOk : mode === "fade" ? fadeOk : mode === "silence" ? spans.length > 0 : true;

  const dbText = (db: number) => {
    if (!Number.isFinite(db)) return "−∞";
    const r = Math.round(db * 10) / 10;
    return (r < 0 ? "−" : "") + formatNumber(Math.abs(r), locale);
  };
  const channelsText = (n: number) => (n === 1 ? ui.mono! : n === 2 ? ui.stereo! : format(ui.channelsN!, { n }));

  async function make() {
    if (!audio || !file || !valid) return;
    setBusy(true);
    setError(null);
    setResult(null);
    // Let the "working" state paint before the main thread is busy.
    await new Promise((r) => setTimeout(r, 30));
    try {
      let out: Audio = audio;
      let note: string | undefined;
      let suffix = SUFFIX[mode];
      if (mode === "trim") out = trim(audio, startS!, Math.min(endS!, len));
      else if (mode === "fade") out = fade(audio, fadeInS, fadeOutS, curve);
      else if (mode === "reverse") out = reverse(audio);
      else if (mode === "mono") out = toMono(audio);
      else if (mode === "normalize") {
        const r = normalize(audio, target);
        out = r.audio;
        note = format(ui.gainInfo!, { gain: (r.gainDb >= 0 ? "+" : "−") + formatNumber(Math.abs(Math.round(r.gainDb * 10) / 10), locale) });
      } else if (mode === "silence") {
        const r = removeSilence(audio, spans, keepPad, edgesOnly);
        out = r.audio;
        note = format(ui.removedInfo!, { length: formatTime(r.removed / audio.sampleRate) });
      } else if (mode === "speed") {
        if (keepPitch) {
          const { timeStretch } = await import("./dsp");
          out = await timeStretch(audio, 1 / speed, setProgress);
        } else {
          const { varispeed } = await import("./decode");
          out = await varispeed(audio, speed);
        }
        suffix = `-${String(speed).replace(".", "_")}x`;
        note = format(ui.lengthInfo!, { before: formatTime(len), after: formatTime(duration(out)) });
      } else if (mode === "pitch") {
        const { semitoneRatio, timeStretch } = await import("./dsp");
        const { varispeed } = await import("./decode");
        const ratio = semitoneRatio(semitones);
        // Stretch by the ratio without changing pitch, then play it back at that ratio:
        // the length returns to the original and the pitch moves.
        const stretched = await timeStretch(audio, ratio, setProgress);
        out = await varispeed(stretched, ratio);
        suffix = `-${semitones > 0 ? "up" : "down"}${Math.abs(semitones)}`;
      } else if (mode === "rate") {
        const { resample } = await import("./decode");
        out = await resample(audio, rate);
        suffix = `-${String(rate / 1000).replace(".", "_")}khz`;
      }
      const bytes = encodeWav(out, wav);
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "audio/wav" });
      setResult({ url: URL.createObjectURL(blob), name: sanitizeFileName(`${stem(file)}${suffix}`, ".wav", "audio"), size: blob.size, note });
    } catch (err) {
      const e = ToolError.from(err);
      setError(e.code === "unknown" ? "out_of_memory" : e.code);
      if (e.code === "unknown") console.error(`[${slug}]`, e.detail);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const errorText = (code: ToolErrorCode) =>
    code === "output_too_large" ? ui.err_too_long! : code === "corrupt" ? ui.err_decode! : code === "out_of_memory" ? ui.err_out_of_memory! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: ui.formats!, pixels: 0 });
  const shownError = (state.kind === "idle" && state.error) || error;

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} compact={!!file} disabled={state.kind === "reading" || busy} onFiles={(f) => void pick(f[0])} />
      {file && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="au-file">
          <FileAudio size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted">{formatBytes(file.size, locale)}</span>
        </p>
      )}
      {state.kind === "reading" && (
        <p role="status" className="text-muted flex items-center gap-2 text-sm">
          <LoaderCircle size={16} aria-hidden="true" className="animate-spin" /> {ui.reading}
        </p>
      )}
      {shownError && (
        <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="au-error">
          <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{errorText(shownError)}</span>
        </div>
      )}

      {audio && (
        <div className="space-y-4">
          <p className="text-muted text-sm" data-testid="au-info">
            {format(ui.info!, { duration: formatTime(len), channels: channelsText(audio.channels.length), rate: formatNumber(audio.sampleRate, locale), peak: dbText(peakDb) })}
          </p>
          <Waveform audio={audio} label={ui.waveform!} keep={mode === "trim" && trimOk ? [startS!, endS!] : undefined} dim={mode === "silence" ? spans : undefined} />

          <div className="grid gap-4 sm:grid-cols-2">
            {mode === "trim" && (
              <>
                <TimeField label={ui.start!} hint={ui.timeHint!} value={start} onChange={setStart} invalid={startS === null || !trimOk} testId="au-start" />
                <TimeField label={ui.end!} hint={format(ui.endHint!, { max: formatTime(len) })} value={end} onChange={setEnd} invalid={endS === null || !trimOk} testId="au-end" />
                <p className="text-sm sm:col-span-2" aria-live="polite" data-testid="au-keep">
                  {trimOk ? format(ui.keeps!, { length: formatTime(Math.min(endS!, len) - startS!) }) : format(ui.badTime!, { max: formatTime(len) })}
                </p>
              </>
            )}
            {mode === "fade" && (
              <>
                <TimeField label={ui.fadeIn!} hint={ui.secondsHint!} value={fadeIn} onChange={setFadeIn} invalid={!fadeOk} testId="au-fade-in" />
                <TimeField label={ui.fadeOut!} hint={ui.secondsHint!} value={fadeOut} onChange={setFadeOut} invalid={!fadeOk} testId="au-fade-out" />
                <Choice label={ui.curve!} value={curve} onChange={setCurve} testId="au-curve" options={[{ value: "linear", label: ui.linear! }, { value: "smooth", label: ui.smooth! }]} />
                {!fadeOk && (
                  <p className="text-danger text-sm sm:col-span-2" role="alert">
                    {format(ui.badFade!, { max: formatTime(len) })}
                  </p>
                )}
              </>
            )}
            {mode === "silence" && (
              <>
                <Choice label={ui.threshold!} value={threshold} onChange={setThreshold} testId="au-threshold" options={THRESHOLDS.map((t) => ({ value: t, label: `${dbText(t)} dBFS` }))} />
                <Choice label={ui.minSilence!} value={minSilence} onChange={setMinSilence} testId="au-min-silence" options={MIN_SILENCE.map((t) => ({ value: t, label: format(ui.seconds!, { n: formatNumber(t, locale) }) }))} />
                <Choice label={ui.keepPad!} value={keepPad} onChange={setKeepPad} testId="au-keep-pad" options={KEEP.map((t) => ({ value: t, label: format(ui.seconds!, { n: formatNumber(t, locale) }) }))} />
                <Choice
                  label={ui.scope!}
                  value={edgesOnly ? "edges" : "all"}
                  onChange={(v) => setEdgesOnly(v === "edges")}
                  testId="au-scope"
                  options={[
                    { value: "all", label: ui.scopeAll! },
                    { value: "edges", label: ui.scopeEdges! },
                  ]}
                />
                <p className="text-sm sm:col-span-2" aria-live="polite" data-testid="au-found">
                  {spans.length ? format(ui.found!, { n: spans.length, length: formatTime(silentFrames / audio.sampleRate) }) : ui.foundNone}
                </p>
              </>
            )}
            {mode === "speed" && (
              <>
                <Choice label={ui.speed!} value={speed} onChange={setSpeed} testId="au-speed" options={SPEEDS.map((v) => ({ value: v, label: `${formatNumber(v, locale)}×` }))} />
                <Choice
                  label={ui.pitchMode!}
                  value={keepPitch ? "keep" : "tape"}
                  onChange={(v) => setKeepPitch(v === "keep")}
                  testId="au-pitch-mode"
                  options={[
                    { value: "keep", label: ui.keepPitch! },
                    { value: "tape", label: ui.tapePitch! },
                  ]}
                />
              </>
            )}
            {mode === "pitch" && (
              <Choice
                label={ui.semitones!}
                value={semitones}
                onChange={setSemitones}
                testId="au-semitones"
                options={SEMITONES.map((v) => ({ value: v, label: format(v > 0 ? ui.semitonesUp! : ui.semitonesDown!, { n: Math.abs(v) }) }))}
              />
            )}
            {mode === "normalize" && (
              <Choice label={ui.target!} value={target} onChange={setTarget} testId="au-target" options={TARGETS.map((t) => ({ value: t, label: `${dbText(t)} dBFS` }))} />
            )}
            {mode === "rate" && (
              <Choice
                label={ui.rate!}
                value={rate}
                onChange={setRate}
                testId="au-rate"
                options={RATES.map((r) => ({ value: r, label: `${formatNumber(r, locale)} Hz${r === audio.sampleRate ? ` (${ui.current})` : ""}` }))}
              />
            )}
            <Choice
              label={ui.format!}
              value={wav}
              onChange={setWav}
              testId="au-format"
              options={[
                { value: "pcm16", label: ui.f16! },
                { value: "pcm24", label: ui.f24! },
                { value: "float32", label: ui.f32! },
              ]}
            />
          </div>
          {mode === "mono" && audio.channels.length === 1 && <p className="text-muted text-sm">{ui.alreadyMono}</p>}
          {mode === "rate" && rate === audio.sampleRate && <p className="text-muted text-sm">{ui.sameRate}</p>}

          <button type="button" className="btn btn-primary min-h-11 px-5" onClick={() => void make()} disabled={busy || !valid} data-testid="au-make">
            {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : null}
            {busy ? (progress !== null && progress < 1 ? format(ui.workingPercent!, { percent: Math.round(progress * 100) }) : ui.working) : ui.make}
          </button>
        </div>
      )}

      {result && audio && (
        <section className="space-y-3 rounded-xl border border-[var(--color-border)] p-4" aria-labelledby="au-result-title" data-testid="au-result">
          <div className="flex flex-wrap items-center gap-3">
            <h3 id="au-result-title" ref={resultRef} tabIndex={-1} className="font-semibold outline-none">
              {format(ui.ready!, { size: formatBytes(result.size, locale) })}
            </h3>
            <a href={result.url} download={result.name} className="btn btn-primary ml-auto min-h-10 px-4" data-testid="download-link">
              <Download size={16} aria-hidden="true" /> {ui.download}
            </a>
          </div>
          {result.note && (
            <p className="text-sm" data-testid="au-note">
              {result.note}
            </p>
          )}
          <audio controls src={result.url} className="w-full" aria-label={ui.preview} data-testid="au-preview" />
        </section>
      )}
    </div>
  );
}
