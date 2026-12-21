import type { SerializedToolError } from "@/lib/validation/errors";

/**
 * Generic request/response protocol between a tool page and its Web Worker.
 * Each request carries an id; the worker replies with zero or more `progress`
 * messages and exactly one `result` or `error`.
 */
export interface WorkerRequest<TMethod extends string = string, TPayload = unknown> {
  id: number;
  method: TMethod;
  payload: TPayload;
}

export type WorkerResponse<TResult = unknown> =
  | { id: number; type: "progress"; done: number; total: number }
  | { id: number; type: "result"; result: TResult }
  | { id: number; type: "error"; error: SerializedToolError };
