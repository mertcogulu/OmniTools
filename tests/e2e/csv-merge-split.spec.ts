import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { unzipSync } from "fflate";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("CSV merge, split and headers", () => {
  test("merge: example by name, uploaded files, source column and download", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/csv-merge/");
    await expect(page.getByTestId("merge-summary")).toHaveText("Merged: 4 rows, 4 columns");
    await expect(page.getByTestId("merge-missing")).toContainText("january.csv has no Note");
    await page.getByTestId("merge-file-input").setInputFiles([
      { name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("id;name\n1;Çağrı\n") },
      { name: "b.csv", mimeType: "text/csv", buffer: Buffer.from("name,id,extra\nZoë,2,x\n") },
    ]);
    await expect(page.getByTestId("merge-source")).toHaveCount(2);
    await page.getByTestId("merge-source-col").check();
    await expect(page.getByTestId("merge-summary")).toHaveText("Merged: 2 rows, 4 columns");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("merge-download").click()]);
    expect(download.suggestedFilename()).toBe("merged.csv");
    expect(await readFile((await download.path())!, "utf8")).toBe("﻿source,id,name,extra\na.csv,1,Çağrı,\nb.csv,2,Zoë,x\n");
    await page.getByTestId("merge-by").selectOption("position");
    await expect(page.getByTestId("merge-summary")).toHaveText("Merged: 2 rows, 4 columns");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("split: by rows, by column, ZIP and single file", async ({ page }) => {
    await page.goto("/en/tools/csv-split/");
    await expect(page.getByTestId("split-summary")).toHaveText("3 files");
    await expect(page.getByTestId("split-part").nth(2)).toContainText("split-3.csv1 row");
    await page.getByTestId("split-mode").selectOption("column");
    await page.getByTestId("split-column").selectOption({ label: "region" });
    await expect(page.getByTestId("split-part")).toHaveText(["split-North.csv3 rows", "split-South.csv2 rows", "split-East.csv2 rows"]);
    const [zip] = await Promise.all([page.waitForEvent("download"), page.getByTestId("split-zip").click()]);
    expect(zip.suggestedFilename()).toBe("split.zip");
    const files = unzipSync(new Uint8Array(await readFile((await zip.path())!)));
    expect(Object.keys(files)).toEqual(["split-North.csv", "split-South.csv", "split-East.csv"]);
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(files["split-East.csv"])).toBe("﻿order,region,amount\n1004,East,300\n1007,East,20\n");
    const [one] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download split-South.csv" }).click()]);
    expect(await readFile((await one.path())!, "utf8")).toContain("1002,South,80\n1005,South,60\n");
    await page.getByTestId("split-mode").selectOption("parts");
    await page.getByTestId("split-count").fill("4");
    await expect(page.getByTestId("split-summary")).toHaveText("4 files");
  });

  test("header editor: styles, renames and adding a header, in Turkish", async ({ page }) => {
    await page.goto("/tr/tools/csv-header-editor/");
    await expect(page.getByTestId("hdr-output")).toHaveValue(/^customer_name,e_mail_address,siparis_tarihi,order_total,order_total_2\nAda Lovelace,/);
    await expect(page.getByTestId("hdr-changed")).toHaveText("5 başlık değişti");
    await page.getByTestId("hdr-rename-4").fill("Para Birimi");
    await page.getByTestId("hdr-style").selectOption("camel");
    await expect(page.getByTestId("hdr-output")).toHaveValue(/^customerName,eMailAddress,siparisTarihi,orderTotal,paraBirimi\n/);
    await page.getByTestId("hdr-ascii").uncheck();
    await expect(page.getByTestId("hdr-result-2")).toHaveText("siparişTarihi");
    await page.getByTestId("text-input").fill("1,2\n3,4\n");
    await page.getByTestId("hdr-has").uncheck();
    await page.getByTestId("hdr-style").selectOption("snake");
    await expect(page.getByTestId("hdr-output")).toHaveValue("column_1,column_2\n1,2\n3,4\n");
  });
});
