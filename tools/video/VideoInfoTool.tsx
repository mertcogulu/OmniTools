"use client";

/** Video metadata viewer: what a video file says about itself, read from its headers on this device. */
import { AudioLines, Captions, Download, Eye, Film, Layers } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { format, formatBytes } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import { recordRecent } from "@/lib/storage/local-prefs";
import { sanitizeFileName } from "@/lib/validation/files";
import type { ToolUiProps } from "@/tools/types";
import type { VideoInfo, VideoTrack } from "./container";
import { clock, CONTAINER_NAMES, stemOf, useVideoFile, VideoPicker } from "./shared";

type Ui = Messages["tools"]["inspect-video-metadata"]["ui"];
type Plays = "yes" | "no" | "unknown";

/** Ask the browser about a track's exact codec, in either container family it might use. */
function playsHere(t: VideoTrack): Plays {
  if (!t.mime || (t.kind !== "video" && t.kind !== "audio") || typeof document === "undefined") return "unknown";
  const el = document.createElement(t.kind === "video" ? "video" : "audio");
  const families = t.kind === "video" ? ["video/mp4", "video/webm"] : ["audio/mp4", "audio/webm"];
  return families.some((f) => el.canPlayType(`${f}; codecs="${t.mime}"`) !== "") ? "yes" : "no";
}

