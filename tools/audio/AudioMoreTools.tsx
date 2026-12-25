"use client";

/**
 * Test tone generator, audio waveform viewer and audio merger. Everything is
 * generated, decoded and written on this device; nothing is uploaded.
 */
import { ArrowDown, ArrowUp, CircleAlert, Download, FileAudio, LoaderCircle, Trash2, Volume1 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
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
import { concat, duration, encodeWav, formatTime, generateTone, MAX_SAMPLES, stats, waveform, type Audio, type ToneShape, type WavFormat } from "./audio";
import type { AudioKind } from "./audio-info";
import { Choice, formatNumber, stem, useAudioFile, Waveform, type Ui } from "./AudioTools";

const AUDIO_KINDS: AudioKind[] = ["mp3", "wav", "ogg", "flac"];

type Result = { url: string; name: string; size: number; note?: string };

function useResult() {
  const [result, setResult] = useState<Result | null>(null);
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result]);
  useEffect(() => {
    if (result) ref.current?.focus();
  }, [result]);
  const set = (audio: Audio | null, name = "", wav: WavFormat = "pcm16", note?: string) => {
    if (!audio) return setResult(null);
    const blob = new Blob([encodeWav(audio, wav) as Uint8Array<ArrayBuffer>], { type: "audio/wav" });
    setResult({ url: URL.createObjectURL(blob), name, size: blob.size, note });
  };
  return { result, set, ref };
}

function ResultBlock({ ui, result, headingRef }: { ui: Ui; result: Result; headingRef: React.RefObject<HTMLHeadingElement | null> }) {
  const { locale } = useI18n();
  return (
    <section className="space-y-3 rounded-xl border border-[var(--color-border)] p-4" aria-labelledby="au-result-title" data-testid="au-result">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id="au-result-title" ref={headingRef} tabIndex={-1} className="font-semibold outline-none">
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
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid="au-error">
      <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{text}</span>
    </div>
  );
}

function NumberField({ label, hint, value, onChange, invalid, testId }: { label: string; hint?: string; value: string; onChange: (v: string) => void; invalid: boolean; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} className="input mt-1 w-full font-mono" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid} aria-describedby={hint ? `${id}-hint` : undefined} data-testid={testId} />
      {hint && (
        <p id={`${id}-hint`} className="text-muted mt-1 text-xs">
          {hint}
        </p>
      )}
    </div>
  );
}

const num = (s: string) => Number(s.trim().replace(",", "."));
const dbLabel = (db: number, locale: string) => (Number.isFinite(db) ? (db < -0.05 ? "−" : "") + formatNumber(Math.abs(Math.round(db * 10) / 10), locale) : "−∞");

const WAV_OPTIONS = (ui: Ui) => [
  { value: "pcm16" as WavFormat, label: ui.f16! },
  { value: "pcm24" as WavFormat, label: ui.f24! },
  { value: "float32" as WavFormat, label: ui.f32! },
];

/* ---------- T171 Test tone generator ---------- */

const SHAPES: ToneShape[] = ["sine", "square", "triangle", "sawtooth", "noise"];
const TONE_RATES = [44100, 48000, 96000];
const LEVELS = [-1, -3, -6, -12, -20, -30];

