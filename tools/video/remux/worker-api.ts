/** Typed RPC surface of the remux worker. Failures come back as `error` (a RemuxError code). */
import type { TrackKind } from "./iso-demux";

export type RemuxCode = "not_supported" | "damaged" | "too_big" | "no_audio" | "no_video" | "codec" | "empty_range";
type Failure = { error?: RemuxCode; detail?: string };
export type LeftTrack = { kind: TrackKind; codec: string; reason: "codec" | "data" };

export type RemuxMethods = {
  plan: { payload: { file: File; start: number; end: number }; result: Failure & { start?: number; end?: number; keyframes?: number[] } };
  mute: { payload: { file: File; keepTags: boolean }; result: Failure & { blob?: Blob; removed?: string[] } };
  trim: { payload: { file: File; start: number; end: number; keepTags: boolean }; result: Failure & { blob?: Blob; start?: number; end?: number } };
  convert: { payload: { file: File; target: "mp4" | "mov" | "mkv"; keepTags: boolean }; result: Failure & { blob?: Blob; left?: LeftTrack[]; rotation?: number } };
  rotate: { payload: { file: File; deg: number }; result: Failure & { blob?: Blob; from?: number; to?: number } };
};
