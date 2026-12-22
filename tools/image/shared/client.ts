/**
 * Runs image jobs in the image worker when the browser can draw there
 * (OffscreenCanvas), otherwise on the main thread with the same code.
 * Cancelling terminates the worker.
 */
import { WorkerClient } from "@/lib/workers/client";
import type { Size } from "./geometry";
import type { ImageJob, ImageResult } from "./process";
import type { ImageWorkerMethods } from "./worker-api";

export class ImageProcessor {
  private client: WorkerClient<ImageWorkerMethods> | null = null;
  private useWorker: Promise<boolean>;

  constructor() {
    if (WorkerClient.isSupported()) {
      this.client = new WorkerClient<ImageWorkerMethods>(
        () => new Worker(new URL("./image.worker.ts", import.meta.url), { type: "module", name: "image" }),
      );
      this.useWorker = this.client.call("supported", {}).catch(() => false);
    } else {
      this.useWorker = Promise.resolve(false);
    }
  }

  async probe(file: Blob, signal?: AbortSignal): Promise<Size> {
    const buffer = await file.arrayBuffer();
    if (this.client && (await this.useWorker)) return this.client.call("probe", { buffer, mime: file.type }, { signal, transfer: [buffer] });
    return (await import("./process")).probeImage(buffer, file.type);
  }

  async process(job: ImageJob, signal?: AbortSignal): Promise<ImageResult> {
    if (this.client && (await this.useWorker)) return this.client.call("process", job, { signal, transfer: [job.buffer] });
    return (await import("./process")).processImage(job);
  }

  dispose(): void {
    this.client?.dispose();
  }
}
