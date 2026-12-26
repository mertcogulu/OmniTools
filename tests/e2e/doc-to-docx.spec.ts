import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { writeCfb } from "../../tools/office/cfb";
import { readDocx, type Block } from "../../tools/office/docx";
import { BOLD, buildDoc, depth, IN_TABLE, le16, le32, sp, type Bytes } from "../unit/doc-builder";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const png = [...readFileSync("tests/fixtures/graphic.png")];

/** An inline picture in the Data stream: a PICF header, an empty shape and the picture's file block. */
function picture(type: number, inst: number, bt: number, bytes: Bytes): Bytes {
  const blip = [...le16(inst << 4), ...le16(type), ...le32(17 + bytes.length), ...new Array(16).fill(7), 0xff, ...bytes];
  const body = [bt, bt, ...new Array(16).fill(7), ...le16(0xff), ...le32(blip.length), ...le32(1), ...le32(0), 0, 0, 0, 0, ...blip];
  const fbse = [...le16(2 | (bt << 4)), ...le16(0xf007), ...le32(body.length), ...body];
  return [...le32(68 + 8 + fbse.length), ...le16(0x44), ...le16(0x64), ...new Array(60).fill(0), ...le16(0x000f), ...le16(0xf004), ...le32(0), ...fbse];
}

function sample(): Buffer {
  const pngPic = picture(0xf01e, 0x6e0, 6, png);
  const wmfPic = picture(0xf01b, 0x216, 3, new Array(60).fill(1));
  const pic = (at: number): [string, Bytes] => ["\u0001", [...sp(0x0855, 1), ...sp(0x6a03, ...le32(at))]];
  return Buffer.from(
    buildDoc({
      title: "Plan",
      data: [...pngPic, ...wmfPic],
      lists: [{ lsid: 7, simple: true, nfcs: [0x17] }],
      lfos: [7],
      paras: [
        { istd: 1, runs: ["Plan for 2027"] },
        { runs: ["Read ", ["carefully", BOLD], " and visit \u0013 HYPERLINK \"https://example.com/plan\" \u0014the page\u0015."] },
        { papx: sp(0x460b, ...le16(1)), runs: ["First point"] },
        { runs: ["Cell A"], mark: 7, papx: IN_TABLE },
        { runs: ["inner"], papx: [...depth(2), ...sp(0x244b, 1)] },
        { runs: [], papx: [...depth(2), ...sp(0x244c, 1)] },
        { runs: [], mark: 7, papx: IN_TABLE },
        { runs: [], mark: 7, papx: [...IN_TABLE, ...sp(0x2417, 1)] },
        { runs: ["Picture: ", pic(0), pic(pngPic.length)] },
      ],
    }),
  );
}

test.describe("DOC to DOCX", () => {
  test("converts a Word 97–2003 document with its structure, uploading nothing", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/doc-to-docx/");
    await page.getByTestId("file-input").setInputFiles({ name: "plan.doc", mimeType: "application/msword", buffer: sample() });
    await expect(page.getByTestId("od-title")).toHaveText("Title: Plan");
    await expect(page.getByTestId("od-stats")).toHaveText("6 paragraphs · 2 tables · 1 images · 15 words");
    await expect(page.getByTestId("od-skipped")).toHaveText("1 pictures are in a format other than PNG or JPEG and were left out.");
    const { path, name } = await downloadResult(page, "plan.docx");
    expect(name).toBe("plan.docx");
    const doc = readDocx(new Uint8Array(readFileSync(path)));
    expect(doc.title).toBe("Plan");
    const [heading, body, item, table, last] = doc.blocks as Block[];
    expect(heading).toMatchObject({ type: "p", heading: 1, runs: [{ text: "Plan for 2027" }] });
    expect(body.type === "p" && body.runs.map((r) => [r.text, !!r.bold, r.href ?? ""])).toEqual([
      ["Read ", false, ""],
      ["carefully", true, ""],
      [" and visit ", false, ""],
      ["the page", false, "https://example.com/plan"],
      [".", false, ""],
    ]);
    expect(item).toMatchObject({ type: "p", list: { ordered: false, level: 0 } });
    expect(table.type === "table" && table.rows[0].cells[1].blocks[0].type).toBe("table");
    expect(last.type === "p" && last.runs.filter((r) => r.image).length).toBe(1);
    expect(doc.media.map((m) => m.mime)).toEqual(["image/png"]);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("reads files from other programs and explains the ones it can't", async ({ page }) => {
    await page.goto("/en/tools/doc-to-docx/");
    await page.getByTestId("file-input").setInputFiles("tests/fixtures/word97-textutil.doc");
    await expect(page.getByTestId("od-stats")).toHaveText("13 paragraphs · 1 tables · 0 images · 30 words");
    const input = page.getByTestId("file-input");
    await input.setInputFiles({ name: "old.doc", mimeType: "application/msword", buffer: Buffer.from(buildDoc({ nFib: 0x68, paras: [{ runs: ["x"] }] })) });
    await expect(page.getByTestId("od-error")).toHaveText("old.doc was saved by Word 6 or Word 95, an older format this tool doesn't read. Open it in Word or LibreOffice and save it as .docx.");
    await input.setInputFiles({ name: "locked.doc", mimeType: "application/msword", buffer: Buffer.from(writeCfb([{ name: "EncryptionInfo", data: new Uint8Array(64) }, { name: "EncryptedPackage", data: new Uint8Array(64) }])) });
    await expect(page.getByTestId("od-error")).toHaveText("locked.doc is password-protected. Remove the password first.");
    await input.setInputFiles({ name: "new.doc", mimeType: "application/msword", buffer: Buffer.from("PK\u0003\u0004 a renamed file") });
    await expect(page.getByTestId("od-error")).toHaveText("new.doc isn't a Word 97–2003 (.doc) file.");
  });
});
