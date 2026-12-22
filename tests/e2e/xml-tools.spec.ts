import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("XML tools", () => {
  test("formatter: pretty-prints the example, minifies and downloads", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/xml-formatter/");
    await expect(page.getByTestId("xml-valid")).toHaveText("Root <order> · 12 elements · 8 attributes · depth 4");
    const out = page.getByTestId("xml-output");
    await expect(out).toHaveValue(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<!-- Sample order -->\n<order id="1042" date="2026-12-23">\n  <customer>\n    <name>Ayşe Yılmaz<\/name>/);
    await expect(out).toHaveValue(/<title>Rize çayı &amp; bardak<\/title>/);
    await expect(out).toHaveValue(/  <note><!\[CDATA\[Leave at the door <please>\]\]><\/note>\n<\/order>\n$/);
    await page.getByTestId("xml-indent").selectOption("minify");
    await page.getByTestId("xml-comments").uncheck();
    await expect(out).toHaveValue(/^<\?xml version="1.0" encoding="UTF-8"\?><order id="1042"/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("formatted.xml");
    expect(await readFile((await download.path())!, "utf8")).not.toContain("Sample order");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("validator: valid example, then an error with line and column, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/xml-validator/");
    await expect(page.getByTestId("xml-valid")).toContainText("XML iyi biçimli.");
    await expect(page.getByTestId("xml-output")).toHaveCount(0);
    await page.getByTestId("text-input").fill("<a>\n  <b>AT&T</b>\n</a>");
    await expect(page.getByTestId("xml-error")).toContainText("Satır 2, sütun 8:");
    await expect(page.getByTestId("xml-error")).toContainText("düz ve işareti için &amp; yazın");
    await expect(page.getByTestId("xml-excerpt")).toHaveText("  <b>AT&T</b>\n       ^");
    await page.getByTestId("text-input").fill("<a><b></a>");
    await expect(page.getByTestId("xml-error")).toContainText("</a> kapanış etiketi açık olan <b> ile eşleşmiyor.");
  });

  test("XML to JSON: arrays, prefix and types", async ({ page }) => {
    await page.goto("/en/tools/xml-to-json/");
    const out = page.getByTestId("xml-output");
    await expect(out).toHaveValue(/"@id": "1042"/);
    await expect(out).toHaveValue(/"item": \[\n\s+\{\n\s+"@sku": "TEA-01",\n\s+"@qty": "2",/);
    await expect(out).toHaveValue(/"note": "Leave at the door <please>"/);
    await page.getByTestId("xml-prefix").selectOption("_");
    await page.getByTestId("xml-typed").check();
    await expect(out).toHaveValue(/"_qty": 2,/);
    await expect(out).toHaveValue(/"#text": 149.9\b/);
  });

  test("JSON to XML: attributes, exact numbers, renamed keys and JSON errors, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/json-to-xml/");
    const out = page.getByTestId("xml-output");
    await expect(out).toHaveValue(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<order id="1042">/);
    await expect(out).toHaveValue(/<item sku="TEA-01" qty="2">\n\s+<title>Rize çayı &amp; bardak<\/title>\n\s+<price>149.90<\/price>/);
    await expect(out).toHaveValue(/<coupon\/>/);
    await page.getByTestId("text-input").fill('[{"first name": "Ada"}, 2]');
    await page.getByTestId("xml-root").fill("people");
    await page.getByTestId("xml-decl").uncheck();
    await expect(out).toHaveValue("<people>\n  <item>\n    <first_name>Ada</first_name>\n  </item>\n  <item>2</item>\n</people>\n");
    await expect(page.getByTestId("xml-warnings")).toContainText("Ключ «first name» — недопустимое имя XML, он стал <first_name>.");
    await page.getByTestId("text-input").fill('{"a": 1,}');
    await expect(page.getByTestId("xml-error")).toContainText("Строка 1, столбец 9:");
  });
});
