/**
 * Unlock PDF with a known password (unit-tested; pdf-lib 1.17.1 for the file
 * structure, our own Standard security handler for the cryptography).
 *
 * pdf-lib cannot decrypt, and it tries to read compressed object streams
 * while they are still encrypted (they fail and are kept as unreadable
 * objects). So the file is read once with encryption ignored, every string
 * and stream of the directly stored objects is decrypted, and each object
 * stream is found in the raw bytes, decrypted and unpacked, with later
 * definitions of an object winning as in an incremental update. The result is
 * saved without the Encrypt dictionary.
 *
 * Permissions: the owner (permissions) password always unlocks. The open
 * password unlocks only when the file grants every permission; a file that
 * restricts printing, copying or editing needs its permissions password, so
 * the author's restrictions are never removed without it.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFObjectParser, PDFObjectStreamParser, PDFRawStream, PDFRef, type PDFObject } from "pdf-lib";
import { ToolError } from "@/lib/validation/errors";
import { findPdfHeaderOffset } from "@/lib/validation/signatures";
import { allPermissionsGranted, authenticate, decryptBytes, isSignatureContents, mapStrings, readSecurity, stringBytes, type SecurityInfo } from "./security";

export type UnlockResult =
  | { kind: "unlocked"; bytes: Uint8Array; method: string; owner: boolean; pages: number }
  | { kind: "not_encrypted" }
  | { kind: "wrong_password" }
  /** The password opens the file, but its restrictions need the permissions password. */
  | { kind: "needs_owner" }
  | { kind: "unsupported" };

const LOAD = { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false } as const;

export function describeMethod(s: SecurityInfo): string {
  const m = s.stream === "none" ? s.string : s.stream;
  if (m === "aesv3") return "AES-256";
  if (m === "aesv2") return "AES-128";
  return `RC4 ${s.length * 8}-bit`;
}

const latin1 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
};

/** A stream with a Crypt filter of its own (Identity) is stored as it is. */
function ownCryptFilter(dict: PDFDict): boolean {
  const f = dict.lookup(PDFName.of("Filter"));
  return f === PDFName.of("Crypt") || (f instanceof PDFArray && f.asArray().some((x) => x === PDFName.of("Crypt")));
}