export function AudioToneTool({ slug, messages }: ToolUiProps) {
  const ui = (messages as { ui: Ui }).ui;
  const { locale } = useI18n();
  const [shape, setShape] = useState<ToneShape>("sine");
  const [freq, setFreq] = useState("1000");
  const [sweep, setSweep] = useState<"none" | "linear" | "log">("none");
  const [endFreq, setEndFreq] = useState("10000");
  const [length, setLength] = useState("5");
  const [level, setLevel] = useState(-12);
  const [rate, setRate] = useState(48000);
  const [channels, setChannels] = useState<1 | 2>(1);
  const [wav, setWav] = useState<WavFormat>("pcm16");
  const { result, set, ref } = useResult();

  const nyquist = rate / 2;
  const f0 = num(freq);
  const f1 = num(endFreq);
  const len = num(length);
  const freqOk = (f: number) => Number.isFinite(f) && f >= 1 && f < nyquist;
  const okFreq = shape === "noise" || freqOk(f0);
  const okEnd = shape === "noise" || sweep === "none" || freqOk(f1);
  const okLen = Number.isFinite(len) && len >= 0.1 && len <= 600;
  const valid = okFreq && okEnd && okLen;

  function make() {
    if (!valid) return;
    const tone = generateTone({ shape, frequency: f0, endFrequency: sweep === "none" || shape === "noise" ? undefined : f1, sweep: sweep === "log" ? "log" : "linear", duration: len, sampleRate: rate, levelDb: level, channels });
    const label = shape === "noise" ? "white-noise" : sweep === "none" ? `${shape}-${f0}hz` : `${shape}-sweep-${f0}-${f1}hz`;
    set(tone, sanitizeFileName(label, ".wav", "tone"), wav);
    recordRecent(slug);
  }

  return (
    <div className="space-y-5">
      <p className="bg-surface-2 flex items-start gap-2 rounded-xl px-4 py-3 text-sm">
        <Volume1 size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> {ui.volumeWarning}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice label={ui.shape!} value={shape} onChange={setShape} testId="tg-shape" options={SHAPES.map((s) => ({ value: s, label: ui[`shape_${s}`]! }))} />
        {shape !== "noise" && (
          <>
            <NumberField label={sweep === "none" ? ui.frequency! : ui.startFrequency!} hint={format(ui.freqHint!, { max: formatNumber(nyquist - 1, locale) })} value={freq} onChange={setFreq} invalid={!okFreq} testId="tg-frequency" />
            <Choice
              label={ui.sweep!}
              value={sweep}
              onChange={setSweep}
              testId="tg-sweep"
              options={[
                { value: "none", label: ui.sweepNone! },
                { value: "linear", label: ui.sweepLinear! },
                { value: "log", label: ui.sweepLog! },
              ]}
            />
            {sweep !== "none" && <NumberField label={ui.endFrequency!} hint={format(ui.freqHint!, { max: formatNumber(nyquist - 1, locale) })} value={endFreq} onChange={setEndFreq} invalid={!okEnd} testId="tg-end-frequency" />}
          </>
        )}
        <NumberField label={ui.length!} hint={ui.lengthHint!} value={length} onChange={setLength} invalid={!okLen} testId="tg-length" />
        <Choice label={ui.level!} value={level} onChange={setLevel} testId="tg-level" options={LEVELS.map((l) => ({ value: l, label: `${dbLabel(l, locale)} dBFS` }))} />
        <Choice label={ui.rate!} value={rate} onChange={setRate} testId="tg-rate" options={TONE_RATES.map((r) => ({ value: r, label: `${formatNumber(r, locale)} Hz` }))} />
        <Choice
          label={ui.channels!}
          value={channels}
          onChange={setChannels}
          testId="tg-channels"
          options={[
            { value: 1 as const, label: ui.mono! },
            { value: 2 as const, label: ui.stereo! },
          ]}
        />
        <Choice label={ui.format!} value={wav} onChange={setWav} testId="au-format" options={WAV_OPTIONS(ui)} />
      </div>
      {!valid && (
        <p className="text-danger text-sm" role="alert" data-testid="tg-invalid">
          {format(ui.invalid!, { max: formatNumber(nyquist - 1, locale) })}
        </p>
      )}
      <button type="button" className="btn btn-primary min-h-11 px-5" onClick={make} disabled={!valid} data-testid="au-make">
        {ui.make}
      </button>
      {result && <ResultBlock ui={ui} result={result} headingRef={ref} />}
    </div>
  );
}

/* ---------- T172 Audio waveform viewer ---------- */

