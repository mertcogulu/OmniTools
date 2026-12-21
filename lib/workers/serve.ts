/// <reference lib="webworker" />
import { ToolError } from "@/lib/validation/errors";
import type { WorkerRequest, WorkerResponse } from "./protocol";

type Handler = (
  payload: never,
  ctx: { progress: (done: number, total: number) => void },
) => Promise<{ result: unknown; transfer?: Transferable[] }>;

/**
 * Worker-side counterpart of WorkerClient: dispatches requests to handlers and
 * converts every thrown value into a serializable ToolError.
 */
export function serveWorker(handlers: Record<string, Handler>): void {
  const scope = self as unknown as DedicatedWorkerGlobalScope;
  scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
    const { id, method, payload } = event.data;
    const post = (msg: WorkerResponse, transfer: Transferable[] = []) => scope.postMessage(msg, transfer);
    const handler = handlers[method];
    if (!handler) {
      post({ id, type: "error", error: { code: "unknown", detail: `unknown method ${method}` } });
      return;
    }
    try {
      const { result, transfer } = await handler(payload as never, {
        progress: (done, total) => post({ id, type: "progress", done, total }),
      });
      post({ id, type: "result", result }, transfer);
    } catch (err) {
      post({ id, type: "error", error: ToolError.from(err).toJSON() });
    }
  };
}