function Row({ label, value, testId }: { label: string; value: React.ReactNode; testId?: string }) {
  return (
    <div className="grid grid-cols-[minmax(8rem,38%)_1fr] gap-3 border-b border-[var(--color-border)] py-1.5 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

const ICONS = { video: Film, audio: AudioLines, subtitle: Captions, other: Layers } as const;

export function VideoInfoTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["inspect-video-metadata"]).ui;
  const { locale } = useI18n();
  const state = useVideoFile(slug, input);
  const { file, info } = state;
  const [plays, setPlays] = useState<Plays[]>([]);
  const num = (n: number, digits = 3) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(n);

  useEffect(() => {
    if (!info) return;
    recordRecent(slug);
    queueMicrotask(() => setPlays(info.tracks.map(playsHere)));
  }, [info, slug]);

  function downloadReport() {
    if (!file || !info) return;
    const report = { file: { name: file.name, size: file.size }, ...info, created: info.created?.toISOString() };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = sanitizeFileName(`${stemOf(file)}-metadata.json`, ".json", "metadata");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  return (
    <div className="space-y-5">
      <VideoPicker state={state} input={input} />
      {file && info && <Report ui={ui} info={info} size={file.size} plays={plays} num={num} onDownload={downloadReport} />}
    </div>
  );
}

function Report({ ui, info, size, plays, num, onDownload }: { ui: Ui; info: VideoInfo; size: number; plays: Plays[]; num: (n: number, d?: number) => string; onDownload: () => void }) {
  const { locale } = useI18n();
  const reveals: [string, React.ReactNode, string][] = [];
  if (info.location)
    reveals.push([
      ui.location,
      `${num(info.location.lat, 5)}, ${num(info.location.lon, 5)}${info.location.alt !== undefined ? ` · ${format(ui.altitude, { value: num(info.location.alt, 1) })}` : ""}`,
      "reveal-location",
    ]);
  if (info.make || info.model) reveals.push([ui.device, [info.make, info.model].filter(Boolean).join(" "), "reveal-device"]);
  if (info.created) reveals.push([ui.created, new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "medium" }).format(info.created), "reveal-created"]);
  if (info.software?.length) reveals.push([ui.software, info.software.join(" · "), "reveal-software"]);
  if (info.title) reveals.push([ui.title, info.title, "reveal-title"]);
  const duration = info.duration !== null ? (info.durationEstimated ? format(ui.estimated, { value: clock(info.duration) }) : clock(info.duration, 3)) : "—";
  const yesNo = (b?: boolean) => (b ? ui.yes : ui.no);

  return (
    <div className="space-y-5">
      <section className={`card space-y-2 p-4 sm:p-5 ${info.location ? "border-warning" : ""}`} aria-labelledby="vi-reveals" data-testid="video-reveals">
        <h2 id="vi-reveals" className="flex items-center gap-2 font-semibold">
          <Eye size={18} aria-hidden="true" /> {ui.revealsTitle}
        </h2>
        {reveals.length ? (
          <dl>
            {reveals.map(([label, value, testId]) => (
              <Row key={testId} label={label} value={value} testId={testId} />
            ))}
          </dl>
        ) : (
          <p className="text-muted text-sm" data-testid="reveal-none">
            {ui.nothingRevealed}
          </p>
        )}
      </section>

      <section className="card space-y-2 p-4 sm:p-5" aria-labelledby="vi-general">
        <h2 id="vi-general" className="font-semibold">
          {ui.generalTitle}
        </h2>
        <dl>
          <Row label={ui.container} value={`${CONTAINER_NAMES[info.container]}${info.format && info.format.toLowerCase() !== info.container ? ` (${info.format})` : ""}`} testId="info-container" />
          <Row label={ui.duration} value={duration} testId="info-duration" />
          <Row label={ui.fileSize} value={formatBytes(size, locale)} />
          {info.duration ? <Row label={ui.overallBitrate} value={format(ui.kbps, { value: num((size * 8) / info.duration / 1000, 0) })} testId="info-bitrate" /> : null}
          {info.fastStart !== undefined && <Row label={ui.fastStart} value={yesNo(info.fastStart)} testId="info-faststart" />}
          {info.fragmented && <Row label={ui.fragmented} value={ui.yes} />}
        </dl>
      </section>

      <section className="space-y-3" aria-labelledby="vi-tracks">
        <h2 id="vi-tracks" className="font-semibold">
          {ui.tracksTitle}
        </h2>
        {!info.tracks.length && <p className="text-muted text-sm">{ui.noTracks}</p>}
        {info.tracks.map((t, i) => {
          const Icon = ICONS[t.kind];
          const kindName = ui.kinds[t.kind === "other" ? "misc" : t.kind];
          const p = plays[i] ?? "unknown";
          return (
            <div key={i} className="card space-y-1 p-4" data-testid={`track-${t.kind}`}>
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <Icon size={16} aria-hidden="true" /> {kindName} · <span data-testid="track-codec">{t.codec}</span>
              </h3>
              <dl>
                {t.width ? (
                  <Row
                    label={ui.resolution}
                    value={`${t.width} × ${t.height}${t.displayWidth ? ` (${format(ui.displayAs, { size: `${t.displayWidth} × ${t.displayHeight}` })})` : ""}`}
                    testId="track-resolution"
                  />
                ) : null}
                {t.frameRate ? <Row label={ui.frameRate} value={format(t.variableFrameRate ? ui.variable : ui.fps, { value: num(t.frameRate) })} testId="track-fps" /> : null}
                {t.rotation ? <Row label={ui.rotation} value={format(ui.degrees, { value: t.rotation })} testId="track-rotation" /> : null}
                {t.channels ? <Row label={ui.channels} value={num(t.channels)} testId="track-channels" /> : null}
                {t.sampleRate ? <Row label={ui.sampleRate} value={format(ui.hz, { value: num(t.sampleRate) })} testId="track-rate" /> : null}
                {t.bitDepth ? <Row label={ui.bitDepth} value={format(ui.bits, { value: t.bitDepth })} /> : null}
                {t.bitrate ? <Row label={ui.bitrate} value={format(ui.kbps, { value: num(t.bitrate / 1000, 0) })} /> : null}
                {t.duration ? <Row label={ui.trackDuration} value={clock(t.duration, 3)} /> : null}
                {t.frames ? <Row label={ui.frames} value={num(t.frames)} /> : null}
                {t.language ? <Row label={ui.language} value={languageName(t.language, locale)} /> : null}
                {t.name ? <Row label={ui.trackName} value={t.name} /> : null}
                {(t.kind === "video" || t.kind === "audio") && (
                  <Row label={ui.plays} value={p === "yes" ? ui.playsYes : p === "no" ? ui.playsNo : ui.playsUnknown} testId={`track-plays-${t.kind}`} />
                )}
              </dl>
            </div>
          );
        })}
      </section>

      {info.tags.length > 0 && (
        <section className="card space-y-2 p-4 sm:p-5" aria-labelledby="vi-tags">
          <h2 id="vi-tags" className="font-semibold">
            {ui.tagsTitle}
          </h2>
          <dl data-testid="video-tags">
            {info.tags.map((t, i) => (
              <Row key={i} label={t.key} value={t.value} />
            ))}
          </dl>
        </section>
      )}

      <button type="button" className="btn btn-secondary" onClick={onDownload} data-testid="video-report">
        <Download size={18} aria-hidden="true" /> {ui.download}
      </button>
    </div>
  );
}

/** "deu" or "pt-BR" → a name in the page's language when the browser knows it. */
function languageName(code: string, locale: string): string {
  const iso2: Record<string, string> = { eng: "en", deu: "de", ger: "de", fra: "fr", fre: "fr", spa: "es", ita: "it", jpn: "ja", rus: "ru", tur: "tr", zho: "zh", chi: "zh", kor: "ko", por: "pt", ara: "ar", nld: "nl", dut: "nl", pol: "pl", swe: "sv", hin: "hi" };
  try {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(iso2[code] ?? code);
    return name && name !== code ? `${name} (${code})` : code;
  } catch {
    return code;
  }
}
