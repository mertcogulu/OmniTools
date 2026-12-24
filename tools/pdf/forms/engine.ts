/**
 * PDF forms and links: read AcroForm fields, fill them, flatten them, and list
 * link annotations. Pure and environment-agnostic (worker, main thread, Node
 * tests). Library: pdf-lib 1.17.1 (MIT).
 *
 * pdf-lib draws field appearances with Helvetica, which only covers the
 * Windows-1252 character set. Values it can't draw are still stored, and the
 * form is marked so PDF viewers redraw the fields themselves (NeedAppearances).
 * Such fields can't be flattened, because flattening needs a drawn appearance.
 */
import {
  PDFArray,
  PDFBool,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFSignature,
  PDFString,
  PDFTextField,
  StandardFonts,
  type PDFDocument,
  type PDFField,
  type PDFFont,
} from "pdf-lib";
import { throwIfAborted } from "@/lib/validation/errors";
import { loadPdf } from "@/tools/pdf/shared/pdf-load";

export type FieldType = "text" | "checkbox" | "radio" | "dropdown" | "list" | "button" | "signature" | "unknown";
export type FieldValue = string | boolean | string[];

export interface FormField {
  name: string;
  type: FieldType;
  value: FieldValue;
  options: string[];
  multiline: boolean;
  maxLength: number | null;
  readOnly: boolean;
  required: boolean;
  /** Can the user pick several options (list boxes)? */
  multiSelect: boolean;
  /** Dropdowns that accept typed values. */
  editable: boolean;
  /** 1-based page of the field's first widget, or null when it has none on a page. */
  page: number | null;
}

export interface FormReport {
  pageCount: number;
  fields: FormField[];
  /** The file also had an XFA (dynamic) form, which pdf-lib can't read; the AcroForm is used. */
  hadXfa: boolean;
}

function fieldType(f: PDFField): FieldType {
  if (f instanceof PDFTextField) return "text";
  if (f instanceof PDFCheckBox) return "checkbox";
  if (f instanceof PDFRadioGroup) return "radio";
  if (f instanceof PDFDropdown) return "dropdown";
  if (f instanceof PDFOptionList) return "list";
  if (f instanceof PDFButton) return "button";
  if (f instanceof PDFSignature) return "signature";
  return "unknown";
}

