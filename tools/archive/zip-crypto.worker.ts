/// <reference lib="webworker" />
import { zipSync, type Zippable } from "fflate";
import { ToolError } from "@/lib/validation/errors";
import { serveWorker } from "@/lib/workers/serve";
import { createEncryptedZip, decryptEntry, encryptionOf } from "./zip-crypto";
import type { CryptoEntry, ZipCryptoWorkerMethods } from "./zip-crypto-api";
import { listZip, type ZipEntry } from "./zip-reader";

type P<M extends keyof ZipCryptoWorkerMethods> = ZipCryptoWorkerMethods[M]["payload"];

let archive: { data: Uint8Array; entries: ZipEntry[] } | null = null;

serveWorker({
  create: async (payload: P<"create">, { progress }) => {
    const inputs = [];
    for (const f of payload.inputs) inputs.push({ data: new Uint8Array(await f.file.arrayBuffer()), path: f.path, lastModified: f.lastModified });
    const zip = await createEncryptedZip(inputs, payload.password, { encryption: payload.encryption, level: payload.level }, progress);
    return { result: new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }) };
  },
  open: async (payload: P<"open">) => {
    archive = null;
    const data = new Uint8Array(await payload.file.arrayBuffer());
    const { entries } = listZip(data, { maxEntries: payload.maxEntries });
    archive = { data, entries };
    const result: CryptoEntry[] = entries.map((e) => {
      const kind = e.dir ? { kind: "none" as const } : encryptionOf(data, e);
      const method = kind.kind === "aes" ? kind.method : e.method;
      return {
        index: e.index,
        path: e.path,
        dir: e.dir,
        size: e.size,
        compressedSize: e.compressedSize,
        encryption: kind.kind,
        bits: kind.kind === "aes" ? { 1: 128, 2: 192, 3: 256 }[kind.strength] : undefined,
        unsupported: !e.dir && method !== 0 && method !== 8,
      };
    });
    return { result };
  },
  extract: async (payload: P<"extract">, { progress }) => {
    const entry = archive?.entries[payload.index];
    if (!archive || !entry) throw new ToolError("unknown", { detail: "no open archive" });
    const r = await decryptEntry(archive.data, entry, payload.password, (d) => progress(d, entry.compressedSize));
    return { result: r.ok ? { ok: true as const, blob: new Blob([r.data as Uint8Array<ArrayBuffer>]) } : r };
  },
  extractAll: async (payload: P<"extractAll">, { progress }) => {
    if (!archive) throw new ToolError("unknown", { detail: "no open archive" });
    const files = archive.entries.filter((e) => !e.dir && e.path);
    const total = files.reduce((n, e) => n + e.size, 0);
    const out: Zippable = {};
    let done = 0;
    for (const e of files) {
      const r = await decryptEntry(archive.data, e, payload.password);
      if (!r.ok) return { result: { ok: false as const, reason: r.reason, path: e.path } };
      out[e.path] = [r.data, { level: 0, mtime: e.modified ?? undefined }];
      done += e.size;
      progress(done, total);
    }
    return { result: { ok: true as const, files: files.length, blob: new Blob([zipSync(out) as Uint8Array<ArrayBuffer>], { type: "application/zip" }) } };
  },
});
