import { ToolError } from "@/lib/validation/errors";
import type { WorkerRequest, WorkerResponse } from "./protocol";

export interface CallOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  transfer?: Transferable[];
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: ToolError) => void;
  onProgress?: (done: number, total: number) => void;
}

/**
 * Promise-based client for a tool worker.
 *
 * Cancellation is real: aborting terminates the worker thread immediately
 * (freeing its memory) and a fresh worker is created lazily for the next call.
 * The factory must contain the literal `new Worker(new URL(...), ...)` so the
 * bundler can find and bundle the worker entry.
 */
export class WorkerClient<TMethods extends Record<string, { payload: unknown; result: unknown }>> {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  constructor(private readonly factory: () => Worker) {}

  static isSupported(): boolean {
    return typeof Worker !== "undefined";
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.factory();
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => this.handleMessage(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.failAll(new ToolError("unknown", { detail: event.message || "worker error" }));
      this.reset();
    };
    worker.onmessageerror = () => this.failAll(new ToolError("unknown", { detail: "message deserialization failed" }));
    this.worker = worker;
    return worker;
  }

  private handleMessage(msg: WorkerResponse): void {
    const pending = this.pending.get(msg.id);
    if (!pending) return;
    if (msg.type === "progress") {
      pending.onProgress?.(msg.done, msg.total);
      return;
    }
    this.pending.delete(msg.id);
    if (msg.type === "result") pending.resolve(msg.result);
    else pending.reject(ToolError.from(msg.error));
  }

  private failAll(error: ToolError): void {
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }

  private reset(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  call<M extends keyof TMethods & string>(
    method: M,
    payload: TMethods[M]["payload"],
    options: CallOptions = {},
  ): Promise<TMethods[M]["result"]> {
    const { signal, onProgress, transfer = [] } = options;
    if (signal?.aborted) return Promise.reject(new ToolError("aborted"));

    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = this.ensureWorker();
      } catch (err) {
        reject(new ToolError("worker_unavailable", { detail: String(err) }));
        return;
      }
      const id = this.nextId++;
      const onAbort = () => {
        // Terminating is the only way to stop a busy worker mid-computation.
        this.failAll(new ToolError("aborted"));
        this.reset();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, {
        resolve: (v) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(v as TMethods[M]["result"]);
        },
        reject: (e) => {
          signal?.removeEventListener("abort", onAbort);
          reject(e);
        },
        onProgress,
      });
      const request: WorkerRequest<M, TMethods[M]["payload"]> = { id, method, payload };
      worker.postMessage(request, transfer);
    });
  }

  /** Start the worker ahead of time so its code is downloaded and ready. */
  warm(): void {
    try {
      this.ensureWorker();
    } catch {
      // Reported on first real call as worker_unavailable.
    }
  }

  dispose(): void {
    this.failAll(new ToolError("aborted"));
    this.reset();
  }
}
