import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { extractLinks, fillForm, FlattenUnicodeError, flattenForm, formData, readForm, urlsInText } from "@/tools/pdf/forms/engine";

async function formPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([400, 400]);
  const p2 = doc.addPage([400, 400]);
  const form = doc.getForm();
  const name = form.createTextField("name");
  name.setText("Ada");
  name.addToPage(p1, { x: 20, y: 300, width: 200, height: 24, font });
  const notes = form.createTextField("notes");
  notes.enableMultiline();
  notes.setMaxLength(10);
  notes.addToPage(p2, { x: 20, y: 200, width: 200, height: 60, font });
  const agree = form.createCheckBox("agree");
  agree.addToPage(p1, { x: 20, y: 250, width: 16, height: 16 });
  const size = form.createRadioGroup("size");
  size.addOptionToPage("S", p1, { x: 20, y: 200, width: 14, height: 14 });
  size.addOptionToPage("M", p1, { x: 50, y: 200, width: 14, height: 14 });
  const country = form.createDropdown("country");
  country.addOptions(["Turkey", "Germany", "Japan"]);
  country.select("Germany");
  country.addToPage(p1, { x: 20, y: 150, width: 120, height: 20, font });
  const fixed = form.createTextField("fixed");
  fixed.setText("locked");
  fixed.enableReadOnly();
  fixed.addToPage(p2, { x: 20, y: 100, width: 100, height: 20, font });
  return doc.save();
}

describe("PDF forms", () => {
  it("reads fields with types, values, options and pages", async () => {
    const r = await readForm(await formPdf());
    expect(r.pageCount).toBe(2);
    const by = Object.fromEntries(r.fields.map((f) => [f.name, f]));
    expect(by.name).toMatchObject({ type: "text", value: "Ada", page: 1, multiline: false });
    expect(by.notes).toMatchObject({ type: "text", multiline: true, maxLength: 10, page: 2 });
    expect(by.agree).toMatchObject({ type: "checkbox", value: false });
    expect(by.size).toMatchObject({ type: "radio", options: ["S", "M"], value: "" });
    expect(by.country).toMatchObject({ type: "dropdown", value: "Germany", options: ["Turkey", "Germany", "Japan"] });
    expect(by.fixed!.readOnly).toBe(true);
    expect(formData(r.fields)).toEqual({ name: "Ada", notes: null, agree: false, size: null, country: "Germany", fixed: "locked" });
  });

  it("fills values, truncates to max length and skips read-only or unknown options", async () => {
    const res = await fillForm(await formPdf(), { name: "Grace Hopper", notes: "0123456789abc", agree: true, size: "M", country: "Mars", fixed: "x", missing: "y" }, { flatten: false });
    expect(res.filled).toBe(4);
    expect(res.skipped.sort()).toEqual(["country", "fixed"]);
    const back = Object.fromEntries((await readForm(res.bytes)).fields.map((f) => [f.name, f.value]));
    expect(back).toMatchObject({ name: "Grace Hopper", notes: "0123456789", agree: true, size: "M", country: "Germany", fixed: "locked" });
  });

  it("stores text Helvetica can't draw and asks viewers to draw it; refuses to flatten it", async () => {
    const pdf = await formPdf();
    const res = await fillForm(pdf, { name: "Şebnem Ğ" }, { flatten: false });
    expect(res.viewerDrawn).toEqual(["name"]);
    const doc = await PDFDocument.load(res.bytes);
    expect(doc.getForm().acroForm.dict.get(PDFName.of("NeedAppearances"))?.toString()).toBe("true");
    expect((await readForm(res.bytes)).fields.find((f) => f.name === "name")!.value).toBe("Şebnem Ğ");
    await expect(fillForm(pdf, { name: "Şebnem" }, { flatten: true })).rejects.toBeInstanceOf(FlattenUnicodeError);
  });

  it("fills and flattens, and flattens an existing form", async () => {
    const res = await fillForm(await formPdf(), { name: "Lin" }, { flatten: true });
    expect(res.flattened).toBe(true);
    expect((await readForm(res.bytes)).fields).toHaveLength(0);
    const flat = await flattenForm(await formPdf());
    expect(flat.flattened).toBe(6);
    expect(flat.keptAppearance).toBe(0);
    expect((await readForm(flat.bytes)).fields).toHaveLength(0);
  });
});

describe("PDF links", () => {
  it("lists URI, internal page and named-destination links", async () => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([300, 300]);
    const p2 = doc.addPage([300, 300]);
    const ctx = doc.context;
    const link = (extra: Record<string, unknown>) => ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [0, 0, 10, 10], ...extra }));
    const uri = link({ A: { S: "URI", URI: PDFString.of("https://example.com/a?b=1") } });
    const internal = link({ Dest: [p2.ref, "Fit"] });
    const goto = link({ A: { S: "GoTo", D: PDFString.of("chapter2") } });
    const mail = link({ A: { S: "URI", URI: PDFString.of("mailto:hi@example.org") } });
    p1.node.set(PDFName.of("Annots"), ctx.obj([uri, internal, goto]));
    p2.node.set(PDFName.of("Annots"), ctx.obj([mail]));
    const dests = ctx.obj({ chapter2: [p2.ref, "XYZ", 0, 300, 0] });
    doc.catalog.set(PDFName.of("Dests"), dests);
    const r = await extractLinks(await doc.save());
    expect(r.links).toEqual([
      { page: 1, kind: "uri", target: "https://example.com/a?b=1" },
      { page: 1, kind: "page", target: "2" },
      { page: 1, kind: "page", target: "2" },
      { page: 2, kind: "uri", target: "mailto:hi@example.org" },
    ]);
  });

  it("finds web and e-mail addresses in text", () => {
    expect(urlsInText("See https://example.com/x, www.tulyra.test/docs. Mail ada@example.org!")).toEqual(["https://example.com/x", "https://www.tulyra.test/docs", "mailto:ada@example.org"]);
  });
});
