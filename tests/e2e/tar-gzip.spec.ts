import { readFile } from "node:fs/promises";
import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, fixture, recordRequests } from "./helpers";

/** A minimal ustar archive for test input. */
function tar(entries: { name: string; data?: string; type?: string; link?: string }[]): Buffer {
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
    put(h.reduce((n, x) => n + x, 0).toString(8).padStart(6, "0") + "\0 ", 148);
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

/** Names and contents of a ustar archive (with pax paths), for checking output. */
function untar(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let pax: string | null = null;
  for (let p = 0; p + 512 <= data.length; ) {
    const h = data.subarray(p, p + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a: number, n: number) => strFromU8(h.subarray(a, a + n)).replace(/\0[\s\S]*$/, "");
    const size = parseInt(str(124, 12), 8);
    const body = data.subarray(p + 512, p + 512 + size);
    const type = str(156, 1);
    if (type === "x") pax = /\d+ path=(.*)\n/.exec(strFromU8(body))?.[1] ?? null;
    else {
      const prefix = str(345, 155);
      out[pax ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100))] = strFromU8(body);
      pax = null;
    }
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

const file = (name: string, data: Uint8Array | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.from(typeof data === "string" ? strToU8(data) : data) });

test.describe("TAR and TAR.GZ", () => {
  test("creates a TAR from a folder and files, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/create-tar/");
    await page.getByTestId("folder-input").setInputFiles(fixture("folder"));
    await page.getByTestId("file-input").setInputFiles(file("Öğrenci notları.txt", "ü"));
    await expect(page.getByText("Compression", { exact: true })).toHaveCount(0);
    await page.getByLabel("File name").fill("bundle");
    await page.getByRole("button", { name: "Create TAR" }).click();
    await expect(page.getByRole("heading", { name: "Your TAR is ready" })).toBeFocused();
    const { path, name } = await downloadResult(page, "out.tar");
    expect(name).toBe("bundle.tar");
    const entries = untar(new Uint8Array(await readFile(path)));
    expect(Object.keys(entries).sort()).toEqual(["folder/Sub/b.txt", "folder/a.txt", "Öğrenci notları.txt"]);
    expect(entries["folder/Sub/b.txt"]).toBe("beta ".repeat(100));
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("creates a TAR.GZ with maximum compression", async ({ page }) => {
    await page.goto("/en/tools/create-tar-gz/");
    await page.getByTestId("folder-input").setInputFiles(fixture("folder"));
    await expect(page.getByLabel("None (fastest)")).toHaveCount(0);
    await page.getByLabel("Maximum (slower)").check();
    await page.getByRole("button", { name: "Create TAR.GZ" }).click();
    const { path, name } = await downloadResult(page, "out.tar.gz");
    expect(name).toBe("folder.tar.gz");
    const entries = untar(gunzipSync(new Uint8Array(await readFile(path))));
    expect(Object.keys(entries).sort()).toEqual(["folder/Sub/b.txt", "folder/a.txt"]);
  });

  test("extracts a TAR, skipping links and cleaning paths", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/extract-tar/");
    const archive = tar([{ name: "docs/", type: "5" }, { name: "docs/readme.md", data: "# Hello" }, { name: "../evil.sh", data: "rm" }, { name: "latest", type: "2", link: "docs/readme.md" }, { name: "._readme.md", data: "mac" }]);
    await page.getByTestId("file-input").setInputFiles(file("site.tar", archive));
    await expect(page.getByTestId("archive-summary")).toContainText("2 files");
    await expect(page.getByTestId("archive-summary")).toContainText("1 link skipped");
    await expect(page.getByTestId("entry-list")).not.toContainText("..");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download docs/readme.md" }).click()]);
    expect(download.suggestedFilename()).toBe("readme.md");
    expect(await readFile(await download.path(), "utf8")).toBe("# Hello");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("extracts a TAR.GZ in Turkish and refuses other formats", async ({ page }) => {
    await page.goto("/tr/tools/extract-tar-gz/");
    await page.getByTestId("file-input").setInputFiles(file("yedek.tgz", gzipSync(tar([{ name: "a.txt", data: "merhaba" }, { name: "b/c.txt", data: "dünya" }]))));
    await expect(page.getByTestId("archive-summary")).toContainText("2 dosya");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /b\/c\.txt/ }).click()]);
    expect(await readFile(await download.path(), "utf8")).toBe("dünya");
    await page.goto("/en/tools/extract-tar/");
    await page.getByTestId("file-input").setInputFiles(fixture("archive.zip"));
    await expect(page.locator("main").getByRole("alert")).toContainText("isn't a TAR");
  });
});

test("a .tar.gz dropped on the home page is offered to the TAR.GZ and GZIP tools", async ({ page }) => {
  await page.goto("/en/");
  await page.getByTestId("file-input").setInputFiles(file("site.tar.gz", gzipSync(tar([{ name: "index.html", data: "<p>hi</p>" }]))));
  await expect(page.getByRole("button", { name: /Extract GZIP/ })).toBeVisible();
  await page.getByRole("button", { name: /Extract TAR\.GZ/ }).click();
  await expect(page).toHaveURL(/\/en\/tools\/extract-tar-gz\/$/);
  await expect(page.getByTestId("entry-list")).toContainText("index.html");
});

test.describe("GZIP", () => {
  test("compresses one file and keeps its name, without uploading", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/create-gzip/");
    const text = "log line\n".repeat(500);
    await page.getByTestId("file-input").setInputFiles(file("server.log", text));
    await expect(page.getByTestId("gz-file")).toContainText("server.log");
    await page.getByTestId("gz-run").click();
    await expect(page.getByTestId("result-summary")).toContainText("smaller");
    const { path, name } = await downloadResult(page, "out.gz");
    expect(name).toBe("server.log.gz");
    const bytes = new Uint8Array(await readFile(path));
    expect(strFromU8(gunzipSync(bytes))).toBe(text);
    expect(strFromU8(bytes.subarray(10, 20))).toBe("server.log");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("decompresses .gz files, using the stored name and spotting TARs", async ({ page }) => {
    await page.goto("/en/tools/extract-gzip/");
    await page.getByTestId("file-input").setInputFiles(file("download.gz", gzipSync(strToU8("id,name\n1,Ada\n"), { filename: "users.csv" })));
    await expect(page.getByTestId("result-summary")).toContainText("users.csv");
    const { path, name } = await downloadResult(page, "out.csv");
    expect(name).toBe("users.csv");
    expect(await readFile(path, "utf8")).toBe("id,name\n1,Ada\n");
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles(file("backup.tgz", gzipSync(tar([{ name: "x.txt", data: "x" }]))));
    await expect(page.getByTestId("result-summary")).toContainText("backup.tar");
    await expect(page.getByTestId("gz-tar-hint")).toBeVisible();
    await page.getByRole("button", { name: "Start over" }).click();
    await page.getByTestId("file-input").setInputFiles(file("plain.gz", "not compressed"));
    await expect(page.getByTestId("gz-error")).toContainText("isn't a GZIP");
  });

  test("speaks Russian", async ({ page }) => {
    await page.goto("/ru/tools/extract-gzip/");
    await page.getByTestId("file-input").setInputFiles(file("broken.gz", Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3, 1, 2])));
    await expect(page.getByTestId("gz-error")).toContainText("повреждён");
  });
});
