/**
 * Frames from a video through the browser's own decoder: a muted <video>
 * element on a blob URL (allowed by `media-src blob:`), sought to each time
 * and drawn onto a canvas. Nothing is uploaded and no codec is shipped, so
 * only formats this browser plays can be read; the caller says which codec
 * it found when that fails. Browser-only.
 */

export class VideoDecodeError extends Error {}

export interface OpenedVideo {
  video: HTMLVideoElement;
  url: string;
  /** Seconds; from the element, or from the file's header when the element doesn't know (live WebM). */
  duration: number;
  /** Shown size (after rotation). */
  width: number;
  height: number;
  close(): void;
}

function once(target: EventTarget, ok: string, fail: string[], ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new VideoDecodeError("timed out")), ms);
    const onOk = () => finish();
    const onFail = () => finish(new VideoDecodeError("can't decode"));
    function finish(err?: Error) {
      clearTimeout(timer);
      target.removeEventListener(ok, onOk);
      for (const f of fail) target.removeEventListener(f, onFail);
      if (err) reject(err);
      else resolve();
    }
    target.addEventListener(ok, onOk);
    for (const f of fail) target.addEventListener(f, onFail);
  });
}

export async function openVideo(file: Blob, knownDuration?: number | null): Promise<OpenedVideo> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  const close = () => {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  };
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const loaded = once(video, "loadeddata", ["error"], 20_000);
  video.src = url;
  try {
    await loaded;
    if (!video.videoWidth || !video.videoHeight) throw new VideoDecodeError("no picture");
    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) duration = knownDuration ?? 0;
    if (!(duration > 0)) throw new VideoDecodeError("unknown length");
    return { video, url, duration, width: video.videoWidth, height: video.videoHeight, close };
  } catch (err) {
    close();
    throw err instanceof VideoDecodeError ? err : new VideoDecodeError(String(err));
  }
}

/** Seek to `t` seconds (clamped just inside the video) and wait until that frame can be drawn. */
export async function seek(v: OpenedVideo, t: number): Promise<void> {
  const target = Math.max(0, Math.min(t, v.duration - 0.001));
  const el = v.video;
  if (Math.abs(el.currentTime - target) < 1e-6 && el.readyState >= 2) return;
  const done = once(el, "seeked", ["error"], 15_000);
  el.currentTime = target;
  await done;
  // Some browsers fire "seeked" a moment before the frame is ready to paint.
  const rvfc = (el as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }).requestVideoFrameCallback;
  if (el.readyState < 2 && rvfc) await new Promise<void>((resolve) => rvfc.call(el, () => resolve()));
}

/** The current frame scaled to `width` × `height` (the shown size by default). */
export function drawFrame(v: OpenedVideo, width = v.width, height = v.height): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!ctx) throw new VideoDecodeError("no canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(v.video, 0, 0, width, height);
  return canvas;
}

export const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new VideoDecodeError("encode failed"))), type, quality));

/** Times for "one frame every `step` seconds", starting at 0. */
export function everyTimes(duration: number, step: number, max: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < duration - 1e-6 && out.length < max; t += step) out.push(Math.round(t * 1000) / 1000);
  return out;
}

/** Times for `count` frames spread evenly, each in the middle of its share of the video. */
export function evenTimes(duration: number, count: number): number[] {
  return Array.from({ length: count }, (_, k) => Math.round(((k + 0.5) * duration * 1000) / count) / 1000);
}

/** Scale (width, height) down so the width is at most `maxWidth`, keeping the aspect ratio. */
export function fitWidth(width: number, height: number, maxWidth: number): { width: number; height: number } {
  if (width <= maxWidth) return { width, height };
  const w = Math.max(2, Math.round(maxWidth));
  return { width: w, height: Math.max(2, Math.round((height * w) / width)) };
}
