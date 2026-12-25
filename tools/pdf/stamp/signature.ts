/**
 * Put a handwritten signature (drawn, typed or a scan) on PDF pages at a
 * chosen spot (unit-tested). Library: pdf-lib 1.17.1 (MIT). The position is
 * the centre of the signature as a share of the page as shown (origin top
 * left, so it matches what the person clicked on in the preview), and the
 * size is a share of the shown page width. The image is stored once and
 * reused on every page; PNG transparency is kept.
 *
 * This is a visible signature image, not a cryptographic digital signature.
 */
import { degrees } from "pdf-lib";
import type { PDFImage } from "pdf-lib";
import { ToolError, throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";
import type { WatermarkImage } from "./image-watermark";
import { cropBox, shownSize, toUserSpace } from "./page-numbers";

export interface SignatureOptions {
  /** 0-based pages to sign. */
  pages: number[];
  /** Centre of the signature, 0–1 across the shown page from the left. */
  x: number;
  /** Centre of the signature, 0–1 down the shown page from the top. */
  y: number;
  /** Width of the signature as a share of the shown page width (0.03–1). */
  width: number;
}

export interface SignatureResult {
  bytes: Uint8Array;
  pageCount: number;
  signed: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The signature's box on a shown page (points, origin bottom left), kept
 * inside the page: a spot near an edge moves the box in rather than cutting it.
 */
export function signatureBox(img: { width: number; height: number }, page: { width: number; height: number }, o: Pick<SignatureOptions, "x" | "y" | "width">) {
  let w = page.width * clamp(o.width, 0.03, 1);
  let h = (w * img.height) / img.width;
  if (h > page.height) {
    w *= page.height / h;
    h = page.height;
  }
  const cx = clamp(page.width * clamp(o.x, 0, 1), w / 2, page.width - w / 2);
  const cy = clamp(page.height * (1 - clamp(o.y, 0, 1)), h / 2, page.height - h / 2);
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

export async function addSignature(bytes: Uint8Array, image: WatermarkImage, o: SignatureOptions, signal?: AbortSignal): Promise<SignatureResult> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  if (!o.pages.length || o.pages.some((i) => !Number.isInteger(i) || i < 0 || i >= pages.length)) throw new ToolError("invalid_pages");
  let embedded: PDFImage;
  try {
    embedded = image.kind === "jpeg" ? await doc.embedJpg(image.bytes) : await doc.embedPng(image.bytes);
  } catch (err) {
    if (err instanceof RangeError) throw ToolError.from(err);
    throw new ToolError("corrupt_image", { detail: err instanceof Error ? err.message : String(err) });
  }
  for (const [n, i] of [...new Set(o.pages)].entries()) {
    if (n % 25 === 0) throwIfAborted(signal);
    const page = pages[i]!;
    const box = cropBox(page);
    const rotation = page.getRotation().angle;
    const b = signatureBox(embedded, shownSize(box, rotation), o);
    const p = toUserSpace(box, rotation, b.x, b.y);
    page.drawImage(embedded, { x: p.x, y: p.y, width: b.width, height: b.height, rotate: degrees(p.angle) });
  }
  throwIfAborted(signal);
  const out = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  return { bytes: out, pageCount: pages.length, signed: new Set(o.pages).size };
}
