import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { strToU8, zipSync } from "fflate";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGP4zwAE/wEHAAH/4iOeWQAAAABJRU5ErkJggg==", "base64");
const page = (body: string) => strToU8(`<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title><script>window.hacked=1</script></head><body>${body}</body></html>`);

function epub(drm = false) {
  return Buffer.from(
    zipSync({
      mimetype: [strToU8("application/epub+zip"), { level: 0 }],
      "META-INF/container.xml": strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
      "OPS/book.opf": strToU8(
        '<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>The Small Garden</dc:title><dc:creator>Jane Doe</dc:creator><dc:language>en</dc:language></metadata><manifest><item id="a" href="one.xhtml" media-type="application/xhtml+xml"/><item id="b" href="two.xhtml" media-type="application/xhtml+xml"/><item id="i" href="img/plan.png" media-type="image/png"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
      ),
      "OPS/one.xhtml": page('<h1>Spring</h1><p>The seeds <em>finally</em> came up. See <a href="two.xhtml#tip">the tip</a>.</p><p><img src="img/plan.png" alt="Garden plan"/></p><ul><li>Peas</li><li>Beans</li></ul>'),
      "OPS/two.xhtml": page('<h1>Summer</h1><p id="tip" onclick="window.hacked=2">Water early in the morning.</p>'),
      "OPS/img/plan.png": PNG,
      ...(drm ? { "META-INF/encryption.xml": strToU8('<encryption xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/><enc:CipherData><enc:CipherReference URI="OPS/one.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>') } : {}),
    }),
  );
}

test.describe("EPUB tools", () => {
  test("EPUB to TXT", async ({ page: p, baseURL }) => {
    const requests = recordRequests(p);
    await p.goto("/en/tools/epub-to-txt/");
    await p.getByTestId("file-input").setInputFiles({ name: "garden.epub", mimeType: "application/epub+zip", buffer: epub() });
    await expect(p.getByTestId("ep-title")).toHaveText("The Small Garden");
    await expect(p.getByTestId("ep-authors")).toHaveText("Jane Doe");
    await expect(p.getByTestId("ep-stats")).toHaveText("2 chapters · 24 words");
    const saved = await downloadResult(p, "garden.txt");
    expect(saved.name).toBe("garden.txt");
    expect(await readFile(saved.path, "utf8")).toBe(
      "The Small Garden\nJane Doe\n\n\nSpring\n\nThe seeds finally came up. See the tip.\n\n[Garden plan]\n\n• Peas\n• Beans\n\n\nSummer\n\nWater early in the morning.\n",
    );
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("EPUB to HTML keeps chapters, links and images, and drops scripts", async ({ page: p }) => {
    await p.goto("/en/tools/epub-to-html/");
    await p.getByTestId("file-input").setInputFiles({ name: "garden.epub", mimeType: "application/epub+zip", buffer: epub() });
    await expect(p.getByTestId("ep-preview")).toContainText("Water early in the morning.");
    const html = await readFile((await downloadResult(p, "garden.html")).path, "utf8");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<section id="c1">\n<h1>Spring</h1>');
    expect(html).toContain('<a href="#c2-tip">the tip</a>');
    expect(html).toContain('<p id="c2-tip">Water early in the morning.</p>');
    expect(html).toContain(`<img src="data:image/png;base64,${PNG.toString("base64")}" alt="Garden plan">`);
    expect(html).not.toMatch(/script|onclick|hacked/);
    // The saved page renders in the browser with its image.
    await p.setContent(html);
    await expect(p.locator('img[alt="Garden plan"]')).toBeVisible();
    await expect(p.locator("section")).toHaveCount(2);
  });

  test("refuses DRM-protected books and other files", async ({ page: p }) => {
    await p.goto("/en/tools/epub-to-txt/");
    await p.getByTestId("file-input").setInputFiles({ name: "locked.epub", mimeType: "application/epub+zip", buffer: epub(true) });
    await expect(p.getByTestId("ep-error")).toContainText("DRM");
    await p.getByTestId("file-input").setInputFiles({ name: "x.epub", mimeType: "application/epub+zip", buffer: Buffer.from(zipSync({ "a.txt": strToU8("x") })) });
    await expect(p.getByTestId("ep-error")).toHaveText("This isn't an EPUB e-book.");
  });
});
