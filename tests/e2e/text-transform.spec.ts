import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, downloadResult, recordRequests } from "./helpers";

const out = (page: import("@playwright/test").Page) => page.getByTestId("text-output");

test.describe("Text transform tools", () => {
  test("uppercase follows Turkish rules on the Turkish site, and downloads, without sending the text", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/tr/tools/uppercase-converter/");
    await page.getByTestId("text-input").fill("istanbul ılık\nikinci satır");
    await expect(out(page)).toHaveValue("İSTANBUL ILIK\nİKİNCİ SATIR");
    await page.getByLabel(/Türkçe ve Azerice harfler/).uncheck();
    await expect(out(page)).toHaveValue("ISTANBUL ILIK\nIKINCI SATIR");
    const { path, name } = await downloadResult(page, "upper.txt");
    expect(name).toBe("buyuk-harf.txt");
    expect(await readFile(path, "utf8")).toBe("ISTANBUL ILIK\nIKINCI SATIR");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("lowercase, title case and sentence case", async ({ page }) => {
    await page.goto("/en/tools/lowercase-converter/");
    await page.getByTestId("text-input").fill("HELLO World");
    await expect(out(page)).toHaveValue("hello world");

    await page.goto("/en/tools/title-case-converter/");
    await page.getByTestId("text-input").fill("the NASA guide to pdf tools");
    await expect(out(page)).toHaveValue("The NASA Guide To Pdf Tools");
    await page.getByLabel("Keep words in capitals (NASA, PDF)").uncheck();
    await expect(out(page)).toHaveValue("The Nasa Guide To Pdf Tools");

    await page.goto("/en/tools/sentence-case-converter/");
    await page.getByTestId("text-input").fill("THIS IS LOUD. why? BECAUSE.");
    await expect(out(page)).toHaveValue("This is loud. Why? Because.");
  });

  test("line tools: dedupe, sort, reverse, remove empty, normalize", async ({ page }) => {
    await page.goto("/en/tools/remove-duplicate-lines/");
    await page.getByTestId("text-input").fill("b\na\nb\nA");
    await expect(out(page)).toHaveValue("b\na\nA");
    await expect(page.getByTestId("line-summary")).toHaveText("4 lines → 3 lines");
    await page.getByLabel("Ignore upper and lower case").check();
    await expect(out(page)).toHaveValue("b\na");

    await page.goto("/en/tools/sort-lines-alphabetically/");
    await page.getByTestId("text-input").fill("item 10\nitem 2\nApple");
    await expect(out(page)).toHaveValue("Apple\nitem 2\nitem 10");
    await page.getByLabel("Reverse order (Z → A)").check();
    await expect(out(page)).toHaveValue("item 10\nitem 2\nApple");

    await page.goto("/en/tools/reverse-lines/");
    await page.getByTestId("text-input").fill("1\n2\n3");
    await expect(out(page)).toHaveValue("3\n2\n1");
    // "Use as input" chains tools on the same page.
    await page.getByRole("button", { name: "Use as input" }).click();
    await expect(page.getByTestId("text-input")).toHaveValue("3\n2\n1");
    await expect(out(page)).toHaveValue("1\n2\n3");

    await page.goto("/en/tools/remove-empty-lines/");
    await page.getByTestId("text-input").fill("a\n\n   \nb");
    await expect(out(page)).toHaveValue("a\nb");

    await page.goto("/en/tools/normalize-whitespace/");
    await page.getByTestId("text-input").fill("  too   many spaces \n\n\n\nnext");
    await expect(out(page)).toHaveValue("too many spaces\n\nnext");
  });

  test("shuffle keeps every line and reshuffles on request", async ({ page }) => {
    await page.goto("/en/tools/shuffle-lines/");
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    await page.getByTestId("text-input").fill(lines.join("\n"));
    await expect(out(page)).not.toHaveValue("");
    const first = await out(page).inputValue();
    expect(first.split("\n").sort()).toEqual([...lines].sort());
    await page.getByRole("button", { name: "Shuffle again" }).click();
    await expect(out(page)).not.toHaveValue(first);
  });

  test("find and replace counts replacements and treats the search literally", async ({ page, baseURL }) => {
    const requests = recordRequests(page);
    await page.goto("/en/tools/find-and-replace-text/");
    await page.getByTestId("text-input").fill("The cat sat. Concat (cat) CAT.");
    await page.getByTestId("find-input").fill("cat");
    await page.getByTestId("replace-input").fill("dog");
    await expect(out(page)).toHaveValue("The dog sat. Condog (dog) dog.");
    await expect(page.getByTestId("replace-summary")).toHaveText("4 replaced");
    await page.getByLabel("Whole words only").check();
    await page.getByLabel("Match case").check();
    await expect(out(page)).toHaveValue("The dog sat. Concat (dog) CAT.");
    await page.getByTestId("find-input").fill("(dog)");
    await page.getByTestId("replace-input").fill("$&");
    await page.getByLabel("Whole words only").uncheck();
    await expect(page.getByTestId("replace-summary")).toHaveText("0 replaced");
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("removes HTML without loading anything it contains", async ({ page }) => {
    const external: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("http://localhost")) external.push(r.url());
    });
    await page.goto("/en/tools/remove-html-tags/");
    await page
      .getByTestId("text-input")
      .fill('<h1>Title</h1><p>Hello &amp; <b>welcome</b></p><img src="https://example.com/pixel.png"><script>document.title="x"</script><ul><li>A</li><li>B</li></ul>');
    await expect(out(page)).toHaveValue("Title\n\nHello & welcome\n\nA\nB");
    await expect(page).not.toHaveTitle("x");
    expect(external).toEqual([]);
  });

  test("strips accents, normalizes Unicode and numbers lines", async ({ page }) => {
    await page.goto("/tr/tools/strip-accents/");
    await page.getByTestId("text-input").fill("Çağrı Işık şöförü, ёлка");
    await expect(out(page)).toHaveValue("Cagri Isik soforu, ёлка");

    await page.goto("/en/tools/unicode-normalizer/");
    await page.getByTestId("text-input").fill("e\u0301 ﬁ");
    await expect(out(page)).toHaveValue("\u00e9 ﬁ");
    await page.getByLabel("Form:").selectOption("NFKC");
    await expect(out(page)).toHaveValue("\u00e9 fi");

    await page.goto("/en/tools/text-line-numbering/");
    await page.getByTestId("text-input").fill("a\n\nb");
    await expect(out(page)).toHaveValue("1. a\n2. \n3. b");
    await page.getByLabel("Don't number empty lines").check();
    await page.getByLabel("Start at").fill("9");
    await page.getByLabel("Pad with zeros (01, 02 …)").check();
    await expect(out(page)).toHaveValue("09. a\n\n10. b");
  });
});
