/** Typed RPC surface of the re-encoding worker. Failures come back as `error` (a RemuxError code). */
import type { LeftTrack, RemuxCode } from "../remux/worker-api";
import type { AviResult } from "../avi/convert";
import type { TranscodeOptions, TranscodeResult } from "./engine";
import type { MergeOptions, MergeResult } from "./merge";

export type TranscodeMethods = {
  transcode: {
    payload: { file: File; options: TranscodeOptions };
    result: { error?: RemuxCode; detail?: string } & Partial<Omit<TranscodeResult, "left">> & { left?: LeftTrack[] };
  };
  merge: {
    payload: { files: File[]; options: MergeOptions };
    result: { error?: RemuxCode; detail?: string } & Partial<Omit<MergeResult, "left">> & { left?: LeftTrack[] };
  };
  /** AVI to MP4, or MP4 to AVI (with `pcm`, the sound as PCM). */
  avi: {
    payload: { file: File; direction: "avi-to-mp4" | "mp4-to-avi"; pcm: boolean };
    result: { error?: RemuxCode; detail?: string } & Partial<Omit<AviResult, "left">> & { left?: LeftTrack[] };
  };
};
