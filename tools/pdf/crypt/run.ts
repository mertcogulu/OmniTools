/** Runs the PDF password tools; shared by the worker and the main-thread fallback. */
import { protectPdf } from "./protect";
import { unlockPdf } from "./unlock";
import type { CryptWorkerMethods, UnlockOutcome } from "./worker-api";

type M = CryptWorkerMethods;
const toBuffer = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export async function protect(p: M["protect"]["payload"]): Promise<M["protect"]["result"]> {
  return { buffer: toBuffer(await protectPdf(new Uint8Array(p.buffer), p.options)) };
}

export async function unlock(p: M["unlock"]["payload"]): Promise<UnlockOutcome> {
  const r = await unlockPdf(new Uint8Array(p.buffer), p.password);
  return r.kind === "unlocked" ? { kind: "unlocked", buffer: toBuffer(r.bytes), method: r.method, owner: r.owner, pages: r.pages } : r;
}
