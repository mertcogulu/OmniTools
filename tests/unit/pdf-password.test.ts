import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { PDFDocument, PDFStream, StandardFonts, type PDFRef } from "pdf-lib";
import { aesCbcDecrypt, aesCbcEncrypt, md5, rc4 } from "@/tools/pdf/crypt/primitives";
import { ALL_PERMISSIONS, permissionValue, protectPdf } from "@/tools/pdf/crypt/protect";
import { encryptAes256, newAes256Security } from "@/tools/pdf/crypt/security";
import { unlockPdf } from "@/tools/pdf/crypt/unlock";
import { readPdfWithPdfJs } from "../helpers/pdfjs";

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const latin1 = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));

async function labelled(labels: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const l of labels) doc.addPage([300, 200]).drawText(l, { x: 20, y: 100, size: 24, font });
  doc.setTitle("Secret title");
  return doc.save({ useObjectStreams: false });
}

/**
 * An AES-256 file whose ordinary objects sit in an encrypted object stream with
 * a cross-reference stream, the way Acrobat writes them. pdf-lib can't write
 * this, so it is put together here; PDF.js opening it proves the layout.
 */
async function encryptedWithObjectStreams(password: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await labelled(["OS-1", "OS-2"]));
  const ctx = doc.context;
  const sec = await newAes256Security(password, "owner-pw", permissionValue(ALL_PERMISSIONS));
  const objects = ctx.enumerateIndirectObjects().sort(([a], [b]) => a.objectNumber - b.objectNumber);
  const packed = objects.filter(([, o]) => !(o instanceof PDFStream));
  let n = ctx.largestObjectNumber;
  const objStm = ++n;
  const encNum = ++n;
  const xrefNum = ++n;
  let head = "";
  let body = "";
  for (const [ref, o] of packed) {
    head += `${ref.objectNumber} ${body.length} `;
    body += `${o.toString()}\n`;
  }
  const chunks: Uint8Array[] = [latin1("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  let size = chunks[0].length;
  const offsets = new Map<number, number>();
  const put = (num: number, dict: string, data?: Uint8Array) => {
    offsets.set(num, size);
    const parts = data ? [latin1(`${num} 0 obj\n${dict}\nstream\n`), data, latin1("\nendstream\nendobj\n")] : [latin1(`${num} 0 obj\n${dict}\nendobj\n`)];
    for (const p of parts) {
      chunks.push(p);
      size += p.length;
    }
  };
  for (const [ref, o] of objects) {
    if (!(o instanceof PDFStream)) continue;
    const data = await encryptAes256(sec.key, o.getContents());
    const filter = o.dict.get(ctx.obj("Filter") as never);
    put(ref.objectNumber, `<< ${filter ? `/Filter ${filter.toString()} ` : ""}/Length ${data.length} >>`, data);
  }
  const packedData = await encryptAes256(sec.key, zlibSync(latin1(head + body)));
  put(objStm, `<< /Type /ObjStm /N ${packed.length} /First ${head.length} /Filter /FlateDecode /Length ${packedData.length} >>`, packedData);
  put(encNum, `<< /Filter /Standard /V 5 /R 6 /Length 256 /CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF /P ${permissionValue(ALL_PERMISSIONS)} /O <${hex(sec.o)}> /U <${hex(sec.u)}> /OE <${hex(sec.oe)}> /UE <${hex(sec.ue)}> /Perms <${hex(sec.perms)}> >>`);
  // Cross-reference stream: W [1 4 2].
  const rows = new Uint8Array((xrefNum + 1) * 7);
  const row = (i: number, type: number, a: number, b: number) => {
    rows[i * 7] = type;
    new DataView(rows.buffer).setUint32(i * 7 + 1, a);
    new DataView(rows.buffer).setUint16(i * 7 + 5, b);
  };
  row(0, 0, 0, 65535);
  packed.forEach(([ref], i) => row(ref.objectNumber, 2, objStm, i));
  for (const [num, at] of offsets) row(num, 1, at, 0);
  const xrefAt = size;
  row(xrefNum, 1, xrefAt, 0);
  const root = (ctx.trailerInfo.Root as PDFRef).toString();
  const info = (ctx.trailerInfo.Info as PDFRef).toString();
  put(xrefNum, `<< /Type /XRef /Size ${xrefNum + 1} /W [1 4 2] /Root ${root} /Info ${info} /Encrypt ${encNum} 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>] /Length ${rows.length} >>`, rows);
  chunks.push(latin1(`startxref\n${xrefAt}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(chunks));
}

describe("crypto primitives", () => {
  it("MD5 matches Node's implementation and the RFC 1321 vectors", () => {
    expect(hex(md5(new Uint8Array()))).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(hex(md5(latin1("abc")))).toBe("900150983cd24fb0d6963f7d28e17f72");
    for (const len of [55, 56, 63, 64, 65, 1000]) {
      const data = new Uint8Array(len).map((_, i) => (i * 31 + 7) & 255);
      expect(hex(md5(data))).toBe(createHash("md5").update(data).digest("hex"));
    }
  });

  it("RC4 matches the classic test vector, and AES round-trips with and without padding", async () => {
    expect(hex(rc4(latin1("Key"), latin1("Plaintext")))).toBe("bbf316e8d940af0ad3");
    const key = new Uint8Array(32).fill(7);
    const iv = new Uint8Array(16).fill(9);
    const data = latin1("exactly thirty-two bytes long!!!");
    const padded = await aesCbcEncrypt(key, iv, data, true);
    expect(padded.length).toBe(48);
    expect(Buffer.from(await aesCbcDecrypt(key, iv, padded, true)).toString("latin1")).toBe("exactly thirty-two bytes long!!!");
    const bare = await aesCbcEncrypt(key, iv, data, false);
    expect(hex(bare)).toBe(hex(padded.subarray(0, 32)));
    expect(hex(await aesCbcDecrypt(key, iv, bare, false))).toBe(hex(data));
  });
});

describe("unlockPdf", () => {
  it("opens files encrypted by macOS with RC4 and with AES-128", async () => {
    // RC4 40-bit, every permission granted: the open password is enough.
    let r = await unlockPdf(fixture("apple-rc4-40.pdf"), "open123");
    expect(r).toMatchObject({ kind: "unlocked", method: "RC4 40-bit", owner: false, pages: 2 });
    if (r.kind !== "unlocked") throw new Error();
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["A-1", "A-2"]);
    expect(Buffer.from(r.bytes).toString("latin1")).not.toContain("/Encrypt");
    expect(await unlockPdf(fixture("apple-rc4-40.pdf"), "wrong")).toEqual({ kind: "wrong_password" });

    // AES-128 with copying and editing restricted: only the permissions password removes it.
    expect(await unlockPdf(fixture("apple-aes128-restricted.pdf"), "open123")).toEqual({ kind: "needs_owner" });
    r = await unlockPdf(fixture("apple-aes128-restricted.pdf"), "owner456");
    expect(r).toMatchObject({ kind: "unlocked", method: "AES-128", owner: true, pages: 2 });
    if (r.kind !== "unlocked") throw new Error();
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["A-1", "A-2"]);
  });

  it("decrypts AES-256 object streams and keeps the metadata", async () => {
    const locked = await encryptedWithObjectStreams("pässwörd");
    // PDF.js reads the hand-built file with the password, so its layout is right.
    expect((await readPdfWithPdfJs(locked, "pässwörd")).pageTexts).toEqual(["OS-1", "OS-2"]);
    const r = await unlockPdf(locked, "pässwörd");
    expect(r).toMatchObject({ kind: "unlocked", method: "AES-256", pages: 2 });
    if (r.kind !== "unlocked") throw new Error();
    expect((await readPdfWithPdfJs(r.bytes)).pageTexts).toEqual(["OS-1", "OS-2"]);
    expect((await PDFDocument.load(r.bytes)).getTitle()).toBe("Secret title");
  });

  it("says when a PDF has no password", async () => {
    expect(await unlockPdf(await labelled(["X"]), "x")).toEqual({ kind: "not_encrypted" });
  });
});

describe("protectPdf", () => {
  it("writes AES-256 that PDF.js opens only with the password", async () => {
    const locked = await protectPdf(await labelled(["P-1", "P-2"]), { userPassword: "s3cret", permissions: ALL_PERMISSIONS });
    const text = Buffer.from(locked).toString("latin1");
    expect(text).toMatch(/\/V 5[\s\S]*\/R 6/);
    expect(text).not.toContain("Secret title");
    await expect(readPdfWithPdfJs(locked)).rejects.toThrow(/password/i);
    await expect(readPdfWithPdfJs(locked, "wrong")).rejects.toThrow(/password/i);
    expect((await readPdfWithPdfJs(locked, "s3cret")).pageTexts).toEqual(["P-1", "P-2"]);
    const r = await unlockPdf(locked, "s3cret");
    expect(r).toMatchObject({ kind: "unlocked", owner: false, pages: 2 });
    if (r.kind !== "unlocked") throw new Error();
    expect((await PDFDocument.load(r.bytes)).getTitle()).toBe("Secret title");
  });

  it("restricts permissions behind a separate permissions password", async () => {
    const locked = await protectPdf(await labelled(["Q-1"]), { userPassword: "open", ownerPassword: "boss", permissions: { print: true, copy: false, edit: false } });
    // Print allowed (bits 3 and 12), copy and edit not.
    const p = permissionValue({ print: true, copy: false, edit: false });
    expect(p & 4).toBe(4);
    expect(p & 16).toBe(0);
    expect(p & 8).toBe(0);
    expect(Buffer.from(locked).toString("latin1")).toContain(`/P ${p}`);
    expect((await readPdfWithPdfJs(locked, "open")).pageTexts).toEqual(["Q-1"]);
    expect((await readPdfWithPdfJs(locked, "boss")).pageTexts).toEqual(["Q-1"]);
    expect(await unlockPdf(locked, "open")).toEqual({ kind: "needs_owner" });
    expect(await unlockPdf(locked, "boss")).toMatchObject({ kind: "unlocked", owner: true });
  });

  it("refuses an encrypted input and a missing permissions password", async () => {
    await expect(protectPdf(fixture("apple-rc4-40.pdf"), { userPassword: "x", permissions: ALL_PERMISSIONS })).rejects.toMatchObject({ code: "encrypted" });
    await expect(protectPdf(await labelled(["Z"]), { userPassword: "x", permissions: { print: false, copy: true, edit: true } })).rejects.toBeTruthy();
  });
});