/** 1-based page of a field's first widget. */
function widgetPage(doc: PDFDocument, f: PDFField, pageRefs: PDFRef[]): number | null {
  for (const w of f.acroField.getWidgets()) {
    const p = w.P();
    if (p) {
      const i = pageRefs.findIndex((r) => r === p || r.toString() === p.toString());
      if (i >= 0) return i + 1;
    }
    // Widgets without /P: look the widget up in each page's /Annots.
    const ref = doc.context.getObjectRef(w.dict);
    if (ref) {
      for (let i = 0; i < pageRefs.length; i++) {
        const annots = doc.getPage(i).node.Annots();
        if (annots?.asArray().some((a) => a === ref || a.toString() === ref.toString())) return i + 1;
      }
    }
  }
  return null;
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function describeField(doc: PDFDocument, f: PDFField, pageRefs: PDFRef[]): FormField {
  const type = fieldType(f);
  let value: FieldValue = "";
  let options: string[] = [];
  let multiline = false;
  let maxLength: number | null = null;
  let multiSelect = false;
  let editable = false;
  if (f instanceof PDFTextField) {
    value = safe(() => f.getText() ?? "", "");
    multiline = f.isMultiline();
    maxLength = safe(() => f.getMaxLength() ?? null, null);
  } else if (f instanceof PDFCheckBox) {
    value = safe(() => f.isChecked(), false);
  } else if (f instanceof PDFRadioGroup) {
    options = safe(() => f.getOptions(), []);
    value = safe(() => f.getSelected() ?? "", "");
  } else if (f instanceof PDFDropdown) {
    options = safe(() => f.getOptions(), []);
    value = safe(() => f.getSelected()[0] ?? "", "");
    editable = f.isEditable();
  } else if (f instanceof PDFOptionList) {
    options = safe(() => f.getOptions(), []);
    value = safe(() => f.getSelected(), []);
    multiSelect = f.isMultiselect();
  }
  return { name: f.getName(), type, value, options, multiline, maxLength, readOnly: f.isReadOnly(), required: f.isRequired(), multiSelect, editable, page: widgetPage(doc, f, pageRefs) };
}

function hasXfa(doc: PDFDocument): boolean {
  const acro = doc.catalog.lookup(PDFName.of("AcroForm"));
  return acro instanceof PDFDict && acro.has(PDFName.of("XFA"));
}

function readFields(doc: PDFDocument): FormField[] {
  const pageRefs = doc.getPages().map((p) => p.ref);
  return doc
    .getForm()
    .getFields()
    .map((f) => describeField(doc, f, pageRefs));
}

export async function readForm(bytes: Uint8Array): Promise<FormReport> {
  const doc = await loadPdf(bytes);
  const hadXfa = hasXfa(doc);
  return { pageCount: doc.getPageCount(), fields: readFields(doc), hadXfa };
}

/** Can Helvetica (Windows-1252) draw this text? */
function drawable(font: PDFFont, text: string): boolean {
  try {
    font.encodeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface FillResult {
  bytes: Uint8Array;
  /** Fields whose new value was set. */
  filled: number;
  /** Text fields whose value Helvetica can't draw; viewers draw them instead. */
  viewerDrawn: string[];
  /** Fields left as they were because the value isn't one of their options, or they are read-only. */
  skipped: string[];
  flattened: boolean;
}

export class FlattenUnicodeError extends Error {
  constructor(readonly fields: string[]) {
    super("flatten_unicode");
  }
}

/**
 * Set field values by name, then optionally flatten. Values for fields that
 * don't exist are ignored; unchanged values are left alone.
 */
export async function fillForm(bytes: Uint8Array, values: Record<string, FieldValue>, opts: { flatten: boolean }, signal?: AbortSignal): Promise<FillResult> {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  const viewerDrawn: string[] = [];
  const skipped: string[] = [];
  const raw: [PDFTextField, string][] = [];
  let filled = 0;
  for (const f of form.getFields()) {
    throwIfAborted(signal);
    const name = f.getName();
    if (!(name in values)) continue;
    const v = values[name]!;
    if (f.isReadOnly()) {
      skipped.push(name);
      continue;
    }
    try {
      if (f instanceof PDFTextField && typeof v === "string") {
        if ((f.getText() ?? "") === v) continue;
        const max = f.getMaxLength();
        const text = max !== undefined ? v.slice(0, max) : v;
        if (drawable(helv, text)) f.setText(text);
        else {
          raw.push([f, text]);
          viewerDrawn.push(name);
        }
        filled++;
      } else if (f instanceof PDFCheckBox && typeof v === "boolean") {
        if (f.isChecked() === v) continue;
        if (v) f.check();
        else f.uncheck();
        filled++;
      } else if (f instanceof PDFRadioGroup && typeof v === "string") {
        if ((f.getSelected() ?? "") === v) continue;
        if (v === "") f.clear();
        else if (f.getOptions().includes(v)) f.select(v);
        else {
          skipped.push(name);
          continue;
        }
        filled++;
      } else if (f instanceof PDFDropdown && typeof v === "string") {
        if ((f.getSelected()[0] ?? "") === v) continue;
        if (v === "") f.clear();
        else if (f.getOptions().includes(v) || f.isEditable()) {
          if (!drawable(helv, v)) {
            skipped.push(name);
            continue;
          }
          f.select(v);
        } else {
          skipped.push(name);
          continue;
        }
        filled++;
      } else if (f instanceof PDFOptionList && Array.isArray(v)) {
        const cur = f.getSelected();
        if (cur.length === v.length && cur.every((x, i) => x === v[i])) continue;
        const opts = f.getOptions();
        const pick = v.filter((x) => opts.includes(x));
        if (pick.length !== v.length || (!f.isMultiselect() && pick.length > 1)) {
          skipped.push(name);
          continue;
        }
        if (pick.length) f.select(pick);
        else f.clear();
        filled++;
      }
    } catch {
      skipped.push(name);
    }
  }
  throwIfAborted(signal);
  if (opts.flatten && raw.length) throw new FlattenUnicodeError(viewerDrawn);
  // Draw appearances for everything pdf-lib can draw, then store the rest as raw values.
  form.updateFieldAppearances(helv);
  for (const [f, text] of raw) {
    f.acroField.dict.set(PDFName.of("V"), PDFHexString.fromText(text));
  }
  if (raw.length) form.acroForm.dict.set(PDFName.of("NeedAppearances"), PDFBool.True);
  if (opts.flatten) form.flatten({ updateFieldAppearances: false });
  const out = await doc.save({ updateFieldAppearances: false, useObjectStreams: true });
  return { bytes: out, filled, viewerDrawn, skipped, flattened: opts.flatten };
}

export interface FlattenResult {
  bytes: Uint8Array;
  flattened: number;
  /** Fields with values Helvetica can't redraw, flattened with their existing appearance. */
  keptAppearance: number;
}

/** Turn every field into ordinary page content, so it can't be changed. */
export async function flattenForm(bytes: Uint8Array, signal?: AbortSignal): Promise<FlattenResult> {
  const doc = await loadPdf(bytes);
  const form = doc.getForm();
  const fields = form.getFields();
  const helv = await doc.embedFont(StandardFonts.Helvetica);
  throwIfAborted(signal);
  // Redraw fields whose values Helvetica can draw (old or missing appearances
  // would otherwise flatten to blanks); keep the file's own appearance for the rest.
  let kept = 0;
  for (const f of fields) {
    const text = f instanceof PDFTextField ? (f.getText() ?? "") : f instanceof PDFDropdown ? (f.getSelected()[0] ?? "") : "";
    if (drawable(helv, text)) {
      try {
        if (f instanceof PDFTextField || f instanceof PDFDropdown || f instanceof PDFOptionList) f.defaultUpdateAppearances(helv);
        else if (f instanceof PDFCheckBox || f instanceof PDFRadioGroup) f.defaultUpdateAppearances();
      } catch {
        kept++;
      }
    } else kept++;
  }
  form.flatten({ updateFieldAppearances: false });
  const out = await doc.save({ updateFieldAppearances: false, useObjectStreams: true });
  return { bytes: out, flattened: fields.length, keptAppearance: kept };
}

export interface PdfLink {
  page: number;
  /** "uri" (web, mailto, tel…), "page" (a place in this document), "file" (another file) or "named". */
  kind: "uri" | "page" | "file" | "named";
  target: string;
}

const str = (o: unknown): string | null => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : null);

/** Page number (1-based) a destination points at, or null. */
function destPage(doc: PDFDocument, dest: unknown, pageRefs: PDFRef[], named: Map<string, unknown>): number | null {
  let d = dest;
  const name = str(d);
  if (name !== null) d = named.get(name);
  if (d instanceof PDFRef) d = doc.context.lookup(d);
  if (d instanceof PDFDict) d = d.lookup(PDFName.of("D"));
  if (!(d instanceof PDFArray) || d.size() === 0) return null;
  const first = d.get(0);
  if (first instanceof PDFRef) {
    const i = pageRefs.findIndex((r) => r.toString() === first.toString());
    return i >= 0 ? i + 1 : null;
  }
  if (first instanceof PDFNumber) return first.asNumber() + 1;
  return null;
}

/** Named destinations from /Dests and the /Names /Dests tree. */
function namedDests(doc: PDFDocument): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const dests = doc.catalog.lookup(PDFName.of("Dests"));
  if (dests instanceof PDFDict) for (const [k, v] of dests.entries()) out.set(k.decodeText(), v);
  const names = doc.catalog.lookup(PDFName.of("Names"));
  const root = names instanceof PDFDict ? names.lookup(PDFName.of("Dests")) : undefined;
  const seen = new Set<PDFDict>();
  const walk = (node: unknown, depth: number) => {
    if (!(node instanceof PDFDict) || seen.has(node) || depth > 32) return;
    seen.add(node);
    const pairs = node.lookup(PDFName.of("Names"));
    if (pairs instanceof PDFArray)
      for (let i = 0; i + 1 < pairs.size(); i += 2) {
        const k = str(pairs.lookup(i));
        if (k !== null) out.set(k, pairs.get(i + 1));
      }
    const kids = node.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i), depth + 1);
  };
  walk(root, 0);
  return out;
}

