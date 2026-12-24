import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

async function formPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 400]);
  const form = doc.getForm();
  const name = form.createTextField("full_name");
  name.addToPage(page, { x: 20, y: 320, width: 200, height: 24, font });
  const agree = form.createCheckBox("agree");
  agree.addToPage(page, { x: 20, y: 280, width: 16, height: 16 });
  const size = form.createRadioGroup("size");
  size.addOptionToPage("S", page, { x: 20, y: 240, width: 14, height: 14 });
  size.addOptionToPage("M", page, { x: 50, y: 240, width: 14, height: 14 });
  const country = form.createDropdown("country");
  country.addOptions(["Turkey", "Germany"]);
  country.addToPage(page, { x: 20, y: 200, width: 120, height: 20, font });
  return Buffer.from(await doc.save());
}

async function linksPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([400, 400]);
  const p2 = doc.addPage([400, 400]);
  p1.drawText("Docs at https://example.com/docs and mail team@example.org.", { x: 20, y: 300, size: 10, font });
  const ctx = doc.context;
  const uri = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [20, 200, 120, 220], A: { S: "URI", URI: PDFString.of("https://example.com/docs") } }));
  const goPage = ctx.register(ctx.obj({ Type: "Annot", Subtype: "Link", Rect: [20, 150, 120, 170], Dest: [p2.ref, "Fit"] }));
  p1.node.set(PDFName.of("Annots"), ctx.obj([uri, goPage]));
  return Buffer.from(await doc.save());
}

const pick = (page: Page, name: string, buffer: Buffer) => page.getByTestId("file-input").setInputFiles({ name, mimeType: "application/pdf", buffer });

async function fieldsOf(path: string) {
  const doc = await PDFDocument.load(readFileSync(path));
  const form = doc.getForm();
  return { doc, form };
}

test.describe("PDF forms and links", () => {
  test("fill a form, then flatten while filling, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/fill-pdf-forms/");
    await pick(page, "application.pdf", await formPdf());
    await expect(page.getByTestId("pf-file")).toContainText("Form fields: 4");
    await page.getByTestId("pf-field-full_name").fill("Ada Lovelace");
    await page.getByTestId("pf-field-agree").check();
    await page.getByTestId("pf-field-size").selectOption("M");
    await page.getByTestId("pf-field-country").selectOption("Germany");
    await page.getByTestId("pf-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("Fields changed: 4");
    const filled = await downloadResult(page, "filled.pdf");
    expect(filled.name).toBe("application-filled.pdf");
    const { form } = await fieldsOf(filled.path);
    expect(form.getTextField("full_name").getText()).toBe("Ada Lovelace");
    expect(form.getCheckBox("agree").isChecked()).toBe(true);
    expect(form.getRadioGroup("size").getSelected()).toBe("M");
    expect(form.getDropdown("country").getSelected()).toEqual(["Germany"]);

    await page.getByRole("button", { name: "Another PDF" }).click();
    await pick(page, "application.pdf", await formPdf());
    await page.getByTestId("pf-field-full_name").fill("Şule");
    await page.getByTestId("pf-flatten").check();
    await page.getByTestId("pf-run").click();
    await expect(page.getByTestId("pf-blocked")).toContainText("full_name");
    await page.getByTestId("pf-field-full_name").fill("Sule");
    await page.getByTestId("pf-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("flattened");
    const flat = await downloadResult(page, "flat.pdf");
    expect((await fieldsOf(flat.path)).form.getFields()).toHaveLength(0);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("flatten an existing form; a PDF without fields says so", async ({ page }) => {
    await page.goto("/en/tools/flatten-pdf-forms/");
    await pick(page, "form.pdf", await formPdf());
    await expect(page.getByTestId("pf-field-list").locator("li")).toHaveCount(4);
    await page.getByTestId("pf-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("Fields flattened: 4");
    const out = await downloadResult(page, "flat.pdf");
    expect(out.name).toBe("form-flattened.pdf");
    expect((await fieldsOf(out.path)).form.getFields()).toHaveLength(0);

    await page.getByRole("button", { name: "Another PDF" }).click();
    await pick(page, "links.pdf", await linksPdf());
    await expect(page.getByTestId("pf-no-fields")).toHaveText("This PDF has no fillable form fields.");
    await pick(page, "not.pdf", Buffer.from("hello"));
    await expect(page.getByTestId("pf-error")).toBeVisible();
  });

  test("extract form data as JSON, in Turkish", async ({ page }) => {
    const doc = await PDFDocument.load(await formPdf());
    doc.getForm().getTextField("full_name").setText("Grace");
    doc.getForm().getCheckBox("agree").check();
    await page.goto("/tr/tools/extract-pdf-form-data/");
    await pick(page, "form.pdf", Buffer.from(await doc.save()));
    await expect(page.getByTestId("pf-table").locator("tbody tr")).toHaveCount(4);
    await expect(page.getByTestId("pf-table")).toContainText("Evet");
    const json = await downloadResult(page, "data.json");
    expect(json.name).toBe("form-form-data.json");
    expect(JSON.parse(readFileSync(json.path, "utf8"))).toEqual({ full_name: "Grace", agree: true, size: null, country: null });
  });

  test("extract links: clickable, page and text addresses", async ({ page }) => {
    await page.goto("/en/tools/extract-pdf-links/");
    await pick(page, "links.pdf", await linksPdf());
    await expect(page.getByTestId("pf-link-count")).toHaveText("Links: 3 · web and e-mail: 2");
    await expect(page.getByTestId("pf-links")).toContainText("Page 2");
    await expect(page.getByTestId("pf-links")).toContainText("mailto:team@example.org");
    await page.getByTestId("pf-unique").uncheck();
    await expect(page.getByTestId("pf-link-count")).toHaveText("Links: 4 · web and e-mail: 3");
    await page.getByTestId("pf-scan-text").uncheck();
    await expect(page.getByTestId("pf-link-count")).toHaveText("Links: 2 · web and e-mail: 1");
    const csv = await downloadResult(page, "links.csv");
    expect(csv.name).toBe("links-links.csv");
    expect(readFileSync(csv.path, "utf8")).toContain("https://example.com/docs");
  });
});