function channelName(ui: Ui, i: number, total: number) {
  if (total === 1) return ui.mono!;
  if (total === 2) return i === 0 ? ui.left! : ui.right!;
  return format(ui.channelN!, { n: i + 1 });
}

/** A standalone SVG of the waveform (one row per channel) for download. */
function waveformSvg(audio: Audio, ui: Ui, width = 1600, rowHeight = 200): string {
  const rows = audio.channels.map((c, k) => {
    const { min, max } = waveform([c], width);
    let d = "";
    const top = k * rowHeight;
    const mid = top + rowHeight / 2;
    for (let x = 0; x < width; x++) d += `M${x + 0.5} ${(mid - max[x]! * (rowHeight / 2 - 4)).toFixed(1)}V${(mid - min[x]! * (rowHeight / 2 - 4) + 0.5).toFixed(1)}`;
    const name = channelName(ui, k, audio.channels.length).replace(/[<&]/g, "");
    return `<line x1="0" x2="${width}" y1="${mid}" y2="${mid}" stroke="#cbd5e1"/><path d="${d}" stroke="#4f46e5" fill="none"/><text x="8" y="${top + 20}" font-family="system-ui,sans-serif" font-size="14" fill="#475569">${name}</text>`;
  });
  const h = rowHeight * audio.channels.length;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}"><rect width="100%" height="100%" fill="#ffffff"/>${rows.join("")}</svg>`;
}

