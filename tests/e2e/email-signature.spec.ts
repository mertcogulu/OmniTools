import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { assertNoFileUpload, recordRequests } from "./helpers";

test.describe("Email signature generator", () => {
  test("builds a safe signature, copies it as rich text and downloads the HTML", async ({ page, context, baseURL }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const requests = recordRequests(page);
    await page.goto("/en/tools/email-signature-generator/");
    await expect(page.getByTestId("sig-preview")).toContainText("Fill in at least one field");
    await page.getByTestId("sig-name").fill("Ada <b>Yılmaz</b>");
    await page.getByTestId("sig-title").fill("Engineer");
    await page.getByTestId("sig-company").fill("Example Ltd");
    await page.getByTestId("sig-phone").fill("+44 20 7946 0000");
    await page.getByTestId("sig-email").fill("ada@example.com");
    await page.getByTestId("sig-website").fill("example.com");

    const preview = page.getByTestId("sig-preview");
    await expect(preview).toContainText("Ada <b>Yılmaz</b>"); // shown as text, not markup
    await expect(preview.locator("b")).toHaveCount(0);
    await expect(preview.locator("a")).toHaveCount(3);
    expect(await preview.locator("a").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).toEqual(["tel:+442079460000", "mailto:ada@example.com", "https://example.com/"]);
    await expect(preview).toContainText("Engineer · Example Ltd");

    await page.getByTestId("sig-website").fill("javascript:alert(1)");
    await expect(page.getByTestId("sig-warnings")).toContainText("isn't a valid http(s) address");
    await expect(preview.locator("a")).toHaveCount(2);
    await page.getByTestId("sig-website").fill("https://example.com/team");
    await expect(page.getByTestId("sig-warnings")).toHaveCount(0);

    await page.getByTestId("sig-layout").selectOption("compact");
    await expect(preview).toContainText("+44 20 7946 0000 | ada@example.com | example.com/team");

    await page.getByTestId("sig-copy").click();
    await expect(page.getByTestId("sig-copy")).toHaveText("Copied");
    const copied = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return { types: item!.types, html: await (await item!.getType("text/html")).text(), text: await (await item!.getType("text/plain")).text() };
    });
    expect(copied.types).toEqual(expect.arrayContaining(["text/html", "text/plain"]));
    expect(copied.html).toContain('href="mailto:ada@example.com"');
    expect(copied.text.split("\n")[0]).toBe("Ada <b>Yılmaz</b>");

    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("seo-download").click()]);
    expect(download.suggestedFilename()).toBe("email-signature.html");
    const html = readFileSync(await download.path(), "utf8");
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain("Ada &lt;b&gt;Yılmaz&lt;/b&gt;");
    expect(html).not.toMatch(/<script/i);
    assertNoFileUpload(requests, new URL(baseURL!).origin);
  });

  test("works in Turkish with the chosen font and colour", async ({ page }) => {
    await page.goto("/tr/tools/email-signature-generator/");
    await page.getByTestId("sig-name").fill("Şule Öztürk");
    await page.getByTestId("sig-mobile").fill("0532 000 00 00");
    await page.getByTestId("sig-font").selectOption("georgia");
    await page.getByTestId("sig-accent").fill("#aa0000");
    const preview = page.getByTestId("sig-preview");
    await expect(preview).toContainText("Cep: 0532 000 00 00");
    await expect(preview.locator("table")).toHaveAttribute("style", /font-family:Georgia/);
    await expect(preview.locator("td")).toHaveAttribute("style", /#aa0000/);
    await expect(page.getByTestId("sig-html")).toHaveValue(/Şule Öztürk/);
  });
});
