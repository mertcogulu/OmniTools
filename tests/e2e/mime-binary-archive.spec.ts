import { strToU8, zipSync } from "fflate";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, fixture, recordRequests } from "./helpers";

const file = (name: string, data: Uint8Array | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(typeof data === "string" ? strToU8(data) : data) });

/** A minimal ustar archive. */
function tar(entries: { name: string; data?: string; type?: string; link?: string }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const e of entries) {
    const body = strToU8(e.data ?? "");
    const h = new Uint8Array(512);
    const put = (s: string, at: number) => h.set(strToU8(s), at);
    put(e.name, 0);
    put("0000644\0", 100);
    put(body.length.toString(8).padStart(11, "0") + "\0", 124);
    put((1_700_000_000).toString(8).padStart(11, "0") + "\0", 136);
    put(e.type ?? "0", 156);
    if (e.link) put(e.link, 157);
    put("ustar\0" + "00", 257);
    put("        ", 148);
    const sum = h.reduce((n, x) => n + x, 0);
    put(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    parts.push(h);
    if (body.length) {
      const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
      padded.set(body);
      parts.push(padded);
    }
  }
  parts.push(new Uint8Array(1024));
  return Buffer.concat(parts);
}

test.describe("MIME type reference", () => {
  test("looks up types by extension, file name and group", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/mime-type-reference/");
    await expect(page.getByTestId("mt-count")).toHaveText("100 types");
    const list = page.getByTestId("mt-list").locator("li");
    await page.getByTestId("mt-search").fill("Quarterly Report.DOCX");
    await expect(list).toHaveCount(1);
    await expect(list.first()).toHaveAttribute("data-type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    await expect(list.first()).toContainText("Word document (.docx)");
    await page.getByTestId("mt-search").fill("png");
    await expect(list.first()).toHaveAttribute("data-type", "image/png");
    await page.getByTestId("mt-search").fill("tar");
    await expect(page.locator("li[data-type='application/x-tar']")).toContainText("not in the IANA standards tree");
    await page.getByTestId("mt-search").fill("");
    await page.getByTestId("mt-group-font").click();
    await expect(page.getByTestId("mt-count")).toHaveText("5 types");
    await page.getByTestId("mt-search").fill("zzz");
    await expect(page.getByTestId("mt-none")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("searches localized names in Turkish and Russian", async ({ page }) => {
    await page.goto("/tr/tools/mime-type-reference/");
    await page.getByTestId("mt-search").fill("yazı tipi koleksiyonu");
    await expect(page.getByTestId("mt-list").locator("li")).toHaveAttribute("data-type", "font/collection");
    await page.goto("/ru/tools/mime-type-reference/");
    await page.getByTestId("mt-group-audio").click();
    await expect(page.getByTestId("mt-count")).toHaveText("10 типов");
  });
});

test.describe("compare binary files", () => {
  test("finds the differences and shows them in hex, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/compare-binary-files/");
    await expect(page.getByText("Exactly 2 files per run")).toBeVisible();
    const a = new Uint8Array(100).map((_, i) => i);
    const b = a.slice();
    b[40] = 0xff;
    b[41] = 0xfe;
    b[90] = 0;
    await page.getByTestId("bin-a").getByTestId("file-input").setInputFiles(file("a.bin", a));
    await page.getByTestId("bin-b").getByTestId("file-input").setInputFiles(file("b.bin", b));
    await expect(page.getByTestId("bin-a-name")).toContainText("a.bin");
    await page.getByTestId("bin-run").click();
    await expect(page.getByTestId("bin-verdict")).toHaveText("The files differ");
    await expect(page.getByTestId("bin-differing")).toHaveText("3 · 3%");
    await expect(page.getByTestId("bin-ranges")).toHaveText("2");
    await expect(page.getByTestId("bin-first")).toContainText("40");
    await expect(page.getByTestId("bin-first")).toContainText("0x28");
    await expect(page.getByTestId("bin-hex")).toContainText("00000010");
    await expect(page.getByTestId("bin-hex")).toContainText("ff");
    await expect(page.getByTestId("bin-csv")).toHaveValue("start,start_hex,length\n40,0x28,2\n90,0x5a,1\n");
    await page.getByTestId("bin-range-list").getByRole("button").nth(1).click();
    await expect(page.getByText("Bytes around offset 0x5a")).toBeVisible();
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reports identical files and size-only differences", async ({ page }) => {
    await page.goto("/en/tools/compare-binary-files/");
    // Two files dropped at once fill both slots.
    await page.getByTestId("bin-a").getByTestId("file-input").setInputFiles([file("one.txt", "same bytes"), file("two.txt", "same bytes")]);
    await expect(page.getByTestId("bin-b-name")).toContainText("two.txt");
    await page.getByTestId("bin-run").click();
    await expect(page.getByTestId("bin-verdict")).toHaveText("The files are identical, byte for byte");
    await page.getByTestId("bin-b").getByTestId("file-input").setInputFiles(file("longer.txt", "same bytes plus"));
    await expect(page.getByTestId("bin-verdict")).toHaveCount(0);
    await page.getByTestId("bin-run").click();
    await expect(page.getByTestId("bin-size-note")).toHaveText("Every byte matches up to the end of the shorter file, but File B is 5 bytes longer.");
  });

  test("speaks Turkish", async ({ page }) => {
    await page.goto("/tr/tools/compare-binary-files/");
    await page.getByTestId("bin-a").getByTestId("file-input").setInputFiles([file("x", "abc"), file("y", "abd")]);
    await page.getByTestId("bin-run").click();
    await expect(page.getByTestId("bin-verdict")).toHaveText("Dosyalar farklı");
  });
});

test.describe("inspect archive contents", () => {
  test("lists a ZIP with warnings and exports CSV, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/inspect-archive-contents/");
    const zip = zipSync({ "docs/": new Uint8Array(0), "docs/readme.txt": strToU8("hello ".repeat(200)), "../escape.sh": strToU8("echo"), "zeros.bin": new Uint8Array(3 * 1024 * 1024) });
    await page.getByTestId("file-input").setInputFiles(file("bundle.zip", zip));
    await expect(page.getByTestId("ai-format")).toHaveText("ZIP");
    await expect(page.getByTestId("ai-counts")).toHaveText("3 files · 1 folder");
    await expect(page.getByTestId("ai-total")).toContainText("MB");
    const warnings = page.getByTestId("ai-warnings");
    await expect(warnings).toContainText("1 entry has a path that tries to leave the extraction folder");
    await expect(warnings).toContainText("1 file expands more than 100 times");
    await expect(page.getByTestId("ai-list").locator("li")).toHaveCount(4);
    await expect(page.getByTestId("ai-list")).toContainText("unsafe path");
    await page.getByTestId("ai-filter").fill("readme");
    await expect(page.getByTestId("ai-list").locator("li")).toHaveCount(1);
    await expect(page.getByTestId("ai-csv")).toHaveValue(/^path,type,size,compressed_size,ratio,modified,method,encrypted,link\n/);
    await expect(page.getByTestId("ai-csv")).toHaveValue(/docs\/readme\.txt,file,1200,\d+,[\d.]+,[^,]*,Deflate,no,/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("archive-contents.csv");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("lists a TAR with a link, in Russian", async ({ page }) => {
    await page.goto("/ru/tools/inspect-archive-contents/");
    const t = tar([{ name: "src/", type: "5" }, { name: "src/main.c", data: "int main(){}" }, { name: "latest", type: "2", link: "src/main.c" }]);
    await page.getByTestId("file-input").setInputFiles(file("code.tar", t));
    await expect(page.getByTestId("ai-format")).toHaveText("TAR");
    await expect(page.getByTestId("ai-list").locator("li[data-kind='symlink']")).toContainText("→ src/main.c");
    await expect(page.getByTestId("ai-warnings")).toContainText("1 ссылка");
  });

  test("explains unsupported files", async ({ page }) => {
    await page.goto("/en/tools/inspect-archive-contents/");
    await page.getByTestId("file-input").setInputFiles(file("x.tar.gz", new Uint8Array([0x1f, 0x8b, 8, 0, 0, 0, 0, 0])));
    await expect(page.getByTestId("ai-error")).toContainText("GZIP-compressed file");
    await page.getByTestId("file-input").setInputFiles(file("notes.zip", "just some text, not an archive"));
    await expect(page.getByTestId("ai-error")).toHaveText("This doesn't look like a ZIP, TAR or 7z archive.");
  });

  test("lists a 7z archive from its headers, and explains hidden names, in Turkish", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/tr/tools/inspect-archive-contents/");
    await page.getByTestId("file-input").setInputFiles(fixture("7z/lzma2-solid.7z"));
    await expect(page.getByTestId("ai-format")).toHaveText("7Z");
    await expect(page.getByTestId("ai-counts")).toHaveText("4 dosya · 4 klasör");
    await expect(page.getByTestId("ai-compressed")).toBeVisible();
    await expect(page.getByTestId("ai-list")).toContainText("docs/notes/Türkçe ğüşıöç.txt");
    await expect(page.getByTestId("ai-csv")).toHaveValue(/docs\/report\.txt,file,\d+,,,2024-03-01T12:00:00\.000Z,LZMA2,no,/);
    await page.getByRole("button", { name: "Başka bir arşiv aç" }).click();
    await page.getByTestId("file-input").setInputFiles(fixture("7z/aes-header.7z"));
    await expect(page.getByTestId("ai-error")).toContainText("dosya adlarını bir parolayla gizliyor");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });
});