async function svgToPng(svg: string, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) throw new ToolError("out_of_memory");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AudioWaveformTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const { file, state, pick } = useAudioFile(slug, input);
  const audio = state.kind === "ready" ? state.audio : null;
  const s = useMemo(() => (audio ? stats(audio) : null), [audio]);
  const errorText = (code: ToolErrorCode) => (code === "output_too_large" ? ui.err_too_long! : code === "corrupt" ? ui.err_decode! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: ui.formats!, pixels: 0 }));
  const base = file ? stem(file) : "audio";

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} compact={!!file} disabled={state.kind === "reading"} onFiles={(f) => void pick(f[0])} />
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
      {state.kind === "idle" && state.error && <ErrorBox text={errorText(state.error)} />}
      {audio && s && (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3" data-testid="wv-stats">
            {[
              [ui.duration!, formatTime(duration(audio), 2)],
              [ui.sampleRate!, `${formatNumber(audio.sampleRate, locale)} Hz`],
              [ui.channels!, String(audio.channels.length)],
              [ui.peak!, `${dbLabel(s.peakDb, locale)} dBFS`],
              [ui.rms!, `${dbLabel(s.rmsDb, locale)} dBFS`],
              [ui.clipped!, formatNumber(s.clipped, locale)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted">{k}</dt>
                <dd className="font-mono font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          {s.clipped > 0 && <p className="text-sm">{ui.clippedNote}</p>}
          {audio.channels.map((c, i) => (
            <figure key={i} className="space-y-1">
              <figcaption className="text-muted flex justify-between text-xs">
                <span>{channelName(ui, i, audio.channels.length)}</span>
                <span>{format(ui.channelLevels!, { peak: dbLabel(s.channels[i]!.peakDb, locale), rms: dbLabel(s.channels[i]!.rmsDb, locale) })}</span>
              </figcaption>
              <Waveform audio={{ sampleRate: audio.sampleRate, channels: [c] }} label={format(ui.waveformOf!, { channel: channelName(ui, i, audio.channels.length) })} />
            </figure>
          ))}
          <div className="text-muted flex justify-between font-mono text-xs" aria-hidden="true">
            <span>0:00.0</span>
            <span>{formatTime(duration(audio) / 2)}</span>
            <span>{formatTime(duration(audio))}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary min-h-10 px-4" onClick={() => void svgToPng(waveformSvg(audio, ui), 1600, 200 * audio.channels.length).then((b) => save(b, sanitizeFileName(`${base}-waveform`, ".png", "waveform")))} data-testid="wv-png">
              <Download size={16} aria-hidden="true" /> {ui.downloadPng}
            </button>
            <button type="button" className="btn btn-secondary min-h-10 px-4" onClick={() => save(new Blob([waveformSvg(audio, ui)], { type: "image/svg+xml" }), sanitizeFileName(`${base}-waveform`, ".svg", "waveform"))} data-testid="wv-svg">
              <Download size={16} aria-hidden="true" /> {ui.downloadSvg}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- T162 Merge audio ---------- */

type Clip = { id: number; file: File; status: "reading" | "ready" | "error"; audio?: Audio; error?: ToolErrorCode };

export function AudioMergeTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const [clips, setClips] = useState<Clip[]>([]);
  const [join, setJoin] = useState<"none" | "gap" | "crossfade">("none");
  const [seconds, setSeconds] = useState("1");
  const [wav, setWav] = useState<WavFormat>("pcm16");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ToolErrorCode | null>(null);
  const { result, set, ref } = useResult();
  const nextId = useRef(1);

  async function add(files: File[]) {
    const room = input.maxFiles - clips.length;
    const added: Clip[] = files.slice(0, Math.max(0, room)).map((file) => ({ id: nextId.current++, file, status: "reading" }));
    if (!added.length) return setError("too_many_files");
    setError(files.length > room ? "too_many_files" : null);
    set(null);
    setClips((c) => [...c, ...added]);
    for (const clip of added) {
      let update: Partial<Clip>;
      try {
        if (clip.file.size === 0) throw new ToolError("empty_file");
        if (clip.file.size > input.maxFileBytes) throw new ToolError("file_too_large");
        const kind = await sniffBlob(clip.file);
        if (!kind || !AUDIO_KINDS.includes(kind as AudioKind)) throw new ToolError("wrong_format");
        const { decodeAudio } = await import("./decode");
        const { audio } = await decodeAudio(clip.file, kind as AudioKind);
        update = { status: "ready", audio };
      } catch (err) {
        update = { status: "error", error: ToolError.from(err).code };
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

  const ready = clips.filter((c) => c.status === "ready");
  const pending = clips.some((c) => c.status === "reading");
  const bad = clips.some((c) => c.status === "error");
  const secs = num(seconds);
  const shortest = ready.length ? Math.min(...ready.map((c) => duration(c.audio!))) : 0;
  const joinOk = join === "none" || (Number.isFinite(secs) && secs > 0 && secs <= 30 && (join === "gap" || secs <= shortest));
  const rate = ready[0]?.audio?.sampleRate ?? 0;
  const ch = Math.max(0, ...ready.map((c) => c.audio!.channels.length));
  const totalFrames = ready.reduce((n, c) => n + Math.round((c.audio!.channels[0]!.length * rate) / c.audio!.sampleRate), 0);
  const tooLong = totalFrames * ch > MAX_SAMPLES;
  const canRun = ready.length >= input.minFiles && !pending && !bad && joinOk && !tooLong && !busy;

  const move = (i: number, d: number) =>
    setClips((c) => {
      const n = [...c];
      [n[i], n[i + d]] = [n[i + d]!, n[i]!];
      set(null);
      return n;
    });
  const remove = (id: number) => {
    set(null);
    setClips((c) => c.filter((x) => x.id !== id));
  };

  async function make() {
    if (!canRun) return;
    setBusy(true);
    setError(null);
    set(null);
    await new Promise((r) => setTimeout(r, 30));
    try {
      const { resample } = await import("./decode");
      const same: Audio[] = [];
      for (const c of ready) same.push(c.audio!.sampleRate === rate ? c.audio! : await resample(c.audio!, rate));
      const out = concat(same, join === "gap" ? secs : 0, join === "crossfade" ? secs : 0);
      set(out, sanitizeFileName(`${stem(ready[0]!.file)}-merged`, ".wav", "merged"), wav, format(ui.mergedInfo!, { n: same.length, length: formatTime(duration(out)) }));
      recordRecent(slug);
    } catch (err) {
      const e = ToolError.from(err);
      setError(e.code === "unknown" ? "out_of_memory" : e.code);
    } finally {
      setBusy(false);
    }
  }

  const errorText = (code: ToolErrorCode) =>
    code === "output_too_large" ? ui.err_too_long! : code === "corrupt" ? ui.err_decode! : code === "out_of_memory" ? ui.err_out_of_memory! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: input.maxFiles, min: input.minFiles, formats: ui.formats!, pixels: 0 });

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple compact={clips.length > 0} disabled={busy} onFiles={(f) => void add(f)} />
      {error && <ErrorBox text={errorText(error)} />}
      {clips.length > 0 && (
        <ol className="space-y-2" data-testid="mg-list">
          {clips.map((c, i) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm" data-testid="mg-item">
              <span className="text-muted w-6 font-mono">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate font-medium">{c.file.name}</span>
              <span className={c.status === "error" ? "text-danger" : "text-muted"}>
                {c.status === "reading" ? ui.reading : c.status === "error" ? errorText(c.error!) : `${formatTime(duration(c.audio!))} · ${formatNumber(c.audio!.sampleRate, locale)} Hz`}
              </span>
              <span className="flex gap-1">
                <button type="button" className="btn btn-secondary size-9 p-0" onClick={() => move(i, -1)} disabled={i === 0 || busy} aria-label={format(ui.moveUp!, { name: c.file.name })}>
                  <ArrowUp size={16} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-secondary size-9 p-0" onClick={() => move(i, 1)} disabled={i === clips.length - 1 || busy} aria-label={format(ui.moveDown!, { name: c.file.name })}>
                  <ArrowDown size={16} aria-hidden="true" />
                </button>
                <button type="button" className="btn btn-secondary size-9 p-0" onClick={() => remove(c.id)} disabled={busy} aria-label={format(ui.remove!, { name: c.file.name })}>
                  <Trash2 size={16} aria-hidden="true" />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      {ready.length > 0 && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Choice
              label={ui.join!}
              value={join}
              onChange={setJoin}
              testId="mg-join"
              options={[
                { value: "none", label: ui.joinNone! },
                { value: "gap", label: ui.joinGap! },
                { value: "crossfade", label: ui.joinCrossfade! },
              ]}
            />
            {join !== "none" && <NumberField label={ui.joinSeconds!} value={seconds} onChange={setSeconds} invalid={!joinOk} testId="mg-seconds" hint={join === "crossfade" ? format(ui.crossfadeHint!, { max: formatTime(shortest) }) : ui.gapHint!} />}
            <Choice label={ui.format!} value={wav} onChange={setWav} testId="au-format" options={WAV_OPTIONS(ui)} />
          </div>
          <p className="text-muted text-sm" data-testid="mg-summary">
            {format(ui.summary!, { n: ready.length, rate: formatNumber(rate, locale), channels: ch === 1 ? ui.mono! : ch === 2 ? ui.stereo! : String(ch) })}
          </p>
          {tooLong && <ErrorBox text={ui.err_too_long!} />}
          <button type="button" className="btn btn-primary min-h-11 px-5" onClick={() => void make()} disabled={!canRun} data-testid="au-make">
            {busy ? <LoaderCircle size={18} aria-hidden="true" className="animate-spin" /> : null}
            {busy ? ui.working : ui.make}
          </button>
        </div>
      )}
      {result && <ResultBlock ui={ui} result={result} headingRef={ref} />}
    </div>
  );
}

/* ---------- T173 Audio spectrum viewer ---------- */

const FFT_SIZES = [1024, 2048, 4096, 8192];
const FLOORS = [-120, -100, -80, -60];
const SPEC_W = 800;
const SPEC_H = 320;

/** A perceptually ordered dark-to-bright colour map (approximates "inferno"). */
const STOPS: [number, number, number][] = [
  [0, 0, 4],
  [40, 11, 84],
  [101, 21, 110],
  [159, 42, 99],
  [212, 72, 66],
  [245, 125, 21],
  [250, 193, 39],
  [252, 255, 164],
];
function colour(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t)) * (STOPS.length - 1);
  const i = Math.min(STOPS.length - 2, Math.floor(x));
  const f = x - i;
  const [a, b] = [STOPS[i]!, STOPS[i + 1]!];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Row → frequency for the chosen scale (row 0 is the top, the highest frequency). */
function rowFrequency(row: number, height: number, nyquist: number, log: boolean) {
  const t = 1 - row / (height - 1);
  return log ? 20 * (nyquist / 20) ** t : t * nyquist;
}

function freqLabel(hz: number, locale: string) {
  return hz >= 1000 ? `${formatNumber(hz / 1000, locale)} kHz` : `${formatNumber(Math.round(hz), locale)} Hz`;
}

export function AudioSpectrumTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as { ui: Ui }).ui;
  const { common, locale } = useI18n();
  const { file, state, pick } = useAudioFile(slug, input);
  const audio = state.kind === "ready" ? state.audio : null;
  const [size, setSize] = useState(2048);
  const [scale, setScale] = useState<"linear" | "log">("log");
  const [floor, setFloor] = useState(-100);
  const [dsp, setDsp] = useState<typeof import("./dsp") | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void import("./dsp").then((m) => setDsp(m));
  }, []);

  const mono = useMemo(() => (audio && dsp ? dsp.mixdown(audio) : null), [audio, dsp]);
  const average = useMemo(() => (mono && dsp ? dsp.averageSpectrum(mono, size) : null), [mono, dsp, size]);
  const columns = useMemo(() => (mono && dsp ? dsp.spectrogram(mono, SPEC_W, size) : null), [mono, dsp, size]);
  const strongest = useMemo(() => (average && audio && dsp ? dsp.dominantFrequency(average, audio.sampleRate) : null), [average, audio, dsp]);
  const nyquist = audio ? audio.sampleRate / 2 : 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !columns || !audio) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(SPEC_W, SPEC_H);
    const bins = size / 2;
    const binHz = nyquist / bins;
    for (let y = 0; y < SPEC_H; y++) {
      const b = Math.min(bins - 1, Math.max(0, Math.round(rowFrequency(y, SPEC_H, nyquist, scale === "log") / binHz)));
      for (let x = 0; x < SPEC_W; x++) {
        const [r, g, bl] = colour((columns[x * bins + b]! - floor) / -floor);
        const o = (y * SPEC_W + x) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = bl;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [columns, audio, size, scale, floor, nyquist]);

  const ticks = useMemo(() => {
    if (!nyquist) return [];
    const candidates = scale === "log" ? [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] : [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(t * nyquist));
    return candidates
      .filter((f) => f <= nyquist && (scale === "linear" || f >= 20))
      .map((f) => ({ f, top: scale === "log" ? 1 - Math.log(f / 20) / Math.log(nyquist / 20) : 1 - f / nyquist }));
  }, [nyquist, scale]);

  const curve = useMemo(() => {
    if (!average) return "";
    const w = 800;
    const h = 160;
    const pts: string[] = [];
    for (let x = 0; x < w; x++) {
      const f = scale === "log" ? 20 * (nyquist / 20) ** (x / (w - 1)) : (x / (w - 1)) * nyquist;
      const b = Math.min(average.length - 1, Math.round((f / nyquist) * average.length));
      const y = Math.min(h, Math.max(0, (average[b]! / floor) * h));
      pts.push(`${x},${y.toFixed(1)}`);
    }
    return pts.join(" ");
  }, [average, nyquist, scale, floor]);

  const errorText = (code: ToolErrorCode) => (code === "output_too_large" ? ui.err_too_long! : code === "corrupt" ? ui.err_decode! : format(common.errors[code], { size: formatBytes(input.maxFileBytes, locale), max: 1, min: 1, formats: ui.formats!, pixels: 0 }));
  const base = file ? stem(file) : "audio";

  return (
    <div className="space-y-5">
      <FileDropzone title={ui.dropTitle!} buttonLabel={ui.addFile!} hint={ui.hint!} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} compact={!!file} disabled={state.kind === "reading"} onFiles={(f) => void pick(f[0])} />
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
      {state.kind === "idle" && state.error && <ErrorBox text={errorText(state.error)} />}
      {audio && columns && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Choice label={ui.fftSize!} value={size} onChange={setSize} testId="sp-size" options={FFT_SIZES.map((v) => ({ value: v, label: format(ui.fftOption!, { n: formatNumber(v, locale), hz: formatNumber(Math.round((audio.sampleRate / v) * 10) / 10, locale) }) }))} />
            <Choice
              label={ui.scale!}
              value={scale}
              onChange={setScale}
              testId="sp-scale"
              options={[
                { value: "log", label: ui.scaleLog! },
                { value: "linear", label: ui.scaleLinear! },
              ]}
            />
            <Choice label={ui.floor!} value={floor} onChange={setFloor} testId="sp-floor" options={FLOORS.map((v) => ({ value: v, label: `${dbLabel(v, locale)} dBFS` }))} />
          </div>
          {strongest && (
            <p className="text-sm" data-testid="sp-strongest">
              {format(ui.strongest!, { frequency: freqLabel(strongest.frequency, locale), level: dbLabel(strongest.db, locale) })}
            </p>
          )}
          <figure className="space-y-1">
            <figcaption className="text-sm font-semibold">{ui.spectrogram}</figcaption>
            <div className="flex gap-2">
              <div className="text-muted relative w-14 shrink-0 font-mono text-[10px]" aria-hidden="true">
                {ticks.map((t) => (
                  <span key={t.f} className="absolute right-0 -translate-y-1/2" style={{ top: `${t.top * 100}%` }}>
                    {freqLabel(t.f, locale)}
                  </span>
                ))}
              </div>
              <canvas
                ref={canvasRef}
                width={SPEC_W}
                height={SPEC_H}
                className="h-auto w-full min-w-0 rounded-lg"
                style={{ aspectRatio: `${SPEC_W} / ${SPEC_H}` }}
                role="img"
                aria-label={format(ui.spectrogramLabel!, { max: freqLabel(nyquist, locale), length: formatTime(duration(audio)) })}
                data-testid="sp-canvas"
              />
            </div>
            <div className="text-muted flex justify-between pl-16 font-mono text-xs" aria-hidden="true">
              <span>0:00.0</span>
              <span>{formatTime(duration(audio) / 2)}</span>
              <span>{formatTime(duration(audio))}</span>
            </div>
          </figure>
          <figure className="space-y-1">
            <figcaption className="text-sm font-semibold">{ui.averageSpectrum}</figcaption>
            <svg viewBox="0 0 800 160" preserveAspectRatio="none" className="bg-surface-2 h-32 w-full rounded-lg" role="img" aria-label={ui.averageLabel}>
              <polyline points={curve} fill="none" stroke="var(--color-accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="text-muted flex justify-between font-mono text-xs" aria-hidden="true">
              <span>{scale === "log" ? "20 Hz" : "0 Hz"}</span>
              <span>{freqLabel(scale === "log" ? Math.sqrt(20 * nyquist) : nyquist / 2, locale)}</span>
              <span>{freqLabel(nyquist, locale)}</span>
            </div>
          </figure>
          <button type="button" className="btn btn-primary min-h-10 px-4" onClick={() => canvasRef.current?.toBlob((b) => b && save(b, sanitizeFileName(`${base}-spectrogram`, ".png", "spectrogram")), "image/png")} data-testid="sp-png">
            <Download size={16} aria-hidden="true" /> {ui.downloadPng}
          </button>
        </div>
      )}
    </div>
  );
}
