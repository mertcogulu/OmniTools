"use client";

/** What the video tools share: picking a file, reading its headers, the summary line and the preview player. */
import { CircleAlert, FileVideo } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/layout/I18nProvider";
import { FileDropzone } from "@/components/tool-ui/FileDropzone";
import { takeHandedOffFiles } from "@/lib/artifacts/handoff";
import { format, formatBytes } from "@/lib/i18n/format";
import type { FileInputSpec } from "@/lib/registry/types";
import { blobReader, readVideoInfo, VideoFormatError, type VideoInfo } from "./container";

export type VideoCommon = ReturnType<typeof useI18n>["common"]["video"];

export const CONTAINER_NAMES: Record<VideoInfo["container"], string> = { mp4: "MP4", mov: "MOV", webm: "WebM", mkv: "MKV", avi: "AVI" };
export const stemOf = (file: File) => file.name.replace(/\.[a-z0-9]{2,5}$/i, "") || "video";

/** h:mm:ss.d, m:ss.d or s.d seconds. */
export function clock(seconds: number, decimals = 1): string {
  if (!Number.isFinite(seconds)) return "—";
  const neg = seconds < 0 ? "-" : "";
  const s = Math.abs(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(decimals).padStart(decimals ? 3 + decimals : 2, "0");
  return h ? `${neg}${h}:${String(m).padStart(2, "0")}:${sec}` : `${neg}${m}:${sec}`;
}

/** The first video track's codec, for messages ("H.264 (AVC) High@L4.0"), or "no picture". */
export function videoCodec(info: VideoInfo | null, common: VideoCommon): string {
  return info?.tracks.find((t) => t.kind === "video")?.codec ?? common.noVideoTrack;
}

export type VideoError = "not_video" | "damaged" | "too_large" | "empty" | "wrong_container";

export function useVideoFile(slug: string, input: FileInputSpec) {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [error, setError] = useState<VideoError | null>(null);
  const [reading, setReading] = useState(false);

  const pick = useCallback(
    async (f: File | undefined) => {
      if (!f) return;
      setFile(f);
      setInfo(null);
      setError(null);
      if (f.size === 0) return setError("empty");
      if (f.size > input.maxFileBytes) return setError("too_large");
      setReading(true);
      try {
        const read = await readVideoInfo(blobReader(f), f.size);
        // Tools that rewrite the container accept only some of them.
        if (!input.kinds.includes("any") && !(input.kinds as string[]).includes(read.container)) setError("wrong_container");
        else setInfo(read);
      } catch (err) {
        setError(err instanceof VideoFormatError && err.message === "not a video container" ? "not_video" : "damaged");
      } finally {
        setReading(false);
      }
    },
    [input.maxFileBytes, input.kinds],
  );

  useEffect(() => {
    const [handed] = takeHandedOffFiles(slug);
    if (handed) queueMicrotask(() => void pick(handed));
  }, [slug, pick]);

  return { file, info, error, reading, pick, reset: () => (setFile(null), setInfo(null), setError(null)) };
}

export function VideoPicker({ state, input, disabled, hint, wrongContainer }: { state: ReturnType<typeof useVideoFile>; input: FileInputSpec; disabled?: boolean; hint?: string; wrongContainer?: string }) {
  const { common, locale } = useI18n();
  const v = common.video;
  const { file, info, error, reading } = state;
  const messageFor = (e: VideoError) =>
    e === "not_video" ? v.notVideo : e === "wrong_container" ? (wrongContainer ?? v.notVideo) : e === "damaged" ? v.damaged : e === "empty" ? common.errors.empty_file : format(common.errors.file_too_large, { size: formatBytes(input.maxFileBytes, locale) });
  const video = info?.tracks.find((t) => t.kind === "video");
  return (
    <div className="space-y-3">
      <FileDropzone title={v.dropTitle} buttonLabel={v.addFile} hint={hint ?? v.hint} accept={[...input.extensions, ...input.mimeTypes].join(",")} multiple={false} compact={!!file} disabled={disabled} onFiles={(f) => void state.pick(f[0])} />
      {file && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm" data-testid="video-file">
          <FileVideo size={16} aria-hidden="true" className="text-muted shrink-0" />
          <span className="min-w-0 truncate font-medium">{file.name}</span>
          <span className="text-muted">{formatBytes(file.size, locale)}</span>
          {info && (
            <span className="text-muted" data-testid="video-summary">
              ·{" "}
              {format(v.summary, {
                container: CONTAINER_NAMES[info.container],
                duration: info.duration !== null ? clock(info.duration) : "—",
                size: video?.width ? `${video.width} × ${video.height}` : v.noVideoTrack,
              })}
            </span>
          )}
        </p>
      )}
      {reading && <p className="text-muted text-sm">{v.reading}</p>}
      {error && <ErrorLine text={messageFor(error)} testId="video-error" />}
    </div>
  );
}

export function ErrorLine({ text, testId }: { text: string; testId: string }) {
  return (
    <div role="alert" className="bg-danger-soft text-danger flex items-start gap-2 rounded-xl px-4 py-3 text-sm" data-testid={testId}>
      <CircleAlert size={18} aria-hidden="true" className="mt-0.5 shrink-0" /> <span>{text}</span>
    </div>
  );
}

/** A blob URL for the chosen file, revoked when it changes. */
export function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    queueMicrotask(() => setUrl(u));
    return () => {
      URL.revokeObjectURL(u);
      setUrl(null);
    };
  }, [file]);
  return url;
}

/** Parse "75", "1:15", "1:15.5", "0:01:15" into seconds; null when invalid. */
export function parseClock(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  if (parts.slice(0, -1).some((p) => p.includes("."))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}