/** Every link annotation, page by page, in the order the pages list them. */
export async function extractLinks(bytes: Uint8Array): Promise<{ pageCount: number; links: PdfLink[] }> {
  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const pageRefs = pages.map((p) => p.ref);
  const named = namedDests(doc);
  const links: PdfLink[] = [];
  pages.forEach((p, i) => {
    const annots = p.node.Annots();
    if (!annots) return;
    for (let k = 0; k < annots.size(); k++) {
      const a = annots.lookup(k);
      if (!(a instanceof PDFDict) || a.lookup(PDFName.of("Subtype"))?.toString() !== "/Link") continue;
      const action = a.lookup(PDFName.of("A"));
      const page = i + 1;
      if (action instanceof PDFDict) {
        const s = action.lookup(PDFName.of("S"))?.toString();
        if (s === "/URI") {
          const uri = str(action.lookup(PDFName.of("URI")));
          if (uri) links.push({ page, kind: "uri", target: uri.trim() });
        } else if (s === "/GoTo") {
          const n = destPage(doc, action.get(PDFName.of("D")), pageRefs, named);
          if (n) links.push({ page, kind: "page", target: String(n) });
        } else if (s === "/GoToR" || s === "/Launch") {
          const f = action.lookup(PDFName.of("F"));
          const file = str(f) ?? (f instanceof PDFDict ? (str(f.lookup(PDFName.of("UF"))) ?? str(f.lookup(PDFName.of("F")))) : null);
          if (file) links.push({ page, kind: "file", target: file });
        } else if (s === "/Named") {
          const n = str(action.lookup(PDFName.of("N")));
          if (n) links.push({ page, kind: "named", target: n });
        }
      } else if (a.has(PDFName.of("Dest"))) {
        const n = destPage(doc, a.get(PDFName.of("Dest")), pageRefs, named);
        if (n) links.push({ page, kind: "page", target: String(n) });
      }
    }
  });
  return { pageCount: pages.length, links };
}

/** Web addresses written in page text, for files whose links aren't clickable annotations. */
export function urlsInText(text: string): string[] {
  const out: string[] = [];
  // Join addresses broken across lines at a hyphen-free line end only when the next line continues a path.
  const re = /\b(?:https?:\/\/|www\.)[^\s<>"'()\[\]{}]+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
  for (const m of text.matchAll(re)) {
    let u = m[0].replace(/[.,;:!?]+$/, "");
    if (u.includes("@") && !/^(https?:|www\.)/i.test(u)) u = `mailto:${u}`;
    else if (/^www\./i.test(u)) u = `https://${u}`;
    out.push(u);
  }
  return out;
}

/** Form values as a flat record, for JSON export. */
export function formData(fields: FormField[]): Record<string, FieldValue | null> {
  const out: Record<string, FieldValue | null> = {};
  for (const f of fields) if (f.type !== "button" && f.type !== "signature") out[f.name] = f.value === "" ? null : f.value;
  return out;
}