export async function unlockPdf(bytes: Uint8Array, password: string): Promise<UnlockResult> {
  if (bytes.byteLength === 0) throw new ToolError("empty_file");
  if (findPdfHeaderOffset(bytes) < 0) throw new ToolError("not_pdf");
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, LOAD);
  } catch (err) {
    if (err instanceof RangeError) throw ToolError.from(err);
    throw new ToolError("corrupt", { detail: String(err) });
  }
  const ctx = doc.context;
  const encRef = ctx.trailerInfo.Encrypt;
  const enc = encRef ? ctx.lookup(encRef as PDFObject) : undefined;
  if (!(enc instanceof PDFDict)) return { kind: "not_encrypted" };
  const ids = ctx.lookup(ctx.trailerInfo.ID as PDFObject | undefined);
  const id0 = ids instanceof PDFArray && ids.size() ? stringBytes(ids.get(0)) : new Uint8Array();
  const sec = readSecurity(enc, id0);
  if (!sec) return { kind: "unsupported" };

  const auth = await authenticate(sec, password);
  if (!auth) {
    // A file that opens without a password but whose restrictions need the permissions password.
    if (password && (await authenticate(sec, "")) && !allPermissionsGranted(sec)) return { kind: "needs_owner" };
    return { kind: "wrong_password" };
  }
  if (!auth.owner && !allPermissionsGranted(sec)) return { kind: "needs_owner" };
  const { key } = auth;

  const isMetadata = (d: PDFDict) => d.lookup(PDFName.of("Type")) === PDFName.of("Metadata");
  const decryptObject = async (obj: PDFObject, ref: PDFRef): Promise<PDFObject> => {
    const strings = (b: Uint8Array) => decryptBytes(sec, key, sec.string, ref.objectNumber, ref.generationNumber, b);
    if (obj instanceof PDFRawStream) {
      await mapStrings(obj.dict, strings, isSignatureContents);
      if (ownCryptFilter(obj.dict) || (!sec.encryptMetadata && isMetadata(obj.dict))) return obj;
      const plain = await decryptBytes(sec, key, sec.stream, ref.objectNumber, ref.generationNumber, obj.getContents());
      return PDFRawStream.of(obj.dict, plain);
    }
    return mapStrings(obj, strings, isSignatureContents);
  };

  // 1. Objects stored directly in the file.
  const encryptRef = encRef instanceof PDFRef ? encRef : undefined;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (ref === encryptRef) continue;
    if (obj instanceof PDFInvalidObject) continue;
    ctx.assign(ref, await decryptObject(obj, ref));
  }
  const direct = new Map(ctx.enumerateIndirectObjects());

  // 2. Object streams, found in the raw bytes in file order.
  const text = latin1(bytes);
  const lastDirect = new Map<string, number>();
  const streams: { ref: PDFRef; at: number; body: number }[] = [];
  for (const m of text.matchAll(/(\d+)\s+(\d+)\s+obj\b/g)) {
    const at = m.index;
    const ref = PDFRef.of(Number(m[1]), Number(m[2]));
    const head = text.slice(at, at + 2048);
    const streamAt = head.indexOf("stream");
    if (/\/Type\s*\/ObjStm\b/.test(streamAt < 0 ? head : head.slice(0, streamAt))) streams.push({ ref, at, body: at + m[0].length });
    else lastDirect.set(ref.tag, at);
  }
  for (const { ref, at, body } of streams) {
    let raw: PDFObject;
    try {
      raw = PDFObjectParser.forBytes(bytes.subarray(body), ctx).parseObject();
    } catch {
      continue;
    }
    if (!(raw instanceof PDFRawStream) || raw.dict.lookup(PDFName.of("Type")) !== PDFName.of("ObjStm")) continue;
    const plain = PDFRawStream.of(raw.dict, ownCryptFilter(raw.dict) ? raw.getContents() : await decryptBytes(sec, key, sec.stream, ref.objectNumber, ref.generationNumber, raw.getContents()));
    let members: PDFRef[];
    try {
      const decoded = latin1(decodePDFRawStream(plain).decode());
      const first = Number(String(plain.dict.lookup(PDFName.of("First"))));
      const nums = decoded.slice(0, first).trim().split(/\s+/).map(Number);
      members = [];
      for (let i = 0; i + 1 < nums.length; i += 2) members.push(PDFRef.of(nums[i], 0));
      await PDFObjectStreamParser.forStream(plain).parseIntoContext();
    } catch {
      continue;
    }
    ctx.delete(ref);
    // An object defined again later in the file keeps that later definition.
    for (const m of members) {
      const later = direct.get(m);
      if (later && !(later instanceof PDFInvalidObject) && (lastDirect.get(m.tag) ?? -1) > at) ctx.assign(m, later);
    }
  }

  // 3. Anything still unreadable, and the encryption itself, goes.
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) if (obj instanceof PDFInvalidObject) ctx.delete(ref);
  if (encryptRef) ctx.delete(encryptRef);
  ctx.trailerInfo.Encrypt = undefined;

  let pages: number;
  try {
    const clean = await PDFDocument.load(await doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }), { updateMetadata: false });
    pages = clean.getPageCount();
    if (!pages) throw new Error("no pages");
    const out = await clean.save({ addDefaultPage: false, updateFieldAppearances: false });
    return { kind: "unlocked", bytes: out, method: describeMethod(sec), owner: auth.owner, pages };
  } catch (err) {
    throw new ToolError("corrupt", { detail: String(err) });
  }
}
