/** Typed RPC surface of the re-encoding worker. Failures come back as `error` (a RemuxError code). */
import type { LeftTrack, RemuxCode } from "../remux/worker-api";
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
};
