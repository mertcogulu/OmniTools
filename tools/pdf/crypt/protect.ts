/**
 * Password-protect PDF (unit-tested; pdf-lib 1.17.1 for the file structure,
 * our own Standard security handler for the cryptography).
 *
 * Always AES-256 (security handler revision 6, PDF 2.0 and Acrobat X+), the
 * strongest method the format has; RC4 and AES-128 are not offered. Every
 * string and stream is encrypted with a random IV; the file is written with a
 * classic cross-reference table so no object stream needs separate handling.
 *
 * Permissions follow Table 22. They are honoured by PDF readers, not enforced
 * by the cryptography: anyone who can open the file can technically read it.
 * The page says so.
 */
import { PDFArray, PDFDict, PDFName, PDFRawStream, PDFStream, type PDFObject } from "pdf-lib";
import { ToolError } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";
import { randomBytes } from "./primitives";
import { encryptAes256, hexString, isSignatureContents, mapStrings, newAes256Security, toHex } from "./security";

export interface Permissions {
  print: boolean;
  copy: boolean;
  /** Editing pages, comments and form fields. */
  edit: boolean;
}

export interface ProtectOptions {
  userPassword: string;
  /** Needed when any permission is withheld; must differ from the open password. */
  ownerPassword?: string;
  permissions: Permissions;
}

export const ALL_PERMISSIONS: Permissions = { print: true, copy: true, edit: true };

/** The /P value: reserved bits set, accessibility (bit 10) always granted. */
export function permissionValue(p: Permissions): number {
  let v = 0xfffff0c0 | (1 << 9);
  if (p.print) v |= (1 << 2) | (1 << 11);
  if (p.edit) v |= (1 << 3) | (1 << 5) | (1 << 8) | (1 << 10);
  if (p.copy) v |= 1 << 4;
  return v | 0;
}

export async function protectPdf(bytes: Uint8Array, o: ProtectOptions): Promise<Uint8Array> {
  if (!o.userPassword) throw new ToolError("unknown", { detail: "empty open password" });
  const restricted = !o.permissions.print || !o.permissions.copy || !o.permissions.edit;
  if (restricted && (!o.ownerPassword || o.ownerPassword === o.userPassword)) throw new ToolError("unknown", { detail: "permissions password missing or equal to the open password" });
  const doc = await loadPdf(bytes);
  const ctx = doc.context;
  // Without restrictions nobody needs the permissions password, so it is random.
  const owner = restricted ? o.ownerPassword! : toHex(randomBytes(32));
  const p = permissionValue(o.permissions);
  const sec = await newAes256Security(o.userPassword, owner, p);
  const enc = (b: Uint8Array) => encryptAes256(sec.key, b);

  // A file identifier stored as an object of its own must stay unencrypted.
  const idRef = ctx.trailerInfo.ID;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (ref === idRef) continue;
    if (obj instanceof PDFStream) {
      await mapStrings(obj.dict, enc, isSignatureContents);
      ctx.assign(ref, PDFRawStream.of(obj.dict, await enc(obj.getContents())));
    } else ctx.assign(ref, await mapStrings(obj as PDFObject, enc, isSignatureContents));
  }

  const encrypt = ctx.obj({
    Filter: "Standard",
    V: 5,
    R: 6,
    Length: 256,
    CF: { StdCF: { AuthEvent: "DocOpen", CFM: "AESV3", Length: 32 } },
    StmF: "StdCF",
    StrF: "StdCF",
    P: p,
    EncryptMetadata: true,
  }) as PDFDict;
  encrypt.set(PDFName.of("O"), hexString(sec.o));
  encrypt.set(PDFName.of("U"), hexString(sec.u));
  encrypt.set(PDFName.of("OE"), hexString(sec.oe));
  encrypt.set(PDFName.of("UE"), hexString(sec.ue));
  encrypt.set(PDFName.of("Perms"), hexString(sec.perms));
  ctx.trailerInfo.Encrypt = ctx.register(encrypt);
  // The file identifier is required with encryption and is never encrypted.
  const id = ctx.lookup(ctx.trailerInfo.ID as PDFObject | undefined);
  if (!(id instanceof PDFArray) || id.size() < 2) {
    const fresh = hexString(randomBytes(16));
    ctx.trailerInfo.ID = ctx.obj([fresh, fresh]);
  }
  return doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}
